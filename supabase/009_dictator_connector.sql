-- Apply before enabling Allow Dynamic OAuth Apps. Existing manual clients keep their grants.
begin;

alter table public.connector_clients
  add column if not exists allow_dictator boolean not null default false;

-- The existing personal ChatGPT entry identifies the owner and the exact MCP resource.
update public.connector_clients set allow_dictator = true
where client_id = '00000000-0000-0000-0000-000000000000';

create or replace function public.connector_dictator_request_valid(
  request_row auth.oauth_authorizations, client_row auth.oauth_clients
) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(
    client_row.registration_type::text = 'dynamic'
    and client_row.client_name = 'Dictator'
    and client_row.client_type::text = 'public'
    and client_row.token_endpoint_auth_method = 'none'
    and client_row.deleted_at is null
    and client_row.redirect_uris = request_row.redirect_uri
    and request_row.redirect_uri ~ '^http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/callback$'
    and substring(request_row.redirect_uri from ':([0-9]{1,5})/callback$')::int between 1 and 65535
    and lower(request_row.code_challenge_method::text) = 's256'
    and request_row.code_challenge ~ '^[A-Za-z0-9_-]{43}$'
    and coalesce(request_row.state, '') <> ''
    and exists (
      select 1 from public.connector_clients c
      where c.allow_dictator and c.enabled and c.resource = request_row.resource
    ), false);
$$;
revoke all on function public.connector_dictator_request_valid(auth.oauth_authorizations, auth.oauth_clients)
  from public, anon, authenticated, trackme_connector;

-- Auth also checks the registered URI and verifies PKCE at code exchange. This gate
-- applies the narrower policy on every dynamic authorization, including repeat sign-ins.
create or replace function public.connector_guard_dynamic_authorization() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  registration auth.oauth_clients;
begin
  select * into registration from auth.oauth_clients where id = new.client_id;
  if registration.registration_type::text = 'dynamic'
    and (
      not public.connector_dictator_request_valid(new, registration)
      or (
        new.user_id is not null and not exists (
          select 1 from public.connector_clients c
          where c.owner_id = new.user_id and c.allow_dictator and c.enabled and c.resource = new.resource
        )
      )
    )
  then
    raise exception 'Dynamic OAuth authorization is not permitted';
  end if;
  return new;
end
$$;
revoke all on function public.connector_guard_dynamic_authorization() from public, anon, authenticated, trackme_connector;
drop trigger if exists trackme_guard_dynamic_authorization on auth.oauth_authorizations;
create trigger trackme_guard_dynamic_authorization
  before insert or update of client_id, redirect_uri, code_challenge, code_challenge_method, state, resource, user_id, status
  on auth.oauth_authorizations
  for each row execute function public.connector_guard_dynamic_authorization();

-- Called after Supabase records consent and before the browser returns the code.
-- The authenticated user, client, resource, and proof of consent all come from Auth.
create or replace function public.connector_admit_dictator(p_authorization_id text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := auth.uid();
  pending_request auth.oauth_authorizations;
  registration auth.oauth_clients;
begin
  if owner is null or auth.jwt()->>'role' is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null then
    raise exception 'TrackMe session required';
  end if;

  select * into pending_request from auth.oauth_authorizations
  where authorization_id = p_authorization_id and user_id = owner
    and status = 'approved' and expires_at > now();
  if not found then raise exception 'TrackMe connection not permitted'; end if;

  select * into registration from auth.oauth_clients where id = pending_request.client_id;
  if not public.connector_dictator_request_valid(pending_request, registration)
    or not exists (
      select 1 from public.connector_clients c
      where c.owner_id = owner and c.allow_dictator and c.enabled and c.resource = pending_request.resource
    )
    or not exists (
      select 1 from auth.oauth_consents c
      where c.user_id = owner and c.client_id = registration.id and c.revoked_at is null
    )
  then
    raise exception 'TrackMe connection not permitted';
  end if;

  insert into public.connector_clients (client_id, owner_id, resource)
  values (registration.id::text, owner, pending_request.resource)
  on conflict (client_id) do nothing;

  if not exists (
    select 1 from public.connector_clients c
    where c.client_id = registration.id::text and c.owner_id = owner
      and c.enabled and c.resource = pending_request.resource
  ) then raise exception 'TrackMe connection not permitted'; end if;
end
$$;
revoke all on function public.connector_admit_dictator(text) from public, anon, authenticated, trackme_connector;
grant execute on function public.connector_admit_dictator(text) to authenticated;

commit;
