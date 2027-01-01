-- Limits on what a new account stores about itself. Run once in SQL Editor after 012_owner_deletion.sql.
-- Changes no stored data.
--
-- `update_profile` has always limited the name, but the first sign-in took any name, colour and ids from
-- the device: a name of several megabytes reached everyone in a shared space and every invitation.
-- Too long is cut, not refused: a sign-up must not fail over it.
begin;

create or replace function public.claim_account(p_user jsonb, p_space jsonb) returns jsonb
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

  if not coalesce(length(p_user ->> 'id') between 1 and 100 and length(p_space ->> 'id') between 1 and 100, false) then
    raise exception 'bad id';
  end if;
  insert into profiles (id, auth_id, name, color)
  values (
    p_user ->> 'id', v_uid,
    coalesce(nullif(trim(left(trim(p_user ->> 'name'), 60)), ''), 'Я'),
    case when p_user ->> 'color' ~ '^#[0-9A-Fa-f]{6}$' then p_user ->> 'color' else '#5e5952' end
  );
  insert into spaces (id, name, type)
  values (p_space ->> 'id', coalesce(nullif(left(p_space ->> 'name', 200), ''), 'Личное'), 'personal');
  insert into space_members (space_id, user_id) values (p_space ->> 'id', p_user ->> 'id');
  return jsonb_build_object('created', true, 'userId', p_user ->> 'id', 'spaceId', p_space ->> 'id');
end
$$;

commit;
