-- TrackMe server: everything Supabase needs. Paste into SQL Editor → Run.
-- Safe to run once on an empty project. Later changes go into new files
-- (supabase/002_….sql), this one is never edited after it has been run.

-- People. `id` is the TrackMe user id the device already had, so `createdBy`
-- on existing records stays valid; `auth_id` links it to the sign-in.
create table public.profiles (
  id text primary key,
  auth_id uuid not null unique references auth.users on delete cascade,
  name text not null,
  color text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.spaces (
  id text primary key,
  name text not null,
  type text not null check (type in ('personal', 'shared')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.space_members (
  space_id text not null references public.spaces on delete cascade,
  user_id text not null references public.profiles on delete cascade,
  primary key (space_id, user_id)
);

-- Tasks, lists, folders and tags, stored as the app's own JSON. One table keeps
-- sync generic: the server only needs the space, the time and whether it's deleted.
create table public.records (
  id text primary key,
  space_id text not null references public.spaces on delete cascade,
  kind text not null check (kind in ('task', 'list', 'folder', 'tag')),
  -- null for a deletion: kept as a tombstone so the record doesn't come back from another device.
  data jsonb,
  deleted boolean not null default false,
  -- Last change by the client, capped by server time. Decides conflicts.
  updated_at timestamptz not null,
  -- When the server received it. Devices pull by this.
  server_updated_at timestamptz not null default clock_timestamp()
);

create index records_pull on public.records (space_id, server_updated_at);

-- Helper for access rules. Security definer so it can read membership
-- without tripping over the rules it implements.
create function public.is_member(p_space text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from space_members m join profiles p on p.id = m.user_id
    where m.space_id = p_space and p.auth_id = auth.uid()
  )
$$;

alter table public.profiles enable row level security;
alter table public.spaces enable row level security;
alter table public.space_members enable row level security;
alter table public.records enable row level security;

-- Reads: only what belongs to your spaces. Writes go through the functions below.
create policy "profiles: me and people I share a space with" on public.profiles for select
  using (
    auth_id = auth.uid()
    or id in (select m.user_id from space_members m where is_member(m.space_id))
  );
create policy "spaces: mine" on public.spaces for select using (is_member(id));
create policy "space_members: of my spaces" on public.space_members for select using (is_member(space_id));
create policy "records: of my spaces" on public.records for select using (is_member(space_id));

-- First sign-in from a device. Creates the account from the device's local user
-- and personal space, or returns the existing one.
create function public.claim_account(p_user jsonb, p_space jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_user text;
  v_space text;
begin
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  select id into v_user from profiles where auth_id = v_uid;
  if v_user is not null then
    select s.id into v_space
    from spaces s join space_members m on m.space_id = s.id
    where m.user_id = v_user and s.type = 'personal'
    order by s.created_at
    limit 1;
    return jsonb_build_object('created', false, 'userId', v_user, 'spaceId', v_space);
  end if;

  insert into profiles (id, auth_id, name, color)
  values (p_user ->> 'id', v_uid, p_user ->> 'name', p_user ->> 'color');
  insert into spaces (id, name, type) values (p_space ->> 'id', p_space ->> 'name', 'personal');
  insert into space_members (space_id, user_id) values (p_space ->> 'id', p_user ->> 'id');
  return jsonb_build_object('created', true, 'userId', p_user ->> 'id', 'spaceId', p_space ->> 'id');
end
$$;

-- Upload from a device. Last write wins by `updated_at`; an older write is
-- ignored, not an error.
create function public.push_records(p_rows jsonb) returns void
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
    on conflict (id) do update set
      space_id = excluded.space_id,
      kind = excluded.kind,
      data = excluded.data,
      deleted = excluded.deleted,
      updated_at = excluded.updated_at,
      server_updated_at = excluded.server_updated_at
    where t.updated_at <= excluded.updated_at and is_member(t.space_id);
  end loop;
end
$$;

revoke execute on function public.claim_account(jsonb, jsonb) from public, anon;
revoke execute on function public.push_records(jsonb) from public, anon;
grant execute on function public.claim_account(jsonb, jsonb) to authenticated;
grant execute on function public.push_records(jsonb) to authenticated;
