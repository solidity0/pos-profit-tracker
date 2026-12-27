// Copyright (c) 2026 Triumph Enterprise. All rights reserved. See LICENSE.
// Sends emails through a mail server (Gmail) over an encrypted connection. Just enough SMTP
// for that: sign in, then one sender, one recipient and one message at a time.
const ADDRESS_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/; // nothing that could add a command or a header
const TIMEOUT_MS = 8000; // the app waits 10 seconds

const b64 = (text) => { let s = ''; for(const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s); };
const lines76 = (s) => s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const headerText = (s) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`;

// attachment: { name, type, base64 }, the base64 already in lines of 76.
export function buildMessage({ fromName, from, to, subject, html, text, attachment, date = new Date() }){
  const id = crypto.randomUUID(), boundary = 'ledger-' + id;
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', lines76(b64(body))];
  const body = [...part('text/plain', text), ...part('text/html', html), `--${boundary}--`, ''];
  const outer = 'ledger-file-' + id;
  const content = !attachment ? [`Content-Type: multipart/alternative; boundary="${boundary}"`, '', ...body]
    : [`Content-Type: multipart/mixed; boundary="${outer}"`, '', `--${outer}`, `Content-Type: multipart/alternative; boundary="${boundary}"`, '', ...body,
      `--${outer}`, `Content-Type: ${attachment.type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${attachment.name.replace(/[^A-Za-z0-9._-]/g, '')}"`, '', attachment.base64, `--${outer}--`, ''];
  return [
    `From: "${headerText(fromName).replace(/["\\\r\n]/g, '')}" <${from}>`, `Reply-To: <${from}>`, `To: <${to}>`,
    `Subject: ${headerText(subject.replace(/[\r\n]+/g, ' '))}`, `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id}@${from.split('@')[1]}>`, 'MIME-Version: 1.0', ...content
  ].join('\r\n');
}

// Connects and signs in straight away, so that can happen while the email is still being prepared.
// send() throws unless the server has taken the message. Errors carry the step and the server's
// number only, never an address, the password or what the server said.
export function openMail(connect, { host, port, user, password, timeout = TIMEOUT_MS }){
  const socket = connect({ hostname: host, port }, { secureTransport: 'on', allowHalfOpen: false });
  if(socket.closed && socket.closed.catch) socket.closed.catch(()=>{});
  const reader = socket.readable.getReader(), writer = socket.writable.getWriter();
  const decoder = new TextDecoder(), encoder = new TextEncoder();
  let buffer = '', deadline = Date.now() + timeout;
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
  const write = (text) => writer.write(encoder.encode(text + '\r\n'));
  const signedIn = (async ()=>{
    await reply('greeting', '220');
    await write('EHLO ledger-email');
    await reply('hello', '250');
    await write('AUTH PLAIN ' + b64(`\0${user}\0${password.replace(/\s+/g, '')}`)); // Google shows it with spaces
    await reply('sign-in', '235');
  })();
  signedIn.catch(()=>{}); // send() reports it
  const deliver = async (mail) => {
    await signedIn;
    // Sent together to save two trips to the server, which answers each in turn.
    await write(`MAIL FROM:<${mail.from}>\r\nRCPT TO:<${mail.to}>\r\nDATA`);
    await reply('sender', '250');
    await reply('recipient', '250');
    await reply('data', '354');
    await write(buildMessage(mail).replace(/^\./gm, '..') + '.');
    await reply('message', '250');
  };
  return {
    async send(mail){
      if(!ADDRESS_RE.test(mail.to) || !ADDRESS_RE.test(mail.from)) throw new Error('smtp address');
      let timer;
      // The first email's time runs from the connection being opened, any later one's from here.
      const left = (deadline || Date.now() + timeout) - Date.now();
      deadline = 0;
      try{
        await Promise.race([deliver(mail), new Promise((_, no)=>{ timer = setTimeout(()=> no(new Error('smtp timeout')), Math.max(0, left)); })]);
      }finally{ clearTimeout(timer); }
    },
    close(){
      writer.write(encoder.encode('QUIT\r\n')).catch(()=>{});
      try{ Promise.resolve(socket.close()).catch(()=>{}); }catch(e){}
    }
  };
}
