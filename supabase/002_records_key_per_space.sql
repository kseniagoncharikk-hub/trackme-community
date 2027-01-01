-- Record ids are unique per space, not globally. A backup restored into another
-- account (or one TickTick file imported by two people) brings the same ids; with
-- a global key the second account's rows were silently not stored.
-- Run once in SQL Editor after schema.sql.

alter table public.records drop constraint records_pkey;
alter table public.records add primary key (space_id, id);

create or replace function public.push_records(p_rows jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_at timestamptz;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    if not is_member(r ->> 'space_id') then
      raise exception 'not a member of space %', r ->> 'space_id';
    end if;
    -- A device whose clock runs ahead would otherwise win every conflict for as long as it's ahead.
    v_at := least((r ->> 'updated_at')::timestamptz, now());
    insert into records as t (id, space_id, kind, data, deleted, updated_at, server_updated_at)
    values (
      r ->> 'id', r ->> 'space_id', r ->> 'kind',
      case when (r ->> 'deleted')::boolean then null else r -> 'data' end,
      coalesce((r ->> 'deleted')::boolean, false), v_at, clock_timestamp()
    )
    on conflict (space_id, id) do update set
      kind = excluded.kind,
      data = excluded.data,
      deleted = excluded.deleted,
      updated_at = excluded.updated_at,
      server_updated_at = excluded.server_updated_at
    where t.updated_at <= excluded.updated_at;
  end loop;
end
$$;
