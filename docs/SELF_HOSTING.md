# Optional self-hosting (experimental)

Local mode does not require infrastructure. For cloud evaluation, create a **new, empty** Supabase project and a separate deployment. Never use the database, project ref, OAuth clients, encryption key, hostname, client sessions, or backups of a private deployment. Never apply migrations to an existing project. Keep the public repository free of data and real configuration.

1. Configure Supabase Auth email verification and secure redirect URLs; do not disable email confirmation. Test registration, account recovery and access between two disposable accounts.
2. For a fresh project only, enable Data API, disable automatic API grants for new tables, and enable automatic RLS. Review and apply `supabase/schema.sql`, then `002` through `007` in order, then `010_explicit_api_grants.sql` to grant only the needed authenticated access, then `011` through `016` (invitation access, deletion of an owner's account, profile limits, accepted terms, feedback, plans and feature access). Verify row-level security with separate authenticated accounts and all three sharing roles. The connector migrations `008` and `009` are optional; leave them disabled until OAuth has been reviewed for your own installation. The SQL files are not a migration plan for an existing deployment.
3. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the frontend (see `.env.example`). Only a publishable key or legacy **anon** JWT belongs in the Vite config. Never expose a service-role key. Do not commit `.env` files.
4. Configure `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` as server environment variables for `api/calendar.ts` and `api/mcp.ts`, using the same new project. For local server functions, export the server variables in the shell before launching Vite. In Vercel, configure them in that separate project only.
5. For optional iCloud CalDAV, configure a new randomly generated 32-byte base64 `CALENDAR_SECRET_KEY` server-side (e.g. `openssl rand -base64 32`). Treat it as secret. Test only with disposable calendars/accounts. The calendar proxy uses an allowlist and encrypts app-specific passwords. Do not enable this integration before reviewing storage, request limits, and logging.
6. For MCP, set `TRACKME_MCP_URL` to your own HTTPS `/api/mcp` endpoint and optionally `TRACKME_CONNECTOR_OWNER_ID` to your dedicated test account. Register clients explicitly in `connector_clients` and enable the token hook from `008`. Update the **example** plugin manifest for your own OAuth client. The optional `009` dynamic authorization flow requires the corresponding Supabase Auth tables and a deliberate opt-in; its placeholder client ID is not a working client. Do not enable dynamic registration unless you have tested its consent and token constraints.
7. Use the `public` schema only with RLS enabled. Apply your host's rate limits. Verify positive and negative permissions in an isolated environment, then test backup and restore before entering sensitive data.

## Completion sound

To build with your own completion sound, put it at `src/assets/sounds/complete.local.wav`. Git ignores this file, and the build log names the sound it used. Without it the bundled `complete.wav` is used.

## Updating a database that already has 010

`011_invite_access.sql`, `012_owner_deletion.sql` and `013_profile_limits.sql` are separate files that can be applied to a database with data. Take a backup first and try them on a copy. Each runs in one transaction: on an error nothing of that file is applied. None deletes data; `012` gives shared spaces that already lost their owner to an editor, when there is one. The client from before these files keeps working with them, and the other way round.

### Spaces without an owner

Accounts deleted before `012` left their spaces behind. This lists them without showing names or contents:

```sql
select s.type, count(*) as spaces, sum((select count(*) from public.records r where r.space_id = s.id)) as records
from public.spaces s
where not exists (select 1 from public.space_members m where m.space_id = s.id and m.role = 'owner')
group by s.type;
```

After `012` only personal spaces of deleted people and shared spaces with nobody but viewers can remain. They hold personal data nobody can manage: decide about deleting them yourself, after a backup.

## Feedback

After `015_feedback.sql` the sidebar shows «Обратная связь», and the people listed in `product_owners` also see «Обращения» (`/feedback`). Without the migration neither shows. The list of owners can only be changed from the database side, in the SQL Editor; replace the address with that of an existing account:

```sql
insert into public.product_owners (auth_id)
select id from auth.users where lower(email) = lower('owner@example.com') and email_confirmed_at is not null
on conflict do nothing
returning auth_id;
```

One row back means it worked. To take the role away, delete the row from `product_owners`.

What is stored: category, text, time, the author's profile id, app version, kind of device, browser and system with their main version, an optional screenshot, and the owner's status, priority, comment and link to the original. Task contents, page addresses, IP addresses and full user agents are not. Screenshots are redrawn as JPEG on the device (up to 512 KB), kept in a table without API access and limited to 10 per person and 50 MB in total; past that, messages are saved without the picture. Everything a person sent is deleted with their account. Nothing else is deleted automatically: the owner deletes single messages on the page. There are no email notifications.

`VITE_APP_VERSION` names the build in new messages; the default is the version in `package.json`.

## Plans and feature access

`016_access.sql` is the groundwork for plans; the app doesn't use it yet and nothing changes for users. A feature is open when its stage in `access.features` allows it **and** the account's plan is high enough. An account without a row in `access.grants` is Community. All of it can only be changed from the database side, in the SQL Editor.

Giving a dedicated test account Pro for 30 days; replace the address. Test grants must end within 180 days:

```sql
insert into access.grants (auth_id, plan, source, ends_at, note)
select id, 'pro', 'test', now() + interval '30 days', 'why'
from auth.users where lower(email) = lower('tester@example.com') and email_confirmed_at is not null
returning id, ends_at;
```

One row back means it worked. A feature in the `testing` stage also needs the account in `access.testers`. To take the plan back early:

```sql
update access.grants set revoked_at = now()
where source = 'test' and revoked_at is null
  and auth_id = (select id from auth.users where lower(email) = lower('tester@example.com'));
```

For a new feature:

- Add it to `access.features` in its own migration, with the stage `off`.
- Its server functions call `access.require_feature('key')` first. What only runs in the browser can be hidden but not protected.
- Keep its data in new tables: the current app stops syncing when it receives a record of a kind it doesn't know.
- When a plan ends, reading, exporting and deleting stay possible; only creating and changing stop.

To undo the migration while no feature uses it: `begin; drop function public.my_access(); drop schema access cascade; commit;`

## SQL regression checks

The scripts use PGlite, a local PostgreSQL-compatible engine with mock Auth tables, not a live Supabase account. With development dependencies installed, run:

```sh
npm run test:sql
```

These regression checks do not replace testing actual Supabase Auth, deployment configuration and RLS. Keep backups private. The in-app JSON export is a task/list/folder/tag backup, **not** a complete server backup (e.g. it does not export every comment, calendar, account, permission, or credential). Maintain an independent database backup and test restoration in a separate disposable project.

## Sign-up

- Email links return to two addresses: `/` after confirming a new account and `/settings` after a password reset. Allow both in Supabase Auth → URL Configuration, with the Site URL set to the front page.
- `VITE_TERMS_URL`, `VITE_PRIVACY_URL` and `VITE_TERMS_VERSION` together add a required checkbox to the sign-up form: 18 or older, terms accepted, privacy policy read. `014_terms_acceptance.sql` records the version and the time; apply it first, since without it nothing is recorded. `/terms` and `/privacy` on the same site work: the service worker keeps them out of the cached app. Serve them before the catch-all rewrite to `index.html`.
- `VITE_CALENDARS=off` hides connecting Google and Apple calendars when `api/calendar` isn't published.
- New passwords need 8 characters in the app. Set the same minimum in Supabase Auth, which is what enforces it.
