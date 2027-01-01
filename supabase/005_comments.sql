-- Comments on tasks in shared lists, and notifications for the bell. Run once in SQL Editor
-- after 004_sharing.sql.
--
-- Comments are records of kind 'comment', synced like tasks. Everyone in the space may comment,
-- viewers too; only the author changes a comment, and the owner of the space may also delete it.
-- Notifications are made here, on the server, when a change arrives: whoever made the change
-- may be offline by the time anyone looks.

alter table public.records drop constraint records_kind_check;
alter table public.records add constraint records_kind_check
  check (kind in ('task', 'list', 'folder', 'tag', 'comment'));

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles on delete cascade,
  actor_id text references public.profiles on delete set null,
  -- A copy: the person may leave the space later.
  actor_name text not null,
  kind text not null check (kind in ('assigned', 'mention', 'comment')),
  space_id text not null references public.spaces on delete cascade,
  task_id text not null,
  task_title text not null,
  -- The start of the comment.
  text text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create index notifications_mine on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;

-- Only mine, and only from spaces I'm still in. Changes only through the functions below.
create policy "notifications: mine" on public.notifications for select
  using (user_id = my_profile() and is_member(space_id));

create or replace function public.push_records(p_rows jsonb) returns void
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
    -- A row keeps its kind: a comment must not overwrite a task, nor the other way round.
    continue when v_exists and v_old.kind <> v_kind;

    -- Refused writes are skipped, not errors: one bad row must not block the rest of a device's upload forever.
    if v_kind = 'comment' then
      -- A deleted comment stays deleted; otherwise its author could bring back what the owner removed.
      continue when v_exists and v_old.deleted;
      v_ok := coalesce(v_old.data ->> 'createdBy', v_me) = v_me or (v_deleted and v_role = 'owner');
      if not v_deleted then
        v_ok := v_ok
          and coalesce(length(r -> 'data' ->> 'text') between 1 and 5000, false)
          -- Only on a task of the same space.
          and exists (
            select 1 from records t
            where t.space_id = v_space and t.id = r -> 'data' ->> 'taskId' and t.kind = 'task' and not t.deleted
          );
      end if;
      continue when not v_ok;
    else
      continue when v_role = 'viewer';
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
        and position(lower('@' || p.name) in lower(v_text)) > 0;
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
    where t.updated_at <= excluded.updated_at;
    get diagnostics v_count = row_count;
    continue when v_count = 0 or v_deleted;

    -- Someone else was just made the assignee.
    if v_kind = 'task' then
      v_to := r -> 'data' ->> 'assignedTo';
      if v_to is not null and v_to <> v_me and v_to is distinct from v_old.data ->> 'assignedTo'
         and exists (select 1 from space_members m where m.space_id = v_space and m.user_id = v_to) then
        insert into notifications (user_id, actor_id, actor_name, kind, space_id, task_id, task_title)
        values (v_to, v_me, v_me_name, 'assigned', v_space, r ->> 'id', left(coalesce(r -> 'data' ->> 'title', ''), 200));
      end if;
    end if;

    -- A new comment: the people it names, then whoever does the task and whoever created it.
    if v_kind = 'comment' and not v_exists then
      select data into v_task from records
      where space_id = v_space and id = r -> 'data' ->> 'taskId' and kind = 'task' and not deleted;
      if found then
        insert into notifications (user_id, actor_id, actor_name, kind, space_id, task_id, task_title, text)
        select distinct on (who) who, v_me, v_me_name, what, v_space, r -> 'data' ->> 'taskId',
          left(coalesce(v_task ->> 'title', ''), 200), left(v_text, 300)
        from (
          select jsonb_array_elements_text(v_mentions) as who, 'mention' as what, 0 as rank
          union all select v_task ->> 'assignedTo', 'comment', 1
          union all select v_task ->> 'createdBy', 'comment', 1
        ) c
        where who is not null and who <> v_me
          and exists (select 1 from space_members m where m.space_id = v_space and m.user_id = who)
        order by who, rank;
      end if;
    end if;
  end loop;
end
$$;

-- Marks mine as read: the given ones, or all of them when null. Old ones are cleared on the way.
create function public.read_notifications(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me text := my_profile();
begin
  update notifications set read = true
  where user_id = v_me and not read and (p_ids is null or id = any(p_ids));
  delete from notifications where user_id = v_me and created_at < now() - interval '60 days';
end
$$;

revoke execute on function public.read_notifications(uuid[]) from public, anon;
grant execute on function public.read_notifications(uuid[]) to authenticated;
