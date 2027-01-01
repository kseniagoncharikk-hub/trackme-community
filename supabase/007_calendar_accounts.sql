-- Calendar accounts connected by login: for now iCloud, with an Apple ID and an app-specific
-- password. Run once in SQL Editor after 006_comments_fixes.sql.
--
-- The password is stored only encrypted by the calendar proxy (api/calendar.ts) with a key that
-- lives in the Vercel settings, so this table alone doesn't open anyone's iCloud. Owned by the
-- account, like `calendars`: never shared with anyone in a shared space.

create table public.calendar_accounts (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid not null default auth.uid() references auth.users on delete cascade,
  provider text not null check (provider in ('icloud')),
  login text not null check (char_length(login) between 3 and 320),
  secret text not null check (char_length(secret) between 1 and 1000),
  created_at timestamptz not null default now(),
  unique (auth_id, provider, login)
);

alter table public.calendar_accounts enable row level security;

create policy "calendar_accounts: mine" on public.calendar_accounts for all
  using (auth_id = auth.uid())
  with check (auth_id = auth.uid());
