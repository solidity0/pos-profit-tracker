// Runs the real email service (../email-service/worker.js) in Node for the tests. Firebase is
// the local emulator; Google's token endpoint and Gmail's mail server are stand-ins that record what they got.
import http from 'node:http';
import net from 'node:net';
import { Duplex } from 'node:stream';
import { generateKeyPairSync, verify, createECDH, hkdfSync, createDecipheriv, randomBytes } from 'node:crypto';
import emu from './emulator.cjs';
import worker from '../email-service/worker.js';

export const APP_ORIGIN = emu.WEB;

function limiter(limit){
  const seen = {};
  return { limit: async ({ key }) => { seen[key] = (seen[key] || 0) + 1; return { success: seen[key] <= limit }; } };
}

// A small mail server. state.smtp decides how it behaves: 'ok', or the step it refuses at.
function mailServer(state){
  return net.createServer(sock =>{
    let buf = '', inData = false, mail = {};
    // state.delay stands in for the distance to the server.
    const say = t => state.delay ? setTimeout(()=> sock.write(t + '\r\n'), state.delay) : sock.write(t + '\r\n');
    sock.on('error', ()=>{});
    if(state.smtp === 'silent') return;
    // In two pieces, as a network can deliver it.
    sock.write('220 test'); setTimeout(()=> say(' ready'), 10);
    sock.on('data', d =>{
      buf += d.toString('latin1');
      for(;;){
        const end = buf.indexOf(inData ? '\r\n.\r\n' : '\r\n');
        if(end < 0) return;
        const got = buf.slice(0, end); buf = buf.slice(end + (inData ? 5 : 2));
        if(inData){ inData = false; if(state.smtp === 'message') say('550 5.7.1 blocked'); else { state.sent.push({ ...mail, ...parseMail(got) }); say('250 2.0.0 OK'); } mail = {}; continue; }
        state.commands.push(got);
        if(/^EHLO/.test(got)) say('250-test at your service\r\n250-AUTH LOGIN PLAIN\r\n250 SMTPUTF8');
        else if(/^AUTH PLAIN /.test(got)){ const [, user, pass] = Buffer.from(got.slice(11), 'base64').toString().split('\0'); mail.auth = { user, pass }; say(state.smtp === 'sign-in' ? '535 5.7.8 not accepted for secret@test.com' : '235 2.7.0 Accepted'); }
        else if(/^MAIL FROM/.test(got)){ mail.envelopeFrom = got; say('250 OK'); }
        else if(/^RCPT TO/.test(got)){ mail.envelopeTo = got; say(state.smtp === 'recipient' ? '550 5.1.1 no such user' : '250 OK'); }
        else if(got === 'DATA'){ inData = true; say('354 go ahead'); }
        else if(got === 'QUIT'){ say('221 bye'); sock.end(); }
        else say('502 what');
      }
    });
  });
}
function parseMail(raw){
  // With a file attached, the message itself is the first part and the file the second.
  const mixed = raw.match(/^Content-Type: multipart\/mixed; boundary="([^"]+)"/m);
  if(mixed){
    const [head, first, file] = raw.split('--' + mixed[1]), top = head.slice(0, head.indexOf('Content-Type:')), cut = file.indexOf('\r\n\r\n');
    return { ...parseMail(top + first.trimStart()), raw, attachment: { name: file.match(/filename="([^"]+)"/)[1], text: Buffer.from(file.slice(cut + 4), 'base64').toString() } };
  }
  const cut = raw.indexOf('\r\n\r\n'), headers = {};
  raw.slice(0, cut).split('\r\n').forEach(l =>{ const i = l.indexOf(': '); headers[l.slice(0, i).toLowerCase()] = l.slice(i + 2); });
  const parts = raw.slice(cut).split('--' + headers['content-type'].match(/boundary="([^"]+)"/)[1]).slice(1, 3)
    .map(p => Buffer.from(p.slice(p.indexOf('\r\n\r\n') + 4), 'base64').toString());
  const from = headers.from.match(/^"([^"]*)" <([^>]+)>$/), bare = h => h.replace(/[<>]/g, '');
  return { headers, raw, sender: { name: from[1], email: from[2] }, replyTo: { email: bare(headers['reply-to']) }, to: [{ email: bare(headers.to) }],
    subject: headers.subject, textContent: parts[0], htmlContent: parts[1] };
}

// A phone signed up for alerts: read() opens one the way a browser does (RFC 8291).
export function testPhone(endpoint = 'https://web.push.apple.com/test-phone'){
  const me = createECDH('prime256v1'), pub = me.generateKeys(), auth = randomBytes(16);
  return { sub: { endpoint, p256dh: pub.toString('base64url'), auth: auth.toString('base64url') }, read(body){
    const b = Buffer.from(body), salt = b.subarray(0, 16), n = b[20], theirs = b.subarray(21, 21 + n), sealed = b.subarray(21 + n);
    const ikm = Buffer.from(hkdfSync('sha256', me.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), pub, theirs]), 32));
    const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16)), iv = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
    const d = createDecipheriv('aes-128-gcm', key, iv); d.setAuthTag(sealed.subarray(-16));
    const open = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
    return JSON.parse(open.subarray(0, open.lastIndexOf(2)).toString());
  } };
}
export async function startEmailService({ port = 0, ipLimit = null, addressLimit = null } = {}){
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const alertKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = alertKey.privateKey.export({ format: 'jwk' });
  const state = { sent: [], pushes: [], tokenRequests: [], commands: [], connects: [], smtp: 'ok', delay: 0, publicKey };
  let base = '';
  const env = {
    APP_URL: `${APP_ORIGIN}/index.html?emulator=1`, APP_ORIGIN, PROJECT_ID: 'ledger-3c7f0', WEB_API_KEY: 'test',
    SENDER_NAME: 'Ledger', SENDER_EMAIL: 'sender@test.com', GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
    PUSH_KEY: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url'), PUSH_PRIVATE_KEY: jwk.d,
    PUSH_FETCH: async (url, o) =>{
      const [, t, k] = o.headers.Authorization.match(/^vapid t=(.+), k=(.+)$/), [h, c, sig] = t.split('.');
      state.pushes.push({ url, headers: o.headers, body: o.body, k, claims: JSON.parse(Buffer.from(c, 'base64url')), signed: verify('sha256', Buffer.from(`${h}.${c}`), { key: alertKey.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')) });
      return new Response(null, { status: /gone/.test(url) ? 410 : 201 });
    },
    IDENTITY_BASE: emu.AUTH + '/identitytoolkit.googleapis.com', FIRESTORE_BASE: emu.DB
  };
  if(ipLimit) env.IP_LIMIT = limiter(ipLimit);
  if(addressLimit) env.ADDRESS_LIMIT = limiter(addressLimit);

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    if(req.url.startsWith('/v1/turn/')){ state.relays = (state.relays || []).concat({ url: req.url, auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) }); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] }, { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp'], username: 'u', credential: 'c' }] })); }
    if(req.url === '/_token'){
      state.tokenRequests.push(new URLSearchParams(body.toString()));
      res.writeHead(200, { 'Content-Type':'application/json' });
      return res.end(JSON.stringify({ access_token:'owner', expires_in:3600 })); // the emulator's admin token
    }
    const request = new Request(`${base}${req.url}`, {
      method: req.method,
      headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'),
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : body
    });
    const reply = await worker.fetch(request, env);
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    res.end(await reply.text());
  });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const smtp = mailServer(state);
  await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve));
  // Stands in for Cloudflare's connect(): records where it was asked to go, and goes to the server above.
  env.SMTP_CONNECT = (address, options) =>{
    state.connects.push({ ...address, ...options });
    const sock = net.connect(smtp.address().port, '127.0.0.1'); sock.on('error', ()=>{});
    const { readable, writable } = Duplex.toWeb(sock);
    return { readable, writable, close: async ()=>{ sock.destroySoon(); } };
  };
  env.SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: 'ledger-test@test.iam.gserviceaccount.com', token_uri: `${base}/_token`,
    private_key: privateKey.export({ type:'pkcs8', format:'pem' })
  });
  return { url: base, state, env, close: () => new Promise(resolve => { smtp.close(); server.closeAllConnections(); server.close(resolve); }) };
}
