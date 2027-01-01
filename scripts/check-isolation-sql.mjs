import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

// No network or Supabase credentials: mock Auth in a disposable local SQL engine.
const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite')
const db = new PGlite()
try {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to public;
  `)
  for (const file of ['schema.sql','002_records_key_per_space.sql','003_calendars.sql','004_sharing.sql','005_comments.sql','006_comments_fixes.sql','007_calendar_accounts.sql','010_explicit_api_grants.sql','011_invite_access.sql','012_owner_deletion.sql','013_profile_limits.sql']) {
    await db.exec(readFileSync(new URL('../supabase/' + file, import.meta.url), 'utf8'))
  }
  const owner = '00000000-0000-4000-8000-000000000001'
  const guest = '00000000-0000-4000-8000-000000000002'
  const unverified = '00000000-0000-4000-8000-000000000003'
  await db.query('insert into auth.users values($1,$2,now()),($3,$4,now()),($5,$6,null)',[owner,'owner@example.com',guest,'guest@example.com',unverified,'unverified@example.com'])
  await db.query("insert into profiles(id,auth_id,name,color) values('owner',$1,'Owner','black'),('guest',$2,'Guest','blue'),('unverified',$3,'Unverified','green')",[owner,guest,unverified])
  await db.exec(`
    insert into spaces(id,name,type) values('owner-private','Owner private','personal'),('guest-private','Guest private','personal'),('shared','Demo','shared');
    insert into space_members values('owner-private','owner','owner'),('guest-private','guest','owner'),('shared','owner','owner'),('shared','guest','viewer');
    insert into records(id,space_id,kind,data,updated_at) values
      ('private','owner-private','task','{"title":"Owner private"}',now()),
      ('private','guest-private','task','{"title":"Guest private"}',now()),
      ('task','shared','task','{"title":"Shared task","createdBy":"owner"}',now()),
      ('comment','shared','comment','{"taskId":"task","text":"Owner comment","createdBy":"owner"}',now());
  `)
  const as = async user => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user ?? ''])
    await db.exec(user ? 'set role authenticated' : 'set role anon')
  }
  const push = row => db.query('select push_records($1) result', [JSON.stringify([row])])
  const row = (space_id,id,kind,data,deleted=false) => ({space_id,id,kind,data,deleted,updated_at:new Date().toISOString()})
  await as(guest)
  assert.deepEqual((await db.query('select distinct space_id from records order by space_id')).rows.map(r=>r.space_id),['guest-private','shared'])
  await assert.rejects(push(row('owner-private','private','task',{title:'Invalid'})),/not a member/)
  await assert.rejects(db.query("update records set deleted=true where space_id='shared' returning id"),/permission denied/)
  assert.equal((await push(row('shared','task','task',{title:'Invalid'}))).rows[0].result.length,1)
  assert.equal((await push(row('shared','task','comment',{taskId:'task',text:'Invalid'}))).rows[0].result.length,1)
  assert.equal((await push(row('shared','comment','comment',{taskId:'task',text:'Invalid'}))).rows[0].result.length,1)
  assert.equal((await push(row('shared','guest-comment','comment',{taskId:'task',text:'Guest comment',createdBy:'owner'}))).rows[0].result.length,0)
  assert.equal((await db.query("select data->>'createdBy' who from records where id='guest-comment'")).rows[0].who,'guest')
  await as(owner)
  await db.query("insert into calendars(name,url) values('Owner calendar','https://calendar.google.com/example')")
  await db.query("insert into calendar_accounts(provider,login,secret) values('icloud','owner@example.com','fake-encrypted-value')")
  await assert.rejects(db.query("select invite_member('owner-private','unverified@example.com','viewer','Private')"),/only owners and editors invite/)
  const invitation = (await db.query("select invite_member('shared','unverified@example.com','viewer','Demo') result")).rows[0].result
  await as(guest)
  assert.equal((await db.query('select * from calendars')).rows.length,0)
  assert.equal((await db.query('select * from calendar_accounts')).rows.length,0)
  await assert.rejects(db.query("insert into calendars(auth_id,name,url) values($1,'Invalid','https://calendar.google.com/example')",[owner]),/row-level security/)
  await as(unverified)
  assert.equal((await db.query('select * from records')).rows.length,0)
  assert.equal((await db.query('select * from my_invites()')).rows.length,0)
  await assert.rejects(db.query('select accept_invite($1)',[invitation.token]),/invite not found/)
  await db.exec('reset role')
  await db.query('update auth.users set email_confirmed_at=now() where id=$1',[unverified])
  await as(unverified)
  assert.equal((await db.query('select accept_invite($1) space',[invitation.token])).rows[0].space,'shared')
  assert.deepEqual((await db.query('select distinct space_id from records')).rows.map(r=>r.space_id),['shared'])
  await as(null)
  await assert.rejects(db.query('select * from records'),/permission denied/)
  await assert.rejects(db.query('select * from profiles'),/permission denied/)
  await assert.rejects(db.query("select push_records('[]')"),/permission denied/)
  console.log('SQL isolation: separate private spaces, viewer rights, comment authorship, calendar privacy, verified invitations, anonymous access — passed')
} finally { await db.close() }
