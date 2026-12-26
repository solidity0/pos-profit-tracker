// Copyright (c) 2026 Triumph Enterprise. All rights reserved. See LICENSE.
// Sends one email through a mail server (Gmail) over an encrypted connection. Just enough
// SMTP for that: sign in, one sender, one recipient, one message.
const ADDRESS_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/; // nothing that could add a command or a header
const TIMEOUT_MS = 8000; // the app waits 10 seconds

const b64 = (text) => { let s = ''; for(const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s); };
const lines76 = (s) => s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const headerText = (s) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`;

export function buildMessage({ fromName, from, to, subject, html, text, date = new Date() }){
  const id = crypto.randomUUID(), boundary = 'ledger-' + id;
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', lines76(b64(body))];
  return [
    `From: "${headerText(fromName).replace(/["\\\r\n]/g, '')}" <${from}>`, `Reply-To: <${from}>`, `To: <${to}>`,
    `Subject: ${headerText(subject.replace(/[\r\n]+/g, ' '))}`, `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id}@${from.split('@')[1]}>`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    ...part('text/plain', text), ...part('text/html', html), `--${boundary}--`, ''
  ].join('\r\n');
}

// Throws unless the server has taken the message. Errors carry the step and the server's
// number only, never an address, the password or what the server said.
export async function sendMail(connect, { host, port, user, password, ...mail }){
  if(!ADDRESS_RE.test(mail.to) || !ADDRESS_RE.test(mail.from)) throw new Error('smtp address');
  const socket = connect({ hostname: host, port }, { secureTransport: 'on', allowHalfOpen: false });
  if(socket.closed && socket.closed.catch) socket.closed.catch(()=>{});
  const reader = socket.readable.getReader(), writer = socket.writable.getWriter();
  const decoder = new TextDecoder(), encoder = new TextEncoder();
  let buffer = '';
  // A reply can take several lines: "250-..." until the last one, "250 ...".
  const reply = async (step, want) => {
    for(;;){
      const end = buffer.match(/^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\r?\n/);
      if(end){
        buffer = buffer.slice(end[0].length);
        if(end[1] !== want) throw new Error(`smtp ${step} ${end[1]}`);
        return;
      }
      const { value, done } = await reader.read();
      if(done) throw new Error(`smtp ${step} closed`);
      buffer += decoder.decode(value, { stream: true });
      if(buffer.length > 65536) throw new Error(`smtp ${step} too long`);
    }
  };
  const say = async (step, line, want) => { await writer.write(encoder.encode(line + '\r\n')); await reply(step, want); };
  let timer;
  const talk = async () => {
    await reply('greeting', '220');
    await say('hello', 'EHLO ledger-email', '250');
    await say('sign-in', 'AUTH PLAIN ' + b64(`\0${user}\0${password.replace(/\s+/g, '')}`), '235'); // Google shows it with spaces
    await say('sender', `MAIL FROM:<${mail.from}>`, '250');
    await say('recipient', `RCPT TO:<${mail.to}>`, '250');
    await say('data', 'DATA', '354');
    await say('message', buildMessage(mail).replace(/^\./gm, '..') + '.', '250');
  };
  try{
    await Promise.race([talk(), new Promise((_, no)=>{ timer = setTimeout(()=> no(new Error('smtp timeout')), TIMEOUT_MS); })]);
    writer.write(encoder.encode('QUIT\r\n')).catch(()=>{});
  }finally{
    clearTimeout(timer);
    try{ Promise.resolve(socket.close()).catch(()=>{}); }catch(e){}
  }
}
