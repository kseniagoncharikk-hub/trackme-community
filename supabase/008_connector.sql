-- Run after 007. Configure connector_clients and enable the token hook before connecting.
begin;
create role trackme_connector nologin noinherit;
grant trackme_connector to authenticator;
grant usage on schema public, auth to trackme_connector;
grant select on public.records to trackme_connector;
grant execute on function public.is_member(text) to trackme_connector;

create table public.connector_clients (
  client_id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  resource text not null check (resource like 'https://%/api/mcp'),
  enabled boolean not null default true
);
alter table public.connector_clients enable row level security;
revoke all on public.connector_clients from public, anon, authenticated, trackme_connector;

-- Dedicated role prevents the connector token from invoking existing update/delete RPCs.
create function public.connector_token_hook(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  claims jsonb := event->'claims';
  client text := coalesce(event->>'client_id', event->'claims'->>'client_id');
  config public.connector_clients;
begin
  if client is not null then
    select * into config from connector_clients where client_id = client and enabled;
    if not found or config.owner_id::text <> event->>'user_id' then
      raise exception 'OAuth client not permitted';
    end if;
    claims := claims || jsonb_build_object('role', 'trackme_connector', 'aud', config.resource, 'client_id', client);
  end if;
  return jsonb_build_object('claims', claims);
end
$$;
revoke execute on function public.connector_token_hook(jsonb) from public, anon, authenticated, trackme_connector;
grant execute on function public.connector_token_hook(jsonb) to supabase_auth_admin;

create table public.connector_requests (
  owner_id uuid not null references auth.users(id) on delete cascade,
  request_id text not null,
  input jsonb not null,
  result jsonb not null,
  primary key (owner_id, request_id)
);
alter table public.connector_requests enable row level security;
revoke all on public.connector_requests from public, anon, authenticated, trackme_connector;

create function public.connector_create_task(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  owner uuid := auth.uid();
  profile text := public.my_profile();
  space text := p_input->>'spaceId';
  list text := p_input->>'listId';
  request text := p_input->>'requestId';
  previous public.connector_requests;
  task jsonb;
  task_id text := gen_random_uuid()::text;
  stamp timestamptz := clock_timestamp();
  day text := p_input->>'dueDate';
  task_time text := p_input->>'dueTime';
begin
  if owner is null or profile is null or not exists (
    select 1 from connector_clients where client_id = auth.jwt()->>'client_id'
      and owner_id = owner and enabled and resource = auth.jwt()->>'aud'
  ) then raise exception 'Connector not authorized'; end if;
  if jsonb_typeof(p_input) <> 'object' or exists (
    select 1 from jsonb_object_keys(p_input) k where k not in ('requestId','spaceId','listId','title','notes','priority','dueDate','dueTime')
  ) then raise exception 'Invalid input'; end if;
  if request is null or length(request) not between 1 and 100
    or jsonb_typeof(p_input->'title') is distinct from 'string'
    or length(trim(p_input->>'title')) not between 1 and 1000
    or (p_input ? 'notes' and jsonb_typeof(p_input->'notes') <> 'string')
    or length(coalesce(p_input->>'notes','')) > 10000
    or coalesce(p_input->>'priority','0') not in ('0','1','2','3')
    then raise exception 'Invalid task'; end if;
  if day is not null and (day !~ '^\d{4}-\d{2}-\d{2}$' or to_char(day::date,'YYYY-MM-DD') <> day) then raise exception 'Invalid date'; end if;
  if task_time is not null and (day is null or task_time !~ '^([01]\d|2[0-3]):[0-5]\d$') then raise exception 'Invalid time'; end if;
  if coalesce(public.my_role(space),'') not in ('owner','editor') then raise exception 'No write access'; end if;
  perform 1 from records where space_id = space and id = list and kind = 'list' and not deleted for share;
  if not found then raise exception 'List not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner::text || ':' || request, 0));
  select * into previous from connector_requests where owner_id = owner and request_id = request;
  if found then
    if previous.input <> p_input then raise exception 'Request key reused with different input'; end if;
    return previous.result;
  end if;
  task := jsonb_strip_nulls(jsonb_build_object(
    'id',task_id, 'spaceId',space, 'createdBy',profile, 'createdAt',stamp, 'updatedAt',stamp,
    'title',trim(p_input->>'title'), 'notes',coalesce(p_input->>'notes',''), 'listId',list,
    'status','active', 'priority',coalesce(p_input->>'priority','0')::int,
    'tags','[]'::jsonb, 'order',extract(epoch from stamp)*1000, 'dueDate',day, 'dueTime',task_time
  ));
  insert into records(id,space_id,kind,data,deleted,updated_at,server_updated_at)
  values(task_id,space,'task',task,false,stamp,stamp);
  insert into connector_requests values(owner,request,p_input,task);
  return task;
end
$$;
revoke execute on function public.connector_create_task(jsonb) from public, anon, authenticated;
grant execute on function public.connector_create_task(jsonb) to trackme_connector;

-- Removing/disabling a registered client also stops reads before token expiry.
create function public.connector_enabled() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from connector_clients where client_id = auth.jwt()->>'client_id'
    and owner_id = auth.uid() and enabled and resource = auth.jwt()->>'aud')
$$;
revoke execute on function public.connector_enabled() from public, anon, authenticated;
grant execute on function public.connector_enabled() to trackme_connector;
create policy "connector: registered client and task data only" on public.records
as restrictive for select to trackme_connector
using (kind in ('task','list') and not deleted and public.connector_enabled());
commit;
