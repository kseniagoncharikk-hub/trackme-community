-- Plans and release stages. Run once in SQL Editor after 015_feedback.sql.
-- Only adds objects; changes no stored data and limits nothing that exists.
--
-- A feature is open when both hold: its release stage allows it, and the account's plan is high enough.
-- An account without a grant is Community, so existing and new accounts need no row here.
--
-- The tables live in a schema of their own, which the Data API doesn't serve and its roles can't enter.
-- The app only asks `my_access`; nothing it can call changes a plan. Grants are made from the database
-- side: see "Plans and feature access" in docs/SELF_HOSTING.md.
begin;

create schema access;
revoke all on schema access from public, anon, authenticated;

-- Why an account has more than Community, and until when. Rows are ended or revoked, not edited.
create table access.grants (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid not null references auth.users on delete cascade,
  plan text not null check (plan in ('pro', 'team')),
  source text not null check (source in ('test', 'manual', 'subscription')),
  starts_at timestamptz not null default now(),
  -- Null is without an end.
  ends_at timestamptz check (ends_at > starts_at),
  revoked_at timestamptz,
  note text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now(),
  -- A forgotten test account must not keep a paid plan.
  constraint test_grants_end check (source <> 'test' or coalesce(ends_at <= starts_at + interval '180 days', false))
);
create index grants_by_account on access.grants (auth_id);

create table access.features (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,49}$'),
  min_plan text not null check (min_plan in ('community', 'pro', 'team')),
  -- 'off' for everyone, 'testing' for the accounts in `testers`, 'released' for everyone with the plan.
  stage text not null default 'off' check (stage in ('off', 'testing', 'released'))
);

create table access.testers (
  auth_id uuid not null references auth.users on delete cascade,
  feature text not null references access.features on delete cascade,
  ends_at timestamptz not null check (isfinite(ends_at)),
  primary key (auth_id, feature)
);

alter table access.grants enable row level security;
alter table access.features enable row level security;
alter table access.testers enable row level security;

create function access.plan_rank(p_plan text) returns int
language sql immutable set search_path = '' as $$
  select case p_plan when 'community' then 0 when 'pro' then 1 when 'team' then 2 end
$$;

-- The highest plan in force now. Worked out from the dates each time, so a plan ends on time
-- even when nothing runs to end it.
create function access.plan_of(p_account uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select plan from access.grants
    where auth_id = p_account and revoked_at is null and starts_at <= now() and (ends_at is null or ends_at > now())
    order by access.plan_rank(plan) desc
    limit 1
  ), 'community')
$$;

-- False for an unknown feature and for nobody signed in.
create function access.allows(p_account uuid, p_feature text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_account is not null and exists (
    select 1 from access.features f
    where f.key = p_feature
      and access.plan_rank(access.plan_of(p_account)) >= access.plan_rank(f.min_plan)
      and (f.stage = 'released' or (f.stage = 'testing' and exists (
        select 1 from access.testers t where t.auth_id = p_account and t.feature = f.key and t.ends_at > now()
      )))
  )
$$;

-- For server functions of a feature: call it first. They must be security definer, like the others here.
create function access.require_feature(p_feature text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not access.allows(auth.uid(), p_feature) then
    raise exception 'feature not available';
  end if;
end
$$;

-- What the app may show. Names only what is open to the caller: an unreleased feature isn't mentioned.
create function public.my_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'plan', access.plan_of(auth.uid()),
    'features', coalesce((select jsonb_agg(key order by key) from access.features where access.allows(auth.uid(), key)), '[]')
  )
$$;

revoke all on all tables in schema access from public, anon, authenticated;
revoke execute on all functions in schema access from public, anon, authenticated;
revoke execute on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

commit;
