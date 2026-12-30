// Copyright (c) 2026 Triumph Enterprise. All rights reserved. See LICENSE.
// Ledger's email service (a Cloudflare Worker): sends the password reset, "confirm your
// email" and change-of-email emails from Ledger's Gmail, in Ledger's own words, with links that open Ledger's own page.
// It also emails owners their weekly backup and the summary of their day, and alerts their phone when a report
// comes out short or over.
// Firebase still creates the one-time codes; it just no longer writes or sends the emails.
// Deploy steps are in README.md. The two keys are Cloudflare secrets, never in this file.
import { openMail } from './smtp.js';

const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MAX_BODY = 8192, MAX_BACKUP = 700000;

function b64url(bytes){
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const b64urlText = (text) => b64url(new TextEncoder().encode(text));

// A short-lived Google token, signed with the service account's private key.
let cachedToken = null;
async function googleToken(env){
  if(cachedToken && cachedToken.expires > Date.now() + 60000) return cachedToken.value;
  const sa = JSON.parse(env.SERVICE_ACCOUNT_JSON);
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name:'RSASSA-PKCS1-v1_5', hash:'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64urlText(JSON.stringify({ alg:'RS256', typ:'JWT' })) + '.' + b64urlText(JSON.stringify({
    iss: sa.client_email, scope: GOOGLE_SCOPE, aud: sa.token_uri, iat: now, exp: now + 3600
  }));
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'Content-Type':'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + b64url(signature) })
  });
  if(!res.ok) throw new Error('google token ' + res.status);
  const data = await res.json();
  cachedToken = { value: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return cachedToken.value;
}

const identityBase = (env) => env.IDENTITY_BASE || 'https://identitytoolkit.googleapis.com';

// Returns the one-time code, or null when no login has that email.
async function createCode(env, requestType, email, extra = {}){
  const res = await fetch(`${identityBase(env)}/v1/projects/${env.PROJECT_ID}/accounts:sendOobCode`, {
    method: 'POST',
    headers: { 'Content-Type':'application/json', Authorization: 'Bearer ' + await googleToken(env) },
    body: JSON.stringify({ requestType, email, returnOobLink: true, ...extra })
  });
  const data = await res.json().catch(()=>({}));
  if(!res.ok){
    const reason = (data.error && data.error.message) || '';
    if(reason.startsWith('EMAIL_NOT_FOUND') || reason.startsWith('USER_DISABLED')) return null;
    throw new Error('create code ' + res.status + ' ' + reason.split(' ')[0]);
  }
  const code = new URL(data.oobLink).searchParams.get('oobCode');
  if(!code) throw new Error('create code: no code');
  return code;
}

// Returns the signed-in person behind an ID token, or null if the token isn't valid.
async function lookupUser(env, idToken){
  const res = await fetch(`${identityBase(env)}/v1/accounts:lookup?key=${encodeURIComponent(env.WEB_API_KEY)}`, {
    method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ idToken })
  });
  if(!res.ok) return null;
  const data = await res.json().catch(()=>({}));
  return (data.users && data.users[0]) || null;
}

// Reads one record as the signed-in person, so the database's own rules decide what they may see.
// Null if there's no such record or it isn't theirs to read.
async function readAs(env, idToken, path){
  const res = await fetch(`${env.FIRESTORE_BASE || 'https://firestore.googleapis.com'}/v1/projects/${env.PROJECT_ID}/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer ' + idToken } });
  if(res.status === 403 || res.status === 404) return null;
  if(!res.ok) throw new Error('read ' + res.status);
  return (await res.json()).fields || {};
}
const strOf = (v) => (v && v.stringValue) || '';

// Whether some login already uses this email.
async function emailInUse(env, email){
  const res = await fetch(`${identityBase(env)}/v1/projects/${env.PROJECT_ID}/accounts:lookup`, {
    method: 'POST',
    headers: { 'Content-Type':'application/json', Authorization: 'Bearer ' + await googleToken(env) },
    body: JSON.stringify({ email: [email] })
  });
  if(!res.ok) throw new Error('lookup ' + res.status);
  const data = await res.json();
  return !!(data.users && data.users.length);
}

// When the person last typed their password. Only read from a token Google has just accepted.
function signedInAt(idToken){
  try{ return JSON.parse(atob(idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).auth_time * 1000 || 0; }catch(e){ return 0; }
}

function ledgerLink(env, mode, code){
  const url = new URL(env.APP_URL);
  url.searchParams.set('mode', mode);
  url.searchParams.set('oobCode', code);
  return url.toString();
}

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

// The logo, an L with two rising bars, drawn with borders and boxes: pictures can be blocked, above all in Spam.
const bar = (height) => `<td valign="bottom" style="padding:0 0 0 2px;"><div style="width:6px;height:${height}px;border-radius:1px;background:#7CF0B8;font-size:0;line-height:0;">&nbsp;</div></td>`;
const LOGO = `<div style="width:17px;height:20px;margin:0 0 0 10px;border-left:10px solid #ffffff;border-bottom:10px solid #ffffff;border-radius:2px 2px 2px 4px;font-size:0;line-height:0;"><table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 0 1px;border-collapse:collapse;"><tr>${bar(7)}${bar(17)}</tr></table></div>`;

// No email addresses in the text of a link email: mail filters read those as phishing.
function emailHtml(heading, intro, link, buttonText, outro){
  return `<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px;"><tr>
<td width="48" height="48" bgcolor="#2563EB" style="border-radius:13px;">${LOGO}</td>
<td style="padding-left:12px;font-size:20px;font-weight:bold;">Ledger</td></tr></table>
<h2 style="margin:0 0 16px;">${esc(heading)}</h2>
<p style="margin:0 0 16px;line-height:1.5;">${esc(intro)}</p>
<p style="margin:0 0 20px;"><a href="${esc(link)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#2563EB;color:#ffffff;font-weight:bold;text-decoration:none;">${esc(buttonText)}</a></p>
<p style="margin:0;line-height:1.5;">${esc(outro)}</p>
</body></html>`;
}

// Connects to Gmail while fill() makes the link, so the person waits for the slower of the two
// and not for both. fill(send) can send more than one email over the same connection.
async function withMail(env, fill, later, timeout){
  const connect = env.SMTP_CONNECT || (await import('cloudflare:sockets')).connect; // (the tests bring their own)
  const mail = openMail(connect, { host: 'smtp.gmail.com', port: 465, user: env.SENDER_EMAIL, password: env.GMAIL_APP_PASSWORD || '', timeout });
  const send = (to, subject, html, text, attachment) => mail.send({ fromName: env.SENDER_NAME, from: env.SENDER_EMAIL, to, subject, html, text, attachment });
  let after;
  try{ after = await fill(send); }catch(err){ mail.close(); throw err; }
  // What fill() returns is something more to send that the person needn't wait for.
  const rest = (after ? after() : Promise.resolve()).finally(()=> mail.close());
  if(after && later) later(rest); else await rest;
}

const sendReset = (env, email) => withMail(env, async send => {
  const code = await createCode(env, 'PASSWORD_RESET', email);
  if(!code) return;
  const link = ledgerLink(env, 'resetPassword', code);
  const intro = `We received a request to reset the password for your Ledger account. Follow the link below to choose a new one.`;
  const outro = "If you didn't request this, you can safely ignore this email.";
  await send(email, 'Reset your Ledger password',
    emailHtml('Reset your password', intro, link, 'Reset password', outro),
    `Reset your password\n\n${intro}\n\n${link}\n\n${outro}`);
});

const sendVerify = (env, email) => withMail(env, async send => {
  const code = await createCode(env, 'VERIFY_EMAIL', email);
  if(!code) return;
  const link = ledgerLink(env, 'verifyEmail', code);
  const intro = 'Follow the link below to confirm this email address and finish setting up Ledger.';
  const outro = "If you didn't create a Ledger account, you can safely ignore this email.";
  await send(email, 'Confirm your email for Ledger',
    emailHtml('Confirm your email address', intro, link, 'Confirm email address', outro),
    `Confirm your email address\n\n${intro}\n\n${link}\n\n${outro}`);
});

// The link goes to the new email, and nothing changes until it's opened. The old one is told.
const sendChange = (env, email, newEmail, later) => withMail(env, async send => {
  const code = await createCode(env, 'VERIFY_AND_CHANGE_EMAIL', email, { newEmail });
  if(!code) throw new Error('change: no code');
  const link = ledgerLink(env, 'verifyAndChangeEmail', code);
  const intro = `You asked in Ledger's settings to sign in with this email instead of your old one. Follow the link below to switch. Your records, staff and password stay the same.`;
  const outro = "If you didn't ask for this, you can safely ignore this email. Nothing changes unless the link is opened.";
  await send(newEmail, 'Sign in to Ledger with this email',
    emailHtml('Switch to this email', intro, link, 'Use this email', outro),
    `Switch to this email\n\n${intro}\n\n${link}\n\n${outro}`);
  // The change can go ahead without this one, so a failure here isn't reported as one, and
  // the person isn't kept waiting for it.
  return async ()=>{ try{
    const told = `Someone signed in to your Ledger account asked to change its email from ${email} to ${newEmail}. It changes when the link sent to the new email is opened.`;
    const act = "If this was you, there's nothing to do here. If it wasn't, open Ledger now, tap \"Forgot password?\" and choose a new password.";
    await send(email, 'Your Ledger email is being changed',
      emailHtml('Your email is being changed', told, env.APP_URL, 'Open Ledger', act),
      `Your email is being changed\n\n${told}\n\n${env.APP_URL}\n\n${act}`);
  }catch(err){ console.error('notice failed: ' + (err && err.message)); } };
}, later);

// ---------- the owner's backup and daily summary ----------
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayText = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric', timeZone:'UTC' });
const naira = (n) => (n < 0 ? '-' : '') + '₦' + (Math.round(Math.abs(n) * 100) / 100).toLocaleString('en-US');

const sendBackup = (env, email, bizName, { file, day, count, from, whole }) => withMail(env, async send => {
  const holds = from ? `everything logged since ${dayText(from)}` : 'every transaction logged so far';
  const intro = `The attached spreadsheet has ${holds}: ${count.toLocaleString('en-US')} transaction${count === 1 ? '' : 's'}. It opens in Excel or Google Sheets.`;
  const outro = `${!from ? 'Keep this email: it is your copy if anything happens to your Ledger account.' : whole ? 'Keep the earlier backup emails too: together they hold everything.' : 'Older transactions are not in it. Download a full backup in Ledger for those.'} Pending and Daily Reports are not in it. You can turn these emails off in Ledger, under Settings, Backups and emails.`;
  await send(email, `Ledger backup for ${dayText(day)}`,
    emailHtml(`Backup of ${bizName}`, intro, env.APP_URL, 'Open Ledger', outro),
    `Backup of ${bizName}\n\n${intro}\n\n${outro}`,
    { name: `ledger-backup-${day}.csv`, type: 'text/csv', base64: file });
}, null, 25000);

const REPORTS = [['opening', 'Morning'], ['afternoon', 'Afternoon'], ['evening', 'Evening'], ['closing', 'Night']];
const cameOut = (diff) => diff === null ? 'Saved' : Math.abs(diff) < 1 ? 'Balanced' : diff < 0 ? `Short by ${naira(-diff)}` : `Over by ${naira(diff)}`;
const sendSummary = (env, email, bizName, day, corrected, figures, reports) => withMail(env, async send => {
  const n = figures;
  const rows = [['Profit', naira(n.profit)], ['Transactions', n.count.toLocaleString('en-US')], ['In the shop at night', naira(n.total)],
    ['Pending', n.owing ? `${naira(n.pending)} from ${n.owing} customer${n.owing === 1 ? '' : 's'}${n.overdue ? `, ${n.overdue} overdue` : ''}` : 'Nobody owes you']];
  const short = reports.some(r => r.diff !== null && r.diff <= -1);
  const heading = `${dayText(day)} at ${bizName}`;
  const table = (list) => `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:440px;margin:0 0 22px;border-collapse:collapse;">${list.map(([k, v, small, red]) =>
    `<tr><td style="padding:10px 12px 10px 0;border-bottom:1px solid #e5e7eb;color:#555555;">${esc(k)}${small ? `<br><span style="font-size:12px;color:#777777;">${esc(small)}</span>` : ''}</td><td align="right" style="padding:10px 0;border-bottom:1px solid #e5e7eb;font-weight:bold;${red ? 'color:#C62828;' : ''}">${esc(v)}</td></tr>`).join('')}</table>`;
  const list = reports.map(r => [r.name, cameOut(r.diff), r.by ? `by ${r.by}` : '', r.diff !== null && r.diff <= -1]);
  const outro = 'These are the figures when the Night report was saved. Ledger has the latest. You can turn this email off there, under Settings, Backups and emails.';
  const html = `<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px;"><tr>
<td width="48" height="48" bgcolor="#2563EB" style="border-radius:13px;">${LOGO}</td>
<td style="padding-left:12px;font-size:20px;font-weight:bold;">Ledger</td></tr></table>
<h2 style="margin:0 0 16px;">${esc(heading)}</h2>${table(rows)}<h3 style="margin:0 0 6px;">Reports</h3>${table(list)}
<p style="margin:0 0 20px;"><a href="${esc(env.APP_URL)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#2563EB;color:#ffffff;font-weight:bold;text-decoration:none;">Open Ledger</a></p>
<p style="margin:0;line-height:1.5;font-size:13px;color:#555555;">${esc(outro)}</p>
</body></html>`;
  const text = `${heading}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nReports\n${list.map(([k, v, by]) => `${k}: ${v}${by ? ` (${by})` : ''}`).join('\n')}\n\n${env.APP_URL}\n\n${outro}`;
  await send(email, `${corrected ? 'Corrected: ' : ''}Your day in Ledger, ${dayText(day)}${short ? ' (shortage)' : ''}`, html, text);
});

// Both go only to the owner's own email, taken from their records and never from the request.
async function ownerEmails(env, path, body, user, reply){
  const bad = () => reply(400, { error:'bad_request' });
  if(typeof body.day !== 'string' || !DAY_RE.test(body.day) || isNaN(Date.parse(body.day))) return bad();
  // An owner's other shops are their own id with -2 to -10 after it.
  const id = path === '/backup' && body.business === undefined ? user.localId : body.business;
  if(typeof id !== 'string' || !/^[A-Za-z0-9]{1,128}(-([2-9]|10))?$/.test(id)) return bad();
  const owner = id.split('-')[0];
  if(path === '/backup' && owner !== user.localId) return reply(403, { error:'forbidden' });
  const biz = await readAs(env, body.idToken, `businesses/${id}`);
  if(!biz) return reply(403, { error:'forbidden' });
  const off = (f) => !!(biz[f] && biz[f].booleanValue === true);
  if(off('suspended') || off('removed') || (biz.approved && biz.approved.booleanValue === false)) return reply(403, { error:'forbidden' });
  // Another shop works only while the owner's first one does. (For a summary, the rules see to that: its report can't be read.)
  if(path === '/backup' && owner !== id){
    const first = await readAs(env, body.idToken, `businesses/${owner}`), no = (f, v) => !!(first && first[f] && first[f].booleanValue === v);
    if(!first || no('suspended', true) || no('removed', true) || no('approved', false)) return reply(403, { error:'forbidden' });
  }
  const bizName = strOf(biz.name) || 'your business';
  if(path === '/backup'){
    if(typeof body.file !== 'string' || !body.file || !/^[A-Za-z0-9+/=\r\n]+$/.test(body.file) || !Number.isInteger(body.count) || body.count < 0
      || (body.from && !(typeof body.from === 'string' && DAY_RE.test(body.from)))) return bad();
    if(!await allowed(env.ADDRESS_LIMIT, 'backup:' + id)) return reply(429, { error:'slow_down' });
    await sendBackup(env, user.email, bizName, body);
    return reply(200, { ok:true });
  }
  const f = body.figures || {}, num = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12;
  if(!['profit', 'count', 'total', 'pending', 'owing', 'overdue'].every(k => num(f[k]))) return bad();
  // The Night report has to be there, saved by the team. Who saved each one is read from it.
  const day = await readAs(env, body.idToken, `businesses/${id}/counts/${body.day}`);
  if(!day || !day.closing || !day.closing.mapValue) return reply(404, { error:'no_report' });
  const to = strOf(biz.ownerEmail) || (user.localId === owner ? user.email : '');
  if(!EMAIL_RE.test(to)) return reply(404, { error:'no_email' });
  if(!await allowed(env.ADDRESS_LIMIT, 'summary:' + id)) return reply(429, { error:'slow_down' });
  const saved = REPORTS.filter(([part]) => day[part] && day[part].mapValue).map(([part, name]) =>{
    const x = day[part].mapValue.fields || {}, diff = (body.diffs || {})[part];
    return { name, uid: strOf(x.firstBy) || strOf(x.by), diff: num(diff) ? diff : null };
  });
  const names = {};
  await Promise.all([...new Set(saved.map(x => x.uid))].filter(uid => /^[A-Za-z0-9]{1,128}$/.test(uid)).map(async uid =>{
    names[uid] = strOf(((await readAs(env, body.idToken, `businesses/${id}/staff/${uid}`)) || {}).name);
  }));
  await sendSummary(env, to, bizName, body.day, !!day.closing.mapValue.fields.firstBy, f, saved.map(x => ({ ...x, by: names[x.uid] || '' })));
  return reply(200, { ok:true });
}

// ---------- alerts on the owner's phone (Web Push: RFC 8291 and 8292) ----------
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const joined = (...l) => { const out = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let at = 0; for(const x of l){ out.set(x, at); at += x.length; } return out; };
const text8 = (s) => new TextEncoder().encode(s);
async function hkdf(salt, ikm, info, length){
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name:'HKDF', hash:'SHA-256', salt, info }, key, length * 8));
}
// Only the phone can read it: not Apple, Google or whoever carries it there.
async function sealed(phone, message){
  const theirs = unb64(phone.p256dh), pair = await crypto.subtle.generateKey({ name:'ECDH', namedCurve:'P-256' }, true, ['deriveBits']);
  const mine = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name:'ECDH', public: await crypto.subtle.importKey('raw', theirs, { name:'ECDH', namedCurve:'P-256' }, false, []) }, pair.privateKey, 256));
  const ikm = await hkdf(unb64(phone.auth), shared, joined(text8('WebPush: info\0'), theirs, mine), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, text8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name:'AES-GCM', iv: await hkdf(salt, ikm, text8('Content-Encoding: nonce\0'), 12) }, key, joined(text8(message), new Uint8Array([2]))));
  return joined(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}
async function pushPass(env, origin){
  const p = unb64(env.PUSH_KEY), key = await crypto.subtle.importKey('jwk', { kty:'EC', crv:'P-256', x: b64url(p.slice(1, 33)), y: b64url(p.slice(33)), d: env.PUSH_PRIVATE_KEY.trim() }, { name:'ECDSA', namedCurve:'P-256' }, false, ['sign']);
  const unsigned = b64urlText(JSON.stringify({ typ:'JWT', alg:'ES256' })) + '.' + b64urlText(JSON.stringify({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:' + env.SENDER_EMAIL }));
  return unsigned + '.' + b64url(await crypto.subtle.sign({ name:'ECDSA', hash:'SHA-256' }, key, text8(unsigned)));
}
// The services the phones' own browsers use. Nothing is ever sent anywhere else.
const PUSH_HOSTS = /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
async function pushTo(env, phone, message){
  const url = new URL(phone.endpoint);
  if(url.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname)) return false;
  const res = await (env.PUSH_FETCH || fetch)(url.href, { method:'POST', body: await sealed(phone, JSON.stringify(message)), headers: { 'Content-Type':'application/octet-stream', 'Content-Encoding':'aes128gcm', TTL:'86400', Urgency:'high', Authorization: `vapid t=${await pushPass(env, url.origin)}, k=${env.PUSH_KEY}` } });
  return res.ok;
}
const PARTS = { opening:'Morning', openingTo:'Morning handover', afternoon:'Afternoon', afternoonTo:'Afternoon handover', evening:'Evening', eveningTo:'Evening handover', closing:'Night', closingTo:'Night handover' };
// Asked for by whoever saved the report. The report, who saved it and the owner's phones are read from the
// database as that person, so it can only be about a report that is there, in their own shop.
async function alertOwner(env, body, user, reply){
  const id = body.business, diff = body.diff;
  if(typeof body.day !== 'string' || !DAY_RE.test(body.day) || !Object.hasOwn(PARTS, String(body.part)) || typeof id !== 'string' || !/^[A-Za-z0-9]{1,128}(-([2-9]|10))?$/.test(id)
    || typeof diff !== 'number' || !Number.isFinite(diff) || Math.abs(diff) >= 1e12) return reply(400, { error:'bad_request' });
  const [biz, day, alerts] = await Promise.all([readAs(env, body.idToken, `businesses/${id}`), readAs(env, body.idToken, `businesses/${id}/counts/${body.day}`), readAs(env, body.idToken, `businesses/${id}/settings/alerts`)]);
  if(!biz) return reply(403, { error:'forbidden' });
  const report = day && day[body.part] && day[body.part].mapValue && day[body.part].mapValue.fields;
  if(!report || strOf(report.by) !== user.localId) return reply(404, { error:'no_report' });
  let phones = []; try{ phones = JSON.parse(strOf(alerts && alerts.phones)); }catch(e){}
  phones = (Array.isArray(phones) ? phones : []).filter(p => p && ['endpoint', 'p256dh', 'auth'].every(k => typeof p[k] === 'string' && p[k].length < 1000)).slice(0, 5);
  if(!phones.length) return reply(200, { ok:true, sent:0 });
  if(!await allowed(env.ADDRESS_LIMIT, `alert:${id}:${body.day}:${body.part}`)) return reply(429, { error:'slow_down' });
  const name = strOf(((await readAs(env, body.idToken, `businesses/${id}/staff/${user.localId}`)) || {}).name), corrected = !!report.firstBy;
  const message = { title: `${corrected ? 'Corrected: ' : ''}${PARTS[body.part]} ${Math.abs(diff) < 1 ? 'balanced' : diff < 0 ? `short by ${naira(-diff)}` : `over by ${naira(diff)}`}`,
    body: [strOf(biz.name), name && `saved by ${name}`, dayText(body.day)].filter(Boolean).join(' · '), tag: `${id}:${body.day}:${body.part}` };
  const sent = await Promise.all(phones.map(p => pushTo(env, p, message).catch(()=> false)));
  return reply(200, { ok:true, sent: sent.filter(Boolean).length });
}

// For calls between two phones whose networks block a direct way: a relay, for four hours, for someone in that shop.
// The sound stays locked between the two phones, so the relay can't hear it. Without the keys, calls still go directly.
async function relay(env, body, reply){
  if(typeof body.business !== 'string' || !/^[A-Za-z0-9]{1,128}(-([2-9]|10))?$/.test(body.business)) return reply(400, { error:'bad_request' });
  if(!env.TURN_KEY_ID || !env.TURN_KEY_TOKEN) return reply(404, { error:'no_relay' });
  if(!await readAs(env, body.idToken, `businesses/${body.business}`)) return reply(403, { error:'forbidden' });
  const res = await fetch(`${env.TURN_BASE || 'https://rtc.live.cloudflare.com'}/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, { method:'POST', headers:{ Authorization:`Bearer ${env.TURN_KEY_TOKEN}`, 'Content-Type':'application/json' }, body: JSON.stringify({ ttl: 4 * 3600 }) });
  if(!res.ok) throw new Error('relay ' + res.status);
  // (Browsers block port 53, and trying it only slows a call down.)
  const servers = [].concat((await res.json()).iceServers || []).map(s => ({ ...s, urls: [].concat(s.urls).filter(u => !/:53(\?|$)/.test(u)) })).filter(s => s.urls.length);
  return reply(200, { iceServers: servers });
}

// Limits are off only where the binding doesn't exist (they're set in wrangler.toml).
async function allowed(limiter, key){
  if(!limiter) return true;
  const { success } = await limiter.limit({ key });
  return success;
}

export default {
  async fetch(request, env, ctx){
    const cors = {
      'Access-Control-Allow-Origin': env.APP_ORIGIN,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin'
    };
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type':'application/json' } });

    if(request.headers.get('Origin') !== env.APP_ORIGIN) return reply(403, { error:'forbidden' });
    if(request.method === 'OPTIONS') return new Response(null, { status:204, headers:cors });
    if(request.method !== 'POST') return reply(405, { error:'method' });
    const path = new URL(request.url).pathname;
    if(!['/reset', '/verify', '/change-email', '/backup', '/summary', '/alert', '/relay'].includes(path)) return reply(404, { error:'not_found' });

    const raw = await request.text();
    if(raw.length > (path === '/backup' ? MAX_BACKUP : MAX_BODY)) return reply(413, { error:'too_large' });
    let body;
    try{ body = JSON.parse(raw); }catch(e){ return reply(400, { error:'bad_json' }); }
    if(!body || typeof body !== 'object') return reply(400, { error:'bad_json' });

    if(!await allowed(env.IP_LIMIT, request.headers.get('CF-Connecting-IP') || 'unknown')) return reply(429, { error:'slow_down' });

    try{
      if(path === '/reset'){
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if(email.length > 254 || !EMAIL_RE.test(email)) return reply(400, { error:'bad_email' });
        // The same answer whether or not the email has a login, or was just sent one,
        // so nobody can use this to find out who has an account.
        if(await allowed(env.ADDRESS_LIMIT, email)) await sendReset(env, email);
        return reply(200, { ok:true });
      }
      if(typeof body.idToken !== 'string' || !body.idToken) return reply(400, { error:'bad_token' });
      if(path === '/backup' || path === '/summary'){
        const user = await lookupUser(env, body.idToken);
        if(!user || !user.email) return reply(401, { error:'bad_token' });
        return await ownerEmails(env, path, body, user, reply);
      }
      if(path === '/alert'){
        const user = await lookupUser(env, body.idToken);
        return user ? await alertOwner(env, body, user, reply) : reply(401, { error:'bad_token' });
      }
      if(path === '/relay'){
        const user = await lookupUser(env, body.idToken);
        return user ? await relay(env, body, reply) : reply(401, { error:'bad_token' });
      }
      // The Google token is needed next, so it's fetched at the same time. If that fails, the next use reports it.
      const [user] = await Promise.all([lookupUser(env, body.idToken), googleToken(env).catch(()=>{})]);
      if(!user || !user.email) return reply(401, { error:'bad_token' });
      if(path === '/change-email'){
        const newEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if(newEmail.length > 254 || !EMAIL_RE.test(newEmail) || newEmail === user.email.toLowerCase()) return reply(400, { error:'bad_email' });
        // An open phone isn't enough: the password must have been typed in the last few minutes.
        if(Date.now() - signedInAt(body.idToken) > 10 * 60000) return reply(401, { error:'sign_in_again' });
        if(await emailInUse(env, newEmail)) return reply(409, { error:'email_in_use' });
        if(!await allowed(env.ADDRESS_LIMIT, newEmail)) return reply(429, { error:'slow_down' });
        await sendChange(env, user.email, newEmail, ctx && ctx.waitUntil && ctx.waitUntil.bind(ctx));
        return reply(200, { ok:true });
      }
      if(!user.emailVerified && await allowed(env.ADDRESS_LIMIT, user.email.toLowerCase())) await sendVerify(env, user.email);
      return reply(200, { ok:true });
    }catch(err){
      // No addresses or codes in the logs. The app falls back to Firebase's email on this.
      console.error('send failed: ' + (err && err.message));
      return reply(502, { error:'send_failed' });
    }
  }
};
