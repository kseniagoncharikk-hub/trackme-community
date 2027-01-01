-- Fresh Community project only. Apply after schema.sql and 002-007.
-- Do not apply to a private deployment. RLS stays enabled on every table.
-- Works with automatic Data API table grants disabled.
revoke all on table public.profiles, public.spaces, public.space_members,
  public.records, public.invites, public.notifications, public.calendars,
  public.calendar_accounts from public, anon, authenticated;

grant usage on schema public to authenticated;
grant select on table public.profiles, public.spaces, public.space_members,
  public.records, public.invites, public.notifications to authenticated;

-- Calendar subscriptions and encrypted calendar accounts are owned by the
-- authenticated account. Other app writes use restricted RPCs.
grant select, insert, delete on table public.calendars to authenticated;
grant select, insert, update, delete on table public.calendar_accounts to authenticated;

revoke execute on function public.is_member(text) from public, anon;
grant execute on function public.is_member(text) to authenticated;
revoke execute on function public.names_in(text, text) from authenticated;
