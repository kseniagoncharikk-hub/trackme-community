-- What happens to spaces when their owner's account is deleted. Run once in SQL Editor after
-- 011_invite_access.sql.
--
-- Deleting a person in Supabase Auth removes their profile and memberships, but used to leave the spaces:
-- the personal one with all its tasks, which nobody could open or delete any more, and shared ones
-- where nobody could change roles or delete. Now, together with the account:
--   * the personal space is deleted with everything in it;
--   * a shared space goes to its longest-standing editor;
--   * a shared space without editors is deleted: a viewer must not silently get full rights.
--
-- The migration deletes nothing by itself. Shared spaces already without an owner get one if they have
-- an editor; for the rest see "Spaces without an owner" in docs/SELF_HOSTING.md.
begin;

-- Who has been in the space longest. People who joined before this migration share its time.
alter table public.space_members add column if not exists joined_at timestamptz not null default now();

create or replace function public.release_spaces() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_space record;
  v_owned boolean;
  v_heir text;
begin
  -- Locked in one order, and by everything else that changes members (011_invite_access.sql): two people
  -- deleted at once can't hand a space to each other.
  for v_space in
    select s.id, s.type from spaces s
    where exists (select 1 from space_members m where m.space_id = s.id and m.user_id = old.id)
    order by s.id
    for update
  loop
    select role = 'owner' into v_owned from space_members where space_id = v_space.id and user_id = old.id;
    -- Here rather than by the foreign key, which acts later: when several people are deleted in one
    -- statement, none of them may be taken for a remaining owner or editor.
    delete from space_members where space_id = v_space.id and user_id = old.id;
    continue when not coalesce(v_owned, false) or exists (
      select 1 from space_members where space_id = v_space.id and role = 'owner'
    );
    v_heir := null;
    if v_space.type = 'shared' then
      select user_id into v_heir from space_members
      where space_id = v_space.id and role = 'editor'
      order by joined_at, user_id
      limit 1;
    end if;
    if v_heir is null then
      delete from spaces where id = v_space.id;
    else
      update space_members set role = 'owner' where space_id = v_space.id and user_id = v_heir;
    end if;
  end loop;
  return old;
end
$$;
revoke execute on function public.release_spaces() from public, anon, authenticated;

-- Before the delete: the memberships still say who owned what. Also fires when Auth deletes the user.
drop trigger if exists release_spaces on public.profiles;
create trigger release_spaces before delete on public.profiles
  for each row execute function public.release_spaces();

-- Shared spaces that lost their owner earlier.
update public.space_members m set role = 'owner'
from (
  select distinct on (e.space_id) e.space_id, e.user_id
  from public.space_members e join public.spaces s on s.id = e.space_id
  where s.type = 'shared' and e.role = 'editor'
    and not exists (select 1 from public.space_members o where o.space_id = e.space_id and o.role = 'owner')
  order by e.space_id, e.joined_at, e.user_id
) heir
where m.space_id = heir.space_id and m.user_id = heir.user_id;

commit;
