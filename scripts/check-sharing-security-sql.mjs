import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

// Regression checks for 011–014. No network or Supabase credentials: mock Auth in a disposable local SQL engine.
const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite')
const db = new PGlite()
const migrate = (file) => db.exec(readFileSync(new URL('../supabase/' + file, import.meta.url), 'utf8'))
const people = {}
const rows = async (sql, params) => (await db.query(sql, params)).rows
const admin = () => db.exec('reset role')
const as = async (who) => {
  await admin()
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [people[who]])
  await db.exec('set role authenticated')
}
const register = async (who, profile = {}) => {
  people[who] = `00000000-0000-4000-8000-${String(Object.keys(people).length + 1).padStart(12, '0')}`
  await admin()
  await db.query('insert into auth.users values($1,$2,now())', [people[who], `${who}@example.com`])
  await as(who)
  await db.query('select claim_account($1,$2)', [{ id: who, name: who, color: '#000000', ...profile }, { id: `${who}-personal`, name: 'Mine' }])
  await db.query('select push_records($1)', [JSON.stringify([{ space_id: `${who}-personal`, id: 'task', kind: 'task', data: { title: who }, updated_at: new Date().toISOString() }])])
}
const space = async (owner, id) => { await as(owner); await db.query('select create_shared_space($1,$1)', [id]) }
const invite = async (from, spaceId, to, role) => {
  await as(from)
  return (await rows('select invite_member($1,$2,$3,$1) result', [spaceId, `${to}@example.com`, role]))[0].result.token
}
const accept = async (who, token) => { await as(who); return db.query('select accept_invite($1)', [token]) }
const join = async (owner, spaceId, who, role) => accept(who, await invite(owner, spaceId, who, role))
const erase = async (who) => { await admin(); await db.query('delete from auth.users where id=$1', [people[who]]) }
const roles = async (spaceId) => {
  await admin()
  return Object.fromEntries((await rows('select user_id, role from space_members where space_id=$1', [spaceId])).map((r) => [r.user_id, r.role]))
}
const exists = async (spaceId) => { await admin(); return (await rows('select 1 from spaces where id=$1', [spaceId])).length === 1 }

try {
  // Like Supabase with automatic grants on: a new function or table is open until a migration closes it.
  await db.exec(`
    create role anon; create role authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to public;
  `)
  for (const file of ['schema.sql', '002_records_key_per_space.sql', '003_calendars.sql', '004_sharing.sql', '005_comments.sql', '006_comments_fixes.sql', '007_calendar_accounts.sql', '010_explicit_api_grants.sql']) await migrate(file)

  // A database that already lived through an owner's deletion.
  for (const who of ['gone', 'heir', 'watcher']) await register(who)
  await space('gone', 'left-with-editor')
  await join('gone', 'left-with-editor', 'watcher', 'viewer')
  await join('gone', 'left-with-editor', 'heir', 'editor')
  await space('gone', 'left-with-viewer')
  await join('gone', 'left-with-viewer', 'watcher', 'viewer')
  await erase('gone')
  assert.deepEqual(await roles('left-with-editor'), { heir: 'editor', watcher: 'viewer' })

  for (const file of ['011_invite_access.sql', '012_owner_deletion.sql', '013_profile_limits.sql', '014_terms_acceptance.sql']) await migrate(file)

  assert.deepEqual(await roles('left-with-editor'), { heir: 'owner', watcher: 'viewer' })
  // Nothing is deleted or handed to a viewer by the migration itself.
  assert.deepEqual(await roles('left-with-viewer'), { watcher: 'viewer' })
  assert.equal(await exists('gone-personal'), true)

  // Invitations are visible to those who invite, not to viewers or strangers.
  for (const who of ['owner', 'editor', 'viewer', 'stranger', 'alias', 'late']) await register(who)
  await space('owner', 'team')
  await join('owner', 'team', 'editor', 'editor')
  await join('owner', 'team', 'viewer', 'viewer')
  const pending = await invite('owner', 'team', 'late', 'viewer')
  for (const [who, count] of [['owner', 1], ['editor', 1], ['viewer', 0], ['stranger', 0], ['late', 0]]) {
    await as(who)
    assert.equal((await rows('select token, email from invites')).length, count, `${who} sees invitations`)
  }
  // The invited person still sees theirs, without the token, and it works.
  await as('late')
  assert.deepEqual((await rows('select space_name, role from my_invites()')), [{ space_name: 'team', role: 'viewer' }])
  await as('viewer')
  await db.query('select revoke_invite($1)', [pending])
  await assert.rejects(accept('stranger', pending), /invite not found/)
  await accept('late', pending)
  await assert.rejects(accept('late', pending), /invite not found/)

  // An editor can't come back through an invitation sent before they were removed, demoted or left.
  for (const [who, sql] of [
    ['owner', "select remove_member('team','editor')"],
    ['owner', "select set_member_role('team','editor','viewer')"],
    ['editor', "select remove_member('team','editor')"],
  ]) {
    const back = await invite('editor', 'team', 'alias', 'editor')
    await as(who)
    await db.exec(sql)
    await as('alias')
    assert.equal((await rows('select * from my_invites()')).length, 0)
    await assert.rejects(accept('alias', back), /invite not found/)
    await as('owner')
    await db.exec("select remove_member('team','editor')")
    await join('owner', 'team', 'editor', 'editor')
  }
  // The same for a row left from before the migration.
  const old = await invite('owner', 'team', 'alias', 'editor')
  await admin()
  await db.query("update invites set invited_by='stranger' where token=$1", [old])
  await as('alias')
  assert.equal((await rows('select invite_by_token($1) found', [old]))[0].found, null)
  await assert.rejects(accept('alias', old), /invite not found/)
  // An editor's role stays the owner's business.
  await as('editor')
  await assert.rejects(db.exec("select set_member_role('team','viewer','editor')"), /only the owner/)
  await assert.rejects(db.exec("select remove_member('team','owner')"), /not allowed/)

  // Deleting an account: nothing of it stays, and nobody else loses a space that has an editor.
  await space('owner', 'solo')
  await space('owner', 'readers')
  await join('owner', 'readers', 'viewer', 'viewer')
  await join('owner', 'team', 'stranger', 'editor')
  await space('stranger', 'not-owned')
  await join('stranger', 'not-owned', 'owner', 'editor')
  await erase('owner')
  assert.deepEqual(await roles('team'), { editor: 'owner', viewer: 'viewer', late: 'viewer', stranger: 'editor' })
  assert.deepEqual(await roles('not-owned'), { stranger: 'owner' })
  for (const id of ['owner-personal', 'solo', 'readers']) assert.equal(await exists(id), false, id)
  assert.equal((await rows("select 1 from records where space_id in ('owner-personal','solo','readers')")).length, 0)
  assert.equal((await rows("select 1 from records where space_id='editor-personal'")).length, 1)
  // The new owner really is one.
  await as('editor')
  await db.exec("select set_member_role('team','stranger','viewer')")
  await db.exec("select delete_shared_space('team')")
  assert.equal(await exists('team'), false)
  // Everyone deleted in one statement, owner and heirs alike.
  await space('editor', 'together')
  await join('editor', 'together', 'stranger', 'editor')
  await admin()
  await db.query('delete from auth.users where id = any($1)', [[people.editor, people.stranger]])
  assert.equal(await exists('together'), false)
  assert.equal(await exists('not-owned'), false)
  assert.equal((await rows("select 1 from spaces s where s.id not in ('gone-personal','left-with-viewer') and not exists (select 1 from space_members m where m.space_id=s.id and m.role='owner')")).length, 0)

  // A profile can't be made heavy or carry anything but a colour.
  await register('huge', { name: ` ${'x'.repeat(100_000)}`, color: 'url(https://example.com)' })
  await register('blank', { name: '  ', color: null })
  await admin()
  assert.deepEqual(await rows("select length(name)::int n, color from profiles where id='huge'"), [{ n: 60, color: '#5e5952' }])
  assert.deepEqual(await rows("select name from profiles where id='blank'"), [{ name: 'Я' }])
  await admin()
  await db.query("insert into auth.users values('00000000-0000-4000-8000-0000000000ff','ids@example.com',now())")
  people.ids = '00000000-0000-4000-8000-0000000000ff'
  await as('ids')
  await assert.rejects(db.query('select claim_account($1,$2)', [{ id: 'x'.repeat(101), name: 'n' }, { id: 's' }]), /bad id/)

  // The accepted terms are recorded once, by the server, and go with the account.
  await admin()
  const signUp = (id, terms) => db.query('insert into auth.users values($1,$2,null,$3)', [id, `${id}@example.com`, terms])
  const [agreed, odd, none] = ['a1', 'a2', 'a3'].map((n) => `00000000-0000-4000-8000-0000000000${n}`)
  await signUp(agreed, { terms_version: '1.0' })
  await signUp(odd, { terms_version: 'x'.repeat(1000) })
  await signUp(none, null)
  await db.query('update auth.users set raw_user_meta_data=$2 where id=$1', [agreed, { terms_version: '9.9' }])
  assert.deepEqual(await rows('select auth_id, version, accepted_at is not null dated from terms_acceptances'), [{ auth_id: agreed, version: '1.0', dated: true }])
  await as('heir')
  await assert.rejects(db.exec('select * from terms_acceptances'), /permission denied/)
  await assert.rejects(db.exec(`insert into terms_acceptances values('${none}','1.0')`), /permission denied/)
  await admin()
  await db.query('delete from auth.users where id=$1', [agreed])
  assert.equal((await rows('select 1 from terms_acceptances')).length, 0)

  // Helpers stay out of the API, and nothing in public is open without signing in.
  await admin()
  const open = await rows("select p.proname name, r.role from pg_proc p cross join (values ('anon'),('authenticated')) r(role) where p.pronamespace='public'::regnamespace and has_function_privilege(r.role,p.oid,'execute')")
  assert.deepEqual(open.filter((f) => f.role === 'anon'), [])
  for (const name of ['may_invite', 'release_spaces', 'join_invited', 'names_in', 'record_terms']) assert.equal(open.some((f) => f.name === name), false, name)
  assert.equal((await rows("select 1 from pg_tables where schemaname='public' and not rowsecurity")).length, 0)
  console.log('SQL sharing security: invitation visibility, stale invitations, owner deletion, profile limits, accepted terms, closed helpers — passed')
} finally { await db.close() }
