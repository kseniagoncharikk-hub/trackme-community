import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

// Checks for 016. No network or Supabase credentials: mock Auth in a disposable local SQL engine.
const { PGlite } = await import('@electric-sql/pglite')
const db = new PGlite()
const migrate = (file) => db.exec(readFileSync(new URL('../supabase/' + file, import.meta.url), 'utf8'))
const rows = async (sql, params) => (await db.query(sql, params)).rows
const people = { before: 1, tester: 2, other: 3 }
const uuid = (who) => `00000000-0000-4000-8000-${String(people[who]).padStart(12, '0')}`
const admin = () => db.exec('reset role')
const as = async (who) => {
  await admin()
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [who ? uuid(who) : ''])
  await db.exec(`set role ${who ? 'authenticated' : 'anon'}`)
}
const register = async (who, metadata = {}) => {
  await admin()
  await db.query('insert into auth.users values($1,$2,now(),$3)', [uuid(who), `${who}@example.com`, metadata])
  await as(who)
  await db.query('select claim_account($1,$2)', [{ id: who, name: who }, { id: `${who}-personal` }])
  await push(who)
}
const push = async (who) => {
  await as(who)
  await db.query('select push_records($1)', [JSON.stringify([{ space_id: `${who}-personal`, id: 'task', kind: 'task', data: { title: who }, updated_at: new Date().toISOString() }])])
}
const access = async (who, plan, features, why) => {
  await as(who)
  assert.deepEqual((await rows('select my_access() a'))[0].a, { plan, features }, why)
}
const sql = async (text, params) => { await admin(); return db.query(text, params) }
const grant = (who, plan, source, ends, starts = '0 days') =>
  sql(`insert into access.grants(auth_id,plan,source,starts_at,ends_at) values($1,$2,$3,now()+$4::interval,now()+$5::interval)`, [uuid(who), plan, source, starts, ends])
const stage = (key, value) => sql('update access.features set stage=$2 where key=$1', [key, value])

try {
  // Like Supabase with automatic grants on: a new function or table is open until a migration closes it.
  await db.exec(`
    create role anon; create role authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    create schema auth;
    create table auth.users(id uuid primary key, email varchar(255), email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to public;
  `)
  for (const file of ['schema.sql', '002_records_key_per_space.sql', '003_calendars.sql', '004_sharing.sql', '005_comments.sql', '006_comments_fixes.sql', '007_calendar_accounts.sql', '010_explicit_api_grants.sql', '011_invite_access.sql', '012_owner_deletion.sql', '013_profile_limits.sql', '014_terms_acceptance.sql', '015_feedback.sql']) await migrate(file)

  // An account from before the migration keeps its data and is Community without any row.
  await register('before')
  await admin()
  const stored = async () => { await admin(); return rows('select space_id, id, kind, data, deleted, updated_at, server_updated_at from records order by space_id, id') }
  const kept = await stored()
  await migrate('016_access.sql')
  assert.deepEqual(await stored(), kept)
  await access('before', 'community', [])
  await push('before')

  // So is a new one, whatever it claims about itself.
  await register('tester', { plan: 'pro', role: 'owner' })
  await register('other')
  await access('tester', 'community', [])

  // A feature is closed until somebody opens it.
  await sql("insert into access.features(key,min_plan) values('pro_thing','pro'),('free_thing','community')")
  await access('before', 'community', [])
  await stage('free_thing', 'released')
  await access('before', 'community', ['free_thing'])

  // Nobody reaches the tables or the helpers, to change a plan or to read somebody else's.
  for (const who of ['tester', null]) {
    await as(who)
    for (const text of [
      `insert into access.grants(auth_id,plan,source) values('${uuid('tester')}','pro','manual')`,
      "update access.features set stage='released', min_plan='community'",
      `insert into access.testers values('${uuid('tester')}','pro_thing',now()+interval '1 day')`,
      'select * from access.grants', 'select * from access.features', 'select * from access.testers', 'delete from access.grants',
      `select access.plan_of('${uuid('other')}')`, `select access.allows('${uuid('other')}','pro_thing')`, "select access.require_feature('pro_thing')",
    ]) await assert.rejects(db.query(text), /permission denied/, `${who}: ${text}`)
  }
  await as(null)
  await assert.rejects(db.query('select my_access()'), /permission denied/)
  // Even if somebody later lets the API into the schema, nothing in it is open.
  await admin()
  assert.deepEqual(await rows("select p.proname, r.role from pg_proc p cross join (values ('anon'),('authenticated')) r(role) where p.pronamespace='access'::regnamespace and has_function_privilege(r.role,p.oid,'execute')"), [])
  assert.deepEqual(await rows("select c.relname, r.role from pg_class c cross join (values ('anon'),('authenticated')) r(role) where c.relnamespace='access'::regnamespace and c.relkind='r' and has_table_privilege(r.role,c.oid,'select,insert,update,delete')"), [])
  assert.deepEqual(await rows("select relname from pg_class where relnamespace='access'::regnamespace and relkind='r' and not relrowsecurity"), [])

  // Plan and stage are separate: either alone opens nothing.
  await sql("insert into access.testers values($1,'pro_thing',now()+interval '1 day'),($2,'pro_thing',now()+interval '1 day')", [uuid('tester'), uuid('other')])
  await grant('tester', 'pro', 'test', '30 days')
  await access('tester', 'pro', ['free_thing'], 'Pro, feature off')
  await stage('pro_thing', 'testing')
  await access('tester', 'pro', ['free_thing', 'pro_thing'])
  await access('other', 'community', ['free_thing'], 'tester without the plan')
  await grant('before', 'pro', 'manual', '30 days')
  await access('before', 'pro', ['free_thing'], 'Pro, not a tester')
  await stage('pro_thing', 'released')
  await access('before', 'pro', ['free_thing', 'pro_thing'])
  await access('other', 'community', ['free_thing'])

  // A server function of a feature refuses by itself, whatever the app shows.
  await sql("create function public.use_pro_thing() returns text language plpgsql security definer set search_path='' as $$ begin perform access.require_feature('pro_thing'); return 'done'; end $$")
  await as('before')
  assert.equal((await rows('select use_pro_thing() r'))[0].r, 'done')
  await as('other')
  await assert.rejects(db.query('select use_pro_thing()'), /feature not available/)
  await as(null)
  await assert.rejects(db.query('select use_pro_thing()'), /feature not available/)

  // Closing a feature, revoking and running out all work at once, and take no data away.
  await stage('pro_thing', 'off')
  await as('before')
  await assert.rejects(db.query('select use_pro_thing()'), /feature not available/)
  await stage('pro_thing', 'released')
  await sql('update access.grants set revoked_at=now() where auth_id=$1', [uuid('before')])
  await access('before', 'community', ['free_thing'])
  await sql("update access.grants set starts_at=now()-interval '2 days', ends_at=now()-interval '1 second' where auth_id=$1", [uuid('tester')])
  await access('tester', 'community', ['free_thing'])
  await push('tester')
  assert.equal((await stored()).length, 3)

  // A plan that hasn't started doesn't count; of several the highest does; Team includes Pro.
  await grant('other', 'pro', 'subscription', '40 days', '10 days')
  await access('other', 'community', ['free_thing'])
  await grant('other', 'pro', 'manual', '1 day')
  await grant('other', 'team', 'manual', '1 day')
  await access('other', 'team', ['free_thing', 'pro_thing'])

  // A tester's time runs out too.
  await stage('pro_thing', 'testing')
  await access('other', 'team', ['free_thing', 'pro_thing'])
  await sql("update access.testers set ends_at=now()-interval '1 second' where auth_id=$1", [uuid('other')])
  await access('other', 'team', ['free_thing'])

  // Test access always ends.
  for (const ends of ['null', "'infinity'", "now()+interval '400 days'"])
    await assert.rejects(sql(`insert into access.grants(auth_id,plan,source,ends_at) values($1,'pro','test',${ends})`, [uuid('tester')]), /test_grants_end/)
  await assert.rejects(sql("insert into access.testers values($1,'free_thing','infinity')", [uuid('tester')]), /check constraint/)

  // Everything here goes with the account.
  await sql('delete from auth.users where id=$1', [uuid('tester')])
  assert.equal((await rows('select 1 from access.grants where auth_id=$1 union all select 1 from access.testers where auth_id=$1', [uuid('tester')])).length, 0)

  // Undoing it, as documented, leaves the rest as it was.
  await sql('drop function public.use_pro_thing()')
  await db.exec('begin; drop function public.my_access(); drop schema access cascade; commit')
  await push('before')
  console.log('SQL access: Community by default, closed tables, plan and stage, expiry, test access, account deletion, undo — passed')
} finally { await db.close() }
