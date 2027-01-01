-- Sharing a list or a folder with other people. Run once in SQL Editor after 003_calendars.sql.
--
-- A shared list or folder lives in its own space of type 'shared'. Every member
-- has a role: 'owner' (the person who shared it), 'editor' («Полный доступ») or
-- 'viewer' («Просмотр и комментарии»). Viewers read; the server ignores their writes.

-- Profile: a small photo as a data URL (the app shrinks it to 96 px before saving).
-- Only an inline picture: a web address here would let anyone see who opens a shared list.
alter table public.profiles add column avatar text check (
  avatar is null or (length(avatar) <= 40000 and avatar ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$')
);

alter table public.space_members
  add column role text not null default 'owner' check (role in ('owner', 'editor', 'viewer'));

-- The signed-in person's profile id, or null.
create function public.my_profile() returns text
language sql stable security definer set search_path = public as $$
  select id from profiles where auth_id = auth.uid()
$$;

-- The signed-in person's role in a space, or null when not a member.
create function public.my_role(p_space text) returns text
language sql stable security definer set search_path = public as $$
  select m.role from space_members m join profiles p on p.id = m.user_id
  where m.space_id = p_space and p.auth_id = auth.uid()
$$;

-- Writes from viewers are skipped, not refused: a change made offline before the role
-- was lowered must not block the rest of that device's upload forever.
create or replace function public.push_records(p_rows jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_at timestamptz;
  v_role text;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    v_role := my_role(r ->> 'space_id');
    if v_role is null then
      raise exception 'not a member of space %', r ->> 'space_id';
    end if;
    continue when v_role = 'viewer';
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

-- Name and photo, by their owner only.
create function public.update_profile(p_name text, p_avatar text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(p_name)) not between 1 and 60 then
    raise exception 'bad name';
  end if;
  -- The column check refuses anything but an inline picture.
  update profiles set name = trim(p_name), avatar = p_avatar, updated_at = now() where auth_id = auth.uid();
end
$$;

-- The space a list or folder moves into when it is shared for the first time.
-- The id comes from the device, which then moves the records there.
create function public.create_shared_space(p_id text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me text := my_profile();
begin
  if v_me is null then
    raise exception 'not signed in';
  end if;
  insert into spaces (id, name, type) values (p_id, left(p_name, 200), 'shared');
  insert into space_members (space_id, user_id, role) values (p_id, v_me, 'owner');
end
$$;

-- Only the owner removes the whole thing; members lose it on their next sync.
create function public.delete_shared_space(p_space text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if my_role(p_space) is distinct from 'owner' then
    raise exception 'only the owner deletes a shared space';
  end if;
  delete from spaces where id = p_space and type = 'shared';
end
$$;

-- The signed-in person's address, as the server has it.
create function public.my_email() returns text
language sql stable security definer set search_path = public, auth as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null
$$;

-- Invitations wait here until accepted. The token is the link and stays secret: only members of
-- the space read this table. It works only for the address it was sent to and only once.
--
-- Require confirmed email addresses for accepting invitations. The deployment must also
-- enable email confirmation in Supabase Auth. Bind in-app invitations to the verified
-- account that held the address at creation; other recipients need the private link.
create table public.invites (
  token uuid primary key default gen_random_uuid(),
  -- Public handle for answering from inside the app, without the link.
  id uuid not null unique default gen_random_uuid(),
  space_id text not null references public.spaces on delete cascade,
  email text not null check (length(email) between 3 and 320),
  role text not null check (role in ('editor', 'viewer')),
  invited_by text not null references public.profiles on delete cascade,
  -- Who may answer inside the app; null when the address had no account when first invited.
  invited_user text references public.profiles on delete cascade,
  -- Copies, so the invited person sees them before joining the space.
  inviter_name text not null,
  space_name text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);

create unique index invites_one_per_address on public.invites (space_id, lower(email));

alter table public.invites enable row level security;

-- Members see who is invited to their spaces. Changes only through the functions below.
create policy "invites: to my spaces" on public.invites for select using (is_member(space_id));

-- Invitations to my address that I may answer inside the app; without tokens.
create function public.my_invites() returns table (id uuid, space_name text, inviter_name text, role text)
language sql stable security definer set search_path = public as $$
  select id, space_name, inviter_name, role from invites
  where invited_user = my_profile() and lower(email) = my_email() and expires_at > now()
  order by created_at
$$;

-- What a link invites to, for the page it opens; null when it isn't for me or is gone.
create function public.invite_by_token(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('spaceName', space_name, 'inviterName', inviter_name, 'role', role)
  from invites where token = p_token and lower(email) = my_email() and expires_at > now()
$$;

-- Returns the token for the link. Says nothing about whether the address has an account.
-- `p_name` is what the invited person will see: the list or folder name as it is now.
create function public.invite_member(p_space text, p_email text, p_role text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  v_me text := my_profile();
  v_email text := lower(trim(p_email));
  v_token uuid;
begin
  if coalesce(my_role(p_space), '') not in ('owner', 'editor')
    or not exists (select 1 from spaces where id = p_space and type = 'shared') then
    raise exception 'only owners and editors invite';
  end if;
  if p_role not in ('editor', 'viewer') then
    raise exception 'bad role';
  end if;
  if exists (
    select 1 from space_members m join profiles p on p.id = m.user_id join auth.users u on u.id = p.auth_id
    where m.space_id = p_space and lower(u.email) = v_email
  ) then
    return jsonb_build_object('alreadyMember', true);
  end if;
  insert into invites (space_id, email, role, invited_by, invited_user, inviter_name, space_name)
  values (
    p_space, v_email, p_role, v_me,
    (select p.id from profiles p join auth.users u on u.id = p.auth_id where lower(u.email) = v_email and u.email_confirmed_at is not null),
    (select name from profiles where id = v_me),
    left(p_name, 200)
  )
  -- Sending again renews the link but keeps `invited_user` as it was decided the first time.
  on conflict (space_id, lower(email)) do update set
    role = excluded.role,
    invited_by = excluded.invited_by,
    inviter_name = excluded.inviter_name,
    space_name = excluded.space_name,
    created_at = now(),
    expires_at = now() + interval '7 days'
  returning token into v_token;
  return jsonb_build_object('token', v_token);
end
$$;

create function public.join_invited(v_invite invites) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_me text := my_profile();
begin
  if v_me is null then
    raise exception 'not signed in';
  end if;
  insert into space_members (space_id, user_id, role) values (v_invite.space_id, v_me, v_invite.role)
  on conflict (space_id, user_id) do nothing;
  delete from invites where token = v_invite.token;
  return v_invite.space_id;
end
$$;

-- Accepting from the link. Returns the space joined.
create function public.accept_invite(p_token uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_invite invites;
begin
  select * into v_invite from invites where token = p_token and lower(email) = my_email() and expires_at > now();
  if not found then
    raise exception 'invite not found';
  end if;
  return join_invited(v_invite);
end
$$;

-- Accepting inside the app: the same rule as my_invites.
create function public.accept_invite_by_id(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_invite invites;
begin
  select * into v_invite from invites where id = p_id and invited_user = my_profile() and lower(email) = my_email() and expires_at > now();
  if not found then
    raise exception 'invite not found';
  end if;
  return join_invited(v_invite);
end
$$;

-- The invited person says no.
create function public.decline_invite(p_id uuid) returns void
language sql security definer set search_path = public as $$
  delete from invites where id = p_id and invited_user = my_profile()
$$;

-- A member takes an invitation back.
create function public.revoke_invite(p_token uuid) returns void
language sql security definer set search_path = public as $$
  delete from invites where token = p_token and coalesce(my_role(space_id), '') in ('owner', 'editor')
$$;

-- The owner changes a member's rights; the owner's own role never changes.
create function public.set_member_role(p_space text, p_user text, p_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if my_role(p_space) is distinct from 'owner' then
    raise exception 'only the owner changes roles';
  end if;
  if p_role not in ('editor', 'viewer') then
    raise exception 'bad role';
  end if;
  update space_members set role = p_role where space_id = p_space and user_id = p_user and role <> 'owner';
end
$$;

-- The owner removes someone, or a member leaves. The owner can't leave: they delete instead.
create function public.remove_member(p_space text, p_user text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me text := my_profile();
begin
  if not coalesce(my_role(p_space) = 'owner' or p_user = v_me, false) then
    raise exception 'not allowed';
  end if;
  delete from space_members where space_id = p_space and user_id = p_user and role <> 'owner';
end
$$;

revoke execute on function public.my_profile() from public, anon;
revoke execute on function public.my_role(text) from public, anon;
revoke execute on function public.my_email() from public, anon;
revoke execute on function public.update_profile(text, text) from public, anon;
revoke execute on function public.create_shared_space(text, text) from public, anon;
revoke execute on function public.delete_shared_space(text) from public, anon;
revoke execute on function public.my_invites() from public, anon;
revoke execute on function public.invite_by_token(uuid) from public, anon;
revoke execute on function public.invite_member(text, text, text, text) from public, anon;
revoke execute on function public.accept_invite(uuid) from public, anon;
revoke execute on function public.accept_invite_by_id(uuid) from public, anon;
revoke execute on function public.decline_invite(uuid) from public, anon;
revoke execute on function public.revoke_invite(uuid) from public, anon;
revoke execute on function public.set_member_role(text, text, text) from public, anon;
revoke execute on function public.remove_member(text, text) from public, anon;
-- Only called from accept_invite and accept_invite_by_id.
revoke execute on function public.join_invited(public.invites) from public, anon, authenticated;
grant execute on function public.my_profile() to authenticated;
grant execute on function public.my_role(text) to authenticated;
grant execute on function public.my_email() to authenticated;
grant execute on function public.update_profile(text, text) to authenticated;
grant execute on function public.create_shared_space(text, text) to authenticated;
grant execute on function public.delete_shared_space(text) to authenticated;
grant execute on function public.my_invites() to authenticated;
grant execute on function public.invite_by_token(uuid) to authenticated;
grant execute on function public.invite_member(text, text, text, text) to authenticated;
grant execute on function public.accept_invite(uuid) to authenticated;
grant execute on function public.accept_invite_by_id(uuid) to authenticated;
grant execute on function public.decline_invite(uuid) to authenticated;
grant execute on function public.revoke_invite(uuid) to authenticated;
grant execute on function public.set_member_role(text, text, text) to authenticated;
grant execute on function public.remove_member(text, text) to authenticated;
