// Helpers for talking to the local Firebase emulators (started by run.sh).
const PROJECT = 'ledger-3c7f0';
// run.sh gives each suite its own ports, so they can run side by side.
const WEB_PORT = process.env.WEB_PORT || 8000, AUTH_PORT = process.env.AUTH_PORT || 9099, DB_PORT = Number(process.env.DB_PORT || 8080);
const AUTH = `http://127.0.0.1:${AUTH_PORT}`;
const DB = `http://127.0.0.1:${DB_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;
// The app only knows the usual emulator ports; point the copy a test loads at this suite's.
// The PDF library comes from node_modules, and the fonts are left out, so a slow connection can't hold up a page.
const JSPDF = require('path').join(__dirname, 'node_modules/jspdf/dist/jspdf.umd.min.js');
function usePorts(context){
  const code = require('fs').readFileSync(require('path').join(__dirname, '../app.js'), 'utf8')
    .replace("'http://127.0.0.1:9099'", `'${AUTH}'`).replace("'http://127.0.0.1:9099'", `'${AUTH}'`).replace("'http://127.0.0.1:9099'", `'${AUTH}'`)
    .replace("'127.0.0.1', 8080", `'127.0.0.1', ${DB_PORT}`);
  return Promise.all([context.route('https://fonts.googleapis.com/**', r => r.abort()), context.route('https://cdnjs.cloudflare.com/ajax/libs/jspdf/**', r => r.fulfill({ path: JSPDF, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } })), context.route(/\/app\.js(\?|$)/, r => r.fulfill({ body: code, contentType: 'text/javascript' }))]);
}
const ADMIN = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };

// Wipe every document and login, then create the given logins: [{ uid, email, verified? }].
async function reset(accounts = []){
  await fetch(`${DB}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  for(const a of accounts){
    await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, { method: 'POST', headers: ADMIN,
      body: JSON.stringify({ localId: a.uid, email: a.email, password: a.password || 'secret123', emailVerified: !!a.verified }) });
  }
}

// Write a document with admin rights (bypassing the rules), in Firestore REST format.
function adminWrite(path, fields){
  return fetch(`${DB}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields }) });
}

// Change one field and leave the rest of the document as it is, e.g. adminPatch(path, 'closing.takenOut', { integerValue: '1000' }).
function adminPatch(path, field, value){
  const fields = field.split('.').reduceRight((v, k, i) => i ? { mapValue: { fields: { [k]: v } } } : { [k]: v }, value);
  return fetch(`${DB}/v1/projects/${PROJECT}/databases/(default)/documents/${path}?updateMask.fieldPaths=${field}`, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields }) });
}

// Open the "confirm your email" link the emulator would have emailed to this address.
async function verifyEmail(email){
  const { oobCodes = [] } = await (await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`)).json();
  const code = oobCodes.filter(c => c.email === email && c.requestType === 'VERIFY_EMAIL').pop();
  if(!code) return false;
  return (await fetch(code.oobLink)).ok;
}

// The accounts the browser tests use.
const TEST_ACCOUNTS = [
  { uid: '0xxeZTLlaAeTzTgpezc58hwDxXp2', email: 'owner@test.com' },   // the original owner and platform admin
  { uid: 'LDtRV9smFfdcudaBjiWixXyyg9A2', email: 'staff@test.com' },   // their salesperson
  { uid: 'strangerUid000000000000000001', email: 'stranger@test.com' } // a login with no business
];

module.exports = { PROJECT, AUTH, DB, WEB, DB_PORT, usePorts, ADMIN, reset, adminWrite, adminPatch, verifyEmail, TEST_ACCOUNTS };
