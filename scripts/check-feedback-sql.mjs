import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

// Checks for 015. No network or Supabase credentials: mock Auth in a disposable local SQL engine.
const { PGlite } = await import('@electric-sql/pglite')
const db = new PGlite()
const migrate = (file) => db.exec(readFileSync(new URL('../supabase/' + file, import.meta.url), 'utf8'))
const rows = async (sql, params) => (await db.query(sql, params)).rows
const people = { anna: 1, boris: 2, owner: 3, noprofile: 4 }
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const admin = () => db.exec('reset role')
const as = async (who) => {
  await admin()
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [who ? uuid(people[who]) : ''])
  await db.exec(`set role ${who ? 'authenticated' : 'anon'}`)
}
const JPEG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(2000, 7)]).toString('base64')
let next = 100
const send = async (who, fields = {}) => {
  const f = { id: uuid(next++), category: 'bug', text: 'Не открывается', version: '0.1.0', device: 'phone', browser: 'Safari 18, iOS', shot: null, ...fields }
  await as(who)
  const [{ kept }] = await rows('select send_feedback($1,$2,$3,$4,$5,$6,$7) kept', [f.id, f.category, f.text, f.version, f.device, f.browser, f.shot])
  if (fields.full) assert.equal(kept, false)
  else assert.equal(kept, true)
  return f.id
}
const list = async (...args) => { await as('owner'); return rows('select * from list_feedback($1,$2,$3,$4)', [args[0] ?? null, args[1] ?? null, args[2] ?? null, args[3] ?? 100]) }
const update = (id, { status = 'new', priority = 0, note = '', of = null } = {}) => db.query('select update_feedback($1,$2,$3,$4,$5)', [id, status, priority, note, of])
const forget = async () => { await admin(); await db.exec('delete from feedback') }

try {
  // Like Supabase with automatic grants on: a new function or table is open until a migration closes it.
  await db.exec(`
    create role anon; create role authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on sequences to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    create schema auth;
    create table auth.users(id uuid primary key, email varchar(255), email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to public;
  `)
  for (const file of ['schema.sql', '002_records_key_per_space.sql', '003_calendars.sql', '004_sharing.sql', '005_comments.sql', '006_comments_fixes.sql', '007_calendar_accounts.sql', '010_explicit_api_grants.sql', '011_invite_access.sql', '012_owner_deletion.sql', '013_profile_limits.sql', '014_terms_acceptance.sql', '015_feedback.sql']) await migrate(file)
  for (const who of Object.keys(people)) {
    await admin()
    await db.query('insert into auth.users values($1,$2,now())', [uuid(people[who]), `${who}@example.com`])
    if (who === 'noprofile') continue
    await as(who)
    await db.query('select claim_account($1,$2)', [{ id: who, name: who }, { id: `${who}-personal` }])
  }
  // The role only comes from the database side, never from what a person can edit about themselves.
  await admin()
  await db.query('insert into product_owners(auth_id) values($1)', [uuid(people.owner)])
  await db.query(`update auth.users set raw_user_meta_data='{"role":"owner","owner":true}' where id=$1`, [uuid(people.boris)])

  // Everyone may ask what to show; only the owner learns how many are waiting.
  const first = await send('anna', { shot: JPEG })
  await as('boris')
  assert.deepEqual((await rows('select feedback_access() a'))[0].a, { owner: false, new: 0 })
  await as('owner')
  assert.deepEqual((await rows('select feedback_access() a'))[0].a, { owner: true, new: 1 })

  // Nobody gets at the tables themselves, the owner and the author included.
  for (const who of ['anna', 'boris', 'owner', null]) {
    for (const table of ['feedback', 'feedback_screenshots', 'product_owners']) {
      await as(who)
      await assert.rejects(db.query(`select * from ${table}`), /permission denied/, `${who} reads ${table}`)
      await assert.rejects(db.query(`delete from ${table}`), /permission denied/, `${who} deletes ${table}`)
    }
    await assert.rejects(db.query('insert into product_owners(auth_id) values($1)', [uuid(people.boris)]), /permission denied/)
  }
  // Nor through the owner's functions.
  for (const [who, refusal] of [['anna', /not allowed/], ['boris', /not allowed/], ['noprofile', /not allowed/], [null, /permission denied/]]) {
    await as(who)
    await assert.rejects(db.query('select * from list_feedback()'), refusal)
    await assert.rejects(db.query('select feedback_screenshot($1)', [first]), refusal)
    await assert.rejects(update(first, { status: 'fixed' }), refusal)
    await assert.rejects(db.query('select delete_feedback($1)', [first]), refusal)
  }
  await as(null)
  await assert.rejects(db.query('select feedback_access()'), /permission denied/)
  await assert.rejects(send(null), /permission denied/)
  await assert.rejects(send('noprofile'), /not signed in/)

  // The owner sees what was sent, and the picture comes back whole.
  const [seen] = await list()
  assert.equal(seen.id, first)
  assert.deepEqual([seen.author_id, seen.author_email, seen.status, seen.has_screenshot, seen.browser], ['anna', 'anna@example.com', 'new', true, 'Safari 18, iOS'])
  assert.equal((await rows('select feedback_screenshot($1) s', [first]))[0].s, JPEG)

  // Sending the same one again is fine; taking someone else's id isn't.
  await send('anna', { id: first, text: 'Другое' })
  assert.deepEqual((await list()).map((f) => f.text), ['Не открывается'])
  await assert.rejects(send('boris', { id: first }), /duplicate key/)

  // Validation, and nothing half-saved when the picture is refused.
  const big = Buffer.concat([Buffer.from('ffd8ff', 'hex'), Buffer.alloc(524_288)]).toString('base64')
  for (const bad of [
    { category: 'other' }, { category: null }, { text: ' \n ' }, { text: 'x'.repeat(4001) }, { text: null }, { version: 'x'.repeat(41) }, { device: 'tv' },
    { browser: 'x'.repeat(61) }, { shot: Buffer.from('<svg onload=alert(1)>').toString('base64') }, { shot: '' }, { shot: '%%%' }, { shot: big }, { shot: 'A'.repeat(700_001) },
  ]) await assert.rejects(send('boris', bad), undefined, JSON.stringify(bad).slice(0, 80))
  assert.equal((await list()).length, 1)

  // 5 an hour and 20 a day for each person.
  for (let i = 0; i < 4; i++) await send('anna', { category: 'idea' })
  await assert.rejects(send('anna'), /too often/)
  await send('boris', { category: 'impression' })
  await admin()
  await db.exec("update feedback set created_at = now() - interval '2 hours' where author_id='anna'")
  await db.exec("insert into feedback(id,author_id,category,text,app_version,device,browser,created_at) select gen_random_uuid(),'anna','bug','x','0','phone','x',now()-interval '3 hours' from generate_series(1,15)")
  await assert.rejects(send('anna'), /too often/)
  // Limits don't lock anyone out for longer.
  await admin()
  await db.exec("update feedback set created_at = now() - interval '25 hours' where author_id='anna'")
  await send('anna')

  // Pictures: 10 a person, 50 MB altogether. Past that the text still arrives.
  const withPicture = async () => { await admin(); return Number((await rows('select count(*) n from feedback_screenshots'))[0].n) }
  const fill = async (who, count, bytes) => {
    await admin()
    await db.query("with f as (insert into feedback(id,author_id,category,text,app_version,device,browser,created_at) select gen_random_uuid(),$1,'idea','x','0','phone','x',now()-interval '2 days' from generate_series(1,$2::int) returning id) insert into feedback_screenshots select id, decode('ffd8ff','hex') || decode(repeat('00',$3::int),'hex') from f", [who, count, bytes])
  }
  await forget()
  await fill('anna', 9, 10)
  await send('anna', { shot: JPEG })
  const refused = await send('anna', { shot: JPEG, full: true })
  await send('anna', { id: refused, shot: JPEG, full: true })
  await send('boris', { shot: JPEG })
  assert.equal(await withPicture(), 11)
  await fill('owner', 101, 524_285)
  await send('boris', { shot: JPEG, full: true })
  assert.equal(await withPicture(), 112)
  await forget()
  for (const category of ['idea', 'idea', 'idea', 'idea']) await send('anna', { category })
  await send('boris', { category: 'impression' })
  await send('boris')

  // Filters and pages.
  assert.deepEqual((await list('idea')).map((f) => f.category), Array(4).fill('idea'))
  assert.equal((await list('impression', 'new')).length, 1)
  assert.equal((await list(null, 'fixed')).length, 0)
  const all = (await list()).map((f) => Number(f.number))
  const pages = []
  for (let before = null; ;) {
    const page = (await list(null, null, before, 2)).map((f) => Number(f.number))
    pages.push(...page)
    if (page.length < 2) break
    before = page.at(-1)
  }
  assert.deepEqual(pages, all)

  // Triage.
  await forget()
  const [a, b, c] = [await send('anna'), await send('boris'), await send('boris')]
  const number = Object.fromEntries((await list()).map((f) => [f.id, Number(f.number)]))
  await update(b, { status: 'planned', priority: 3, note: 'Просили в чате', of: number[a] })
  // A repeat of a repeat counts for the original.
  await update(c, { of: number[b] })
  let now = Object.fromEntries((await list()).map((f) => [f.id, f]))
  assert.deepEqual([now[b].status, now[b].priority, now[b].note, Number(now[b].duplicate_of), Number(now[c].duplicate_of), Number(now[a].duplicates)], ['planned', 3, 'Просили в чате', number[a], number[a], 2])
  await assert.rejects(update(a, { of: number[a] }), /bad original/)
  await assert.rejects(update(a, { of: number[b] }), /bad original/)
  await assert.rejects(update(a, { of: 999_999 }), /bad original/)
  await assert.rejects(update(a, { status: 'done' }), /check constraint/)
  // The original turns out to be a repeat itself: its repeats move along.
  const d = await send('anna')
  const numberD = Number((await list())[0].number)
  await update(a, { of: numberD })
  now = Object.fromEntries((await list()).map((f) => [f.id, f]))
  assert.deepEqual([a, b, c].map((id) => Number(now[id].duplicate_of)), [numberD, numberD, numberD])
  await db.query('select delete_feedback($1)', [d])
  assert.deepEqual((await list()).map((f) => f.duplicate_of), [null, null, null])

  // Everything a person sent goes with their account; other people's stays.
  await forget()
  await send('anna', { shot: JPEG })
  await send('boris', { shot: JPEG })
  await admin()
  await db.query('delete from auth.users where id=$1', [uuid(people.anna)])
  assert.deepEqual((await list()).map((f) => f.author_id), ['boris'])
  await admin()
  assert.equal((await rows('select 1 from feedback_screenshots')).length, 1)

  // The rest stays closed.
  const open = await rows("select p.proname name, r.role from pg_proc p cross join (values ('anon'),('authenticated')) r(role) where p.pronamespace='public'::regnamespace and has_function_privilege(r.role,p.oid,'execute')")
  assert.deepEqual(open.filter((f) => f.role === 'anon'), [])
  assert.equal(open.some((f) => f.name === 'is_product_owner'), false)
  assert.equal((await rows("select 1 from pg_tables where schemaname='public' and not rowsecurity")).length, 0)
  console.log('SQL feedback: closed tables, owner role, validation, limits, triage, account deletion — passed')
} finally { await db.close() }
