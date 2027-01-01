-- Fixes to comments and notifications. Run once in SQL Editor after 005_comments.sql.
--
-- push_records now returns the rows it didn't store, so a device drops its copy instead of
-- showing, say, a comment nobody else will ever see. A mention counts only when the name stands
-- whole after «@» («@Анна», not «@Анночка»); one added by editing a comment notifies too.
-- A task moved between spaces doesn't notify its assignee again.

-- Whether `p_text` names `p_name` after «@» with nothing letter-like straight after the name.
create function public.names_in(p_text text, p_name text) returns boolean
language plpgsql immutable as $$
declare
  t text := lower(p_text);
  n text := '@' || lower(trim(p_name));
  at int := 0;
  p int;
  c text;
begin
  if length(n) < 2 then
    return false;
  end if;
  loop
    p := position(n in substr(t, at + 1));
    exit when p = 0;
    at := at + p;
    c := substr(t, at + length(n), 1);
    -- A letter is anything with case; digits and «_» continue a word too.
    if c = '' or not (c ~ '[0-9_]' or upper(c) <> lower(c)) then
      return true;
    end if;
  end loop;
  return false;
end
$$;

-- A new return type can't be set by create or replace.
drop function public.push_records(jsonb);

create function public.push_records(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_me text := my_profile();
  v_me_name text := (select name from profiles where id = my_profile());
  v_space text;
  v_kind text;
  v_deleted boolean;
  v_role text;
  v_old records;
  v_exists boolean;
  v_ok boolean;
  v_at timestamptz;
  v_count int;
  v_to text;
  v_task jsonb;
  v_mentions jsonb;
  v_text text;
  v_data jsonb;
  -- Rows not stored, for the device to drop its copy and take the server's.
  v_skipped jsonb := '[]';
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    v_space := r ->> 'space_id';
    v_kind := r ->> 'kind';
    v_deleted := coalesce((r ->> 'deleted')::boolean, false);
    v_role := my_role(v_space);
    if v_role is null then
      raise exception 'not a member of space %', v_space;
    end if;

    select * into v_old from records where space_id = v_space and id = r ->> 'id';
    v_exists := found;
    -- Refused writes are skipped, not errors: one bad row must not block the rest of a device's upload forever.
    -- A row keeps its kind: a comment must not overwrite a task, nor the other way round.
    v_ok := not (v_exists and v_old.kind <> v_kind);
    if v_ok and v_kind = 'comment' then
      -- A deleted comment stays deleted; otherwise its author could bring back what the owner removed.
      v_ok := not (v_exists and v_old.deleted);
      v_ok := v_ok and (coalesce(v_old.data ->> 'createdBy', v_me) = v_me or (v_deleted and v_role = 'owner'));
      if not v_deleted then
        v_ok := v_ok
          and coalesce(length(r -> 'data' ->> 'text') between 1 and 5000, false)
          -- Only on a task of the same space.
          and exists (
            select 1 from records t
            where t.space_id = v_space and t.id = r -> 'data' ->> 'taskId' and t.kind = 'task' and not t.deleted
          );
      end if;
    elsif v_ok then
      v_ok := v_role <> 'viewer';
    end if;
    if not v_ok then
      v_skipped := v_skipped || jsonb_build_object('space_id', v_space, 'id', r ->> 'id');
      continue;
    end if;

    -- A device whose clock runs ahead would otherwise win every conflict for as long as it's ahead.
    v_at := least((r ->> 'updated_at')::timestamptz, now());
    v_data := case when v_deleted then null else r -> 'data' end;

    -- A comment is stored as the server rebuilds it: the author is whoever sent it, and only people
    -- of the space actually named «@Имя» in the text count as mentioned.
    if v_kind = 'comment' and not v_deleted then
      v_text := r -> 'data' ->> 'text';
      v_mentions := case when jsonb_typeof(r -> 'data' -> 'mentions') = 'array' then r -> 'data' -> 'mentions' else '[]' end;
      select coalesce(jsonb_agg(distinct m.user_id), '[]') into v_mentions
      from space_members m join profiles p on p.id = m.user_id
      where m.space_id = v_space
        and m.user_id in (select jsonb_array_elements_text(v_mentions))
        and names_in(v_text, p.name);
      v_data := jsonb_build_object(
        'taskId', r -> 'data' ->> 'taskId',
        'text', v_text,
        'mentions', v_mentions,
        'createdBy', v_me,
        'createdAt', coalesce(v_old.data -> 'createdAt', to_jsonb(v_at))
      );
      if v_exists and v_old.data ->> 'text' is distinct from v_text then
        v_data := v_data || jsonb_build_object('editedAt', to_jsonb(v_at));
      elsif v_exists and v_old.data ? 'editedAt' then
        v_data := v_data || jsonb_build_object('editedAt', v_old.data -> 'editedAt');
      end if;
    end if;

    insert into records as t (id, space_id, kind, data, deleted, updated_at, server_updated_at)
    values (
      r ->> 'id', v_space, v_kind,
      v_data,
      v_deleted, v_at, clock_timestamp()
    )
    on conflict (space_id, id) do update set
      kind = excluded.kind,
      data = excluded.data,
      deleted = excluded.deleted,
      updated_at = excluded.updated_at,
      server_updated_at = excluded.server_updated_at
    where t.updated_at <= excluded.updated_at
      -- Recheck the conflict row at write time: a concurrent insert may not have existed
      -- when v_old was read, and a comment must never replace a different kind/author.
      and t.kind = excluded.kind
      and (t.kind <> 'comment' or (
        not t.deleted and (t.data ->> 'createdBy' = v_me or (excluded.deleted and v_role = 'owner'))
      ));
    get diagnostics v_count = row_count;
    -- The server has a newer copy.
    if v_count = 0 then
      v_skipped := v_skipped || jsonb_build_object('space_id', v_space, 'id', r ->> 'id');
      continue;
    end if;
    continue when v_deleted;

    -- Someone else was just made the assignee. A task moved from another space arrives as a new row
    -- with `movedFrom`: its assignee already knew about it.
    if v_kind = 'task' then
      v_to := r -> 'data' ->> 'assignedTo';
      if v_to is not null and v_to <> v_me and v_to is distinct from v_old.data ->> 'assignedTo'
         and (v_exists or not (r -> 'data' ? 'movedFrom'))
         and exists (select 1 from space_members m where m.space_id = v_space and m.user_id = v_to) then
        insert into notifications (user_id, actor_id, actor_name, kind, space_id, task_id, task_title)
        values (v_to, v_me, v_me_name, 'assigned', v_space, r ->> 'id', left(coalesce(r -> 'data' ->> 'title', ''), 200));
      end if;
    end if;

    -- A comment: the people it names for the first time; when it's new, also whoever does the task
    -- and whoever created it.
    if v_kind = 'comment' then
      select data into v_task from records
      where space_id = v_space and id = r -> 'data' ->> 'taskId' and kind = 'task' and not deleted;
      if found then
        insert into notifications (user_id, actor_id, actor_name, kind, space_id, task_id, task_title, text)
        select distinct on (who) who, v_me, v_me_name, what, v_space, r -> 'data' ->> 'taskId',
          left(coalesce(v_task ->> 'title', ''), 200), left(v_text, 300)
        from (
          select jsonb_array_elements_text(v_mentions) as who, 'mention' as what, 0 as rank
          union all select v_task ->> 'assignedTo', 'comment', 1 where not v_exists
          union all select v_task ->> 'createdBy', 'comment', 1 where not v_exists
        ) c
        where who is not null and who <> v_me
          and not (v_exists and coalesce(v_old.data -> 'mentions', '[]') ? who)
          and exists (select 1 from space_members m where m.space_id = v_space and m.user_id = who)
        order by who, rank;
      end if;
    end if;
  end loop;
  return v_skipped;
end
$$;

revoke execute on function public.names_in(text, text) from public, anon;
revoke execute on function public.push_records(jsonb) from public, anon;
grant execute on function public.push_records(jsonb) to authenticated;
