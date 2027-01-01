-- Calendar subscriptions: a name and the secret iCal link of a Google, iCloud
-- or Outlook calendar. Owned by the account, not a space: the link opens the
-- whole calendar, so it is never shared with a partner in a shared space.
-- The calendar proxy (api/calendar.ts) reads the link with the user's own token.
-- Run once in SQL Editor after 002.

create table public.calendars (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  url text not null check (char_length(url) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index calendars_owner on public.calendars (auth_id);

alter table public.calendars enable row level security;

create policy "calendars: mine" on public.calendars for all
  using (auth_id = auth.uid())
  with check (auth_id = auth.uid());
