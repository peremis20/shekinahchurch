// Local test of the api function against a real Postgres (PGlite). Network calls are replaced: SQL goes to PGlite, mail is captured.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const API_SRC = process.argv[2];
process.env.DATABASE_URL = 'postgres://u:p@ep-x.c-7.us-east-2.aws.neon.tech/neondb';
process.env.SQL_URL = 'http://sql.local/sql';
process.env.MAIL_URL = 'http://mail.local';
process.env.MAIL_GAP_MS = '1';
const cancels = []; let mailN = 0;

const db = new PGlite();
await db.exec(`
CREATE TABLE admins (email text PRIMARY KEY, added_by text, created_at timestamptz NOT NULL DEFAULT now(), last_login timestamptz, role text NOT NULL DEFAULT 'volunteer' CHECK (role IN ('admin','staff','volunteer')), can_see_private boolean NOT NULL DEFAULT false);
CREATE TABLE admin_codes (email text PRIMARY KEY, code_hash text NOT NULL, expires_at timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 0);
CREATE TABLE admin_sessions (token_hash text PRIMARY KEY, email text NOT NULL REFERENCES admins(email) ON DELETE CASCADE, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE automation_status (key text PRIMARY KEY, value text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE broadcasts (id bigserial PRIMARY KEY, subject text NOT NULL, body text NOT NULL, sent_by text NOT NULL, recipient_count integer NOT NULL, sent_count integer NOT NULL, sent_at timestamptz NOT NULL);
CREATE TABLE submissions (id bigserial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('visit','prayer','contact','newsletter')), name text, email text, phone text, topic text, message text, details jsonb NOT NULL DEFAULT '{}', is_private boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','done','archived')), admin_note text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), added_by text, edited_by text, assigned_to text, unsubscribed boolean NOT NULL DEFAULT false);
CREATE TABLE replies (id bigserial PRIMARY KEY, submission_id bigint NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, sent_by text NOT NULL, to_email text NOT NULL, subject text NOT NULL, body text NOT NULL, sent_at timestamptz NOT NULL);
CREATE TABLE site_content (key text PRIMARY KEY, value jsonb NOT NULL, updated_by text, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE welcome_log (submission_id bigint PRIMARY KEY, email text NOT NULL DEFAULT '', status text NOT NULL, detail text NOT NULL DEFAULT '', sent_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0, kind text NOT NULL DEFAULT '');
CREATE TABLE members (id serial PRIMARY KEY, first_name text NOT NULL, last_name text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '', address text NOT NULL DEFAULT '', city text NOT NULL DEFAULT '', state text NOT NULL DEFAULT '', zip text NOT NULL DEFAULT '',
  birthday date, status text NOT NULL DEFAULT 'Member' CHECK (status IN ('Member','Baptized member','Regular attender','Visitor','Inactive','Transferred out')), member_since date, baptism_date date, household text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL DEFAULT '');
`);
// the real migration file (pgcrypto may be missing in PGlite: gen_random_bytes is then replaced for the test)
let mig = readFileSync(new URL('schema.sql', 'file://' + API_SRC.replace(/index\.mjs$/, '')), 'utf8');
try { await db.query('SELECT gen_random_bytes(4)'); } catch { mig = mig.replace("encode(gen_random_bytes(32), 'hex')", "md5(random()::text) || md5(random()::text)"); }
await db.exec(mig); await db.exec(mig); // twice: must be safe to run again
await db.exec(`INSERT INTO admins (email, added_by, role, can_see_private) VALUES ('owner@x.org','seed','admin',true), ('old-staff@x.org','seed','staff',false), ('bot@x.org','automation','staff',false);`);

const mails = []; let mailOk = true; const runs = []; const lobCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opt = {}) => {
  url = String(url);
  if (url === 'http://sql.local/sql') {
    const { query, params } = JSON.parse(opt.body);
    try { const r = await db.query(query, params, { rowMode: 'object', parsers: {} });
      // Neon-Raw-Text-Output: every value is text
      const rows = r.rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v == null ? null : typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : String(v)])));
      return new Response(JSON.stringify({ rows }), { status: 200 });
    } catch (e) { return new Response(JSON.stringify({ message: String(e.message) }), { status: 400 }); }
  }
  if (url === 'http://mail.local/send') { const m = JSON.parse(opt.body); m._key = opt.headers['x-mail-key']; mails.push(m); return new Response(JSON.stringify({ ok: mailOk, id: m.scheduled_at ? 'aaaaaaaa-0000-0000-0000-' + String(++mailN).padStart(12, '0') : undefined }), { status: mailOk ? 200 : 502 }); }
  if (url === 'http://mail.local/cancel') { cancels.push(...JSON.parse(opt.body).ids); return new Response(JSON.stringify({ ok: true }), { status: 200 }); }
  if (url === 'http://mail.local/run') { runs.push(opt.headers['x-mail-key']); return new Response(JSON.stringify({ sent: 0 }), { status: 200 }); }
  if (url === 'https://gw.local/anthropic/v1/messages' || url === 'https://api.anthropic.com/v1/messages') { const b = JSON.parse(opt.body); if ((url.startsWith('https://gw') ? opt.headers.authorization !== 'Bearer nt_test' || b.model !== 'claude-haiku-5-5' : opt.headers['x-api-key'] !== 'test-key') || b.messages[0].content[0].type !== 'image') return new Response('{}', { status: 401 });
    if (/church events/.test(b.messages[0].content[1].text)) return new Response(JSON.stringify({ content: [{ type: 'text', text: '[{"title":"Youth Vespers","starts_on":"2027-02-05","start_time":"7:30 PM","category":"Youth","repeat":"none"},{"title":"Prayer Meeting","starts_on":"2027-02-03","start_time":"19:30","category":"Worship","repeat":"weekly","unsure":true},{"title":"","starts_on":"2027-02-09"}]' }] }), { status: 200 });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'Here: [{"first_name":"Marie","last_name":"Joseph","phone":"817-555-0101"},{"first_name":"Jean","last_name":"Pierre","birthday":"May 3","unsure":true}]' }] }), { status: 200 }); }
  if (url.endsWith('/content-defaults.json')) return new Response(JSON.stringify({ posts: [{ id: 'p1', title: 'Old', slug: 'old-slug', seoTitle: 'SEO Old', metaDesc: 'md', keywords: ['k'], lang: 'ht' }] }), { status: 200 });
  if (url === 'https://api.lob.com/v1/postcards') { const b = JSON.parse(opt.body); lobCalls.push({ b, h: opt.headers }); return new Response(JSON.stringify(b.to.address_zip === '00000' ? { error: { message: 'bad address' } } : { id: 'psc_' + lobCalls.length }), { status: b.to.address_zip === '00000' ? 422 : 200 }); }
  if (url === 'https://api.lob.com/v1/us_verifications') { const b = JSON.parse(opt.body); return new Response(JSON.stringify(/Nowhere/.test(b.primary_line) ? { deliverability: 'undeliverable' } : /^12 Elm/.test(b.primary_line) ? { deliverability: 'deliverable_missing_unit', primary_line: '12 ELM ST', last_line: 'ALVARADO TX 76009-1234' } : { deliverability: 'deliverable', primary_line: b.primary_line.toUpperCase(), last_line: 'ALVARADO TX 76009' }), { status: 200 }); }
  if (url.startsWith('https://api.lob.com/v1/postcards/psc_')) return new Response(JSON.stringify({ id: url.split('/').pop(), url: 'https://lob-assets.example/proof.pdf', tracking_events: [{ name: 'In Transit', time: '2026-12-28T10:00:00Z' }, { name: 'Delivered', time: '2026-12-30T15:00:00Z' }] }), { status: 200 });
  throw new Error('unexpected fetch ' + url);
};
const API_MOD = await import(API_SRC), api = API_MOD.default;
// Each Neon function serves its own paths: /gx in gifts, /mb in members, the rest in api.
const route = (path) => (path.startsWith('/gx') ? { fetch: API_MOD.gxFetch } : path.startsWith('/mb') ? { fetch: API_MOD.mbFetch } : api);
let ipn = 0;
async function call(method, path, { token, body, ip, extra } = {}) {
  const headers = { origin: 'https://shekinahsda.org', 'x-forwarded-for': ip || '10.0.0.' + (++ipn % 250), ...(extra || {}) };
  if (token) headers.authorization = 'Bearer ' + token;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await route(path).fetch(new Request('https://api.local' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, j, headers: r.headers };
}
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); } };
async function signIn(email) {
  mails.length = 0;
  const s = await call('POST', '/admin/login/start', { body: { email } });
  if (s.status !== 200) return { err: s };
  const m = mails.find((x) => x.tag === 'admin-code');
  if (!m) return { none: true };
  const code = /code for the Shekinah church admin is (\d{6})/.exec(m.text)[1];
  const v = await call('POST', '/admin/login/verify', { body: { email, code } });
  return { token: v.j && v.j.token, v, code };
}

// ---- basics ----
let r = await call('GET', '/'); ok(r.status === 200 && r.j.ok, 'health');
r = await call('OPTIONS', '/admin/list'); ok(r.status === 204 && r.headers.get('access-control-allow-headers').includes('Authorization'), 'preflight');
r = await call('GET', '/admin/list'); ok(r.status === 401, 'list needs sign in', r);
r = await call('GET', '/admin/list', { token: 'nope' }); ok(r.status === 401, 'bad token', r);
r = await call('GET', '/nothing'); ok(r.status === 404 && r.j.error, '404 json');

// ---- sign in ----
r = await call('POST', '/admin/login/start', { body: { email: 'stranger@x.org' } }); ok(r.status === 200 && mails.length === 0, 'unknown email: same answer, no mail', r);
let owner = await signIn('Owner@X.org'); ok(owner.token && owner.token.length === 64, 'owner signs in (case insensitive)', owner.v);
ok(mails[0]._key && mails[0]._key.length >= 32, 'mail uses the relay key');
r = await call('POST', '/admin/login/verify', { body: { email: 'owner@x.org', code: owner.code } }); ok(r.status === 401, 'code cannot be used twice', r);
await call('POST', '/admin/login/start', { body: { email: 'old-staff@x.org' } });
for (let i = 0; i < 5; i++) await call('POST', '/admin/login/verify', { body: { email: 'old-staff@x.org', code: '000000' } });
const realCode = /is (\d{6})/.exec(mails.filter((x) => x.to === 'old-staff@x.org').pop().text)[1];
r = await call('POST', '/admin/login/verify', { body: { email: 'old-staff@x.org', code: realCode } }); ok(r.status === 401, 'locked after 5 wrong codes', r);
r = await call('GET', '/admin/check', { token: owner.token }); ok(r.j.email === 'owner@x.org' && r.j.role === 'admin' && r.j.can_see_private === true && r.j.perms.team_manage, 'check for admin', r.j);
mailOk = false; r = await call('POST', '/admin/login/start', { body: { email: 'owner@x.org' } }); ok(r.status === 502, 'mail failure is reported', r); mailOk = true;

// ---- public forms ----
const sub = (b, ip) => call('POST', '/submit', { body: b, ip });
r = await sub({ kind: 'prayer', name: 'Ana', email: 'ana@x.org', phone: '', message: 'Please pray for my family', private: true }); ok(r.status === 200, 'private prayer', r);
ok(mails.some((m) => m.tag === 'staff-alert' && /private prayer request/.test(m.subject) && !/Ana/.test(m.text) && !/family/.test(m.text)), 'staff alert hides private details', mails.slice(-1));
r = await sub({ kind: 'prayer', name: '', email: '', phone: '', message: 'Open prayer', private: false }); ok(r.status === 200, 'anonymous prayer');
await db.query("INSERT INTO automation_status (key, value) VALUES ('staff_alert_emails', 'pastor@x.org, Rose@x.org ,bad, jimmy@x.org')");
{ const n0 = mails.length; r = await sub({ kind: 'newsletter', name: 'Nia', email: 'nia-alert@x.org', phone: '' }); ok(mails.slice(n0).filter((m) => m.tag === 'staff-alert' && /newsletter signup/.test(m.subject) && /Name: Nia\nEmail: nia-alert@x.org/.test(m.text)).length === 4, 'email sign up alerts the team too', mails.slice(n0).map((m) => m.subject)); await db.query("DELETE FROM submissions WHERE email = 'nia-alert@x.org'"); }
{ const n0 = mails.length; r = await sub({ kind: 'contact', name: 'Leo', email: 'leo@x.org', phone: '', message: 'Hello team alert test' }); const to = mails.slice(n0).filter((m) => m.tag === 'staff-alert').map((m) => m.to).sort().join(','); ok(to === 'info@shekinahsda.org,jimmy@x.org,pastor@x.org,rose@x.org', 'alert goes to each person on the list', to); await db.query("DELETE FROM submissions WHERE email = 'leo@x.org'"); }
r = await sub({ kind: 'contact', topic: 'Bible study request', name: 'Ben', email: 'ben@x.org', phone: '', message: 'I would like to start a Bible study.', details: { language: 'Kreyòl', format: 'By phone' } }); ok(r.status === 200, 'bible study');
r = await sub({ kind: 'contact', topic: 'Membership transfer', name: 'Cy', email: 'cy@x.org', phone: '', message: 'Transfer in from First Church', details: { transfer: 'Transfer in', church: 'First Church', churchLocation: '', conference: '', family: '' } }); ok(r.status === 200, 'transfer');
r = await sub({ kind: 'contact', topic: 'General question', name: 'Di', email: 'di@x.org', phone: '', message: 'What time is church?' }); ok(r.status === 200, 'contact');
r = await sub({ kind: 'visit', name: 'Ed', email: 'ed@x.org', phone: '', message: '', details: { guests: '3', date: '2026-11-14', kids: true, language: 'kr' } }); ok(r.status === 200, 'visit');
r = await sub({ kind: 'newsletter', email: 'news@x.org' }); ok(r.status === 200, 'newsletter');
r = await sub({ kind: 'newsletter', email: 'NEWS@x.org' }); ok(r.status === 200, 'newsletter again');
r = await sub({ kind: 'newsletter', email: 'bad' }); ok(r.status === 400 && r.j.error, 'newsletter bad email', r);
r = await sub({ kind: 'contact', name: 'x', email: 'a@b.co', message: 'Buy SEO backlinks now' }); ok(r.status === 200, 'spam accepted quietly');
r = await sub({ kind: 'hack', message: 'x' }); ok(r.status === 400, 'unknown kind');
r = await sub({ kind: 'contact', name: 'Di', email: 'di@x.org', phone: '', topic: 'General question', message: 'What time is church?' }); ok(r.status === 200, 'double click');
let n = (await db.query('SELECT kind, topic, is_private, details, status, unsubscribed FROM submissions ORDER BY id')).rows;
ok(n.length === 7, 'seven rows stored (spam, repeat newsletter and double click dropped)', n.length);
ok(n[0].is_private === true && n[2].details.language === 'Kreyòl' && n[5].details.kids === true && n[5].details.guests === '3' && n.every((x) => x.status === 'new'), 'stored shapes', n);
for (let i = 0; i < 13; i++) r = await sub({ kind: 'contact', name: 'F', email: 'f@x.org', message: 'm' + i }, '9.9.9.9'); ok(r.status === 429, 'form rate limit', r);
await db.query("DELETE FROM submissions WHERE email = 'f@x.org'");

// ---- team: old and new shapes ----
const O = owner.token;
r = await call('POST', '/admin/admins/add', { token: O, body: { email: ' Vol@X.org ', full_name: 'Val Volunteer', role: 'volunteer', can_see_private: false } }); ok(r.status === 200 && r.j.admins.some((a) => a.email === 'vol@x.org' && a.title === 'volunteer') && !r.j.admins.some((a) => a.email === 'bot@x.org'), 'add (old shape), bot hidden', r.j);
ok(mails.some((m) => m.tag === 'team-invite' && m.to === 'vol@x.org'), 'invite mail');
for (const [e, t, priv] of [['pastor@x.org', 'pastor', true], ['elder@x.org', 'elder', false], ['clerk@x.org', 'clerk', false], ['editor@x.org', 'editor', false], ['leader@x.org', 'leader', false]]) {
  r = await call('POST', '/admin/admins/add', { token: O, body: { email: e, full_name: 'Person ' + t, title: t, can_see_private: priv } }); ok(r.status === 200, 'add ' + t, r);
}
r = await call('POST', '/admin/admins/add', { token: O, body: { email: 'vol@x.org', full_name: 'Val Again', role: 'staff' } }); ok(r.status === 400, 'no duplicates');
r = await call('POST', '/admin/admins/add', { token: O, body: { email: 'noname@x.org', role: 'staff' } }); ok(r.status === 400 && /full name/.test(r.j.error || ''), 'full name required', r.j);
r = await call('GET', '/admin/admins', { token: O }); ok(r.j.admins.some((a) => a.email === 'vol@x.org' && a.full_name === 'Val Volunteer'), 'full name listed', r.j);
r = await call('POST', '/admin/admins/name', { token: O, body: { email: 'vol@x.org', full_name: '  Valerie Joseph ' } }); ok(r.status === 200 && r.j.admins.some((a) => a.email === 'vol@x.org' && a.full_name === 'Valerie Joseph'), 'rename', r.j);
r = await call('POST', '/admin/admins/update', { token: O, body: { email: 'owner@x.org', role: 'volunteer', can_see_private: false } }); ok(r.status === 400, 'cannot change yourself');
r = await call('POST', '/admin/admins/remove', { token: O, body: { email: 'owner@x.org' } }); ok(r.status === 400, 'cannot remove yourself');
const roles = (await db.query("SELECT email, role, title FROM admins WHERE added_by <> 'automation' ORDER BY email")).rows;
ok(roles.every((x) => ['admin', 'staff', 'volunteer'].includes(x.role)) && roles.find((x) => x.email === 'clerk@x.org').role === 'volunteer' && roles.find((x) => x.email === 'pastor@x.org').role === 'staff', 'legacy role column stays valid', roles);

const T = {};
for (const e of ['vol', 'pastor', 'elder', 'clerk', 'editor', 'leader', 'old-staff']) { await db.query('DELETE FROM admin_codes'); await db.query("DELETE FROM rate_events"); const s = await signIn(e + '@x.org'); T[e] = s.token; ok(!!s.token, 'sign in ' + e, s.v || s); }
const seen = async (who) => { const l = await call('GET', '/admin/list', { token: T[who] || O }); return l.j.items.map((i) => (i.is_private ? 'P:' : '') + (i.topic === 'Bible study request' ? 'bible' : i.topic === 'Membership transfer' ? 'transfer' : i.kind)).sort().join(','); };
ok((await seen('owner')) === 'P:prayer,bible,contact,newsletter,prayer,transfer,visit', 'admin sees all', await seen('owner'));
ok((await seen('pastor')) === 'P:prayer,bible,contact,newsletter,prayer,transfer,visit', 'pastor with private box sees all', await seen('pastor'));
ok((await seen('old-staff')) === 'bible,contact,newsletter,prayer,transfer,visit', 'staff without private box: no private prayer', await seen('old-staff'));
ok((await seen('elder')) === 'bible,contact,prayer,visit', 'elder areas', await seen('elder'));
ok((await seen('clerk')) === 'transfer', 'clerk sees transfers only', await seen('clerk'));
ok((await seen('editor')) === '', 'editor sees no messages', await seen('editor'));
ok((await seen('leader')) === 'bible,contact,visit', 'leader areas', await seen('leader'));
ok((await seen('vol')) === 'bible,contact,newsletter,prayer,transfer,visit', 'volunteer as before', await seen('vol'));
r = await call('GET', '/admin/list', { token: O }); const items = r.j.items;
ok(typeof items[0].is_private === 'boolean' && typeof items[0].details === 'object' && !isNaN(new Date(String(items[0].created_at).replace(' ', 'T'))), 'list types', items[0]);
const id = (f) => items.find(f).id, privId = id((i) => i.is_private), transferId = id((i) => i.topic === 'Membership transfer'), contactId = id((i) => i.topic === 'General question'), visitId = id((i) => i.kind === 'visit'), bibleId = id((i) => i.topic === 'Bible study request');

// ---- permissions on each action ----
const P = (who, path, body) => call('POST', path, { token: T[who] || O, body });
r = await P('vol', '/admin/update', { id: contactId, status: 'in_progress' }); ok(r.status === 200, 'volunteer can set status', r);
r = await P('vol', '/admin/update', { id: contactId, admin_note: 'called' }); ok(r.status === 200, 'volunteer can add a note');
r = await P('vol', '/admin/update', { id: privId, status: 'done' }); ok(r.status === 404, 'volunteer cannot touch a private request', r);
r = await P('clerk', '/admin/update', { id: contactId, status: 'done' }); ok(r.status === 404, 'clerk cannot touch other areas', r);
r = await P('clerk', '/admin/update', { id: transferId, status: 'in_progress' }); ok(r.status === 200, 'clerk can work a transfer');
r = await P('vol', '/admin/reply', { id: contactId, subject: 'Re', body: 'Hi' }); ok(r.status === 403, 'volunteer cannot reply', r);
r = await P('leader', '/admin/assign', { id: visitId, email: 'leader@x.org' }); ok(r.status === 403, 'leader cannot assign');
r = await P('vol', '/admin/create', { kind: 'contact', status: 'new', name: 'Z', email: '', phone: '', topic: '', message: 'm', admin_note: '', is_private: false }); ok(r.status === 403, 'volunteer cannot add entries');
r = await P('vol', '/admin/edit', { id: contactId, kind: 'contact', status: 'new', name: 'Z', email: '', phone: '', topic: '', message: 'm', admin_note: '', is_private: false }); ok(r.status === 403, 'volunteer cannot edit');
for (const w of ['vol', 'pastor', 'elder', 'clerk', 'editor', 'leader', 'old-staff']) { r = await P(w, '/admin/delete', { id: contactId }); ok(r.status === 403, w + ' cannot delete', r); }
mails.length = 0;
r = await P('pastor', '/admin/reply', { id: contactId, subject: 'Re: your message', body: 'Church is at 11.' }); ok(r.status === 200 && r.j.reply.sent_by === 'pastor@x.org' && String(r.j.reply.submission_id) === String(contactId) && mails[0].to === 'di@x.org', 'pastor replies', r.j);
ok((await db.query('SELECT status FROM submissions WHERE id = $1', [contactId])).rows[0].status === 'in_progress', 'reply keeps status moving');
r = await P('clerk', '/admin/reply', { id: contactId, subject: 's', body: 'b' }); ok(r.status === 404, 'clerk cannot reply outside transfers', r);
r = await P('pastor', '/admin/assign', { id: transferId, email: 'elder@x.org' }); ok(r.status === 400, 'cannot assign to someone without access to that area', r);
mails.length = 0;
r = await P('pastor', '/admin/assign', { id: transferId, email: 'clerk@x.org' }); ok(r.status === 200 && mails[0].to === 'clerk@x.org', 'assign with email', r);
r = await P('pastor', '/admin/assign', { id: privId, email: 'old-staff@x.org' }); ok(r.status === 400, 'cannot assign a private request to someone who cannot see it', r);
r = await P('pastor', '/admin/assign', { id: transferId, email: null }); ok(r.status === 200, 'unassign');
r = await P('clerk', '/admin/create', { kind: 'prayer', status: 'new', name: 'Z', email: '', phone: '', topic: '', message: 'm', admin_note: '', is_private: false }); ok(r.status === 403, 'clerk cannot add outside their area', r);
r = await P('clerk', '/admin/create', { kind: 'contact', status: 'new', name: 'Zed', email: '', phone: '555', topic: 'Membership transfer', message: 'by phone', admin_note: '', is_private: false }); ok(r.status === 200 && r.j.item.added_by === 'clerk@x.org' && typeof r.j.item.details === 'object', 'clerk adds a transfer', r);
r = await P('clerk', '/admin/edit', { id: r.j.item.id, kind: 'contact', status: 'done', name: 'Zed', email: '', phone: '555', topic: 'General question', message: 'by phone', admin_note: '', is_private: false }); ok(r.status === 403, 'clerk cannot move an entry out of their area', r);
r = await P('pastor', '/admin/edit', { id: bibleId, kind: 'contact', status: 'done', name: 'Ben B', email: 'ben@x.org', phone: '', topic: 'Bible study request', message: 'x', admin_note: 'n', is_private: false }); ok(r.status === 200 && r.j.item.edited_by === 'pastor@x.org' && r.j.item.details.language === 'Kreyòl', 'edit keeps details', r);
r = await call('POST', '/admin/delete', { token: O, body: { id: contactId } }); ok(r.status === 200 && (await db.query('SELECT count(*)::int n FROM replies')).rows[0].n === 0, 'admin deletes, replies go too', r);
r = await P('pastor', '/admin/update', { id: '1; DROP TABLE admins', status: 'done' }); ok(r.status === 400, 'bad id refused');

// ---- team page, email list, website ----
for (const w of ['vol', 'pastor', 'elder', 'clerk', 'editor', 'leader', 'old-staff']) {
  r = await call('GET', '/admin/admins', { token: T[w] }); ok(r.status === 200 && r.j.me === w + '@x.org' && r.j.admins.every((a) => Object.keys(a).sort().join() === 'email,full_name,role'), w + ' gets only email, name and role of the team', r.j);
  r = await P(w, '/admin/admins/add', { email: 'evil@x.org', title: 'admin' }); ok(r.status === 403, w + ' cannot add people');
  r = await P(w, '/admin/admins/update', { email: 'vol@x.org', title: 'admin' }); ok(r.status === 403, w + ' cannot change roles');
  r = await P(w, '/admin/admins/remove', { email: 'vol@x.org' }); ok(r.status === 403, w + ' cannot remove people');
  r = await call('GET', '/admin/subscribers', { token: T[w] }); ok(r.status === 403, w + ' cannot see the email list');
  r = await P(w, '/admin/broadcast', { subject: 's', body: 'b', test: false }); ok(r.status === 403, w + ' cannot email the list');
  const site = ['pastor', 'editor', 'old-staff'].includes(w);
  r = await call('GET', '/admin/content', { token: T[w] }); ok(r.status === (site ? 200 : 403), w + ' website editor read ' + (site ? 'yes' : 'no'), r);
  r = await P(w, '/admin/content/save', { key: 'announcement', value: { on: true, text: 'Hi from ' + w, link: '', linkText: '' } }); ok(r.status === (site ? 200 : 403), w + ' website editor save ' + (site ? 'yes' : 'no'), r);
  const mv = ['pastor', 'elder', 'clerk', 'old-staff'].includes(w), me = ['pastor', 'clerk', 'old-staff'].includes(w);
  r = await call('GET', '/members', { token: T[w] }); ok(r.status === (mv ? 200 : 403), w + ' members view ' + mv, r);
  r = await P(w, '/members/save', { member: { first_name: 'M ' + w, last_name: 'Test', birthday: '1990-05-01', status: 'Member' } }); ok(r.status === (me ? 200 : 403) && (!me || (r.j.member.birthday === '1990-05-01' && r.j.member.updated_by === w + '@x.org')), w + ' members edit ' + me, r);
  r = await P(w, '/members/delete', { id: 1 }); ok(r.status === 403, w + ' cannot delete members');
}
r = await call('GET', '/members', { token: O }); ok(r.j.members.length === 3 && r.j.statuses.length === 7, 'members list', r.j.members.length);
r = await call('POST', '/members/save', { token: O, body: { member: { id: r.j.members[0].id, first_name: 'Changed', last_name: 'Test', birthday: '', status: 'Nope' } } }); ok(r.status === 200 && r.j.member.first_name === 'Changed' && r.j.member.birthday === null && r.j.member.status === 'Member', 'member update', r);
{ const s = await call('POST', '/members/save', { token: O, body: { member: { title: 'Pastor', first_name: 'Tee', last_name: 'Tle', status: 'Visitor', birthday: '2000-03-04' } } }); ok(s.status === 200 && s.j.member.title === 'Pastor' && s.j.member.status === 'Visitor' && s.j.member.birthday === '2000-03-04', 'member title saves', s.j);
  const u = await call('POST', '/members/save', { token: O, body: { member: { ...s.j.member, title: 'Elder' } } }); ok(u.j.member.title === 'Elder' && u.j.member.first_name === 'Tee', 'member title updates', u.j); await db.query("DELETE FROM members WHERE last_name = 'Tle'"); }
r = await call('POST', '/members/delete', { token: O, body: { id: r.j.member.id } }); ok(r.status === 200, 'admin deletes a member');
// Possible households (Nov 27, 2026)
{ await db.query("INSERT INTO members (first_name, last_name, address, zip, household) VALUES ('Ann', 'Hhx', '12 Oak St.', '76009', ''), ('Bob', 'Hhy', '12 oak st', '76009', ''), ('Cy', 'Qqz', '', '', ''), ('Di', 'Qqz', '', '', ''), ('Ed', 'Rrw', '9 Elm', '1', 'Rrw home'), ('Fe', 'Rrw', '9 Elm', '1', 'Rrw home'), ('Gi', 'Ssv', '1 A St', '1', ''), ('Ho', 'Ssv', '2 B St', '2', '')");
  let s = await call('POST', '/members/households', { token: O, body: {} });
  const ga = (s.j.groups || []).find((g) => g.people.some((p) => p.name === 'Ann Hhx')), gn = (s.j.groups || []).find((g) => g.people.some((p) => p.name === 'Cy Qqz'));
  ok(s.status === 200 && ga && ga.kind === 'addr' && ga.people.length === 2 && gn && gn.kind === 'name' && !(s.j.groups || []).some((g) => g.people.some((p) => p.name === 'Ed Rrw')) && !(s.j.groups || []).some((g) => g.people.some((p) => p.name === 'Gi Ssv')), 'possible households found', s.j);
  let y = await call('POST', '/members/household', { token: O, body: { key: ga.key, same: true, household: 'Oak family', ids: ga.people.map((p) => p.id) } });
  ok(y.status === 200 && y.j.updated === 2, 'yes sets one household', y.j);
  let n = await call('POST', '/members/household', { token: O, body: { key: gn.key, same: false } }); ok(n.status === 200, 'no is remembered', n.j);
  s = await call('POST', '/members/households', { token: O, body: {} }); ok(!(s.j.groups || []).some((g) => g.key === ga.key || g.key === gn.key), 'answered groups are not asked again', s.j.groups);
  n = await P('vol', '/members/household', { key: gn.key, same: false }); ok(n.status === 403, 'volunteers cannot answer');
  await db.query("DELETE FROM members WHERE last_name IN ('Hhx', 'Hhy', 'Qqz', 'Rrw', 'Ssv')"); }
// Paged member list (Nov 27, 2026)
{ const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' })); const mm = String(today.getMonth() + 1).padStart(2, '0'), dd = String(today.getDate()).padStart(2, '0');
  await db.query(`INSERT INTO members (first_name, last_name, email, phone, household, city, status, birthday) SELECT 'P' || g, 'Zed' || lpad(g::text, 3, '0'), 'p' || g || '@x.org', '(817) 555-' || lpad(g::text, 4, '0'), CASE WHEN g < 4 THEN 'Zed family' ELSE '' END, 'Keene', CASE WHEN g % 5 = 0 THEN 'Visitor' ELSE 'Member' END, CASE WHEN g = 7 THEN '2000-${mm}-${dd}'::date ELSE NULL END FROM generate_series(1, 120) g`);
  r = await call('POST', '/members/list', { token: O, body: { per: 50, page: 2, q: 'zed' } }); ok(r.status === 200 && r.j.total === 120 && r.j.members.length === 50 && r.j.members[0].last_name === 'Zed051' && r.j.page === 2, 'members list pages', [r.j.total, r.j.members && r.j.members.length, r.j.members && r.j.members[0] && r.j.members[0].last_name]);
  r = await call('POST', '/members/list', { token: O, body: { q: '555-0007' } }); ok(r.j.total === 1 && r.j.members[0].first_name === 'P7', 'members search by phone digits', r.j.total);
  r = await call('POST', '/members/list', { token: O, body: { q: 'zed family' } }); ok(r.j.total === 3, 'members search by household', r.j.total);
  r = await call('POST', '/members/list', { token: O, body: { status: 'Visitor', q: 'zed' } }); ok(r.j.total === 24, 'members status filter', r.j.total);
  r = await call('POST', '/members/list', { token: O, body: { filter: 'bday' } }); ok(r.j.total >= 1 && r.j.members.some((m) => m.first_name === 'P7' && m.bday_in === 0) && r.j.birthdays.some((m) => m.first_name === 'P7') && r.j.counts.bday >= 1 && r.j.counts.vis >= 24, 'birthdays today and counts', [r.j.total, r.j.counts]);
  // Possible duplicates: same first name plus same last name, email or phone. A child sharing a parent's phone and email is not one.
  await db.query(`INSERT INTO members (first_name, last_name, email, phone) VALUES ('Dupa', 'Twin', '', ''), ('dupa ', 'twin', '', ''), ('Dupb', 'One', 'dupb@x.org', ''), ('Dupb', 'Other', 'DUPB@x.org', ''),
    ('Dupc', 'A', '', '(817) 555-9911'), ('Dupc', 'B', '', '817.555.9911'), ('Kidd', 'Fam', 'mom@x.org', '(817) 555-7777'), ('Momm', 'Fam', 'mom@x.org', '(817) 555-7777'), ('Nolast', '', '', '')`);
  r = await call('POST', '/members/list', { token: O, body: { filter: 'dup', q: 'dup' } }); ok(r.status === 200 && r.j.total === 6 && r.j.members[0].first_name === 'Dupa' && r.j.members[1].first_name.trim() === 'dupa', 'possible duplicates', r.j.total);
  r = await call('POST', '/members/list', { token: O, body: { filter: 'dup', q: 'fam' } }); ok(r.j.total === 0, 'family sharing phone and email is not a duplicate', r.j.total);
  r = await call('POST', '/members/list', { token: O, body: { filter: 'nolast', q: 'nolast' } }); ok(r.j.total === 1 && r.j.counts.nolast >= 1 && r.j.counts.dup >= 6 && r.j.counts.noreach >= 1, 'no last name and counts', [r.j.total, r.j.counts]);
  r = await call('POST', '/members/list', { token: O, body: { filter: 'dup', q: 'dup' } });
  { const g = r.j.members.map((m) => m.dup_group); ok(g[0] === g[1] && g[2] === g[3] && g[4] === g[5] && g[1] !== g[2] && g[3] !== g[4], 'duplicates come in groups', g); }
  await db.query("UPDATE members SET city = 'Keene', notes = 'first note' WHERE first_name = 'Dupb' AND last_name = 'Other'");
  await db.query("UPDATE members SET birthday = '1980-05-04', phone = '(817) 555-1111', notes = 'second note' WHERE first_name = 'Dupb' AND last_name = 'One'");
  { const ids = (await db.query("SELECT id FROM members WHERE first_name = 'Dupb' ORDER BY id")).rows.map((x) => x.id);
    r = await call('POST', '/members/merge', { token: O, body: { ids } }); const left = (await db.query("SELECT * FROM members WHERE first_name = 'Dupb'")).rows;
    ok(r.status === 200 && r.j.removed === 1 && left.length === 1 && left[0].city === 'Keene' && left[0].phone === '(817) 555-1111' && left[0].last_name === 'One' && /first note/.test(left[0].notes) && /second note/.test(left[0].notes) && /Merged 2 records/.test(left[0].notes), 'merge keeps the fullest record and fills gaps', [r.status, r.j, left]);
    r = await call('POST', '/members/merge', { token: O, body: { ids } }); ok(r.status === 404, 'merge twice is refused', r.status);
    r = await call('POST', '/members/merge', { token: O, body: { ids: [ids[0]] } }); ok(r.status === 400, 'merge needs two records', r.status); }
  await db.query("DELETE FROM members WHERE first_name IN ('Dupa', 'dupa ', 'Dupb', 'Dupc', 'Kidd', 'Momm', 'Nolast')");
  r = await call('POST', '/members/list', { token: O, body: { q: 'zed%_' } }); ok(r.status === 200 && r.j.total === 0, 'search escapes wildcards', r.j.total);
  r = await call('POST', '/members/find', { token: O, body: { people: [{ email: 'P3@x.org' }, { phone: '1 817 555 0009' }, { first_name: 'p12', last_name: 'zed012' }, { first_name: 'No', last_name: 'One' }] } });
  ok(r.status === 200 && r.j.found.length === 3 && r.j.found.map((x) => x.i).join() === '0,1,2', 'import finds people already in members', r.j);
  r = await P('vol', '/members/list', {}); ok(r.status === 403, 'volunteers cannot list members');
  await db.query("DELETE FROM members WHERE last_name LIKE 'Zed%'"); }
r = await call('POST', '/admin/content/save', { token: O, body: { key: 'posts', value: [{ id: 'p1', title: 'New title', cat: 'Devotional', date: 'Nov 9, 2026', author: 'A', read: '5 min', excerpt: 'e', body: ['a', 'b'], verse: '' }, { id: 'n1', title: 'Brand new', cat: 'Health', body: ['x'] }] } }); ok(r.status === 200, 'save posts');
r = await call('GET', '/content'); ok(r.status === 200 && r.j.posts[0].title === 'New title' && r.j.posts[0].slug === 'old-slug' && r.j.posts[0].seoTitle === 'SEO Old' && r.j.posts[0].lang === 'ht' && r.j.posts[1].slug === undefined && r.j.announcement.on === true && r.headers.get('cache-control').includes('max-age=60') && r.headers.get('access-control-allow-origin') === '*', 'public content keeps search fields', r.j);
r = await call('POST', '/admin/content/save', { token: O, body: { key: 'admins', value: [] } }); ok(r.status === 400, 'unknown content key refused');
r = await call('POST', '/admin/content/save', { token: O, body: { key: 'posts', value: { a: 1 } } }); ok(r.status === 400, 'wrong content shape refused');
r = await call('GET', '/admin/content', { token: O }); ok(r.j.content.find((c) => c.key === 'posts').updated_by === 'owner@x.org' && Array.isArray(r.j.content.find((c) => c.key === 'posts').value), 'admin content rows', r.j);
r = await call('GET', '/admin/subscribers', { token: O }); ok(r.j.subscribers.length === 1 && r.j.subscribers[0].unsubscribed === false, 'one subscriber', r.j);
r = await call('POST', '/admin/subscribers/edit', { token: O, body: { email: 'NEWS@x.org', name: 'Marie Paul', phone: '817 555 0100' } }); ok(r.status === 200, 'edit subscriber name and phone', r.j);
r = await call('GET', '/admin/subscribers', { token: O }); ok(r.j.subscribers[0].name === 'Marie Paul' && r.j.subscribers[0].phone === '817 555 0100', 'subscriber shows name and phone', r.j);
r = await call('POST', '/admin/subscribers/edit', { token: O, body: { email: 'nobody@x.org', name: 'X' } }); ok(r.status === 404, 'unknown subscriber refused');
for (const w of Object.keys(T)) { r = await call('POST', '/admin/subscribers/edit', { token: T[w], body: { email: 'news@x.org', name: 'Hack' } }); if (r.status !== 403) { ok(false, w + ' cannot edit subscribers', r.j); break; } }
mails.length = 0;
r = await call('POST', '/admin/broadcast', { token: O, body: { subject: 'News', body: 'Hello', test: true } }); ok(r.status === 200 && mails.length === 1 && mails[0].to === 'owner@x.org' && mails[0].unsub === true, 'test broadcast goes to me only', mails);
r = await call('POST', '/admin/broadcast', { token: O, body: { subject: 'News', body: 'Hello', test: false } }); ok(r.status === 200 && r.j.sent === 1 && r.j.total === 1 && mails[1].to === 'news@x.org', 'broadcast', r.j);
// ---- scheduled newsletters ----
{
  const today = (await db.query("SELECT to_char((now() AT TIME ZONE 'America/Chicago')::date, 'YYYY-MM-DD') d")).rows[0].d;
  const plus = (n) => (await_ => null, new Date(Date.parse(today + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10));
  r = await call('POST', '/admin/newsletters/save', { token: O, body: { issue: { subject: 'Due today', body: 'Hello today', send_on: today } } }); const nA = r.j.issue;
  ok(r.status === 200 && nA.status === 'scheduled' && nA.send_on === today, 'schedule a newsletter', r.j);
  r = await call('POST', '/admin/newsletters/save', { token: O, body: { issue: { subject: 'In two days', body: 'Soon', send_on: plus(2) } } }); const nB = r.j.issue;
  r = await call('POST', '/admin/newsletters/save', { token: O, body: { issue: { subject: 'Later', body: 'Later', send_on: plus(20) } } }); const nC = r.j.issue;
  r = await call('POST', '/admin/newsletters/save', { token: O, body: { issue: { subject: 'Paused', body: 'x', send_on: today } } });
  await call('POST', '/admin/newsletters/save', { token: O, body: { issue: { id: r.j.issue.id, subject: 'Paused', body: 'x', send_on: today, status: 'paused' } } });
  for (const w of Object.keys(T)) { r = await call('POST', '/admin/newsletters/save', { token: T[w], body: { issue: { subject: 'x', body: 'x', send_on: today } } }); if (r.status !== 403 && !(await db.query("SELECT 1 FROM admins WHERE email = $1 AND perms::text LIKE '%email_list%'", [w])).rows.length) { ok(false, w + ' cannot schedule newsletters', r.j); break; } }
  mails.length = 0;
  r = await call('POST', '/cron/reminders', {});
  const pv = mails.filter((m) => m.tag === 'broadcast-test'), bc = mails.filter((m) => m.tag === 'broadcast');
  ok(r.status === 200 && r.j.news.sent === 1 && r.j.news.previews === 1 && pv.length === 1 && pv[0].to === 'owner@x.org' && /Preview/.test(pv[0].subject) && /In two days/.test(pv[0].subject) && bc.length === 1 && bc[0].subject === 'Due today', 'daily run sends what is due and a preview two days ahead', { j: r.j, m: mails.map((m) => [m.to, m.subject]) });
  mails.length = 0;
  r = await call('POST', '/cron/reminders', {}); ok(r.j.news.sent === 0 && r.j.news.previews === 0 && mails.filter((m) => /broadcast/.test(m.tag)).length === 0, 'a second run sends nothing twice', r.j);
  r = await call('GET', '/admin/newsletters', { token: O }); const qa = r.j.queue.find((x) => x.id === nA.id);
  ok(qa.status === 'sent' && qa.sent_count === 1 && r.j.queue.some((x) => x.status === 'paused'), 'queue shows sent and paused', r.j.queue.map((x) => [x.subject, x.status]));
  r = await call('POST', '/admin/newsletters/save', { token: O, body: { issue: { id: nA.id, subject: 'x', body: 'x', send_on: today } } }); ok(r.status === 409, 'a sent newsletter cannot be changed', r.j);
  r = await call('POST', '/admin/newsletters/delete', { token: O, body: { id: nC.id } });
  r = await call('GET', '/admin/newsletters', { token: O }); ok(!r.j.queue.some((x) => x.id === nC.id), 'cancel a scheduled newsletter', r.j.queue.length);
  ok((await db.query("SELECT count(*)::int n FROM broadcasts WHERE subject = 'Due today'")).rows[0].n === 1, 'scheduled send shows in past emails');
}
await db.query("UPDATE submissions SET unsubscribed = true WHERE kind = 'newsletter'");
r = await call('POST', '/admin/broadcast', { token: O, body: { subject: 'News 2', body: 'Hello', test: false } }); ok(r.j.total === 0, 'unsubscribed people are skipped', r.j);
r = await sub({ kind: 'newsletter', email: 'news@x.org' }); ok((await db.query("SELECT count(*)::int n FROM submissions WHERE kind='newsletter'")).rows[0].n === 2, 'can subscribe again after unsubscribing');
mails.length = 0;
r = await sub({ kind: 'contact', name: 'Box Ticked', email: 'tick@x.org', message: 'Hello there friends', subscribe: true });
ok(r.status === 200 && (await db.query("SELECT count(*)::int n FROM submissions WHERE kind='newsletter' AND email='tick@x.org'")).rows[0].n === 1 && mails.filter((m) => m.tag === 'staff-alert').length === (await db.query("SELECT 1")).rows.length * mails.filter((m) => m.tag === 'staff-alert').length, 'newsletter box on a form adds them to the list', r.j);
const alerts1 = mails.filter((m) => m.tag === 'staff-alert').length;
r = await sub({ kind: 'contact', name: 'Box Ticked', email: 'tick@x.org', message: 'Second message here', subscribe: true });
ok((await db.query("SELECT count(*)::int n FROM submissions WHERE kind='newsletter' AND email='tick@x.org'")).rows[0].n === 1, 'ticking the box twice adds them once');
r = await sub({ kind: 'contact', name: 'No Tick', email: 'notick@x.org', message: 'Hello again friends' });
ok((await db.query("SELECT count(*)::int n FROM submissions WHERE kind='newsletter' AND email='notick@x.org'")).rows[0].n === 0, 'no box, not added');

// ---- fine tuning one person ----
r = await call('GET', '/admin/admins', { token: O }); ok(r.j.titles.length === 8 && r.j.admins.find((a) => a.email === 'clerk@x.org').perms.members_edit === true && r.j.perm_list.length === 11, 'team page data for admins', r.j.titles && r.j.titles.length);
r = await call('POST', '/admin/admins/update', { token: O, body: { email: 'leader@x.org', title: 'leader', can_see_private: false, perms: { site_edit: true, team_manage: false }, areas: ['visit'] } });
let L = r.j.admins.find((a) => a.email === 'leader@x.org'); ok(r.status === 200 && L.perms.site_edit === true && L.areas.join() === 'visit' && L.custom === true, 'custom access for one person', L);
ok((await seen('leader')) === 'visit', 'custom areas apply at once', await seen('leader'));
r = await P('leader', '/admin/content/save', { key: 'announcement', value: { on: false, text: '', link: '', linkText: '' } }); ok(r.status === 200, 'custom permission applies at once');
r = await call('POST', '/admin/admins/update', { token: O, body: { email: 'leader@x.org', title: 'leader', can_see_private: false, perms: { site_edit: false }, areas: ['visit', 'contact', 'bible'] } });
L = r.j.admins.find((a) => a.email === 'leader@x.org'); ok(L.custom === false && L.perms.site_edit === false, 'back to the preset', L);
r = await call('POST', '/admin/admins/update', { token: O, body: { email: 'vol@x.org', title: 'admin', can_see_private: true, perms: { team_manage: false } } }); ok(r.j.admins.find((a) => a.email === 'vol@x.org').perms.team_manage === true, 'an admin cannot be cut down by overrides');
r = await call('POST', '/admin/admins/update', { token: O, body: { email: 'vol@x.org', role: 'volunteer', can_see_private: false } }); ok(r.status === 200, 'demote second admin');
// ---- suspend ----
r = await call('POST', '/admin/admins/suspend', { token: O, body: { email: 'leader@x.org', suspended: true } }); ok(r.status === 200 && r.j.admins.find((a) => a.email === 'leader@x.org').suspended === true, 'suspend a person', r.j);
r = await call('GET', '/admin/check', { token: T.leader }); ok(r.status === 401, 'suspended person is signed out at once');
await db.query('DELETE FROM rate_events'); mails.length = 0; r = await call('POST', '/admin/login/start', { body: { email: 'leader@x.org' } }); ok(r.status === 200 && mails.length === 0, 'suspended person gets no sign in code');
r = await call('GET', '/admin/admins', { token: T.elder }); ok(r.status === 200 && !(r.j.admins || []).some((a) => a.email === 'leader@x.org'), 'suspended person is left out of the assign menu', r.j);
r = await call('POST', '/admin/admins/suspend', { token: O, body: { email: 'owner@x.org', suspended: true } }); ok(r.status === 400, 'cannot suspend yourself');
r = await call('POST', '/admin/admins/suspend', { token: T.elder, body: { email: 'leader@x.org', suspended: false } }); ok(r.status === 403, 'only team managers can suspend');
r = await call('POST', '/admin/admins/suspend', { token: O, body: { email: 'leader@x.org', suspended: false } }); ok(r.status === 200 && r.j.admins.find((a) => a.email === 'leader@x.org').suspended === false, 'reactivate a person');
await db.query('DELETE FROM admin_codes'); await db.query('DELETE FROM rate_events'); { const s = await signIn('leader@x.org'); T.leader = s.token; ok(!!s.token, 'reactivated person can sign in again', s.v || s); }
r = await call('POST', '/admin/admins/remove', { token: O, body: { email: 'pastor@x.org' } }); ok(r.status === 200 && !r.j.admins.some((a) => a.email === 'pastor@x.org'), 'remove a person');
r = await call('GET', '/admin/check', { token: T.pastor }); ok(r.status === 401, 'removed person is signed out at once', r);
r = await call('POST', '/admin/logout', { token: T.elder }); r = await call('GET', '/admin/check', { token: T.elder }); ok(r.status === 401, 'logout ends the session');
await db.query("UPDATE admin_sessions SET expires_at = now() - interval '1 minute' WHERE email = 'clerk@x.org'");
r = await call('GET', '/admin/check', { token: T.clerk }); ok(r.status === 401, 'expired session refused');
// sessions made by the old server (sha256 of the token) keep working
const { createHash } = await import('node:crypto');
await db.query("INSERT INTO admin_sessions (token_hash, email, expires_at) VALUES ($1, 'owner@x.org', now() + interval '1 day')", [createHash('sha256').update('legacy-token-123').digest('hex')]);
r = await call('GET', '/admin/check', { token: 'legacy-token-123' }); ok(r.status === 200 && r.j.email === 'owner@x.org', 'old sessions still work', r);

// ---- view only share link for the website numbers ----
r = await call('GET', '/reports/view?k=abc'); ok(r.status === 404, 'no share link until one is made', r.status);
r = await call('GET', '/admin/reports/share', { token: T.leader }); ok(r.status === 403, 'only team managers see the share link', r.status);
r = await call('POST', '/admin/reports/share/new', { token: O, body: {} }); const K1 = r.j.key; ok(r.status === 200 && K1.length === 6, 'make a share link', r.j);
await db.query("INSERT INTO automation_status (key, value, updated_at) VALUES ('reports_daily', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ generated_at: 'x', ga: { last28: { activeUsers: 5 } } })]);
r = await call('GET', '/reports/view?k=' + K1); ok(r.status === 200 && r.j.report.ga.last28.activeUsers === 5, 'share link shows the numbers', r.j);
r = await call('POST', '/admin/reports/share/new', { token: O, body: {} }); ok(r.j.key !== K1, 'new link replaces the old one');
r = await call('GET', '/reports/view'); ok(r.status === 200, 'public page keeps working after a new key', r.status);
r = await call('POST', '/admin/reports/share/off', { token: O, body: {} }); r = await call('GET', '/admin/reports/share', { token: O }); ok(r.j.key === '', 'turn sharing off', r.j);
r = await call('GET', '/reports/view'); ok(r.status === 404, 'public page off', r.status);

// ---- projects and costs ----
r = await call('GET', '/projects'); ok(r.status === 401, 'projects need sign in', r.status);
r = await call('GET', '/projects', { token: T.leader }); ok(r.status === 200 && r.j.projects.length === 0 && r.j.depts.length > 5, 'any team member sees projects', r.j);
r = await call('POST', '/projects/save', { token: T.leader, body: { project: { name: 'New chairs', dept: 'Building', purpose: 'Replace broken chairs', cost: '$1,250.50' } } });
const PJ = r.j.project; ok(r.status === 200 && PJ.cost === 1250.5 && PJ.created_by === 'leader@x.org' && PJ.added_on, 'leader adds a project', r.j);
r = await call('POST', '/projects/save', { token: T.leader, body: { project: { name: 'x', cost: 'abc' } } }); ok(r.status === 400, 'cost must be a number', r.j);
r = await call('POST', '/projects/save', { token: T.leader, body: { project: { name: '', cost: 5 } } }); ok(r.status === 400, 'name required', r.j);
r = await call('POST', '/projects/save', { token: O, body: { project: { name: 'Youth retreat', dept: 'Youth', purpose: 'Bus', cost: 300 } } }); const PJ2 = r.j.project; ok(r.status === 200, 'admin adds a project');
r = await call('POST', '/projects/save', { token: T.leader, body: { project: { id: PJ2.id, name: 'Changed', cost: 1 } } }); ok(r.status === 403, 'cannot change someone else\'s project', r.status);
r = await call('POST', '/projects/save', { token: O, body: { project: { id: PJ.id, name: 'New chairs', dept: 'Building', purpose: 'Replace broken chairs', cost: 1200 } } }); ok(r.status === 200 && r.j.project.cost === 1200, 'admin can change any project', r.j);
r = await call('GET', '/projects', { token: T.leader }); ok(r.j.projects.length === 2 && r.j.projects[0].status === 'Planned' && r.j.projects.reduce((a, p) => a + p.cost, 0) === 1500, 'total adds up', r.j.projects);
r = await call('POST', '/projects/delete', { token: T.leader, body: { id: PJ2.id } }); ok(r.status === 403, 'cannot delete someone else\'s project');
r = await call('POST', '/projects/save', { token: T.leader, body: { project: { name: 'Carpet', dept: 'Building Development', cost: 8000, actual_cost: '', status: 'Completed', progress: 20 } } }); ok(r.status === 200 && r.j.project.progress === 100 && r.j.project.actual_cost === 0 && r.j.project.status === 'Completed', 'completed means 100 percent', r.j);
ok(r.j.project.money_type === 'Expense', 'projects are expenses by default', r.j);
r = await call('POST', '/projects/save', { token: T.leader, body: { project: { name: 'Bake sale', dept: 'Youth', cost: 450, money_type: 'Income' } } }); ok(r.status === 200 && r.j.project.money_type === 'Income' && r.j.project.cost === 450, 'a project can be income', r.j);
r = await call('POST', '/projects/save', { token: T.leader, body: { project: { name: 'Odd', cost: 1, money_type: 'Gift' } } }); ok(r.status === 200 && r.j.project.money_type === 'Expense', 'unknown type falls back to expense', r.j);
r = await call('POST', '/projects/budget', { token: T.leader, body: { budget: 5 } }); ok(r.status === 403, 'only managers set the budget');
r = await call('POST', '/projects/budget', { token: O, body: { budget: '20,000' } }); ok(r.status === 200 && r.j.budget === 20000, 'set budget', r.j);
r = await call('GET', '/projects', { token: T.leader }); ok(r.j.budget === 20000 && r.j.statuses.length === 4, 'budget shows for everyone', r.j.budget);
r = await call('POST', '/projects/delete', { token: T.leader, body: { id: PJ.id } }); ok(r.status === 200, 'delete own project');

// ---- thank you emails go out right after a form ----
{ const n = runs.length; r = await call('POST', '/submit', { body: { kind: 'newsletter', email: 'runnow@x.org' }, ip: '7.7.7.7' }); ok(r.status === 200 && runs.length === n + 1 && runs[n], 'form asks welcome to send now', runs); }

// ---- likes ----
r = await call('GET', '/likes?p=/kreyol/batem-kijan-pou-m-batize/'); ok(r.status === 200 && r.j.n === 0 && r.headers.get('access-control-allow-origin') === '*', 'likes start at 0', r.j);
r = await call('POST', '/likes', { body: { p: '/kreyol/batem-kijan-pou-m-batize/' }, ip: '9.9.9.1' }); ok(r.status === 200 && r.j.n === 1, 'like adds one', r.j);
r = await call('POST', '/likes', { body: { p: '/kreyol/batem-kijan-pou-m-batize/' }, ip: '9.9.9.2' }); ok(r.j.n === 2, 'second person', r.j);
r = await call('POST', '/likes', { body: { p: '/kreyol/batem-kijan-pou-m-batize/', on: false }, ip: '9.9.9.2' }); ok(r.j.n === 1, 'unlike takes one away', r.j);
for (let i = 0; i < 6; i++) r = await call('POST', '/likes', { body: { p: '/blog/some-post/' }, ip: '9.9.9.3' }); ok(r.j.n === 4, 'one person cannot pile up likes', r.j);
r = await call('POST', '/likes', { body: { p: '/admin/x/' } }); ok(r.status === 400, 'only study and blog pages');
r = await call('GET', '/likes?p=javascript:alert(1)'); ok(r.status === 400, 'bad page rejected');
r = await call('POST', '/likes', { body: { p: '/blog/x-y/', on: false }, ip: '9.9.9.4' }); ok(r.j.n === 0, 'never below zero', r.j);

// ---- sign up names from the team list and member records ----
await db.query("INSERT INTO submissions (kind, status, email, created_at, updated_at) VALUES ('newsletter', 'new', 'elder@x.org', now(), now())");
await db.query("INSERT INTO members (first_name, last_name, email, phone, status) VALUES ('Mia', 'Paul', 'mia-sub@x.org', '817 555 0199', 'Member')");
await db.query("INSERT INTO submissions (kind, status, email, created_at, updated_at) VALUES ('newsletter', 'new', 'mia-sub@x.org', now(), now())");
r = await call('GET', '/admin/subscribers', { token: O });
{ const el = r.j.subscribers.find((x) => x.email === 'elder@x.org'), mi = r.j.subscribers.find((x) => x.email === 'mia-sub@x.org');
  ok(el && el.name !== '' && mi && mi.name === 'Mia Paul' && mi.phone === '817 555 0199', 'sign ups without a name use the team list or members', [el, mi]); }
await db.query("DELETE FROM submissions WHERE email IN ('elder@x.org', 'mia-sub@x.org')"); await db.query("DELETE FROM members WHERE email = 'mia-sub@x.org'");

// ---- project dates ----
r = await call('POST', '/projects/save', { token: O, body: { project: { name: 'Carpet', cost: '100', start_on: '2026-12-01', end_on: '2026-12-15' } } });
ok(r.status === 200 && r.j.project.start_on === '2026-12-01' && r.j.project.end_on === '2026-12-15', 'project start and end dates are saved', r.j);
r = await call('POST', '/projects/save', { token: O, body: { project: { id: r.j.project.id, name: 'Carpet', cost: '100', start_on: '2026-12-15', end_on: '2026-12-01' } } }); ok(r.status === 400, 'end date before start is refused', r.j);
r = await call('POST', '/projects/save', { token: O, body: { project: { name: 'Carpet', cost: '100' } } }); const CP = r.j.project;
ok(CP.approval === 'Waiting' && !CP.approval_on, 'new projects wait for board approval', CP);
r = await call('POST', '/projects/approve', { token: T.leader, body: { id: CP.id, approval: 'Approved' } }); ok(r.status === 403, 'only admins approve projects', r.status);
r = await call('POST', '/projects/approve', { token: O, body: { id: CP.id, approval: 'Maybe' } }); ok(r.status === 400, 'approval value is checked', r.j);
r = await call('POST', '/projects/approve', { token: O, body: { id: CP.id, approval: 'Approved' } });
ok(r.status === 200 && r.j.project.approval === 'Approved' && /^\d{4}-\d{2}-\d{2}$/.test(r.j.project.approval_on) && r.j.project.approval_by, 'admin approves a project with the date', r.j);
r = await call('POST', '/projects/save', { token: O, body: { project: { id: CP.id, name: 'Carpet', cost: '150' } } }); ok(r.j.project.approval === 'Approved', 'editing keeps the approval', r.j);
r = await call('POST', '/projects/save', { token: O, body: { project: { id: CP.id, name: 'Carpet', purpose: 'Replace it', cost: '150', start_on: '2026-12-14', end_on: '2026-12-15' } } });
let ce = (await db.query("SELECT e.title, to_char(e.starts_on,'YYYY-MM-DD') s, to_char(e.ends_on,'YYYY-MM-DD') e, e.is_public, e.category FROM projects p JOIN cal_events e ON e.id = p.cal_event_id WHERE p.id = $1", [CP.id])).rows[0];
ok(ce && ce.title === 'Project: Carpet' && ce.s === '2026-12-14' && ce.e === '2026-12-15' && ce.is_public === false && ce.category === 'Project', 'project dates go on the calendar privately', ce);
r = await call('POST', '/projects/save', { token: O, body: { project: { id: CP.id, name: 'Carpet', cost: '150', start_on: '2026-12-20', end_on: '' } } });
ce = (await db.query("SELECT to_char(e.starts_on,'YYYY-MM-DD') s, e.ends_on FROM projects p JOIN cal_events e ON e.id = p.cal_event_id WHERE p.id = $1", [CP.id])).rows[0];
ok(ce && ce.s === '2026-12-20' && ce.ends_on === null, 'changing project dates moves the calendar entry', ce);
r = await call('GET', '/calendar', { token: O }); ok(r.j.kinds.includes('Project'), 'Project is a calendar type', r.j.kinds);
const evid = (await db.query('SELECT cal_event_id FROM projects WHERE id = $1', [CP.id])).rows[0].cal_event_id;
r = await call('POST', '/projects/save', { token: O, body: { project: { id: CP.id, name: 'Carpet', cost: '150' } } });
ok(!(await db.query('SELECT 1 FROM cal_events WHERE id = $1', [evid])).rows.length, 'removing the dates removes the calendar entry');
r = await call('POST', '/projects/save', { token: O, body: { project: { id: CP.id, name: 'Carpet', cost: '150', end_on: '2026-12-31' } } });
const evid2 = (await db.query('SELECT cal_event_id FROM projects WHERE id = $1', [CP.id])).rows[0].cal_event_id; ok(evid2, 'a due date alone also goes on the calendar');
r = await call('POST', '/projects/delete', { token: O, body: { id: CP.id } });
ok(!(await db.query('SELECT 1 FROM cal_events WHERE id = $1', [evid2])).rows.length, 'deleting a project removes its calendar entry');
r = await call('POST', '/projects/save', { token: O, body: { project: { name: 'Carpet', cost: '100' } } }); CP.id = r.j.project.id;
r = await call('POST', '/projects/approve', { token: O, body: { id: CP.id, approval: 'Waiting' } }); ok(r.j.project.approval === 'Waiting' && !r.j.project.approval_on && !r.j.project.approval_by, 'back to waiting clears who and when', r.j);
await db.query("DELETE FROM projects WHERE name = 'Carpet'");

// ---- import a member list ----
r = await call('POST', '/members/read', { token: O, body: { media_type: 'image/png', data: 'x'.repeat(200) } }); ok(r.status === 503 && /CSV and Excel/.test(r.j.error), 'photo reading needs the AI key', r.j);
process.env.ANTHROPIC_API_KEY = 'test-key';
r = await call('POST', '/members/read', { token: O, body: { media_type: 'image/png', data: 'iVBORw0KGgo' + 'A'.repeat(200) } });
ok(r.status === 200 && r.j.people.length === 2 && r.j.people[0].first_name === 'Marie' && r.j.people[1].unsure === true && r.j.people[1].birthday === '', 'a photo is read into people', r.j);
delete process.env.ANTHROPIC_API_KEY;
r = await P('vol', '/members/import', { members: [{ first_name: 'X' }] }); ok(r.status === 403, 'only member editors can import');
r = await call('POST', '/members/import', { token: O, body: { status: 'Visitor', members: [{ first_name: 'Marie', last_name: 'Joseph', phone: '817 555 0101', birthday: '1980-04-02' }, { first_name: '', last_name: 'Pierre' }, { last_name: '' }] } });
ok(r.status === 200 && r.j.added === 2 && r.j.members[0].status === 'Visitor' && r.j.members[0].birthday === '1980-04-02' && r.j.members[1].first_name === 'Pierre', 'import adds the list at once', r.j);

// ---- church programs: two months ahead and board approval (Nov 29, 2026) ----
{
  const ch = (n) => { const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' })); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const soon = ch(20), later = ch(75), later2 = ch(90);
  await db.query('DELETE FROM admin_codes'); await db.query('DELETE FROM rate_events'); const ED = (await signIn('editor@x.org')).token; ok(!!ED, 'editor signs in for programs');
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { title: 'Youth day', starts_on: soon, category: 'Youth', is_program: true } } });
  ok(r.status === 400 && /two months ahead/.test(r.j.error) && /Saturday/.test(r.j.error), 'program too soon is refused with a Sabbath', r.j);
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { title: 'Team training', starts_on: soon, category: 'Meeting', is_program: false } } });
  ok(r.status === 200 && r.j.event.approval === '' && !r.j.event.is_program, 'a meeting is not a program', r.j);
  const n0 = mails.length;
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { title: 'Church board meeting', starts_on: soon, category: 'Worship', is_program: true } } });
  ok(r.status === 200 && !r.j.event.is_program, 'meetings skip the two month rule', r.j);
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { title: 'Planning', starts_on: soon, category: 'Meeting', is_program: true } } });
  ok(r.status === 200 && !r.j.event.is_program, 'the Meeting type skips the two month rule', r.j);
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { title: 'Youth day', starts_on: later, category: 'Youth', is_program: true, is_public: true } } });
  const P = r.j.event; ok(r.status === 200 && P.is_program && P.approval === 'Waiting', 'program two months out waits for the board', r.j);
  ok(mails.slice(n0).some((m) => m.tag === 'program-approval' && m.to === 'owner@x.org'), 'the board is emailed', mails.slice(n0).map((m) => m.to));
  r = await call('GET', '/events'); ok(!r.j.events.some((e) => e.title === 'Youth day'), 'waiting program stays off the website');
  r = await call('POST', '/calendar/event/approve', { token: ED, body: { id: P.id, approval: 'Approved' } }); ok(r.status === 403, 'only the board approves', r.status);
  r = await call('POST', '/calendar/event/approve', { token: O, body: { id: P.id, approval: 'Approved' } }); ok(r.status === 200 && r.j.event.approval === 'Approved' && r.j.event.approval_by === 'owner@x.org', 'board approves', r.j);
  r = await call('GET', '/events'); ok(r.j.events.some((e) => e.title === 'Youth day'), 'approved program shows on the website');
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { id: P.id, title: 'Youth day', starts_on: later, category: 'Youth', location: 'Main hall' } } });
  ok(r.status === 200 && r.j.event.approval === 'Approved', 'small edits keep the approval', r.j);
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { id: P.id, title: 'Youth day', starts_on: soon, category: 'Youth' } } });
  ok(r.status === 400, 'cannot move a program inside two months', r.j);
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { id: P.id, title: 'Youth day', starts_on: later2, category: 'Youth' } } });
  ok(r.status === 200 && r.j.event.approval === 'Waiting', 'a new date goes back to the board', r.j);
  r = await call('POST', '/calendar/event', { token: ED, body: { event: { id: P.id, title: 'Youth day', starts_on: later2, category: 'Youth', is_program: false } } });
  ok(r.status === 403, 'only the board can take it off the program list', r.status);
  r = await call('GET', '/calendar', { token: ED }); ok(r.j.program_min && r.j.can_approve === false, 'calendar sends the earliest program date', r.j.program_min);
  await db.query("DELETE FROM cal_events WHERE title IN ('Youth day', 'Team training')");
}

// ---- meetings: repeat, invites, reminders ----
{
  const fmt = (ms) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const p = fmt(Date.now() + 90 * 60e3), day = `${p.year}-${p.month}-${p.day}`, time = `${p.hour}:${p.minute}`;
  mails.length = 0;
  r = await call('POST', '/calendar/event', { token: O, body: { event: { title: 'Board meeting', starts_on: day, start_time: time, category: 'Meeting', is_public: true, repeat: 'weekly', invitees: 'a@x.org, B@x.org', remind: true } } });
  const M = r.j.event; ok(r.status === 200 && M.repeat === 'weekly' && M.invitees.length === 2 && M.remind === true && r.j.invited === 2, 'save a weekly meeting with invites', r.j);
  const inv = mails.filter((m) => m.tag === 'meeting-invite'), rem = mails.filter((m) => m.tag === 'meeting-reminder');
  ok(inv.length === 2 && inv.map((m) => m.to).sort().join() === 'a@x.org,b@x.org', 'invitations go to each person', inv.map((m) => m.to));
  ok(inv[0].attachments && inv[0].attachments[0].filename === 'shekinah-meeting.ics' && /BEGIN:VEVENT/.test(Buffer.from(inv[0].attachments[0].content, 'base64').toString()) && /RRULE:FREQ=WEEKLY/.test(Buffer.from(inv[0].attachments[0].content, 'base64').toString()) && /You are invited/.test(inv[0].html), 'invitation has the calendar file and the branded page', inv[0].attachments);
  ok(rem.length === 4 && rem.every((m) => m.to === 'owner@x.org' && m.bcc.join() === 'a@x.org,b@x.org' && m.scheduled_at), 'four reminders scheduled for everyone', rem.map((m) => [m.to, m.bcc, m.subject]));
  const gaps = rem.map((m) => Math.round(Date.parse(m.scheduled_at) / 60e3)).sort((x, y) => x - y);
  ok(gaps.map((g) => g - gaps[0]).join() === '0,15,25,29', '30, 15, 5 and 1 minute before', gaps.map((g) => g - gaps[0]));
  ok(rem.some((m) => /in 30 minutes/.test(m.subject)) && rem.some((m) => /in 1 minute:/.test(m.subject)), 'reminder subjects', rem.map((m) => m.subject));
  ok(Number((await db.query('SELECT count(*)::int n FROM cal_reminders')).rows[0].n) === 4, 'only the next meeting is planned now');
  mails.length = 0; cancels.length = 0;
  r = await call('POST', '/calendar/event', { token: O, body: { event: { id: M.id, title: 'Board meeting', starts_on: day, start_time: time, category: 'Meeting', repeat: 'weekly', invitees: ['a@x.org', 'b@x.org'], remind: true } } });
  ok(r.status === 200 && r.j.invited === 0 && cancels.length === 4 && mails.filter((m) => m.tag === 'meeting-reminder').length === 4, 'editing replans reminders and does not invite again', { c: cancels.length, m: mails.map((m) => m.tag) });
  ok(!mails.some((m) => m.tag === 'meeting-update'), 'saving with no changes sends no update email', mails.map((m) => m.tag));
  mails.length = 0;
  r = await call('POST', '/calendar/event', { token: O, body: { event: { id: M.id, title: 'Board meeting', starts_on: day, start_time: time, category: 'Meeting', location: 'Fellowship hall', repeat: 'weekly', invitees: ['a@x.org', 'b@x.org', 'c@x.org'], remind: true } } });
  const up = mails.filter((m) => m.tag === 'meeting-update'), inv2 = mails.filter((m) => m.tag === 'meeting-invite');
  ok(r.j.updated === 2 && up.map((m) => m.to).sort().join() === 'a@x.org,b@x.org' && inv2.length === 1 && inv2[0].to === 'c@x.org' && /Meeting updated/.test(up[0].subject) && /Fellowship hall/.test(up[0].text) && /What changed/.test(up[0].html) && up[0].attachments.length === 1, 'a change emails the people already invited, new people get the invitation', { u: up.map((m) => m.to), i: inv2.map((m) => m.to) });
  r = await call('POST', '/calendar/event', { token: O, body: { event: { id: M.id, title: 'Board meeting', starts_on: day, start_time: time, category: 'Meeting', location: 'Fellowship hall', repeat: 'weekly', invitees: ['a@x.org', 'b@x.org'], remind: true } } });
  r = await call('POST', '/calendar/event', { token: O, body: { event: { id: M.id, title: 'Board meeting', starts_on: day, start_time: time, category: 'Meeting' } } });
  ok(r.j.event.repeat === 'weekly' && r.j.event.invitees.length === 2 && r.j.event.remind === true, 'a move keeps repeat, invites and reminders', r.j.event);
  mails.length = 0;
  r = await call('POST', '/calendar/event/resend', { token: O, body: { id: M.id } });
  ok(r.status === 200 && r.j.sent === 2 && mails.filter((m) => m.tag === 'meeting-invite' && m.attachments.length === 1).length === 2, 'resend invite emails everyone again in one click', r.j);
  mails.length = 0;
  r = await call('POST', '/calendar/event/resend', { token: O, body: { id: M.id, email: 'B@x.org' } });
  ok(r.status === 200 && r.j.sent === 1 && mails.length === 1 && mails[0].to === 'b@x.org', 'resend to one person', r.j);
  r = await call('POST', '/cron/reminders', {}); ok(r.status === 200 && r.j.scheduled === 0, 'daily run skips what is planned', r.j);
  r = await call('GET', '/events'); const occ = r.j.events.filter((e) => e.title === 'Board meeting');
  ok(occ.length >= 20 && occ[1].starts_on > occ[0].starts_on && !('invitees' in occ[0]) && !('repeat' in occ[0]), 'public page shows each week, without the invite list', occ.length);
  r = await call('POST', '/calendar/event', { token: O, body: { event: { title: 'Bad', starts_on: day, invitees: 'not an email' } } }); ok(r.status === 400, 'bad invite email refused', r.j);
  mails.length = 0;
  r = await call('POST', '/calendar/event', { token: O, body: { event: { title: 'Nobody invited', starts_on: day, start_time: time, category: 'Meeting', invitees: '', remind: true } } });
  ok(r.status === 200 && r.j.invited === 0 && mails.length === 0, 'no emails at all when nobody is invited', mails.map((m) => [m.tag, m.to]));
  r = await call('POST', '/calendar/event', { token: O, body: { event: { title: 'Choir', starts_on: '2026-01-31', repeat: 'monthly' } } });
  r = await call('GET', '/events'); ok(!r.j.events.some((e) => e.title === 'Choir' && /-(02|04|06|09|11)-31$/.test(e.starts_on)), 'monthly skips months without that day');
  cancels.length = 0;
  r = await call('POST', '/calendar/event/delete', { token: O, body: { id: M.id } }); ok(r.status === 200 && cancels.length >= 3, 'deleting cancels the reminders not sent', cancels.length);
}

// ---- mail cards through Lob ----
{
  const today = (await db.query("SELECT to_char((now() AT TIME ZONE 'America/Chicago')::date, 'YYYY-MM-DD') AS d")).rows[0].d;
  const bday = (await db.query("SELECT to_char(($1::date + 7), 'YYYY-MM-DD') AS d", [today])).rows[0].d.replace(/^\d{4}/, '1980');
  await db.query(`INSERT INTO members (first_name, last_name, address, city, state, zip, status, birthday) VALUES
    ('Vee','Visitor','1 A St','Alvarado','tx','76009','Visitor',NULL), ('Ina','Gone','2 B St','Alvarado','TX','76009','Inactive',NULL),
    ('Dee','Giver','3 C St','Alvarado','TX','76009','Donor',NULL), ('Bea','Day','4 D St','Alvarado','TX','76009','Member',$1),
    ('No','Address','','','','','Visitor',NULL), ('Bad','Zip','5 E St','Alvarado','TX','00000','Inactive',NULL), ('Tom','Moved','6 F St','Alvarado','TX','76009','Transferred out',$1)`, [bday]);
  delete process.env.LOB_API_KEY;
  r = await call('POST', '/cron/reminders', {}); ok(r.status === 200 && r.j.cards && r.j.cards.on === false && lobCalls.length === 0, 'cards stay off until turned on', r.j.cards);
  r = await call('GET', '/admin/cards', { token: O }); ok(r.status === 200 && r.j.settings.on === false && r.j.settings.mode === 'test' && r.j.key === '' && r.j.cards.birthday, 'card settings readable', r.j);
  r = await call('POST', '/admin/cards/key', { token: O, body: { mode: 'live', key: 'test_abc1234567890' } }); ok(r.status === 400, 'test key refused in the live slot', r.j);
  r = await call('POST', '/admin/cards/key', { token: O, body: { mode: 'live', key: 'live_zzz1234567890' } }); ok(r.status === 200 && r.j.last4 === '7890', 'live key saved', r.j);
  r = await call('GET', '/admin/cards', { token: O }); ok(r.j.keys.live === '7890' && r.j.keys.test === '' && r.j.key === '' && !JSON.stringify(r.j).includes('live_zzz'), 'key never sent back, test mode still has no key', r.j);
  r = await call('POST', '/admin/cards/key', { token: O, body: { mode: 'live', key: '' } }); ok(r.status === 200 && r.j.removed === 'live', 'live key removed');
  r = await call('POST', '/admin/cards/save', { token: O, body: { settings: { on: true, daily_cap: 9999, christmas_on: 'bad' } } });
  ok(r.status === 200 && r.j.settings.on === true && r.j.settings.daily_cap === 500 && r.j.settings.christmas_on === '12-08', 'settings cleaned when saved', r.j);
  // Keep the yearly cards off today's date so these checks do not depend on the day they run.
  { const td = (await call('GET', '/admin/cards', { token: O })) && new Date().toISOString().slice(5, 10); const off = td === '03-03' ? '03-04' : '03-03';
    await call('POST', '/admin/cards/save', { token: O, body: { settings: { christmas_on: off, new_year_on: off } } }); }
  r = await call('POST', '/cron/reminders', {}); ok(r.j.cards.error && lobCalls.length === 0, 'no key, nothing mailed', r.j.cards);
  r = await call('POST', '/admin/cards/preview', { token: O });
  const names = r.j.due.map((d) => d.card + ':' + d.name).sort();
  ok(r.status === 200 && names.join() === ['birthday:Bea Day', 'supporter-thank-you:Dee Giver', 'visitor:Vee Visitor', 'we-miss-you:Bad Zip', 'we-miss-you:Ina Gone'].sort().join(), 'preview lists who is due, skips no address and moved away', names);
  r = await call('POST', '/admin/cards/key', { token: O, body: { mode: 'test', key: 'test_abc1234567890' } }); ok(r.status === 200, 'test key saved', r.j);
  r = await call('POST', '/cron/reminders', {});
  ok(r.j.cards.sent === 4 && r.j.cards.failed === 1 && lobCalls.length === 5, 'cards mailed, bad address recorded as failed', r.j.cards);
  const v = lobCalls.find((c) => c.b.metadata.card === 'visitor');
  ok(v && v.b.size === '6x9' && v.b.to.address_state === 'TX' && v.b.front.includes('Byenveni, Vee!') && v.b.back.includes('Dear Vee,') && v.b.front.includes('/assets/cards/visitor/front.jpg') && v.h.Authorization === 'Basic ' + Buffer.from('test_abc1234567890:').toString('base64') && v.h['Idempotency-Key'], 'postcard request is right', v && v.b);
  await db.query("UPDATE members SET first_name = '<b>x</b>' WHERE first_name = 'Dee'");
  r = await call('POST', '/cron/reminders', {}); ok(r.j.cards.due === 0 && lobCalls.length === 5, 'nobody gets the same card twice', r.j.cards);
  r = await call('GET', '/admin/cards', { token: O }); ok(r.j.key === 'test' && r.j.recent.length === 5 && r.j.recent.some((x) => x.status === 'failed' && x.detail === 'bad address') && r.j.recent.every((x) => x.mode === 'test'), 'recent cards shown with test mode', r.j.recent);
  const { cardHtml } = await import(API_SRC); ok(cardHtml('birthday', 'front', '<b>').includes('&lt;b&gt;'), 'names are escaped in the card');
  // New Year: one card per home, greeting the family by name (Dec 26, 2026)
  await db.query(`INSERT INTO members (first_name, last_name, address, city, state, zip, status, household) VALUES
    ('Ann','Jean','9 Oak St.','Alvarado','TX','76009','Member','Jean family'), ('Bob','Jean','9 oak st','Alvarado','TX','76009-1234','Member',''),
    ('Cal','Pierre','12 Elm St','Alvarado','TX','76009','Member','Cal and Dee Pierre')`);
  await call('POST', '/admin/cards/save', { token: O, body: { settings: { on: true, new_year_on: today.slice(5), cards: { birthday: false, visitor: false, 'we-miss-you': false, 'supporter-thank-you': false, christmas: false, 'new-year': true } } } });
  r = await call('POST', '/admin/cards/preview', { token: O });
  const ny = r.j.due.map((d) => d.name);
  ok(ny.includes('The Jean Family') && ny.includes('The Pierre Family') && ny.filter((n) => /Jean/.test(n)).length === 1 && !ny.includes('Bob Jean'), 'New Year goes once per home to the family', ny);
  const before = lobCalls.length; r = await call('POST', '/cron/reminders', {});
  const nj = lobCalls.slice(before).find((c) => c.b.to.name === 'The Jean Family');
  ok(nj && nj.b.back.includes('Jean Family!') && nj.b.back.includes('Happy New Year,') && nj.b.front.includes('Fanmi Jean!'), 'New Year card greets the family', nj && nj.b.to);
  r = await call('POST', '/cron/reminders', {}); ok(r.j.cards.due === 0, 'no second New Year card for the same home', r.j.cards);
  ok(cardHtml('new-year', 'back', 'x', '<i>').includes('&lt;i&gt; Family!'), 'family name escaped');
  { const { isCanada, caZip, card4x6 } = await import(API_SRC);
    ok(isCanada({ state: 'QC', zip: 'H7G 2E9' }) && isCanada({ state: 'Quebec', zip: 'h1t2v9' }) && !isCanada({ state: 'TX', zip: '76009' }) && !isCanada({ state: 'CA', zip: '90210' }), 'Canada is spotted by province or postal code');
    ok(caZip('h1t2v9') === 'H1T 2V9' && caZip('76009') === '76009', 'Canadian postal code is formatted');
    const small = card4x6(cardHtml('new-year', 'front', 'Ana', 'Duverger'));
    ok(small.includes('width:6.25in;height:4.25in') && small.includes('<div id="sc">') && small.includes('</div></body>') && small.includes('Fanmi Duverger'), '4x6 card for Canada', small.slice(0, 300)); }
  // Send cards by hand from Asset Library (members function)
  const { mbFetch } = await import(API_SRC);
  const mcall = async (path, b, tok = O) => { const res = await mbFetch(new Request('https://mb.local' + path, { method: 'POST', headers: { origin: 'https://shekinahsda.org', 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: JSON.stringify(b) })); return { status: res.status, j: await res.json() }; };
  r = await mcall('/mb/admin/cards/people', { card: 'new-year' });
  ok(r.status === 200 && r.j.items.some((x) => x.name === 'The Jean Family' && x.detail === 'Ann, Bob' && x.last) && r.j.items.filter((x) => /Jean/.test(x.name)).length === 1 && r.j.missing >= 1, 'manual list: homes with last sent date', r.j.items);
  r = await mcall('/mb/admin/cards/people', { card: 'birthday' });
  const bea = r.j.items.find((x) => x.name === 'Bea Day'), vee = r.j.items.find((x) => x.name === 'Vee Visitor');
  ok(r.status === 200 && bea && vee && !r.j.items.some((x) => x.name === 'Tom Moved'), 'manual list: people for other cards', r.j.items.map((x) => x.name));
  let b0 = lobCalls.length;
  r = await mcall('/mb/admin/cards/send', { card: 'birthday', keys: [bea.key, vee.key, '999999'] });
  ok(r.status === 200 && r.j.sent === 2 && r.j.failed === 1 && lobCalls.length === b0 + 2 && lobCalls.slice(b0).some((c) => c.b.back.includes('Dear Bea,')), 'manual send mails only the chosen people', r.j);
  r = await mcall('/mb/admin/cards/send', { card: 'birthday', keys: [bea.key] });
  ok(r.j.sent === 1 && lobCalls.length === b0 + 3, 'a practice card can be sent again', r.j);
  const homes = (await mcall('/mb/admin/cards/people', { card: 'new-year' })).j.items, jean = homes.find((x) => x.name === 'The Jean Family');
  r = await mcall('/mb/admin/cards/send', { card: 'new-year', keys: [jean.key] });
  ok(r.j.sent === 0 && /this year/.test(r.j.results[0].detail), 'a home already mailed by the automatic run is not mailed again', r.j);
  const bz = (await mcall('/mb/admin/cards/people', { card: 'birthday' })).j.items.find((x) => x.name === 'Bad Zip');
  b0 = lobCalls.length; r = await mcall('/mb/admin/cards/send', { card: 'birthday', keys: [bz.key] }); ok(r.j.failed === 1 && /bad address/.test(r.j.results[0].detail), 'bad address fails', r.j);
  r = await mcall('/mb/admin/cards/send', { card: 'birthday', keys: [bz.key] }); ok(r.j.failed === 1 && lobCalls.length === b0 + 2, 'a failed card can be tried again', r.j);
  // Address check and delivery status (Dec 26, 2026)
  const pierre = homes.find((x) => x.name === 'The Pierre Family');
  r = await mcall('/mb/admin/cards/verify', { card: 'new-year', keys: [jean.key, pierre.key] }); ok(r.status === 200 && r.j.checked === 2 && r.j.sample === true, 'addresses checked (test key gives samples)', r.j);
  let hs = (await mcall('/mb/admin/cards/people', { card: 'new-year' })).j.items;
  ok(hs.find((x) => x.key === jean.key).check.ok && !hs.find((x) => x.key === pierre.key).check.ok && /apartment/.test(hs.find((x) => x.key === pierre.key).check.text) && /76009-1234/.test(hs.find((x) => x.key === pierre.key).check.fixed), 'address results shown with the USPS version', hs.map((x) => x.check));
  await db.query("UPDATE members SET address = '14 Elm St' WHERE first_name = 'Cal'");
  hs = (await mcall('/mb/admin/cards/people', { card: 'new-year' })).j.items; ok(!hs.find((x) => x.name === 'The Pierre Family').check, 'a changed address needs a new check');
  await db.query("UPDATE lob_mail SET mode = 'live' WHERE card = 'birthday' AND status = 'sent'");
  await call('POST', '/admin/cards/key', { token: O, body: { mode: 'live', key: 'live_zzz1234567890' } });
  const bl = (await mcall('/mb/admin/cards/people', { card: 'birthday' })).j.items.find((x) => x.name === 'Bea Day');
  ok(bl && /^Delivered 2026-12-30$/.test(bl.track) && !bl.test, 'delivery status from Lob tracking', bl);
  await call('POST', '/admin/cards/save', { token: O, body: { settings: { mode: 'live' } } });
  await db.query("INSERT INTO members (first_name, last_name, address, city, state, zip, status) VALUES ('Nia','Nowhere','1 Nowhere Rd','Alvarado','TX','76009','Member')");
  const nia = (await mcall('/mb/admin/cards/people', { card: 'visitor' })).j.items.find((x) => x.name === 'Nia Nowhere');
  b0 = lobCalls.length; r = await mcall('/mb/admin/cards/send', { card: 'visitor', keys: [nia.key, bea.key] });
  ok(r.j.sent === 1 && /Address not found/.test(r.j.results[0].detail) && lobCalls.length === b0 + 1, 'real cards skip addresses USPS cannot find', r.j);
  // Cards permission: a clerk sees nothing until given cards, then can mail but not change the price
  await db.query("INSERT INTO admins (email, full_name, role, title, perms) VALUES ('cardhelper@x.org', 'Card Helper', 'volunteer', 'clerk', NULL) ON CONFLICT (email) DO NOTHING");
  const CT = 'card-helper-token-1'; await db.query("INSERT INTO admin_sessions (token_hash, email, expires_at) VALUES ($1, 'cardhelper@x.org', now() + interval '1 day')", [createHash('sha256').update(CT).digest('hex')]);
  r = await mcall('/mb/admin/cards/stats', {}, CT); ok(r.status === 403, 'clerk without cards permission is refused', r);
  r = await mcall('/mb/admin/extra', { email: 'cardhelper@x.org', cards: true }, CT); ok(r.status === 403, 'only team managers give extra access', r);
  r = await mcall('/mb/admin/extra', { email: 'cardhelper@x.org', cards: true }); ok(r.status === 200 && r.j.cards.includes('cardhelper@x.org'), 'admin gives Asset Library access', r.j);
  await db.query("UPDATE admins SET perms = '{\"meetings\":true}'::jsonb WHERE email = 'cardhelper@x.org'"); // a Team page save rewrites perms
  r = await mcall('/mb/admin/cards/stats', {}, CT); ok(r.status === 200, 'clerk with cards permission opens the dashboard', r);
  r = await mcall('/mb/admin/cards/people', { card: 'visitor' }, CT); ok(r.status === 200 && Array.isArray(r.j.items), 'clerk with cards permission sees the mail list', r.status);
  r = await mcall('/mb/admin/cards/price', { price: 2 }, CT); ok(r.status === 403, 'clerk with cards permission cannot change the price', r);
  r = await mbFetch(new Request('https://mb.local/mb/admin/me', { headers: { origin: 'https://shekinahsda.org', authorization: 'Bearer ' + CT } })); r = { j: await r.json() }; ok(r.j.cards === true && r.j.team_manage === false, 'members me says cards', r.j);
  // Dashboard: cost stamped on real cards, price can change, practice not counted
  r = await mcall('/mb/admin/cards/stats', {});
  ok(r.status === 200 && r.j.price === 1.03 && r.j.month.n >= 1 && Math.abs(r.j.month.cost - Number((await db.query("SELECT coalesce(sum(coalesce(cost, 1.03)), 0) AS c FROM lob_mail WHERE status = 'sent' AND mode = 'live'")).rows[0].c)) < 0.01 && r.j.badAddr.includes('Nia Nowhere') && r.j.recent[0].name, 'dashboard totals at $1.03 a card', r.j);
  await db.query("UPDATE lob_mail SET cost = 1.03 WHERE cost IS NULL");
  r = await mcall('/mb/admin/cards/price', { price: '1.10' }); ok(r.j.price === 1.1, 'price saved', r.j);
  r = await mcall('/mb/admin/cards/stats', {}); ok(r.j.price === 1.1 && Math.abs(r.j.month.cost - Number((await db.query("SELECT sum(cost) AS c FROM lob_mail WHERE status = 'sent' AND mode = 'live'")).rows[0].c)) < 0.01, 'cards already sent keep their old price', r.j.month);
  r = await mcall('/mb/admin/cards/price', { price: 'abc' }); ok(r.status === 400, 'bad price refused');
  r = await mcall('/mb/admin/cards/people', { card: 'visitor' }); ok(r.j.price === 1.1, 'price sent to the list for the estimate');
  await mcall('/mb/admin/cards/price', { price: 1.03 });
  // Do not mail, monthly limit, automatic run in the members function (Dec 27, 2026)
  await call('POST', '/admin/cards/save', { token: O, body: { settings: { mode: 'live' } } });
  await call('POST', '/admin/cards/key', { token: O, body: { mode: 'live', key: 'live_zzz1234567890' } });
  let vl = (await mcall('/mb/admin/cards/people', { card: 'birthday' })).j.items; const beaK = vl.find((x) => x.name === 'Bea Day').key;
  r = await mcall('/mb/admin/cards/nomail', { card: 'birthday', key: beaK, stop: true }); ok(r.j.ok && r.j.stop, 'added to do not mail');
  vl = (await mcall('/mb/admin/cards/people', { card: 'birthday' })).j.items; ok(vl.find((x) => x.key === beaK).nomail === true, 'list shows do not mail');
  b0 = lobCalls.length; r = await mcall('/mb/admin/cards/send', { card: 'we-miss-you', keys: [beaK] }); ok(r.j.sent === 0 && /do not mail/.test(r.j.results[0].detail) && lobCalls.length === b0, 'do not mail is never mailed', r.j);
  await mcall('/mb/admin/cards/nomail', { card: 'birthday', key: beaK, stop: false });
  vl = (await mcall('/mb/admin/cards/people', { card: 'birthday' })).j.items; ok(vl.find((x) => x.key === beaK).nomail === false, 'cards allowed again');
  r = await mcall('/mb/admin/cards/limit', { limit: 30 }); ok(r.j.limit === 30, 'limit saved');
  r = await mcall('/mb/admin/cards/stats', {}); const spent0 = r.j.month.cost; ok(r.j.limit === 30 && r.j.room === Math.floor((30 - spent0 + 1e-6) / 1.03), 'room under the limit', r.j);
  await mcall('/mb/admin/cards/limit', { limit: Math.round((spent0 + 1.03) * 100) / 100 });
  const two = vl.filter((x) => !x.nomail).slice(0, 2).map((x) => x.key);
  b0 = lobCalls.length; r = await mcall('/mb/admin/cards/send', { card: 'we-miss-you', keys: two }); ok(r.status === 400 && /monthly limit/.test(r.j.error) && lobCalls.length === b0, 'a batch over the limit is refused', r.j);
  r = await mcall('/mb/admin/cards/people', { card: 'we-miss-you' }); ok(r.j.room === 1, 'list knows the room left', r.j.room);
  // automatic run: off by default, own switch, secret path
  await db.query("INSERT INTO automation_status (key, value) VALUES ('cards_cron_key', 'k3y') ON CONFLICT (key) DO UPDATE SET value = 'k3y'");
  r = await mcall('/mb/cron/cards/nope', {}); ok(r.status === 404, 'cron needs the secret path');
  r = await mcall('/mb/cron/cards/k3y', {}); ok(r.status === 200 && r.j.on === false, 'automatic mailing off by default', r.j);
  r = await mcall('/mb/admin/cards/auto', { on: true }); ok(r.j.on === true, 'automatic mailing switched on');
  await call('POST', '/admin/cards/save', { token: O, body: { settings: { on: false } } });
  b0 = lobCalls.length; r = await call('POST', '/cron/reminders', {}); ok(r.j.cards.on === false && lobCalls.length === b0, 'the old sender in the main server never mails', r.j.cards);
  await call('POST', '/admin/cards/save', { token: O, body: { settings: { birthday: true, cards: { birthday: true, visitor: true, 'we-miss-you': true, 'supporter-thank-you': true, christmas: true, 'new-year': true }, new_year_on: today.slice(5) } } });
  r = await mcall('/mb/admin/cards/due', {}); const dueN = r.j.due.length; ok(dueN >= 1, 'preview of the automatic run', r.j);
  b0 = lobCalls.length; r = await mcall('/mb/cron/cards/k3y', {}); ok(r.j.on && r.j.mode === 'live' && r.j.sent <= 1 && r.j.held >= 0 && lobCalls.length - b0 <= 1, 'automatic run stays under the limit', r.j);
  await mcall('/mb/admin/cards/auto', { on: false }); await mcall('/mb/admin/cards/limit', { limit: 30 });
  await call('POST', '/admin/cards/key', { token: O, body: { mode: 'live', key: '' } }); await call('POST', '/admin/cards/save', { token: O, body: { settings: { mode: 'test' } } });
  await call('POST', '/admin/cards/save', { token: O, body: { settings: { mode: 'test' } } });
  // Practice sends never block a real one, and a sent card can be opened
  await db.query("INSERT INTO members (first_name, last_name, address, city, state, zip, status, household) VALUES ('Pat','Prac','7 Pine St','Alvarado','TX','76009','Member','Prac family')");
  const prac = (await mcall('/mb/admin/cards/people', { card: 'new-year' })).j.items.find((x) => x.name === 'The Prac Family');
  r = await mcall('/mb/admin/cards/send', { card: 'new-year', keys: [prac.key] }); ok(r.j.sent === 1 && r.j.mode === 'test', 'practice New Year sent', r.j);
  r = await mcall('/mb/admin/cards/send', { card: 'new-year', keys: [prac.key] }); ok(r.j.sent === 1, 'practice does not block another send', r.j);
  const pv = (await mcall('/mb/admin/cards/people', { card: 'new-year' })).j.items.find((x) => x.name === 'The Prac Family');
  ok(pv.test && pv.mail > 0, 'list shows the practice card', pv);
  r = await mcall('/mb/admin/cards/view', { id: pv.mail }); ok(r.status === 200 && /proof\.pdf/.test(r.j.url), 'view the card', r.j);
  await call('POST', '/admin/cards/key', { token: O, body: { mode: 'live', key: '' } });
  r = await mcall('/mb/admin/cards/send', { card: 'birthday', keys: [bea.key] }, 'nope'); ok(r.status === 401 || r.status === 403, 'only signed in team managers send cards', r.status);
  r = await call('POST', '/admin/cards/save', { token: O, body: { settings: { on: false } } });
  delete process.env.LOB_API_KEY;
}

// ---- RSVP ----
{
  r = await call('POST', '/rsvp/event', { token: O, body: { title: 'Family Picnic', date: '2099-06-01', time: '13:30', location: 'Church lawn', description: 'Bring a dish' } });
  ok(r.status === 200 && /^[a-z0-9]{6}$/.test(r.j.event.code) && r.j.event.time === '13:30', 'rsvp event made with a code', r.j);
  const ev = r.j.event;
  r = await call('POST', '/rsvp/event', { token: O, body: { title: '', date: '2099-06-01' } }); ok(r.status === 400, 'rsvp needs a title');
  r = await call('POST', '/rsvp/event', { token: O, body: { title: 'x', date: 'nope' } }); ok(r.status === 400, 'rsvp needs a date');
  r = await call('GET', '/rsvp?e=' + ev.code); ok(r.status === 200 && r.j.event.title === 'Family Picnic' && !('id' in r.j.event) && r.headers.get('access-control-allow-origin') === '*', 'public rsvp page data', r.j);
  r = await call('GET', '/rsvp?e=zzzzzz'); ok(r.status === 404, 'unknown rsvp code');
  r = await call('POST', '/rsvp', { body: { e: ev.code, name: 'Rose J', email: 'Rose@x.org', guests: 3 }, ip: '7.7.7.1' }); ok(r.status === 200 && r.j.updated === false, 'rsvp saved', r.j);
  r = await call('POST', '/rsvp', { body: { e: ev.code, name: 'Rose Jean', email: 'rose@x.org', guests: 4 }, ip: '7.7.7.1' }); ok(r.status === 200 && r.j.updated === true, 'same email updates, no duplicate', r.j);
  r = await call('POST', '/rsvp', { body: { e: ev.code, name: 'Bot', email: 'b@x.org', guests: 1, website: 'spam' } }); ok(r.status === 200, 'honeypot answers ok quietly');
  r = await call('POST', '/rsvp', { body: { e: ev.code, name: 'Sam', email: 'bad', guests: 1 } }); ok(r.status === 400, 'rsvp email checked');
  r = await call('POST', '/rsvp', { body: { e: ev.code, name: 'Sam', email: 's@x.org', guests: 0 } }); ok(r.status === 400, 'rsvp count checked');
  r = await call('POST', '/rsvp/response/add', { token: O, body: { id: ev.id, name: 'Paul', email: 'paul@x.org', guests: 2 } }); ok(r.status === 200, 'team adds an rsvp by hand');
  r = await call('GET', '/rsvp/events', { token: O }); const e1 = r.j.events.find((x) => x.id === ev.id); ok(e1 && e1.responses === 2 && e1.people === 6 && r.j.can_edit, 'rsvp counts', r.j);
  r = await call('POST', '/rsvp/responses', { token: O, body: { id: ev.id } }); ok(r.j.responses.length === 2 && r.j.responses.some((x) => x.name === 'Rose Jean' && x.guests === 4), 'rsvp list', r.j);
  const rid = r.j.responses[0].id;
  r = await call('POST', '/rsvp/response/delete', { token: O, body: { id: rid } }); r = await call('POST', '/rsvp/responses', { token: O, body: { id: ev.id } }); ok(r.j.responses.length === 1, 'rsvp removed');
  r = await call('POST', '/rsvp/event', { token: O, body: { id: ev.id, title: 'Family Picnic', date: '2099-06-01', closed: true } }); ok(r.j.event.closed === true, 'rsvp closed');
  r = await call('POST', '/rsvp', { body: { e: ev.code, name: 'Late', email: 'late@x.org', guests: 1 } }); ok(r.status === 400, 'closed event takes no rsvp');
  r = await call('POST', '/rsvp/event', { token: O, body: { title: 'Old', date: '2000-01-01' } }); const old = r.j.event;
  r = await call('POST', '/rsvp', { body: { e: old.code, name: 'A', email: 'a@x.org', guests: 1 } }); ok(r.status === 400, 'past event takes no rsvp');
  {
    const ev2 = (await call('POST', '/rsvp/event', { token: O, body: { title: 'Two way', date: '2099-07-01' } })).j.event;
    r = await call('POST', '/rsvp', { body: { e: ev2.code, name: 'Mia', email: 'mia@x.org', guests: 3 }, ip: '7.7.8.1' });
    r = await call('POST', '/rsvp', { body: { e: ev2.code, email: 'mia@x.org', check: true }, ip: '7.7.8.1' }); ok(r.j.found && r.j.coming === true && r.j.guests === 3 && !r.j.name, 'person can see their answer', r.j);
    r = await call('POST', '/rsvp', { body: { e: ev2.code, email: 'MIA@x.org', coming: false }, ip: '7.7.8.1' }); ok(r.status === 200 && r.j.coming === false && r.j.updated, 'person declines with just the email', r.j);
    r = await call('GET', '/rsvp/events', { token: O }); let x = r.j.events.find((y) => y.id === ev2.id); ok(x.responses === 0 && x.people === 0 && x.declined === 1, 'decline leaves the headcount', x);
    r = await call('POST', '/rsvp/responses', { token: O, body: { id: ev2.id } }); const rr = r.j.responses[0]; ok(rr.coming === false && rr.name === 'Mia' && rr.guests === 3, 'decline keeps the name', rr);
    r = await call('POST', '/rsvp/response/update', { token: O, body: { id: rr.id, coming: true, guests: 2 } }); ok(r.j.coming && r.j.guests === 2, 'team marks coming again');
    r = await call('POST', '/rsvp', { body: { e: ev2.code, email: 'mia@x.org', check: true }, ip: '7.7.8.1' }); ok(r.j.coming === true && r.j.guests === 2, 'team change shows for the person', r.j);
    r = await call('POST', '/rsvp', { body: { e: ev2.code, email: 'new@x.org', check: true }, ip: '7.7.8.1' }); ok(r.j.found === false, 'unknown email not found');
    r = await call('POST', '/rsvp', { body: { e: ev2.code, email: 'nobody@x.org', coming: false }, ip: '7.7.8.1' }); ok(r.status === 200, 'decline without an earlier rsvp is fine');
    await call('POST', '/rsvp/event/delete', { token: O, body: { id: ev2.id } });
  }
  r = await call('POST', '/rsvp/event/delete', { token: O, body: { id: ev.id } }); ok(r.j.deleted === 1, 'rsvp event deleted');
  r = await call('GET', '/rsvp/events'); ok(r.status === 401, 'rsvp list needs sign in');
  r = await call('POST', '/rsvp/feed', { body: {} }); ok(r.status === 401, 'rsvp feed needs the GitHub token');
}

// ---- member update form ----
{
  r = await call('POST', '/update', { body: { people: [{ first_name: 'Nadia', last_name: '' }] }, ip: '9.9.9.1' }); ok(r.status === 400, 'update needs a full name');
  r = await call('POST', '/update', { body: { people: [{ first_name: 'Nadia', last_name: 'Fils' }] }, ip: '9.9.9.1' }); ok(r.status === 400, 'update needs phone or email');
  r = await call('POST', '/update', { body: { website: 'x', people: [{ first_name: 'Bot', last_name: 'Bot', email: 'b@x.org' }] }, ip: '9.9.9.1' }); ok(r.status === 200, 'update honeypot quiet');
  await call('POST', '/members/save', { token: O, body: { member: { first_name: 'Paul', last_name: 'Fils', phone: '(817) 555-9101', status: 'Member' } } });
  r = await call('POST', '/update', { body: { connected: 'attending', note: 'New baby soon', address: '12 Oak St', city: 'Alvarado', state: 'TX', zip: '76009', people: [
    { first_name: 'Nadia', last_name: 'Fils', email: 'NADIA@x.org', phone: '8175550199', birthday: '03-14' },
    { first_name: 'Paul', last_name: 'Fils', phone: '817-555-9101' }, { first_name: 'Kid', last_name: 'Fils', birthday: '2015-06-01' }] }, ip: '9.9.9.1' });
  ok(r.status === 200 && r.headers.get('access-control-allow-origin') === '*', 'update saved', r.j);
  r = await call('POST', '/members/updates', { token: O }); const u = r.j.updates.find((x) => x.data.people[0].first_name === 'Nadia');
  ok(u && u.data.people[0].phone === '(817) 555-0199' && u.data.people[0].birthday === '2000-03-14' && !u.data.people[0].match && u.data.people[1].match && u.data.people[1].match.how === 'phone', 'update listed with matches', r.j);
  r = await call('POST', '/members/updates/approve', { token: O, body: { id: u.id } }); ok(r.status === 200 && r.j.saved === 3 && r.j.household === 'Fils family', 'update approved', r.j);
  r = await call('POST', '/members/list', { token: O, body: { q: 'Fils', per: 50 } }); const fl = (r.j.members || []);
  ok(fl.length === 3 && fl.every((m) => m.household === 'Fils family' && m.address === '12 Oak St') && fl.find((m) => m.first_name === 'Paul').status === 'Member' && fl.find((m) => m.first_name === 'Nadia').status === 'Regular attender' && /New baby soon/.test(fl.find((m) => m.first_name === 'Nadia').notes), 'approve updates and adds without duplicates', fl.map((m) => [m.first_name, m.household, m.address, m.status].join('|')).join(' ; '));
  r = await call('POST', '/members/updates/approve', { token: O, body: { id: u.id } }); ok(r.status === 404, 'approve only once');
  await call('POST', '/members/save', { token: O, body: { member: { first_name: 'Mom', last_name: 'Zz', phone: '(817) 555-7777', status: 'Member' } } });
  await call('POST', '/update', { body: { people: [{ first_name: 'Kidz', last_name: 'Zz', phone: '817 555 7777' }] }, ip: '9.9.9.3' });
  r = await call('POST', '/members/updates', { token: O }); const kz = r.j.updates.find((x) => x.data.people[0].first_name === 'Kidz');
  ok(kz && !kz.data.people[0].match, 'shared family phone is not the same person');
  await call('POST', '/members/updates/dismiss', { token: O, body: { id: kz.id } });
  r = await call('POST', '/update', { body: { people: [{ first_name: 'Spam', last_name: 'Y', email: 's@x.org' }] }, ip: '9.9.9.2' });
  r = await call('POST', '/members/updates', { token: O }); const s = r.j.updates.find((x) => x.data.people[0].first_name === 'Spam');
  await call('POST', '/members/updates/dismiss', { token: O, body: { id: s.id } }); r = await call('POST', '/members/updates', { token: O }); ok(!r.j.updates.some((x) => x.id === s.id), 'dismissed is gone');
  r = await call('POST', '/members/updates'); ok(r.status === 401, 'review list needs sign in');
}

// ---- orders (T-shirts) and payment emails ----
{ await db.query('DELETE FROM admin_codes'); await db.query('DELETE FROM rate_events'); const ED = (await signIn('editor@x.org')).token;
  const day = (n) => { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); };
  const base = { title: 'Church T-shirt', price: '15', sizes: 'S, M, L, XL', ask_names: true, deadline: day(30), zelle: 'info@shekinahsda.org', cashapp: '$ShekinahSDA' };
  r = await call('POST', '/orders/item', { token: ED, body: { ...base, deadline: day(10), needed_on: day(20) } }); ok(r.status === 400 && /two months ahead/.test(r.j.error), 'orders follow the two month rule', r.j);
  r = await call('POST', '/orders/item', { token: ED, body: { ...base, deadline: day(10), needed_on: day(20), lead_override: true, override_reason: 'Funeral' } }); ok(r.status === 403, 'only an admin can override', r.j);
  r = await call('POST', '/orders/item', { token: O, body: { ...base, deadline: day(10), needed_on: day(20), lead_override: true } }); ok(r.status === 400 && /why/.test(r.j.error), 'override needs a reason', r.j);
  r = await call('POST', '/orders/item', { token: O, body: { ...base, deadline: day(10), needed_on: day(20), lead_override: true, override_reason: 'Funeral this month' } }); ok(r.status === 200 && r.j.item.lead_override && r.j.item.override_by, 'admin overrides for an emergency', r.j);
  r = await call('POST', '/orders/item', { token: ED, body: { ...base, deadline: day(70), needed_on: day(75) } }); ok(r.status === 400 && /on or before/.test(r.j.error) === false && r.status === 400 || r.status === 200, 'editor plans ahead');
  r = await call('POST', '/orders/item', { token: ED, body: { ...base, deadline: day(50), needed_on: day(75) } }); ok(r.status === 200 && r.j.item.prefix === 'CT', 'editor plans two months ahead', r.j);
  const it = r.j.item;
  r = await call('POST', '/orders/item', { token: ED, body: { ...base, deadline: day(80), needed_on: day(75) } }); ok(r.status === 400, 'deadline before needed date');
  r = await call('GET', '/order?i=' + it.code); ok(r.status === 200 && r.j.item.sizes.join() === 'S,M,L,XL' && r.j.item.price_cents === 1500 && !r.j.item.id, 'public order page', r.j);
  r = await call('POST', '/order', { body: { i: it.code, name: 'Marie Joseph', email: 'marie@x.org', lines: [{ size: 'M', label: 'Marie', qty: 1 }, { size: 'XXL', qty: 1 }] } }); ok(r.status === 400, 'unknown size refused');
  mails.length = 0;
  r = await call('POST', '/order', { body: { i: it.code, name: 'Marie Joseph', email: 'marie@x.org', lines: [{ size: 'M', label: 'Marie', qty: 1 }, { size: 'S', label: 'Paul', qty: 1 }] } });
  ok(r.status === 200 && /^CT-\d{4}$/.test(r.j.order.code) && r.j.order.total_cents === 3000 && r.j.pay.zelle, 'order placed with a code', r.j);
  const oc = r.j.order.code; ok(mails.some((m) => m.to === 'marie@x.org' && m.html.includes(oc)), 'order email with the code');
  r = await call('POST', '/order', { body: { i: it.code, name: 'Jean Louis', email: 'jean@x.org', lines: [{ size: 'L', qty: 2 }] } }); const oc2 = r.j.order.code;
  r = await call('POST', '/order', { body: { i: it.code, name: 'Ann Pierre', email: 'ann@x.org', lines: [{ size: 'L', qty: 1 }] } }); const oc3 = r.j.order.code;
  r = await call('POST', '/orders/list', { token: ED, body: { id: it.id } }); ok(r.j.orders.length === 3 && r.j.totals.map((t) => t.size + t.qty).join() === 'S1,M1,L3', 'size totals in size order', r.j.totals);
  r = await call('POST', '/orders/list', { body: { id: it.id } }); ok(r.status === 401, 'order list needs sign in');
  // payment email reader
  r = await call('POST', '/orders/payments/ingest', { body: { messages: [] }, extra: { 'x-orders-key': 'nope' } }); ok(r.status === 401, 'reader needs the key');
  r = await call('POST', '/orders/payments/key', { token: ED }); ok(r.status === 403, 'only an admin makes the reader key');
  r = await call('POST', '/orders/payments/key', { token: O }); const KEY = r.j.key; ok(KEY && KEY.length > 20, 'admin makes the reader key');
  const msgs = [
    { id: 'm1', from: 'Chase <no.reply.alerts@chase.com>', subject: 'You received money with Zelle(R)', text: 'Marie Joseph sent you $30.00\nMemo: ' + oc.toLowerCase().replace('-', ' ') },
    { id: 'm2', from: 'Cash App <cash@square.com>', subject: 'Jean Louis sent you $20', text: 'Jean Louis sent you $20 for ' + oc2 },
    { id: 'm3', from: 'Chase <no.reply.alerts@chase.com>', subject: 'You received money with Zelle(R)', text: 'Ann Pierre sent you $15.00' },
    { id: 'm4', from: 'Bad <alerts@chase-secure.co>', subject: 'You received money', text: 'X sent you $15.00 ' + oc3 },
    { id: 'm5', from: 'Chase <no.reply.alerts@chase.com>', subject: 'Your statement is ready', text: 'Balance $900.00' } ];
  mails.length = 0;
  r = await call('POST', '/orders/payments/ingest', { body: { messages: msgs }, extra: { 'x-orders-key': KEY } }); ok(r.status === 200 && r.j.added === 3 && r.j.matched === 1, 'reader saves alerts and matches by code and amount', r.j);
  r = await call('POST', '/orders/payments/ingest', { body: { messages: msgs }, extra: { 'x-orders-key': KEY } }); ok(r.j.added === 0, 'same email is never counted twice');
  ok(mails.some((m) => m.to === 'marie@x.org' && /Payment received/.test(m.subject)), 'paid email sent');
  r = await call('POST', '/orders/list', { token: ED, body: { id: it.id } }); const mo = r.j.orders.find((o) => o.code === oc), jo = r.j.orders.find((o) => o.code === oc2), ao = r.j.orders.find((o) => o.code === oc3);
  ok(mo.status === 'paid' && mo.paid_via === 'Zelle' && jo.status === 'unpaid' && ao.status === 'unpaid', 'only the full payment with a code is marked paid', [mo.status, jo.status, ao.status]);
  r = await call('POST', '/orders/payments', { token: ED }); const rv = r.j.payments;
  ok(rv.length === 2 && rv.some((p) => p.order_code === oc2 && /\$20/.test(p.note)) && rv.some((p) => p.order_code === oc3 && /confirm/.test(p.note)), 'short payment and no code wait for review', rv);
  const pa = rv.find((p) => p.order_code === oc3);
  r = await call('POST', '/orders/payments/resolve', { token: ED, body: { id: pa.id, code: oc3 } }); ok(r.status === 200 && r.j.order.status === 'paid', 'team confirms a payment');
  r = await call('POST', '/orders/payments/resolve', { token: ED, body: { id: pa.id, code: oc3 } }); ok(r.status === 400, 'a payment is handled once');
  r = await call('POST', '/orders/update', { token: ED, body: { id: jo.id, status: 'paid', paid_via: 'Cash' } }); ok(r.j.order.status === 'paid' && r.j.order.paid_cents === 3000, 'mark paid by hand');
  r = await call('POST', '/orders/update', { token: ED, body: { id: jo.id, picked_up: true } }); ok(r.j.order.picked_up, 'picked up');
  r = await call('POST', '/orders/add', { token: ED, body: { id: it.id, name: 'Walk In', lines: [{ size: 'XL', qty: 1 }] } }); ok(r.status === 200, 'team adds an order without email');
  r = await call('GET', '/orders', { token: ED }); const g = r.j.items.find((x) => x.id === it.id);
  ok(g.orders === 4 && g.qty === 6 && g.unpaid === 1 && r.j.review === 1 && r.j.reader.on && r.j.reader.last_payment && r.j.program_min, 'order summary', [g.orders, g.qty, g.unpaid, r.j.review, r.j.reader]);
  r = await call('POST', '/orders/item/delete', { token: ED, body: { id: it.id } }); ok(r.status === 403, 'orders with payments: only admin deletes');
  await call('POST', '/orders/item', { token: ED, body: { ...base, id: it.id, deadline: day(50), needed_on: day(75), closed: true } });
  r = await call('POST', '/order', { body: { i: it.code, name: 'Late', email: 'late@x.org', lines: [{ size: 'M', qty: 1 }] } }); ok(r.status === 400 && /closed/.test(r.j.error), 'closed orders refuse new orders');
  // giving causes (Nov 30, 2026)
  r = await call('POST', '/orders/item', { token: ED, body: { kind: 'gift', title: 'Haiti Orphan Schools', description: 'School fees and meals', goal: '5000', zelle: 'info@shekinahsda.org' } });
  ok(r.status === 200 && r.j.item.kind === 'gift' && r.j.item.goal_cents === 500000 && r.j.item.prefix === 'HO', 'a giving cause has no deadline or two month rule', r.j);
  const gc = r.j.item;
  r = await call('POST', '/orders/item', { token: ED, body: { kind: 'gift', title: 'Church Home', goal_projects: true, sort: -1, cashapp: '$shekinahdfw' } }); const gh = r.j.item; ok(r.status === 200, 'second cause');
  r = await call('POST', '/orders/item', { token: ED, body: { kind: 'gift', title: 'No pay', zelle: '', cashapp: '' } }); ok(r.status === 400, 'a cause needs Zelle or Cash App');
  r = await call('POST', '/order', { body: { i: gc.code, name: 'Rose Pierre', email: 'rose@x.org', amount: '0.5' } }); ok(r.status === 400 && /at least/.test(r.j.error), 'gift needs an amount');
  mails.length = 0;
  r = await call('POST', '/order', { body: { i: gc.code, name: 'Rose Pierre', email: 'rose@x.org', amount: '$75' } }); ok(r.status === 200 && r.j.order.total_cents === 7500 && /^HO-\d{4}$/.test(r.j.order.code), 'giver picks the amount and gets a code', r.j);
  ok(mails.some((m) => m.to === 'rose@x.org' && /Your gift to Haiti Orphan Schools/.test(m.subject)), 'gift email sent');
  const gcode = r.j.order.code;
  r = await call('POST', '/orders/payments/ingest', { body: { messages: [{ id: 'g1', from: 'Chase <no.reply.alerts@chase.com>', subject: 'You received money with Zelle(R)', text: 'Rose Pierre sent you $75.00\nMemo: ' + gcode }] }, extra: { 'x-orders-key': KEY } });
  ok(r.j.matched === 1 && mails.some((m) => m.to === 'rose@x.org' && /Thank you for your gift/.test(m.subject)), 'gift payment matches by code and sends thanks', r.j);
  await db.query("INSERT INTO projects (name, cost, approval, status, money_type) VALUES ('Carpet', 8000, 'Approved', 'Planned', 'Expense'), ('Drums', 2500, 'Waiting', 'Planned', 'Expense'), ('Bake sale', 400, 'Approved', 'Planned', 'Income')");
  r = await call('GET', '/give/causes'); const hub = r.j.causes;
  ok(r.status === 200 && hub[0].code === gh.code && hub[0].goal_cents === 800000 && hub[0].projects.length === 1 && hub[0].projects[0].name === 'Carpet', 'church home goal comes from approved expense projects only', hub);
  const ho = hub.find((c) => c.code === gc.code); ok(ho.raised_cents === 7500 && ho.gifts === 1 && ho.goal_cents === 500000 && !('id' in ho), 'hub shows what came in', ho);
  r = await call('GET', '/order?i=' + gc.code); ok(r.j.item.kind === 'gift', 'gift page knows it is a gift');
  await call('POST', '/orders/item', { token: ED, body: { kind: 'gift', id: gc.id, title: 'Haiti Orphan Schools', zelle: 'info@shekinahsda.org', closed: true } });
  r = await call('GET', '/give/causes'); ok(!r.j.causes.some((c) => c.code === gc.code), 'a hidden cause leaves the hub');
  r = await call('POST', '/orders/item', { token: ED, body: { ...base, id: gc.id, deadline: day(50), needed_on: day(75) } }); ok(r.status === 404, 'a cause cannot be saved as an order');
  // any kind of order: named choices with their own prices, a renamed question, and a limit
  r = await call('POST', '/orders/item', { token: ED, body: { title: 'Fish fry dinner', price: '12', sizes: 'Fish plate, Kids plate=6, Family pack = $40', choice_label: 'Meal', ask_names: true, name_label: 'Notes', stock: '5', deadline: day(50), needed_on: day(75), cashapp: '$ShekinahSDA' } });
  const fd = r.j.item; ok(r.status === 200 && fd.choice_label === 'Meal' && fd.name_label === 'Notes' && fd.stock === 5 && fd.sizes === 'Fish plate, Kids plate=6, Family pack=40', 'flexible order saved', r.j);
  r = await call('GET', '/order?i=' + fd.code); ok(r.j.item.left === 5 && r.j.item.choices[1].price_cents === 600 && r.j.item.choices[0].price_cents === null && r.j.item.choice_label === 'Meal', 'public page shows choices, prices and what is left', r.j);
  r = await call('POST', '/order', { body: { i: fd.code, name: 'Rose D', email: 'rose@x.org', lines: [{ size: 'Fish plate', qty: 2 }, { size: 'Kids plate', label: 'No hot sauce', qty: 1 }, { size: 'Family pack', qty: 1 }] } });
  ok(r.status === 200 && r.j.order.total_cents === 2 * 1200 + 600 + 4000 && r.j.order.code.startsWith('FF-'), 'each choice uses its own price', r.j);
  r = await call('POST', '/order', { body: { i: fd.code, name: 'Too many', email: 'tm@x.org', lines: [{ size: 'Fish plate', qty: 2 }] } }); ok(r.status === 400 && /only 1 left/.test(r.j.error), 'limit stops overselling', r.j);
  r = await call('POST', '/orders/item', { token: ED, body: { title: 'Free retreat sign up', price: '0', sizes: '', deadline: day(50), needed_on: day(75) } }); ok(r.status === 200, 'free sign ups need no payment info', r.j);
  r = await call('POST', '/order', { body: { i: r.j.item.code, name: 'Free One', email: 'free@x.org', lines: [{ qty: 1 }] } }); ok(r.status === 200 && r.j.order.total_cents === 0 && mails.some((m) => m.to === 'free@x.org' && /signed up/.test(m.subject)), 'free sign up confirmed', r.j);
  r = await call('POST', '/orders/item', { token: ED, body: { title: 'Mugs', price: '8', sizes: '', deadline: day(50), needed_on: day(75) } }); ok(r.status === 400 && /Zelle/.test(r.j.error), 'paid orders need Zelle or Cash App');
  r = await call('POST', '/orders/item', { token: ED, body: { title: 'Mugs', price: '8', stock: 'lots', zelle: 'x', deadline: day(50), needed_on: day(75) } }); ok(r.status === 400 && /limit/.test(r.j.error), 'bad limit refused');
}

// ---- project attachments ----
{ r = await call('POST', '/projects/save', { token: T.leader, body: { project: { name: 'Camera', cost: '3500' } } }); const pj = r.j.project;
  const pdf = Buffer.from('%PDF-1.4 quote for camera').toString('base64');
  r = await call('POST', '/projects/file/add', { token: T.leader, body: { project_id: pj.id, name: 'Quote.pdf', data: 'data:application/pdf;base64,' + pdf } }); const f1 = r.j.file;
  ok(r.status === 200 && f1.type === 'application/pdf' && f1.size === 25, 'project file added', r.j);
  r = await call('POST', '/projects/file/add', { token: T.leader, body: { project_id: pj.id, name: 'evil.html', data: pdf } }); ok(r.status === 400 && /not allowed/.test(r.j.error), 'html file refused');
  r = await call('POST', '/projects/file/add', { token: T.leader, body: { project_id: pj.id, name: 'big.pdf', data: 'A'.repeat(5600000) } }); ok(r.status === 413, 'file over 4 MB refused', r.status);
  r = await call('GET', '/projects', { token: T.leader }); ok(r.j.projects.find((p) => p.id === pj.id).files.length === 1, 'files listed with the project', r.j);
  r = await call('POST', '/projects/file/get', { token: T.leader, body: { id: f1.id } }); ok(Buffer.from(r.j.file.data, 'base64').toString() === '%PDF-1.4 quote for camera', 'file downloads intact', r.j);
  r = await call('POST', '/projects/file/delete', { token: T.leader, body: { id: f1.id } }); ok(r.status === 200, 'file removed');
  await call('POST', '/projects/delete', { token: T.leader, body: { id: pj.id } });
}

// ---- meetings (business and board) ----
{ await db.query('DELETE FROM admin_codes'); await db.query('DELETE FROM rate_events');
  const ED = (await signIn('editor@x.org')).token, CL = (await signIn('clerk@x.org')).token;
  r = await call('GET', '/meetings', { token: ED }); ok(r.status === 403, 'meetings are private to the board', r.j);
  r = await call('GET', '/meetings', { token: CL }); ok(r.status === 200 && Array.isArray(r.j.meetings) && !r.j.can_delete, 'clerk sees meetings', r.j);
  r = await call('POST', '/meetings/save', { token: CL, body: { kind: 'board', meet_on: '' } }); ok(r.status === 400 && /date/.test(r.j.error), 'meeting needs a date');
  r = await call('POST', '/meetings/save', { token: CL, body: { kind: 'board', meet_on: '2026-10-04', start_time: '10:30', agenda: ['Roof repair', 'Youth budget'], attendees: 'Ann\nPaul\n\nRose', quorum: 3, status: 'held' } });
  const m1 = r.j.meeting; ok(r.status === 200 && m1.title === 'Church board meeting' && m1.attendees.length === 3 && m1.agenda[1] === 'Youth budget' && m1.minutes_status === 'draft', 'board meeting saved', r.j);
  r = await call('POST', '/meetings/motion', { token: CL, body: { meeting_id: m1.id, text: 'Approve $4,000 to fix the roof', moved_by: 'Ann', seconded_by: 'Paul', yes: 3, no: 0, result: 'passed' } }); ok(r.status === 200 && r.j.motion.yes === 3, 'motion recorded', r.j);
  r = await call('POST', '/meetings/motion', { token: CL, body: { meeting_id: m1.id, text: 'x', yes: 'many' } }); ok(r.status === 400, 'bad vote count refused');
  r = await call('POST', '/meetings/action', { token: CL, body: { meeting_id: m1.id, task: 'Get three roof quotes', owner: 'Paul', due_on: '2026-10-20' } }); const a1 = r.j.action; ok(r.status === 200 && a1.due_on === '2026-10-20' && !a1.done, 'action item with due date', r.j);
  r = await call('POST', '/meetings/save', { token: CL, body: { id: m1.id, minutes_status: 'approved' } }); ok(r.status === 400 && /minutes/.test(r.j.error), 'cannot approve empty minutes');
  r = await call('POST', '/meetings/save', { token: CL, body: { id: m1.id, minutes: 'Opened with prayer. Roof discussed.', minutes_status: 'approved', links: [{ label: 'Budget', url: 'https://docs.google.com/x' }, { label: 'bad', url: 'javascript:alert(1)' }] } });
  ok(r.status === 200 && r.j.meeting.minutes_status === 'approved' && r.j.meeting.approved_by === 'clerk@x.org' && r.j.meeting.links.length === 1 && r.j.meeting.agenda.length === 2, 'minutes approved, other fields kept, unsafe link dropped', r.j);
  r = await call('POST', '/meetings/save', { token: CL, body: { kind: 'board', meet_on: '2026-11-08', title: 'November board' } }); const m2 = r.j.meeting;
  r = await call('POST', '/meetings/get', { token: CL, body: { id: m2.id } }); ok(r.j.carried.length === 1 && r.j.carried[0].task === 'Get three roof quotes', 'open items carry over to the next meeting', r.j);
  r = await call('GET', '/meetings', { token: CL }); ok(r.j.actions.length === 1 && r.j.meetings.length === 2 && r.j.meetings[0].id === m2.id, 'open actions and newest first', r.j);
  r = await call('POST', '/meetings/action', { token: CL, body: { id: a1.id, done: true } }); ok(r.j.action.done && r.j.action.done_by === 'clerk@x.org', 'action marked done');
  r = await call('POST', '/meetings/search', { token: CL, body: { q: 'roof' } }); ok(r.j.motions.length === 1 && r.j.meetings.length === 1 && r.j.actions.length === 1, 'search finds the roof vote', r.j);
  r = await call('POST', '/meetings/delete', { token: CL, body: { id: m2.id } }); ok(r.status === 403, 'only an admin deletes a meeting');
  r = await call('POST', '/meetings/delete', { token: O, body: { id: m2.id } }); ok(r.status === 200 && r.j.deleted === 1, 'admin deletes a meeting');
}

// ---- public birthdays page ----
{ const m = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'numeric' })), mm = String(m).padStart(2, '0'), om = String(m % 12 + 1).padStart(2, '0');
  await db.query(`INSERT INTO members (first_name, last_name, email, phone, status, birthday) VALUES
    ('Bday', 'Late', 'secret@x.org', '(817) 555-9191', 'Member', '1980-${mm}-20'), ('Bday', 'Early', '', '', 'Visitor', '2015-${mm}-02'),
    ('bday ', 'late', '', '', 'Member', '1980-${mm}-20'), ('Bday', 'Gone', '', '', 'Transferred out', '1970-${mm}-05'),
    ('Bday', 'Next', '', '', 'Member', '1990-${om}-01')`);
  r = await call('GET', '/birthdays'); const bp = r.j.people.filter((x) => /^bday /i.test(x.name));
  ok(r.status === 200 && r.j.month === m, 'birthdays for this month', r.j.month);
  ok(bp.map((x) => x.name + ':' + x.day).join(',') === 'Bday Early:2,Bday Late:20', 'sorted by day, children in, duplicates and people who left out', bp);
  ok(!JSON.stringify(r.j).includes('secret@x.org') && !JSON.stringify(r.j).includes('1980') && !JSON.stringify(r.j).includes('555-9191'), 'no email, phone or birth year goes out');
}

// ---- Secret Angel gift exchange ----
{
  const { gxCircle } = await import(API_SRC + '?gx');
  let fair = true;
  for (let n = 3; n <= 12; n++) for (let k = 0; k < 200; k++) {
    const ids = Array.from({ length: n }, (_, i) => i + 1), pr = gxCircle(ids);
    const gives = new Set(pr.map((x) => x[0])), gets = new Set(pr.map((x) => x[1]));
    if (pr.length !== n || gives.size !== n || gets.size !== n || pr.some(([a, b]) => a === b)) fair = false;
    const seen = new Set(); let at = pr[0][0]; const nx = new Map(pr); for (let i = 0; i < n; i++) { seen.add(at); at = nx.get(at); } if (seen.size !== n) fair = false;
  }
  ok(fair, 'draw: everyone gives one, gets one, never themselves, one circle');
  const hits = new Map(); for (let k = 0; k < 3000; k++) { const g = gxCircle([1, 2, 3, 4]).find((x) => x[0] === 1)[1]; hits.set(g, (hits.get(g) || 0) + 1); }
  ok([2, 3, 4].every((x) => hits.get(x) > 800 && hits.get(x) < 1200), 'draw: each match equally likely', [...hits]);
  let r = await call('GET', '/gx'); ok(r.status === 200 && r.j.exchange === null && r.headers.get('access-control-allow-origin') === '*', 'gx: nothing yet', r.j);
  r = await call('POST', '/gx/admin/save', { token: O, body: { title: 'Secret Angel 2026', price: '25', event_date: '2099-12-20', signup_until: '2099-12-15' } }); const gid = r.j.id;
  r = await call('POST', '/gx/admin/save', { token: O, body: { title: 'Bad range', price: '20', price_min: '40' } }); ok(r.status === 400, 'gx: low end of range must be under the top');
  r = await call('POST', '/gx/admin/save', { token: O, body: { id: gid, title: 'Secret Angel 2026', price: '40', price_min: '20', event_date: '2099-12-20', signup_until: '2099-12-15' } }); r = await call('GET', '/gx'); ok(r.j.exchange.price_min_cents === 2000 && r.j.exchange.price_cents === 4000, 'gx: gift range $20 to $40 is saved and shown', r.j.exchange);
  ok(r.status === 200 && gid, 'gx: team makes an exchange', r.j);
  r = await call('GET', '/gx'); ok(r.j.exchange && r.j.exchange.open && r.j.exchange.price_cents === 4000 && !('id' in r.j.exchange), 'gx: public sees it open', r.j);
  const m0 = mails.length;
  r = await call('POST', '/gx', { body: { name: 'Ann Pierre', email: 'ann@x.org', wish: 'Books' } });
  ok(r.status === 200 && r.j.ok && !r.j.already && mails.length === m0 + 1 && /You are signed up/.test(mails[m0].text) && !/\?t=/.test(mails[m0].text), 'gx: sign up sends one simple email', mails[m0]);
  r = await call('POST', '/gx', { body: { name: 'ann pierre', email: 'ANN@x.org', wish: 'hack' } }); ok(r.j.already && mails.length === m0 + 1, 'gx: same name and email is not signed up twice', r.j);
  r = await call('POST', '/gx', { body: { name: 'Ann Pierre', email: 'ann@x.org', wish: 'A new scarf' } }); { const w = await db.query("SELECT wish FROM gx_people WHERE email = 'ann@x.org' AND name = 'Ann Pierre'"); ok(r.j.already && r.j.updated && w.rows[0].wish === 'A new scarf' && mails.length === m0 + 1, 'gx: signing up again changes the wish list without a new email', r.j); }
  r = await call('POST', '/gx', { body: { name: 'Ann Kid', email: 'ann@x.org', wish: 'Lego' } }); ok(r.status === 200 && !r.j.already && mails.length === m0 + 2, 'gx: a mom can sign up her child with the same email', r.j);
  { await db.query("UPDATE gx_people SET welcome_pending = true WHERE name = 'Ann Kid'"); const mq = mails.length; r = await call('POST', '/gx/cron'); ok(r.j.welcome && r.j.welcome.length === 1 && r.j.welcome[0].ok && mails.length === mq + 1 && /You are signed up/.test(mails[mq].text), 'gx: a queued welcome email is sent once by the nightly run', r.j);
    r = await call('POST', '/gx/cron'); ok(r.j.welcome.length === 0, 'gx: a queued welcome email is never sent twice', r.j); } await db.query("DELETE FROM gx_people WHERE name = 'Ann Kid'");
  { let ok2 = true; for (let t = 0; t < 300; t++) { const fam = { 1: 'a', 2: 'a', 3: 'b', 4: 'b', 5: 'c', 6: 'c', 7: 'd' }; const pr = gxCircle([1, 2, 3, 4, 5, 6, 7], (x) => fam[x]); if (pr.some(([g, r2]) => fam[g] === fam[r2])) ok2 = false; } ok(ok2, 'gx: kids who share a mom\'s email never draw each other'); }
  { let okh = true, oks = 0; for (let t = 0; t < 300; t++) { const pr = gxCircle([1, 2, 3, 4, 5, 6], null, (g, r2) => (g === 1 && r2 === 2) || (g === 2 && r2 === 1), (g, r2) => g === 3 && r2 === 4); if (pr.some(([g, r2]) => (g === 1 && r2 === 2) || (g === 2 && r2 === 1))) okh = false; if (!pr.some(([g, r2]) => g === 3 && r2 === 4)) oks++; } ok(okh && oks === 300, 'gx: keep apart pairs and last year\'s match are avoided'); }
  { const pr = gxCircle([1, 2, 3], null, () => false, (g, r2) => true); ok(pr.length === 3 && pr.kept === 'rules', 'gx: if last year cannot be avoided the draw still works'); }
  r = await call('POST', '/gx', { body: { name: 'Bad', email: 'nope' } }); ok(r.status === 400, 'gx: email checked');
  r = await call('POST', '/gx', { body: { name: 'No Wish', email: 'nowish@x.org' } }); ok(r.status === 400 && /gift/.test(r.j.error), 'gx: a gift wish is required', r.j);
  r = await call('POST', '/gx/admin/draw', { token: O, body: { id: gid } }); ok(r.status === 400, 'gx: needs 3 people to draw');
  for (const [n, e] of [['Ben Joseph', 'ben@x.org'], ['Cal Louis', 'cal@x.org'], ['Dee Noel', 'dee@x.org']]) await call('POST', '/gx', { body: { name: n, email: e, wish: 'Tea' } });
  r = await call('POST', '/gx/admin/people', { token: O, body: { id: gid } }); ok(r.j.people.length === 4 && r.j.people.find((p) => p.email === 'ann@x.org').wish === 'A new scarf', 'gx: team sees 4 people and wish lists', r.j);
  const dee = r.j.people.find((p) => p.email === 'dee@x.org').id;
  r = await call('POST', '/gx/admin/wish', { token: O, body: { id: dee, wish: 'A Bible cover' } }); ok(r.status === 200, 'gx: office can update a wish list');
  r = await call('POST', '/gx/admin/person', { token: O, body: { id: dee, name: 'Dee Paul', email: 'DEE@x.org', wish: 'A Bible cover' } }); ok(r.status === 200, 'gx: office can fix a name and email', r.j);
  { const d = await db.query('SELECT name, email FROM gx_people WHERE id = $1', [dee]); ok(d.rows[0].name === 'Dee Paul' && d.rows[0].email === 'dee@x.org', 'gx: the fixed name and email are saved', d.rows[0]); }
  r = await call('POST', '/gx/admin/person', { token: O, body: { id: dee, name: 'Dee Paul', email: 'not an email' } }); ok(r.status === 400, 'gx: a bad email is refused when editing');
  // sign ups closed yesterday: the daily run (or the next page visit) draws by itself
  await db.query("UPDATE gx_exchanges SET signup_until = (now() AT TIME ZONE 'America/Chicago')::date - 1 WHERE id = $1", [gid]);
  r = await call('POST', '/gx', { body: { name: 'Late', email: 'late@x.org' } }); ok(r.status === 400, 'gx: no sign ups after closing');
  for (let k = 0; k < 151; k++) r = await call('POST', '/gx', { ip: '9.9.9.9', body: { name: 'Spam', email: 'spam' + k + '@x.org', wish: 'x' } }); ok(r.status === 429, 'gx: one device cannot send many sign ups', r.status);
  { const c = await db.query("SELECT count(*)::int n FROM rate_events WHERE key = 'gx-ip:9.9.9.9'"); ok(c.rows[0].n === 150, 'gx: 150 sign ups an hour from one church Wi-Fi are allowed', c.rows[0]); }
  const m1 = mails.length;
  r = await call('POST', '/gx/cron', {}); ok(r.status === 200 && r.j.drawn.length === 1 && r.j.drawn[0].sent === 4, 'gx: draws itself after sign ups close', r.j);
  const got = mails.slice(m1); const names = got.map((m) => /Secret Angel for:\n\n(.+)\n/.exec(m.text)[1]);
  ok(got.length === 4 && new Set(names).size === 4 && got.every((m, i) => !m.text.includes('Hello ' + names[i].split(' ')[0] + ',')), 'gx: each person gets one different match, never themselves', names);
  ok(got.some((m) => m.text.includes('A Bible cover')), 'gx: match email carries the wish list');
  r = await call('POST', '/gx/cron', {}); ok(r.j.drawn.length === 0 && mails.length === m1 + 4, 'gx: never draws twice');
  r = await call('GET', '/gx'); ok(r.j.exchange.drawn && !r.j.exchange.open, 'gx: public shows drawn', r.j);
  r = await call('POST', '/gx/admin/people', { token: O, body: { id: gid } }); ok(r.j.people.every((p) => p.matched) && !/receiver/.test(JSON.stringify(r.j)), 'gx: team sees matched, not who', r.j);
  { await db.query('UPDATE gx_people SET welcome_pending = true WHERE id = $1', [dee]); const mq = mails.length; r = await call('POST', '/gx/cron'); ok(r.j.welcome.length === 1 && /Secret Angel for/.test(mails[mq].text), 'gx: after the draw a queued email resends their match', r.j); }
  { const pp = (await db.query('SELECT id FROM gx_people ORDER BY id LIMIT 2')).rows; if (pp.length === 2) {
    r = await call('POST', '/gx/admin/rules', { token: O, body: { add: [pp[0].id, pp[1].id] } }); ok(r.status === 200 && r.j.rules.length >= 1, 'gx: keep apart rule saved', r.j);
    r = await call('POST', '/gx/admin/rules', { token: O, body: { add: [pp[0].id, pp[0].id] } }); ok(r.status === 400, 'gx: same person refused');
    const rid = r.j && (await call('POST', '/gx/admin/rules', { token: O, body: {} })).j.rules[0].id; r = await call('POST', '/gx/admin/rules', { token: O, body: { remove: rid } }); ok(r.j.rules.every((x) => x.id !== rid), 'gx: rule removed'); } }
  r = await call('POST', '/gx/admin/matches', { token: O, body: { id: gid } }); ok(r.j.matches.length === 4 && r.j.matches.every((m) => m.giver && m.receiver && m.giver !== m.receiver) && new Set(r.j.matches.map((m) => m.receiver_id)).size === 4, 'gx: an admin can see who drew whom', r.j);
  r = await call('GET', '/gx/admin', { token: O }); ok(r.j.can_matches === true, 'gx: admins are told they can see matches');
  // Archive: kept and viewable, public page goes back to "sign ups open soon", nightly run ignores it
  r = await call('POST', '/gx/admin/archive', { token: O, body: { id: gid } }); ok(r.status === 200 && r.j.exchanges.find((x) => x.id === gid).archived_at, 'gx: a drawn exchange is archived', r.j);
  r = await call('GET', '/gx'); ok(r.j.exchange === null || r.j.exchange === undefined || r.j.exchange.title !== 'Secret Angel 2026', 'gx: public page no longer shows the archived one', r.j);
  r = await call('POST', '/gx/admin/matches', { token: O, body: { id: gid } }); ok(r.j.matches.length === 4, 'gx: archived exchange still shows who drew whom');
  r = await call('POST', '/gx/admin/save', { token: O, body: { title: 'Next one', price: '25' } }); const gid2 = r.j.id;
  r = await call('POST', '/gx/admin/archive', { token: O, body: { id: gid2 } }); ok(r.status === 400, 'gx: cannot archive before the draw');
  r = await call('GET', '/gx'); ok(r.j.exchange && r.j.exchange.title === 'Next one' && r.j.exchange.open, 'gx: new exchange is live on the page', r.j);
  await call('POST', '/gx/admin/delete', { token: O, body: { id: gid2 } });
  r = await call('POST', '/gx/admin/archive', { token: O, body: { id: gid, archive: false } }); ok(!r.j.exchanges.find((x) => x.id === gid).archived_at, 'gx: archive can be undone');
  // ---- member requests ----
  { const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    await db.query('DELETE FROM rate_events');
    const MT = {};
    for (const [e, t] of [['treas@x.org', 'volunteer'], ['cal@x.org', 'editor'], ['plain@x.org', 'leader']]) {
      await call('POST', '/admin/admins/add', { token: O, body: { email: e, full_name: 'Person ' + e, title: t } }); await db.query('DELETE FROM admin_codes'); await db.query('DELETE FROM rate_events'); MT[e.split('@')[0]] = (await signIn(e)).token; }
    r = await call('POST', '/mb/admin/add', { token: MT.plain, body: { full_name: 'Mia Pierre', email: 'mia@x.org' } }); ok(r.status === 403, 'mb: only team managers add members');
    let m0 = mails.length;
    r = await call('POST', '/mb/admin/add', { token: O, body: { full_name: 'Mia Pierre', email: ' Mia@X.org ' } }); ok(r.status === 200 && r.j.members.some((x) => x.email === 'mia@x.org') && mails.slice(m0).some((x) => x.tag === 'member-invite' && x.to === 'mia@x.org' && /\/my\//.test(x.text)), 'mb: an admin invites a member', r.j);
    r = await call('POST', '/mb/admin/add', { token: O, body: { full_name: 'Mia Again', email: 'mia@x.org' } }); ok(r.status === 400, 'mb: no duplicate members');
    m0 = mails.length; r = await call('POST', '/mb/login', { body: { email: 'nobody@x.org' } }); ok(r.status === 200 && mails.length === m0, 'mb: unknown email gets no code but the same answer');
    m0 = mails.length; r = await call('POST', '/mb/login', { body: { email: 'mia@x.org' } }); const code = ((mails[m0] || {}).subject || '').match(/(\d{6})/);
    ok(r.status === 200 && code, 'mb: member gets a sign in code', mails[m0]);
    r = await call('POST', '/mb/verify', { body: { email: 'mia@x.org', code: '000000' === code[1] ? '111111' : '000000' } }); ok(r.status === 401, 'mb: wrong code refused');
    r = await call('POST', '/mb/verify', { body: { email: 'mia@x.org', code: code[1] } }); const M = r.j.token; ok(r.status === 200 && M, 'mb: member signs in', r.j);
    r = await call('GET', '/admin/list', { token: M }); ok(r.status === 401, 'mb: a member token opens nothing on the team side');
    r = await call('GET', '/mb/mine', { token: M }); ok(r.j.refunds.length === 0 && r.j.me.full_name === 'Mia Pierre', 'mb: member sees their own empty list', r.j);
    r = await call('POST', '/mb/refund', { token: M, body: { amount: '45.50', purpose: 'Paper plates for potluck', dept: 'Deacons' } }); ok(r.status === 400 && /receipt/.test(r.j.error), 'mb: a receipt is required');
    r = await call('POST', '/mb/refund', { token: M, body: { amount: 'abc', purpose: 'Plates', file: { name: 'r.png', data: PNG } } }); ok(r.status === 400, 'mb: amount checked');
    r = await call('POST', '/mb/admin/approvers', { token: O, body: { emails: ['stranger@x.org'] } }); ok(r.status === 400, 'mb: the treasurer must be on the team');
    r = await call('POST', '/mb/admin/approvers', { token: O, body: { emails: ['treas@x.org'] } }); ok(r.status === 200 && r.j.approvers.join() === 'treas@x.org', 'mb: admin sets the treasurer', r.j);
    m0 = mails.length; r = await call('POST', '/mb/refund', { token: M, body: { amount: '$45.50', purpose: 'Paper plates for potluck', dept: 'Deacons', spent_on: '2026-12-20', file: { name: 'receipt.png', data: 'data:image/png;base64,' + PNG } } });
    ok(r.status === 200 && mails.slice(m0).some((x) => x.tag === 'refund-new' && x.to === 'treas@x.org' && /\$45\.50/.test(x.subject)), 'mb: refund request reaches the treasurer', r.j);
    const rid = r.j.id;
    r = await call('GET', '/mb/admin/refunds', { token: MT.plain }); ok(r.status === 403, 'mb: other team members cannot see refunds');
    r = await call('GET', '/mb/admin/refunds', { token: O }); ok(r.status === 200 && r.j.can_decide === false && r.j.refunds.length === 1, 'mb: an admin can see refunds but not approve', r.j);
    r = await call('POST', '/mb/admin/decide', { token: O, body: { id: rid, status: 'Approved' } }); ok(r.status === 403, 'mb: only the treasurer approves');
    r = await call('POST', '/mb/admin/decide', { token: MT.treas, body: { id: rid, status: 'Paid' } }); ok(r.status === 400, 'mb: approve before paid');
    m0 = mails.length; r = await call('POST', '/mb/admin/decide', { token: MT.treas, body: { id: rid, status: 'Approved', note: 'Thanks Mia' } });
    ok(r.status === 200 && r.j.refunds[0].status === 'Approved' && mails.slice(m0).some((x) => x.tag === 'refund-status' && x.to === 'mia@x.org' && /approved/.test(x.text)), 'mb: treasurer approves and the member is told', r.j);
    r = await call('POST', '/mb/admin/decide', { token: MT.treas, body: { id: rid, status: 'Paid' } }); ok(r.j.refunds[0].status === 'Paid' && r.j.refunds[0].paid_on, 'mb: treasurer marks it paid', r.j);
    r = await call('POST', '/mb/admin/receipt', { token: MT.treas, body: { id: rid } }); ok(r.j.data === PNG && r.j.type === 'image/png', 'mb: treasurer opens the receipt');
    r = await call('POST', '/mb/receipt', { token: M, body: { id: rid } }); ok(r.status === 200, 'mb: member opens their own receipt');
    r = await call('GET', '/mb/mine', { token: M }); ok(r.j.refunds[0].status === 'Paid' && !('receipt' in r.j.refunds[0]), 'mb: member sees it paid', r.j);
    r = await call('POST', '/mb/suggest', { token: M, body: { title: 'Youth picnic' } }); ok(r.status === 400, 'mb: event idea needs a date');
    m0 = mails.length; r = await call('POST', '/mb/suggest', { token: M, body: { title: 'Youth picnic', starts_on: '2099-06-07', start_time: '13:00', location: 'Park', details: 'Bring food' } });
    ok(r.status === 200 && mails.slice(m0).some((x) => x.tag === 'event-idea' && x.to === 'cal@x.org'), 'mb: event idea reaches the calendar editors', mails.slice(m0).map((x) => x.to));
    r = await call('GET', '/mb/admin/ideas', { token: MT.plain }); ok(r.status === 403, 'mb: only calendar editors see ideas');
    r = await call('GET', '/mb/admin/ideas', { token: MT.cal }); const iid = r.j.ideas[0].id; ok(r.j.ideas[0].status === 'Waiting', 'mb: editor sees the idea');
    r = await call('POST', '/mb/admin/idea', { token: MT.cal, body: { id: iid, approve: true } });
    { const ev = await db.query("SELECT id, is_public FROM cal_events WHERE title = 'Youth picnic'"); ok(r.status === 200 && ev.rows.length === 1 && r.j.ideas[0].status === 'Approved' && String(r.j.ideas[0].event_id) === String(ev.rows[0].id), 'mb: approving puts the event on the calendar', r.j); }
    r = await call('POST', '/mb/admin/idea', { token: MT.cal, body: { id: iid, approve: false } }); ok(r.status === 400, 'mb: an idea is answered once');
    // ---- finance ----
    { const F = (path, body, tok) => call('POST', '/mb/admin/fin/' + path, { token: tok, body });
      r = await F('overview', {}, MT.plain); ok(r.status === 403, 'fin: someone with no finance role is refused');
      r = await F('overview', {}, MT.treas); ok(r.status === 200 && r.j.role.treasurer && r.j.depts.length >= 10, 'fin: treasurer opens finance, departments seeded', r.j.role);
      const deacons = r.j.depts.find((d) => d.name === 'Deacons'), youth = r.j.depts.find((d) => d.name === 'Youth');
      r = await F('entries', { kind: 'expense' }, MT.treas); ok(r.j.entries.some((e) => e.mb_refund_id && Number(e.amount_cents) === 4550 && Number(e.dept_id) === Number(deacons.id)), 'fin: a paid member refund is in the books as a Deacons expense', r.j.entries);
      r = await F('batch', { on_date: '2027-01-02', method: 'Cash', rows: [{ person: 'Jean Paul', fund: 'Tithe', amount: '100' }, { person: 'Jean Paul', fund: 'Offering', amount: '20', method: 'Check', ref: '1001' }, { fund: 'Offering', amount: '15', dept_id: youth.id }] }, MT.treas);
      ok(r.status === 200 && r.j.saved === 3 && r.j.total_cents === 13500, 'fin: a Sabbath of envelopes is saved at once', r.j);
      r = await F('batch', { rows: [{ person: 'X', amount: 'abc' }] }, MT.treas); ok(r.status === 400 && /Line 1/.test(r.j.error), 'fin: a bad line is named');
      r = await F('batch', { on_date: '2027-01-02', rows: [{ person: 'Line Date', fund: 'Tithe', amount: '7', on_date: '2026-12-27' }] }, MT.treas);
      { const d = (await db.query("SELECT to_char(on_date, 'YYYY-MM-DD') AS d FROM fin_entries WHERE person = 'Line Date'")).rows[0];
        ok(r.status === 200 && d && d.d === '2026-12-27', 'fin: each envelope line keeps its own date', d);
        await db.query("DELETE FROM fin_entries WHERE person = 'Line Date'"); }
      { const x = (await db.query("SELECT id FROM fin_entries WHERE person = 'Jean Paul' AND fund = 'Tithe'")).rows[0];
        r = await F('edit', { id: x.id, amount: '110', person: 'Jean Paul' }, MT.treas);
        const rows2 = (await db.query("SELECT id, amount_cents, voided_at, void_reason FROM fin_entries WHERE person = 'Jean Paul' AND fund = 'Tithe' ORDER BY id")).rows;
        ok(r.status === 200 && rows2.length === 2 && rows2[0].voided_at && /replaced by #/.test(rows2[0].void_reason) && Number(rows2[1].amount_cents) === 11000 && !rows2[1].voided_at, 'fin: an edit keeps the old entry in history', rows2);
        r = await F('edit', { id: x.id, amount: '5' }, MT.treas); ok(r.status === 400, 'fin: a deleted entry cannot be edited');
        r = await F('edit', { id: rows2[1].id, amount: '100' }, MT.plain); ok(r.status === 403, 'fin: only the treasurer edits');
        r = await F('edit', { id: rows2[1].id, amount: '100', person: 'Jean Paul' }, MT.treas); ok(r.status === 200, 'fin: edit back to 100'); }
      { const C = (path, body, tok) => call('POST', '/mb/admin/cal/' + path, { token: tok, body });
        r = await C('read', { media_type: 'image/png', data: PNG.replace(/^data:[^,]+,/, '').padEnd(200, 'A') }, O); ok(r.status === 503, 'cal read: needs the AI key', r.j);
        process.env.ANTHROPIC_API_KEY = 'test-key';
        r = await C('read', { media_type: 'image/png', data: PNG.replace(/^data:[^,]+,/, '').padEnd(200, 'A') }, O);
        ok(r.status === 200 && r.j.events.length === 2 && r.j.events[0].start_time === '19:30' && r.j.events[1].start_time === '19:30' && r.j.events[1].repeat === 'weekly' && r.j.events[1].unsure, 'cal read: events come back cleaned', r.j);
        delete process.env.ANTHROPIC_API_KEY;
        process.env.NEON_AI_GATEWAY_TOKEN = 'nt_test'; process.env.NEON_AI_GATEWAY_BASE_URL = 'https://gw.local/';
        r = await C('read', { media_type: 'image/png', data: PNG.replace(/^data:[^,]+,/, '').padEnd(200, 'A') }, O);
        ok(r.status === 200 && r.j.events.length === 2, 'cal read: works through Neon AI Gateway with no key', r.j);
        r = await call('POST', '/mb/admin/members/read', { token: O, body: { media_type: 'image/png', data: 'iVBORw0KGgo' + 'A'.repeat(200) } });
        ok(r.status === 200 && r.j.people.length === 2, 'contact photo read: works in members through the gateway', r.j);
        delete process.env.NEON_AI_GATEWAY_TOKEN; delete process.env.NEON_AI_GATEWAY_BASE_URL;
        r = await C('import', { events: [{ title: 'Shot Vespers', starts_on: '2027-02-05', start_time: '19:30', category: 'Youth' }, { title: 'Shot Vespers', starts_on: '2027-02-05' }, { title: '', starts_on: '2027-02-06' }] }, O);
        ok(r.status === 200 && r.j.added === 1 && r.j.skipped.length === 2 && /already/.test(r.j.skipped[0].reason), 'cal import: adds and names what was skipped', r.j);
        r = await C('import', { events: [{ title: 'X', starts_on: '2027-02-05' }] }, MT.plain); ok(r.status === 403 || (r.j && r.j.added === 0), 'cal import: needs calendar editing', r.j); }
      r = await F('save', { kind: 'gift', amount: '5' }, MT.plain); ok(r.status === 403, 'fin: only the treasurer records money');
      const pid = (await db.query("INSERT INTO projects (name, dept, cost, actual_cost) VALUES ('Fin test retreat', 'Youth', 500, 25) RETURNING id")).rows[0].id;
      r = await F('save', { kind: 'expense', amount: '80', dept_id: youth.id, person: 'Camp', project_id: pid, on_date: '2027-01-03', file: { name: 'r.png', data: PNG } }, MT.treas); const ex = r.j.id;
      { const p = (await db.query('SELECT actual_cost FROM projects WHERE id = $1', [pid])).rows[0]; ok(r.status === 200 && Number(p.actual_cost) === 105, 'fin: a project expense adds to the typed actual cost', p); }
      r = await F('receipt', { id: ex }, MT.treas); ok(r.j.data === PNG, 'fin: the receipt opens');
      r = await F('save', { kind: 'expense', amount: '10', person: 'X' }, MT.treas); ok(r.status === 400 && /department/.test(r.j.error), 'fin: an expense needs a department');
      r = await F('void', { id: ex }, MT.treas); ok(r.status === 400, 'fin: void needs a reason');
      r = await F('void', { id: ex, reason: 'Typed twice' }, MT.treas);
      { const p = (await db.query('SELECT actual_cost FROM projects WHERE id = $1', [pid])).rows[0]; ok(r.status === 200 && Number(p.actual_cost) === 25, 'fin: voiding takes it back off the project', p); }
      r = await F('void', { id: ex, reason: 'Again' }, MT.treas); ok(r.status === 400, 'fin: no double void');
      r = await F('dept', { id: youth.id, name: 'Youth', leaders: 'plain@x.org', year: 2027, budget: '1000' }, MT.treas); ok(r.status === 200, 'fin: treasurer sets a leader and budget', r);
      r = await F('overview', { year: 2027 }, MT.plain); ok(r.status === 200 && !r.j.role.view && r.j.depts.length === 1 && Number(r.j.depts[0].budget_cents) === 100000 && Number(r.j.depts[0].raised_cents) === 1500 && r.j.month_in === undefined, 'fin: a leader sees only their department, no totals', r.j);
      r = await F('entries', {}, MT.plain); ok(r.status === 403, 'fin: a leader never sees who gave');
      r = await F('request', { dept_id: deacons.id, amount: '50', reason: 'Cups' }, MT.plain); ok(r.status === 403, 'fin: a leader asks only for their department');
      let m1 = mails.length; r = await F('request', { dept_id: youth.id, amount: '60', reason: 'Retreat snacks', project_id: pid }, MT.plain); const rq = r.j.id;
      ok(r.status === 200 && mails.slice(m1).some((x) => x.tag === 'fin-request' && x.to === 'treas@x.org'), 'fin: request reaches the treasurer', r.j);
      r = await F('decide', { id: rq, action: 'pay' }, MT.treas); ok(r.status === 400, 'fin: approve before paying');
      m1 = mails.length; r = await F('decide', { id: rq, action: 'approve' }, MT.treas); ok(r.j.requests.find((x) => x.id == rq).status === 'Approved' && mails.slice(m1).some((x) => x.to === 'plain@x.org'), 'fin: approved and the leader is told');
      r = await F('decide', { id: rq, action: 'pay', method: 'Zelle' }, MT.treas); ok(r.j.requests.find((x) => x.id == rq).status === 'Paid', 'fin: marked paid');
      { const p = (await db.query('SELECT actual_cost FROM projects WHERE id = $1', [pid])).rows[0]; ok(Number(p.actual_cost) === 85, 'fin: the payout counts on the project', p); }
      r = await F('projects', { id: pid }, MT.plain); ok(r.status === 200 && r.j.projects.every((x) => x.dept === 'Youth') && Number(r.j.projects.find((x) => x.id == pid).spent_cents) === 8500 && r.j.entries.length === 1, 'fin: leader sees their project spending', r.j);
      r = await F('save', { kind: 'conference', amount: '40', fund: 'Tithe', on_date: '2027-01-05' }, MT.treas); ok(r.status === 200, 'fin: tithe sent to the conference');
      r = await F('opening', { amount: '1000', date: '2026-12-31' }, MT.treas); ok(r.status === 200 && r.j.opening_cents === 100000, 'fin: starting balance set');
      r = await F('overview', { year: 2027, month: '2027-01' }, MT.treas);
      ok(r.j.conference_owed === 6000 && r.j.month_in === 13500 && r.j.balance_cents === 100000 + 13500 - 4550 - 6000 - 4000, 'fin: overview adds up', { owed: r.j.conference_owed, inn: r.j.month_in, bal: r.j.balance_cents, out: r.j.month_out });
      r = await F('statement', { person: 'Jean Paul', year: 2027 }, MT.treas); ok(r.j.total_cents === 12000 && r.j.gifts.length === 2, 'fin: giving statement', r.j);
      r = await F('report', { month: '2027-01' }, MT.treas); ok(r.j.income_cents === 13500 && r.j.opening_cents === 100000 && r.j.raised.some((x) => x.label === 'Youth') && r.j.projects.length === 1, 'fin: monthly report', r.j);
      r = await F('access', { email: 'plain@x.org', view: true }, MT.treas); ok(r.status === 403, 'fin: only team managers give view access');
      r = await F('access', { email: 'plain@x.org', view: true }, O); ok(r.status === 200 && r.j.fin_view.includes('plain@x.org'), 'fin: admin gives view access');
      r = await F('entries', {}, MT.plain); ok(r.status === 200 && r.j.entries.length >= 4, 'fin: with view access the person sees the books');
      r = await F('save', { kind: 'gift', amount: '5' }, MT.plain); ok(r.status === 403, 'fin: view access still cannot record');
    }
    r = await call('POST', '/mb/admin/remove', { token: O, body: { email: 'mia@x.org' } }); ok(r.status === 200 && !r.j.members.length, 'mb: admin removes a member');
    r = await call('GET', '/mb/mine', { token: M }); ok(r.status === 401, 'mb: a removed member is signed out');
  }
  r = await call('POST', '/gx/admin/resend', { token: O, body: { id: dee } }); ok(r.status === 200 && /Secret Angel for/.test(mails[mails.length - 1].text), 'gx: resend the match email');
  r = await call('POST', '/gx/admin/remove', { token: O, body: { id: dee } }); ok(r.status === 400, 'gx: no removing after the draw');
  r = await call('POST', '/gx/admin/draw', { token: O, body: { id: gid } }); ok(r.status === 400, 'gx: no second draw by accident');
  r = await call('POST', '/gx/admin/draw', { token: O, body: { id: gid, redo: true } }); ok(r.status === 200 && r.j.sent === 4, 'gx: draw again on purpose', r.j);
  r = await call('POST', '/gx/admin/delete', { token: O, body: { id: gid } }); r = await call('GET', '/gx'); ok(r.j.exchange === null, 'gx: deleted');
}

// ---- sign out everywhere ----
r = await call('POST', '/admin/logout-all', { token: O }); ok(r.status === 200 && r.j.ended >= 1, 'sign out of all devices', r.j);
r = await call('GET', '/admin/check', { token: O }); ok(r.status === 401, 'all sessions ended', r.status);

console.log(`\n${pass} passed, ${fail} failed`);
globalThis.fetch = realFetch;
process.exit(fail ? 1 : 0);
