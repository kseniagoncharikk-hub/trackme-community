import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
// Optional test engine is installed outside the application, not shipped to users.
const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite')
const db = new PGlite()
await db.exec(`
create role anon; create role authenticated; create role authenticator; create role supabase_auth_admin;
create schema auth;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz default now());
-- The Auth service owns these tables in Supabase; PGlite only exercises our database boundary.
create table auth.oauth_clients (
  id uuid primary key, registration_type text, client_name text, client_type text,
  token_endpoint_auth_method text, redirect_uris text, deleted_at timestamptz
);
create table auth.oauth_authorizations (
  authorization_id text primary key, client_id uuid references auth.oauth_clients(id),
  user_id uuid references auth.users(id), status text, expires_at timestamptz,
  redirect_uri text, code_challenge_method text, code_challenge text, state text, resource text
);
create table auth.oauth_consents (user_id uuid, client_id uuid, revoked_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
grant usage on schema auth to public;
`)
const root = new URL('../supabase/', import.meta.url)
for (const file of ['schema.sql','002_records_key_per_space.sql','003_calendars.sql','004_sharing.sql','005_comments.sql','006_comments_fixes.sql','007_calendar_accounts.sql','010_explicit_api_grants.sql','011_invite_access.sql','012_owner_deletion.sql','013_profile_limits.sql','008_connector.sql','009_dictator_connector.sql']) {
  await db.exec(readFileSync(new URL(file, root),'utf8'))
}
const owner = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const resource = 'https://trackme.example/api/mcp'
await db.query('insert into auth.users values($1,$2),($3,$4)',[owner,'owner@example.com',other,'other@example.com'])
await db.query("insert into profiles(id,auth_id,name,color) values('owner',$1,'Owner','black'),('other',$2,'Other','black')",[owner,other])
await db.exec("insert into spaces(id,name,type) values('space','Mine','personal'),('other','Other','personal'); insert into space_members values('space','owner','owner'),('other','other','owner'); insert into records(id,space_id,kind,data,updated_at) values('list','space','list','{}',now()),('list','other','list','{}',now());")
const chatgpt = '00000000-0000-0000-0000-000000000000'
const dictator = '00000000-0000-4000-8000-000000000003'
const callback = 'http://127.0.0.1:49152/callback'
await db.query('insert into connector_clients(client_id,owner_id,resource,allow_dictator) values($1,$2,$3,true)',[chatgpt,owner,resource])
await db.query("insert into auth.oauth_clients values($1,'manual','ChatGPT','public','none','https://chatgpt.com/connector/oauth/example',null),($2,'dynamic','Dictator','public','none',$3,null)",[chatgpt,dictator,callback])
const authRequest = (id, client, uri, method, res, state = 'state') => db.query(
  "insert into auth.oauth_authorizations values($1,$2,null,'pending',now() + interval '5 minutes',$3,$4,$5,$6,$7)",
  [id,client,uri,method,'A'.repeat(43),state,res],
)
await authRequest('manual',chatgpt,'https://chatgpt.com/connector/oauth/example','s256',null)
for (const [uri,method,res,state] of [
  ['https://unrelated.example/callback','s256',resource,'state'],
  ['http://127.0.0.1:49153/callback','s256',resource,'state'],
  [callback,'plain',resource,'state'],
  [callback,null,resource,'state'],
  [callback,'s256','https://other.example/api/mcp','state'],
  [callback,'s256',resource,''],
]) {
  await assert.rejects(authRequest('invalid',dictator,uri,method,res,state), /not permitted/)
}
await authRequest('dictator',dictator,callback,'s256',resource)
await assert.rejects(db.query("update auth.oauth_authorizations set user_id=$1 where authorization_id='dictator'",[other]), /not permitted/)
await db.query("update auth.oauth_authorizations set user_id=$1 where authorization_id='dictator'",[owner])
const tokenHook = (user, client, role = 'authenticated') => db.query('select connector_token_hook($1) result',[
  JSON.stringify({user_id:user,client_id:client,claims:{sub:user,role,aud:'authenticated'}}),
])
const ordinary = await tokenHook(owner,null)
assert.equal(ordinary.rows[0].result.claims.role,'authenticated')
await assert.rejects(tokenHook(owner,dictator), /not permitted/)
const setClaims = (user, claims) => db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[user,JSON.stringify(claims)])
const userClaims = {sub:owner,role:'authenticated'}
await setClaims(owner,userClaims)
await db.exec('set role authenticated')
await assert.rejects(db.exec("select connector_admit_dictator('dictator')"), /not permitted/)
await db.exec("reset role; update auth.oauth_authorizations set status='approved' where authorization_id='dictator'; set role authenticated")
await assert.rejects(db.exec("select connector_admit_dictator('dictator')"), /not permitted/)
await db.exec("reset role")
await db.query('insert into auth.oauth_consents values($1,$2,null)',[owner,dictator])
await setClaims(other,{sub:other,role:'authenticated'})
await db.exec('set role authenticated')
await assert.rejects(db.exec("select connector_admit_dictator('dictator')"), /not permitted/)
await setClaims(owner,userClaims)
await db.exec("select connector_admit_dictator('dictator'); select connector_admit_dictator('dictator'); reset role")
await assert.rejects(tokenHook(other,dictator), /not permitted/)
const nativeHook = await tokenHook(owner,dictator)
assert.equal(nativeHook.rows[0].result.claims.role,'trackme_connector')
assert.equal(nativeHook.rows[0].result.claims.aud,resource)

const claims = {sub:owner,client_id:dictator,aud:resource,role:'trackme_connector'}
await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[owner,JSON.stringify(claims)])
const hook = await tokenHook(owner,chatgpt)
assert.equal(hook.rows[0].result.claims.role,'trackme_connector')
assert.equal(hook.rows[0].result.claims.aud,resource)
await db.exec('set role trackme_connector')
const input = {requestId:'test1',spaceId:'space',listId:'list',title:'Test',notes:'',priority:0}
const first = await db.query('select connector_create_task($1) result',[JSON.stringify(input)])
const second = await db.query('select connector_create_task($1) result',[JSON.stringify(input)])
assert.equal(first.rows[0].result.id,second.rows[0].result.id)
assert.equal((await db.query("select count(*)::int n from records where kind='task'")).rows[0].n,1)
assert.equal((await db.query("select * from records where space_id='other'")).rows.length,0)
for (const sql of ["select push_records('[]')", "delete from records", "update records set deleted=true", "select delete_shared_space('space')", "select * from calendar_accounts"]) {
  await assert.rejects(db.exec(sql), /permission denied/)
}
await assert.rejects(db.query('select connector_create_task($1)',[JSON.stringify({...input,title:'Changed'})]), /reused/)
await assert.rejects(db.query('select connector_create_task($1)',[JSON.stringify({...input,requestId:'other',spaceId:'other'})]), /No write access/)
await db.exec("reset role; update connector_clients set enabled=false where not allow_dictator; set role trackme_connector")
assert.equal((await db.query('select * from records')).rows.length,0)
await assert.rejects(db.query('select connector_create_task($1)',[JSON.stringify({...input,requestId:'revoked'})]), /not authorized/)
await assert.rejects(db.exec("select connector_admit_dictator('dictator')"), /permission denied/)
await db.exec("reset role; set role authenticated")
await setClaims(owner,userClaims)
await assert.rejects(db.exec("select connector_admit_dictator('dictator')"), /not permitted/)
await db.exec('reset role')
await assert.rejects(tokenHook(owner,dictator), /not permitted/)
await setClaims(owner,{...claims,client_id:chatgpt})
await db.exec('set role trackme_connector')
assert.equal((await db.query("select count(*)::int n from records where space_id='space'")).rows[0].n,2)
await db.close()
console.log('SQL migrations, Dictator admission, redirect/PKCE policy, ChatGPT compatibility, isolation and revocation: passed')
