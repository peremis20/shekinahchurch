// Shekinah church API (Neon Function "api"). Rebuilt Nov 2026 with per person permissions.
// It replaces the old "shekinah" function (source lost) and the "members" function.
// Public:  POST /submit, GET /content
// Sign in: POST /admin/login/start, POST /admin/login/verify, GET /admin/check, POST /admin/logout
// Admin:   /admin/list, update, assign, reply, create, edit, delete, subscribers, broadcast,
//          content, content/save, admins, admins/add, admins/update, admins/remove
// Members: GET /members, POST /members/list (paged), POST /members/find, POST /members/save, POST /members/delete
// Every permission is checked HERE, on the server. The admin screen only hides what a person cannot use.
// Mail goes through the "welcome" function (POST /send), which holds the Resend key. The two functions
// share a secret kept in automation_status (key mail_relay_key). DATABASE_URL is injected by Neon.
import { createHash, randomBytes, randomInt } from 'node:crypto';

const DB = process.env.DATABASE_URL || '';
const SQL_URL = process.env.SQL_URL || (DB ? 'https://' + new URL(DB).hostname.replace(/^[^.]+\./, 'api.') + '/sql' : '');
const MAIL_URL = (process.env.MAIL_URL || 'https://br-old-sea-b51wuht3-welcome.compute.c-7.us-east-2.aws.neon.tech').replace(/\/$/, '');
const SITE = 'https://shekinahsda.org';
const ORIGINS = [SITE, 'https://www.shekinahsda.org'];
const STAFF_INBOX = process.env.STAFF_INBOX || 'info@shekinahsda.org';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- database (Neon SQL over HTTP) ----------
async function q(query, params = []) {
  const r = await fetch(SQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': DB, 'Neon-Raw-Text-Output': 'true', 'Neon-Array-Mode': 'false' },
    body: JSON.stringify({ query, params: params.map((v) => (v == null ? null : typeof v === 'object' ? JSON.stringify(v) : String(v))) }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('db ' + r.status + ' ' + (j.message || ''));
  return j.rows || [];
}
// Rows as real JSON (booleans, numbers and jsonb keep their types).
async function rows(query, params = []) {
  const r = await q(`SELECT coalesce(json_agg(t), '[]'::json) AS j FROM (${query}) t`, params);
  const j = r[0] ? r[0].j : '[]';
  return typeof j === 'string' ? JSON.parse(j) : j;
}
const one = async (query, params) => (await rows(query, params))[0] || null;
// One INSERT or UPDATE with RETURNING, read back as real JSON. `pick` chooses the columns to return.
async function wrote(stmt, params = [], pick = '*') {
  const r = await q(`WITH x AS (${stmt}) SELECT coalesce(json_agg(t), '[]'::json) AS j FROM (SELECT ${pick} FROM x) t`, params);
  const j = r[0] ? r[0].j : '[]';
  return (typeof j === 'string' ? JSON.parse(j) : j)[0] || null;
}

// ---------- permissions ----------
// A person has a "title" (a preset) and optional per person overrides in admins.perms.
// admins.role stays one of admin | staff | volunteer for older code; the title is what the Team page shows.
export const AREAS = ['prayer', 'visit', 'contact', 'bible', 'transfer', 'newsletter'];
export const PERMS = ['messages_manage', 'messages_delete', 'members_view', 'members_edit', 'members_delete', 'site_edit', 'email_list', 'team_manage', 'calendar_edit', 'meetings', 'cards'];
const ALL = Object.fromEntries(PERMS.map((p) => [p, true]));
const NONE = Object.fromEntries(PERMS.map((p) => [p, false]));
export const TITLES = {
  admin:     { label: 'Admin',           role: 'admin',     perms: { ...ALL }, areas: AREAS },
  pastor:    { label: 'Pastor',          role: 'staff',     perms: { ...NONE, messages_manage: true, members_view: true, members_edit: true, site_edit: true, calendar_edit: true, meetings: true }, areas: AREAS },
  elder:     { label: 'Elder',           role: 'volunteer', perms: { ...NONE, messages_manage: true, members_view: true, meetings: true }, areas: ['prayer', 'visit', 'contact', 'bible'] },
  clerk:     { label: 'Church clerk',    role: 'volunteer', perms: { ...NONE, messages_manage: true, members_view: true, members_edit: true, meetings: true }, areas: ['transfer'] },
  staff:     { label: 'Staff',           role: 'staff',     perms: { ...NONE, messages_manage: true, members_view: true, members_edit: true, site_edit: true, calendar_edit: true }, areas: AREAS },
  editor:    { label: 'Website editor',  role: 'volunteer', perms: { ...NONE, site_edit: true, calendar_edit: true }, areas: [] },
  leader:    { label: 'Ministry leader', role: 'volunteer', perms: { ...NONE }, areas: ['visit', 'contact', 'bible'] },
  volunteer: { label: 'Volunteer',       role: 'volunteer', perms: { ...NONE }, areas: AREAS },
};
function access(a) {
  const title = TITLES[a.title] ? a.title : TITLES[a.role] ? a.role : 'volunteer';
  const base = TITLES[title];
  const o = a.perms && typeof a.perms === 'object' ? a.perms : {};
  const perms = {};
  for (const p of PERMS) perms[p] = typeof o[p] === 'boolean' ? o[p] : base.perms[p];
  let areas = Array.isArray(o.areas) ? o.areas.filter((x) => AREAS.includes(x)) : base.areas.slice();
  if (title === 'admin') { Object.assign(perms, ALL); areas = AREAS.slice(); } // an admin always has everything
  return { title, role: base.role, perms, areas, can_see_private: !!a.can_see_private };
}
// Which area a message belongs to.
export function areaOf(s) {
  if (s.kind === 'contact' && s.topic === 'Bible study request') return 'bible';
  if (s.kind === 'contact' && s.topic === 'Membership transfer') return 'transfer';
  return s.kind;
}
const canSee = (me, s) => me.areas.includes(areaOf(s)) && (!s.is_private || me.can_see_private);

// ---------- http helpers ----------
class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (ok, status, msg) => { if (!ok) throw new Fail(status, msg); };
function cors(req, pub) {
  const o = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': pub ? '*' : ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
const sha = (s) => createHash('sha256').update(s).digest('hex');
const str = (v, max = 300) => String(v == null ? '' : v).replace(/\u0000/g, '').trim().slice(0, max);
const lower = (v) => str(v, 254).toLowerCase();
async function body(req) {
  const t = await req.text();
  need(t.length <= 6000000, 413, 'That is too large to send.'); // room for one list photo
  try { const j = t ? JSON.parse(t) : {}; return j && typeof j === 'object' ? j : {}; } catch { throw new Fail(400, 'Could not read the request.'); }
}

// ---------- mail (through the welcome function) ----------
let mailKey = '';
async function mail(m) {
  try {
    if (!mailKey) { const r = await q("SELECT value FROM automation_status WHERE key = 'mail_relay_key'"); mailKey = r[0] ? r[0].value : ''; }
    if (!mailKey) return { ok: false, detail: 'mail is not set up' };
    const r = await fetch(MAIL_URL + '/send', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-mail-key': mailKey }, body: JSON.stringify(m), signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok && j.ok !== false, id: j.id || null, detail: String(j.detail || j.error || r.status).slice(0, 300) };
  } catch (e) { return { ok: false, detail: String(e.message || e).slice(0, 300) }; }
}

// ---------- team invite email (the template every new team member receives) ----------
const INV_ADDRESS = '205 E Carver St, Alvarado, TX 76009', INV_F = 'Helvetica,Arial,sans-serif', INV_S = 'Georgia,serif';
const ROLE_TEXT={
  admin:'Full access to the church admin, including the team and website settings.',
  pastor:'Read and answer messages and prayer requests, view and update member records, and update the website.',
  elder:'Read and answer prayer requests, visit plans, questions and Bible study requests, and view member records.',
  clerk:'Handle membership transfer requests and keep member records up to date.',
  staff:'Read and answer messages and prayer requests, view and update member records, and update the website.',
  editor:'Update the website, such as events, announcements and service times.',
  leader:'Follow up with first time visitors, questions and Bible study requests.',
  volunteer:'Read and help answer messages that come in through the website.',
};
function inviteMail({ label, title, custom, name }) {
  const hi = name ? 'Hello ' + String(name).split(' ')[0].replace(/[<>&"']/g, '') + ',' : 'Hello,';
  const what = custom ? 'Your access has been set up for the work you will be helping with.' : ROLE_TEXT[title];
  const url = SITE + '/admin/';
  const subject = 'Welcome to the Shekinah church admin team';
  const text = `${hi}

You have been added to the Shekinah Haitian Seventh-day Adventist Church admin team as ${label}. Thank you for serving our church family.

What you can do: ${what}

How to sign in
1. Go to ${url}
2. Enter this email address.
3. We will email you a 6 digit code. Enter it to sign in. There is no password to remember.

Please keep the messages and prayer requests you see private. They were shared with our church in trust.

If you were not expecting this or have a question, write to info@shekinahsda.org.

Blessings,
Shekinah Haitian Seventh-day Adventist Church

This message was sent from a no reply address (noreply@shekinahsda.org). Replies to it are not read.
${INV_ADDRESS}`;
  const p = (t, x = '') => `<p style="margin:0 0 16px;${x}">${t}</p>`;
  const html = `<!doctype html><html><body style="margin:0;background:#FAF6EE">
<div style="background:#FAF6EE;padding:28px 12px;font-family:${INV_F}">
 <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #EDE5D3">
  <div style="background:#13294B;padding:22px 24px;text-align:center"><img src="${SITE}/assets/logo-dark.png" width="280" alt="Shekinah Haitian Seventh-day Adventist Church" style="width:280px;max-width:100%;height:auto;border:0"></div>
  <div style="padding:30px 32px 8px;font-size:16px;line-height:1.65;color:#2C3443">
   <h1 style="font-family:${INV_S};font-size:24px;line-height:1.3;color:#13294B;margin:0 0 18px;font-weight:700">Welcome to the admin team</h1>
   ${p(hi)}
   ${p(`You have been added to the Shekinah Haitian Seventh-day Adventist Church admin team as <b style="color:#13294B">${label}</b>. Thank you for serving our church family.`)}
   <div style="background:#F4F7FB;border-left:4px solid #D9A72B;border-radius:8px;padding:14px 16px;margin:0 0 22px"><div style="font-size:13px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#5B6270;margin-bottom:4px">What you can do</div>${what}</div>
   <div style="text-align:center;margin:0 0 24px"><a href="${url}" style="display:inline-block;background:#0E4A36;color:#FFFFFF;text-decoration:none;font-weight:700;padding:14px 28px;border-radius:10px">Sign in to the church admin</a></div>
   <h2 style="font-size:16px;color:#13294B;margin:0 0 8px">How to sign in</h2>
   <ol style="margin:0 0 20px;padding-left:22px"><li>Click the button above or go to <a href="${url}" style="color:#0E4A36">shekinahsda.org/admin</a>.</li><li>Enter this email address.</li><li>We will email you a 6 digit code. Enter it to sign in. There is no password to remember.</li></ol>
   ${p('Please keep the messages and prayer requests you see private. They were shared with our church in trust.')}
   ${p('If you were not expecting this or have a question, write to <a href="mailto:info@shekinahsda.org" style="color:#0E4A36">info@shekinahsda.org</a>.')}
   ${p('Blessings,<br><b style="color:#13294B">Shekinah Haitian Seventh-day Adventist Church</b>', 'margin-bottom:26px')}
  </div>
  <div style="border-top:1px solid #EDE5D3;padding:16px 32px 22px;font-size:12.5px;line-height:1.6;color:#6B7280;text-align:center">This message was sent from a no reply address (noreply@shekinahsda.org). Replies to it are not read.<br>${INV_ADDRESS}</div>
 </div>
</div></body></html>`;
  return { subject, text, html };
}

// ---------- rate limits ----------
async function limit(key, max, minutes) {
  const r = await q("SELECT count(*) AS n FROM rate_events WHERE key = $1 AND at > now() - ($2 || ' minutes')::interval", [key, minutes]);
  if (Number(r[0].n) >= max) return false;
  await q('INSERT INTO rate_events (key) VALUES ($1)', [key]);
  if (randomInt(50) === 0) await q("DELETE FROM rate_events WHERE at < now() - interval '2 days'");
  return true;
}
const ip = (req) => str((req.headers.get('x-forwarded-for') || '').split(',')[0] || req.headers.get('x-real-ip') || 'unknown', 60);

// ---------- sessions ----------
async function who(req) {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') || '');
  need(m, 401, 'Please sign in again.');
  const a = await one(`SELECT a.email, a.role, a.title, a.perms, a.can_see_private, a.full_name, coalesce(x.cards, false) AS x_cards FROM admin_sessions s JOIN admins a ON a.email = s.email
                       LEFT JOIN admin_extra x ON lower(x.email) = lower(a.email)
                       WHERE s.token_hash = $1 AND s.expires_at > now() AND a.suspended_at IS NULL`, [sha(m[1])]);
  need(a, 401, 'Please sign in again.');
  const acc = access(a);
  if (a.x_cards) acc.perms.cards = true; // extra access kept apart from perms, so a Team page save never wipes it
  return { email: a.email, token: m[1], full_name: a.full_name || '', ...acc };
}
// Mail cards (Asset Library): admins, or anyone given the cards permission (Jimmy, Dec 27, 2026: Nakita).
const allowCards = (me) => need(me.perms.team_manage || me.perms.cards, 403, 'You do not have access to this. Ask an admin if you need it.');
const allow = (me, perm) => need(me.perms[perm], 403, 'You do not have access to this. Ask an admin if you need it.');

async function loginStart(req) {
  const b = await body(req), email = lower(b.email);
  need(EMAIL_RE.test(email), 400, 'Please enter your email address.');
  if (!(await limit('login-ip:' + ip(req), 20, 15)) || !(await limit('login:' + email, 5, 15))) throw new Fail(429, 'Too many tries. Please wait 15 minutes and try again.');
  const a = await one('SELECT email FROM admins WHERE lower(email) = $1 AND suspended_at IS NULL', [email]);
  if (a) {
    const code = String(randomInt(1000000)).padStart(6, '0');
    await q(`INSERT INTO admin_codes (email, code_hash, expires_at, attempts) VALUES ($1, $2, now() + interval '10 minutes', 0)
             ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0`, [a.email, sha(a.email.toLowerCase() + ':' + code)]);
    const sent = await mail({ to: a.email, subject: 'Your Shekinah admin sign in code: ' + code, tag: 'admin-code',
      text: 'Your sign in code for the Shekinah church admin is ' + code + '.\n\nIt works for 10 minutes. If you did not ask for it, you can ignore this email.' });
    if (!sent.ok) { console.log('code mail failed', sent.detail); throw new Fail(502, 'We could not send the code right now. Please try again in a minute.'); }
  }
  return { ok: true }; // same answer whether or not the email is on the team
}
async function loginVerify(req) {
  const b = await body(req), email = lower(b.email), code = str(b.code, 12).replace(/\D/g, '');
  const bad = new Fail(401, 'That code is not right or has expired. Ask for a new one.');
  if (!(await limit('verify-ip:' + ip(req), 30, 15))) throw new Fail(429, 'Too many tries. Please wait 15 minutes and try again.');
  const c = await one('SELECT c.email, c.code_hash, c.attempts, (c.expires_at > now()) AS live FROM admin_codes c JOIN admins a ON a.email = c.email WHERE lower(c.email) = $1 AND a.suspended_at IS NULL', [email]);
  if (!c || !c.live || c.attempts >= 5 || code.length !== 6) throw bad;
  if (c.code_hash !== sha(c.email.toLowerCase() + ':' + code)) { await q('UPDATE admin_codes SET attempts = attempts + 1 WHERE email = $1', [c.email]); throw bad; }
  await q('DELETE FROM admin_codes WHERE email = $1', [c.email]);
  const token = randomBytes(32).toString('hex');
  await q("INSERT INTO admin_sessions (token_hash, email, expires_at, created_at) VALUES ($1, $2, now() + interval '30 days', now())", [sha(token), c.email]);
  await q('UPDATE admins SET last_login = now() WHERE email = $1', [c.email]);
  await q('DELETE FROM admin_sessions WHERE expires_at < now()');
  return { token };
}
const checkOut = (me) => ({ email: me.email, role: me.role, can_see_private: me.can_see_private, title: me.title, title_label: TITLES[me.title].label, perms: me.perms, areas: me.areas });

// ---------- messages ----------
const SUB = 'id, kind, name, email, phone, topic, message, details, is_private, status, admin_note, created_at, updated_at, added_by, edited_by, assigned_to, unsubscribed';
const KINDS = ['prayer', 'contact', 'visit', 'newsletter'], STATUSES = ['new', 'in_progress', 'done', 'archived'];
const idOf = (v) => { const s = String(v == null ? '' : v); need(/^\d{1,15}$/.test(s), 400, 'That entry was not found.'); return s; };
async function getSub(me, id) {
  const s = await one(`SELECT ${SUB} FROM submissions WHERE id = $1`, [idOf(id)]);
  need(s && canSee(me, s), 404, 'That entry was not found.');
  return s;
}
async function list(me) {
  const items = (await rows(`SELECT ${SUB} FROM submissions ORDER BY created_at DESC, id DESC`)).filter((s) => canSee(me, s));
  const ids = new Set(items.map((s) => String(s.id)));
  const replies = (await rows('SELECT id, submission_id, sent_by, to_email, subject, body, sent_at FROM replies ORDER BY sent_at, id')).filter((r) => ids.has(String(r.submission_id)));
  return { items, replies };
}
async function update(me, b) {
  const s = await getSub(me, b.id);
  if (b.status !== undefined) { need(STATUSES.includes(b.status), 400, 'That status is not valid.'); await q('UPDATE submissions SET status = $1, updated_at = now() WHERE id = $2', [b.status, s.id]); }
  if (b.admin_note !== undefined) await q('UPDATE submissions SET admin_note = $1, updated_at = now() WHERE id = $2', [str(b.admin_note, 4000), s.id]);
  return { ok: true };
}
async function assign(me, b) {
  allow(me, 'messages_manage');
  const s = await getSub(me, b.id), to = b.email ? lower(b.email) : null;
  let target = null;
  if (to) {
    const a = await one('SELECT email, role, title, perms, can_see_private FROM admins WHERE lower(email) = $1', [to]);
    need(a, 400, 'That person is not on the team.');
    need(canSee(access(a), s), 400, 'That person does not have access to this kind of message.');
    target = a.email;
  }
  await q('UPDATE submissions SET assigned_to = $1, updated_at = now() WHERE id = $2', [target, s.id]);
  if (target && target !== me.email) {
    await mail({ to: target, subject: 'A message was assigned to you (Shekinah admin)', tag: 'assigned',
      text: me.email + ' assigned you a ' + (s.is_private ? 'private ' : '') + areaLabel(s) + ' in the Shekinah church admin.\n\nSign in to read it and follow up:\n' + SITE + '/admin/' });
  }
  return { ok: true };
}
const areaLabel = (s) => ({ prayer: 'prayer request', visit: 'visit request', contact: 'message', bible: 'Bible study request', transfer: 'membership transfer request', newsletter: 'newsletter signup' }[areaOf(s)]);
async function reply(me, b) {
  allow(me, 'messages_manage');
  const s = await getSub(me, b.id), subject = str(b.subject, 200), text = str(b.body, 10000);
  need(s.email && EMAIL_RE.test(s.email) && s.kind !== 'newsletter', 400, 'This entry has no email address to reply to.');
  need(subject && text, 400, 'Write a subject and a message first.');
  const sent = await mail({ to: s.email, subject, text, tag: 'reply', reply_to: STAFF_INBOX });
  need(sent.ok, 502, 'The email could not be sent. Please try again.');
  const r = await wrote(`INSERT INTO replies (submission_id, sent_by, to_email, subject, body, sent_at) VALUES ($1, $2, $3, $4, $5, now())
                         RETURNING id, submission_id, sent_by, to_email, subject, body, sent_at`, [s.id, me.email, s.email, subject, text]);
  await q("UPDATE submissions SET status = 'in_progress', updated_at = now() WHERE id = $1 AND status = 'new'", [s.id]);
  return { reply: r };
}
function entry(b) {
  const e = { kind: b.kind, status: b.status || 'new', name: str(b.name), email: str(b.email, 254), phone: str(b.phone, 60), topic: str(b.topic, 200), message: str(b.message, 10000), admin_note: str(b.admin_note, 4000), is_private: b.is_private === true };
  need(KINDS.includes(e.kind), 400, 'Choose what kind of entry this is.');
  need(STATUSES.includes(e.status), 400, 'That status is not valid.');
  return e;
}
async function create(me, b) {
  allow(me, 'messages_manage');
  const e = entry(b);
  need(canSee(me, e), 403, 'You do not have access to this kind of entry.');
  const r = await wrote(`INSERT INTO submissions (kind, status, name, email, phone, topic, message, admin_note, is_private, details, added_by, created_at, updated_at, unsubscribed)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, '{}'::jsonb, $10, now(), now(), false) RETURNING ${SUB}`,
    [e.kind, e.status, e.name, e.email, e.phone, e.topic || null, e.message, e.admin_note, e.is_private, me.email]);
  return { item: r };
}
async function edit(me, b) {
  allow(me, 'messages_manage');
  const s = await getSub(me, b.id), e = entry(b);
  need(canSee(me, e), 403, 'You do not have access to this kind of entry.');
  const r = await wrote(`UPDATE submissions SET kind = $1, status = $2, name = $3, email = $4, phone = $5, topic = $6, message = $7, admin_note = $8, is_private = $9, edited_by = $10, updated_at = now()
    WHERE id = $11 RETURNING ${SUB}`, [e.kind, e.status, e.name, e.email, e.phone, e.topic || null, e.message, e.admin_note, e.is_private, me.email, s.id]);
  return { item: r };
}
async function del(me, b) {
  allow(me, 'messages_delete');
  const s = await getSub(me, b.id);
  await q('DELETE FROM welcome_log WHERE submission_id = $1', [s.id]);
  await q('DELETE FROM submissions WHERE id = $1', [s.id]); // replies go with it (foreign key)
  return { ok: true };
}
async function delMany(me, b) {
  allow(me, 'messages_delete');
  need(Array.isArray(b.ids) && b.ids.length > 0 && b.ids.length <= 1000, 400, 'Choose at least one entry to delete.');
  const want = [...new Set(b.ids.map((x) => String(x)))];
  const found = await rows(`SELECT ${SUB} FROM submissions WHERE id::text IN (SELECT jsonb_array_elements_text($1::jsonb))`, [JSON.stringify(want)]);
  const ids = found.filter((s) => canSee(me, s)).map((s) => s.id);
  need(ids.length, 404, 'Those entries were not found.');
  const list = JSON.stringify(ids.map(String));
  await q('DELETE FROM welcome_log WHERE submission_id::text IN (SELECT jsonb_array_elements_text($1::jsonb))', [list]);
  await q('DELETE FROM submissions WHERE id::text IN (SELECT jsonb_array_elements_text($1::jsonb))', [list]);
  return { ok: true, deleted: ids.map(String) };
}

// ---------- email list ----------
async function subscribers(me) {
  allow(me, 'email_list');
  return {
    subscribers: await rows(`SELECT d.*,
        COALESCE((SELECT x.name FROM submissions x WHERE lower(x.email) = lower(d.email) AND COALESCE(x.name, '') <> '' ORDER BY (x.kind = 'newsletter') DESC, x.updated_at DESC NULLS LAST LIMIT 1),
          -- no name on any form: use the team list or the member records with the same email (Jimmy, Nov 23, 2026)
          (SELECT NULLIF(a.full_name, '') FROM admins a WHERE lower(a.email) = lower(d.email)),
          (SELECT NULLIF(trim(m.first_name || ' ' || m.last_name), '') FROM members m WHERE lower(m.email) = lower(d.email) ORDER BY m.updated_at DESC NULLS LAST LIMIT 1), '') AS name,
        COALESCE((SELECT x.phone FROM submissions x WHERE lower(x.email) = lower(d.email) AND COALESCE(x.phone, '') <> '' ORDER BY (x.kind = 'newsletter') DESC, x.updated_at DESC NULLS LAST LIMIT 1),
          (SELECT NULLIF(m.phone, '') FROM members m WHERE lower(m.email) = lower(d.email) ORDER BY m.updated_at DESC NULLS LAST LIMIT 1), '') AS phone
      FROM (SELECT DISTINCT ON (lower(email)) email, unsubscribed, status, created_at FROM submissions
            WHERE kind = 'newsletter' AND email <> '' ORDER BY lower(email), unsubscribed DESC, created_at DESC) d ORDER BY created_at DESC`),
    broadcasts: await rows('SELECT id, subject, body, sent_by, recipient_count, sent_count, sent_at FROM broadcasts ORDER BY sent_at DESC'),
  };
}
async function subEdit(me, b) {
  allow(me, 'email_list');
  const email = str(b.email, 200), name = str(b.name, 120), phone = str(b.phone, 40);
  need(email, 400, 'Missing email.');
  const r = await q(`UPDATE submissions SET name = $2, phone = $3, edited_by = $4, updated_at = now()
    WHERE kind = 'newsletter' AND lower(email) = lower($1) RETURNING id`, [email, name, phone, me.email]);
  need(r.length, 404, 'That email is not on the list.');
  return { ok: true, email, name, phone };
}
async function broadcast(me, b) {
  allow(me, 'email_list');
  const subject = str(b.subject, 200), text = str(b.body, 20000);
  need(subject && text, 400, 'Write a subject and a message first.');
  if (b.test) {
    const sent = await mail({ to: me.email, subject: '[Test] ' + personalize(subject, me.name), text: personalize(text, me.name), tag: 'broadcast-test', unsub: true });
    need(sent.ok, 502, 'The test email could not be sent. Please try again.');
    return { ok: true, sent: 1, total: 1 };
  }
  need(await limit('broadcast', 3, 60), 429, 'Three emails were already sent to the list this hour. Please wait before sending another.');
  return sendToList(subject, text, me.email);
}
// Personal greeting (Jimmy, Nov 30, 2026): "Hello friend," becomes "Hello Marie," when we know the person's first name.
// {first_name} or {name} anywhere in the text works too. With no usable name the text stays as written.
export function firstName(name) {
  let f = String(name || '').trim().split(/\s+/)[0] || '';
  f = f.replace(/[^\p{L}'’-]/gu, '');
  if (f.length < 2 || f.length > 30 || /@/.test(name || '')) return '';
  if (f === f.toLowerCase() || f === f.toUpperCase()) f = f.charAt(0).toUpperCase() + f.slice(1).toLowerCase();
  return f;
}
export function personalize(text, name) {
  const f = firstName(name);
  let t = String(text || '').replace(/\{\s*(first_name|name)\s*\}/gi, f || 'friend');
  if (f) t = t.replace(/^(\s*(?:Hello|Hi|Dear|Bonjou|Alo)\s+)(?:friends?|zanmi)(\s*[,!])/i, (m, a, c) => a + f + c);
  return t;
}
async function sendToList(subject, text, by) {
  const list = (await subscribers({ perms: { email_list: true }, role: 'admin' })).subscribers.filter((s) => !s.unsubscribed && s.status !== 'archived' && EMAIL_RE.test(s.email));
  let sent = 0;
  for (const s of list) { const r = await mail({ to: s.email, subject: personalize(subject, s.name), text: personalize(text, s.name), tag: 'broadcast', unsub: true }); if (r.ok) sent++; }
  const b = await wrote('INSERT INTO broadcasts (subject, body, sent_by, recipient_count, sent_count, sent_at) VALUES ($1, $2, $3, $4, $5, now()) RETURNING *', [subject, text, by, list.length, sent], 'id');
  return { sent, total: list.length, id: b ? b.id : null };
}

// ---------- scheduled newsletters (Jimmy, Nov 23, 2026: "schedule them automatically") ----------
// The daily trigger sends every issue whose day has come (5:11 AM Central) and emails a preview two days before.
const NQ_COLS = "id, to_char(send_on, 'YYYY-MM-DD') AS send_on, subject, body, status, preview_to, preview_sent_at, sent_at, sent_count, created_by, updated_by, updated_at";
async function newsQueue(me) {
  allow(me, 'email_list');
  return { queue: await rows(`SELECT ${NQ_COLS} FROM newsletter_queue WHERE status <> 'deleted' ORDER BY send_on, id`) };
}
async function newsQueueSave(me, b) {
  allow(me, 'email_list');
  const n = b.issue && typeof b.issue === 'object' ? b.issue : {};
  const subject = str(n.subject, 200), body = str(n.body, 20000), day = dayOf(n.send_on);
  need(subject && body, 400, 'Write a subject and a message first.');
  need(day, 400, 'Choose the day it should go out.');
  if (n.id != null && n.id !== '') {
    const old = await one(`SELECT ${NQ_COLS} FROM newsletter_queue WHERE id = $1`, [idOf(n.id)]);
    need(old, 404, 'That newsletter was not found.');
    need(old.status === 'scheduled' || old.status === 'paused', 409, 'This newsletter was already sent, so it cannot be changed.');
    const st = n.status === 'paused' ? 'paused' : n.status === 'scheduled' ? 'scheduled' : old.status;
    return { issue: await wrote(`UPDATE newsletter_queue SET subject = $1, body = $2, send_on = $3::date, status = $4, updated_by = $5, updated_at = now(),
      preview_sent_at = CASE WHEN send_on = $3::date THEN preview_sent_at ELSE NULL END WHERE id = $6 RETURNING *`, [subject, body, day, st, me.email, old.id], NQ_COLS) };
  }
  return { issue: await wrote(`INSERT INTO newsletter_queue (send_on, subject, body, status, preview_to, created_by, updated_by) VALUES ($1::date, $2, $3, 'scheduled', $4, $4, $4) RETURNING *`, [day, subject, body, me.email], NQ_COLS) };
}
async function newsQueueDelete(me, b) {
  allow(me, 'email_list');
  await q("UPDATE newsletter_queue SET status = 'deleted', updated_by = $2, updated_at = now() WHERE id = $1 AND status IN ('scheduled', 'paused')", [idOf(b.id), me.email]);
  return { ok: true };
}
async function newsQueueRun() {
  const today = (await one("SELECT to_char((now() AT TIME ZONE 'America/Chicago')::date, 'YYYY-MM-DD') AS d")).d;
  let previews = 0, sent = 0;
  // Preview to whoever scheduled it, two days ahead, so there is time to fix or pause it.
  for (const n of await rows(`SELECT ${NQ_COLS} FROM newsletter_queue WHERE status = 'scheduled' AND preview_sent_at IS NULL AND send_on <= $1::date + 2 AND send_on > $1::date`, [today])) {
    const to = EMAIL_RE.test(n.preview_to || '') ? n.preview_to : 'info@shekinahsda.org';
    const r = await mail({ to, subject: '[Preview, goes out ' + n.send_on + '] ' + n.subject, text: n.body, tag: 'broadcast-test', unsub: true });
    if (r.ok) { await q('UPDATE newsletter_queue SET preview_sent_at = now() WHERE id = $1', [n.id]); previews++; }
  }
  // Claim each due issue before sending so a second run can never send it twice.
  for (const n of await rows(`SELECT ${NQ_COLS} FROM newsletter_queue WHERE status = 'scheduled' AND send_on <= $1::date ORDER BY send_on, id LIMIT 2`, [today])) {
    const got = await wrote("UPDATE newsletter_queue SET status = 'sending', updated_at = now() WHERE id = $1 AND status = 'scheduled' RETURNING *", [n.id], 'id');
    if (!got) continue;
    const r = await sendToList(n.subject, n.body, 'Scheduled by ' + (n.created_by || 'the team'));
    await q("UPDATE newsletter_queue SET status = 'sent', sent_at = now(), sent_count = $2, broadcast_id = $3, updated_at = now() WHERE id = $1", [n.id, r.sent, r.id]);
    sent++;
  }
  return { previews, sent };
}

// ---------- website content ----------
const CONTENT_KEYS = ['announcement', 'sermons', 'ministries', 'posts'];
const POST_KEEP = ['slug', 'seoTitle', 'metaDesc', 'keywords', 'lang']; // fields the admin editor does not send
async function contentRows() { return rows('SELECT key, value, updated_by, updated_at FROM site_content ORDER BY key'); }
async function contentSave(me, b) {
  allow(me, 'site_edit');
  const key = str(b.key, 40);
  let value = b.value;
  need(CONTENT_KEYS.includes(key), 400, 'That section cannot be saved here.');
  need(value && typeof value === 'object' && Array.isArray(value) === (key !== 'announcement'), 400, 'That content is not in the right shape.');
  if (key === 'posts') {
    // Keep the search fields (slug, SEO title and so on) that the editor form leaves out.
    const old = {};
    const cur = await one("SELECT value FROM site_content WHERE key = 'posts'");
    let defs = [];
    try { const r = await fetch(SITE + '/content-defaults.json', { signal: AbortSignal.timeout(8000) }); if (r.ok) defs = (await r.json()).posts || []; } catch {}
    for (const p of [...defs, ...((cur && cur.value) || [])]) if (p && p.id) old[p.id] = { ...(old[p.id] || {}), ...p };
    value = value.filter((p) => p && typeof p === 'object').map((p) => { const o = old[p.id] || {}, out = { ...p }; for (const k of POST_KEEP) if (out[k] === undefined && o[k] !== undefined) out[k] = o[k]; return out; });
  }
  await q(`INSERT INTO site_content (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [key, JSON.stringify(value), me.email]);
  return { ok: true };
}
async function publicContent() {
  const out = {};
  for (const r of await contentRows()) out[r.key] = r.value;
  return out;
}

// ---------- team ----------
async function team(me) {
  const all = await rows('SELECT email, full_name, role, title, perms, can_see_private, last_login, added_by, suspended_at FROM admins ORDER BY created_at, email');
  const people = all.filter((a) => a.added_by !== 'automation');
  if (!me.perms.team_manage) return { me: me.email, admins: people.filter((a) => !a.suspended_at).map((a) => ({ email: a.email, full_name: a.full_name || '', role: access(a).role })) }; // just enough for the assign menu
  return {
    me: me.email,
    titles: Object.entries(TITLES).map(([id, t]) => ({ id, label: t.label, perms: t.perms, areas: t.areas })),
    perm_list: PERMS, area_list: AREAS,
    admins: people.map((a) => { const x = access(a); return { email: a.email, full_name: a.full_name || '', role: x.role, title: x.title, perms: x.perms, areas: x.areas, can_see_private: x.can_see_private, last_login: a.last_login, custom: !!a.perms, suspended: !!a.suspended_at, suspended_at: a.suspended_at }; }),
  };
}
// Accepts the old shape {email, role, can_see_private} and the new one {email, title, can_see_private, perms, areas}.
function teamInput(b) {
  const title = TITLES[b.title] ? b.title : TITLES[b.role] ? b.role : null;
  need(title, 400, 'Choose a role for this person.');
  let perms = null;
  if (title !== 'admin' && (b.perms || b.areas)) {
    perms = {};
    for (const p of PERMS) if (b.perms && typeof b.perms[p] === 'boolean' && b.perms[p] !== TITLES[title].perms[p]) perms[p] = b.perms[p];
    if (Array.isArray(b.areas)) { const a = AREAS.filter((x) => b.areas.includes(x)); if (a.join() !== AREAS.filter((x) => TITLES[title].areas.includes(x)).join()) perms.areas = a; }
    if (!Object.keys(perms).length) perms = null;
  }
  return { title, role: TITLES[title].role, perms, priv: b.can_see_private === true };
}
const adminCount = async (except) => Number((await q("SELECT count(*) AS n FROM admins WHERE coalesce(title, role) = 'admin' AND suspended_at IS NULL AND email <> $1", [except]))[0].n);
async function teamAdd(me, b) {
  allow(me, 'team_manage');
  const email = lower(b.email), t = teamInput(b), name = str(b.full_name, 80);
  need(name.length >= 2, 400, "Please enter the person's full name.");
  need(EMAIL_RE.test(email), 400, 'Please enter a valid email address.');
  need(!(await one('SELECT 1 AS x FROM admins WHERE lower(email) = $1', [email])), 400, 'That person is already on the team.');
  await q('INSERT INTO admins (email, added_by, created_at, role, title, perms, can_see_private, full_name) VALUES ($1, $2, now(), $3, $4, $5::jsonb, $6, $7)', [email, me.email, t.role, t.title, t.perms ? JSON.stringify(t.perms) : null, t.priv, name]);
  const inv = inviteMail({ label: TITLES[t.title].label, title: t.title, custom: !!t.perms, name });
  await mail({ to: email, subject: inv.subject, text: inv.text, html: inv.html, noreply: true, tag: 'team-invite' });
  return team(me);
}
async function teamUpdate(me, b) {
  allow(me, 'team_manage');
  const email = lower(b.email), t = teamInput(b);
  const a = await one('SELECT email FROM admins WHERE lower(email) = $1', [email]);
  need(a, 404, 'That person is not on the team.');
  need(a.email !== me.email, 400, 'You cannot change your own access. Ask another admin.');
  if (t.title !== 'admin') need((await adminCount(a.email)) > 0, 400, 'There must be at least one admin.');
  await q('UPDATE admins SET role = $1, title = $2, perms = $3::jsonb, can_see_private = $4 WHERE email = $5', [t.role, t.title, t.perms ? JSON.stringify(t.perms) : null, t.priv, a.email]);
  return team(me);
}
async function teamName(me, b) {
  const email = lower(b.email), name = str(b.full_name, 80);
  if (email !== lower(me.email)) allow(me, 'team_manage'); // anyone can fix their own name
  need(name.length >= 2, 400, "Please enter the person's full name.");
  const a = await one('SELECT email FROM admins WHERE lower(email) = $1', [email]);
  need(a, 404, 'That person is not on the team.');
  await q('UPDATE admins SET full_name = $1 WHERE email = $2', [name, a.email]);
  return team(me);
}
async function teamSuspend(me, b) {
  allow(me, 'team_manage');
  const a = await one('SELECT email FROM admins WHERE lower(email) = $1', [lower(b.email)]);
  need(a, 404, 'That person is not on the team.');
  need(a.email !== me.email, 400, 'You cannot suspend yourself.');
  if (b.suspended === true) {
    need((await adminCount(a.email)) > 0, 400, 'There must be at least one admin.');
    await q('UPDATE admins SET suspended_at = coalesce(suspended_at, now()) WHERE email = $1', [a.email]);
    await q('DELETE FROM admin_sessions WHERE email = $1', [a.email]); // signed out right away
    await q('DELETE FROM admin_codes WHERE email = $1', [a.email]);
  } else await q('UPDATE admins SET suspended_at = NULL WHERE email = $1', [a.email]);
  return team(me);
}
async function teamRemove(me, b) {
  allow(me, 'team_manage');
  const a = await one('SELECT email FROM admins WHERE lower(email) = $1', [lower(b.email)]);
  need(a, 404, 'That person is not on the team.');
  need(a.email !== me.email, 400, 'You cannot remove yourself.');
  need((await adminCount(a.email)) > 0, 400, 'There must be at least one admin.');
  await q('UPDATE submissions SET assigned_to = NULL WHERE assigned_to = $1', [a.email]);
  await q('DELETE FROM admin_codes WHERE email = $1', [a.email]);
  await q('DELETE FROM admins WHERE email = $1', [a.email]); // sessions go with it (foreign key)
  return team(me);
}

// ---------- members ----------
const M_STATUSES = ['Member', 'Baptized member', 'Regular attender', 'Visitor', 'Inactive', 'Transferred out', 'Donor']; // Donor: a former member who still gives (Jimmy, Nov 27, 2026)
const M_TEXT = ['first_name', 'last_name', 'email', 'phone', 'address', 'city', 'state', 'zip', 'household', 'notes', 'title']; // title: Pastor, Elder, Deacon... (Nov 27, 2026)
const M_N = M_TEXT.length;
const M_DATES = ['birthday', 'member_since', 'baptism_date'];
const M_COLS = ['id', ...M_TEXT, ...M_DATES.map((d) => `to_char(${d}, 'YYYY-MM-DD') AS ${d}`), 'status', 'updated_at', 'updated_by'].join(', ');
async function members(me) {
  allow(me, 'members_view');
  return { members: await rows(`SELECT ${M_COLS} FROM members ORDER BY lower(last_name), lower(first_name), id`), statuses: M_STATUSES, role: me.role,
    can_edit: me.perms.members_edit, can_delete: me.perms.members_delete };
}
// Paged list for large member lists (Jimmy, Nov 27, 2026: plan for 100,000 contacts). Search, filters, counts and birthdays run in the database.
const M_TODAY = "(now() AT TIME ZONE 'America/Chicago')::date";
const M_NEXTB = `(CASE WHEN birthday IS NULL THEN NULL ELSE (SELECT CASE WHEN x < ${M_TODAY} THEN (birthday + make_interval(years => extract(year FROM ${M_TODAY})::int + 1 - extract(year FROM birthday)::int))::date ELSE x END
  FROM (SELECT (birthday + make_interval(years => extract(year FROM ${M_TODAY})::int - extract(year FROM birthday)::int))::date AS x) y) - ${M_TODAY} END)`;
const M_DUPC = `trim(members.first_name) <> '' AND lower(trim(d.first_name)) = lower(trim(members.first_name)) AND (
    (trim(members.last_name) <> '' AND lower(trim(d.last_name)) = lower(trim(members.last_name)))
    OR (coalesce(members.email, '') <> '' AND lower(d.email) = lower(members.email))
    OR (length(regexp_replace(coalesce(members.phone, ''), '\\D', '', 'g')) >= 10 AND right(regexp_replace(coalesce(d.phone, ''), '\\D', '', 'g'), 10) = right(regexp_replace(members.phone, '\\D', '', 'g'), 10)))`;
const M_FILTERS = {
  mem: "status IN ('Member', 'Baptized member')", bap: "(status = 'Baptized member' OR baptism_date IS NOT NULL)", reg: "status = 'Regular attender'",
  vis: "status = 'Visitor'", don: "status = 'Donor'", ina: "status IN ('Inactive', 'Transferred out')", bday: `${M_NEXTB} <= 30`,
  // Missing contact details, shown beside the birthdays so the team knows who to ask (Nov 28, 2026)
  // Each person is counted once for contact: phone only, email only, or neither (Jimmy, Nov 29, 2026: the overlapping counts were confusing).
  nophone: "coalesce(phone, '') = '' AND coalesce(email, '') <> ''", noemail: "coalesce(email, '') = '' AND coalesce(phone, '') <> ''", nobday: 'birthday IS NULL', noaddr: "coalesce(address, '') = ''",
  // More checks and possible duplicates (Jimmy, Nov 29, 2026). A duplicate needs the same first name plus the same last name, email or phone,
  // because families share a phone and email (children use a parent's on the update form).
  nolast: "coalesce(trim(last_name), '') = ''", noreach: "coalesce(phone, '') = '' AND coalesce(email, '') = ''",
  dup: `EXISTS (SELECT 1 FROM members d WHERE d.id <> members.id AND ${M_DUPC})`,
};
// Possible duplicates are shown in groups so each group can be merged with one click (Nov 29, 2026)
const M_DUPGRP = `(SELECT min(d.id) FROM members d WHERE d.id = members.id OR (${M_DUPC}))`;
const M_SORTS = { name: 'lower(last_name), lower(first_name), id', recent: 'updated_at DESC NULLS LAST, id DESC', status: 'status, lower(last_name), lower(first_name), id', birthday: `${M_NEXTB} NULLS LAST, lower(last_name), id` };
async function memberList(me, b) {
  allow(me, 'members_view');
  const per = [25, 50, 100, 200, 1000].includes(+b.per) ? +b.per : 100;
  const page = Math.max(1, Math.min(100000, parseInt(b.page, 10) || 1));
  const text = str(b.q, 120).trim().toLowerCase();
  const digits = text.replace(/\D/g, '');
  const where = [], params = [];
  if (text) {
    params.push('%' + text.replace(/[\\%_]/g, (c) => '\\' + c) + '%');
    const n = params.length;
    let w = `(lower(first_name || ' ' || last_name) LIKE $${n} OR lower(last_name || ' ' || first_name) LIKE $${n} OR lower(email) LIKE $${n} OR lower(household) LIKE $${n} OR lower(city) LIKE $${n}`;
    if (digits.length >= 3) { params.push('%' + digits + '%'); w += ` OR regexp_replace(phone, '\\D', '', 'g') LIKE $${params.length}`; }
    where.push(w + ')');
  }
  if (M_STATUSES.includes(b.status)) { params.push(b.status); where.push(`status = $${params.length}`); }
  // Birthdays show one calendar month at a time, this month unless the team picks another (Jimmy, Nov 28, 2026)
  const curM = (await one(`SELECT extract(month FROM ${M_TODAY})::int AS m`)).m;
  const bm = Math.min(12, Math.max(1, parseInt(b.bmonth, 10) || curM));
  const BM = `(birthday IS NOT NULL AND extract(month FROM birthday)::int = ${bm})`;
  const F = { ...M_FILTERS, bday: BM };
  if (F[b.filter]) where.push(F[b.filter]);
  const W = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const isDup = b.filter === 'dup', order = isDup ? 'dup_group, id' : (M_SORTS[b.sort] || M_SORTS.name);
  const [list, tot, counts, bdays] = await Promise.all([
    rows(`SELECT ${M_COLS}, ${M_NEXTB} AS bday_in${isDup ? `, ${M_DUPGRP} AS dup_group` : ''} FROM members ${W} ORDER BY ${order} LIMIT ${per} OFFSET ${(page - 1) * per}`, params),
    one(`SELECT count(*)::int AS n FROM members ${W}`, params),
    one(`SELECT count(*)::int AS "all", ${Object.entries(F).map(([k, f]) => `count(*) FILTER (WHERE ${f})::int AS ${k}`).join(', ')},
      coalesce((SELECT json_object_agg(status, n) FROM (SELECT status, count(*)::int AS n FROM members GROUP BY status) s), '{}'::json) AS by_status FROM members`),
    b.page > 1 ? [] : rows(`SELECT id, first_name, last_name, phone, to_char(birthday, 'YYYY-MM-DD') AS birthday, extract(day FROM birthday)::int AS bday_day,
      ((birthday + make_interval(years => extract(year FROM ${M_TODAY})::int - extract(year FROM birthday)::int))::date - ${M_TODAY}) AS bday_in
      FROM members WHERE ${BM} ORDER BY extract(day FROM birthday), lower(last_name), lower(first_name) LIMIT 200`),
  ]);
  return { members: list, total: tot ? tot.n : 0, page, per, counts, birthdays: bdays, bmonth: bm, bmonth_now: curM, statuses: M_STATUSES, role: me.role,
    can_edit: me.perms.members_edit, can_delete: me.perms.members_delete };
}
// Import check: which people on a list are already in Members (same email, phone or full name).
async function memberFind(me, b) {
  allow(me, 'members_view');
  const list = (Array.isArray(b.people) ? b.people.slice(0, 1000) : []).map((p, i) => ({ i, e: str(p && p.email, 200).trim().toLowerCase(),
    p: str(p && p.phone, 60).replace(/\D/g, '').slice(-10), n: (str(p && p.first_name, 120) + ' ' + str(p && p.last_name, 120)).trim().toLowerCase() }));
  if (!list.length) return { found: [] };
  const r = await rows(`SELECT y.i, (SELECT first_name || ' ' || last_name FROM members m WHERE (y.e <> '' AND lower(m.email) = y.e)
      OR (length(y.p) >= 7 AND right(regexp_replace(m.phone, '\\D', '', 'g'), 10) = y.p) OR (length(y.n) > 2 AND lower(trim(m.first_name || ' ' || m.last_name)) = y.n) LIMIT 1) AS name
    FROM jsonb_to_recordset($1::jsonb) AS y(i int, e text, p text, n text)`, [JSON.stringify(list)]);
  return { found: r.filter((x) => x.name).map((x) => ({ i: x.i, name: x.name })) };
}
async function memberSave(me, b) {
  allow(me, 'members_edit');
  const m = b.member && typeof b.member === 'object' ? b.member : {};
  const v = M_TEXT.map((k) => str(m[k], k === 'notes' ? 4000 : k === 'title' ? 40 : 300));
  const d = M_DATES.map((k) => (/^\d{4}-\d{2}-\d{2}$/.test(String(m[k] || '')) ? String(m[k]) : null));
  const status = M_STATUSES.includes(m.status) ? m.status : 'Member';
  need(v[0], 400, 'Please add a first name.');
  const params = [...v, ...d, status, me.email];
  let row;
  if (m.id != null && m.id !== '') {
    row = await wrote(`UPDATE members SET ${M_TEXT.map((k, i) => `${k} = $${i + 1}`).join(', ')}, ${M_DATES.map((k, i) => `${k} = $${i + M_N + 1}::date`).join(', ')}, status = $${M_N + 4}, updated_by = $${M_N + 5}, updated_at = now()
      WHERE id = $${M_N + 6} RETURNING *`, [...params, idOf(m.id)], M_COLS);
    need(row, 404, 'That member was not found.');
  } else {
    row = await wrote(`INSERT INTO members (${[...M_TEXT, ...M_DATES].join(', ')}, status, updated_by)
      VALUES (${M_TEXT.map((_, i) => '$' + (i + 1)).join(', ')}, ${M_DATES.map((_, i) => `$${i + M_N + 1}::date`).join(', ')}, $${M_N + 4}, $${M_N + 5}) RETURNING *`, params, M_COLS);
  }
  return { member: row };
}
// ---- import a list (Jimmy, Nov 22, 2026): a photo or a handwritten list is read by Claude, a CSV or Excel file in the browser.
// Nothing is saved here: the admin shows a preview, the person fixes it, then /members/import saves the rows they kept.
// Claude is reached through Neon AI Gateway when the function has it (Neon puts the token in by itself, no key to add,
// paid from the Neon AI credits). Falls back to an ANTHROPIC_API_KEY if one was added.
function aiReady() { return !!((process.env.NEON_AI_GATEWAY_TOKEN && process.env.NEON_AI_GATEWAY_BASE_URL) || process.env.ANTHROPIC_API_KEY); }
function aiFetch(body) {
  const gw = process.env.NEON_AI_GATEWAY_TOKEN && process.env.NEON_AI_GATEWAY_BASE_URL;
  const url = gw ? process.env.NEON_AI_GATEWAY_BASE_URL.replace(/\/+$/, '') + '/anthropic/v1/messages' : 'https://api.anthropic.com/v1/messages';
  const auth = gw ? { authorization: 'Bearer ' + process.env.NEON_AI_GATEWAY_TOKEN } : { 'x-api-key': process.env.ANTHROPIC_API_KEY || '' };
  return fetch(url, { method: 'POST', headers: { ...auth, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
}
const AI_MODEL = process.env.AI_MODEL || 'claude-sonnet-5-5';
const READ_PROMPT = `This is a photo or scan of a church member or contact list (it may be handwritten). Read every person on it.
Return ONLY a JSON array, no other words. One object per person with these keys (use "" when not on the list):
first_name, last_name, phone, email, address, city, state, zip, birthday (YYYY-MM-DD only if a full date is written, else ""), household, notes,
unsure (true when any part was hard to read, else false).
Copy what is written; do not invent anything. Put a family or household name in household. Put anything else written about the person in notes.
If the image is not a list of people, return [].`;
async function memberRead(me, b) {
  allow(me, 'members_edit');
  need(aiReady(), 503, 'Reading photos is not turned on yet. Neon AI Gateway needs to be on for this branch. CSV and Excel files work now.');
  const type = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(b.media_type) ? b.media_type : null;
  const data = typeof b.data === 'string' ? b.data.replace(/^data:[^,]+,/, '') : '';
  need(type && data.length > 100 && data.length < 5500000 && /^[A-Za-z0-9+/=\s]+$/.test(data.slice(0, 2000)), 400, 'Please choose a photo (JPG or PNG).');
  if (!(await limit('read-list:' + me.email, 40, 60))) throw new Fail(429, 'That is a lot of photos for one hour. Please wait a bit and try again.');
  // Jan 1, 2027: moved to the members function and Neon AI Gateway; Haiku keeps the cost low.
  const r = await aiFetch({ model: process.env.LIST_AI_MODEL || 'claude-haiku-5-5', max_tokens: 8000, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: type, data } }, { type: 'text', text: READ_PROMPT }] }] });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.log('read list failed', r.status, JSON.stringify(j).slice(0, 300)); throw new Fail(502, 'The photo could not be read right now' + (r.status === 400 && /credit/i.test(JSON.stringify(j)) ? ' (the AI account is out of credit)' : '') + '. Please try again.'); }
  const text = (j.content || []).map((c) => c.text || '').join('');
  let list = [];
  try { list = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  return { people: list.slice(0, 300).map((p) => { const o = {}; for (const k of M_TEXT) o[k] = str(p && p[k], k === 'notes' ? 1000 : 200); o.birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(p && p.birthday)) ? p.birthday : ''; o.unsure = !!(p && p.unsure); return o; }).filter((o) => o.first_name || o.last_name) };
}
async function memberImport(me, b) {
  allow(me, 'members_edit');
  const list = Array.isArray(b.members) ? b.members.slice(0, 1000) : [];
  need(list.length, 400, 'There is no one to add.');
  const status = M_STATUSES.includes(b.status) ? b.status : 'Member';
  const clean = list.map((m) => { const o = { status: M_STATUSES.includes(m && m.status) ? m.status : status, updated_by: me.email };
    for (const k of M_TEXT) o[k] = str(m && m[k], k === 'notes' ? 4000 : 300);
    for (const k of M_DATES) o[k] = /^\d{4}-\d{2}-\d{2}$/.test(String(m && m[k] || '')) && !isNaN(Date.parse(m[k])) ? m[k] : null;
    if (!o.first_name && o.last_name) { o.first_name = o.last_name; o.last_name = ''; }
    return o; }).filter((o) => o.first_name);
  need(clean.length, 400, 'Each person needs at least a first name.');
  const cols = [...M_TEXT, ...M_DATES, 'status', 'updated_by'];
  const r = await q(`WITH x AS (INSERT INTO members (${cols.join(', ')}) SELECT ${cols.join(', ')} FROM jsonb_to_recordset($1::jsonb) AS y(${M_TEXT.map((k) => k + ' text').join(', ')}, ${M_DATES.map((k) => k + ' date').join(', ')}, status text, updated_by text) RETURNING *)
    SELECT coalesce(json_agg(t), '[]'::json) AS j FROM (SELECT ${M_COLS} FROM x) t`, [JSON.stringify(clean)]);
  const added = r[0] ? (typeof r[0].j === 'string' ? JSON.parse(r[0].j) : r[0].j) : [];
  return { added: added.length, members: added };
}
// ---- member update form (Jimmy, Nov 28, 2026): shekinahsda.org/update, no login. People send their own contact details
// and their household; nothing changes in Members until someone on the team approves it under Members > To review.
const U_PHONE = (s) => { const d = str(s, 40).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : str(s, 40); };
const U_BDAY = (s) => { s = str(s, 10); if (/^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s))) return s; const m = /^(\d{1,2})-(\d{1,2})$/.exec(s); if (!m) return ''; const v = `2000-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; return isNaN(Date.parse(v)) ? '' : v; };
const U_CONNECT = { member: 'Member', attending: 'Regular attender', visiting: 'Visitor' };
async function updatePublic(req) {
  const b = await body(req);
  if (b && str(b.website, 100)) return { ok: true }; // hidden field: robots fill it, people do not
  // Whole families and a full church on one Wi-Fi share an address (Nov 28, 2026: 10 an hour blocked people), so allow 150 an hour.
  need(await limit('update-ip:' + ip(req), 150, 60), 429, 'Please wait a few minutes and try again.');
  const people = (Array.isArray(b && b.people) ? b.people : []).slice(0, 12).map((p) => ({
    first_name: str(p && p.first_name, 80), last_name: str(p && p.last_name, 80), phone: U_PHONE(p && p.phone),
    email: str(p && p.email, 200).toLowerCase(), birthday: U_BDAY(p && p.birthday) })).filter((p) => p.first_name || p.last_name);
  need(people.length && people[0].first_name && people[0].last_name, 400, 'Please add your first and last name.');
  need(people[0].email || people[0].phone, 400, 'Please add your phone number or email so we can reach you.');
  for (const p of people) need(!p.email || EMAIL_RE.test(p.email), 400, `Please check the email for ${p.first_name || 'each person'}.`);
  const data = { people, address: str(b.address, 200), city: str(b.city, 80), state: str(b.state, 40), zip: str(b.zip, 20),
    connected: U_CONNECT[b.connected] ? b.connected : '', note: str(b.note, 600) };
  await q('INSERT INTO member_updates (data) VALUES ($1::jsonb)', [JSON.stringify(data)]);
  return { ok: true };
}
// A phone or email counts as the same person only when the first name matches too: families often share one phone.
async function updateMatch(people) {
  const list = people.map((p, i) => ({ i, e: p.email || '', p: String(p.phone || '').replace(/\D/g, '').slice(-10), f: String(p.first_name || '').trim().toLowerCase(), n: `${p.first_name} ${p.last_name}`.trim().toLowerCase() }));
  const E = "(y.e <> '' AND lower(m.email) = y.e AND lower(trim(m.first_name)) = y.f)", P = "(length(y.p) = 10 AND right(regexp_replace(m.phone, '\\D', '', 'g'), 10) = y.p AND lower(trim(m.first_name)) = y.f)";
  const r = await rows(`SELECT y.i, m.id, m.first_name, m.last_name, m.status, m.household, (CASE WHEN ${E} THEN 'email' WHEN ${P} THEN 'phone' ELSE 'name' END) AS how
    FROM jsonb_to_recordset($1::jsonb) AS y(i int, e text, p text, f text, n text)
    JOIN LATERAL (SELECT * FROM members m WHERE ${E} OR ${P} OR (length(y.n) > 3 AND lower(trim(m.first_name || ' ' || m.last_name)) = y.n)
      ORDER BY ${E} DESC, ${P} DESC, m.id LIMIT 1) m ON true`, [JSON.stringify(list)]);
  const by = {}; for (const x of r) by[x.i] = x; return by;
}
async function updatesList(me) {
  allow(me, 'members_view');
  const list = await rows("SELECT id, data, created_at FROM member_updates WHERE status = 'new' ORDER BY created_at, id LIMIT 50");
  for (const u of list) {
    const d = typeof u.data === 'string' ? JSON.parse(u.data) : u.data; u.data = d;
    const by = await updateMatch(d.people || []);
    d.people.forEach((p, i) => { const m = by[i]; p.match = m ? { id: m.id, name: `${m.first_name} ${m.last_name}`.trim(), status: m.status, household: m.household, how: m.how } : null; });
  }
  return { updates: list, can_edit: !!me.perms.members_edit };
}
async function updatesApprove(me, b) {
  allow(me, 'members_edit');
  const u = await one("SELECT id, data FROM member_updates WHERE id = $1 AND status = 'new'", [Number(b && b.id) || 0]);
  need(u, 404, 'That answer was already handled.');
  const d = typeof u.data === 'string' ? JSON.parse(u.data) : u.data, people = d.people || [];
  const status = M_STATUSES.includes(b.status) ? b.status : (U_CONNECT[d.connected] || 'Member');
  const by = await updateMatch(people);
  const pick = Array.isArray(b.people) ? b.people : [];
  const act = people.map((p, i) => { const c = pick.find((x) => x && x.i === i) || {}; const a = ['update', 'new', 'skip'].includes(c.action) ? c.action : (by[i] ? 'update' : 'new');
    return { p, a: a === 'update' && !by[i] ? 'new' : a, m: by[i] }; });
  const kept = act.filter((x) => x.a !== 'skip');
  let hh = (kept.find((x) => x.a === 'update' && x.m.household) || {}).m;
  hh = hh ? hh.household : (kept.length > 1 && people[0].last_name ? `${people[0].last_name} family` : '');
  const ids = [], note = `Sent their own details with the update form on ${new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' })}.`;
  const said = d.note ? `Their note: ${d.note}` : '';
  for (const x of kept) {
    const v = { ...x.p, address: d.address, city: d.city, state: d.state, zip: d.zip }, mine = x.p === people[0] ? said : '';
    if (x.a === 'update') {
      const r = await wrote(`UPDATE members SET first_name = CASE WHEN first_name = '' THEN $2 ELSE first_name END, last_name = CASE WHEN last_name = '' THEN $3 ELSE last_name END, phone = coalesce(nullif($4, ''), phone),
          email = coalesce(nullif($5, ''), email), address = coalesce(nullif($6, ''), address), city = coalesce(nullif($7, ''), city), state = coalesce(nullif($8, ''), state), zip = coalesce(nullif($9, ''), zip),
          birthday = coalesce($10::date, birthday), household = CASE WHEN household = '' THEN $11 ELSE household END, updated_by = $12, updated_at = now(),
          notes = CASE WHEN $13 = '' THEN notes ELSE trim(notes || E'\n' || $13) END WHERE id = $1 RETURNING id`,
        [x.m.id, v.first_name, v.last_name, v.phone, v.email, v.address, v.city, v.state, v.zip, v.birthday || null, hh, me.email, mine]);
      if (r) ids.push(r.id);
    } else {
      const r = await wrote(`INSERT INTO members (first_name, last_name, phone, email, address, city, state, zip, birthday, household, notes, status, updated_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, $11, $12, $13) RETURNING id`,
        [v.first_name || v.last_name, v.first_name ? v.last_name : '', v.phone, v.email, v.address, v.city, v.state, v.zip, v.birthday || null, hh, mine ? note + ' ' + mine : note, status, me.email]);
      ids.push(r.id);
    }
  }
  await q("UPDATE member_updates SET status = 'approved', reviewed_by = $2, reviewed_at = now(), result = $3::jsonb WHERE id = $1", [u.id, me.email, JSON.stringify({ member_ids: ids, household: hh })]);
  return { ok: true, saved: ids.length, household: hh };
}
async function updatesDismiss(me, b) {
  allow(me, 'members_edit');
  await q("UPDATE member_updates SET status = 'dismissed', reviewed_by = $2, reviewed_at = now() WHERE id = $1 AND status = 'new'", [Number(b && b.id) || 0, me.email]);
  return { ok: true };
}
// ---- possible households (Jimmy, Nov 27, 2026): people at the same address, or with the same last name and no household yet.
// The team answers Yes (one household name for all) or No (remembered, asked again only if the group changes).
const M_ADDR = "lower(regexp_replace(address || ' ' || zip, '[^a-zA-Z0-9]', '', 'g'))";
async function householdSuggest(me) {
  allow(me, 'members_view');
  const groups = await rows(`WITH a AS (
      SELECT 'addr' AS kind, ${M_ADDR} AS k, array_agg(id ORDER BY id) AS ids FROM members WHERE trim(address) <> ''
      GROUP BY ${M_ADDR} HAVING count(*) > 1 AND NOT (min(household) = max(household) AND min(household) <> '')),
    n AS (
      SELECT 'name' AS kind, lower(trim(last_name)) AS k, array_agg(id ORDER BY id) AS ids FROM members m
      WHERE trim(last_name) <> '' AND household = '' AND length(trim(last_name)) > 2
        AND NOT EXISTS (SELECT 1 FROM a WHERE m.id = ANY(a.ids))
      GROUP BY lower(trim(last_name)) HAVING count(*) > 1 AND count(DISTINCT CASE WHEN trim(address) = '' THEN NULL ELSE ${M_ADDR} END) <= 1),
    g AS (SELECT kind, k, ids, kind || ':' || array_to_string(ids, ',') AS key FROM a UNION ALL SELECT kind, k, ids, kind || ':' || array_to_string(ids, ',') FROM n)
    SELECT g.kind, g.key, (SELECT json_agg(json_build_object('id', m.id, 'name', trim(m.title || ' ' || m.first_name || ' ' || m.last_name), 'last_name', m.last_name,
        'address', trim(concat_ws(', ', nullif(m.address, ''), nullif(m.city, ''), nullif(m.state, ''), nullif(m.zip, ''))), 'household', m.household, 'status', m.status) ORDER BY m.id)
      FROM members m WHERE m.id = ANY(g.ids)) AS people
    FROM g WHERE NOT EXISTS (SELECT 1 FROM member_household_skips s WHERE s.key = g.key)
    ORDER BY (g.kind = 'addr') DESC, cardinality(g.ids) DESC LIMIT 25`);
  return { groups };
}
async function householdAnswer(me, b) {
  allow(me, 'members_edit');
  const key = str(b.key, 4000);
  need(/^(addr|name):[0-9,]+$/.test(key), 400, 'That suggestion is not valid any more. Please refresh.');
  if (b.same !== true) { await q('INSERT INTO member_household_skips (key, by) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [key, me.email]); return { ok: true }; }
  const name = str(b.household, 120).trim();
  need(name, 400, 'Please give the household a name.');
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(idOf).filter(Boolean).slice(0, 50);
  need(ids.length > 1, 400, 'Pick at least two people.');
  const r = await q('UPDATE members SET household = $1, updated_by = $2, updated_at = now() WHERE id = ANY($3::int[]) RETURNING id', [name, me.email, '{' + ids.join(',') + '}']);
  return { ok: true, updated: r.length };
}
// One click merge (Jimmy, Nov 29, 2026): keep the most complete record, fill its empty fields from the others,
// join their notes, move any mailed cards over, then delete the extra records.
async function memberMerge(me, b) {
  allow(me, 'members_delete');
  const ids = [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map((x) => parseInt(x, 10)).filter((x) => x > 0))].slice(0, 10);
  need(ids.length > 1, 400, 'Pick at least two records to merge.');
  const F = [...M_TEXT, ...M_DATES].filter((k) => k !== 'notes');
  const list = await rows(`SELECT id, ${M_TEXT.join(', ')}, ${M_DATES.map((d) => `to_char(${d}, 'YYYY-MM-DD') AS ${d}`).join(', ')}, status FROM members WHERE id = ANY($1::int[])`, ['{' + ids.join(',') + '}']);
  need(list.length > 1, 404, 'Those records were already merged or deleted. Refresh the list.');
  const has = (x, k) => x[k] != null && String(x[k]).trim() !== '';
  list.sort((a, c) => F.filter((k) => has(c, k)).length - F.filter((k) => has(a, k)).length || a.id - c.id);
  const keep = list[0], rest = list.slice(1), v = {};
  for (const k of F) { const src = has(keep, k) ? keep : rest.find((x) => has(x, k)); v[k] = src ? src[k] : (M_DATES.includes(k) ? null : ''); }
  const notes = [...new Set(list.map((x) => String(x.notes || '').trim()).filter(Boolean))];
  notes.push(`Merged ${rest.length + 1} records into one on ${new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' })}.`);
  const sets = F.map((k, i) => `${k} = $${i + 2}${M_DATES.includes(k) ? '::date' : ''}`).join(', ');
  await wrote(`UPDATE members SET ${sets}, notes = $${F.length + 2}, updated_by = $${F.length + 3}, updated_at = now() WHERE id = $1 RETURNING id`,
    [keep.id, ...F.map((k) => v[k]), notes.join('\n'), me.email]);
  const gone = '{' + rest.map((x) => x.id).join(',') + '}';
  await q('UPDATE lob_mail l SET member_id = $1 WHERE member_id = ANY($2::int[]) AND NOT EXISTS (SELECT 1 FROM lob_mail k WHERE k.member_id = $1 AND k.card = l.card AND k.period = l.period)', [keep.id, gone]);
  await q('DELETE FROM members WHERE id = ANY($1::int[])', [gone]);
  return { ok: true, kept: keep.id, name: `${v.first_name} ${v.last_name}`.trim(), removed: rest.length };
}
async function memberDelete(me, b) {
  allow(me, 'members_delete');
  await q('DELETE FROM members WHERE id = $1', [idOf(b.id)]);
  return { ok: true };
}

// ---------- calendar (church events and tasks, inside the admin only) ----------
const CAL_KINDS = ['Worship', 'Youth', 'Outreach', 'Meeting', 'Fellowship', 'Health', 'Project', 'Other'];
const CAL_COLORS = ['blue', 'navy', 'purple', 'pink', 'red', 'orange', 'gold', 'green', 'teal', 'brown', 'gray'];
const EV_PUB = "id, title, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, start_time, end_time, location, details, category, color";
const EV_COLS = EV_PUB + ", is_public, created_by, updated_by, updated_at, repeat, to_char(repeat_until, 'YYYY-MM-DD') AS repeat_until, invitees, remind, is_program, approval, approval_by, to_char(approval_on, 'YYYY-MM-DD') AS approval_on";
// Church programs (Jimmy, Nov 29, 2026): planned at least two months ahead so there is time to prepare, and approved by the board
// (people who can manage the team) before they show on the website. Moving a program to an earlier date follows the same rule.
const PG_APPROVAL = ['Waiting', 'Approved', 'Not approved'];
const PG_LEAD = "((now() AT TIME ZONE 'America/Chicago')::date + interval '2 months')::date";
const canApprove = (me) => !!me.perms.team_manage;
const longDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const satOnOrAfter = (d) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + ((6 - x.getUTCDay() + 7) % 7)); return x.toISOString().slice(0, 10); };
const REPEATS = ['none', 'weekly', 'monthly', 'yearly'];
const REMIND_MIN = [30, 15, 5, 1]; // Jimmy, Nov 22, 2026: reminder emails 30, 15, 5 and 1 minute before, to everyone in the meeting
const TZ = 'America/Chicago';
const ymdUTC = (d) => d.toISOString().slice(0, 10);
const addDaysStr = (k, n) => { const d = new Date(k + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return ymdUTC(d); };
// Dates (YYYY-MM-DD) an event happens on between from and to (inclusive). Monthly and yearly skip months without that day.
function occurrences(e, from, to, max = 400) {
  const start = e.starts_on, rep = REPEATS.includes(e.repeat) ? e.repeat : 'none', until = e.repeat_until && e.repeat_until < to ? e.repeat_until : to, out = [];
  if (rep === 'none') return start >= from && start <= to ? [start] : (e.ends_on && start < from && e.ends_on >= from ? [start] : []);
  const [y0, m0, d0] = start.split('-').map(Number);
  for (let i = 0; out.length < max && i < 5000; i++) {
    let k;
    if (rep === 'weekly') k = addDaysStr(start, 7 * i);
    else { const d = new Date(Date.UTC(y0 + (rep === 'yearly' ? i : 0), m0 - 1 + (rep === 'monthly' ? i : 0), d0)); if (d.getUTCDate() !== d0) continue; k = ymdUTC(d); }
    if (k > until) break;
    if (k >= from) out.push(k);
  }
  return out;
}
// A Central time wall clock (date + HH:MM) as a real moment.
function chicago(day, time) {
  const [y, mo, d] = day.split('-').map(Number), [h, mi] = String(time).split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
  return new Date(guess + (guess - shown));
}
const t12s = (t) => { if (!t) return 'All day'; const [h, m] = t.split(':').map(Number); return ((h + 11) % 12 + 1) + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM'); };
const dayLongS = (k) => new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const repeatText = (e) => e.repeat === 'weekly' ? 'Every week on ' + new Date(e.starts_on + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long' })
  : e.repeat === 'monthly' ? 'Every month on day ' + Number(e.starts_on.slice(8)) : e.repeat === 'yearly' ? 'Every year on ' + new Date(e.starts_on + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' }) : '';
const inviteesOf = (e) => { let v = e.invitees; if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = []; } } return Array.isArray(v) ? v.filter((x) => EMAIL_RE.test(x)) : []; };
// Nobody invited means no emails at all, not even reminders to the person who made it (Jimmy, Nov 23, 2026).
const meetingPeople = (e) => inviteesOf(e).length ? [...new Set([lower(e.created_by), ...inviteesOf(e).map(lower)].filter((x) => EMAIL_RE.test(x)))] : [];
const GAP = Number(process.env.MAIL_GAP_MS || 600); // Resend allows a few calls a second
const sleep = (ms) => new Promise((ok) => setTimeout(ok, Math.min(ms, GAP)));
async function mailCancel(ids) {
  if (!ids.length) return;
  try {
    if (!mailKey) { const r = await q("SELECT value FROM automation_status WHERE key = 'mail_relay_key'"); mailKey = r[0] ? r[0].value : ''; }
    await fetch(MAIL_URL + '/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-mail-key': mailKey }, body: JSON.stringify({ ids }), signal: AbortSignal.timeout(30000) });
  } catch (e) { console.log('cancel failed', String(e.message || e)); }
}
// Cancel the reminders not sent yet for one event (or a list of events).
async function dropReminders(ids) {
  const r = await q('DELETE FROM cal_reminders WHERE event_id = ANY($1::bigint[]) AND send_at > now() RETURNING resend_id', ['{' + ids.join(',') + '}']);
  await mailCancel(r.map((x) => x.resend_id).filter(Boolean));
}
// Schedule reminder emails (with Resend's scheduled sending) for the meetings that start in the next 50 hours.
// Runs when a meeting is saved and once a day from the Neon trigger, so the database is not woken every minute.
async function planReminders(only) {
  const now = Date.now(), horizon = now + 50 * 3600e3, today = new Date(now - 24 * 3600e3).toISOString().slice(0, 10), last = new Date(horizon + 24 * 3600e3).toISOString().slice(0, 10);
  const evs = await rows(`SELECT ${EV_COLS} FROM cal_events WHERE remind AND start_time IS NOT NULL AND start_time <> '' AND (repeat <> 'none' OR starts_on >= $1::date - 1)` + (only ? ' AND id = $2' : ''), only ? [today, only] : [today]);
  let made = 0;
  for (const e of evs) {
    const who = meetingPeople(e);
    if (!who.length) continue;
    for (const day of occurrences(e, today, last, 10)) {
      const at = chicago(day, e.start_time).getTime();
      if (at > horizon) continue;
      for (const m of REMIND_MIN) {
        const send = at - m * 60e3;
        if (send < now + 60e3) continue;
        const have = await one('SELECT 1 AS x FROM cal_reminders WHERE event_id = $1 AND occurs_on = $2::date AND minutes = $3', [e.id, day, m]);
        if (have) continue;
        const when = m === 1 ? 'in 1 minute' : 'in ' + m + ' minutes';
        const text = `Reminder: ${e.title} starts ${when}.\n\nWhen: ${dayLongS(day)}, ${t12s(e.start_time)}${e.end_time ? ' to ' + t12s(e.end_time) : ''} (Central time)` + (e.location ? '\nWhere: ' + e.location : '') + (repeatText(e) ? '\nRepeats: ' + repeatText(e) : '') + (e.details ? '\n\n' + e.details : '') + '\n\nSee it on the church calendar: ' + SITE + '/admin/';
        const r = await mail({ to: who[0], bcc: who.slice(1), subject: `Starts ${when}: ${e.title}`, tag: 'meeting-reminder', text, scheduled_at: new Date(send).toISOString() });
        await q('INSERT INTO cal_reminders (event_id, occurs_on, minutes, send_at, resend_id, status) VALUES ($1, $2::date, $3, $4::timestamptz, $5, $6) ON CONFLICT DO NOTHING',
          [e.id, day, m, new Date(send).toISOString(), r.id || null, r.ok ? 'scheduled' : 'failed ' + r.detail]);
        if (r.ok) made++;
        await sleep(600); // Resend allows a few calls a second
      }
    }
  }
  await q("DELETE FROM cal_reminders WHERE send_at < now() - interval '30 days'");
  return { ok: true, scheduled: made };
}
// ---------- meeting emails: invitation and update, with a calendar file (.ics) ----------
const icsEsc = (t) => String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsFold = (l) => { const out = []; while (l.length > 74) { out.push(l.slice(0, 74)); l = ' ' + l.slice(74); } out.push(l); return out.join('\r\n'); };
const ymd = (k) => k.replace(/-/g, '');
const addDayKey = (k, n) => new Date(Date.parse(k + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function meetingIcs(e) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shekinah SDA Church//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE', 'TZID:America/Chicago', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0600', 'TZOFFSETTO:-0500', 'TZNAME:CDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0600', 'TZNAME:CST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD', 'END:VTIMEZONE',
    'BEGIN:VEVENT', 'UID:shekinah-event-' + e.id + '@shekinahsda.org', 'SEQUENCE:' + Math.floor(Date.now() / 1000), 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')];
  if (e.start_time) {
    const st = e.start_time.replace(':', '') + '00';
    let et = e.end_time ? e.end_time.replace(':', '') + '00' : null, endDay = e.ends_on || e.starts_on;
    if (!et) { const [h, m] = e.start_time.split(':').map(Number); const t = h * 60 + m + 60; et = String(Math.floor(t / 60) % 24).padStart(2, '0') + String(t % 60).padStart(2, '0') + '00'; if (t >= 1440) endDay = addDayKey(endDay, 1); }
    L.push('DTSTART;TZID=America/Chicago:' + ymd(e.starts_on) + 'T' + st, 'DTEND;TZID=America/Chicago:' + ymd(endDay) + 'T' + et);
  } else {
    L.push('DTSTART;VALUE=DATE:' + ymd(e.starts_on), 'DTEND;VALUE=DATE:' + ymd(addDayKey(e.ends_on || e.starts_on, 1)));
  }
  if (e.repeat && e.repeat !== 'none') L.push('RRULE:FREQ=' + ({ weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' }[e.repeat] || 'WEEKLY') + (e.repeat_until ? ';UNTIL=' + ymd(e.repeat_until) + 'T235959Z' : ''));
  L.push('SUMMARY:' + icsEsc(e.title));
  if (e.location) L.push('LOCATION:' + icsEsc(e.location));
  L.push('DESCRIPTION:' + icsEsc((e.details ? e.details + '\n\n' : '') + 'Shekinah Haitian Seventh-day Adventist Church, ' + INV_ADDRESS));
  L.push('ORGANIZER;CN=Shekinah SDA Church:mailto:info@shekinahsda.org', 'STATUS:CONFIRMED', 'END:VEVENT', 'END:VCALENDAR');
  return L.map(icsFold).join('\r\n') + '\r\n';
}
const hEsc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const whenOf = (e) => (e.start_time ? t12s(e.start_time) + (e.end_time ? ' to ' + t12s(e.end_time) : '') + ' (Central time)' : 'All day') + (e.ends_on && e.ends_on !== e.starts_on ? ', until ' + dayLongS(e.ends_on) : '');
const MEET_FIELDS = [['title', 'Name'], ['starts_on', 'Date'], ['start_time', 'Starts'], ['end_time', 'Ends'], ['ends_on', 'Last day'], ['location', 'Where'], ['repeat', 'Repeats'], ['repeat_until', 'Repeats until'], ['details', 'Details']];
const fieldText = (e, k) => k === 'starts_on' || k === 'ends_on' || k === 'repeat_until' ? (e[k] ? dayLongS(e[k]) : 'None') : k === 'start_time' || k === 'end_time' ? (e[k] ? t12s(e[k]) : 'None') : k === 'repeat' ? (repeatText(e) || 'Does not repeat') : (e[k] || 'None');
function meetingChanges(old, e) { return MEET_FIELDS.filter(([k]) => String(old[k] || '') !== String(e[k] || '')).map(([k, label]) => ({ label, was: fieldText(old, k), now: fieldText(e, k) })); }
function meetingMail(kind, e, me, changes) {
  const who = me.full_name || me.email, upd = kind === 'update';
  const subject = (upd ? 'Meeting updated: ' : 'Meeting invitation: ') + e.title;
  const rep = repeatText(e) ? repeatText(e) + (e.repeat_until ? ' until ' + dayLongS(e.repeat_until) : '') : '';
  const lead = upd ? `${who} changed a meeting you are invited to. Here are the new details.` : `${who} invited you to a meeting at Shekinah Haitian Seventh-day Adventist Church.`;
  const remindLine = e.remind && e.start_time ? 'You will get a reminder email 30, 15, 5 and 1 minute before it starts.' : '';
  const text = ['Hello,', '', lead, '', e.title, 'When: ' + dayLongS(e.starts_on) + ', ' + whenOf(e)]
    .concat(rep ? ['Repeats: ' + rep] : [], e.location ? ['Where: ' + e.location] : [], e.details ? ['', e.details] : [],
      upd && changes.length ? ['', 'What changed:'].concat(changes.map((c) => c.label + ': ' + c.was + ' -> ' + c.now)) : [],
      ['', 'The calendar file attached adds this meeting to your phone or computer calendar.'], remindLine ? [remindLine] : [],
      ['', 'Questions? Reply to this email to reach ' + who + '.', '', 'Shekinah Haitian Seventh-day Adventist Church', INV_ADDRESS]).join('\n');
  const row = (ic, label, val) => `<tr><td style="padding:8px 0;width:92px;vertical-align:top;font-size:13px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:#6B7280">${label}</td><td style="padding:8px 0;font-size:16px;color:#13294B;font-weight:600">${val}</td></tr>`;
  const mapUrl = e.location && !/zoom|online|meet\.google|teams/i.test(e.location) ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(e.location) : '';
  const html = `<!doctype html><html><body style="margin:0;background:#FAF6EE">
<div style="background:#FAF6EE;padding:28px 12px;font-family:${INV_F}">
 <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #EDE5D3">
  <div style="background:#13294B;padding:22px 24px;text-align:center"><img src="${SITE}/assets/logo-dark.png" width="260" alt="Shekinah Haitian Seventh-day Adventist Church" style="width:260px;max-width:100%;height:auto;border:0"></div>
  <div style="padding:28px 32px 6px;font-size:16px;line-height:1.6;color:#2C3443">
   <div style="display:inline-block;background:${upd ? '#FFF1D6' : '#E3F6E8'};color:${upd ? '#8A5A00' : '#157A2F'};font-size:12px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;border-radius:999px;padding:4px 12px;margin-bottom:12px">${upd ? 'Meeting updated' : 'You are invited'}</div>
   <h1 style="font-family:${INV_S};font-size:25px;line-height:1.3;color:#13294B;margin:0 0 10px;font-weight:700">${hEsc(e.title)}</h1>
   <p style="margin:0 0 18px">${hEsc(lead)}</p>
   <div style="background:#F4F7FB;border-left:4px solid #D9A72B;border-radius:10px;padding:8px 18px;margin:0 0 20px"><table role="presentation" style="border-collapse:collapse;width:100%">
    ${row('', 'Date', hEsc(dayLongS(e.starts_on)))}
    ${row('', 'Time', hEsc(whenOf(e)))}
    ${rep ? row('', 'Repeats', hEsc(rep)) : ''}
    ${e.location ? row('', 'Where', mapUrl ? `<a href="${mapUrl}" style="color:#0E4A36">${hEsc(e.location)}</a>` : hEsc(e.location)) : ''}
   </table></div>
   ${upd && changes.length ? `<div style="border:1px solid #F3D9A4;background:#FFFAF0;border-radius:10px;padding:12px 16px;margin:0 0 20px"><div style="font-size:13px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:#8A5A00;margin-bottom:6px">What changed</div>${changes.map((c) => `<div style="font-size:15px;margin:4px 0"><b style="color:#13294B">${hEsc(c.label)}:</b> <span style="color:#9AA1AD;text-decoration:line-through">${hEsc(c.was)}</span> &rarr; <b style="color:#13294B">${hEsc(c.now)}</b></div>`).join('')}</div>` : ''}
   ${e.details ? `<p style="margin:0 0 18px;white-space:pre-line">${hEsc(e.details)}</p>` : ''}
   <p style="margin:0 0 8px"><b style="color:#13294B">Add it to your calendar:</b> open the calendar file attached to this email (shekinah-meeting.ics). It works with iPhone, Android, Google and Outlook calendars${upd ? ' and updates the meeting you already saved' : ''}.</p>
   ${remindLine ? `<p style="margin:0 0 8px;color:#5B6270">${remindLine}</p>` : ''}
   <p style="margin:16px 0 24px">Questions? Just reply to this email to reach ${hEsc(who)}.</p>
  </div>
  <div style="border-top:1px solid #EDE5D3;padding:16px 32px 22px;font-size:12.5px;line-height:1.6;color:#6B7280;text-align:center">Shekinah Haitian Seventh-day Adventist Church<br>${INV_ADDRESS}</div>
 </div>
</div></body></html>`;
  return { subject, text, html };
}
async function sendMeeting(kind, e, list, me, changes = []) {
  const m = meetingMail(kind, e, me, changes), ics = Buffer.from(meetingIcs(e)).toString('base64');
  for (const to of list) {
    await mail({ to, subject: m.subject, tag: kind === 'update' ? 'meeting-update' : 'meeting-invite', text: m.text, html: m.html, reply_to: me.email,
      attachments: [{ filename: 'shekinah-meeting.ics', content: ics, content_type: 'text/calendar; charset=utf-8; method=PUBLISH' }] });
    await sleep(600);
  }
}
const sendInvites = (e, list, me) => sendMeeting('invite', e, list, me);
const TK_COLS = "id, title, to_char(due_on, 'YYYY-MM-DD') AS due_on, assigned_to, event_id, done, notes, created_by, updated_by, updated_at";
const calEdit = (me) => !!me.perms.calendar_edit; // Jimmy, Nov 11, 2026: the whole team can view; only people with "Edit the calendar" can add, edit or delete
const dayOf = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(Date.parse(String(v))) ? String(v) : null);
const timeOf = (v) => { const m = /^([01]?\d|2[0-3]):([0-5]\d)(:\d\d)?$/.exec(String(v || '').trim()); return m ? m[1].padStart(2, '0') + ':' + m[2] : null; };
// Public: this month's birthdays for the /birthdays/ page (Jimmy, Nov 29, 2026). Everyone in the contacts with a
// birthday, children included, except people who left (Inactive, Transferred out, Donor). Only the name and day go out,
// never the year, age or any contact detail. The month follows Chicago time, so the page turns over on its own.
async function publicBirthdays() {
  const cur = await one(`SELECT extract(month FROM (now() AT TIME ZONE 'America/Chicago'))::int AS m, extract(year FROM (now() AT TIME ZONE 'America/Chicago'))::int AS y`);
  const list = await rows(`SELECT DISTINCT ON (lower(trim(first_name)), lower(trim(coalesce(last_name, ''))), extract(day FROM birthday))
      trim(first_name) AS first, trim(coalesce(last_name, '')) AS last, extract(day FROM birthday)::int AS day
    FROM members WHERE birthday IS NOT NULL AND extract(month FROM birthday)::int = $1 AND trim(coalesce(first_name, '')) <> ''
      AND status NOT IN ('Inactive', 'Transferred out', 'Donor')
    ORDER BY lower(trim(first_name)), lower(trim(coalesce(last_name, ''))), extract(day FROM birthday), id`, [cur.m]);
  const people = list.map((r) => ({ name: (r.first + ' ' + r.last).replace(/\s+/g, ' ').trim(), day: Number(r.day) }))
    .sort((a, b) => a.day - b.day || a.name.localeCompare(b.name));
  return { month: cur.m, year: cur.y, people };
}
// Public: events marked "Show on the website", from today on, for the /events/ page.
async function publicEvents() {
  const list = await rows(`SELECT ${EV_PUB}, repeat, to_char(repeat_until, 'YYYY-MM-DD') AS repeat_until FROM cal_events WHERE is_public AND (NOT is_program OR approval = 'Approved') AND (coalesce(ends_on, starts_on) >= (now() AT TIME ZONE 'America/Chicago')::date - 1 OR repeat <> 'none')
    AND starts_on <= (now() AT TIME ZONE 'America/Chicago')::date + 400 ORDER BY starts_on, start_time NULLS FIRST, id LIMIT 300`);
  const from = addDaysStr(new Date().toISOString().slice(0, 10), -1), to = addDaysStr(from, 180), out = [];
  for (const e of list) {
    const { repeat, repeat_until, ...pub } = e;
    if (!repeat || repeat === 'none') { out.push(pub); continue; }
    for (const k of occurrences(e, from, to, 60)) out.push({ ...pub, id: k === e.starts_on ? e.id : e.id + '_' + k, starts_on: k, ends_on: null });
  }
  out.sort((a, b) => (a.starts_on + (a.start_time || '')).localeCompare(b.starts_on + (b.start_time || '')));
  return { events: out.slice(0, 300) };
}
async function calendar(me) {
  const team = (await rows('SELECT email FROM admins ORDER BY lower(email)')).map((a) => a.email);
  return {
    events: await rows(`SELECT ${EV_COLS} FROM cal_events WHERE coalesce(ends_on, starts_on) >= current_date - 400 OR repeat <> 'none' ORDER BY starts_on, start_time NULLS FIRST, id`),
    tasks: await rows(`SELECT ${TK_COLS} FROM cal_tasks WHERE NOT done OR updated_at > now() - interval '30 days' ORDER BY done, due_on NULLS LAST, id`),
    kinds: CAL_KINDS, can_edit: calEdit(me), can_approve: canApprove(me), team, me: me.email,
    program_min: (await one(`SELECT to_char(${PG_LEAD}, 'YYYY-MM-DD') AS d`)).d,
  };
}
async function eventSave(me, b) {
  need(calEdit(me), 403, 'You do not have access to this. Ask an admin if you need it.');
  const e = b.event && typeof b.event === 'object' ? b.event : {};
  const title = str(e.title, 200), start = dayOf(e.starts_on);
  need(title, 400, 'Please add a name for the event.');
  need(start, 400, 'Please choose the date of the event.');
  let end = dayOf(e.ends_on); if (end && end < start) end = null; if (end === start) end = null;
  const v = [title, start, end, timeOf(e.start_time), timeOf(e.end_time), str(e.location, 300), str(e.details, 4000), CAL_KINDS.includes(e.category) ? e.category : 'Other', me.email, e.is_public !== false, CAL_COLORS.includes(e.color) ? e.color : null];
  const isEdit = e.id != null && e.id !== '';
  const old = isEdit ? await one(`SELECT ${EV_COLS} FROM cal_events WHERE id = $1`, [idOf(e.id)]) : null;
  // Repeat, invitees and reminders keep their saved value when the screen does not send them (for example a drag to another day).
  const repeat = 'repeat' in e ? (REPEATS.includes(e.repeat) ? e.repeat : 'none') : old ? old.repeat || 'none' : 'none';
  let until = 'repeat_until' in e ? dayOf(e.repeat_until) : old ? old.repeat_until : null; if (repeat === 'none' || (until && until < start)) until = null;
  let inv = 'invitees' in e ? (Array.isArray(e.invitees) ? e.invitees : String(e.invitees || '').split(/[\s,;]+/)).map(lower).filter(Boolean) : old ? inviteesOf(old) : [];
  const badInv = inv.find((x) => !EMAIL_RE.test(x)); need(!badInv, 400, '"' + badInv + '" is not a valid email address.');
  inv = [...new Set(inv)].slice(0, 50);
  const remind = 'remind' in e ? e.remind === true : old ? old.remind === true : false;
  // Church program rules: two months ahead, then board approval.
  // Meetings (business, board, committee) are never church programs, so the two month rule does not apply to them.
  const isMeeting = v[7] === 'Meeting' || /\b(meeting|board|committee|business session)\b/i.test(title);
  const isProgram = isMeeting ? false : 'is_program' in e ? e.is_program === true : old ? old.is_program === true : false;
  need(!(old && old.is_program && !isProgram && !isMeeting && !canApprove(me)), 403, 'Only the board can take an approved church program off the program list.');
  let approval = old && old.is_program ? old.approval || 'Waiting' : 'Waiting', approvalBy = old ? old.approval_by : null, approvalOn = old ? old.approval_on : null;
  if (isProgram && (!old || !old.is_program || start !== old.starts_on)) {
    const min = (await one(`SELECT to_char(${PG_LEAD}, 'YYYY-MM-DD') AS d`)).d;
    if (!old || !old.is_program || start < old.starts_on)
      need(start >= min, 400, `Church programs need to be on the calendar at least two months ahead so there is time to prepare. The earliest Sabbath you can pick is ${longDay(satOnOrAfter(min))}.`);
    if (old && old.is_program && start !== old.starts_on) { approval = 'Waiting'; approvalBy = null; approvalOn = null; } // a new date goes back to the board
  }
  if (!isProgram) { approval = ''; approvalBy = null; approvalOn = null; }
  const dup = await rows(`SELECT id FROM cal_events WHERE lower(regexp_replace(trim(title), '\\s+', ' ', 'g')) = lower(regexp_replace(trim($1), '\\s+', ' ', 'g'))
    AND starts_on = $2::date AND id <> $3 LIMIT 1`, [title, start, isEdit ? idOf(e.id) : -1]);
  need(!dup.length, 409, 'There is already an event called "' + title + '" on that day. Open that event to change it instead of adding it again.');
  let row;
  if (isEdit) {
    row = await wrote(`UPDATE cal_events SET title = $1, starts_on = $2::date, ends_on = $3::date, start_time = $4, end_time = $5, location = $6, details = $7, category = $8, updated_by = $9, is_public = $10::boolean, color = $11,
      repeat = $13, repeat_until = $14::date, invitees = $15::jsonb, remind = $16::boolean, is_program = $17::boolean, approval = $18, approval_by = $19, approval_on = $20::date, updated_at = now() WHERE id = $12 RETURNING *`,
      [...v, idOf(e.id), repeat, until, JSON.stringify(inv), remind, isProgram, approval, approvalBy, approvalOn], EV_COLS);
    need(row, 404, 'That event was not found.');
  } else {
    row = await wrote(`INSERT INTO cal_events (title, starts_on, ends_on, start_time, end_time, location, details, category, created_by, updated_by, is_public, color, repeat, repeat_until, invitees, remind, is_program, approval)
      VALUES ($1, $2::date, $3::date, $4, $5, $6, $7, $8, $9, $9, $10::boolean, $11, $12, $13::date, $14::jsonb, $15::boolean, $16::boolean, $17) RETURNING *`, [...v, repeat, until, JSON.stringify(inv), remind, isProgram, approval], EV_COLS);
  }
  if (isProgram && row.approval === 'Waiting' && (!old || old.approval !== 'Waiting')) await programAsk(row, me);
  const fresh = inv.filter((x) => x !== lower(me.email) && !(old ? inviteesOf(old).map(lower) : []).includes(x));
  if (fresh.length) await sendInvites(row, fresh, me);
  // People already invited hear about changes to the date, time, place or details.
  let updated = 0;
  if (old) {
    const changes = meetingChanges(old, row), keep = inv.filter((x) => x !== lower(me.email) && !fresh.includes(x));
    if (changes.length && keep.length) { await sendMeeting('update', row, keep, me, changes); updated = keep.length; }
  }
  // Any change can move the time, so the reminders not sent yet are planned again.
  if (old) await dropReminders([row.id]);
  if (row.remind) await planReminders(row.id);
  return { event: row, invited: fresh.length, updated };
}
// The board hears about each program waiting for approval.
async function programAsk(e, me) {
  const board = (await rows('SELECT email, role, title, perms FROM admins WHERE suspended_at IS NULL')).filter((a) => access(a).perms.team_manage && lower(a.email) !== lower(me.email));
  const text = `A church program is waiting for board approval.\n\n${e.title}\n${longDay(e.starts_on)}${e.start_time ? ', ' + t12s(e.start_time) : ''}` + (e.location ? '\nWhere: ' + e.location : '') +
    `\nAdded by: ${me.full_name || me.email}` + (e.details ? '\n\n' + e.details : '') + `\n\nApprove it or say no on the church calendar: ${SITE}/admin/`;
  for (const a of board) await mail({ to: a.email, subject: 'Program waiting for approval: ' + e.title, tag: 'program-approval', text });
}
async function programApprove(me, b) {
  need(canApprove(me), 403, 'Only the board can approve church programs.');
  const a = PG_APPROVAL.includes(b.approval) ? b.approval : null;
  need(a, 400, 'Please pick Approved, Not approved or Waiting.');
  const old = await one('SELECT id, is_program FROM cal_events WHERE id = $1', [idOf(b.id)]);
  need(old && old.is_program, 404, 'That program was not found.');
  const row = await wrote(`UPDATE cal_events SET approval = $1, approval_by = CASE WHEN $1 = 'Waiting' THEN NULL ELSE $2 END,
    approval_on = CASE WHEN $1 = 'Waiting' THEN NULL ELSE (now() AT TIME ZONE 'America/Chicago')::date END, updated_at = now() WHERE id = $3 RETURNING *`, [a, me.email, old.id], EV_COLS);
  return { event: row };
}
// One click "Send invite again": everyone invited (or one person) gets the current invitation with the calendar file.
async function eventResend(me, b) {
  need(calEdit(me), 403, 'You do not have access to this. Ask an admin if you need it.');
  const row = await one(`SELECT ${EV_COLS} FROM cal_events WHERE id = $1`, [idOf(b.id)]);
  need(row, 404, 'That event was not found.');
  const all = inviteesOf(row).map(lower).filter((x) => x !== lower(me.email));
  const who = b.email ? lower(b.email) : null;
  const list = who ? all.filter((x) => x === who) : all;
  need(list.length, 400, who ? 'That person is not invited to this meeting.' : 'Nobody else is invited to this meeting yet.');
  await sendInvites(row, list, me);
  return { sent: list.length };
}
async function eventDelete(me, b) {
  need(calEdit(me), 403, 'You do not have access to this. Ask an admin if you need it.');
  await dropReminders([idOf(b.id)]);
  await q('DELETE FROM cal_events WHERE id = $1', [idOf(b.id)]); // its tasks stay, unlinked
  return { ok: true };
}
async function taskSave(me, b) {
  need(calEdit(me), 403, 'You do not have access to this. Ask an admin if you need it.');
  const t = b.task && typeof b.task === 'object' ? b.task : {};
  const title = str(t.title, 300);
  need(title, 400, 'Please describe the task.');
  let who = lower(t.assigned_to); if (who) need(await one('SELECT 1 AS x FROM admins WHERE lower(email) = $1', [who]), 400, 'Choose someone on the team.'); else who = null;
  const ev = t.event_id != null && t.event_id !== '' ? idOf(t.event_id) : null;
  const v = [title, dayOf(t.due_on), who, ev, str(t.notes, 2000), me.email];
  let row;
  if (t.id != null && t.id !== '') {
    row = await wrote(`UPDATE cal_tasks SET title = $1, due_on = $2::date, assigned_to = $3, event_id = $4::bigint, notes = $5, updated_by = $6, updated_at = now() WHERE id = $7 RETURNING *`, [...v, idOf(t.id)], TK_COLS);
    need(row, 404, 'That task was not found.');
  } else {
    row = await wrote(`INSERT INTO cal_tasks (title, due_on, assigned_to, event_id, notes, created_by, updated_by) VALUES ($1, $2::date, $3, $4::bigint, $5, $6, $6) RETURNING *`, v, TK_COLS);
    if (who && who !== lower(me.email)) await mail({ to: who, subject: 'A church task for you: ' + title, tag: 'task',
      text: 'You have a new task in the Shekinah church admin.\n\n' + title + (v[1] ? '\nDue: ' + v[1] : '') + (v[4] ? '\n\n' + v[4] : '') + '\n\nSee it on the Calendar page: ' + SITE + '/admin/' });
  }
  return { task: row };
}
async function taskDone(me, b) {
  const t = await one(`SELECT ${TK_COLS} FROM cal_tasks WHERE id = $1`, [idOf(b.id)]);
  need(t, 404, 'That task was not found.');
  need(calEdit(me) || lower(t.assigned_to) === lower(me.email), 403, 'Only the person it is assigned to can check this off.');
  return { task: await wrote(`UPDATE cal_tasks SET done = $1::boolean, updated_by = $2, updated_at = now() WHERE id = $3 RETURNING *`, [b.done === true, me.email, t.id], TK_COLS) };
}
async function taskDelete(me, b) {
  need(calEdit(me), 403, 'You do not have access to this. Ask an admin if you need it.');
  await q('DELETE FROM cal_tasks WHERE id = $1', [idOf(b.id)]);
  return { ok: true };
}

// ---------- public form ----------
const SPAM_WORDS = /\b(seo|backlinks?|guest post|link building|first page of google|rank(ing)? your (site|website)|web ?design services|crypto|bitcoin|casino|betting|viagra|cialis|forex|payday loan|lead generation|increase your (traffic|sales)|marketing agency|virtual assistant services)\b/i;
function spam(e) {
  const text = [e.name, e.topic, e.message].filter(Boolean).join(' ');
  return (text.match(/https?:\/\/|www\./gi) || []).length >= 2 || /https?:\/\/|www\./i.test(e.name || '') || SPAM_WORDS.test(text);
}
async function submit(req) {
  const b = await body(req);
  const e = { kind: b.kind, name: str(b.name, 200), email: str(b.email, 254), phone: str(b.phone, 60), topic: str(b.topic, 200), message: str(b.message, 10000), is_private: b.private === true || b.is_private === true };
  need(KINDS.includes(e.kind), 400, 'Sorry, your message could not be sent. Please try again.');
  if (e.kind === 'newsletter' || e.kind === 'visit') need(EMAIL_RE.test(e.email), 400, 'Please enter a valid email address.');
  if (e.email) need(EMAIL_RE.test(e.email), 400, 'Please enter a valid email address.');
  if (e.kind === 'prayer' || e.kind === 'contact') need(e.message, 400, 'Please write your message.');
  if (e.kind === 'visit') need(e.name, 400, 'Please add your name.');
  let details = {};
  if (b.details && typeof b.details === 'object' && !Array.isArray(b.details)) {
    for (const [k, v] of Object.entries(b.details).slice(0, 12)) if (/^[A-Za-z]{1,30}$/.test(k)) details[k] = typeof v === 'boolean' ? v : str(v, 300);
  }
  need(await limit('submit-ip:' + ip(req), 12, 10), 429, 'You have sent several messages in a short time. Please wait a few minutes and try again.');
  if (spam(e)) return { ok: true }; // dropped quietly, like the form does in the browser
  if (e.kind === 'newsletter') {
    const have = await one("SELECT id FROM submissions WHERE kind = 'newsletter' AND lower(email) = $1 AND unsubscribed = false LIMIT 1", [e.email.toLowerCase()]);
    if (have) return { ok: true }; // already on the list
  } else {
    const dup = await one("SELECT id FROM submissions WHERE kind = $1 AND coalesce(email,'') = $2 AND coalesce(phone,'') = $3 AND coalesce(message,'') = $4 AND created_at > now() - interval '10 minutes' LIMIT 1", [e.kind, e.email, e.phone, e.message]);
    if (dup) return { ok: true }; // double click
  }
  const row = await wrote(`INSERT INTO submissions (kind, status, name, email, phone, topic, message, details, is_private, created_at, updated_at, unsubscribed)
    VALUES ($1, 'new', $2, $3, $4, $5, $6, $7::jsonb, $8, now(), now(), false) RETURNING id, kind, topic, is_private, name, email, phone`,
    [e.kind, e.name, e.email, e.phone, e.topic || null, e.message, JSON.stringify(details), e.is_private]);
  {
    // Tell the team about every form, email sign ups included. No private details in the email: staff sign in to read them.
    const what = (row.is_private ? 'private ' : '') + areaLabel(row);
    // Who it is (name, email, phone) is shown for everything except private requests (Jimmy, Nov 23, 2026). Messages stay in the admin.
    const who = row.is_private ? '' : [row.name ? 'Name: ' + row.name : '', row.email ? 'Email: ' + row.email : '', row.phone ? 'Phone: ' + row.phone : ''].filter(Boolean).join('\n');
    const text = 'A new ' + what + ' came in through shekinahsda.org' + (row.is_private || !row.name ? '' : ' from ' + row.name) + '.\n\n' + (who ? who + '\n\n' : '') + 'Sign in to read it and follow up:\n' + SITE + '/admin/';
    // Only team members who can open this message get its alert (Jimmy, Dec 13, 2026). Addresses that are not team members still get every alert.
    const team = new Map((await rows('SELECT email, role, title, perms, can_see_private FROM admins WHERE suspended_at IS NULL')).map((a) => [a.email.toLowerCase(), a]));
    const gone = new Set((await rows('SELECT email FROM admins WHERE suspended_at IS NOT NULL')).map((a) => a.email.toLowerCase()));
    for (const to of await alertList()) {
      const a = team.get(to);
      if (gone.has(to) || (a && !canSee(access(a), row))) continue;
      await mail({ to, subject: 'New ' + what + ' on the website', tag: 'staff-alert', text });
    }
  }
  // "Email me the newsletter" box on the prayer, Bible study, contact and visit forms (Nov 23, 2026). No second team alert.
  if (b.subscribe === true && e.kind !== 'newsletter' && EMAIL_RE.test(e.email)) {
    const have = await one("SELECT id FROM submissions WHERE kind = 'newsletter' AND lower(email) = $1 AND unsubscribed = false LIMIT 1", [e.email.toLowerCase()]);
    if (!have) await q(`INSERT INTO submissions (kind, status, name, email, phone, details, is_private, created_at, updated_at, unsubscribed)
      VALUES ('newsletter', 'new', $1, $2, $3, $4::jsonb, false, now(), now(), false)`, [e.is_private ? '' : e.name, e.email, e.is_private ? '' : e.phone, JSON.stringify({ source: e.kind + ' form' })]);
  }
  await sendThanksNow();
  return { ok: true };
}
// Who gets the new message alert: automation_status key 'staff_alert_emails' (comma separated), plus the office inbox.
async function alertList() {
  let list = [STAFF_INBOX];
  try {
    const r = await q("SELECT value FROM automation_status WHERE key = 'staff_alert_emails'");
    if (r[0] && r[0].value) list = list.concat(String(r[0].value).split(','));
  } catch (e) {}
  const seen = new Set();
  return list.map(x => x.trim().toLowerCase()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x) && !seen.has(x) && seen.add(x)).slice(0, 10);
}
// Ask the welcome function to send the thank you or welcome email right away (it skips anything already sent).
async function sendThanksNow() {
  try {
    if (!mailKey) { const r = await q("SELECT value FROM automation_status WHERE key = 'mail_relay_key'"); mailKey = r[0] ? r[0].value : ''; }
    if (!mailKey) return;
    await fetch(MAIL_URL + '/run', { method: 'POST', headers: { 'x-mail-key': mailKey }, signal: AbortSignal.timeout(25000) });
  } catch (e) { console.log('thanks now failed', String(e.message || e).slice(0, 200)); }
}

// ---------- daily reports (Google Analytics + Search Console) ----------
// A GitHub Actions job (.github/workflows/reports-daily.yml) reads both Google APIs with a keyless,
// read only Google Cloud identity and posts the numbers here. It proves who it is with GitHub's own
// signed OIDC token, so no shared secret exists anywhere.
const GH_ISS = 'https://token.actions.githubusercontent.com', GH_REPO = 'peremis20/shekinahchurch', GH_AUD = 'shekinah-reports';
let ghKeys = null, ghKeysAt = 0;
const b64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
async function githubOidc(req) {
  const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const parts = tok.split('.'); need(parts.length === 3, 401, 'Not allowed.');
  let head, claims; try { head = JSON.parse(b64u(parts[0]).toString()); claims = JSON.parse(b64u(parts[1]).toString()); } catch { throw new Fail(401, 'Not allowed.'); }
  need(head.alg === 'RS256' && head.kid, 401, 'Not allowed.');
  if (!ghKeys || Date.now() - ghKeysAt > 3600e3) { const r = await fetch(GH_ISS + '/.well-known/jwks'); ghKeys = (await r.json()).keys || []; ghKeysAt = Date.now(); }
  const jwk = ghKeys.find((k) => k.kid === head.kid); need(jwk, 401, 'Not allowed.');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  const now = Date.now() / 1000;
  need(ok && claims.iss === GH_ISS && claims.aud === GH_AUD && claims.repository === GH_REPO && claims.ref === 'refs/heads/main' && claims.exp > now && (claims.nbf || 0) <= now + 60, 401, 'Not allowed.');
  return claims;
}
async function reportsIngest(req) {
  await githubOidc(req);
  const b = await body(req);
  need(b && b.generated_at && (b.ga || b.gsc), 400, 'Missing report data.');
  await q(`INSERT INTO automation_status (key, value, updated_at) VALUES ('reports_daily', $1, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(b)]);
  return { ok: true };
}
async function reportsGet(me) {
  allow(me, 'messages_manage');
  const r = await one("SELECT value, updated_at FROM automation_status WHERE key = 'reports_daily'");
  if (!r) return { report: null };
  let v = null; try { v = JSON.parse(r.value); } catch {}
  return { report: v, saved_at: r.updated_at };
}

// View only share link: anyone with the secret link can see the website numbers, nothing else.
async function shareKey(make) {
  const r = await one("SELECT value FROM automation_status WHERE key = 'reports_share_key'");
  if (r && r.value) return r.value;
  if (!make) return '';
  const A = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let k = ''; for (let i = 0; i < 6; i++) k += A[randomInt(A.length)];
  await q(`INSERT INTO automation_status (key, value, updated_at) VALUES ('reports_share_key', $1, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [k]);
  return k;
}
async function reportsView() {
  // The public page shekinahsda.org/report works only while sharing is turned on in the admin.
  need(await shareKey(false), 404, 'This link is not active.');
  const r = await one("SELECT value, updated_at FROM automation_status WHERE key = 'reports_daily'");
  let v = null; if (r) { try { v = JSON.parse(r.value); } catch {} }
  return { report: v, saved_at: r ? r.updated_at : null };
}
async function shareGet(me) { allow(me, 'team_manage'); return { key: await shareKey(false) }; }
async function shareMake(me) {
  allow(me, 'team_manage');
  await q("DELETE FROM automation_status WHERE key = 'reports_share_key'");
  return { key: await shareKey(true) };
}
async function shareOff(me) { allow(me, 'team_manage'); await q("DELETE FROM automation_status WHERE key = 'reports_share_key'"); return { key: '' }; }

// ---------- projects (church projects and costs; Jimmy, Nov 16, 2026) ----------
// Every team member can see the list and add a project. Changing or deleting: the person who added it, or anyone who can manage the team.
// cost = estimated cost. The overall budget is in automation_status 'projects_budget' (set by team managers).
const PJ_COLS = "id, name, dept, purpose, cost::float8 AS cost, actual_cost::float8 AS actual_cost, status, progress, money_type, to_char(start_on, 'YYYY-MM-DD') AS start_on, to_char(end_on, 'YYYY-MM-DD') AS end_on, to_char(created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS added_on, created_by, updated_by, approval, approval_by, to_char(approval_on, 'YYYY-MM-DD') AS approval_on";
const PJ_APPROVAL = ['Waiting', 'Approved', 'Not approved'];
const PJ_DEPTS = ['Building Development', 'Children', 'Community Services', 'Deacons', 'Education', 'Health', 'Music', 'Outreach', 'Pathfinders', 'Sabbath School', 'Women', 'Men', 'Youth', 'Other'];
const PJ_STATUS = ['Not Started', 'Planned', 'In Progress', 'Completed'];
const pjMine = (me, p) => me.perms.team_manage || lower(p.created_by) === lower(me.email);
function money(v) {
  const n = Number(String(v == null || v === '' ? '0' : v).replace(/[$,\s]/g, ''));
  return isFinite(n) && n >= 0 && n < 1e10 ? Math.round(n * 100) / 100 : null;
}
async function pjBudget() { const r = await q("SELECT value FROM automation_status WHERE key = 'projects_budget'"); return r[0] ? Number(r[0].value) || 0 : 0; }
async function projects(me) {
  const list = await rows(`SELECT ${PJ_COLS} FROM projects ORDER BY created_at DESC, id DESC`);
  const files = await rows(`SELECT id, project_id, name, type, size, added_by, to_char(created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS added_on FROM project_files ORDER BY id`);
  const byP = {}; files.forEach((f) => { (byP[f.project_id] = byP[f.project_id] || []).push(f); });
  list.forEach((p) => { p.files = byP[p.id] || []; });
  return { projects: list, depts: PJ_DEPTS, statuses: PJ_STATUS, budget: await pjBudget(), me: me.email, can_manage: !!me.perms.team_manage };
}
async function projectSave(me, b) {
  const p = b.project && typeof b.project === 'object' ? b.project : {};
  const name = str(p.name, 200), dept = str(p.dept, 100), purpose = str(p.purpose, 2000), cost = money(p.cost), actual = money(p.actual_cost);
  const status = PJ_STATUS.includes(p.status) ? p.status : 'Planned';
  const mtype = p.money_type === 'Income' ? 'Income' : 'Expense';
  let progress = Math.round(Number(p.progress)); if (!isFinite(progress)) progress = 0; progress = Math.max(0, Math.min(100, progress));
  if (status === 'Completed') progress = 100;
  need(name, 400, 'Please add the project name.');
  need(cost !== null, 400, 'Please enter the estimated cost as a number, like 250 or 1200.50.');
  need(actual !== null, 400, 'Please enter the actual cost as a number, or leave it empty.');
  const day = (x) => { const t = String(x || '').trim(); if (!t) return null; need(/^\d{4}-\d{2}-\d{2}$/.test(t) && !isNaN(Date.parse(t)), 400, 'Please pick the start and end dates from the calendar.'); return t; };
  const startOn = day(p.start_on), endOn = day(p.end_on);
  need(!startOn || !endOn || endOn >= startOn, 400, 'The end date cannot be before the start date.');
  const v = [name, dept, purpose, cost, actual, status, progress, me.email, startOn, endOn, mtype];
  let row;
  if (p.id != null && p.id !== '') {
    const old = await one('SELECT id, created_by FROM projects WHERE id = $1', [idOf(p.id)]);
    need(old, 404, 'That project was not found.');
    need(pjMine(me, old), 403, 'Only the person who added this project or an admin can change it.');
    row = await wrote('UPDATE projects SET name = $1, dept = $2, purpose = $3, cost = $4::numeric, actual_cost = $5::numeric, status = $6, progress = $7::int, updated_by = $8, start_on = $9::date, end_on = $10::date, money_type = $11, updated_at = now() WHERE id = $12 RETURNING *', [...v, old.id], PJ_COLS);
  } else {
    row = await wrote('INSERT INTO projects (name, dept, purpose, cost, actual_cost, status, progress, created_by, updated_by, start_on, end_on, money_type) VALUES ($1, $2, $3, $4::numeric, $5::numeric, $6, $7::int, $8, $8, $9::date, $10::date, $11) RETURNING *', v, PJ_COLS);
  }
  await pjCal(row.id, me);
  return { project: row };
}
// A project with dates gets a private entry on the church calendar, kept in step with the project.
async function pjCal(id, me) {
  const p = await one("SELECT id, name, purpose, dept, cal_event_id, to_char(start_on, 'YYYY-MM-DD') AS s, to_char(end_on, 'YYYY-MM-DD') AS e FROM projects WHERE id = $1", [id]);
  if (!p) return;
  if (!p.s && !p.e) {
    if (p.cal_event_id) { await q('UPDATE projects SET cal_event_id = NULL WHERE id = $1', [p.id]); await q('DELETE FROM cal_events WHERE id = $1', [p.cal_event_id]); }
    return;
  }
  const start = p.s || p.e, end = p.s && p.e && p.e > p.s ? p.e : null;
  const title = ('Project: ' + p.name).slice(0, 200);
  const details = [p.purpose, p.dept ? 'Department: ' + p.dept : '', 'Added from the Projects page. Change the dates there.'].filter(Boolean).join('\n');
  const ev = p.cal_event_id ? await one('SELECT id FROM cal_events WHERE id = $1', [p.cal_event_id]) : null;
  if (ev) {
    await q("UPDATE cal_events SET title = $1, starts_on = $2::date, ends_on = $3::date, details = $4, category = 'Project', is_public = false, updated_by = $5, updated_at = now() WHERE id = $6", [title, start, end, details, me.email, ev.id]);
  } else {
    const n = await wrote("INSERT INTO cal_events (title, starts_on, ends_on, details, category, is_public, created_by, updated_by) VALUES ($1, $2::date, $3::date, $4, 'Project', false, $5, $5) RETURNING *", [title, start, end, details, me.email], 'id');
    await q('UPDATE projects SET cal_event_id = $1 WHERE id = $2', [n.id, p.id]);
  }
}
// Attachments (Nov 29, 2026): quotes, receipts, photos and documents on a project. Kept in the database, 4 MB each, 20 per project.
// Only safe types; the admin page downloads them (never opens HTML or SVG).
const PF_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', txt: 'text/plain', csv: 'text/csv' };
const PF_MAX = 4 * 1024 * 1024, PF_COUNT = 20;
async function projectFileAdd(me, b) {
  const p = await one('SELECT id, created_by FROM projects WHERE id = $1', [idOf(b.project_id)]);
  need(p, 404, 'That project was not found.');
  need(pjMine(me, p), 403, 'Only the person who added this project or an admin can add files.');
  const name = str(b.name, 160).replace(/[\\/:*?"<>|]+/g, '_');
  const ext = (name.split('.').pop() || '').toLowerCase();
  need(name && PF_TYPES[ext] && name.includes('.'), 400, 'That kind of file is not allowed. Use PDF, a photo, Word, Excel, PowerPoint, or a text file.');
  const data = String(b.data || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  need(data && /^[A-Za-z0-9+/]+=*$/.test(data), 400, 'Could not read that file.');
  const size = Math.floor(data.length * 3 / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  need(size > 0 && size <= PF_MAX, 413, 'That file is too large. The limit is 4 MB.');
  const n = await one('SELECT count(*)::int AS n FROM project_files WHERE project_id = $1', [p.id]);
  need(n.n < PF_COUNT, 400, 'A project can have up to ' + PF_COUNT + ' files. Remove one first.');
  const f = await wrote(`INSERT INTO project_files (project_id, name, type, size, data, added_by) VALUES ($1, $2, $3, $4, decode($5, 'base64'), $6)
    RETURNING id, project_id, name, type, size, added_by, to_char(created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS added_on`, [p.id, name, PF_TYPES[ext], size, data, me.email]);
  return { file: f };
}
async function projectFileGet(me, b) {
  const f = await one(`SELECT id, name, type, size, encode(data, 'base64') AS data FROM project_files WHERE id = $1`, [idOf(b.id)]);
  need(f, 404, 'That file was not found.');
  f.data = String(f.data).replace(/\s+/g, '');
  return { file: f };
}
async function projectFileDelete(me, b) {
  const f = await one('SELECT f.id, p.created_by FROM project_files f JOIN projects p ON p.id = f.project_id WHERE f.id = $1', [idOf(b.id)]);
  need(f, 404, 'That file was not found.');
  need(pjMine(me, f), 403, 'Only the person who added this project or an admin can remove files.');
  await q('DELETE FROM project_files WHERE id = $1', [f.id]);
  return { ok: true };
}
async function projectApprove(me, b) {
  allow(me, 'team_manage');
  const a = PJ_APPROVAL.includes(b.approval) ? b.approval : null;
  need(a, 400, 'Please pick Waiting, Approved or Not approved.');
  const old = await one('SELECT id FROM projects WHERE id = $1', [idOf(b.id)]);
  need(old, 404, 'That project was not found.');
  const row = await wrote("UPDATE projects SET approval = $1, approval_by = CASE WHEN $1 = 'Waiting' THEN NULL ELSE $2 END, approval_on = CASE WHEN $1 = 'Waiting' THEN NULL ELSE (now() AT TIME ZONE 'America/Chicago')::date END, updated_at = now() WHERE id = $3 RETURNING *", [a, me.email, old.id], PJ_COLS);
  return { project: row };
}
async function projectDelete(me, b) {
  const old = await one('SELECT id, created_by, cal_event_id FROM projects WHERE id = $1', [idOf(b.id)]);
  need(old, 404, 'That project was not found.');
  need(pjMine(me, old), 403, 'Only the person who added this project or an admin can delete it.');
  await q('DELETE FROM projects WHERE id = $1', [old.id]);
  if (old.cal_event_id) await q('DELETE FROM cal_events WHERE id = $1', [old.cal_event_id]);
  return { ok: true };
}
async function projectBudget(me, b) {
  allow(me, 'team_manage');
  const n = money(b.budget);
  need(n !== null, 400, 'Please enter the budget as a number.');
  await q("INSERT INTO automation_status (key, value, updated_at) VALUES ('projects_budget', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [String(n)]);
  return { budget: n };
}

// ---------- router ----------
const ROUTES = {
  'POST /admin/update': update, 'POST /admin/assign': assign, 'POST /admin/reply': reply, 'POST /admin/create': create, 'POST /admin/edit': edit, 'POST /admin/delete': del, 'POST /admin/delete-many': delMany,
  'POST /admin/broadcast': broadcast, 'POST /admin/newsletters/save': newsQueueSave, 'POST /admin/newsletters/delete': newsQueueDelete, 'POST /admin/subscribers/edit': subEdit, 'POST /admin/content/save': contentSave,
  'POST /admin/admins/add': teamAdd, 'POST /admin/admins/update': teamUpdate, 'POST /admin/admins/remove': teamRemove, 'POST /admin/admins/name': teamName, 'POST /admin/admins/suspend': teamSuspend,
  'POST /calendar/event': eventSave, 'POST /calendar/event/approve': programApprove, 'POST /calendar/event/delete': eventDelete, 'POST /calendar/event/resend': eventResend, 'POST /calendar/task': taskSave, 'POST /calendar/task/done': taskDone, 'POST /calendar/task/delete': taskDelete,
  'POST /admin/reports/share/new': shareMake, 'POST /admin/reports/share/off': shareOff,
  'POST /members/updates': updatesList, 'POST /members/updates/approve': updatesApprove, 'POST /members/updates/dismiss': updatesDismiss,
  'POST /members/households': householdSuggest, 'POST /members/household': householdAnswer, 'POST /members/list': memberList, 'POST /members/find': memberFind, 'POST /members/save': memberSave, 'POST /members/delete': memberDelete, 'POST /members/merge': memberMerge, 'POST /members/read': memberRead, 'POST /members/import': memberImport,
  'POST /admin/cards/save': cardsSave, 'POST /admin/cards/key': cardsKey, 'POST /admin/cards/preview': cardsPreview,
  'POST /gx/admin/people': gxAdminPeople, 'POST /gx/admin/save': gxAdminSave, 'POST /gx/admin/draw': gxAdminDraw, 'POST /gx/admin/resend': gxAdminResend, 'POST /gx/admin/remove': gxAdminRemove, 'POST /gx/admin/delete': gxAdminDelete, 'POST /gx/admin/archive': gxAdminArchive, 'POST /gx/admin/wish': gxAdminWish,
  'POST /rsvp/event': rsvpEventSave, 'POST /rsvp/event/delete': rsvpEventDelete, 'POST /rsvp/responses': rsvpResponses, 'POST /rsvp/response/delete': rsvpResponseDelete, 'POST /rsvp/response/add': rsvpResponseAdd, 'POST /rsvp/response/update': rsvpResponseUpdate, 'POST /rsvp/key': rsvpKey,
  'POST /orders/item': orderItemSave, 'POST /orders/item/delete': orderItemDelete, 'POST /orders/list': orderList, 'POST /orders/add': orderAdd, 'POST /orders/update': orderUpdate,
  'POST /meetings/get': meetingGet, 'POST /meetings/save': meetingSave, 'POST /meetings/delete': meetingDelete, 'POST /meetings/motion': motionSave, 'POST /meetings/motion/delete': motionDelete,
  'POST /meetings/action': actionSave, 'POST /meetings/action/delete': actionDelete, 'POST /meetings/search': meetingSearch,
  'POST /orders/payments': payList, 'POST /orders/payments/resolve': payResolve, 'POST /orders/payments/key': payKeyNew,
  'POST /projects/save': projectSave, 'POST /projects/delete': projectDelete, 'POST /projects/approve': projectApprove, 'POST /projects/budget': projectBudget,
  'POST /projects/file/add': projectFileAdd, 'POST /projects/file/get': projectFileGet, 'POST /projects/file/delete': projectFileDelete,
};
const GETS = {
  'GET /admin/list': list, 'GET /admin/subscribers': subscribers, 'GET /admin/admins': team, 'GET /members': members, 'GET /calendar': calendar, 'GET /admin/reports': reportsGet, 'GET /admin/reports/share': shareGet, 'GET /projects': projects, 'GET /admin/newsletters': newsQueue,
  'GET /admin/content': async (me) => { allow(me, 'site_edit'); return { content: await contentRows() }; },
  'GET /admin/cards': cardsGet,
  'GET /rsvp/events': rsvpEvents,
  'GET /gx/admin': gxAdminList,
  'GET /orders': ordersGet,
  'GET /meetings': meetingsGet,
};
// ---------- mail cards through Lob (Jimmy, Nov 27, 2026: "sync the members to Lob") ----------
// Runs daily from /cron/reminders. Stays off until a team manager turns it on in Admin > Asset Library.
// Needs LOB_API_KEY in this function's environment (a test_ key prints nothing; a live_ key mails real cards).
// Each card goes once per person per period (lob_mail unique key), and a daily cap limits spending.
const LOB_URL = 'https://api.lob.com/v1/postcards';
const CARD_IMG = 'https://shekinahsda.org/assets/cards/';
export const CARDS = {
  birthday: { name: 'Birthday', hello: 'B&Ograve;n F&egrave;t' },
  visitor: { name: 'Visitor Welcome', hello: 'Byenveni' },
  'we-miss-you': { name: 'We Miss You', hello: 'Nou sonje ou' },
  christmas: { name: 'Christmas', hello: 'Jwaye Now&egrave;l' },
  'new-year': { name: 'New Year', hello: 'B&ograve;n Ane' },
  'supporter-thank-you': { name: 'Supporter Thank You', hello: 'M&egrave;si anpil' },
};
const CARD_DEFAULT = { on: false, mode: 'test', cards: Object.fromEntries(Object.keys(CARDS).map((k) => [k, true])), christmas_on: '12-08', new_year_on: '12-27', daily_cap: 50 };
const CHURCH_FROM = { name: 'Shekinah Haitian SDA Church', address_line1: '205 E Carver St', address_city: 'Alvarado', address_state: 'TX', address_zip: '76009', address_country: 'US' };
// Canada (Jimmy, Jan 1, 2027: "Add it to the system to ship to Canada"). Members have no country field, so a Canadian
// province code or a Canadian postal code (A1A 1A1) marks the address as Canada. USPS only takes 4x6 postcards abroad,
// so Canadian cards are the same design printed 4x6, and the address is checked with Lob's international check.
const CA_PROV = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];
export function isCanada(m) { return CA_PROV.includes(String(m.state || '').trim().toUpperCase()) || /^[A-Z]\d[A-Z]\s?\d[A-Z]\d$/i.test(String(m.zip || '').trim()); }
export function caZip(z) { const t = String(z || '').toUpperCase().replace(/\s+/g, ''); return /^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(t) ? t.slice(0, 3) + ' ' + t.slice(3) : String(z || '').trim(); }
// The 6x9 design shrunk to a 4x6 card (6.25 x 4.25 in with bleed).
// On the back, the 4x6 address block sits higher, so the church box under it is blanked (the return address prints there anyway).
export function card4x6(html, side) {
  return html.replace('body{width:9.25in;height:6.25in;margin:0;position:relative}', 'body{width:6.25in;height:4.25in;margin:0;position:relative;overflow:hidden}#sc{position:absolute;left:0;top:0;width:9.25in;height:6.25in;transform:scale(.68);-webkit-transform:scale(.68);transform-origin:0 0;-webkit-transform-origin:0 0}#cv{position:absolute;left:3.2in;top:1.66in;width:3.05in;height:2.59in;background:#fff}')
    .replace('<body>', '<body><div id="sc">').replace('</body>', '</div>' + (side === 'back' ? '<div id="cv"></div>' : '') + '</body>');
}
const hx = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// New Year goes to each home, not each person, and greets the family by name (Jimmy, Dec 26, 2026).
// Sizes shrink for long family names so they always fit (Great Vibes is about 0.44 em per letter, Cinzel caps about 0.58).
const fit = (len, max, room, per, gap = 0) => Math.max(0.12, Math.min(max, (room / Math.max(1, len) - gap) / per)).toFixed(3);
export function cardHtml(card, side, first, fam) {
  const top = '<html><head><meta charset="UTF-8"><style>*{margin:0;padding:0}body{width:9.25in;height:6.25in;margin:0;position:relative}#bg{position:absolute;left:0;top:0;width:9.25in;height:6.25in}';
  const famCard = card === 'new-year' && fam;
  if (side === 'front') {
    const words = CARDS[card].hello + (famCard ? ', Fanmi ' + hx(fam) : first ? ', ' + hx(first) : '') + '!';
    const size = fit(words.replace(/&[a-z]+;/gi, 'x').length, 0.27, 8.6, 0.6, 0.06);
    return top + "#n{position:absolute;left:0;top:3.5in;width:9.25in;text-align:center;font-family:'Cinzel',Georgia,serif;font-weight:700;font-size:" + size + "in;letter-spacing:.06in;color:#fff;white-space:nowrap;text-transform:uppercase}</style>"
      + '<link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@700&display=swap" rel="stylesheet"></head><body><img id="bg" src="' + CARD_IMG + card + '/front.jpg"><div id="n">' + words + '</div></body></html>';
  }
  if (famCard) {
    const line2 = hx(fam) + ' Family!';
    return top + "#g1,#g2{position:absolute;left:.5in;width:3.95in;font-family:'Great Vibes',cursive;color:#F2C25B;white-space:nowrap;overflow:hidden;line-height:1.25}#g1{top:1.70in;font-size:.5in}#g2{top:2.37in;font-size:" + fit(String(fam).length + 8, 0.5, 3.9, 0.47) + "in}</style>"
      + '<link href="https://fonts.googleapis.com/css2?family=Great+Vibes&display=swap" rel="stylesheet"></head><body><img id="bg" src="' + CARD_IMG + card + '/back.jpg"><div id="g1">Happy New Year,</div><div id="g2">' + line2 + '</div></body></html>';
  }
  return top + "#n{position:absolute;left:.5in;top:2.62in;width:3.9in;font-family:'Lora',Georgia,serif;font-size:.19in;color:#fff;white-space:nowrap;overflow:hidden}</style>"
    + '<link href="https://fonts.googleapis.com/css2?family=Lora&display=swap" rel="stylesheet"></head><body><img id="bg" src="' + CARD_IMG + card + '/back.jpg"><div id="n">Dear ' + (first ? hx(first) : 'Friend') + ',</div></body></html>';
}
// Keys are pasted by a team manager in Asset Library and kept in automation_status (never sent back to the browser).
async function lobKeys() {
  const r = await rows("SELECT key, value FROM automation_status WHERE key IN ('lob_key_test', 'lob_key_live')");
  const k = Object.fromEntries(r.map((x) => [x.key, x.value]));
  const env = process.env.LOB_API_KEY || '';
  return { test: k.lob_key_test || (env.startsWith('test_') ? env : ''), live: k.lob_key_live || (env.startsWith('live_') ? env : '') };
}
async function lobKey(st) { const k = await lobKeys(); return st.mode === 'live' ? k.live : k.test; }
async function cardSettings() {
  const r = await one("SELECT value FROM automation_status WHERE key = 'lob_cards'");
  let v = {}; try { v = r ? JSON.parse(r.value) : {}; } catch (e) { v = {}; }
  return { ...CARD_DEFAULT, ...v, cards: { ...CARD_DEFAULT.cards, ...(v.cards || {}) } };
}
const HAS_ADDR = "btrim(coalesce(address, '')) <> '' AND btrim(coalesce(city, '')) <> '' AND btrim(coalesce(state, '')) <> '' AND btrim(coalesce(zip, '')) <> ''";
const M_FIELDS = 'id, first_name, last_name, address, city, state, zip, status';
// New Year cards count for the coming year when sent from July on.
const nyPeriod = (today) => String(Number(today.slice(0, 4)) + (today.slice(5) >= '07-01' ? 1 : 0));
// One card per home, to "The <name> Family". The name comes from the Household field ("Jean family"), else the most common last name there.
export function cardHomes(list) {
  const homes = new Map();
  for (const m of list) {
    const k = String(m.address).toLowerCase().replace(/[^a-z0-9]/g, '') + '|' + String(m.zip).slice(0, 5);
    if (!homes.has(k)) homes.set(k, []);
    homes.get(k).push(m);
  }
  const most = (vals) => { const n = {}; let best = ''; for (const v of vals) { if (!v) continue; n[v] = (n[v] || 0) + 1; if (!best || n[v] > n[best]) best = v; } return best; };
  return [...homes.values()].map((ms) => {
    const fam = most(ms.map((m) => { const h = /^\s*(?:the\s+)?(.+?)\s+family\s*$/i.exec(m.household || ''); return h ? h[1].trim() : ''; }))
      || most(ms.map((m) => String(m.last_name || '').trim())) || String(ms[0].first_name || '').trim();
    return { m: { ...ms[0], fam }, ids: ms.map((m) => m.id), people: ms.map((m) => String(m.first_name || '').trim()).filter(Boolean) };
  });
}
// Who is due a card today. Returns [{ m, card, period }].
export async function cardsDue(st, today) {
  const y = today.slice(0, 4), md = today.slice(5), out = [];
  const add = (list, card, period) => list.forEach((m) => out.push({ m, card, period }));
  const c = st.cards;
  // Birthday: a week ahead so the card arrives in time.
  if (c.birthday) add(await rows(`SELECT ${M_FIELDS}, to_char(($1::date + 7), 'YYYY') AS y FROM members WHERE ${HAS_ADDR} AND status <> 'Transferred out' AND birthday IS NOT NULL AND to_char(birthday, 'MM-DD') = to_char($1::date + 7, 'MM-DD')`, [today]), 'birthday', null);
  if (c.visitor) add(await rows(`SELECT ${M_FIELDS} FROM members WHERE ${HAS_ADDR} AND status = 'Visitor' AND created_at >= $1::date - 30`, [today]), 'visitor', 'once');
  if (c['we-miss-you']) add(await rows(`SELECT ${M_FIELDS} FROM members WHERE ${HAS_ADDR} AND status = 'Inactive'`), 'we-miss-you', y);
  if (c['supporter-thank-you']) add(await rows(`SELECT ${M_FIELDS} FROM members WHERE ${HAS_ADDR} AND status = 'Donor'`), 'supporter-thank-you', y);
  const family = async () => rows(`SELECT ${M_FIELDS} FROM members WHERE ${HAS_ADDR} AND status <> 'Transferred out'`);
  if (c.christmas && md === st.christmas_on) add(await family(), 'christmas', y);
  if (c['new-year'] && md === st.new_year_on) {
    const per = nyPeriod(today);
    for (const h of cardHomes(await rows(`SELECT ${M_FIELDS}, household FROM members WHERE ${HAS_ADDR} AND status <> 'Transferred out' ORDER BY id`))) out.push({ m: h.m, card: 'new-year', period: per, ids: h.ids });
  }
  out.forEach((x) => { if (!x.period) x.period = x.m.y; });
  // Drop the ones already mailed (or tried) for that period.
  if (!out.length) return out;
  const done = await rows('SELECT member_id, card, period FROM lob_mail WHERE member_id::text IN (SELECT jsonb_array_elements_text($1::jsonb))', [JSON.stringify([...new Set(out.flatMap((x) => (x.ids || [x.m.id]).map(String)))])]);
  const seen = new Set(done.map((d) => d.member_id + '|' + d.card + '|' + d.period));
  const stop = await noMail();
  // A person on the do not mail list gets no card, and their home gets no New Year card.
  return out.filter((x) => !(x.ids || [x.m.id]).some((id) => seen.has(id + '|' + x.card + '|' + x.period) || stop.has(Number(id))));
}
async function lobSend(x, claim, key) {
  const m = x.m, ca = isCanada(m), sz = (h, side) => (ca ? card4x6(h, side) : h);
  const r = await fetch(LOB_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64'), 'Idempotency-Key': 'shk-card-' + claim },
    body: JSON.stringify({
      description: CARDS[x.card].name + ' card for member ' + m.id,
      to: { name: str(m.fam ? 'The ' + m.fam + ' Family' : (m.first_name || '') + ' ' + (m.last_name || ''), 40), address_line1: str(m.address, 64), address_city: str(m.city, 200), address_state: str(m.state, 2).toUpperCase(),
        address_zip: ca ? caZip(m.zip) : str(m.zip, 10), address_country: ca ? 'CA' : 'US' },
      from: CHURCH_FROM, size: ca ? '4x6' : '6x9', use_type: 'marketing',
      front: sz(cardHtml(x.card, 'front', m.first_name, m.fam)), back: sz(cardHtml(x.card, 'back', m.first_name, m.fam), 'back'),
      metadata: { member_id: String(m.id), card: x.card },
    }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  return r.ok ? { ok: true, id: j.id } : { ok: false, detail: str((j.error && j.error.message) || ('HTTP ' + r.status), 300) };
}
export async function cardsRun() {
  const st = await cardSettings();
  if (!st.on) return { on: false };
  const key = await lobKey(st);
  if (!key) return { on: true, error: 'No Lob ' + st.mode + ' key yet' };
  const today = (await one("SELECT to_char((now() AT TIME ZONE 'America/Chicago')::date, 'YYYY-MM-DD') AS d")).d;
  const due = (await cardsDue(st, today)).slice(0, Math.max(0, Math.min(Number(st.daily_cap) || 0, 500)));
  let sent = 0, failed = 0;
  for (const x of due) {
    // Claim first so a second run can never mail the same card twice.
    const claim = await wrote("INSERT INTO lob_mail (member_id, card, period) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id", [x.m.id, x.card, x.period], 'id');
    if (!claim) continue;
    const r = await lobSend(x, claim.id, key);
    await q('UPDATE lob_mail SET status = $2, lob_id = $3, detail = $4, mode = $5 WHERE id = $1', [claim.id, r.ok ? 'sent' : 'failed', r.id || null, r.detail || '', key.startsWith('live_') ? 'live' : 'test']);
    r.ok ? sent++ : failed++;
  }
  return { on: true, due: due.length, sent, failed };
}
// Send cards by hand (Jimmy, Dec 26, 2026: "I want to choose who I send it to"). Admin > Asset Library > Send cards now.
// Runs in the members function. Uses the same Lob key and Test or Live switch as automatic mailing.
// New Year is chosen by home; every other card by person. A person or home gets the same card at most once a day
// (New Year once a year, shared with automatic mailing), so a double click never mails twice. A failed card can be tried again.
// Do not mail list (Jimmy, Dec 27, 2026): people who asked not to get cards.
async function noMail() { return new Set((await rows('SELECT member_id FROM lob_nomail')).map((r) => Number(r.member_id))); }
// Monthly spending limit for real cards (Jimmy: no more than $30 a month).
const CARD_LIMIT = 30;
async function cardLimit() {
  const r = await one("SELECT value FROM automation_status WHERE key = 'lob_month_limit'");
  const n = r ? Number(r.value) : NaN;
  return n >= 0 && n < 100000 ? n : CARD_LIMIT;
}
async function monthSpent(price) {
  const r = await one(`SELECT coalesce(sum(coalesce(cost, $1)), 0) AS c FROM lob_mail WHERE status = 'sent' AND mode = 'live'
    AND date_trunc('month', created_at AT TIME ZONE 'America/Chicago') = date_trunc('month', now() AT TIME ZONE 'America/Chicago')`, [price]);
  return Math.round(Number(r.c) * 1000) / 1000;
}
// How many more real cards fit under the limit this month.
async function cardRoom(price) { const lim = await cardLimit(), spent = await monthSpent(price); return { lim, spent, room: Math.max(0, Math.floor((lim - spent + 1e-6) / price)) }; }
const addrKey = (m) => [m.address, m.city, m.state, m.zip].map((v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '')).join('|');
const ADDR_WORDS = { deliverable: 'Address OK', deliverable_unnecessary_unit: 'Address OK', deliverable_incorrect_unit: 'Check the apartment number', deliverable_missing_unit: 'Missing apartment number', undeliverable: 'Address not found' };
// Verify addresses with Lob (USPS data). Uses the live key when saved (test keys only return sample answers).
const INTL_WORDS = { deliverable: 'deliverable', deliverable_missing_info: 'deliverable_missing_unit', undeliverable: 'undeliverable', no_match: 'undeliverable' };
async function lobVerify(m, key) {
  if (isCanada(m)) {
    const r = await fetch('https://api.lob.com/v1/intl_verifications', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64') },
      body: JSON.stringify({ primary_line: str(m.address, 200), city: str(m.city, 200), state: str(m.state, 40), postal_code: caZip(m.zip), country: 'CA' }), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Fail(502, 'Address check failed: ' + str((j.error && j.error.message) || ('HTTP ' + r.status), 200));
    const fixed = [j.primary_line, j.secondary_line].filter(Boolean).join(' ') + (j.last_line ? ', ' + j.last_line : '') + ', Canada';
    return { result: INTL_WORDS[j.deliverability] || 'undeliverable', fixed: str(fixed, 300) };
  }
  const r = await fetch('https://api.lob.com/v1/us_verifications', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64') },
    body: JSON.stringify({ primary_line: str(m.address, 200), city: str(m.city, 200), state: str(m.state, 2), zip_code: str(m.zip, 10) }), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Fail(502, 'Address check failed: ' + str((j.error && j.error.message) || ('HTTP ' + r.status), 200));
  const fixed = [j.primary_line, j.secondary_line].filter(Boolean).join(' ') + (j.last_line ? ', ' + j.last_line : '');
  return { result: str(j.deliverability, 40) || 'undeliverable', fixed: str(fixed, 300) };
}
async function cardsVerify(me, b) {
  allowCards(me);
  const card = str(b && b.card, 40); need(CARDS[card], 400, 'Please pick a card.');
  const keys = Array.isArray(b && b.keys) ? [...new Set(b.keys.map(String))].slice(0, 40) : [];
  need(keys.length, 400, 'Please choose at least one person.');
  const k = await lobKeys(), key = k.live || k.test; need(key, 400, 'Add a Lob key first.');
  const pick = new Map((await cardTargets(card, await todayCt())).map((t) => [t.key, t]));
  let checked = 0;
  for (const id of keys) {
    const t = pick.get(id); if (!t) continue;
    const v = await lobVerify(t.m, key);
    for (const mid of t.ids) await q(`INSERT INTO lob_addr (member_id, addr, result, fixed, checked_at) VALUES ($1, $2, $3, $4, now())
      ON CONFLICT (member_id) DO UPDATE SET addr = excluded.addr, result = excluded.result, fixed = excluded.fixed, checked_at = now()`, [mid, addrKey(t.m), v.result, v.fixed]);
    checked++;
  }
  return { checked, sample: !k.live };
}
// Delivery status from USPS scans that Lob passes on. Only real (live) cards get scans. Checked when the list opens, at most every 6 hours per card.
const TRACK_WORDS = { 'Delivered': 'Delivered', 'Processed for Delivery': 'Out for delivery', 'In Local Area': 'At local post office', 'In Transit': 'In the mail', 'Mailed': 'Mailed', 'Re-Routed': 'Re-routed', 'Returned to Sender': 'Returned to church' };
async function cardsTrack(card, limit = 20) {
  const key = (await lobKeys()).live; if (!key) return;
  // card null = every card (the dashboard and the daily run).
  const due = await rows(`SELECT id, lob_id FROM lob_mail WHERE ($1::text IS NULL OR card = $1) AND status = 'sent' AND mode = 'live' AND lob_id IS NOT NULL
    AND track NOT LIKE 'Delivered%' AND track NOT LIKE 'Returned%'
    AND created_at > now() - interval '60 days' AND (track_at IS NULL OR track_at < now() - interval '6 hours') ORDER BY track_at NULLS FIRST LIMIT $2`, [card || null, limit]);
  await Promise.all(due.map(async (d) => {
    try {
      const r = await fetch('https://api.lob.com/v1/postcards/' + encodeURIComponent(d.lob_id), { headers: { Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64') }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) return;
      const j = await r.json(), ev = (j.tracking_events || []).filter((e) => e && e.name).sort((a, b) => String(a.time || '').localeCompare(String(b.time || ''))).pop();
      const label = ev ? (TRACK_WORDS[ev.name] || str(ev.name, 40)) + (ev.time ? ' ' + String(ev.time).slice(0, 10) : '') : j.expected_delivery_date ? 'Printing, expected ' + String(j.expected_delivery_date).slice(0, 10) : 'Printing';
      await q('UPDATE lob_mail SET track = $2, track_at = now() WHERE id = $1', [d.id, str(label, 80)]);
    } catch (e) { /* try again next time */ }
  }));
}
async function cardTargets(card, today) {
  if (card === 'new-year') {
    const homes = cardHomes(await rows(`SELECT ${M_FIELDS}, household FROM members WHERE ${HAS_ADDR} AND status <> 'Transferred out' ORDER BY id`));
    return homes.map((h) => ({ key: String(h.m.id), m: h.m, ids: h.ids, name: 'The ' + h.m.fam + ' Family', detail: h.people.join(', '), period: nyPeriod(today) }));
  }
  const ms = await rows(`SELECT ${M_FIELDS} FROM members WHERE ${HAS_ADDR} AND status <> 'Transferred out' ORDER BY lower(last_name), lower(first_name), id`);
  return ms.map((m) => ({ key: String(m.id), m, ids: [m.id], name: ((m.first_name || '') + ' ' + (m.last_name || '')).trim(), detail: m.status || '', period: 'm' + today }));
}
// Open the printed card (Lob's PDF proof) for one mailing. The link Lob gives expires, so it is fetched when asked.
async function cardsView(me, b) {
  allowCards(me);
  const row = await one("SELECT lob_id, mode FROM lob_mail WHERE id = $1 AND status = 'sent'", [Number(b && b.id) || 0]);
  need(row && row.lob_id, 404, 'That card was not found.');
  const k = await lobKeys(), key = row.mode === 'live' ? k.live : k.test;
  need(key, 400, 'The Lob ' + row.mode + ' key is missing.');
  const r = await fetch('https://api.lob.com/v1/postcards/' + encodeURIComponent(row.lob_id), { headers: { Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64') }, signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => ({}));
  need(r.ok && j.url, 502, 'Lob has not made the picture of this card yet. Try again in a few minutes.');
  return { url: j.url };
}
// Cost of one real card (print + First Class postage). Lob does not send the price back, so it is kept here and
// stamped on each card when it is mailed. Lob's Developer plan rate for a 6x9 First Class postcard was $1.03 in Dec 2026.
const CARD_PRICE = 1.03;
async function cardPrice() {
  const r = await one("SELECT value FROM automation_status WHERE key = 'lob_price'");
  const n = r ? Number(r.value) : NaN;
  return n > 0 && n < 20 ? n : CARD_PRICE;
}
async function cardsPriceSave(me, b) {
  allow(me, 'team_manage');
  const n = Math.round(Number(b && b.price) * 1000) / 1000;
  need(n > 0 && n < 20, 400, 'Please enter a price per card, like 1.03.');
  await q("INSERT INTO automation_status (key, value, updated_at) VALUES ('lob_price', $1, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()", [String(n)]);
  return { price: n };
}
// The cards dashboard: real cards only (practice sends cost nothing and are left out).
async function cardsStats(me) {
  allowCards(me);
  try { await cardsTrack(null, 25); } catch (e) { /* show what we have */ }
  const price = await cardPrice(), rm = await cardRoom(price);
  const s = await one(`SELECT
      count(*) FILTER (WHERE m) AS month_n, coalesce(sum(c) FILTER (WHERE m), 0) AS month_cost,
      count(*) FILTER (WHERE y) AS year_n, coalesce(sum(c) FILTER (WHERE y), 0) AS year_cost,
      count(*) FILTER (WHERE track LIKE 'Delivered%') AS delivered,
      count(*) FILTER (WHERE track NOT LIKE 'Delivered%' AND track NOT LIKE 'Returned%') AS on_way,
      count(*) FILTER (WHERE track LIKE 'Returned%') AS returned
    FROM (SELECT coalesce(cost, $1) AS c, track,
      date_trunc('month', created_at AT TIME ZONE 'America/Chicago') = date_trunc('month', now() AT TIME ZONE 'America/Chicago') AS m,
      date_trunc('year', created_at AT TIME ZONE 'America/Chicago') = date_trunc('year', now() AT TIME ZONE 'America/Chicago') AS y
      FROM lob_mail WHERE status = 'sent' AND mode = 'live') x`, [price]);
  const failed = Number((await one("SELECT count(*)::int AS n FROM lob_mail WHERE status = 'failed' AND mode = 'live' AND created_at > now() - interval '60 days'")).n);
  const badAddr = await rows(`SELECT m.first_name, m.last_name FROM lob_addr a JOIN members m ON m.id = a.member_id
    WHERE a.result = 'undeliverable' AND m.status <> 'Transferred out' ORDER BY m.last_name, m.first_name LIMIT 50`);
  const recent = await rows(`SELECT l.id, l.card, l.track, l.status, l.detail, coalesce(l.cost, $1) AS cost, to_char(l.created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS d,
      m.first_name, m.last_name, m.household FROM lob_mail l LEFT JOIN members m ON m.id = l.member_id
    WHERE l.mode = 'live' ORDER BY l.created_at DESC LIMIT 15`, [price]);
  const last = await one("SELECT value FROM automation_status WHERE key = 'lob_auto_last'");
  return {
    price, limit: rm.lim, room: rm.room, auto: await autoOn(), autoLast: last ? JSON.parse(last.value) : null,
    month: { n: Number(s.month_n), cost: Number(s.month_cost) }, year: { n: Number(s.year_n), cost: Number(s.year_cost) },
    delivered: Number(s.delivered), onWay: Number(s.on_way), returned: Number(s.returned), failed,
    badAddr: badAddr.map((x) => ((x.first_name || '') + ' ' + (x.last_name || '')).trim()),
    recent: recent.map((r) => ({ id: Number(r.id), card: r.card, d: r.d, cost: Number(r.cost), ok: r.status === 'sent', track: r.track || '', detail: r.detail || '',
      name: r.card === 'new-year' && r.last_name ? 'The ' + r.last_name + ' Family' : ((r.first_name || '') + ' ' + (r.last_name || '')).trim() })),
  };
}
// Add or take someone off the do not mail list. For New Year the key is the home; everyone at that home is marked.
async function cardsNoMail(me, b) {
  allowCards(me);
  const card = str(b && b.card, 40); need(CARDS[card], 400, 'Please pick a card.');
  const t = (await cardTargets(card, await todayCt())).find((x) => x.key === String(b && b.key));
  need(t, 404, 'That person was not found.');
  if (b.stop) for (const id of t.ids) await q('INSERT INTO lob_nomail (member_id, added_by) VALUES ($1, $2) ON CONFLICT (member_id) DO NOTHING', [id, me.email]);
  else await q('DELETE FROM lob_nomail WHERE member_id IN (SELECT jsonb_array_elements_text($1::jsonb)::int)', [JSON.stringify(t.ids.map(Number))]);
  return { ok: true, stop: !!b.stop };
}
async function cardsLimitSave(me, b) {
  allow(me, 'team_manage');
  const n = Math.round(Number(b && b.limit) * 100) / 100;
  need(n >= 0 && n < 100000, 400, 'Please enter a monthly limit in dollars, like 30.');
  await q("INSERT INTO automation_status (key, value, updated_at) VALUES ('lob_month_limit', $1, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()", [String(n)]);
  return { limit: n };
}
// Automatic mailing now runs here (moved from the main server, Dec 27, 2026). Its on/off switch is its own
// setting, so the old sender in the main server (which reads lob_cards.on) never mails again.
async function autoOn() { const r = await one("SELECT value FROM automation_status WHERE key = 'lob_auto'"); return !!(r && r.value === 'on'); }
async function cardsAuto(me, b) {
  allow(me, 'team_manage');
  if (b && typeof b.on === 'boolean') await q("INSERT INTO automation_status (key, value, updated_at) VALUES ('lob_auto', $1, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()", [b.on ? 'on' : 'off']);
  return { on: await autoOn() };
}
// Who the automatic run would mail today (same rules as the run itself).
async function cardsPreviewNow(me) {
  allowCards(me);
  const st = await cardSettings(), today = await todayCt(), due = await cardsDue(st, today);
  return { due: due.map((x) => ({ card: x.card, name: x.m.fam ? 'The ' + x.m.fam + ' Family' : ((x.m.first_name || '') + ' ' + (x.m.last_name || '')).trim(), city: x.m.city })), cap: st.daily_cap };
}
// Daily Neon trigger: refresh delivery status, then mail what is due if automatic mailing is on.
// The path carries a secret so nobody else can start a run. Runs are safe to repeat: every card is claimed first.
export async function cardsCron() {
  try { await cardsTrack(null, 60); } catch (e) { /* tracking can wait */ }
  if (!(await autoOn())) return { on: false };
  const st = await cardSettings(), key = await lobKey(st);
  if (!key) return { on: true, error: 'No Lob ' + st.mode + ' key yet' };
  const mode = key.startsWith('live_') ? 'live' : 'test', price = await cardPrice(), today = await todayCt();
  let due = await cardsDue(st, today), held = 0;
  const cap = Math.max(0, Math.min(Number(st.daily_cap) || 0, 500));
  if (due.length > cap) due = due.slice(0, cap);
  if (mode === 'live') { const rm = await cardRoom(price); if (due.length > rm.room) { held = due.length - rm.room; due = due.slice(0, rm.room); } }
  let sent = 0, failed = 0;
  for (const x of due) {
    const r = await mailOne({ m: x.m, ids: x.ids || [x.m.id], period: x.period }, x.card, key, mode, price);
    if (r.ok) sent++; else if (!r.skip) failed++;
  }
  await q("INSERT INTO automation_status (key, value, updated_at) VALUES ('lob_auto_last', $1, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()", [JSON.stringify({ today, mode, sent, failed, held })]);
  return { on: true, mode, due: due.length + held, sent, failed, held };
}
async function cardsPeople(me, b) {
  allowCards(me);
  const card = str(b && b.card, 40); need(CARDS[card], 400, 'Please pick a card.');
  const st = await cardSettings(), today = await todayCt(), list = await cardTargets(card, today);
  await cardsTrack(card);
  const sent = await rows(`SELECT DISTINCT ON (member_id) member_id, to_char(created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS d, mode, track, id
    FROM lob_mail WHERE card = $1 AND status = 'sent' ORDER BY member_id, created_at DESC`, [card]);
  const last = Object.fromEntries(sent.map((x) => [String(x.member_id), x]));
  const adr = Object.fromEntries((await rows("SELECT member_id, addr, result, fixed, to_char(checked_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS d FROM lob_addr")).map((x) => [String(x.member_id), x]));
  const stop = await noMail();
  const missing = Number((await one(`SELECT count(*)::int AS n FROM members WHERE NOT (${HAS_ADDR}) AND status <> 'Transferred out'`)).n);
  return {
    card, mode: st.mode, ready: !!(await lobKey(st)), missing, today, price: await cardPrice(), room: (await cardRoom(await cardPrice())).room, limit: await cardLimit(),
    items: list.map((t) => {
      const l = t.ids.map((id) => last[String(id)]).filter(Boolean).sort((a, b) => a.d.localeCompare(b.d)).pop();
      const a = adr[String(t.m.id)], ak = a && a.addr === addrKey(t.m) ? a : null;
      return { key: t.key, name: t.name, detail: t.detail, address: [t.m.address, t.m.city].filter(Boolean).join(', ') + (isCanada(t.m) ? ', Canada (4x6 card)' : ''), canada: isCanada(t.m),
        last: l ? l.d : '', test: !!(l && l.mode === 'test'), track: l ? l.track : '', mail: l ? Number(l.id) : 0, nomail: t.ids.some((id) => stop.has(Number(id))),
        check: ak ? { ok: /^deliverable(_unnecessary_unit)?$/.test(ak.result), bad: ak.result === 'undeliverable', text: ADDR_WORDS[ak.result] || ak.result, fixed: ak.fixed, on: ak.d } : null };
    }),
  };
}
// Mails one card to one person or home: address check for real cards, claim (never twice), send, record cost.
async function mailOne(t, card, key, mode, price) {
  if (mode === 'live') {
    let a = await one('SELECT addr, result FROM lob_addr WHERE member_id = $1', [t.m.id]);
    if (!a || a.addr !== addrKey(t.m)) {
      try { const v = await lobVerify(t.m, key); a = { result: v.result };
        for (const mid of t.ids) await q(`INSERT INTO lob_addr (member_id, addr, result, fixed, checked_at) VALUES ($1, $2, $3, $4, now())
          ON CONFLICT (member_id) DO UPDATE SET addr = excluded.addr, result = excluded.result, fixed = excluded.fixed, checked_at = now()`, [mid, addrKey(t.m), v.result, v.fixed]);
      } catch (e) { a = null; }
    }
    if (a && a.result === 'undeliverable') return { ok: false, detail: 'Address not found, please fix it in Members' };
  }
  const claim = await wrote("INSERT INTO lob_mail (member_id, card, period) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id", [t.m.id, card, t.period], 'id');
  if (!claim) return { ok: false, skip: true, detail: card === 'new-year' ? 'Already sent this year' : 'Already sent today' };
  const r = await lobSend({ m: t.m, card }, claim.id, key);
  await q('UPDATE lob_mail SET cost = $6, status = $2, lob_id = $3, detail = $4, mode = $5, period = CASE WHEN $2 = \'failed\' THEN period || \'-failed-\' || id WHEN $5 = \'test\' THEN period || \'-test-\' || id ELSE period END WHERE id = $1',
    [claim.id, r.ok ? 'sent' : 'failed', r.id || null, r.detail || '', mode, r.ok && mode === 'live' ? price : 0]);
  return { ok: r.ok, detail: r.detail || '' };
}
async function cardsSend(me, b) {
  allowCards(me);
  const card = str(b && b.card, 40); need(CARDS[card], 400, 'Please pick a card.');
  const keys = Array.isArray(b && b.keys) ? [...new Set(b.keys.map(String))].slice(0, 40) : [];
  need(keys.length, 400, 'Please choose at least one person.');
  const st = await cardSettings(), key = await lobKey(st);
  need(key, 400, 'Add the Lob ' + st.mode + ' key first.');
  const today = await todayCt(), pick = new Map((await cardTargets(card, today)).map((t) => [t.key, t]));
  const mode = key.startsWith('live_') ? 'live' : 'test', results = [], price = await cardPrice(), stop = await noMail();
  if (mode === 'live') {
    const want = keys.filter((k) => pick.has(k) && !pick.get(k).ids.some((id) => stop.has(Number(id)))).length, rm = await cardRoom(price);
    need(want <= rm.room, 400, 'That would go over your monthly limit of $' + rm.lim.toFixed(2) + '. $' + rm.spent.toFixed(2) + ' is spent this month, so you can mail ' + rm.room + ' more card' + (rm.room === 1 ? '' : 's') + ' until next month.');
  }
  for (const k of keys) {
    const t = pick.get(k);
    if (!t) { results.push({ key: k, ok: false, detail: 'No mailing address' }); continue; }
    if (t.ids.some((id) => stop.has(Number(id)))) { results.push({ key: k, name: t.name, ok: false, detail: 'On the do not mail list' }); continue; }
    const r = await mailOne(t, card, key, mode, price);
    results.push({ key: k, name: t.name, ok: r.ok, detail: r.detail });
  }
  return { mode, sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}
async function cardsGet(me) {
  allow(me, 'team_manage');
  const k = await lobKeys(), st = await cardSettings();
  const recent = await rows(`SELECT l.id, l.card, l.period, l.status, l.mode, l.detail, l.lob_id, to_char(l.created_at, 'YYYY-MM-DD HH24:MI') AS at, m.first_name, m.last_name
    FROM lob_mail l LEFT JOIN members m ON m.id = l.member_id ORDER BY l.id DESC LIMIT 60`);
  const tail = (v) => (v ? v.slice(-4) : '');
  return { settings: st, keys: { test: tail(k.test), live: tail(k.live) }, key: (st.mode === 'live' ? k.live : k.test) ? st.mode : '', recent, cards: CARDS };
}
async function cardsSave(me, b) {
  allow(me, 'team_manage');
  const old = await cardSettings(), n = (b && b.settings) || {};
  const v = {
    on: typeof n.on === 'boolean' ? n.on : old.on,
    mode: n.mode === 'live' || n.mode === 'test' ? n.mode : old.mode,
    cards: Object.fromEntries(Object.keys(CARDS).map((k) => [k, n.cards && typeof n.cards[k] === 'boolean' ? n.cards[k] : old.cards[k]])),
    christmas_on: MMDD.test(n.christmas_on || '') ? n.christmas_on : old.christmas_on,
    new_year_on: MMDD.test(n.new_year_on || '') ? n.new_year_on : old.new_year_on,
    daily_cap: Number.isFinite(Number(n.daily_cap)) ? Math.max(0, Math.min(500, Math.round(Number(n.daily_cap)))) : old.daily_cap,
  };
  await q(`INSERT INTO automation_status (key, value, updated_at) VALUES ('lob_cards', $1, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [JSON.stringify({ ...v, updated_by: me.email })]);
  return { settings: v };
}
async function cardsKey(me, b) {
  allow(me, 'team_manage');
  const mode = b && b.mode === 'live' ? 'live' : 'test', key = str(b && b.key, 200);
  if (!key) { await q('DELETE FROM automation_status WHERE key = $1', ['lob_key_' + mode]); return { ok: true, removed: mode }; }
  need(new RegExp('^' + mode + '_[A-Za-z0-9]{10,}$').test(key), 400, mode === 'live' ? 'That is not a Lob live secret key. It starts with live_' : 'That is not a Lob test secret key. It starts with test_');
  await q(`INSERT INTO automation_status (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, ['lob_key_' + mode, key]);
  return { ok: true, mode, last4: key.slice(-4) };
}
async function cardsPreview(me) {
  allow(me, 'team_manage');
  const st = await cardSettings();
  const today = (await one("SELECT to_char((now() AT TIME ZONE 'America/Chicago')::date, 'YYYY-MM-DD') AS d")).d;
  const due = await cardsDue({ ...st, cards: st.cards }, today);
  return { today, cap: st.daily_cap, due: due.map((x) => ({ card: x.card, name: x.m.fam ? 'The ' + x.m.fam + ' Family' : ((x.m.first_name || '') + ' ' + (x.m.last_name || '')).trim(), city: x.m.city })) };
}
// ---------- RSVP (Jimmy, Nov 27, 2026): events made in Admin > RSVP, people answer from a QR code ----------
// Only events created here take RSVPs. One answer per email per event: a second answer updates the first.
const RSVP_COLS = "id, code, title, to_char(starts_on, 'YYYY-MM-DD') AS date, start_time AS time, location, description, closed, created_by, created_at";
const RSVP_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const rsvpEdit = (me) => need(!!(me.perms.calendar_edit || me.perms.team_manage), 403, 'You do not have permission to change RSVP events.');
async function rsvpEvents(me) {
  const events = await rows(`SELECT e.id, e.code, e.title, to_char(e.starts_on, 'YYYY-MM-DD') AS date, e.start_time AS time, e.location, e.description, e.closed, e.created_by, e.created_at,
      (e.starts_on < (now() AT TIME ZONE 'America/Chicago')::date) AS past,
      (SELECT count(*) FROM rsvps r WHERE r.event_id = e.id AND r.coming)::int AS responses,
      (SELECT count(*) FROM rsvps r WHERE r.event_id = e.id AND NOT r.coming)::int AS declined,
      (SELECT coalesce(sum(guests), 0) FROM rsvps r WHERE r.event_id = e.id AND r.coming)::int AS people
    FROM rsvp_events e ORDER BY e.starts_on DESC, e.id DESC`);
  const out = { events, can_edit: !!(me.perms.calendar_edit || me.perms.team_manage) };
  if (me.perms.team_manage) { const k = await one("SELECT value, to_char(updated_at, 'Mon DD') AS d FROM automation_status WHERE key = 'gh_dispatch_key'"); out.preview_key = k && k.value ? { on: true, last4: k.value.slice(-4), since: k.d } : { on: false }; }
  return out;
}
// Instant share previews (Jimmy, Dec 13, 2026): GitHub often skips the 10 minute schedule of the share page job,
// so saving an event starts that job right away when an admin has saved a GitHub key (Actions write on this one repo).
const GH_JOB = 'https://api.github.com/repos/peremis20/shekinahchurch/actions/workflows/rsvp-pages.yml/dispatches';
async function ghKick(key) {
  try {
    const r = await fetch(GH_JOB, { method: 'POST', headers: { Authorization: 'Bearer ' + key, Accept: 'application/vnd.github+json', 'User-Agent': 'shekinah-api', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: 'main' }), signal: AbortSignal.timeout(6000) });
    return r.status;
  } catch { return 0; }
}
async function rsvpPreviewKick() {
  const k = await one("SELECT value FROM automation_status WHERE key = 'gh_dispatch_key'");
  return k && k.value ? (await ghKick(k.value)) === 204 : false;
}
// Fast share previews (Jimmy, Dec 13, 2026): the admin draws the banner in the browser and sends it with the save.
// With the GitHub key (Contents: Read and write on this repo) the function commits rsvp/<code>/ itself in one commit,
// so the page is live after GitHub Pages publishes (about a minute) instead of waiting for the Actions job.
// It writes the same index.html and .banner stamp as _build/tools/rsvp_pages.py, so that job finds nothing to change.
const GH_API = 'https://api.github.com/repos/peremis20/shekinahchurch';
const pyEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function pyDate(d, long = true) {
  const [y, m, day] = d.split('-').map(Number), w = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
  return long ? `${DAYS[w]}, ${MONTHS[m - 1]} ${day}, ${y}` : `${DAYS[w].slice(0, 3)}, ${MONTHS[m - 1].slice(0, 3)} ${day}`;
}
function pyTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
function rsvpStamp(e) {
  const sig = '[' + [e.title, e.date, e.time, e.location].map((v) => JSON.stringify(v === undefined ? null : v)).join(', ') + ']';
  return createHash('sha1').update(sig).digest('hex').slice(0, 8);
}
function rsvpPage(template, e, v) {
  const url = `${SITE}/rsvp/${e.code}/`, title = `You're invited: ${e.title}`;
  const when = pyDate(e.date, false) + (e.time ? ' at ' + pyTime(e.time) : '');
  let desc = when + (e.location ? ', ' + e.location : '') + '. ' + (e.description || '').trim();
  desc = desc.replace(/\s+/g, ' ').trim();
  if (desc.length > 190) { const c = desc.slice(0, 187), i = c.lastIndexOf(' '); desc = (i >= 0 ? c.slice(0, i) : c) + '...'; }
  desc += ' Tap to RSVP.';
  const img = `${SITE}/rsvp/${e.code}/share.png?v=${v}`, q = pyEsc;
  const tags = `<link rel="canonical" href="${q(url)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Shekinah Haitian SDA Church">`
    + `<meta property="og:title" content="${q(title)}"><meta property="og:description" content="${q(desc)}"><meta property="og:url" content="${q(url)}">`
    + `<meta property="og:image" content="${q(img)}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`
    + `<meta property="og:image:alt" content="${q(title)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${q(title)}">`
    + `<meta name="twitter:description" content="${q(desc)}"><meta name="twitter:image" content="${q(img)}">`;
  let out = template.replace('<title>RSVP | Shekinah SDA Church</title>', () => `<title>${q(title)} | Shekinah SDA Church</title>`);
  out = out.replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${q(desc)}">`);
  return out.replace('<meta charset="utf-8">', () => '<meta charset="utf-8">' + tags);
}
async function gh(key, method, path, data, raw) {
  const r = await fetch(GH_API + path, { method, headers: { Authorization: 'Bearer ' + key, Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json', 'User-Agent': 'shekinah-api', 'X-GitHub-Api-Version': '2022-11-28', ...(data ? { 'Content-Type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('github ' + method + ' ' + path + ' ' + r.status);
  return raw ? r.text() : r.json();
}
// Returns true when the share page was committed.
async function rsvpPublish(key, e, png) {
  try {
    const b64 = String(png || '').replace(/^data:image\/png;base64,/, '');
    if (!/^[A-Za-z0-9+/=]{1000,}$/.test(b64) || !/^[a-z0-9]{4,12}$/.test(e.code) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return false;
    const ev = { ...e, time: e.time || '', location: e.location || '', description: e.description || '' };
    const v = rsvpStamp(e);
    const template = await gh(key, 'GET', '/contents/rsvp/index.html?ref=main', null, true);
    const ref = await gh(key, 'GET', '/git/ref/heads/main');
    const base = await gh(key, 'GET', '/git/commits/' + ref.object.sha);
    const blob = await gh(key, 'POST', '/git/blobs', { content: b64, encoding: 'base64' });
    const dir = 'rsvp/' + e.code + '/';
    const tree = await gh(key, 'POST', '/git/trees', { base_tree: base.tree.sha, tree: [
      { path: dir + 'share.png', mode: '100644', type: 'blob', sha: blob.sha },
      { path: dir + 'index.html', mode: '100644', type: 'blob', content: rsvpPage(template, ev, v) },
      { path: dir + '.banner', mode: '100644', type: 'blob', content: v },
    ] });
    const c = await gh(key, 'POST', '/git/commits', { message: 'RSVP share page: ' + e.code, tree: tree.sha, parents: [ref.object.sha] });
    await gh(key, 'PATCH', '/git/refs/heads/main', { sha: c.sha });
    return true;
  } catch (x) { console.error('rsvp publish', String(x.message || x)); return false; }
}
async function rsvpShare(event, png) {
  const k = await one("SELECT value FROM automation_status WHERE key = 'gh_dispatch_key'");
  if (!k || !k.value) return { event, preview: false };
  if (png && await rsvpPublish(k.value, event, png)) return { event, preview: 'fast' };
  return { event, preview: (await ghKick(k.value)) === 204 };
}
async function rsvpKey(me, b) {
  allow(me, 'team_manage');
  const key = str(b && b.key, 300).trim();
  if (!key) { await q("DELETE FROM automation_status WHERE key = 'gh_dispatch_key'"); return { ok: true, removed: true }; }
  need(/^(github_pat_[A-Za-z0-9_]{20,}|ghp_[A-Za-z0-9]{30,})$/.test(key), 400, 'That is not a GitHub key. It starts with github_pat_');
  const st = await ghKick(key);
  need(st === 204, 400, st === 401 ? 'GitHub did not accept that key. Please copy it again.' : st === 403 || st === 404 ? 'That key cannot start the job. Give it access to the shekinahchurch repository with Actions set to Read and write.' : 'Could not reach GitHub. Please try again.');
  await q(`INSERT INTO automation_status (key, value, updated_at) VALUES ('gh_dispatch_key', $1, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [key]);
  return { ok: true, last4: key.slice(-4) };
}
async function rsvpEventSave(me, b) {
  rsvpEdit(me);
  const id = Number(b && b.id) || 0, title = str(b && b.title, 160), date = str(b && b.date, 10), time = str(b && b.time, 5);
  const location = str(b && b.location, 200), description = str(b && b.description, 600), closed = !!(b && b.closed);
  need(title, 400, 'Please add a title.');
  need(/^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date)), 400, 'Please pick the date.');
  need(!time || RSVP_TIME.test(time), 400, 'Please pick a valid time.');
  if (id) {
    const r = await wrote(`UPDATE rsvp_events SET title = $2, starts_on = $3::date, start_time = $4, location = $5, description = $6, closed = $7, updated_at = now() WHERE id = $1 RETURNING ${RSVP_COLS}`, [id, title, date, time, location, description, closed]);
    need(r, 404, 'That event was not found.');
    return rsvpShare(r, b.share_png);
  }
  for (let i = 0; i < 5; i++) {
    const code = randomBytes(6).toString('base64').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 6);
    if (code.length < 6 || await one('SELECT 1 AS x FROM rsvp_events WHERE code = $1', [code])) continue;
    const event = await wrote(`INSERT INTO rsvp_events (code, title, starts_on, start_time, location, description, closed, created_by) VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8) RETURNING ${RSVP_COLS}`, [code, title, date, time, location, description, closed, me.email]);
    return rsvpShare(event, b.share_png);
  }
  throw new Fail(500, 'Please try again.');
}
async function rsvpEventDelete(me, b) {
  rsvpEdit(me);
  const r = await q('DELETE FROM rsvp_events WHERE id = $1 RETURNING id', [Number(b && b.id) || 0]);
  return { ok: true, deleted: r.length };
}
async function rsvpResponses(me, b) {
  const id = Number(b && b.id) || 0;
  return { responses: await rows("SELECT id, name, email, guests, coming, created_at, updated_at FROM rsvps WHERE event_id = $1 ORDER BY coming DESC, updated_at DESC, id DESC", [id]) };
}
async function rsvpResponseDelete(me, b) {
  rsvpEdit(me);
  await q('DELETE FROM rsvps WHERE id = $1', [Number(b && b.id) || 0]);
  return { ok: true };
}
async function rsvpResponseUpdate(me, b) {
  rsvpEdit(me);
  const id = Number(b && b.id) || 0, had = await one('SELECT guests, coming FROM rsvps WHERE id = $1', [id]);
  need(had, 404, 'That RSVP was not found.');
  const coming = typeof (b && b.coming) === 'boolean' ? b.coming : had.coming;
  let guests = b && b.guests != null ? Math.round(Number(b.guests)) : had.guests;
  need(isFinite(guests) && guests >= 1 && guests <= 50, 400, 'Please enter a number of people from 1 to 50.');
  await q('UPDATE rsvps SET coming = $2, guests = $3, updated_at = now() WHERE id = $1', [id, coming, guests]);
  return { ok: true, coming, guests };
}
async function rsvpResponseAdd(me, b) {
  rsvpEdit(me);
  const ev = await one('SELECT id FROM rsvp_events WHERE id = $1', [Number(b && b.id) || 0]);
  need(ev, 404, 'That event was not found.');
  return rsvpPut(ev.id, b);
}
async function rsvpPut(eventId, b) {
  const email = str(b && b.email, 254).toLowerCase(), coming = !(b && b.coming === false);
  let name = str(b && b.name, 120), guests = Math.round(Number(b && b.guests)); if (!isFinite(guests)) guests = 1;
  need(EMAIL_RE.test(email), 400, 'Please enter a valid email address.');
  const had = await one('SELECT name, guests FROM rsvps WHERE event_id = $1 AND email = $2', [eventId, email]);
  if (!coming) { name = name || (had && had.name) || ''; guests = had ? had.guests : 1; }
  need(name || !coming, 400, 'Please add your name.');
  need(guests >= 1 && guests <= 50, 400, 'Please enter how many people are coming, from 1 to 50.');
  const r = await wrote(`INSERT INTO rsvps (event_id, name, email, guests, coming) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (event_id, email) DO UPDATE SET name = excluded.name, guests = excluded.guests, coming = excluded.coming, updated_at = now()
    RETURNING id, (xmax <> 0) AS updated`, [eventId, name, email, guests, coming]);
  return { ok: true, updated: !!(r && r.updated), coming, guests };
}
// The share page job (.github/workflows/rsvp-pages.yml) reads the event list with GitHub's signed token,
// then writes rsvp/<code>/ pages with a banner so shared links show a preview (Nov 28, 2026).
async function rsvpFeed(req) {
  await githubOidc(req);
  return { events: await rows(`SELECT code, title, to_char(starts_on, 'YYYY-MM-DD') AS date, start_time AS time, location, description
    FROM rsvp_events WHERE starts_on > (now() AT TIME ZONE 'America/Chicago')::date - 60 ORDER BY starts_on, id LIMIT 300`) };
}
async function rsvpPublicGet(req) {
  const code = str(new URL(req.url).searchParams.get('e'), 12).toLowerCase();
  need(/^[a-z0-9]{4,12}$/.test(code), 404, 'This RSVP link is not valid.');
  const e = await one(`SELECT title, to_char(starts_on, 'YYYY-MM-DD') AS date, start_time AS time, location, description, closed,
    (starts_on < (now() AT TIME ZONE 'America/Chicago')::date) AS past FROM rsvp_events WHERE code = $1`, [code]);
  need(e, 404, 'This RSVP link is not valid.');
  return { event: e };
}
async function rsvpPublicPost(req) {
  const b = await body(req);
  if (b && str(b.website, 100)) return { ok: true }; // hidden field: robots fill it, people do not
  const code = str(b && b.e, 12).toLowerCase();
  need(await limit('rsvp-ip:' + ip(req), 150, 60), 429, 'Please wait a few minutes and try again.');
  const e = await one(`SELECT id, closed, (starts_on < (now() AT TIME ZONE 'America/Chicago')::date) AS past FROM rsvp_events WHERE code = $1`, [code]);
  need(e, 404, 'This RSVP link is not valid.');
  if (b && b.check === true) { // the page asks what this email answered, so changes made by the team show up for the person too
    const email = str(b.email, 254).toLowerCase();
    need(EMAIL_RE.test(email), 400, 'Please enter a valid email address.');
    const r = await one('SELECT guests, coming FROM rsvps WHERE event_id = $1 AND email = $2', [e.id, email]);
    return r ? { found: true, coming: r.coming, guests: r.guests } : { found: false };
  }
  need(!e.closed && !e.past, 400, 'RSVPs for this event are closed.');
  return rsvpPut(e.id, b);
}

// ---------- Secret Angel gift exchange (Jimmy, Dec 18, 2026; made simpler the same day) ----------
// People sign up at shekinahsda.org/gift-exchange/ with their name, email and wish list. That is all they do.
// On the day after sign ups close, the website draws names by itself (a team member can also draw early in Admin).
// The draw is one random circle: everyone gives exactly one gift and gets exactly one, nobody draws themselves,
// and nobody (the team included) can see who drew whom. Each person gets one email with their match and wish list.
const GX_TODAY = "(now() AT TIME ZONE 'America/Chicago')::date";
// Sign ups close at 9 PM Chicago time on the closing day, and names are drawn right then.
const GX_CLOSE = "(e.signup_until + time '21:00') <= (now() AT TIME ZONE 'America/Chicago')";
const GX_COLS = `e.id, e.title, e.price_cents, e.price_min_cents, to_char(e.event_date, 'YYYY-MM-DD') AS event_date, to_char(e.signup_until, 'YYYY-MM-DD') AS signup_until,
  e.status, e.drawn_at, e.archived_at, (e.status = 'open' AND (e.signup_until IS NULL OR NOT ${GX_CLOSE})) AS open,
  (e.status <> 'drawn' AND e.signup_until IS NOT NULL AND ${GX_CLOSE}) AS due,
  (SELECT count(*)::int FROM gx_people p WHERE p.exchange_id = e.id) AS people`;
const gxEdit = (me) => need(!!(me.perms.calendar_edit || me.perms.team_manage), 403, 'You do not have permission to run the gift exchange.');
const gxDay = (d) => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '';
// One random circle through everyone: a fair shuffle, then each person gives to the next one around.
// One shuffled circle: each person gives to the next one, so any count of 3 or more works.
// family(id) is optional: people who share an email (a mom signing up her kids) are kept
// from drawing each other when the shuffle allows it.
// hard(g, r) and soft(g, r) say a pair should be avoided. Hard rules (same email, "keep apart" pairs set by the team)
// are kept whenever any circle allows it; soft ones (the same match as last year) are dropped only if needed.
export function gxCircle(ids, family, hard, soft) {
  const shuffle = () => { const a = ids.slice(); for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const bad = (g, r, withSoft) => (family && family(g) === family(r)) || (hard && hard(g, r)) || (withSoft && soft && soft(g, r));
  const fits = (a, withSoft) => a.every((g, i) => !bad(g, a[(i + 1) % a.length], withSoft));
  let a = shuffle(), kept = 'all';
  if (family || hard || soft) {
    let t = 0;
    for (; t < 4000 && !fits(a, true); t++) a = shuffle();
    if (!fits(a, true)) { kept = 'rules'; for (t = 0; t < 4000 && !fits(a, false); t++) a = shuffle(); if (!fits(a, false)) kept = 'none'; }
  }
  const pairs = a.map((g, i) => [g, a[(i + 1) % a.length]]);
  pairs.kept = kept;
  return pairs;
}
// Keep apart rules (by email, so they carry over to next year) and last year's matches.
async function gxAvoid(e, people) {
  const em = new Map(people.map((p) => [p.id, lower(p.email)]));
  const rules = new Set((await rows('SELECT a_email, b_email FROM gx_rules')).flatMap((r) => [r.a_email + '|' + r.b_email, r.b_email + '|' + r.a_email]));
  const prev = await one("SELECT id FROM gx_exchanges WHERE id < $1 AND status = 'drawn' ORDER BY id DESC LIMIT 1", [e.id]);
  const last = new Set(prev ? (await rows('SELECT lower(g.email) AS g, lower(r.email) AS r FROM gx_people g JOIN gx_people r ON r.id = g.receiver_id WHERE g.exchange_id = $1', [prev.id])).map((x) => x.g + '|' + x.r) : []);
  return { hard: (g, r) => rules.has(em.get(g) + '|' + em.get(r)), soft: (g, r) => last.has(em.get(g) + '|' + em.get(r)) };
}
// The live one is the newest that is not archived; with none, the public page says sign ups open soon.
async function gxCurrent() { return one(`SELECT ${GX_COLS} FROM gx_exchanges e WHERE e.archived_at IS NULL ORDER BY e.id DESC LIMIT 1`); }
// Gift amount: a range like $20 to $40 when a low end is set, else just the top.
const gxLim = (e) => (e.price_min_cents ? usd(e.price_min_cents) + ' to ' + usd(e.price_cents) : usd(e.price_cents));
function gxPublic(e) { return e && { title: e.title, price_cents: e.price_cents, price_min_cents: e.price_min_cents, event_date: e.event_date, signup_until: e.signup_until, open: e.open, drawn: e.status === 'drawn', people: e.people }; }
async function gxMailJoin(e, p) {
  return mail({ to: p.email, tag: 'gift-exchange', reply_to: STAFF_INBOX, subject: 'You are in! ' + e.title,
    text: `Hello ${String(p.name).split(' ')[0]},

You are signed up for ${e.title} at Shekinah. We are so glad you are joining in.

${e.signup_until ? 'Names will be drawn when sign ups close at 9 PM on ' + gxDay(e.signup_until) + '.' : 'Names will be drawn after sign ups close.'} You will get one email with the person you are blessing and their wish list. Keep it a secret!

Gift amount: ${gxLim(e)}${e.event_date ? '\nGift exchange: ' + gxDay(e.event_date) : ''}

Want to change your wish list? Fill in the sign up form again with the same name and email, and we will save your new wish list:\nhttps://shekinahsda.org/gift-exchange/\n\nCannot take part? Reply to this email or call the church office.

"Every good gift and every perfect gift is from above." James 1:17

Shekinah Haitian SDA Church` });
}
async function gxMailMatch(e, p, r) {
  return mail({ to: p.email, tag: 'gift-exchange', reply_to: STAFF_INBOX, subject: 'Your Secret Angel match is here',
    text: `Hello ${String(p.name).split(' ')[0]},

Names have been drawn for ${e.title}. You are the Secret Angel for:

${r.name}

${r.wish ? 'Their wish list:\n' + r.wish : 'They did not add a wish list, so follow your heart.'}

Gift amount: ${gxLim(e)}${e.event_date ? '\nBring your wrapped gift with their name on it on ' + gxDay(e.event_date) + '.' : ''}

Keep it a secret!

Shekinah Haitian SDA Church` });
}
// Draws one exchange and emails everyone their match. Returns { people, sent }.
async function gxDraw(e) {
  const people = await rows('SELECT id, name, email, wish FROM gx_people WHERE exchange_id = $1', [e.id]);
  need(people.length >= 3, 400, 'At least 3 people need to sign up before names can be drawn.');
  const by = new Map(people.map((p) => [p.id, p]));
  const av = await gxAvoid(e, people);
  const pairs = gxCircle(people.map((p) => p.id), (id) => String(by.get(id).email).toLowerCase(), av.hard, av.soft);
  // One statement sets every match, so a draw is never half done.
  await q(`UPDATE gx_people p SET receiver_id = m.r FROM (SELECT (x->>0)::int AS g, (x->>1)::int AS r FROM jsonb_array_elements($1::jsonb) x) m WHERE p.id = m.g AND p.exchange_id = $2`, [JSON.stringify(pairs), e.id]);
  await q("UPDATE gx_exchanges SET status = 'drawn', drawn_at = now() WHERE id = $1", [e.id]);
  let sent = 0;
  for (const [g, r] of pairs) if ((await gxMailMatch(e, by.get(g), by.get(r))).ok) sent++;
  return { people: people.length, sent, kept: pairs.kept };
}
// Keep apart list for the gift exchange (Jimmy, Dec 27, 2026): spouses, parents and children, anyone who should not draw each other.
async function gxAdminRules(me, b) {
  gxEdit(me);
  if (b && b.add) {
    const [x, y] = await Promise.all(b.add.slice(0, 2).map((id) => one('SELECT name, email FROM gx_people WHERE id = $1', [Number(id)])));
    need(x && y && lower(x.email) !== lower(y.email), 400, 'Pick two different people.');
    await q(`INSERT INTO gx_rules (a_email, b_email, a_name, b_name, created_by) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, [lower(x.email), lower(y.email), str(x.name, 80), str(y.name, 80), me.email]);
  }
  if (b && b.remove) await q('DELETE FROM gx_rules WHERE id = $1', [Number(b.remove)]);
  return { rules: await rows('SELECT id, a_name, b_name, a_email, b_email FROM gx_rules ORDER BY lower(a_name), lower(b_name)') };
}
// Daily (Neon trigger) and on every page visit: draw any exchange whose sign ups have closed. Safe to run any time.
async function gxAuto() {
  const due = await rows(`SELECT ${GX_COLS} FROM gx_exchanges e WHERE e.status <> 'drawn' AND e.archived_at IS NULL AND e.signup_until IS NOT NULL AND ${GX_CLOSE}`);
  const out = [];
  for (const e of due) {
    if (e.people < 3) { out.push({ id: e.id, skipped: 'fewer than 3 people' }); continue; }
    // Claim it first so two runs at the same moment never draw twice.
    const claim = await wrote("UPDATE gx_exchanges SET status = 'drawn' WHERE id = $1 AND status <> 'drawn' RETURNING id", [e.id]);
    if (!claim) continue;
    out.push({ id: e.id, ...(await gxDraw(e)) });
  }
  // Welcome emails the team queued (for people added by hand, or a fixed email address).
  const welcome = [];
  for (const p of await rows(`SELECT p.id, p.name, p.email, p.wish, p.exchange_id FROM gx_people p WHERE p.welcome_pending ORDER BY p.id LIMIT 50`)) {
    const claimed = await wrote('UPDATE gx_people SET welcome_pending = false WHERE id = $1 AND welcome_pending RETURNING id', [p.id]);
    if (!claimed) continue;
    const e = await one(`SELECT ${GX_COLS} FROM gx_exchanges e WHERE e.id = $1`, [p.exchange_id]);
    // After the draw the queued email is their match (used when a match is fixed by hand).
    const r = e && e.status === 'drawn' ? await one('SELECT r.name, r.wish FROM gx_people g JOIN gx_people r ON r.id = g.receiver_id WHERE g.id = $1', [p.id]) : null;
    welcome.push({ id: p.id, ok: !!(e && (await (r ? gxMailMatch(e, p, r) : gxMailJoin(e, p))).ok) });
  }
  return { drawn: out, welcome };
}
async function gxPublicGet() {
  let e = await gxCurrent();
  if (e && e.due && e.people >= 3) { try { await gxAuto(); e = await gxCurrent(); } catch (x) { console.error('gx auto', x); } }
  return { exchange: gxPublic(e) };
}
async function gxPublicPost(req) {
  const b = await body(req);
  if (b && str(b.website, 100)) return { ok: true }; // hidden field: robots fill it, people do not
  // Many people sign up from the same church Wi-Fi, so the per network limit is generous.
  // The daily cap per exchange below still stops anyone from using the form to spam strangers.
  need(await limit('gx-ip:' + ip(req), 150, 60), 429, 'Please wait a little while and try again.');
  const e = await gxCurrent();
  need(e && e.open, 400, 'Sign ups are closed for now.');
  const name = str(b && b.name, 80), email = lower(b && b.email), wish = str(b && b.wish, 1000);
  need(name, 400, 'Please add your name.');
  need(EMAIL_RE.test(email), 400, 'Please enter a valid email address.');
  need(wish, 400, 'Please tell us what gift you would like.');
  need(await limit('gx-all:' + e.id, 300, 1440), 429, 'Sign ups are busy right now. Please try again later.');
  const p = await wrote('INSERT INTO gx_people (exchange_id, name, email, wish, token_hash) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id, name, email',
    [e.id, name, email, wish, randomBytes(16).toString('hex')]);
  if (!p) {
    // Same name and email again: that is how people change their wish list before the draw.
    const u = await wrote('UPDATE gx_people SET wish = $4 WHERE exchange_id = $1 AND lower(email) = $2 AND lower(name) = lower($3) AND wish IS DISTINCT FROM $4 RETURNING id', [e.id, email, name, wish]);
    return { ok: true, already: true, updated: !!u };
  }
  await gxMailJoin(e, p);
  return { ok: true, people: e.people + 1 };
}
// Admin: the team sees who signed up and their wish lists, never who drew whom.
async function gxAdminList(me) {
  const can = !!(me.perms.calendar_edit || me.perms.team_manage);
  return { can_edit: can, can_matches: !!me.perms.team_manage, exchanges: await rows(`SELECT ${GX_COLS} FROM gx_exchanges e ORDER BY e.id DESC LIMIT 20`) };
}
// Who drew whom: admins only (people with team access), so the rest of the team cannot spoil it.
async function gxAdminMatches(me, b) {
  allow(me, 'team_manage');
  return { matches: await rows(`SELECT g.id, g.name AS giver, g.email AS giver_email, r.id AS receiver_id, r.name AS receiver, r.wish FROM gx_people g JOIN gx_people r ON r.id = g.receiver_id WHERE g.exchange_id = $1 ORDER BY lower(g.name), g.id`, [Number(b && b.id) || 0]) };
}
async function gxAdminPeople(me, b) {
  return { people: await rows(`SELECT id, name, email, wish, created_at, (receiver_id IS NOT NULL) AS matched FROM gx_people WHERE exchange_id = $1 ORDER BY lower(name), id`, [Number(b && b.id) || 0]) };
}
async function gxAdminSave(me, b) {
  gxEdit(me);
  const title = str(b && b.title, 120) || 'Secret Angel Gift Exchange';
  const price = cents(b && b.price);
  need(isFinite(price) && price >= 0 && price <= 100000, 400, 'Please enter a gift limit like 25.');
  const pmin = b && str(b.price_min, 12) ? cents(b.price_min) : null;
  need(pmin === null || (isFinite(pmin) && pmin > 0 && pmin < price), 400, 'The low end of the gift range must be less than the top.');
  const day = (v) => { const s = str(v, 10); need(!s || ORD_DAY.test(s), 400, 'Please pick a valid date.'); return s || null; };
  const ed = day(b && b.event_date), su = day(b && b.signup_until);
  if (b && b.id) {
    const had = await one('SELECT status FROM gx_exchanges WHERE id = $1', [Number(b.id)]);
    need(had, 404, 'That gift exchange was not found.');
    const status = had.status === 'drawn' ? 'drawn' : b.closed ? 'closed' : 'open';
    await q('UPDATE gx_exchanges SET title = $2, price_cents = $3, event_date = $4::date, signup_until = $5::date, status = $6, price_min_cents = $7 WHERE id = $1', [Number(b.id), title, price, ed, su, status, pmin]);
    return { ok: true };
  }
  const r = await wrote('INSERT INTO gx_exchanges (title, price_cents, event_date, signup_until, created_by, price_min_cents) VALUES ($1, $2, $3::date, $4::date, $5, $6) RETURNING id', [title, price, ed, su, me.email, pmin]);
  return { ok: true, id: r.id };
}
async function gxAdminDraw(me, b) {
  gxEdit(me);
  const e = await one(`SELECT ${GX_COLS} FROM gx_exchanges e WHERE e.id = $1`, [Number(b && b.id) || 0]);
  need(e, 404, 'That gift exchange was not found.');
  need(e.status !== 'drawn' || b.redo === true, 400, 'Names are already drawn.');
  return { ok: true, ...(await gxDraw(e)) };
}
async function gxAdminResend(me, b) { // send one person their email again (lost it)
  gxEdit(me);
  const p = await one('SELECT id, exchange_id, name, email, receiver_id FROM gx_people WHERE id = $1', [Number(b && b.id) || 0]);
  need(p, 404, 'That person was not found.');
  const e = await one(`SELECT ${GX_COLS} FROM gx_exchanges e WHERE e.id = $1`, [p.exchange_id]);
  const r = e.status === 'drawn' && p.receiver_id ? await one('SELECT name, wish FROM gx_people WHERE id = $1', [p.receiver_id]) : null;
  const m = r ? await gxMailMatch(e, p, r) : await gxMailJoin(e, p);
  need(m.ok, 502, 'The email did not go out. Please try again.');
  return { ok: true };
}
async function gxAdminWish(me, b) {
  gxEdit(me);
  await q('UPDATE gx_people SET wish = $2 WHERE id = $1', [Number(b && b.id) || 0, str(b && b.wish, 1000)]);
  return { ok: true };
}
// Fix a sign up: name, email and wish list together (typos in an email are the usual reason).
async function gxAdminPerson(me, b) {
  gxEdit(me);
  const id = Number(b && b.id) || 0, name = str(b && b.name, 80), email = lower(b && b.email), wish = str(b && b.wish, 1000);
  need(name.length >= 2, 400, 'Please enter their name.');
  need(EMAIL_RE.test(email), 400, 'Please enter a valid email address.');
  const p = await one('SELECT p.id, p.exchange_id FROM gx_people p WHERE p.id = $1', [id]);
  need(p, 404, 'That person was not found.');
  const dup = await one('SELECT id FROM gx_people WHERE exchange_id = $1 AND id <> $2 AND lower(email) = $3 AND lower(name) = lower($4)', [p.exchange_id, id, email, name]);
  need(!dup, 409, 'Someone with that name and email is already signed up.');
  await q('UPDATE gx_people SET name = $2, email = $3, wish = $4 WHERE id = $1', [id, name, email, wish]);
  return { ok: true };
}
async function gxAdminRemove(me, b) {
  gxEdit(me);
  const p = await one('SELECT p.id, e.status FROM gx_people p JOIN gx_exchanges e ON e.id = p.exchange_id WHERE p.id = $1', [Number(b && b.id) || 0]);
  need(p, 404, 'That person was not found.');
  need(p.status !== 'drawn', 400, 'Names are already drawn. Removing someone now would leave a person without a gift. Draw again instead.');
  await q('DELETE FROM gx_people WHERE id = $1', [p.id]);
  return { ok: true };
}
// Archive a finished exchange (Jimmy, Dec 27, 2026): kept to look back on, read only, and the page is ready for the next one.
async function gxAdminArchive(me, b) {
  gxEdit(me);
  const id = Number(b && b.id) || 0, on = !(b && b.archive === false);
  const e = await one('SELECT status FROM gx_exchanges WHERE id = $1', [id]);
  need(e, 404, 'That gift exchange was not found.');
  need(!on || e.status === 'drawn', 400, 'Draw names before you archive it.');
  await q(`UPDATE gx_exchanges SET archived_at = ${on ? 'now()' : 'NULL'} WHERE id = $1`, [id]);
  return gxAdminList(me);
}
async function gxAdminDelete(me, b) {
  gxEdit(me);
  await q('DELETE FROM gx_exchanges WHERE id = $1', [Number(b && b.id) || 0]);
  return { ok: true };
}

// The gift exchange also runs as its own small Neon function ("gifts", Dec 18, 2026) built from gifts.mjs,
// so it can ship without redeploying the whole api. Same database, same sign in.
const GX_ADMIN = { 'GET /gx/admin': gxAdminList, 'POST /gx/admin/people': gxAdminPeople, 'POST /gx/admin/save': gxAdminSave, 'POST /gx/admin/draw': gxAdminDraw,
  'POST /gx/admin/resend': gxAdminResend, 'POST /gx/admin/remove': gxAdminRemove, 'POST /gx/admin/delete': gxAdminDelete, 'POST /gx/admin/wish': gxAdminWish, 'POST /gx/admin/person': gxAdminPerson, 'POST /gx/admin/matches': gxAdminMatches, 'POST /gx/admin/rules': gxAdminRules, 'POST /gx/admin/archive': gxAdminArchive };
export async function gxFetch(req) {
  const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/', key = req.method + ' ' + path, pub = path === '/gx' || path === '/';
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(req, pub) };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  try {
    let out;
    if (key === 'GET /' || key === 'GET /health') out = { ok: true, service: 'shekinah gifts' };
    else if (key === 'GET /gx') out = await gxPublicGet();
    else if (key === 'POST /gx') out = await gxPublicPost(req);
    else if (key === 'POST /gx/cron') out = await gxAuto();
    else if (GX_ADMIN[key]) { const me = await who(req); out = await GX_ADMIN[key](me, req.method === 'POST' ? await body(req) : {}); }
    else throw new Fail(404, 'Not found.');
    return new Response(JSON.stringify(out), { status: 200, headers });
  } catch (e) {
    if (e instanceof Fail) return new Response(JSON.stringify({ error: e.message }), { status: e.status, headers });
    console.error(path, e);
    return new Response(JSON.stringify({ error: 'Something went wrong on our side. Please try again.' }), { status: 500, headers });
  }
}

// ---------- Member requests (Dec 23, 2026) ----------
// Members are invited by an admin. They sign in on /my/ with a code sent by email and get their own
// session, separate from the team: no team page or data is open to them.
// They can ask for a refund (paid back for church spending, with a receipt) and suggest an event.
// Only the treasurer approves refunds; people who can edit the calendar approve events.
const MB_STATUS = ['Sent', 'Approved', 'Declined', 'Paid'];
const MB_FILE = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' };
const MB_DEPTS = ['Building Development', 'Children', 'Community Services', 'Deacons', 'Deaconesses', 'Education', 'Health Ministries', 'Music', 'Pathfinders', 'Personal Ministries', 'Sabbath School', 'Technology', 'Women Ministries', 'Youth', 'Other'];
async function mbApprovers() { const r = await one("SELECT value FROM site_content WHERE key = 'refund_approvers'"); return Array.isArray(r && r.value) ? r.value.map(lower).filter((x) => EMAIL_RE.test(x)) : []; }
const mbTreasurer = async (me) => (await mbApprovers()).includes(lower(me.email));
async function mbWho(req) {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') || '');
  need(m, 401, 'Please sign in again.');
  const u = await one(`SELECT m.email, m.full_name FROM mb_sessions s JOIN mb_members m ON m.email = s.email
                       WHERE s.token_hash = $1 AND s.expires_at > now() AND m.removed_at IS NULL`, [sha(m[1])]);
  need(u, 401, 'Please sign in again.');
  return u;
}
async function mbLoginStart(req) {
  const b = await body(req), email = lower(b.email);
  need(EMAIL_RE.test(email), 400, 'Please enter your email address.');
  if (!(await limit('mb-login-ip:' + ip(req), 20, 15)) || !(await limit('mb-login:' + email, 5, 15))) throw new Fail(429, 'Too many tries. Please wait 15 minutes and try again.');
  const u = await one('SELECT email, full_name FROM mb_members WHERE lower(email) = $1 AND removed_at IS NULL', [email]);
  if (u) {
    const code = String(randomInt(1000000)).padStart(6, '0');
    await q(`INSERT INTO mb_codes (email, code_hash, expires_at, attempts) VALUES ($1, $2, now() + interval '15 minutes', 0)
             ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0`, [u.email, sha(u.email + ':' + code)]);
    const sent = await mail({ to: u.email, subject: 'Your Shekinah sign in code: ' + code, tag: 'member-code', noreply: true,
      text: `Hello ${String(u.full_name || '').split(' ')[0] || 'there'},\n\nYour sign in code for My Shekinah is ${code}.\n\nIt works for 15 minutes. If you did not ask for it, you can ignore this email.\n\nShekinah Haitian SDA Church` });
    if (!sent.ok) throw new Fail(502, 'We could not send the code right now. Please try again in a minute.');
  }
  return { ok: true }; // same answer whether or not the email is a member
}
async function mbLoginVerify(req) {
  const b = await body(req), email = lower(b.email), code = str(b.code, 12).replace(/\D/g, '');
  const bad = new Fail(401, 'That code is not right or has expired. Ask for a new one.');
  if (!(await limit('mb-verify-ip:' + ip(req), 30, 15))) throw new Fail(429, 'Too many tries. Please wait 15 minutes and try again.');
  const c = await one('SELECT email, code_hash, attempts FROM mb_codes WHERE lower(email) = $1 AND expires_at > now()', [email]);
  if (!c || c.attempts >= 5) throw bad;
  if (c.code_hash !== sha(c.email + ':' + code)) { await q('UPDATE mb_codes SET attempts = attempts + 1 WHERE email = $1', [c.email]); throw bad; }
  await q('DELETE FROM mb_codes WHERE email = $1', [c.email]);
  const u = await one('SELECT email, full_name FROM mb_members WHERE email = $1 AND removed_at IS NULL', [c.email]);
  if (!u) throw bad;
  const token = randomBytes(32).toString('hex');
  await q("INSERT INTO mb_sessions (token_hash, email, expires_at) VALUES ($1, $2, now() + interval '90 days')", [sha(token), u.email]);
  await q('UPDATE mb_members SET last_login = now() WHERE email = $1', [u.email]);
  if (Math.random() < 0.05) await q('DELETE FROM mb_sessions WHERE expires_at < now()');
  return { token, email: u.email, full_name: u.full_name };
}
async function mbLogout(req) { const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') || ''); if (m) await q('DELETE FROM mb_sessions WHERE token_hash = $1', [sha(m[1])]); return { ok: true }; }
const MB_RF_COLS = `r.id, r.email, r.name, r.amount, r.purpose, r.dept, r.spent_on::text AS spent_on, r.status, r.note, r.receipt_name, r.decided_by,
  to_char(r.created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS sent_on, to_char(r.decided_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS decided_on,
  to_char(r.paid_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS paid_on`;
const MB_SG_COLS = `g.id, g.email, g.name, g.title, g.starts_on::text AS starts_on, g.start_time, g.end_time, g.location, g.details, g.status, g.note, g.event_id,
  to_char(g.created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS sent_on`;
async function mbMine(u) {
  return { me: { email: u.email, full_name: u.full_name }, depts: MB_DEPTS,
    refunds: await rows(`SELECT ${MB_RF_COLS} FROM mb_refunds r WHERE r.email = $1 ORDER BY r.id DESC LIMIT 100`, [u.email]),
    suggestions: await rows(`SELECT ${MB_SG_COLS} FROM mb_suggestions g WHERE g.email = $1 ORDER BY g.id DESC LIMIT 100`, [u.email]) };
}
async function mbRefund(u, b) {
  need(await limit('mb-refund:' + u.email, 20, 1440), 429, 'That is a lot of requests for one day. Please try again tomorrow.');
  const amount = cents(b.amount), purpose = str(b.purpose, 1000), dept = MB_DEPTS.includes(b.dept) ? b.dept : 'Other', spent = dayOf(b.spent_on);
  need(isFinite(amount) && amount > 0 && amount <= 10000000, 400, 'Please enter the amount, like 45.99.');
  need(purpose.length >= 3, 400, 'Please say what the money was spent on.');
  const f = b.file && typeof b.file === 'object' ? b.file : null;
  need(f && f.data, 400, 'Please add a photo or PDF of the receipt.');
  const name = str(f.name, 160).replace(/[\\/:*?"<>|]+/g, '_') || 'receipt.jpg', ext = (name.split('.').pop() || '').toLowerCase();
  need(MB_FILE[ext], 400, 'The receipt must be a photo or a PDF.');
  const data = String(f.data).replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  need(/^[A-Za-z0-9+/]+=*$/.test(data), 400, 'Could not read that file.');
  const size = Math.floor(data.length * 3 / 4);
  need(size > 0 && size <= 4 * 1024 * 1024, 413, 'That receipt file is too large. The limit is 4 MB.');
  const r = await wrote(`INSERT INTO mb_refunds (email, name, amount, purpose, dept, spent_on, receipt_name, receipt_type, receipt)
    VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, decode($9, 'base64')) RETURNING id`, [u.email, u.full_name, (amount / 100).toFixed(2), purpose, dept, spent, name, MB_FILE[ext], data]);
  for (const t of await mbApprovers())
    await mail({ to: t, subject: 'New refund request: ' + usd(amount) + ' from ' + u.full_name, tag: 'refund-new', noreply: true,
      text: `${u.full_name} asked to be paid back ${usd(amount)} for:\n\n${purpose}\n\nDepartment: ${dept}${spent ? '\nSpent on: ' + spent : ''}\n\nThe receipt is attached in Admin, Member Requests, Refunds:\n${SITE}/admin/` });
  return { ok: true, id: r && r.id };
}
async function mbSuggest(u, b) {
  need(await limit('mb-suggest:' + u.email, 20, 1440), 429, 'That is a lot of ideas for one day. Please try again tomorrow.');
  const title = str(b.title, 200), start = dayOf(b.starts_on);
  need(title.length >= 3, 400, 'Please give the event a name.');
  need(start, 400, 'Please choose the date.');
  await wrote(`INSERT INTO mb_suggestions (email, name, title, starts_on, start_time, end_time, location, details) VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8) RETURNING id`,
    [u.email, u.full_name, title, start, timeOf(b.start_time), timeOf(b.end_time), str(b.location, 300), str(b.details, 3000)]);
  for (const a of await rows('SELECT email, role, title, perms, can_see_private FROM admins WHERE suspended_at IS NULL'))
    if (access(a).perms.calendar_edit)
      await mail({ to: a.email, subject: 'Event idea from ' + u.full_name + ': ' + title, tag: 'event-idea', noreply: true,
        text: `${u.full_name} suggested an event:\n\n${title}\n${start}${b.location ? '\n' + str(b.location, 300) : ''}\n\nApprove or decline it in Admin, Member Requests, Event ideas:\n${SITE}/admin/` });
  return { ok: true };
}
async function mbReceipt(u, b, staff) {
  const r = await one('SELECT id, email, receipt_name, receipt_type, encode(receipt, \'base64\') AS data FROM mb_refunds WHERE id = $1', [idOf(b.id)]);
  need(r && (staff || r.email === u.email), 404, 'That request was not found.');
  return { name: r.receipt_name, type: r.receipt_type, data: String(r.data || '').replace(/\s+/g, '') };
}
// --- team side
async function mbAdminMe(me) { const f = await finRole(me); return { treasurer: await mbTreasurer(me), team_manage: !!me.perms.team_manage, calendar_edit: !!me.perms.calendar_edit, cards: !!(me.perms.team_manage || me.perms.cards), fin: { treasurer: f.treasurer, view: f.view, leads: f.leads, any: f.any } }; }
async function mbAdminRefunds(me) {
  const t = await mbTreasurer(me);
  need(t || me.perms.team_manage, 403, 'Only the treasurer can see refund requests.');
  return { can_decide: t, refunds: await rows(`SELECT ${MB_RF_COLS} FROM mb_refunds r ORDER BY (r.status = 'Sent') DESC, r.id DESC LIMIT 300`) };
}
async function mbAdminDecide(me, b) {
  need(await mbTreasurer(me), 403, 'Only the treasurer can approve refunds.');
  const st = MB_STATUS.includes(b.status) && b.status !== 'Sent' ? b.status : null, note = str(b.note, 1000);
  need(st, 400, 'Choose approve, decline or paid.');
  const r = await one('SELECT id, email, name, amount, purpose, status FROM mb_refunds WHERE id = $1', [idOf(b.id)]);
  need(r, 404, 'That request was not found.');
  need(!(st === 'Paid' && r.status !== 'Approved' && r.status !== 'Paid'), 400, 'Approve the request before marking it paid.');
  await q(`UPDATE mb_refunds SET status = $2, note = $3, decided_by = CASE WHEN $2 = 'Paid' THEN decided_by ELSE $4 END,
           decided_at = CASE WHEN $2 = 'Paid' THEN decided_at ELSE now() END, paid_at = CASE WHEN $2 = 'Paid' THEN now() ELSE paid_at END WHERE id = $1`, [r.id, st, note, me.email]);
  if (st === 'Paid') await finFromMbRefund(me, r.id);
  const amt = usd(Math.round(Number(r.amount) * 100)), first = String(r.name || '').split(' ')[0] || 'there';
  const line = st === 'Approved' ? `Good news: your refund of ${amt} was approved. You will hear again when it is paid.` : st === 'Paid' ? `Your refund of ${amt} has been paid.` : `Your refund request of ${amt} was not approved.`;
  await mail({ to: r.email, subject: 'Your refund request: ' + (st === 'Declined' ? 'not approved' : st.toLowerCase()), tag: 'refund-status', reply_to: me.email,
    text: `Hello ${first},\n\n${line}\n\nFor: ${r.purpose}${note ? '\n\nNote from the treasurer:\n' + note : ''}\n\nSee all your requests at ${SITE}/my/\n\nShekinah Haitian SDA Church` });
  return mbAdminRefunds(me);
}
async function mbAdminIdeas(me) {
  need(me.perms.calendar_edit, 403, 'Only people who can edit the calendar can see event ideas.');
  return { ideas: await rows(`SELECT ${MB_SG_COLS} FROM mb_suggestions g ORDER BY (g.status = 'Waiting') DESC, g.id DESC LIMIT 300`) };
}
async function mbAdminIdea(me, b) {
  need(me.perms.calendar_edit, 403, 'Only people who can edit the calendar can approve event ideas.');
  const g = await one(`SELECT ${MB_SG_COLS} FROM mb_suggestions g WHERE g.id = $1`, [idOf(b.id)]);
  need(g, 404, 'That idea was not found.');
  need(g.status === 'Waiting', 400, 'That idea was already answered.');
  const ok = b.approve === true, note = str(b.note, 1000);
  let eventId = null;
  if (ok) {
    const before = await one('SELECT coalesce(max(id), 0) AS m FROM cal_events');
    await eventSave(me, { event: { title: g.title, starts_on: g.starts_on, start_time: g.start_time, end_time: g.end_time, location: g.location, details: g.details, category: 'Other', is_public: true } });
    const ev = await one('SELECT id FROM cal_events WHERE id > $1 AND title = $2 ORDER BY id DESC LIMIT 1', [before.m, g.title]);
    eventId = ev ? ev.id : null;
  }
  await q('UPDATE mb_suggestions SET status = $2, note = $3, event_id = $4, decided_by = $5, decided_at = now() WHERE id = $1', [g.id, ok ? 'Approved' : 'Declined', note, eventId, me.email]);
  await mail({ to: g.email, subject: 'Your event idea: ' + g.title, tag: 'event-idea-status', reply_to: me.email,
    text: `Hello ${String(g.name || '').split(' ')[0] || 'there'},\n\n${ok ? 'Your event idea was approved and is now on the church calendar:' : 'Thank you for your event idea. It was not added to the calendar this time:'}\n\n${g.title}, ${g.starts_on}${note ? '\n\nNote:\n' + note : ''}\n\nShekinah Haitian SDA Church` });
  return mbAdminIdeas(me);
}
async function mbAdminMembers(me) {
  allow(me, 'team_manage');
  const team = await rows('SELECT email, full_name FROM admins WHERE suspended_at IS NULL ORDER BY lower(coalesce(full_name, email))');
  return { approvers: await mbApprovers(), team: team.map((a) => ({ email: a.email, full_name: a.full_name || '' })),
    members: await rows(`SELECT email, full_name, phone, added_by, to_char(created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS added_on,
      to_char(last_login AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS last_login FROM mb_members WHERE removed_at IS NULL ORDER BY lower(full_name)`) };
}
async function mbAdminAdd(me, b) {
  allow(me, 'team_manage');
  const email = lower(b.email), name = str(b.full_name, 80), phone = str(b.phone, 30);
  need(name.length >= 2, 400, "Please enter the person's full name.");
  need(EMAIL_RE.test(email), 400, 'Please enter a valid email address.');
  const old = await one('SELECT email, removed_at FROM mb_members WHERE lower(email) = $1', [email]);
  need(!old || old.removed_at, 400, 'That person is already a member.');
  await q(`INSERT INTO mb_members (email, full_name, phone, added_by) VALUES ($1, $2, $3, $4)
           ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, added_by = EXCLUDED.added_by, removed_at = NULL, created_at = now()`, [email, name, phone, me.email]);
  await mail({ to: email, subject: 'Welcome to My Shekinah', tag: 'member-invite', noreply: true,
    text: `Hello ${name.split(' ')[0]},\n\nYou now have a My Shekinah account at Shekinah Haitian SDA Church. With it you can:\n\n- Ask to be paid back for money you spent for the church (add a photo of the receipt)\n- Suggest an event for the church calendar\n- See the status of your requests\n\nTo sign in, go to ${SITE}/my/ and enter this email address. We will email you a 6 digit code. There is no password to remember, and your phone stays signed in for 90 days.\n\nShekinah Haitian SDA Church` });
  return mbAdminMembers(me);
}
async function mbAdminRemove(me, b) {
  allow(me, 'team_manage');
  const m = await one('SELECT email FROM mb_members WHERE lower(email) = $1 AND removed_at IS NULL', [lower(b.email)]);
  need(m, 404, 'That member was not found.');
  await q('UPDATE mb_members SET removed_at = now() WHERE email = $1', [m.email]);
  await q('DELETE FROM mb_sessions WHERE email = $1', [m.email]);
  return mbAdminMembers(me);
}
async function mbAdminApprovers(me, b) {
  allow(me, 'team_manage');
  const list = (Array.isArray(b.emails) ? b.emails : []).map(lower).filter((x) => EMAIL_RE.test(x)).slice(0, 5);
  const team = new Set((await rows('SELECT lower(email) AS e FROM admins WHERE suspended_at IS NULL')).map((r) => r.e));
  need(list.every((x) => team.has(x)), 400, 'The treasurer must be on the team.');
  await q(`INSERT INTO site_content (key, value, updated_by, updated_at) VALUES ('refund_approvers', $1::jsonb, $2, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(list), me.email]);
  return mbAdminMembers(me);
}
// Extra access a Team page role does not cover (Jimmy, Dec 27, 2026). Today: Asset Library (mail cards).
async function teamExtra(me) {
  allow(me, 'team_manage');
  const list = await rows('SELECT lower(email) AS email, cards, coalesce(fin_view, false) AS fin_view FROM admin_extra WHERE cards OR fin_view');
  return { cards: list.filter((r) => r.cards).map((r) => r.email), fin_view: list.filter((r) => r.fin_view).map((r) => r.email) };
}
async function teamExtraSave(me, b) {
  allow(me, 'team_manage');
  const email = lower(str(b && b.email, 200));
  need(await one('SELECT 1 FROM admins WHERE lower(email) = $1', [email]), 404, 'That person is not on the team.');
  await q(`INSERT INTO admin_extra (email, cards, updated_by, updated_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (email) DO UPDATE SET cards = excluded.cards, updated_by = excluded.updated_by, updated_at = now()`, [email, !!(b && b.cards), me.email]);
  return teamExtra(me);
}
// ---------- Finance (Jimmy, Jan 1, 2027) ----------
// Admin > Manage > Finance. Money in (tithe and offerings by person), money out (expenses, department payouts,
// refunds, tithe sent to the conference), yearly department budgets, department money requests, receipts and a
// monthly board report. Entries are never edited or deleted: a mistake is voided with a reason and entered again.
// Who: the treasurer (Member Requests "refund approvers") records and approves; admins and anyone given
// "Finance: view" on the Team page can see everything; department leaders see only their own department.
const FIN_FUNDS = ['Tithe', 'Offering', 'Building Fund', 'Missions', 'Other'];
const FIN_METHODS = ['Cash', 'Check', 'Zelle', 'Cash App', 'Adventist Giving', 'Card', 'Bank transfer', 'Other'];
const FIN_KINDS = ['gift', 'other_in', 'expense', 'payout', 'refund', 'conference'];
const FIN_IN = "('gift','other_in')", FIN_OUT = "('expense','payout','refund','conference')";
const FIN_COLS = `e.id, e.kind, e.fund, e.amount_cents::bigint AS amount_cents, to_char(e.on_date, 'YYYY-MM-DD') AS on_date, e.member_id, e.person, e.method, e.ref,
  e.dept_id, d.name AS dept, e.project_id, p.name AS project, e.note, e.request_id, e.mb_refund_id, e.created_by, to_char(e.created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS entered_on,
  to_char(e.voided_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS voided_on, e.voided_by, e.void_reason, (r.entry_id IS NOT NULL) AS has_receipt`;
const FIN_FROM = 'fin_entries e LEFT JOIN fin_depts d ON d.id = e.dept_id LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN fin_receipts r ON r.entry_id = e.id';
async function finDeptsSeed() {
  const n = await one('SELECT count(*)::int AS n FROM fin_depts');
  if (n && n.n) return;
  let i = 0;
  for (const name of MB_DEPTS) await q('INSERT INTO fin_depts (name, sort) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [name, ++i]);
}
async function finRole(me) {
  const t = await mbTreasurer(me);
  const x = await one('SELECT coalesce(fin_view, false) AS v FROM admin_extra WHERE lower(email) = lower($1)', [me.email]);
  const view = t || !!me.perms.team_manage || !!(x && x.v);
  const lead = await rows('SELECT id FROM fin_depts WHERE active AND $1 = ANY(leaders)', [lower(me.email)]);
  return { treasurer: t, view, leads: lead.map((r) => Number(r.id)), any: view || lead.length > 0 };
}
const finNeedT = (r) => need(r.treasurer, 403, 'Only the treasurer can record money or approve requests.');
const finNeedV = (r) => need(r.view, 403, 'You do not have access to the church finances. Ask an admin if you need it.');
const finYear = (v) => { const y = Number(v); return y >= 2000 && y <= 2100 ? Math.floor(y) : null; };
const finMonth = (v) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || '')) ? String(v) : null);
async function finToday() { return todayCt(); }
function finFile(b) {
  const f = b && b.file && typeof b.file === 'object' ? b.file : null;
  if (!f || !f.data) return null;
  const name = str(f.name, 160).replace(/[\\/:*?"<>|]+/g, '_') || 'receipt.jpg', ext = (name.split('.').pop() || '').toLowerCase();
  need(MB_FILE[ext], 400, 'The receipt must be a photo or a PDF.');
  const data = String(f.data).replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  need(/^[A-Za-z0-9+/]+=*$/.test(data), 400, 'Could not read that file.');
  const size = Math.floor(data.length * 3 / 4);
  need(size > 0 && size <= 4 * 1024 * 1024, 413, 'That receipt file is too large. The limit is 4 MB.');
  return { name, type: MB_FILE[ext], data };
}
// A project's actual cost (Projects page) is what Finance recorded for it: expenses and payouts, not voided.
async function finProjSync(pid) {
  if (!pid) return;
  // Keeps what was typed on the Projects page before (or besides) Finance: only the change in Finance spending is added or taken off.
  // fin_sum is the Finance part already counted in actual_cost.
  await q(`WITH s AS (SELECT coalesce(sum(amount_cents), 0) / 100.0 AS n FROM fin_entries WHERE project_id = $1 AND voided_at IS NULL AND kind IN ('expense','payout'))
    UPDATE projects SET actual_cost = greatest(0, actual_cost - fin_sum + (SELECT n FROM s)), fin_sum = (SELECT n FROM s), updated_at = now() WHERE id = $1`, [pid]);
}
async function finProject(v, dept) {
  if (!v) return null;
  const p = await one('SELECT id, name, dept FROM projects WHERE id = $1', [idOf(v)]);
  need(p, 400, 'That project was not found.');
  return Number(p.id);
}
async function finInsert(me, e) {
  const r = await wrote(`INSERT INTO fin_entries (kind, fund, amount_cents, on_date, member_id, person, method, ref, dept_id, note, request_id, mb_refund_id, project_id, created_by)
    VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
    [e.kind, e.fund || null, e.amount_cents, e.on_date, e.member_id || null, e.person || null, e.method || null, e.ref || null, e.dept_id || null, e.note || null, e.request_id || null, e.mb_refund_id || null, e.project_id || null, me.email]);
  if (e.project_id) await finProjSync(e.project_id);
  return r && r.id;
}
async function finClean(me, b) {
  const kind = FIN_KINDS.includes(b.kind) ? b.kind : null;
  need(kind, 400, 'Choose what kind of entry this is.');
  const amount = cents(b.amount);
  need(isFinite(amount) && amount > 0 && amount <= 100000000, 400, 'Please enter the amount, like 45.99.');
  const on = dayOf(b.on_date) || await finToday();
  const e = { kind, amount_cents: amount, on_date: on, method: FIN_METHODS.includes(b.method) ? b.method : null, ref: str(b.ref, 80), note: str(b.note, 1000) };
  if (kind === 'gift' || kind === 'refund') {
    e.fund = FIN_FUNDS.includes(b.fund) ? b.fund : 'Offering';
    e.member_id = b.member_id ? Number(idOf(b.member_id)) : null;
    e.person = str(b.person, 160);
    if (e.member_id) { const m = await one("SELECT trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) AS n FROM members WHERE id = $1", [e.member_id]); need(m, 400, 'That member was not found.'); e.person = m.n; }
    if (kind === 'gift' && !e.person) e.person = 'Anonymous';
    if (b.dept_id) { e.dept_id = Number(idOf(b.dept_id)); need(await one('SELECT 1 FROM fin_depts WHERE id = $1', [e.dept_id]), 400, 'That department was not found.'); }
    need(kind !== 'refund' || e.person, 400, 'Who is the refund going to?');
  } else if (kind === 'conference') {
    e.fund = FIN_FUNDS.includes(b.fund) ? b.fund : 'Tithe';
    e.person = 'Southwest Region Conference';
  } else {
    e.person = str(b.person, 160);
    e.fund = kind === 'other_in' ? (FIN_FUNDS.includes(b.fund) ? b.fund : 'Other') : null;
    if (kind === 'other_in' && b.dept_id) { e.dept_id = Number(idOf(b.dept_id)); need(await one('SELECT 1 FROM fin_depts WHERE id = $1', [e.dept_id]), 400, 'That department was not found.'); }
    if (kind === 'expense' || kind === 'payout') {
      e.dept_id = b.dept_id ? Number(idOf(b.dept_id)) : null;
      need(e.dept_id && await one('SELECT 1 FROM fin_depts WHERE id = $1', [e.dept_id]), 400, 'Choose the department.');
      need(e.person || e.note, 400, kind === 'payout' ? 'Who received the money?' : 'Who was paid, or what was it for?');
      e.project_id = await finProject(b.project_id);
    }
  }
  return e;
}
async function finSave(me, b) {
  const r = await finRole(me); finNeedT(r);
  const e = await finClean(me, b), f = finFile(b);
  const id = await finInsert(me, e);
  if (f) await q("INSERT INTO fin_receipts (entry_id, name, type, data) VALUES ($1, $2, $3, decode($4, 'base64'))", [id, f.name, f.type, f.data]);
  return { ok: true, id };
}
// One Sabbath's envelopes at once: [{member_id|person, fund, amount, method, ref}]
async function finBatch(me, b) {
  const r = await finRole(me); finNeedT(r);
  const list = Array.isArray(b.rows) ? b.rows.slice(0, 200) : [];
  need(list.length, 400, 'Add at least one gift.');
  const on = dayOf(b.on_date) || await finToday(), clean = [];
  for (const [i, x] of list.entries()) {
    try { clean.push(await finClean(me, { ...x, kind: 'gift', on_date: dayOf(x.on_date) || on, method: x.method || b.method })); }  // each line can have its own date
    catch (err) { throw new Fail(400, 'Line ' + (i + 1) + ': ' + err.message); }
  }
  for (const e of clean) await finInsert(me, e);
  return { ok: true, saved: clean.length, total_cents: clean.reduce((a, e) => a + e.amount_cents, 0) };
}
async function finVoid(me, b) {
  const r = await finRole(me); finNeedT(r);
  const reason = str(b.reason, 300);
  need(reason.length >= 3, 400, 'Please say why this entry is being voided.');
  const e = await one('SELECT id, voided_at, request_id, project_id FROM fin_entries WHERE id = $1', [idOf(b.id)]);
  need(e, 404, 'That entry was not found.');
  need(!e.voided_at, 400, 'That entry is already voided.');
  await q('UPDATE fin_entries SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1', [e.id, me.email, reason]);
  if (e.request_id) await q("UPDATE fin_requests SET status = 'Approved', entry_id = NULL, paid_at = NULL WHERE id = $1 AND entry_id = $2", [e.request_id, e.id]);
  if (e.project_id) await finProjSync(e.project_id);
  return { ok: true };
}
// Edit (Jimmy, Jan 1, 2027: "add edit, delete"). An edit never overwrites: the old entry is marked voided
// ("Edited, replaced by #N") and the corrected one is saved, so the history shows both. A receipt moves to the new entry.
async function finEdit(me, b) {
  const r = await finRole(me); finNeedT(r);
  const o = await one('SELECT * FROM fin_entries WHERE id = $1', [idOf(b.id)]);
  need(o, 404, 'That entry was not found.');
  need(!o.voided_at, 400, 'That entry was deleted, so it cannot be edited.');
  need(!o.request_id && !o.mb_refund_id, 400, 'This came from a request. Delete it and pay the request again instead.');
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const v = { kind: o.kind, amount: has('amount') ? b.amount : Number(o.amount_cents) / 100, on_date: has('on_date') ? b.on_date : o.on_date,
    fund: has('fund') ? b.fund : o.fund, method: has('method') ? b.method : o.method, ref: has('ref') ? b.ref : o.ref, note: has('note') ? b.note : o.note,
    dept_id: has('dept_id') ? b.dept_id : o.dept_id, project_id: has('project_id') ? b.project_id : o.project_id,
    member_id: o.member_id, person: o.person };
  if (has('member_id') || has('person')) { v.member_id = b.member_id || null; v.person = b.member_id ? null : b.person; }
  if (v.on_date instanceof Date) v.on_date = v.on_date.toISOString().slice(0, 10);
  const e = await finClean(me, v);
  const nid = await finInsert(me, e);
  await q('UPDATE fin_entries SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1', [o.id, me.email, 'Edited, replaced by #' + nid]);
  await q('UPDATE fin_receipts SET entry_id = $2 WHERE entry_id = $1', [o.id, nid]);
  if (o.project_id && String(o.project_id) !== String(e.project_id || '')) await finProjSync(o.project_id);
  if (e.project_id) await finProjSync(e.project_id);
  return { ok: true, id: nid };
}
async function finEntries(me, b) {
  const r = await finRole(me); finNeedV(r);
  const w = ['TRUE'], p = [];
  if (FIN_KINDS.includes(b.kind)) { p.push(b.kind); w.push('e.kind = $' + p.length); }
  else if (b.kind === 'in') w.push('e.kind IN ' + FIN_IN);
  else if (b.kind === 'out') w.push('e.kind IN ' + FIN_OUT);
  if (dayOf(b.from)) { p.push(b.from); w.push('e.on_date >= $' + p.length + '::date'); }
  if (dayOf(b.to)) { p.push(b.to); w.push('e.on_date <= $' + p.length + '::date'); }
  if (b.dept_id) { p.push(Number(idOf(b.dept_id))); w.push('e.dept_id = $' + p.length); }
  if (FIN_FUNDS.includes(b.fund)) { p.push(b.fund); w.push('e.fund = $' + p.length); }
  const qq = str(b.q, 80);
  if (qq) { p.push('%' + qq.toLowerCase() + '%'); w.push(`(lower(coalesce(e.person,'')) LIKE $${p.length} OR lower(coalesce(e.note,'')) LIKE $${p.length} OR lower(coalesce(e.ref,'')) LIKE $${p.length})`); }
  if (!b.voided) w.push('e.voided_at IS NULL');
  const list = await rows(`SELECT ${FIN_COLS} FROM ${FIN_FROM} WHERE ${w.join(' AND ')} ORDER BY e.on_date DESC, e.id DESC LIMIT 600`, p);
  return { entries: list };
}
async function finReceipt(me, b) {
  const r = await finRole(me);
  const x = await one("SELECT f.name, f.type, encode(f.data, 'base64') AS data, e.dept_id FROM fin_receipts f JOIN fin_entries e ON e.id = f.entry_id WHERE f.entry_id = $1", [idOf(b.id)]);
  need(x && (r.view || (x.dept_id && r.leads.includes(Number(x.dept_id)))), 404, 'That receipt was not found.');
  return { name: x.name, type: x.type, data: String(x.data || '').replace(/\s+/g, '') };
}
async function finBalance() {
  const o = await one("SELECT value FROM automation_status WHERE key = 'fin_opening'");
  let open = { cents: 0, date: null };
  try { open = { ...open, ...JSON.parse(o && o.value || '{}') }; } catch (err) { /* keep zero */ }
  const s = await one(`SELECT coalesce(sum(CASE WHEN kind IN ${FIN_IN} THEN amount_cents ELSE -amount_cents END), 0)::bigint AS net
    FROM fin_entries WHERE voided_at IS NULL AND ($1::date IS NULL OR on_date >= $1::date)`, [open.date]);
  return { opening_cents: Number(open.cents) || 0, opening_date: open.date, balance_cents: (Number(open.cents) || 0) + Number(s.net) };
}
async function finOpening(me, b) {
  const r = await finRole(me); finNeedT(r);
  const c = cents(b.amount), d = dayOf(b.date);
  need(isFinite(c) && c >= 0, 400, 'Enter the amount in the bank on the start date.');
  need(d, 400, 'Choose the start date.');
  await q(`INSERT INTO automation_status (key, value, updated_at) VALUES ('fin_opening', $1, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [JSON.stringify({ cents: c, date: d, by: me.email })]);
  return finBalance();
}
async function finDeptRows(year, only) {
  return rows(`SELECT d.id, d.name, d.leaders, d.active, d.sort, coalesce(bu.cents, 0)::bigint AS budget_cents,
      coalesce((SELECT sum(amount_cents) FROM fin_entries e WHERE e.dept_id = d.id AND e.voided_at IS NULL AND e.kind IN ('expense','payout') AND extract(year FROM e.on_date) = $1), 0)::bigint AS spent_cents,
      coalesce((SELECT sum(amount_cents) FROM fin_entries e WHERE e.dept_id = d.id AND e.voided_at IS NULL AND e.kind IN ('gift','other_in') AND extract(year FROM e.on_date) = $1), 0)::bigint AS raised_cents,
      (SELECT count(*)::int FROM fin_requests x WHERE x.dept_id = d.id AND x.status = 'Waiting') AS waiting
    FROM fin_depts d LEFT JOIN fin_budgets bu ON bu.dept_id = d.id AND bu.year = $1
    WHERE ($2::jsonb IS NULL OR d.id IN (SELECT jsonb_array_elements_text($2::jsonb)::int)) ORDER BY d.active DESC, d.sort, d.name`, [year, only ? JSON.stringify(only) : null]);
}
async function finOverview(me, b) {
  const r = await finRole(me);
  need(r.any, 403, 'You do not have access to the church finances. Ask an admin if you need it.');
  await finDeptsSeed();
  const today = await finToday(), year = finYear(b.year) || Number(today.slice(0, 4)), month = finMonth(b.month) || today.slice(0, 7);
  const depts = await finDeptRows(year, r.view ? null : r.leads);
  const out = { role: r, today, year, month, funds: FIN_FUNDS, methods: FIN_METHODS, depts };
  if (!r.view) return out;
  const m = await one(`SELECT
      coalesce(sum(amount_cents) FILTER (WHERE kind IN ${FIN_IN} AND to_char(on_date,'YYYY-MM') = $1), 0)::bigint AS month_in,
      coalesce(sum(amount_cents) FILTER (WHERE kind IN ${FIN_OUT} AND to_char(on_date,'YYYY-MM') = $1), 0)::bigint AS month_out,
      coalesce(sum(amount_cents) FILTER (WHERE kind IN ${FIN_IN} AND extract(year FROM on_date) = $2), 0)::bigint AS year_in,
      coalesce(sum(amount_cents) FILTER (WHERE kind IN ${FIN_OUT} AND extract(year FROM on_date) = $2), 0)::bigint AS year_out,
      coalesce(sum(amount_cents) FILTER (WHERE kind = 'gift' AND fund IN ('Tithe','Missions')), 0)::bigint AS conf_due_all,
      coalesce(sum(amount_cents) FILTER (WHERE kind = 'conference'), 0)::bigint AS conf_sent_all,
      coalesce(sum(amount_cents) FILTER (WHERE kind = 'refund' AND fund IN ('Tithe','Missions')), 0)::bigint AS conf_refund_all
    FROM fin_entries WHERE voided_at IS NULL`, [month, year]);
  const byFund = await rows(`SELECT fund, coalesce(sum(CASE WHEN kind = 'refund' THEN -amount_cents ELSE amount_cents END), 0)::bigint AS cents FROM fin_entries
    WHERE voided_at IS NULL AND kind IN ('gift','other_in','refund') AND to_char(on_date,'YYYY-MM') = $1 GROUP BY fund`, [month]);
  const waiting = await one("SELECT count(*)::int AS n, coalesce(sum(amount_cents), 0)::bigint AS c FROM fin_requests WHERE status = 'Waiting'");
  const approved = await one("SELECT count(*)::int AS n, coalesce(sum(amount_cents), 0)::bigint AS c FROM fin_requests WHERE status = 'Approved'");
  const rf = await one("SELECT count(*)::int AS n FROM mb_refunds WHERE status IN ('Sent','Approved')");
  return { ...out, ...(await finBalance()), month_in: Number(m.month_in), month_out: Number(m.month_out), year_in: Number(m.year_in), year_out: Number(m.year_out),
    conference_owed: Number(m.conf_due_all) - Number(m.conf_refund_all) - Number(m.conf_sent_all), by_fund: byFund,
    waiting: { n: waiting.n, cents: Number(waiting.c) }, approved: { n: approved.n, cents: Number(approved.c) }, member_refunds_open: rf.n };
}
async function finPeople(me) {
  const r = await finRole(me); finNeedV(r);
  return { people: await rows(`SELECT id, trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) AS name FROM members
    WHERE trim(coalesce(first_name,'') || coalesce(last_name,'')) <> '' ORDER BY last_name, first_name`) };
}
async function finDeptSave(me, b) {
  const r = await finRole(me); finNeedT(r);
  const name = str(b.name, 80), year = finYear(b.year), budget = b.budget === '' || b.budget == null ? null : cents(b.budget);
  const leaders = (Array.isArray(b.leaders) ? b.leaders : String(b.leaders || '').split(/[\s,;]+/)).map(lower).filter((x) => EMAIL_RE.test(x)).slice(0, 10);
  let id = b.id ? Number(idOf(b.id)) : null;
  if (id) {
    need(name.length >= 2, 400, 'Give the department a name.');
    await q('UPDATE fin_depts SET name = $2, leaders = ARRAY(SELECT jsonb_array_elements_text($3::jsonb)), active = $4 WHERE id = $1', [id, name, JSON.stringify(leaders), b.active !== false]);
  } else {
    need(name.length >= 2, 400, 'Give the department a name.');
    need(!(await one('SELECT 1 FROM fin_depts WHERE lower(name) = lower($1)', [name])), 400, 'There is already a department with that name.');
    const x = await wrote('INSERT INTO fin_depts (name, leaders, sort) VALUES ($1, ARRAY(SELECT jsonb_array_elements_text($2::jsonb)), (SELECT coalesce(max(sort), 0) + 1 FROM fin_depts)) RETURNING id', [name, JSON.stringify(leaders)]);
    id = x.id;
  }
  if (year && budget != null) {
    need(isFinite(budget) && budget >= 0, 400, 'Enter the budget, like 1500.');
    await q('INSERT INTO fin_budgets (dept_id, year, cents) VALUES ($1, $2, $3) ON CONFLICT (dept_id, year) DO UPDATE SET cents = excluded.cents', [id, year, budget]);
  }
  return { ok: true, id };
}
const FIN_RQ_COLS = `x.id, x.dept_id, d.name AS dept, x.amount_cents::bigint AS amount_cents, x.reason, to_char(x.needed_by, 'YYYY-MM-DD') AS needed_by, x.requested_by, x.requested_name,
  x.status, x.note, x.decided_by, to_char(x.decided_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS decided_on, to_char(x.paid_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS paid_on,
  x.entry_id, x.project_id, (SELECT name FROM projects pp WHERE pp.id = x.project_id) AS project, to_char(x.created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS sent_on`;
async function finRequests(me) {
  const r = await finRole(me);
  need(r.any, 403, 'You do not have access to the church finances.');
  const only = r.view ? null : r.leads;
  return { requests: await rows(`SELECT ${FIN_RQ_COLS} FROM fin_requests x JOIN fin_depts d ON d.id = x.dept_id
    WHERE ($1::jsonb IS NULL OR x.dept_id IN (SELECT jsonb_array_elements_text($1::jsonb)::int)) ORDER BY (x.status = 'Waiting') DESC, (x.status = 'Approved') DESC, x.id DESC LIMIT 300`, [only ? JSON.stringify(only) : null]) };
}
async function finRequest(me, b) {
  const r = await finRole(me);
  const dept = Number(idOf(b.dept_id));
  need(r.treasurer || r.leads.includes(dept), 403, 'Only the leader of this department can ask for its money.');
  const d = await one('SELECT id, name FROM fin_depts WHERE id = $1 AND active', [dept]);
  need(d, 400, 'That department was not found.');
  const amount = cents(b.amount), reason = str(b.reason, 1000), by = dayOf(b.needed_by);
  need(isFinite(amount) && amount > 0 && amount <= 100000000, 400, 'Please enter the amount, like 250.');
  need(reason.length >= 3, 400, 'Please say what the money is for.');
  need(await limit('fin-req:' + lower(me.email), 30, 1440), 429, 'That is a lot of requests for one day. Please try again tomorrow.');
  const proj = await finProject(b.project_id);
  const x = await wrote(`INSERT INTO fin_requests (dept_id, amount_cents, reason, needed_by, requested_by, requested_name, project_id) VALUES ($1, $2, $3, $4::date, $5, $6, $7) RETURNING id`,
    [dept, amount, reason, by, lower(me.email), me.full_name || me.email, proj]);
  for (const t of await mbApprovers())
    if (t !== lower(me.email))
      await mail({ to: t, subject: 'Money request: ' + usd(amount) + ' for ' + d.name, tag: 'fin-request', noreply: true,
        text: `${me.full_name || me.email} asked for ${usd(amount)} for ${d.name}.\n\nWhat it is for:\n${reason}${by ? '\n\nNeeded by: ' + by : ''}\n\nApprove or decline it in Admin, Finance, Requests:\n${SITE}/admin/` });
  return { ok: true, id: x && x.id };
}
async function finDecide(me, b) {
  const r = await finRole(me); finNeedT(r);
  const x = await one(`SELECT ${FIN_RQ_COLS} FROM fin_requests x JOIN fin_depts d ON d.id = x.dept_id WHERE x.id = $1`, [idOf(b.id)]);
  need(x, 404, 'That request was not found.');
  const note = str(b.note, 1000), act = b.action;
  if (act === 'approve' || act === 'decline') {
    need(x.status === 'Waiting', 400, 'That request was already answered.');
    const st = act === 'approve' ? 'Approved' : 'Declined';
    await q('UPDATE fin_requests SET status = $2, note = $3, decided_by = $4, decided_at = now() WHERE id = $1', [x.id, st, note, me.email]);
    await mail({ to: x.requested_by, subject: 'Your money request for ' + x.dept + ': ' + (st === 'Approved' ? 'approved' : 'not approved'), tag: 'fin-request-status', reply_to: me.email,
      text: `Hello,\n\nYour request for ${usd(x.amount_cents)} for ${x.dept} was ${st === 'Approved' ? 'approved. You will hear again when the money is sent' : 'not approved'}.\n\nFor: ${x.reason}${note ? '\n\nNote from the treasurer:\n' + note : ''}\n\nShekinah Haitian SDA Church` });
  } else if (act === 'pay') {
    need(x.status === 'Approved', 400, 'Approve the request before marking it paid.');
    const amount = b.amount != null && b.amount !== '' ? cents(b.amount) : Number(x.amount_cents);
    need(isFinite(amount) && amount > 0, 400, 'Enter the amount paid.');
    const id = await finInsert(me, { kind: 'payout', amount_cents: amount, on_date: dayOf(b.on_date) || await finToday(), dept_id: x.dept_id, person: x.requested_name,
      method: FIN_METHODS.includes(b.method) ? b.method : null, ref: str(b.ref, 80), note: x.reason, request_id: x.id, project_id: x.project_id });
    await q('UPDATE fin_requests SET status = $2, entry_id = $3, paid_at = now(), note = coalesce(nullif($4, \'\'), note) WHERE id = $1', [x.id, 'Paid', id, note]);
    await mail({ to: x.requested_by, subject: 'Money sent for ' + x.dept + ': ' + usd(amount), tag: 'fin-request-paid', reply_to: me.email,
      text: `Hello,\n\nThe treasurer sent ${usd(amount)} for ${x.dept}${b.method ? ' by ' + b.method : ''}.\n\nFor: ${x.reason}\n\nPlease keep your receipts and give them to the treasurer.\n\nShekinah Haitian SDA Church` });
  } else throw new Fail(400, 'Choose approve, decline or paid.');
  return finRequests(me);
}
// Projects (from the Projects page) with what Finance recorded for each. Leaders see only their department's.
async function finProjects(me, b) {
  const r = await finRole(me);
  need(r.any, 403, 'You do not have access to the church finances.');
  const names = r.view ? null : (await rows('SELECT name FROM fin_depts WHERE id IN (SELECT jsonb_array_elements_text($1::jsonb)::int)', [JSON.stringify(r.leads)])).map((x) => x.name);
  const list = await rows(`SELECT p.id, p.name, p.dept, p.status, p.cost::float AS planned, to_char(p.start_on, 'YYYY-MM-DD') AS start_on, to_char(p.end_on, 'YYYY-MM-DD') AS end_on,
      round(coalesce(p.actual_cost, 0) * 100)::bigint AS spent_cents
    FROM projects p WHERE ($1::jsonb IS NULL OR p.dept IN (SELECT jsonb_array_elements_text($1::jsonb))) ORDER BY (p.status = 'Completed'), p.name`, [names ? JSON.stringify(names) : null]);
  const out = { projects: list };
  if (b && b.id) {
    const pid = Number(idOf(b.id));
    need(list.some((p) => Number(p.id) === pid), 404, 'That project was not found.');
    out.entries = await rows(`SELECT ${FIN_COLS} FROM ${FIN_FROM} WHERE e.project_id = $1 AND e.voided_at IS NULL ORDER BY e.on_date DESC, e.id DESC LIMIT 300`, [pid]);
  }
  return out;
}
// Giving statement for one person and year (for taxes). Refunds are subtracted.
async function finStatement(me, b) {
  const r = await finRole(me); finNeedV(r);
  const year = finYear(b.year);
  need(year, 400, 'Choose the year.');
  const mid = b.member_id ? Number(idOf(b.member_id)) : null, person = str(b.person, 160);
  need(mid || person, 400, 'Choose the person.');
  const gifts = await rows(`SELECT ${FIN_COLS} FROM ${FIN_FROM} WHERE e.voided_at IS NULL AND e.kind IN ('gift','refund') AND extract(year FROM e.on_date) = $1
    AND (($2::int IS NOT NULL AND e.member_id = $2) OR ($2::int IS NULL AND lower(e.person) = lower($3))) ORDER BY e.on_date, e.id`, [year, mid, person]);
  let name = person, addr = null;
  if (mid) {
    const m = await one("SELECT trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) AS n, address, city, state, zip FROM members WHERE id = $1", [mid]);
    if (m) { name = m.n; addr = [m.address, [m.city, m.state, m.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '); }
  }
  return { year, name, address: addr, gifts, total_cents: gifts.reduce((a, g) => a + (g.kind === 'refund' ? -1 : 1) * Number(g.amount_cents), 0) };
}
// Monthly board report.
async function finReport(me, b) {
  const r = await finRole(me); finNeedV(r);
  const month = finMonth(b.month) || (await finToday()).slice(0, 7), start = month + '-01';
  const bal = await finBalance();
  const before = await one(`SELECT coalesce(sum(CASE WHEN kind IN ${FIN_IN} THEN amount_cents ELSE -amount_cents END), 0)::bigint AS net
    FROM fin_entries WHERE voided_at IS NULL AND on_date < $1::date AND ($2::date IS NULL OR on_date >= $2::date)`, [start, bal.opening_date]);
  const opening = bal.opening_date && bal.opening_date >= start ? null : bal.opening_cents + Number(before.net);
  const sum = (sql) => rows(sql, [month]);
  const income = await sum(`SELECT coalesce(fund, 'Other') AS label, sum(amount_cents)::bigint AS cents FROM fin_entries WHERE voided_at IS NULL AND kind IN ${FIN_IN} AND to_char(on_date,'YYYY-MM') = $1 GROUP BY 1 ORDER BY 2 DESC`);
  const expenses = await sum(`SELECT coalesce(d.name, 'No department') AS label, sum(e.amount_cents) FILTER (WHERE e.kind = 'expense')::bigint AS expense_cents,
      sum(e.amount_cents) FILTER (WHERE e.kind = 'payout')::bigint AS payout_cents, sum(e.amount_cents)::bigint AS cents
    FROM fin_entries e LEFT JOIN fin_depts d ON d.id = e.dept_id WHERE e.voided_at IS NULL AND e.kind IN ('expense','payout') AND to_char(e.on_date,'YYYY-MM') = $1 GROUP BY 1 ORDER BY 4 DESC`);
  const refunds = await sum(`SELECT coalesce(fund, 'Other') AS label, sum(amount_cents)::bigint AS cents, count(*)::int AS n FROM fin_entries WHERE voided_at IS NULL AND kind = 'refund' AND to_char(on_date,'YYYY-MM') = $1 GROUP BY 1`);
  const conference = await sum(`SELECT coalesce(fund, 'Tithe') AS label, sum(amount_cents)::bigint AS cents FROM fin_entries WHERE voided_at IS NULL AND kind = 'conference' AND to_char(on_date,'YYYY-MM') = $1 GROUP BY 1`);
  const t = (l) => l.reduce((a, x) => a + Number(x.cents || 0), 0);
  const inT = t(income), outT = t(expenses) + t(refunds) + t(conference);
  const depts = await finDeptRows(Number(month.slice(0, 4)), null);
  const projects = await rows(`SELECT p.name, p.cost::float AS planned,
      round(coalesce(p.actual_cost, 0) * 100)::bigint AS spent_cents,
      coalesce((SELECT sum(amount_cents) FROM fin_entries e WHERE e.project_id = p.id AND e.voided_at IS NULL AND e.kind IN ('expense','payout') AND to_char(e.on_date,'YYYY-MM') = $1), 0)::bigint AS month_cents
    FROM projects p WHERE EXISTS (SELECT 1 FROM fin_entries e WHERE e.project_id = p.id AND e.voided_at IS NULL) ORDER BY p.name`, [month]);
  const raised = await sum(`SELECT d.name AS label, sum(e.amount_cents)::bigint AS cents FROM fin_entries e JOIN fin_depts d ON d.id = e.dept_id
    WHERE e.voided_at IS NULL AND e.kind IN ('gift','other_in') AND to_char(e.on_date,'YYYY-MM') = $1 GROUP BY 1 ORDER BY 2 DESC`);
  return { month, opening_cents: opening, income, expenses, refunds, conference, raised, projects, income_cents: inT, out_cents: outT, net_cents: inT - outT,
    closing_cents: opening == null ? null : opening + inT - outT, depts: depts.filter((d) => d.active && (Number(d.budget_cents) || Number(d.spent_cents) || Number(d.raised_cents))) };
}
// A paid member refund request (Member Requests) is also written into the books as a department expense.
async function finFromMbRefund(me, rid) {
  const x = await one('SELECT id, name, amount, purpose, dept FROM mb_refunds WHERE id = $1', [rid]);
  if (!x || await one('SELECT 1 FROM fin_entries WHERE mb_refund_id = $1 AND voided_at IS NULL', [rid])) return;
  await finDeptsSeed();
  const d = await one('SELECT id FROM fin_depts WHERE lower(name) = lower($1)', [x.dept || 'Other']) || await one("SELECT id FROM fin_depts WHERE name = 'Other'");
  await finInsert(me, { kind: 'expense', amount_cents: Math.round(Number(x.amount) * 100), on_date: await finToday(), dept_id: d && d.id, person: x.name,
    note: 'Paid back: ' + x.purpose, mb_refund_id: x.id });
}
async function finAccess(me, b) {
  need(me.perms.team_manage, 403, 'Only team managers can change who sees the finances.');
  const email = lower(str(b && b.email, 200));
  need(await one('SELECT 1 FROM admins WHERE lower(email) = $1', [email]), 404, 'That person is not on the team.');
  await q(`INSERT INTO admin_extra (email, fin_view, updated_by, updated_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (email) DO UPDATE SET fin_view = excluded.fin_view, updated_by = excluded.updated_by, updated_at = now()`, [email, !!(b && b.view), me.email]);
  return teamExtra(me);
}
const FIN_ROUTES = { 'POST /mb/admin/fin/overview': finOverview, 'POST /mb/admin/fin/entries': finEntries, 'POST /mb/admin/fin/save': finSave, 'POST /mb/admin/fin/batch': finBatch,
  'POST /mb/admin/fin/void': finVoid, 'POST /mb/admin/fin/edit': finEdit, 'POST /mb/admin/cal/read': calRead, 'POST /mb/admin/members/read': memberRead, 'POST /mb/admin/cal/import': calImport, 'POST /mb/admin/fin/receipt': finReceipt, 'POST /mb/admin/fin/opening': finOpening, 'POST /mb/admin/fin/people': finPeople,
  'POST /mb/admin/fin/dept': finDeptSave, 'POST /mb/admin/fin/requests': finRequests, 'POST /mb/admin/fin/request': finRequest, 'POST /mb/admin/fin/decide': finDecide,
  'POST /mb/admin/fin/statement': finStatement, 'POST /mb/admin/fin/projects': finProjects, 'POST /mb/admin/fin/report': finReport, 'POST /mb/admin/fin/access': finAccess };

// ---- Add events from screenshots (Jimmy, Jan 1, 2027: "upload a screen shot of the events and the system will add it").
// Claude reads the picture and returns a list; nothing is saved until the person checks the list and presses Add.
// Uses Neon AI Gateway (no key to add).
const CAL_READ_PROMPT = (today) => `This is a screenshot or photo of church events (a flyer, a calendar, a bulletin or a list). Today is ${today}.
Read every event on it. Return ONLY a JSON array, no other words. One object per event with these keys:
title, starts_on (YYYY-MM-DD), ends_on (YYYY-MM-DD only if it lasts more than one day, else ""), start_time (24 hour HH:MM, else ""), end_time (24 hour HH:MM, else ""),
location, details, category (one of: ${CAL_KINDS.join(', ')}), repeat (one of: none, weekly, monthly, yearly), repeat_until (YYYY-MM-DD or ""), unsure (true when any part was hard to read or guessed, else false).
When the year is not shown, use the next date on or after today. Copy names and places as written; do not invent anything. Put other useful words (speaker, theme, who it is for) in details.
If something happens every week (for example "every Wednesday"), give the first date and repeat "weekly". If the image has no events, return [].`;
async function calRead(me, b) {
  need(calEdit(me), 403, 'Only people who can edit the calendar can add events.');
  need(aiReady(), 503, 'Reading screenshots is not turned on yet. Neon AI Gateway needs to be on for this branch (or an ANTHROPIC_API_KEY added to the members function).');
  const type = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(b.media_type) ? b.media_type : null;
  const data = typeof b.data === 'string' ? b.data.replace(/^data:[^,]+,/, '') : '';
  need(type && data.length > 100 && data.length < 5500000 && /^[A-Za-z0-9+/=\s]+$/.test(data.slice(0, 2000)), 400, 'Please choose a screenshot or photo (JPG or PNG).');
  if (!(await limit('read-events:' + me.email, 60, 60))) throw new Fail(429, 'That is a lot of screenshots for one hour. Please wait a bit and try again.');
  const today = (await one("SELECT to_char((now() AT TIME ZONE 'America/Chicago')::date, 'YYYY-MM-DD') AS d")).d;
  // Haiku reads a flyer well and costs a fraction of a cent per picture.
  const r = await aiFetch({ model: process.env.CAL_AI_MODEL || 'claude-haiku-5-5', max_tokens: 8000, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: type, data } }, { type: 'text', text: CAL_READ_PROMPT(today) }] }] });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.log('read events failed', r.status, JSON.stringify(j).slice(0, 300)); throw new Fail(502, 'The screenshot could not be read right now' + (/credit/i.test(JSON.stringify(j)) ? ' (the AI account is out of credit)' : '') + '. Please try again.'); }
  const text = (j.content || []).map((c) => c.text || '').join('');
  let list = [];
  try { list = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(Date.parse(v)) ? v : '');
  const hm = (v) => { const t = timeOf(v); if (t) return t; const m = /^(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?\s*m\.?$/i.exec(String(v || '').trim()); if (!m || +m[1] < 1 || +m[1] > 12) return '';
    return String((+m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0)).padStart(2, '0') + ':' + (m[2] || '00'); };
  return { events: list.slice(0, 200).map((e) => ({ title: str(e && e.title, 200), starts_on: day(e && e.starts_on), ends_on: day(e && e.ends_on),
    start_time: hm(e && e.start_time), end_time: hm(e && e.end_time), location: str(e && e.location, 300), details: str(e && e.details, 2000),
    category: CAL_KINDS.includes(e && e.category) ? e.category : 'Other', repeat: REPEATS.includes(e && e.repeat) ? e.repeat : 'none', repeat_until: day(e && e.repeat_until),
    unsure: !!(e && e.unsure) })).filter((e) => e.title) };
}
// Saves the checked list one by one with the normal event rules (names the ones skipped, like a duplicate).
async function calImport(me, b) {
  need(calEdit(me), 403, 'Only people who can edit the calendar can add events.');
  const list = Array.isArray(b.events) ? b.events.slice(0, 200) : [];
  need(list.length, 400, 'There are no events to add.');
  let added = 0; const skipped = [];
  for (const e of list) {
    try { await eventSave(me, { event: { title: e.title, starts_on: e.starts_on, ends_on: e.ends_on || null, start_time: e.start_time, end_time: e.end_time, location: e.location, details: e.details,
      category: e.category, is_public: e.is_public !== false, repeat: e.repeat || 'none', repeat_until: e.repeat_until || null, is_program: false } }); added++; }
    catch (err) { skipped.push({ title: str(e && e.title, 200) || '(no name)', reason: err.message }); }
  }
  return { added, skipped };
}
const MB_ADMIN = { 'GET /mb/admin/me': mbAdminMe, 'GET /mb/admin/refunds': mbAdminRefunds, 'POST /mb/admin/decide': mbAdminDecide,
  'POST /mb/admin/receipt': async (me, b) => { need((await mbTreasurer(me)) || me.perms.team_manage, 403, 'Only the treasurer can see receipts.'); return mbReceipt(me, b, true); },
  'GET /mb/admin/ideas': mbAdminIdeas, 'POST /mb/admin/idea': mbAdminIdea, 'GET /mb/admin/members': mbAdminMembers,
  'POST /mb/admin/add': mbAdminAdd, 'POST /mb/admin/remove': mbAdminRemove, 'POST /mb/admin/approvers': mbAdminApprovers,
  'POST /mb/admin/cards/people': cardsPeople, 'POST /mb/admin/cards/send': cardsSend, 'POST /mb/admin/cards/verify': cardsVerify, 'POST /mb/admin/cards/view': cardsView, 'POST /mb/admin/cards/stats': cardsStats, 'POST /mb/admin/cards/price': cardsPriceSave,
  'GET /mb/admin/extra': teamExtra, 'POST /mb/admin/extra': teamExtraSave, 'POST /mb/admin/cards/nomail': cardsNoMail, 'POST /mb/admin/cards/limit': cardsLimitSave, 'POST /mb/admin/cards/auto': cardsAuto, 'POST /mb/admin/cards/due': cardsPreviewNow, ...FIN_ROUTES };
// Emails scheduled for later (mb_outbox). A Neon trigger calls POST /mb/outbox; it only sends rows that are due, once.
async function mbOutbox() {
  const r0 = await q("WITH x AS (UPDATE mb_outbox SET sent_at = now() WHERE id IN (SELECT id FROM mb_outbox WHERE sent_at IS NULL AND send_at <= now() ORDER BY id LIMIT 12 FOR UPDATE SKIP LOCKED) RETURNING id, msg) SELECT coalesce(json_agg(x), '[]'::json) AS j FROM x");
  const j0 = r0[0] ? r0[0].j : '[]', due = typeof j0 === 'string' ? JSON.parse(j0) : j0;
  let sent = 0;
  for (const r of due) { if (r !== due[0]) await new Promise((ok) => setTimeout(ok, 600)); const m = await mail(r.msg); if (m.ok) sent++; await q('UPDATE mb_outbox SET result = $2 WHERE id = $1', [r.id, m.ok ? 'sent ' + (m.id || '') : 'failed: ' + m.detail]); }
  return { ok: true, due: due.length, sent };
}
const MB_MINE = { 'GET /mb/mine': mbMine, 'POST /mb/refund': mbRefund, 'POST /mb/suggest': mbSuggest, 'POST /mb/receipt': (u, b) => mbReceipt(u, b, false) };
export async function mbFetch(req) {
  const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/', key = req.method + ' ' + path, pub = !path.startsWith('/mb/admin');
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(req, pub) };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  try {
    let out;
    if (key === 'GET /' || key === 'GET /health') out = { ok: true, service: 'shekinah members' };
    else if (key === 'POST /mb/login') out = await mbLoginStart(req);
    else if (key === 'POST /mb/verify') out = await mbLoginVerify(req);
    else if (key === 'POST /mb/logout') out = await mbLogout(req);
    else if (key === 'POST /mb/outbox') out = await mbOutbox();
    else if (req.method === 'POST' && path.startsWith('/mb/cron/cards/')) {
      const k = await one("SELECT value FROM automation_status WHERE key = 'cards_cron_key'");
      need(k && k.value && path === '/mb/cron/cards/' + k.value, 404, 'Not found.');
      out = await cardsCron();
    }
    else if (MB_MINE[key]) { const u = await mbWho(req); out = await MB_MINE[key](u, req.method === 'POST' ? await body(req) : {}); }
    else if (MB_ADMIN[key]) { const me = await who(req); out = await MB_ADMIN[key](me, req.method === 'POST' ? await body(req) : {}); }
    else throw new Fail(404, 'Not found.');
    return new Response(JSON.stringify(out), { status: 200, headers });
  } catch (e) {
    if (e instanceof Fail) return new Response(JSON.stringify({ error: e.message }), { status: e.status, headers });
    console.error(path, e);
    return new Response(JSON.stringify({ error: 'Something went wrong on our side. Please try again.' }), { status: 500, headers });
  }
}

// ---------- Orders (Jimmy, Nov 29, 2026): T-shirts and other church orders ----------
// Admin > Manage > Orders. People order at shekinahsda.org/order/?i=<code> (no index, only by link).
// Each order gets a short code (like CT-4821) to put in the Zelle or Cash App memo. A Google Apps Script in
// info@shekinahsda.org forwards Chase Zelle and Cash App alert emails to POST /orders/payments/ingest with a
// secret key; a payment with the right code and amount marks the order paid, anything else waits for review.
// The "needed on" date follows the two month rule like church programs; an admin can override it for emergencies.
const ORD_ITEM_COLS = `id, code, prefix, kind, goal_cents, goal_projects, sort, title, description, price_cents, sizes, ask_names, choice_label, name_label, stock, to_char(deadline, 'YYYY-MM-DD') AS deadline,
  to_char(needed_on, 'YYYY-MM-DD') AS needed_on, lead_override, override_reason, override_by, zelle, cashapp, closed, created_by, created_at`;
const ORD_COLS = `id, item_id, code, name, email, phone, lines, qty, total_cents, paid_cents, status, paid_via, paid_at, picked_up, note, added_by, created_at, updated_at`;
const ordEdit = (me) => !!(me.perms.calendar_edit || me.perms.team_manage);
const ordNeed = (me) => need(ordEdit(me), 403, 'You do not have permission to manage orders.');
const ORD_DAY = /^\d{4}-\d{2}-\d{2}$/;
const cents = (v) => { const n = Math.round(Number(String(v == null ? '' : v).replace(/[$,\s]/g, '')) * 100); return isFinite(n) ? n : NaN; };
const usd = (c) => '$' + (Number(c || 0) / 100).toFixed(2).replace(/\.00$/, '');
// Choices (Dec 2026: any kind of order). "S, M, L, 2XL=18" means 2XL costs $18, the rest use the base price.
const choiceList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 40).map((x) => {
  const m = /^(.*?)\s*=\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*$/.exec(x);
  return m && m[1] ? { label: m[1].slice(0, 40), price_cents: Math.round(Number(m[2]) * 100) } : { label: x.slice(0, 40), price_cents: null };
});
const sizeList = (s) => choiceList(s).map((c) => c.label);
const choiceText = (s) => choiceList(s).map((c) => c.price_cents == null ? c.label : c.label + '=' + (c.price_cents / 100).toFixed(2).replace(/\.00$/, '')).join(', ');
const ordUsed = async (id) => Number((await one("SELECT coalesce(sum(qty), 0)::int AS n FROM orders WHERE item_id = $1 AND status <> 'cancelled'", [id])).n);
const todayCt = async () => (await one("SELECT to_char((now() AT TIME ZONE 'America/Chicago')::date, 'YYYY-MM-DD') AS d")).d;
function prefixOf(title) {
  const w = String(title).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const p = (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || 'OR').slice(0, 2)).replace(/[^A-Z]/g, 'X');
  return p.length === 2 ? p : 'OR';
}

async function ordersGet(me) {
  ordNeed(me);
  const items = await rows(`SELECT ${ORD_ITEM_COLS.replace(/\n/g, ' ')},
      (deadline < (now() AT TIME ZONE 'America/Chicago')::date) AS past,
      (SELECT count(*) FROM orders o WHERE o.item_id = i.id AND o.status <> 'cancelled')::int AS orders,
      (SELECT coalesce(sum(qty), 0) FROM orders o WHERE o.item_id = i.id AND o.status <> 'cancelled')::int AS qty,
      (SELECT count(*) FROM orders o WHERE o.item_id = i.id AND o.status = 'unpaid')::int AS unpaid,
      (SELECT coalesce(sum(paid_cents), 0) FROM orders o WHERE o.item_id = i.id AND o.status <> 'cancelled')::int AS paid_cents,
      (SELECT coalesce(sum(total_cents), 0) FROM orders o WHERE o.item_id = i.id AND o.status <> 'cancelled')::int AS total_cents
    FROM order_items i ORDER BY i.closed, i.deadline DESC, i.id DESC`);
  const key = await one("SELECT updated_at FROM automation_status WHERE key = 'orders_ingest_key'");
  const last = await one('SELECT max(created_at) AS last_at FROM order_payments');
  return {
    items, can_edit: ordEdit(me), can_override: canApprove(me),
    program_min: (await one(`SELECT to_char(${PG_LEAD}, 'YYYY-MM-DD') AS d`)).d, today: await todayCt(),
    review: Number((await one("SELECT count(*)::int AS n FROM order_payments WHERE status = 'review'")).n),
    reader: { on: !!key, since: key ? key.updated_at : null, last_payment: last ? last.last_at : null },
    defaults: await one("SELECT zelle, cashapp FROM order_items WHERE zelle <> '' OR cashapp <> '' ORDER BY id DESC LIMIT 1") || { zelle: '', cashapp: '' },
  };
}

async function orderItemSave(me, b) {
  ordNeed(me);
  if (b && b.kind === 'gift') return giftCauseSave(me, b);
  const id = Number(b && b.id) || 0, title = str(b && b.title, 120), description = str(b && b.description, 1200);
  const price = cents(b && b.price), sizes = choiceText(b && b.sizes), askNames = !!(b && b.ask_names);
  const choiceLabel = str(b && b.choice_label, 30) || 'Size', nameLabel = str(b && b.name_label, 40) || 'Name on it';
  const stockRaw = String(b && b.stock != null ? b.stock : '').trim(), stock = stockRaw === '' ? null : Math.round(Number(stockRaw));
  need(stock === null || (isFinite(stock) && stock >= 1 && stock <= 100000), 400, 'The limit must be a number, or leave it empty for no limit.');
  need(choiceList(sizes).every((c) => c.price_cents == null || c.price_cents <= 10000000), 400, 'A choice price is too high.');
  const deadline = str(b && b.deadline, 10), needed = str(b && b.needed_on, 10), closed = !!(b && b.closed);
  const zelle = str(b && b.zelle, 120), cashapp = str(b && b.cashapp, 60);
  let override = !!(b && b.lead_override); const reason = str(b && b.override_reason, 300);
  need(title, 400, 'Please add a name for this order.');
  need(isFinite(price) && price >= 0 && price <= 10000000, 400, 'Please enter the price, for example 15 or 15.50.');
  need(ORD_DAY.test(deadline) && !isNaN(Date.parse(deadline)), 400, 'Please pick the last day to order.');
  need(ORD_DAY.test(needed) && !isNaN(Date.parse(needed)), 400, 'Please pick the date the items are needed.');
  need(deadline <= needed, 400, 'The last day to order must be on or before the date the items are needed.');
  need(zelle || cashapp || (price === 0 && choiceList(sizes).every((c) => !c.price_cents)), 400, 'Please add the church Zelle or Cash App, so people know where to pay.');
  const had = id ? await one(`SELECT ${ORD_ITEM_COLS} FROM order_items WHERE id = $1`, [id]) : null;
  need(!id || (had && had.kind !== 'gift'), 404, 'That order was not found.');
  const min = (await one(`SELECT to_char(${PG_LEAD}, 'YYYY-MM-DD') AS d`)).d;
  // Two month rule (same as church programs). Checked when a date is new or moved earlier.
  const checkLead = !had || needed < had.needed_on;
  if (had && had.lead_override && !override && !canApprove(me)) override = true; // only an admin can remove an override
  if (override && (!had || !had.lead_override || reason !== had.override_reason)) {
    need(canApprove(me), 403, 'Only an admin can override the two month rule.');
    need(reason, 400, 'Please say why this order cannot wait two months (for example, an emergency).');
  }
  if (checkLead && !override) {
    need(needed >= min, 400, `Orders need to be planned at least two months ahead, so there is time to collect money and order the items. The earliest date you can pick is ${longDay(min)}. For an emergency, an admin can override this.`);
  }
  if (!had) need(deadline >= await todayCt(), 400, 'The last day to order cannot be in the past.');
  const ob = override ? (had && had.lead_override && reason === had.override_reason ? had.override_by : me.email) : null;
  if (had) {
    return { item: await wrote(`UPDATE order_items SET title = $2, description = $3, price_cents = $4, sizes = $5, ask_names = $6, deadline = $7::date, needed_on = $8::date,
      lead_override = $9, override_reason = $10, override_by = $11, zelle = $12, cashapp = $13, closed = $14, choice_label = $15, name_label = $16, stock = $17, updated_at = now() WHERE id = $1 RETURNING ${ORD_ITEM_COLS}`,
      [id, title, description, price, sizes, askNames, deadline, needed, override, override ? reason : '', ob, zelle, cashapp, closed, choiceLabel, nameLabel, stock]) };
  }
  for (let i = 0; i < 6; i++) {
    const code = randomBytes(6).toString('base64').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 6);
    if (code.length < 6 || await one('SELECT 1 AS x FROM order_items WHERE code = $1', [code])) continue;
    return { item: await wrote(`INSERT INTO order_items (code, prefix, title, description, price_cents, sizes, ask_names, deadline, needed_on, lead_override, override_reason, override_by, zelle, cashapp, closed, created_by, choice_label, name_label, stock)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) RETURNING ${ORD_ITEM_COLS}`,
      [code, prefixOf(title), title, description, price, sizes, askNames, deadline, needed, override, override ? reason : '', ob, zelle, cashapp, closed, me.email, choiceLabel, nameLabel, stock]) };
  }
  throw new Fail(500, 'Please try again.');
}
// A giving cause: no price, no deadline, no two month rule. The giver chooses the amount.
async function giftCauseSave(me, b) {
  const id = Number(b && b.id) || 0, title = str(b && b.title, 120), description = str(b && b.description, 1200);
  const goalRaw = String(b && b.goal != null ? b.goal : '').trim(), goal = goalRaw === '' ? null : cents(goalRaw);
  const zelle = str(b && b.zelle, 120), cashapp = str(b && b.cashapp, 60), closed = !!(b && b.closed), gp = !!(b && b.goal_projects);
  let sort = Math.round(Number(b && b.sort)); if (!isFinite(sort)) sort = 0; sort = Math.max(-1000, Math.min(1000, sort));
  need(title, 400, 'Please add a name for this cause.');
  need(goal === null || (isFinite(goal) && goal >= 100 && goal <= 100000000), 400, 'Please enter the goal as a number, like 5000, or leave it empty.');
  need(zelle || cashapp, 400, 'Please add the church Zelle or Cash App, so people know where to give.');
  const had = id ? await one(`SELECT ${ORD_ITEM_COLS} FROM order_items WHERE id = $1`, [id]) : null;
  need(!id || (had && had.kind === 'gift'), 404, 'That cause was not found.');
  if (had) {
    return { item: await wrote(`UPDATE order_items SET title = $2, description = $3, goal_cents = $4, goal_projects = $5, sort = $6, zelle = $7, cashapp = $8, closed = $9, updated_at = now()
      WHERE id = $1 RETURNING ${ORD_ITEM_COLS}`, [id, title, description, goal, gp, sort, zelle, cashapp, closed]) };
  }
  for (let i = 0; i < 6; i++) {
    const code = randomBytes(6).toString('base64').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 6);
    if (code.length < 6 || await one('SELECT 1 AS x FROM order_items WHERE code = $1', [code])) continue;
    return { item: await wrote(`INSERT INTO order_items (code, prefix, kind, title, description, goal_cents, goal_projects, sort, price_cents, sizes, ask_names, deadline, needed_on, zelle, cashapp, closed, created_by)
      VALUES ($1, $2, 'gift', $3, $4, $5, $6, $7, 0, '', false, '2099-12-31', '2099-12-31', $8, $9, $10, $11) RETURNING ${ORD_ITEM_COLS}`,
      [code, prefixOf(title), title, description, goal, gp, sort, zelle, cashapp, closed, me.email]) };
  }
  throw new Fail(500, 'Please try again.');
}
// Public list for the giving hub: each open cause with what has come in so far.
async function giveCauses() {
  const list = await rows(`SELECT i.id, i.code, i.title, i.description, i.goal_cents, i.goal_projects,
      (SELECT coalesce(sum(paid_cents), 0) FROM orders o WHERE o.item_id = i.id AND o.status <> 'cancelled')::bigint AS raised_cents,
      (SELECT count(*) FROM orders o WHERE o.item_id = i.id AND o.paid_cents > 0 AND o.status <> 'cancelled')::int AS gifts
    FROM order_items i WHERE i.kind = 'gift' AND NOT i.closed ORDER BY i.sort, i.id`);
  // Only projects the board approved are shown to the public.
  const pj = list.some((c) => c.goal_projects) ? await rows(`SELECT name, cost::float8 AS cost FROM projects
      WHERE money_type = 'Expense' AND approval = 'Approved' AND status <> 'Completed' AND cost > 0 ORDER BY start_on NULLS LAST, cost DESC`) : [];
  return { causes: list.map((c) => {
    const out = { code: c.code, title: c.title, description: c.description, raised_cents: Number(c.raised_cents), gifts: c.gifts, goal_cents: c.goal_cents == null ? null : Number(c.goal_cents) };
    if (c.goal_projects) { out.projects = pj.map((p) => ({ name: p.name, cost_cents: Math.round(p.cost * 100) })); const g = out.projects.reduce((a, p) => a + p.cost_cents, 0); if (g) out.goal_cents = g; }
    return out;
  }) };
}
async function orderItemDelete(me, b) {
  ordNeed(me);
  const id = Number(b && b.id) || 0;
  const n = await one("SELECT count(*)::int AS n FROM orders WHERE item_id = $1 AND paid_cents > 0", [id]);
  need(!n || !n.n || canApprove(me), 403, 'This order has payments. Only an admin can delete it.');
  const r = await q('DELETE FROM order_items WHERE id = $1 RETURNING id', [id]);
  return { ok: true, deleted: r.length };
}
async function orderList(me, b) {
  ordNeed(me);
  const id = Number(b && b.id) || 0;
  const item = await one(`SELECT ${ORD_ITEM_COLS} FROM order_items WHERE id = $1`, [id]);
  need(item, 404, 'That order was not found.');
  const list = await rows(`SELECT ${ORD_COLS} FROM orders WHERE item_id = $1 ORDER BY (status = 'cancelled'), created_at DESC, id DESC`, [id]);
  for (const o of list) if (typeof o.lines === 'string') { try { o.lines = JSON.parse(o.lines); } catch { o.lines = []; } }
  const sizes = {};
  for (const o of list) if (o.status !== 'cancelled') for (const l of o.lines || []) { const k = l.size || 'Total'; sizes[k] = (sizes[k] || 0) + Number(l.qty || 0); }
  const order = sizeList(item.sizes);
  const totals = Object.keys(sizes).sort((a, c) => (order.indexOf(a) + 1 || 99) - (order.indexOf(c) + 1 || 99)).map((k) => ({ size: k, qty: sizes[k] }));
  return { item, orders: list, totals };
}
function orderLines(item, lines) {
  const ch = choiceList(item.sizes), sizes = ch.map((c) => c.label), out = [];
  need(Array.isArray(lines) && lines.length >= 1 && lines.length <= 30, 400, 'Please add at least one item to your order.');
  for (const l of lines) {
    const qty = Math.round(Number(l && l.qty)), size = str(l && l.size, 30), label = item.ask_names ? str(l && l.label, 40) : '';
    need(isFinite(qty) && qty >= 1 && qty <= 50, 400, 'Please enter a quantity from 1 to 50.');
    need(!sizes.length || sizes.includes(size), 400, 'Please pick a size for each item.');
    const c = ch.find((x) => x.label === size), price = c && c.price_cents != null ? c.price_cents : Number(item.price_cents || 0);
    out.push({ size: sizes.length ? size : '', label, qty, price });
  }
  return out;
}
function giftLines(b) {
  const a = cents(b && b.amount);
  need(isFinite(a) && a >= 100 && a <= 10000000, 400, 'Please enter the amount you would like to give, at least $1.');
  return [{ size: '', label: '', qty: 1, price: a }];
}
async function orderPut(item, b, addedBy) {
  const name = str(b && b.name, 120), email = str(b && b.email, 254).toLowerCase(), phone = str(b && b.phone, 40);
  need(name, 400, 'Please add your name.');
  need(addedBy || EMAIL_RE.test(email), 400, 'Please enter a valid email address, so we can confirm your order and payment.');
  need(!email || EMAIL_RE.test(email), 400, 'Please enter a valid email address.');
  const lines = item.kind === 'gift' ? giftLines(b) : orderLines(item, b && b.lines), qty = lines.reduce((a, l) => a + l.qty, 0), total = lines.reduce((a, l) => a + l.qty * l.price, 0);
  if (item.stock) { const left = Number(item.stock) - await ordUsed(item.id); need(qty <= left, 400, left > 0 ? `Sorry, only ${left} left.` : 'Sorry, this is sold out.'); }
  for (let i = 0; i < 8; i++) {
    const code = item.prefix + '-' + String(randomInt(1000, 10000));
    if (await one('SELECT 1 AS x FROM orders WHERE code = $1', [code])) continue;
    const o = await wrote(`INSERT INTO orders (item_id, code, name, email, phone, lines, qty, total_cents, added_by, status) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10) RETURNING ${ORD_COLS}`,
      [item.id, code, name, email, phone, JSON.stringify(lines), qty, total, addedBy || null, total ? 'unpaid' : 'paid']);
    if (email && !addedBy) await orderMail(item, o, 'placed').catch(() => {});
    return { ok: true, order: { code: o.code, total_cents: o.total_cents, qty: o.qty }, pay: { zelle: item.zelle, cashapp: item.cashapp } };
  }
  throw new Fail(500, 'Please try again.');
}
async function orderAdd(me, b) {
  ordNeed(me);
  const item = await one(`SELECT ${ORD_ITEM_COLS} FROM order_items WHERE id = $1`, [Number(b && b.id) || 0]);
  need(item, 404, 'That order was not found.');
  return orderPut(item, b, me.email);
}
async function orderUpdate(me, b) {
  ordNeed(me);
  const id = Number(b && b.id) || 0, o = await one(`SELECT ${ORD_COLS} FROM orders WHERE id = $1`, [id]);
  need(o, 404, 'That order was not found.');
  const sets = [], vals = [id]; const set = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  let mailPaid = false;
  if (b && typeof b.picked_up === 'boolean') set('picked_up', b.picked_up);
  if (b && b.note != null) set('note', str(b.note, 600));
  if (b && b.status === 'cancelled') set('status', 'cancelled');
  if (b && b.status === 'unpaid') { set('status', 'unpaid'); set('paid_cents', 0); set('paid_via', ''); set('paid_at', null); }
  if (b && b.status === 'paid') {
    const via = ['Zelle', 'Cash App', 'Cash', 'Check', 'Other'].includes(b.paid_via) ? b.paid_via : (o.paid_via || 'Cash');
    set('status', 'paid'); set('paid_cents', Math.max(Number(o.paid_cents) || 0, Number(o.total_cents) || 0)); set('paid_via', via); set('paid_at', new Date().toISOString());
    mailPaid = o.status !== 'paid';
  }
  need(sets.length, 400, 'Nothing to change.');
  const r = await wrote(`UPDATE orders SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING ${ORD_COLS}`, vals);
  if (mailPaid && r.email) { const item = await one(`SELECT ${ORD_ITEM_COLS} FROM order_items WHERE id = $1`, [r.item_id]); await orderMail(item, r, 'paid').catch(() => {}); }
  return { ok: true, order: r };
}
async function orderMail(item, o, kind) {
  const e = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]);
  let lines = o.lines; if (typeof lines === 'string') { try { lines = JSON.parse(lines); } catch { lines = []; } }
  const list = (lines || []).map((l) => `<li>${Number(l.qty)} x ${e(item.title)}${l.size ? ', ' + e(String(item.choice_label || 'Size').toLowerCase()) + ' ' + e(l.size) : ''}${l.label ? ', ' + e(String(item.name_label || 'Name').toLowerCase()) + ': ' + e(l.label) : ''}</li>`).join('');
  const pay = [item.zelle ? `Zelle: <b>${e(item.zelle)}</b>` : '', item.cashapp ? `Cash App: <b>${e(item.cashapp)}</b>` : ''].filter(Boolean).join('<br>');
  const first = e(String(o.name).split(' ')[0]);
  if (item.kind === 'gift') {
    const sign = '<p>With gratitude,<br>Shekinah Haitian Seventh-day Adventist Church<br>205 E Carver St, Alvarado, TX 76009</p>';
    const gh = kind === 'paid'
      ? `<p>Hello ${first},</p><p>We received your gift of <b>${usd(o.paid_cents || o.total_cents)}</b> for <b>${e(item.title)}</b> (code ${e(o.code)}). Thank you for your generosity. Every dollar goes to this cause.</p><p>Please keep this email for your records.</p>${sign}`
      : `<p>Hello ${first},</p><p>Thank you for choosing to give <b>${usd(o.total_cents)}</b> to <b>${e(item.title)}</b>. Your gift code is <b>${e(o.code)}</b>.</p><p>Please send it with ${pay}<br>and write <b>${e(o.code)}</b> in the memo, so your gift goes to the right cause. You will get a thank you email when it arrives.</p>${sign}`;
    return mail({ to: o.email, subject: kind === 'paid' ? `Thank you for your gift: ${item.title}` : `Your gift to ${item.title} (${o.code})`, html: gh, tag: 'gift-' + kind });
  }
  const html = !Number(o.total_cents) ? `<p>Hello ${first},</p><p>You are signed up for <b>${e(item.title)}</b>. Your confirmation code is <b>${e(o.code)}</b>.</p><ul>${list}</ul><p>Shekinah Haitian Seventh-day Adventist Church<br>205 E Carver St, Alvarado, TX 76009</p>`
    : kind === 'paid'
    ? `<p>Hello ${first},</p><p>We received your payment of <b>${usd(o.paid_cents || o.total_cents)}</b> for order <b>${e(o.code)}</b>. Thank you!</p><ul>${list}</ul><p>Shekinah Haitian Seventh-day Adventist Church<br>205 E Carver St, Alvarado, TX 76009</p>`
    : `<p>Hello ${first},</p><p>Thank you for your order. Your order code is <b>${e(o.code)}</b>.</p><ul>${list}</ul><p>Total: <b>${usd(o.total_cents)}</b></p><p>Please pay with ${pay}<br>and write <b>${e(o.code)}</b> in the memo so we can match your payment. You will get an email when it is received.</p><p>Shekinah Haitian Seventh-day Adventist Church<br>205 E Carver St, Alvarado, TX 76009</p>`;
  return mail({ to: o.email, subject: !Number(o.total_cents) ? `You are signed up: ${item.title} (${o.code})` : kind === 'paid' ? `Payment received: ${item.title} (${o.code})` : `Your order: ${item.title} (${o.code})`, html, tag: 'order-' + kind });
}

// ---------- public order page ----------
async function orderPublicGet(req) {
  const code = str(new URL(req.url).searchParams.get('i'), 12).toLowerCase();
  need(/^[a-z0-9]{4,12}$/.test(code), 404, 'This order link is not valid.');
  const i = await one(`SELECT id, kind, goal_cents, title, description, price_cents, sizes, ask_names, choice_label, name_label, stock, to_char(deadline, 'YYYY-MM-DD') AS deadline, zelle, cashapp, closed,
    (deadline < (now() AT TIME ZONE 'America/Chicago')::date) AS past FROM order_items WHERE code = $1`, [code]);
  need(i, 404, 'This order link is not valid.');
  const left = i.stock ? Math.max(0, Number(i.stock) - await ordUsed(i.id)) : null;
  delete i.id;
  return { item: { ...i, choices: choiceList(i.sizes), sizes: sizeList(i.sizes), left } };
}
async function orderPublicPost(req) {
  const b = await body(req);
  if (b && str(b.website, 100)) return { ok: true, order: { code: '', total_cents: 0, qty: 0 }, pay: {} }; // hidden field for robots
  need(await limit('order-ip:' + ip(req), 30, 60), 429, 'Please wait a few minutes and try again.');
  const item = await one(`SELECT ${ORD_ITEM_COLS}, (deadline < (now() AT TIME ZONE 'America/Chicago')::date) AS past FROM order_items WHERE code = $1`, [str(b && b.i, 12).toLowerCase()]);
  need(item, 404, 'This order link is not valid.');
  need(!item.closed && !item.past, 400, 'Orders for this item are closed.');
  return orderPut(item, b, null);
}

// ---------- payment emails ----------
// The Apps Script sends { id, from, subject, text, date, auth } for each Chase or Cash App alert it finds.
// It only sends emails that passed DKIM for chase.com or cash.app/square.com; we check the sender again here.
function payParse(m) {
  const from = str(m && m.from, 200).toLowerCase(), text = str(m && m.subject, 300) + '\n' + str(m && m.text, 4000);
  const source = /@([a-z0-9-]+\.)*chase\.com\b/.test(from) ? 'Zelle' : /@([a-z0-9-]+\.)*(cash\.app|square\.com|squareup\.com)\b/.test(from) ? 'Cash App' : '';
  const am = /\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\d+(?:\.\d{2})?)/.exec(text);
  const cm = /\b([A-Z]{2})[\s-]?(\d{4})\b/.exec(text.toUpperCase());
  const pm = /^\s*([A-Za-z][A-Za-z .,'-]{1,60}?)\s+(?:sent you|paid you|has sent you)\s+\$/im.exec(text) || /\bfrom\s+([A-Z][A-Za-z .'-]{1,60}?)(?:\s+(?:on|for|via|with)\b|[.,\n])/m.exec(text);
  return { source, amount: am ? cents(am[1]) : 0, code: cm ? cm[1] + '-' + cm[2] : '', payer: pm ? pm[1].trim() : '', text };
}
async function payMatch(p) {
  if (p.code) {
    const o = await one(`SELECT ${ORD_COLS} FROM orders WHERE code = $1 AND status <> 'cancelled'`, [p.code]);
    if (o) {
      if (o.status === 'paid') return { status: 'review', order_id: o.id, note: 'This order was already marked paid.' };
      const paid = Number(o.paid_cents || 0) + p.amount;
      if (p.amount > 0 && paid >= Number(o.total_cents)) return { status: 'matched', order_id: o.id, order: o, paid };
      return { status: 'review', order_id: o.id, note: `Paid ${usd(p.amount)}, the order total is ${usd(o.total_cents)}.` };
    }
  }
  // No code: suggest an unpaid order with the same amount and a matching name, but let a person confirm.
  const cand = p.amount ? await rows(`SELECT id, name FROM orders WHERE status = 'unpaid' AND total_cents - paid_cents = $1 AND created_at > now() - interval '120 days'`, [p.amount]) : [];
  const words = p.payer.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
  const hits = cand.filter((c) => words.some((w) => c.name.toLowerCase().split(/[^a-z]+/).includes(w)));
  if (hits.length === 1) return { status: 'review', order_id: hits[0].id, note: 'No order code in the memo. This looks like the order with the same amount and name. Please confirm.' };
  return { status: 'review', order_id: null, note: p.code ? 'The code in the memo does not match an order.' : 'No order code in the memo.' };
}
async function payIngest(req) {
  const key = str(req.headers.get('x-orders-key'), 200);
  const k = await one("SELECT value FROM automation_status WHERE key = 'orders_ingest_key'");
  need(k && key && sha(key) === k.value, 401, 'Not allowed.');
  const b = await body(req), list = Array.isArray(b && b.messages) ? b.messages.slice(0, 50) : [];
  let added = 0, matched = 0;
  for (const m of list) {
    const id = str(m && m.id, 200); if (!id) continue;
    if (await one('SELECT 1 AS x FROM order_payments WHERE msg_id = $1', [id])) continue;
    const p = payParse(m);
    if (!p.source) continue; // not from Chase or Cash App
    if (!/(received|sent you|paid you|deposited)/i.test(p.text)) continue; // only money coming in
    const r = await payMatch(p);
    const ins = await wrote(`INSERT INTO order_payments (msg_id, source, amount_cents, payer, code, excerpt, received_at, order_id, status, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (msg_id) DO NOTHING RETURNING id`, [id, p.source, p.amount, p.payer, p.code, p.text.slice(0, 600), str(m.date, 40) || null, r.order_id, r.status, r.note || '']);
    if (!ins) continue; added++;
    if (r.status === 'matched') { matched++; await payApply(r.order_id, p.amount, p.source); }
  }
  return { ok: true, added, matched };
}
async function payApply(orderId, amount, via) {
  const o = await wrote(`UPDATE orders SET paid_cents = paid_cents + $2, paid_via = $3, status = CASE WHEN paid_cents + $2 >= total_cents THEN 'paid' ELSE status END,
    paid_at = CASE WHEN paid_cents + $2 >= total_cents THEN now() ELSE paid_at END, updated_at = now() WHERE id = $1 RETURNING ${ORD_COLS}`, [orderId, amount, via]);
  if (o && o.status === 'paid' && o.email) { const item = await one(`SELECT ${ORD_ITEM_COLS} FROM order_items WHERE id = $1`, [o.item_id]); await orderMail(item, o, 'paid').catch(() => {}); }
  return o;
}
async function payList(me, b) {
  ordNeed(me);
  const all = !!(b && b.all);
  return { payments: await rows(`SELECT p.id, p.source, p.amount_cents, p.payer, p.code, p.excerpt, p.received_at, p.status, p.note, p.order_id, p.resolved_by, p.created_at,
      o.code AS order_code, o.name AS order_name, o.total_cents AS order_total, i.title AS item_title
    FROM order_payments p LEFT JOIN orders o ON o.id = p.order_id LEFT JOIN order_items i ON i.id = o.item_id
    WHERE ${all ? 'p.created_at > now() - interval \'90 days\'' : "p.status = 'review'"} ORDER BY p.created_at DESC LIMIT 200`) };
}
async function payResolve(me, b) {
  ordNeed(me);
  const id = Number(b && b.id) || 0, p = await one('SELECT id, amount_cents, source, status FROM order_payments WHERE id = $1', [id]);
  need(p, 404, 'That payment was not found.');
  need(p.status === 'review', 400, 'This payment was already handled.');
  if (b && b.ignore) { await q("UPDATE order_payments SET status = 'ignored', resolved_by = $2 WHERE id = $1", [id, me.email]); return { ok: true }; }
  const code = str(b && b.code, 12).toUpperCase();
  const o = await one("SELECT id FROM orders WHERE code = $1 AND status <> 'cancelled'", [code]);
  need(o, 404, 'No order has that code.');
  await q("UPDATE order_payments SET status = 'matched', order_id = $2, resolved_by = $3 WHERE id = $1", [id, o.id, me.email]);
  const r = await payApply(o.id, Number(p.amount_cents), p.source);
  return { ok: true, order: r };
}
async function payKeyNew(me) {
  need(canApprove(me), 403, 'Only an admin can set up the payment email reader.');
  const key = 'shk_' + randomBytes(24).toString('base64url');
  await q(`INSERT INTO automation_status (key, value, updated_at) VALUES ('orders_ingest_key', $1, now())
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [sha(key)]);
  return { ok: true, key, url: 'https://br-old-sea-b51wuht3-api.compute.c-7.us-east-2.aws.neon.tech/orders/payments/ingest' };
}

// ---------- meetings (Jimmy, Nov 29, 2026): business meetings and church board meetings ----------
// Agenda, attendance, motions and votes, action items with an owner and a due date, minutes (draft, then approved), and links.
// Only people with the "meetings" permission (admins always) can see or change them. Only an admin deletes a meeting.
const MT_KINDS = ['business', 'board'];
const MT_RESULTS = ['passed', 'failed', 'tabled', 'withdrawn'];
const MT_COLS = `id, kind, title, to_char(meet_on, 'YYYY-MM-DD') AS meet_on, start_time, location, status, agenda, attendees, quorum, minutes,
  minutes_status, to_char(approved_on, 'YYYY-MM-DD') AS approved_on, approved_by, links, created_by, created_at, updated_at, updated_by`;
const MOT_COLS = `id, meeting_id, sort, text, moved_by, seconded_by, yes, no, abstain, result, created_at`;
const ACT_COLS = `id, meeting_id, task, owner, to_char(due_on, 'YYYY-MM-DD') AS due_on, done, done_at, done_by, created_at`;
const mtNeed = (me) => need(!!me.perms.meetings, 403, 'You do not have permission to see meetings.');
const mtList = (v, n, len) => (Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => str(x, len)).filter(Boolean).slice(0, n);
const mtInt = (v, max) => { if (v === '' || v == null) return null; const n = Math.round(Number(v)); return isFinite(n) && n >= 0 && n <= max ? n : NaN; };
const mtDay = (v) => { const d = str(v, 10); return ORD_DAY.test(d) && !isNaN(Date.parse(d)) ? d : ''; };

async function meetingsGet(me) {
  mtNeed(me);
  const meetings = await rows(`SELECT m.id, m.kind, m.title, to_char(m.meet_on, 'YYYY-MM-DD') AS meet_on, m.start_time, m.location, m.status, m.minutes_status,
      jsonb_array_length(m.attendees) AS present, m.quorum, jsonb_array_length(m.agenda) AS agenda_count,
      (SELECT count(*) FROM meeting_motions x WHERE x.meeting_id = m.id)::int AS motions,
      (SELECT count(*) FROM meeting_actions a WHERE a.meeting_id = m.id AND NOT a.done)::int AS open_actions
    FROM meetings m ORDER BY m.meet_on DESC, m.id DESC LIMIT 500`);
  const actions = await rows(`SELECT a.id, a.meeting_id, a.task, a.owner, to_char(a.due_on, 'YYYY-MM-DD') AS due_on, a.done,
      m.title AS meeting_title, m.kind AS meeting_kind, to_char(m.meet_on, 'YYYY-MM-DD') AS meeting_on
    FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id WHERE NOT a.done ORDER BY a.due_on NULLS LAST, a.id`);
  const year = await one(`SELECT count(*)::int AS n FROM meeting_motions x JOIN meetings m ON m.id = x.meeting_id
    WHERE x.result = 'passed' AND extract(year FROM m.meet_on) = extract(year FROM (now() AT TIME ZONE 'America/Chicago'))`);
  return { meetings, actions, passed_this_year: year ? year.n : 0, today: await todayCt(), can_delete: !!me.perms.team_manage };
}
async function meetingGet(me, b) {
  mtNeed(me);
  const id = Number(b && b.id) || 0;
  const meeting = await one(`SELECT ${MT_COLS} FROM meetings WHERE id = $1`, [id]);
  need(meeting, 404, 'That meeting was not found.');
  return {
    meeting,
    motions: await rows(`SELECT ${MOT_COLS} FROM meeting_motions WHERE meeting_id = $1 ORDER BY sort, id`, [id]),
    actions: await rows(`SELECT ${ACT_COLS} FROM meeting_actions WHERE meeting_id = $1 ORDER BY done, due_on NULLS LAST, id`, [id]),
    // Open items from earlier meetings of the same kind, so they carry over until done.
    carried: await rows(`SELECT a.id, a.meeting_id, a.task, a.owner, to_char(a.due_on, 'YYYY-MM-DD') AS due_on, m.title AS meeting_title, to_char(m.meet_on, 'YYYY-MM-DD') AS meeting_on
      FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id
      WHERE NOT a.done AND m.kind = $1 AND m.meet_on < $2::date ORDER BY a.due_on NULLS LAST, a.id`, [meeting.kind, meeting.meet_on]),
  };
}
async function meetingSave(me, b) {
  mtNeed(me);
  const id = Number(b && b.id) || 0;
  const had = id ? await one(`SELECT ${MT_COLS} FROM meetings WHERE id = $1`, [id]) : null;
  need(!id || had, 404, 'That meeting was not found.');
  const pick = (k, def) => (b && b[k] !== undefined ? b[k] : had ? had[k] : def);
  const kind = MT_KINDS.includes(pick('kind', 'business')) ? pick('kind', 'business') : 'business';
  const meetOn = mtDay(pick('meet_on', ''));
  need(meetOn, 400, 'Please pick the meeting date.');
  const title = str(pick('title', ''), 160) || (kind === 'board' ? 'Church board meeting' : 'Business meeting');
  const time = str(pick('start_time', ''), 5);
  need(!time || /^\d{2}:\d{2}$/.test(time), 400, 'Please enter the time like 10:30.');
  const status = ['planned', 'held', 'cancelled'].includes(pick('status', 'planned')) ? pick('status', 'planned') : 'planned';
  const quorum = mtInt(pick('quorum', null), 10000);
  need(!Number.isNaN(quorum), 400, 'Quorum must be a number, or leave it empty.');
  const agenda = mtList(pick('agenda', []), 60, 300), attendees = mtList(pick('attendees', []), 400, 120);
  const links = (Array.isArray(pick('links', [])) ? pick('links', []) : []).slice(0, 30)
    .map((l) => ({ label: str(l && l.label, 120), url: str(l && l.url, 600) })).filter((l) => /^https?:\/\/\S+$/i.test(l.url));
  const minutes = str(pick('minutes', ''), 50000);
  let ms = pick('minutes_status', 'draft') === 'approved' ? 'approved' : 'draft';
  let approvedOn = had ? had.approved_on : null, approvedBy = had ? had.approved_by : null;
  if (ms === 'approved' && (!had || had.minutes_status !== 'approved')) {
    need(minutes, 400, 'Write the minutes before approving them.');
    approvedOn = mtDay(b && b.approved_on) || await todayCt(); approvedBy = me.email;
  }
  if (ms === 'draft') { approvedOn = null; approvedBy = null; }
  const vals = [kind, title, meetOn, time, str(pick('location', ''), 200), status, agenda, attendees, quorum, minutes, ms, approvedOn, approvedBy, links, me.email];
  if (had) {
    return { meeting: await wrote(`UPDATE meetings SET kind = $2, title = $3, meet_on = $4::date, start_time = $5, location = $6, status = $7, agenda = $8::jsonb, attendees = $9::jsonb,
      quorum = $10, minutes = $11, minutes_status = $12, approved_on = $13::date, approved_by = $14, links = $15::jsonb, updated_by = $16, updated_at = now() WHERE id = $1 RETURNING ${MT_COLS}`, [id, ...vals]) };
  }
  return { meeting: await wrote(`INSERT INTO meetings (kind, title, meet_on, start_time, location, status, agenda, attendees, quorum, minutes, minutes_status, approved_on, approved_by, links, updated_by, created_by)
    VALUES ($1, $2, $3::date, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12::date, $13, $14::jsonb, $15, $15) RETURNING ${MT_COLS}`, vals) };
}
async function meetingDelete(me, b) {
  mtNeed(me);
  need(!!me.perms.team_manage, 403, 'Only an admin can delete a meeting.');
  const r = await q('DELETE FROM meetings WHERE id = $1 RETURNING id', [Number(b && b.id) || 0]);
  return { ok: true, deleted: r.length };
}
async function motionSave(me, b) {
  mtNeed(me);
  const id = Number(b && b.id) || 0, mid = Number(b && b.meeting_id) || 0;
  const text = str(b && b.text, 2000);
  need(text, 400, 'Please write the motion.');
  const result = MT_RESULTS.includes(b && b.result) ? b.result : 'passed';
  const yes = mtInt(b && b.yes, 100000), no = mtInt(b && b.no, 100000), abstain = mtInt(b && b.abstain, 100000);
  need(![yes, no, abstain].some(Number.isNaN), 400, 'Vote counts must be numbers, or leave them empty.');
  const vals = [text, str(b && b.moved_by, 120), str(b && b.seconded_by, 120), yes, no, abstain, result];
  if (id) {
    const m = await wrote(`UPDATE meeting_motions SET text = $2, moved_by = $3, seconded_by = $4, yes = $5, no = $6, abstain = $7, result = $8 WHERE id = $1 RETURNING ${MOT_COLS}`, [id, ...vals]);
    need(m, 404, 'That motion was not found.');
    return { motion: m };
  }
  need(await one('SELECT 1 AS x FROM meetings WHERE id = $1', [mid]), 404, 'That meeting was not found.');
  return { motion: await wrote(`INSERT INTO meeting_motions (meeting_id, sort, text, moved_by, seconded_by, yes, no, abstain, result)
    VALUES ($1, (SELECT coalesce(max(sort), 0) + 1 FROM meeting_motions WHERE meeting_id = $1), $2, $3, $4, $5, $6, $7, $8) RETURNING ${MOT_COLS}`, [mid, ...vals]) };
}
async function motionDelete(me, b) {
  mtNeed(me);
  await q('DELETE FROM meeting_motions WHERE id = $1', [Number(b && b.id) || 0]);
  return { ok: true };
}
async function actionSave(me, b) {
  mtNeed(me);
  const id = Number(b && b.id) || 0;
  if (id && b && typeof b.done === 'boolean' && b.task === undefined) {
    const a = await wrote(`UPDATE meeting_actions SET done = $2, done_at = CASE WHEN $2 THEN now() END, done_by = CASE WHEN $2 THEN $3 END WHERE id = $1 RETURNING ${ACT_COLS}`, [id, b.done, me.email]);
    need(a, 404, 'That action item was not found.');
    return { action: a };
  }
  const task = str(b && b.task, 600), due = (b && b.due_on) ? mtDay(b.due_on) : '';
  need(task, 400, 'Please write what needs to be done.');
  need(!(b && b.due_on) || due, 400, 'Please pick a valid due date.');
  if (id) {
    const a = await wrote(`UPDATE meeting_actions SET task = $2, owner = $3, due_on = $4::date WHERE id = $1 RETURNING ${ACT_COLS}`, [id, task, str(b && b.owner, 120), due || null]);
    need(a, 404, 'That action item was not found.');
    return { action: a };
  }
  const mid = Number(b && b.meeting_id) || 0;
  need(await one('SELECT 1 AS x FROM meetings WHERE id = $1', [mid]), 404, 'That meeting was not found.');
  return { action: await wrote(`INSERT INTO meeting_actions (meeting_id, task, owner, due_on) VALUES ($1, $2, $3, $4::date) RETURNING ${ACT_COLS}`, [mid, task, str(b && b.owner, 120), due || null]) };
}
async function actionDelete(me, b) {
  mtNeed(me);
  await q('DELETE FROM meeting_actions WHERE id = $1', [Number(b && b.id) || 0]);
  return { ok: true };
}
async function meetingSearch(me, b) {
  mtNeed(me);
  const s = str(b && b.q, 100);
  need(s.length >= 2, 400, 'Type at least 2 letters to search.');
  const like = '%' + s.replace(/[%_\\]/g, (c) => '\\' + c) + '%';
  return {
    motions: await rows(`SELECT x.id, x.text, x.result, x.moved_by, x.yes, x.no, m.id AS meeting_id, m.title AS meeting_title, m.kind, to_char(m.meet_on, 'YYYY-MM-DD') AS meet_on
      FROM meeting_motions x JOIN meetings m ON m.id = x.meeting_id WHERE x.text ILIKE $1 ORDER BY m.meet_on DESC LIMIT 50`, [like]),
    meetings: await rows(`SELECT id, title, kind, to_char(meet_on, 'YYYY-MM-DD') AS meet_on, minutes_status,
        CASE WHEN minutes ILIKE $1 THEN substr(minutes, greatest(1, strpos(lower(minutes), lower($2)) - 80), 220) ELSE '' END AS snippet
      FROM meetings WHERE title ILIKE $1 OR minutes ILIKE $1 OR agenda::text ILIKE $1 OR location ILIKE $1 ORDER BY meet_on DESC LIMIT 50`, [like, s]),
    actions: await rows(`SELECT a.id, a.task, a.owner, a.done, to_char(a.due_on, 'YYYY-MM-DD') AS due_on, m.id AS meeting_id, m.title AS meeting_title, to_char(m.meet_on, 'YYYY-MM-DD') AS meet_on
      FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id WHERE a.task ILIKE $1 OR a.owner ILIKE $1 ORDER BY m.meet_on DESC LIMIT 50`, [like]),
  };
}

// ---------- likes (public, Nov 17, 2026) ----------
const LIKE_PAGE = /^\/(kreyol|blog)\/[a-z0-9-]{1,120}\/$/;
async function likesGet(req) {
  const page = str(new URL(req.url).searchParams.get('p'), 140);
  need(LIKE_PAGE.test(page), 400, 'Unknown page.');
  const r = await q('SELECT n FROM page_likes WHERE page = $1', [page]);
  return { page, n: r.length ? Number(r[0].n) : 0 };
}
async function likesPost(req) {
  const b = await body(req);
  const page = str(b && b.p, 140), on = !(b && b.on === false);
  need(LIKE_PAGE.test(page), 400, 'Unknown page.');
  const who = ip(req);
  need(await limit('like:' + who, 60, 1440), 429, 'Please try again later.');
  if (!(await limit('like:' + who + ':' + page, 4, 1440))) {
    const r = await q('SELECT n FROM page_likes WHERE page = $1', [page]);
    return { page, n: r.length ? Number(r[0].n) : 0 };
  }
  const r = on
    ? await q('INSERT INTO page_likes (page, n) VALUES ($1, 1) ON CONFLICT (page) DO UPDATE SET n = page_likes.n + 1, updated_at = now() RETURNING n', [page])
    : await q('UPDATE page_likes SET n = GREATEST(n - 1, 0), updated_at = now() WHERE page = $1 RETURNING n', [page]);
  return { page, n: r.length ? Number(r[0].n) : 0 };
}

async function route(req, path) {
  const key = req.method + ' ' + path;
  if (key === 'GET /' || key === 'GET /health') return { ok: true, service: 'shekinah api' };
  if (key === 'POST /submit') return submit(req);
  if (key === 'GET /content') return publicContent();
  if (key === 'GET /events') return publicEvents();
  if (key === 'GET /birthdays') return publicBirthdays();
  if (key === 'GET /order') return orderPublicGet(req);
  if (key === 'GET /give/causes') return giveCauses();
  if (key === 'POST /order') return orderPublicPost(req);
  if (key === 'POST /orders/payments/ingest') return payIngest(req);
  if (key === 'GET /likes') return likesGet(req);
  if (key === 'POST /likes') return likesPost(req);
  if (key === 'GET /gx') return gxPublicGet();
  if (key === 'POST /gx') return gxPublicPost(req);
  if (key === 'GET /rsvp') return rsvpPublicGet(req);
  if (key === 'POST /rsvp') return rsvpPublicPost(req);
  if (key === 'POST /rsvp/feed') return rsvpFeed(req);
  if (key === 'POST /update') return updatePublic(req);
  if (key === 'POST /reports/ingest') return reportsIngest(req);
  // Daily Neon trigger: plan the meeting reminders for the next two days (safe to run any time, it skips what is planned).
  if (key === 'POST /cron/reminders') { const r = await planReminders(); let news = null; try { news = await newsQueueRun(); } catch (e) { news = { error: String(e.message || e).slice(0, 200) }; } let cards = null; try { cards = await cardsRun(); } catch (e) { cards = { error: String(e.message || e).slice(0, 200) }; } return { ...r, news, cards }; }
  if (key === 'GET /reports/view') return reportsView();
  if (key === 'POST /admin/login/start') return loginStart(req);
  if (key === 'POST /admin/login/verify') return loginVerify(req);
  if (ROUTES[key] || GETS[key] || key === 'GET /admin/check' || key === 'POST /admin/logout' || key === 'POST /admin/logout-all') {
    const me = await who(req);
    if (key === 'GET /admin/check') return checkOut(me);
    if (key === 'POST /admin/logout') { await q('DELETE FROM admin_sessions WHERE token_hash = $1', [sha(me.token)]); return { ok: true }; }
    if (key === 'POST /admin/logout-all') { const r = await q('DELETE FROM admin_sessions WHERE lower(email) = lower($1) RETURNING 1', [me.email]); return { ok: true, ended: r.length }; }
    if (GETS[key]) return GETS[key](me);
    return ROUTES[key](me, await body(req));
  }
  throw new Fail(404, 'Not found.');
}

export default {
  async fetch(req) {
    const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    const pub = path === '/reports/view' || path === '/content' || path === '/events' || path === '/submit' || path === '/likes' || path === '/rsvp' || path === '/gx' || path === '/update' || path === '/';
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': path === '/content' || path === '/events' ? 'public, max-age=60' : 'no-store', ...cors(req, pub) };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    try {
      return new Response(JSON.stringify(await route(req, path)), { status: 200, headers });
    } catch (e) {
      if (e instanceof Fail) return new Response(JSON.stringify({ error: e.message }), { status: e.status, headers: { ...headers, 'Cache-Control': 'no-store' } });
      console.error(path, e);
      return new Response(JSON.stringify({ error: 'Something went wrong on our side. Please try again.' }), { status: 500, headers: { ...headers, 'Cache-Control': 'no-store' } });
    }
  },
};
