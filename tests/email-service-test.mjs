// Tests for the email service, against the local Auth emulator. Run via ./run.sh.
import { createVerify } from 'node:crypto';
import { startEmailService, testPhone, APP_ORIGIN } from './email-service-harness.mjs';

let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };

const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const auth = (path, body) => fetch(`${AUTH}/${path}?key=test`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) }).then(r=>r.json());
const codeIn = (html) => new URL(html.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&')).searchParams.get('oobCode');

const svc = await startEmailService();
const post = (path, body, headers={}) => fetch(svc.url + path, {
  method:'POST', headers:{ 'Content-Type':'application/json', Origin: APP_ORIGIN, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body)
});

// ---------- password reset ----------
await auth('accounts:signUp', { email:'reset-me@test.com', password:'oldpass1', returnSecureToken:true });
let res = await post('/reset', { email:' Reset-Me@test.com ' });
check('a reset request succeeds', res.status === 200, String(res.status));
check('it comes from the app\'s address only', res.headers.get('access-control-allow-origin') === APP_ORIGIN);
let mail = svc.state.sent.at(-1);
check('one email goes to that address', svc.state.sent.length === 1 && mail.to[0].email === 'reset-me@test.com', JSON.stringify(mail && mail.to));
check('it is sent as Ledger', mail.sender.name === 'Ledger' && mail.sender.email === 'sender@test.com' && mail.replyTo.email === 'sender@test.com');
check('the subject says Ledger', mail.subject === 'Reset your Ledger password', mail.subject);
const to = svc.state.connects.at(-1);
check('it goes to Gmail, encrypted from the start', to.hostname === 'smtp.gmail.com' && to.port === 465 && to.secureTransport === 'on', JSON.stringify(to));
check('it signs in as the sender, without the spaces Google shows in the password', mail.auth.user === 'sender@test.com' && mail.auth.pass === 'abcdefghijklmnop');
check('the envelope matches the email', mail.envelopeFrom === 'MAIL FROM:<sender@test.com>' && mail.envelopeTo === 'RCPT TO:<reset-me@test.com>', mail.envelopeFrom + ' ' + mail.envelopeTo);
check('it has what mail filters look for', !!mail.headers['message-id'] && !isNaN(Date.parse(mail.headers.date)) && mail.headers['mime-version'] === '1.0' && mail.raw.split('\r\n').every(l => l.length < 200), mail.headers.date);
for(const [name, part] of [['message', mail.htmlContent], ['plain-text copy', mail.textContent]]){
  check(`the ${name} never names the provider`, !/firebase|ledger-3c7f0|identitytoolkit|apiKey/i.test(part));
}
const link = new URL(mail.htmlContent.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&'));
check('the link opens Ledger\'s own page', link.origin === APP_ORIGIN && link.pathname === '/index.html' && link.searchParams.get('mode') === 'resetPassword', link.href);
check('the email shows the logo and the name Ledger on top, with no picture that could be blocked', (mail.htmlContent.match(/#7CF0B8/g) || []).length === 2 && />Ledger<\/td>/.test(mail.htmlContent) && !/<img/i.test(mail.htmlContent));
check('the plain-text copy has the same link', mail.textContent.includes(link.href));
const done = await auth('accounts:resetPassword', { oobCode: link.searchParams.get('oobCode'), newPassword:'newpass1' });
check('the code in the email really changes the password', done.email === 'reset-me@test.com', JSON.stringify(done));
check('the new password works', !!(await auth('accounts:signInWithPassword', { email:'reset-me@test.com', password:'newpass1', returnSecureToken:true })).idToken);

// ---------- nobody can use it to look up accounts ----------
const before = svc.state.sent.length;
res = await post('/reset', { email:'nobody-here@test.com' });
check('an unknown email gets the same answer', res.status === 200 && (await res.json()).ok === true);
check('...and no email is sent', svc.state.sent.length === before);

// ---------- the Google token ----------
const assertion = svc.state.tokenRequests[0].get('assertion').split('.');
const verifier = createVerify('RSA-SHA256').update(`${assertion[0]}.${assertion[1]}`);
check('the Google token request is signed with the service account key', verifier.verify(svc.state.publicKey, Buffer.from(assertion[2], 'base64url')));
const claims = JSON.parse(Buffer.from(assertion[1], 'base64url'));
check('...for the right account and scope', claims.iss === 'ledger-test@test.iam.gserviceaccount.com' && claims.scope.endsWith('/identitytoolkit') && claims.exp - claims.iat === 3600);
check('the token is reused, not fetched for every email', svc.state.tokenRequests.length === 1, String(svc.state.tokenRequests.length));

// ---------- confirm your email ----------
const user = await auth('accounts:signUp', { email:'new-owner@test.com', password:'secret123', returnSecureToken:true });
res = await post('/verify', { idToken: user.idToken });
mail = svc.state.sent.at(-1);
check('a signed-in person can get their confirmation email', res.status === 200 && mail.to[0].email === 'new-owner@test.com');
check('it says Ledger and never names the provider', mail.subject === 'Confirm your email for Ledger' && !/firebase|ledger-3c7f0/i.test(mail.htmlContent + mail.textContent), mail.subject);
const verified = await auth('accounts:update', { oobCode: codeIn(mail.htmlContent) });
check('the code in the email really confirms it', verified.emailVerified === true, JSON.stringify(verified));
const again = svc.state.sent.length;
const fresh = await auth('accounts:signInWithPassword', { email:'new-owner@test.com', password:'secret123', returnSecureToken:true });
res = await post('/verify', { idToken: fresh.idToken });
check('an already confirmed person gets no second email', res.status === 200 && svc.state.sent.length === again);
res = await post('/verify', { idToken:'not-a-token' });
check('a made-up token is refused', res.status === 401, String(res.status));
check('...and sends nothing', svc.state.sent.length === again);

// ---------- change of email ----------
const mover = await auth('accounts:signUp', { email:'mover@test.com', password:'secret123', returnSecureToken:true });
const sentThen = svc.state.sent.length;
res = await post('/change-email', { idToken: mover.idToken, email:'new-owner@test.com' });
check('an email that already has a login is refused', res.status === 409, String(res.status));
res = await post('/change-email', { idToken: mover.idToken, email:'mover@test.com' });
check('...and so is their own', res.status === 400, String(res.status));
res = await post('/change-email', { idToken: mover.idToken, email:'nope' });
check('...and a bad one', res.status === 400, String(res.status));
res = await post('/change-email', { idToken:'not-a-token', email:'moved@test.com' });
check('...and anyone not signed in', res.status === 401, String(res.status));
const parts = mover.idToken.split('.'), old = JSON.parse(Buffer.from(parts[1], 'base64url')); old.auth_time -= 3600;
res = await post('/change-email', { idToken: [parts[0], Buffer.from(JSON.stringify(old)).toString('base64url'), parts[2]].join('.'), email:'moved@test.com' });
check('...and a password typed an hour ago', res.status === 401 && (await res.json()).error === 'sign_in_again', String(res.status));
check('none of those sent anything', svc.state.sent.length === sentThen);
const connectsThen = svc.state.connects.length;
res = await post('/change-email', { idToken: mover.idToken, email:' Moved@test.com ' });
const [linkMail, noticeMail] = svc.state.sent.slice(sentThen);
check('the link goes to the new email and a notice to the old one', res.status === 200 && svc.state.sent.length === sentThen + 2 && linkMail.to[0].email === 'moved@test.com' && noticeMail.to[0].email === 'mover@test.com', String(res.status));
check('neither names the provider, and the notice holds no code', !/firebase|ledger-3c7f0/i.test(linkMail.htmlContent + linkMail.textContent + noticeMail.htmlContent + noticeMail.textContent) && !/oobCode/.test(noticeMail.htmlContent + noticeMail.textContent));
check('the emails with a link have no email address in them', !/@/.test(linkMail.htmlContent + linkMail.textContent + mail.htmlContent + mail.textContent));
const signInAs = (email) => auth('accounts:signInWithPassword', { email, password:'secret123', returnSecureToken:true });
check('both went over one connection, with one sign-in', svc.state.connects.length === connectsThen + 1, String(svc.state.connects.length - connectsThen));
check('nothing changes until the link is opened', !!(await signInAs('mover@test.com')).idToken && !(await signInAs('moved@test.com')).idToken);
await auth('accounts:update', { oobCode: codeIn(linkMail.htmlContent) });
const moved = await signInAs('moved@test.com');
check('opening it moves the same login to the new email', moved.localId === mover.localId && !(await signInAs('mover@test.com')).idToken, JSON.stringify(moved).slice(0, 80));

// ---------- bad requests ----------
const count = svc.state.sent.length;
res = await post('/reset', { email:'reset-me@test.com' }, { Origin:'https://evil.example' });
check('another website is refused', res.status === 403, String(res.status));
res = await fetch(svc.url + '/reset', { method:'OPTIONS', headers:{ Origin:'https://evil.example', 'Access-Control-Request-Method':'POST' } });
check('...and its browser check fails too', res.status === 403, String(res.status));
res = await fetch(svc.url + '/reset', { method:'OPTIONS', headers:{ Origin: APP_ORIGIN, 'Access-Control-Request-Method':'POST' } });
check('the app\'s browser check passes', res.status === 204 && res.headers.get('access-control-allow-methods').includes('POST'), String(res.status));
res = await fetch(svc.url + '/reset', { headers:{ Origin: APP_ORIGIN } });
check('GET is refused', res.status === 405, String(res.status));
res = await post('/send', { email:'reset-me@test.com' });
check('unknown paths are refused', res.status === 404, String(res.status));
res = await post('/reset', 'not json');
check('broken JSON is refused', res.status === 400, String(res.status));
res = await post('/reset', 'null');
check('an empty body is refused', res.status === 400, String(res.status));
for(const email of ['nope', 'a b@test.com', '', 42]){
  res = await post('/reset', { email });
  check(`a bad email is refused (${email})`, res.status === 400, String(res.status));
}
res = await post('/reset', { email: 'a'.repeat(300) + '@test.com' });
check('an overlong email is refused', res.status === 400, String(res.status));
res = await post('/verify', { idToken:'x'.repeat(9000) });
check('an oversized request is refused', res.status === 413, String(res.status));
check('none of those sent anything', svc.state.sent.length === count);

// ---------- when Gmail refuses, the app is told so it can use its backup ----------
const logged = [], realError = console.error;
console.error = (...a) => logged.push(a.join(' '));
for(const step of ['sign-in', 'recipient', 'message', 'silent']){
  svc.state.smtp = step;
  const t = Date.now();
  res = await post('/reset', { email:'reset-me@test.com' });
  const failBody = await res.text();
  check(`Gmail failing (${step}) is reported, before the app stops waiting`, res.status === 502 && Date.now() - t < 9500, `${res.status} ${Date.now() - t}ms`);
  check('...without any detail leaking out', failBody === '{"error":"send_failed"}', failBody);
}
console.error = realError;
check('the log says which step failed, with no address or password', /smtp sign-in 535/.test(logged[0]) && /smtp timeout/.test(logged[3]) && !/@|abcd|mnop/.test(logged.join()), logged.join(' | '));
svc.state.smtp = 'ok';
res = await post('/reset', { email:'reset-me@test.com' });
check('and it works again afterwards', res.status === 200 && svc.state.sent.at(-1).to[0].email === 'reset-me@test.com');
// The app sends plain text, which a browser needn't ask permission for first.
res = await post('/reset', { email:'reset-me@test.com' }, { 'Content-Type':'text/plain' });
check('a request sent as plain text works the same', res.status === 200);
// With the mail server far away, the trips to it are what the person waits for.
svc.state.delay = 200;
const slowStart = Date.now();
res = await post('/reset', { email:'reset-me@test.com' });
const slowMs = Date.now() - slowStart;
check('an email takes no more than five trips to the mail server', res.status === 200 && slowMs < 1350, `${slowMs}ms at 200ms a trip`);
svc.state.delay = 0;
const { openMail, buildMessage } = await import('../email-service/smtp.js');
let refused = '';
const commandsBefore = svc.state.commands.length;
for(const bad of ['a@test.com>\r\nRCPT TO:<b@test.com', 'a@test.com,b@test.com', '<a@test.com>']){
  const box = openMail(svc.env.SMTP_CONNECT, { host:'x', port:1, user:'u', password:'p' });
  await box.send({ from:'sender@test.com', to: bad, subject:'x', html:'x', text:'x' }).catch(e => { refused += e.message + ';'; });
  box.close();
}
check('an address that could add another recipient is refused', refused === 'smtp address;'.repeat(3) && !svc.state.commands.slice(commandsBefore).some(c => /^(MAIL|RCPT|DATA)/.test(c)), refused);
check('a subject cannot add a header', !/^Bcc:/m.test(buildMessage({ fromName:'Ledger', from:'s@test.com', to:'a@test.com', subject:'Hi\r\nBcc: b@test.com', html:'x', text:'x' })));
await svc.close();

// ---------- the owner's backup and daily summary ----------
const emu = (await import('./emulator.cjs')).default;
const V = v => typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { mapValue: { fields: F(v) } };
const F = o => Object.fromEntries(Object.entries(o).map(([k, v])=> [k, V(v)]));
const mk = async email => auth('accounts:signUp', { email, password:'secret123', returnSecureToken:true });
const boss = await mk('shop-owner@test.com'), worker = await mk('shop-staff@test.com'), other = await mk('someone-else@test.com');
const B = boss.localId;
await emu.adminWrite(`businesses/${B}`, F({ name:'Ada <Stores>', ownerUid: B, ownerName:'Ada', ownerEmail:'shop-owner@test.com', approved:true }));
await emu.adminWrite(`businesses/${B}/staff/${B}`, F({ name:'Ada' }));
await emu.adminWrite(`businesses/${B}/staff/${worker.localId}`, F({ name:'Helper', active:true }));
await emu.adminWrite(`users/${worker.localId}`, F({ businessId: B, role:'staff' }));
const two = await startEmailService();
const ask = async (path, body, extra) => (await fetch(two.url + path, { method:'POST', headers:{ 'Content-Type':'application/json', Origin: APP_ORIGIN }, body: JSON.stringify({ ...body, ...extra }) })).status;
const sent = () => two.state.sent.length, latest = () => two.state.sent.at(-1);
const csv = '\ufeffDate,Amount\n' + '2026-12-27,₦20000\n'.repeat(400);
const backup = { idToken: boss.idToken, day:'2026-12-27', count: 400, from: null, whole: true, file: Buffer.from(csv).toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd() };
let code = await ask('/backup', backup);
check('an owner is emailed their backup', code === 200 && sent() === 1 && latest().to[0].email === 'shop-owner@test.com' && latest().subject === 'Ledger backup for 27 Dec 2026', code + ' ' + (sent() && latest().subject));
check('...with the spreadsheet attached whole', latest().attachment.name === 'ledger-backup-2026-12-27.csv' && latest().attachment.text === csv, latest().attachment.text.slice(0, 40));
check('...and the message still readable, names made safe', /400 transactions/.test(latest().textContent) && latest().htmlContent.includes('Ada &lt;Stores&gt;'));
check('no line is too long for a mail server', latest().raw.split('\r\n').every(l => l.length < 200));
code = await ask('/backup', backup, { from:'2026-12-01', whole:false });
check('a backup that leaves older ones out says so', code === 200 && /since 1 Dec 2026/.test(latest().textContent) && /Older transactions are not in it/.test(latest().textContent), latest().textContent.slice(0, 200));
let n = sent();
check('an address in the request is not used', await ask('/backup', backup, { email:'thief@test.com', to:'thief@test.com', business: B }) === 200 && latest().to[0].email === 'shop-owner@test.com'); n = sent();
check('staff cannot be sent a backup', await ask('/backup', backup, { idToken: worker.idToken }) === 403 && sent() === n);
check('nor someone with no business', await ask('/backup', backup, { idToken: other.idToken }) === 403 && sent() === n);
check('a made-up sign-in gets nothing', await ask('/backup', backup, { idToken:'nope' }) === 401 && sent() === n);
check('a file that is not one is refused', await ask('/backup', backup, { file:'x\r\n--ledger--\r\nBcc: a@test.com' }) === 400 && await ask('/backup', backup, { day:'2026-12-27.exe' }) === 400 && await ask('/backup', backup, { file:'A'.repeat(700001) }) === 413 && sent() === n);
const day = '2026-12-27', summary = { idToken: worker.idToken, business: B, day, diffs: { opening: 0, closing: -1500 }, figures: { profit: 8019.5, count: 42, total: 1079767, pending: 43300, owing: 2, overdue: 1 } };
check('no summary before there is a Night report', await ask('/summary', summary) === 404 && sent() === n);
await emu.adminWrite(`businesses/${B}/counts/${day}`, F({ day, opening: { by: B, atMs: 1 }, closing: { by: worker.localId, atMs: 2 } }));
code = await ask('/summary', summary);
const said = latest().textContent;
check('the Night report sends the owner their day, whoever saved it', code === 200 && latest().to[0].email === 'shop-owner@test.com' && latest().subject === 'Your day in Ledger, 27 Dec 2026 (shortage)', code + ' ' + latest().subject);
check('...with the profit, the count and what is owed', /Profit: ₦8,019.5\n/.test(said) && /Transactions: 42/.test(said) && /₦1,079,767/.test(said) && /₦43,300 from 2 customers, 1 overdue/.test(said), said);
check('...and how each report came out, by whom', /Morning: Balanced \(by Ada\)/.test(said) && /Night: Short by ₦1,500 \(by Helper\)/.test(said), said);
await emu.adminWrite(`businesses/${B}/counts/${day}`, F({ day, closing: { by: B, firstBy: worker.localId, atMs: 3 } }));
await ask('/summary', summary, { diffs: { closing: 0 } });
check('a corrected Night report says so', latest().subject === 'Corrected: Your day in Ledger, 27 Dec 2026' && /Night: Balanced \(by Helper\)/.test(latest().textContent), latest().subject);
n = sent();
check('someone outside the business cannot send one', await ask('/summary', summary, { idToken: other.idToken }) === 403 && sent() === n);
check('figures that are not numbers are refused', await ask('/summary', summary, { figures: { ...summary.figures, profit:'<b>1</b>' } }) === 400 && await ask('/summary', summary, { business:'../users' }) === 400 && sent() === n);
// The relay for calls.
{ const want = (more, headers) => fetch(two.url + '/relay', { method:'POST', headers:{ 'Content-Type':'text/plain', Origin: APP_ORIGIN, ...headers }, body: JSON.stringify({ idToken: worker.idToken, business: B, ...more }) });
  check('without its keys there is no relay, and calls go directly', (await want()).status === 404);
  Object.assign(two.env, { TURN_KEY_ID:'key1', TURN_KEY_TOKEN:'token1', TURN_BASE: two.url }); const r = await want(), x = await r.json();
  check('someone in the shop gets one, for a few hours, without the port browsers block', r.status === 200 && x.iceServers.length === 2 && x.iceServers[1].username === 'u' && !/:53(\D|$)/.test(JSON.stringify(x)) && two.state.relays[0].auth === 'Bearer token1' && /key1/.test(two.state.relays[0].url) && two.state.relays[0].body.ttl === 14400, JSON.stringify(x));
  check('nobody outside it does', (await want({ idToken: other.idToken })).status === 403 && (await want({ idToken: 'made-up' })).status === 401 && (await want({ business: '../users' })).status === 400 && two.state.relays.length === 1); }
// Alerts on the owner's phone.
const phone = testPhone(), oldPhone = testPhone('https://fcm.googleapis.com/gone'), evil = testPhone('https://evil.example/steal'), pushes = () => two.state.pushes;
await emu.adminWrite(`businesses/${B}/settings/alerts`, F({ phones: JSON.stringify([phone.sub, oldPhone.sub, evil.sub]) }));
await emu.adminWrite(`businesses/${B}/counts/${day}`, F({ day, opening: { by: B, atMs: 1 }, evening: { by: worker.localId, atMs: 2 }, closing: { by: worker.localId, firstBy: worker.localId, atMs: 3 } }));
const alert = { idToken: worker.idToken, business: B, day, part: 'evening', diff: -1500 };
check('a short report saved by staff alerts the owner\'s phone', await ask('/alert', alert) === 200 && pushes().some(p => p.url === phone.sub.endpoint), JSON.stringify(pushes().map(p => p.url)));
const got = pushes().find(p => p.url === phone.sub.endpoint), note = got && phone.read(got.body);
check('...which only that phone can read', !!note && note.title === 'Evening short by ₦1,500' && /^.+ · saved by Helper · 27 Dec 2026$/.test(note.body), JSON.stringify(note));
check('...signed by Ledger, for that service only, and sent at once', got.signed && got.claims.aud === 'https://web.push.apple.com' && got.claims.exp - Date.now() / 1000 < 86400 && got.k === two.env.PUSH_KEY && got.headers.Urgency === 'high' && got.headers['Content-Encoding'] === 'aes128gcm');
check('...never sent anywhere but a phone\'s own service', !pushes().some(p => /evil/.test(p.url)));
let nPushes = pushes().length;
check('one that is over says so', await ask('/alert', alert, { diff: 200 }) === 200 && phone.read(pushes().filter(p => p.url === phone.sub.endpoint).at(-1).body).title === 'Evening over by ₦200');
check('a corrected one too', await ask('/alert', alert, { part: 'closing', diff: 0 }) === 200 && phone.read(pushes().filter(p => p.url === phone.sub.endpoint).at(-1).body).title === 'Corrected: Night balanced');
nPushes = pushes().length;
check('nobody can alert about a report they did not save', await ask('/alert', alert, { part: 'opening' }) === 404 && await ask('/alert', alert, { part: 'afternoon' }) === 404 && pushes().length === nPushes);
check('...nor from outside the business', await ask('/alert', alert, { idToken: other.idToken }) === 403 && await ask('/alert', alert, { idToken: 'x' }) === 401 && pushes().length === nPushes);
check('...nor with a made-up report or amount', await ask('/alert', alert, { part: '__proto__' }) === 400 && await ask('/alert', alert, { diff: 'lots' }) === 400 && await ask('/alert', alert, { business: '../users' }) === 400 && pushes().length === nPushes);
// An owner's second shop.
const B2 = B + '-2';
await emu.adminWrite(`businesses/${B2}`, F({ name:'Ada Second', ownerUid: B, ownerName:'Ada', ownerEmail:'shop-owner@test.com' }));
check('a backup of the second shop goes to the owner, under its own name', await ask('/backup', backup, { business: B2 }) === 200 && latest().to[0].email === 'shop-owner@test.com' && /Ada Second/.test(latest().htmlContent), latest().textContent.slice(0, 120)); n = sent();
check('nobody else can ask for one', await ask('/backup', backup, { idToken: other.idToken, business: B2 }) === 403 && await ask('/backup', backup, { idToken: worker.idToken, business: B2 }) === 403 && sent() === n);
check('nor for a shop that does not exist', await ask('/backup', backup, { business: B + '-3' }) === 403 && await ask('/backup', backup, { business: B + '-99' }) === 400 && sent() === n);
await emu.adminPatch(`businesses/${B}`, 'suspended', { booleanValue: true });
check('with the first shop suspended, the second gets no backup', await ask('/backup', backup, { business: B2 }) === 403 && sent() === n);
check('a suspended business gets neither', await ask('/backup', backup) === 403 && await ask('/summary', summary) === 403 && sent() === n);
await two.close();

// ---------- limits ----------
const limited = await startEmailService({ addressLimit: 1, ipLimit: 3 });
const postLimited = (body) => fetch(limited.url + '/reset', { method:'POST', headers:{ 'Content-Type':'application/json', Origin: APP_ORIGIN, 'CF-Connecting-IP':'203.0.113.9' }, body: JSON.stringify(body) });
res = await postLimited({ email:'reset-me@test.com' });
check('the first email to an address goes out', res.status === 200 && limited.state.sent.length === 1);
res = await postLimited({ email:'RESET-ME@test.com' });
check('a second one straight after looks the same but sends nothing', res.status === 200 && limited.state.sent.length === 1, String(limited.state.sent.length));
res = await postLimited({ email:'nobody-here@test.com' });
check('a third request is still allowed', res.status === 200);
res = await postLimited({ email:'nobody-here@test.com' });
check('too many requests from one connection are slowed down', res.status === 429, String(res.status));
await limited.close();

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
