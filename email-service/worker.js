// Copyright (c) 2026 Triumph Enterprise. All rights reserved. See LICENSE.
// Ledger's email service (a Cloudflare Worker): sends the password reset, "confirm your
// email" and change-of-email emails from Ledger's Gmail, in Ledger's own words, with links that open Ledger's own page.
// Firebase still creates the one-time codes; it just no longer writes or sends the emails.
// Deploy steps are in README.md. The two keys are Cloudflare secrets, never in this file.
import { openMail } from './smtp.js';

const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MAX_BODY = 8192;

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
async function withMail(env, fill, later){
  const connect = env.SMTP_CONNECT || (await import('cloudflare:sockets')).connect; // (the tests bring their own)
  const mail = openMail(connect, { host: 'smtp.gmail.com', port: 465, user: env.SENDER_EMAIL, password: env.GMAIL_APP_PASSWORD || '' });
  const send = (to, subject, html, text) => mail.send({ fromName: env.SENDER_NAME, from: env.SENDER_EMAIL, to, subject, html, text });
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
    if(!['/reset', '/verify', '/change-email'].includes(path)) return reply(404, { error:'not_found' });

    const raw = await request.text();
    if(raw.length > MAX_BODY) return reply(413, { error:'too_large' });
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
