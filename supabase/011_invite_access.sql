-- Invitations: who sees them and how long they stay valid. Run once in SQL Editor after
-- 010_explicit_api_grants.sql. Changes no stored data.
--
-- 1. Viewers no longer read invitations: a row holds the invited person's address and the link's token.
-- 2. An invitation works only while the person who sent it may still invite. Before, an editor could
--    invite a second address of theirs and come back with it after being removed.
begin;

drop policy if exists "invites: to my spaces" on public.invites;
drop policy if exists "invites: to spaces I edit" on public.invites;
create policy "invites: to spaces I edit" on public.invites for select
  using (public.my_role(space_id) in ('owner', 'editor'));

-- Whether someone may invite into a space now. Only called from the functions below.
create or replace function public.may_invite(p_space text, p_user text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from space_members where space_id = p_space and user_id = p_user and role in ('owner', 'editor')
  )
$$;
revoke execute on function public.may_invite(text, text) from public, anon, authenticated;

create or replace function public.my_invites() returns table (id uuid, space_name text, inviter_name text, role text)
language sql stable security definer set search_path = public as $$
  select id, space_name, inviter_name, role from invites
  where invited_user = my_profile() and lower(email) = my_email() and expires_at > now()
    and may_invite(space_id, invited_by)
  order by created_at
$$;

create or replace function public.invite_by_token(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('spaceName', space_name, 'inviterName', inviter_name, 'role', role)
  from invites where token = p_token and lower(email) = my_email() and expires_at > now()
    and may_invite(space_id, invited_by)
$$;

-- Both ways of accepting end here. The space is locked so that the inviter can't be removed meanwhile.
create or replace function public.join_invited(v_invite invites) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_me text := my_profile();
begin
  if v_me is null then
    raise exception 'not signed in';
  end if;
  perform 1 from spaces where id = v_invite.space_id for update;
  -- Taken by whoever deletes it: an invitation revoked or used meanwhile no longer works.
  delete from invites where token = v_invite.token and role = v_invite.role and invited_by = v_invite.invited_by;
  if not found or not may_invite(v_invite.space_id, v_invite.invited_by) then
    raise exception 'invite not found';
  end if;
  insert into space_members (space_id, user_id, role) values (v_invite.space_id, v_me, v_invite.role)
  on conflict (space_id, user_id) do nothing;
  return v_invite.space_id;
end
$$;

-- As before, plus: someone who may no longer invite takes their waiting invitations with them.
-- The space is locked first, so the role checked is the role at the time of the change.
create or replace function public.set_member_role(p_space text, p_user text, p_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from spaces where id = p_space for update;
  if my_role(p_space) is distinct from 'owner' then
    raise exception 'only the owner changes roles';
  end if;
  if p_role not in ('editor', 'viewer') then
    raise exception 'bad role';
  end if;
  update space_members set role = p_role where space_id = p_space and user_id = p_user and role <> 'owner';
  if found and p_role = 'viewer' then
    delete from invites where space_id = p_space and invited_by = p_user;
  end if;
end
$$;

create or replace function public.remove_member(p_space text, p_user text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me text := my_profile();
begin
  perform 1 from spaces where id = p_space for update;
  if not coalesce(my_role(p_space) = 'owner' or p_user = v_me, false) then
    raise exception 'not allowed';
  end if;
  delete from space_members where space_id = p_space and user_id = p_user and role <> 'owner';
  if found then
    delete from invites where space_id = p_space and invited_by = p_user;
  end if;
end
$$;

commit;
