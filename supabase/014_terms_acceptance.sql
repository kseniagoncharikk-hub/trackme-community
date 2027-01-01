-- Who accepted which version of the terms, and when. Run once in SQL Editor after 013_profile_limits.sql.
-- Changes no stored data. Accounts created earlier get no row.
--
-- The sign-up form sends the accepted version with the new user. The user can edit their own metadata
-- later, so the server copies it on creation, with its own clock, to a table no client can reach.
begin;

create table public.terms_acceptances (
  auth_id uuid not null references auth.users on delete cascade,
  version text not null,
  accepted_at timestamptz not null default now(),
  primary key (auth_id, version)
);
alter table public.terms_acceptances enable row level security;
revoke all on table public.terms_acceptances from public, anon, authenticated;

create function public.record_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Anything else isn't a version the form sends; an account made by hand in the dashboard has none.
  if new.raw_user_meta_data ->> 'terms_version' ~ '^[0-9]{1,3}\.[0-9]{1,3}$' then
    insert into public.terms_acceptances (auth_id, version) values (new.id, new.raw_user_meta_data ->> 'terms_version');
  end if;
  return new;
end
$$;
revoke execute on function public.record_terms() from public, anon, authenticated;

create trigger record_terms after insert on auth.users
  for each row execute function public.record_terms();

commit;
