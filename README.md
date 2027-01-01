# TrackMe Community Edition

A local-first task and time-management web app for individuals and small teams. Built with React, TypeScript, Vite and IndexedDB (Dexie). The optional self-hosted sync stack uses Supabase; it also includes a restricted MCP task connector.

## What you can do

- Organize tasks, nested lists, folders, tags, priorities, and due dates; use smart lists and a calendar view.
- Track focused time, use the Pomodoro timer, and export/import task backups.
- Keep working offline in an installable progressive web app.
- With a separately configured server: sync devices, share lists with owner/editor/viewer roles, assign tasks, comment, and subscribe to external calendars. These server integrations are experimental and require your own security review before use with sensitive data.
- With a separately configured OAuth server: list, search and create tasks through MCP with access limited to the authorized account.

The current UI is in Russian. Internationalization is a welcome contribution.

## Quick start (local only)

Requires Node.js 22 or later. Do not copy any configuration or data from a private installation.

```sh
npm ci
npm run dev -- --mode offline
```

Open `http://127.0.0.1:4174`. No account or Supabase project is required. Tasks are stored in the browser's IndexedDB database `TrackMe-Community`. Use a separate browser profile for testing. Clearing site data or replacing the browser profile can remove local tasks; export backups regularly and keep them private.

A synthetic collaboration demo is available with `npm run dev -- --mode fake`. It runs a fake server locally, uses only fictional accounts and does not contact a real service. Its browser storage is separate from the original application. Do not use real credentials in this mode.

## Build and test

```sh
npm run check
npm test
npm run test:sql
npm run build -- --mode offline
npm run preview
```

Preview: `http://127.0.0.1:4175`. With no environment variables, the default development and production builds are local only. The optional SQL harness can be run with PGlite (see `docs/SELF_HOSTING.md`).

## Optional self-hosting

Read [the self-hosting notes](docs/SELF_HOSTING.md) and [security policy](SECURITY.md) before enabling any integrations. Always use a new database project, new keys, and a dedicated origin. Never connect this edition to an existing private TrackMe database or reuse its OAuth clients. The offline edition needs no credentials at all.

## Project status

This is the initial community release derived from an independently developed personal task tracker. It is not a hosted service and makes no claims about production-scale adoption or guarantees of recovery. The optional cloud modules are provided for evaluation and development; do not rely on them for critical data until your own deployment has been tested.

Issues and pull requests for accessibility, translations, test coverage, documentation and safe self-hosting are welcome. See [Contributing](CONTRIBUTING.md).

[Русская документация](README.ru.md)

## License

Apache License 2.0. See [LICENSE](LICENSE). Third-party dependencies and fonts retain their own licenses.
