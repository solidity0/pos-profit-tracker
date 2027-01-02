import { initializeApp, getApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, doc, setDoc, getDoc, updateDoc, deleteDoc, deleteField, collection, getDocs, query, where, serverTimestamp, Timestamp, Bytes, writeBatch, setLogLevel } from 'firebase/firestore';
import emu from './emulator.cjs';
const T = () => ({ termsAcceptedAt: serverTimestamp(), termsVersion: '2026-10-27' });
setLogLevel('silent');
const cfg = { apiKey:'x', projectId:'ledger-3c7f0', authDomain:'x' };
const accounts = { A:'0xxeZTLlaAeTzTgpezc58hwDxXp2', SA:'LDtRV9smFfdcudaBjiWixXyyg9A2', B:'ownerBuid0000000000000000002', SB:'staffBuid0000000000000000003', X:'strangerUid000000000000000001' };
// B owns a business, so its email is confirmed; U signed up but never confirmed theirs.
accounts.U = 'unverifiedUid0000000000000004';
// C is a confirmed login with no business yet (for the sign-up block tests).
accounts.C = 'cleanOwnerUid000000000000005';
await emu.reset(Object.entries(accounts).map(([k, uid]) => ({ uid, email: k.toLowerCase()+'@mt.test', verified: k === 'B' || k === 'C' })));
async function as(k){ const app = initializeApp(cfg, k); const auth=getAuth(app); connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true}); const db=getFirestore(app); connectFirestoreEmulator(db,'127.0.0.1',8080); await signInWithEmailAndPassword(auth,k.toLowerCase()+'@mt.test','secret123'); return db; }
const db = { A: await as('A'), SA: await as('SA'), B: await as('B'), SB: await as('SB'), X: await as('X'), U: await as('U'), C: await as('C') };
const { A, SA, B, SB, X, U, C } = accounts;
let pass=0, fail=0;
async function expect(label, allow, fn){ let ok; try{ await fn(); ok=true; }catch(e){ ok=false; if(e.code!=='permission-denied') console.log('   (',e.code,e.message,')'); } const good=ok===allow; good?pass++:fail++; console.log(`${good?'PASS':'FAIL'}  ${allow?'allow':'deny '}  ${label}`); }
const tx = (by, extra={}) => ({ amount:1000, date:new Date().toISOString(), loggedBy:by, deleted:false, createdAt:serverTimestamp(), ...extra });
const biz = (o, ...p) => doc(db[o], 'businesses', ...p);

// legacy single-business data (seeded with admin access)
await fetch('http://127.0.0.1:8080/v1/projects/ledger-3c7f0/databases/(default)/documents/staff/'+SA,{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields:{name:{stringValue:'Chizoba'}}})});
await fetch('http://127.0.0.1:8080/v1/projects/ledger-3c7f0/databases/(default)/documents/transactions/legacy1',{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields:{loggedBy:{stringValue:SA},deleted:{booleanValue:false},amount:{integerValue:'5'}}})});

console.log('--- creating businesses');
await expect('B creates a business without accepting the terms', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B }));
await expect('B creates a business pre-marked not suspended', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, suspended:false, ...T() }));
await expect('B creates a business with a fake acceptance time', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, termsAcceptedAt: Timestamp.fromDate(new Date(0)), termsVersion:'x' }));
await expect('U creates a business without confirming their email', false, ()=>setDoc(biz('U', U), { name:'U Stores', ownerUid:U, ...T() }));
await expect('B creates its own business without marking it as waiting for approval', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, ...T() }));
await expect('B creates its own business pre-marked declined', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, approved:false, declined:false, ...T() }));
await expect('B creates its own business already approved', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, approved:true, ...T() }));
await expect('B creates its own business without a phone number', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, approved:false, ...T() }));
await expect('B creates its own business with a badly formatted phone number', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, approved:false, ownerPhone:'0803 123 4567', ...T() }));
await expect('B creates its own business pre-marked removed', false, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, approved:false, ownerPhone:'08031234567', removed:false, ...T() }));
await expect('B creates its own business (terms accepted, waiting for approval)', true, ()=>setDoc(biz('B', B), { name:'B Stores', ownerUid:B, ownerName:'Bee', ownerEmail:'b@mt.test', approved:false, ownerPhone:'08031234567', ...T() }));
console.log('--- waiting for approval');
await expect('waiting B reads its business doc (to show the message)', true, ()=>getDoc(biz('B', B)));
await expect('waiting B approves itself', false, ()=>updateDoc(biz('B', B), { approved:true }));
await expect('waiting B renames itself', false, ()=>updateDoc(biz('B', B), { name:'sneaky' }));
await expect('waiting B logs a transaction', false, ()=>setDoc(biz('B', B,'transactions','bw'), tx(B)));
await expect('waiting B reads transactions', false, ()=>getDocs(collection(db.B,'businesses',B,'transactions')));
await expect('waiting B changes settings', false, ()=>setDoc(biz('B', B,'settings','shop'), {json:'{}'}));
await expect('waiting B adds a salesperson', false, ()=>setDoc(biz('B', B,'staff','newUid'), {name:'n'}));
await expect('X approves B', false, ()=>updateDoc(biz('X', B), { approved:true }));
await expect('admin declines B', true, ()=>updateDoc(biz('A', B), { declined:true, declinedAt: serverTimestamp() }));
await expect('declined B clears the decline itself', false, ()=>updateDoc(biz('B', B), { declined:false }));
await expect('declined B logs a transaction', false, ()=>setDoc(biz('B', B,'transactions','bd'), tx(B)));
await expect('admin approves B after all', true, ()=>updateDoc(biz('A', B), { approved:true, approvedAt: serverTimestamp(), declined:false }));
await expect('approved B can\'t un-approve itself', false, ()=>updateDoc(biz('B', B), { approved:false }));
await expect('X creates a business under B\'s id', false, ()=>setDoc(biz('X', B), { name:'hijack', ownerUid:X, ...T() }));
await expect('X creates own business naming someone else owner', false, ()=>setDoc(biz('X', X), { name:'x', ownerUid:B, ...T() }));
await expect('X takes over B\'s business doc', false, ()=>updateDoc(biz('X', B), { name:'hijack' }));
await expect('B renames own business without recording when', false, ()=>updateDoc(biz('B', B), { name:'B Stores Ltd' }));
await expect('B renames own business', true, ()=>updateDoc(biz('B', B), { name:'B Stores Ltd', nameChangedAt: serverTimestamp() }));
await expect('B changes owner of own business', false, ()=>updateDoc(biz('B', B), { ownerUid:X }));

console.log('--- migration of the original ledger (A)');
await expect('A reads the old top-level ledger', true, ()=>getDocs(collection(db.A,'transactions')));
await expect('B reads the old top-level ledger', false, ()=>getDocs(collection(db.B,'transactions')));
await expect('A copies an old entry logged by its salesperson', true, ()=>setDoc(biz('A', A,'transactions','legacy1'), { loggedBy:SA, deleted:false, amount:5, createdAt: Timestamp.fromDate(new Date(Date.now()-86400e3)) }));
await expect('A (the admin, email not confirmed) creates business + links its salesperson in one batch', true, ()=>{ const b=writeBatch(db.A); b.set(doc(db.A,'businesses',A,'staff',SA),{name:'Chizoba'}); b.set(doc(db.A,'users',SA),{businessId:A, role:'staff'}); b.set(biz('A',A),{name:'Triumph',ownerUid:A, ...T()}); return b.commit(); });

console.log('--- B adds a salesperson');
await expect('B links SB to B (with staff entry)', true, ()=>{ const b=writeBatch(db.B); b.set(doc(db.B,'businesses',B,'staff',SB),{name:'Sam',active:true}); b.set(doc(db.B,'users',SB),{businessId:B, role:'staff'}); return b.commit(); });
await expect("B claims A's salesperson login", false, ()=>setDoc(doc(db.B,'users',SA),{businessId:B, role:'staff'}));
await expect('X (no business) links a login to itself', false, ()=>setDoc(doc(db.X,'users','someoneUid'),{businessId:X, role:'staff'}));
await expect('B links a login to another business', false, ()=>setDoc(doc(db.B,'users','someoneUid'),{businessId:A, role:'staff'}));
await expect('B links a login as owner role', false, ()=>setDoc(doc(db.B,'users','someoneUid2'),{businessId:B, role:'owner'}));
await expect('SB points itself at business A', false, ()=>setDoc(doc(db.SB,'users',SB),{businessId:A, role:'staff'}));
await expect('SB reads its own users entry', true, ()=>getDoc(doc(db.SB,'users',SB)));
await expect("A reads SB's users entry", false, ()=>getDoc(doc(db.A,'users',SB)));

console.log('--- separation between businesses');
await expect('SB logs in B', true, ()=>setDoc(biz('SB', B,'transactions','sb1'), tx(SB)));
await expect('SA logs in A', true, ()=>setDoc(biz('SA', A,'transactions','sa1'), tx(SA)));
await expect('A reads B transactions', false, ()=>getDocs(collection(db.A,'businesses',B,'transactions')));
await expect('B reads A transactions', false, ()=>getDocs(collection(db.B,'businesses',A,'transactions')));
await expect('SB reads A transactions', false, ()=>getDocs(collection(db.SB,'businesses',A,'transactions')));
await expect('SB writes into A', false, ()=>setDoc(biz('SB', A,'transactions','x1'), tx(SB)));
await expect('SA reads B settings', false, ()=>getDoc(biz('SA', B,'settings','shop')));
await expect('SA adds itself to B staff', false, ()=>setDoc(biz('SA', B,'staff',SA), {name:'me'}));
await expect('X reads B business', false, ()=>getDoc(biz('X', B)));
await expect('B reads own transactions', true, ()=>getDocs(collection(db.B,'businesses',B,'transactions')));
await setDoc(biz('B', B,'transactions','b1'), tx(B));
await expect("SB lists its own entries", true, ()=>getDocs(query(collection(db.SB,'businesses',B,'transactions'), where('loggedBy','==',SB))));
await expect("SB lists all of B's entries (for the log)", true, ()=>getDocs(collection(db.SB,'businesses',B,'transactions')));
await expect("SB reads the owner's entry (for the log)", true, ()=>getDoc(biz('SB', B,'transactions','b1')));
await expect("SB lists the owner's entries (for the log)", true, ()=>getDocs(query(collection(db.SB,'businesses',B,'transactions'), where('loggedBy','==',B))));
await expect("SB reads its own entry", true, ()=>getDoc(biz('SB', B,'transactions','sb1')));

console.log('--- salesperson limits inside B');
await expect('SB logs as owner B', false, ()=>setDoc(biz('SB', B,'transactions','sb2'), tx(B)));
await expect('SB backdates createdAt', false, ()=>setDoc(biz('SB', B,'transactions','sb3'), tx(SB,{createdAt: Timestamp.fromDate(new Date(0))})));
await expect('SB edits an amount', false, ()=>updateDoc(biz('SB', B,'transactions','sb1'), {amount:1}));
await expect('SB hard-deletes', false, ()=>deleteDoc(biz('SB', B,'transactions','sb1')));
await expect('SB soft-deletes own entry', true, ()=>updateDoc(biz('SB', B,'transactions','sb1'), {deleted:true, deletedBy:SB, deletedAt:serverTimestamp()}));
await expect('SB writes B settings', false, ()=>setDoc(biz('SB', B,'settings','shop'), {json:'{}'}));
await expect('SB re-activates itself', false, ()=>updateDoc(biz('SB', B,'staff',SB), {active:true}));
await expect('B removes SB', true, ()=>updateDoc(biz('B', B,'staff',SB), {active:false}));
await expect('removed SB reads B', false, ()=>getDocs(collection(db.SB,'businesses',B,'transactions')));
await expect('removed SB logs in B', false, ()=>setDoc(biz('SB', B,'transactions','sb9'), tx(SB)));
await expect("A deletes B's salesperson link", false, ()=>deleteDoc(doc(db.A,'users',SB)));
await expect('B deletes SB users link (permanent removal)', true, ()=>deleteDoc(doc(db.B,'users',SB)));
console.log('--- platform admin (A) and suspension');
await expect('admin lists all businesses', true, ()=>getDocs(collection(db.A,'businesses')));
await expect('a non-admin owner lists all businesses', false, ()=>getDocs(collection(db.B,'businesses')));
await expect("admin reads B's team (who runs it)", true, ()=>getDocs(collection(db.A,'businesses',B,'staff')));
await expect("admin reads B's transactions", false, ()=>getDocs(collection(db.A,'businesses',B,'transactions')));
await expect("admin renames B", false, ()=>updateDoc(biz('A', B), { name:'renamed' }));
await expect('B suspends someone else', false, ()=>updateDoc(biz('B', A), { suspended:true }));
await expect('admin suspends B', true, ()=>updateDoc(biz('A', B), { suspended:true, suspendedAt: serverTimestamp() }));
await expect('suspended B still reads its business doc (to show the message)', true, ()=>getDoc(biz('B', B)));
await expect('suspended B reads its transactions', false, ()=>getDocs(collection(db.B,'businesses',B,'transactions')));
await expect('suspended B logs a transaction', false, ()=>setDoc(biz('B', B,'transactions','b9'), tx(B)));
await expect('suspended B changes settings', false, ()=>setDoc(biz('B', B,'settings','shop'), {json:'{}'}));
await expect('suspended B adds a salesperson', false, ()=>setDoc(biz('B', B,'staff','newUid'), {name:'n'}));
await expect('suspended B lifts its own suspension', false, ()=>updateDoc(biz('B', B), { suspended:false }));
await expect('suspended B renames itself', false, ()=>updateDoc(biz('B', B), { name:'sneaky' }));
await expect('admin restores B', true, ()=>updateDoc(biz('A', B), { suspended:false, suspendedAt:null }));
await expect('restored B reads its transactions again', true, ()=>getDocs(collection(db.B,'businesses',B,'transactions')));
// Sets fields straight in the database (as if time had passed), bypassing the rules.
const DOCS = 'http://127.0.0.1:8080/v1/projects/ledger-3c7f0/databases/(default)/documents/';
const daysAgo = n => new Date(Date.now() - n*86400e3).toISOString();
async function backdate(path, fields){
  const mask = Object.keys(fields).map(f => 'updateMask.fieldPaths=' + f).join('&');
  const body = { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { timestampValue: v }])) };
  const r = await fetch(DOCS + path + '?' + mask, { method:'PATCH', headers:{ Authorization:'Bearer owner', 'Content-Type':'application/json' }, body: JSON.stringify(body) });
  if(!r.ok) throw new Error('backdate failed ' + r.status);
}

console.log('--- delete window (staff: the day logged, within 2 hours; owner: within 24 hours)');
{
  const minsAgo = m => new Date(Date.now() - m*60e3).toISOString();
  // Minutes since midnight in Nigeria (UTC+1): an entry only counts as "today" after it.
  const watMins = Math.floor(((Date.now() + 3600e3) % 86400e3) / 60e3);
  const yesterdayLate = new Date(Date.now() - (watMins + 5)*60e3).toISOString(); // 23:55 yesterday, Nigerian time
  const seed = async (id, by, createdAt) => { await setDoc(biz('A', A,'transactions',id), tx(by)); if(createdAt) await backdate(`businesses/${A}/transactions/${id}`, { createdAt }); };
  const softDel = (who, id) => ()=>updateDoc(biz(who, A,'transactions',id), {deleted:true, deletedBy:accounts[who], deletedAt:serverTimestamp()});
  await seed('w1', SA); await expect('staff deletes their own entry just logged', true, softDel('SA','w1'));
  await seed('w2', SA, minsAgo(125)); await expect('staff deletes their own entry after 2 hours', false, softDel('SA','w2'));
  await seed('w3', A); await expect("staff deletes the owner's entry", false, softDel('SA','w3'));
  await seed('w4', SA, yesterdayLate); await expect("staff deletes their own entry from yesterday", false, softDel('SA','w4'));
  await seed('w5', SA); await expect("owner deletes a staff entry just logged", true, softDel('A','w5'));
  await seed('w6', SA, minsAgo(24*60 + 5)); await expect('owner deletes an entry after 24 hours', false, softDel('A','w6'));
  await seed('w7', A, yesterdayLate); await expect("owner deletes an entry from yesterday (under 24 hours ago)", true, softDel('A','w7'));
  await seed('w8', SA, minsAgo(23*60)); await expect('owner deletes an entry 23 hours old', true, softDel('A','w8'));
  await seed('w9', SA, minsAgo(24*60 + 5));
  await expect("owner moves an old entry's logged time to delete it", false, ()=>updateDoc(biz('A', A,'transactions','w6'), {createdAt: serverTimestamp(), deleted:true, deletedBy:A, deletedAt:serverTimestamp()}));
  await expect("owner moves an old entry's logged time", false, ()=>updateDoc(biz('A', A,'transactions','w6'), {createdAt: serverTimestamp()}));
  await expect('owner hard-deletes an old entry', false, ()=>deleteDoc(biz('A', A,'transactions','w6')));
  await expect('owner hard-deletes an entry just logged', true, ()=>deleteDoc(biz('A', A,'transactions','w3')));
  await expect('Clear in one go including an old entry is refused', false, ()=>{ const bt = writeBatch(db.A); ['w6','w9'].forEach(id => bt.update(biz('A', A,'transactions',id), {deleted:true, deletedBy:A, deletedAt:serverTimestamp()})); return bt.commit(); });
  await backdate(`businesses/${A}/transactions/w1`, { createdAt: minsAgo(25*60) });
  await expect('owner restores an older deleted entry', true, ()=>updateDoc(biz('A', A,'transactions','w1'), {deleted:false, deletedAt:null, deletedBy:null}));
  await expect('...but cannot delete it again', false, softDel('A','w1'));
}

console.log('--- activity (everyone notes their own; only the owner reads; nobody edits or removes)');
{
  const act = (who, id) => doc(db[who], 'businesses', A, 'activity', id);
  const ev = (uid, type, extra={}) => ({ type, uid, at: serverTimestamp(), ...extra });
  await expect('staff notes their own sign-in', true, ()=>setDoc(act('SA','a1'), ev(SA, 'login')));
  await expect('staff notes a delete with its details', true, ()=>setDoc(act('SA','a2'), ev(SA, 'delete', { detail:'Transfer ₦12,000 · Moniepoint' })));
  await expect('staff notes a sign-in as someone else', false, ()=>setDoc(act('SA','a3'), ev(A, 'login')));
  await expect('staff backdates an entry', false, ()=>setDoc(act('SA','a4'), { type:'login', uid:SA, at: Timestamp.fromDate(new Date(Date.now() - 86400e3)) }));
  await expect('staff notes a team change (owner only)', false, ()=>setDoc(act('SA','a5'), ev(SA, 'staff_added', { detail:'x' })));
  await expect('staff notes a download', true, ()=>setDoc(act('SA','b1'), ev(SA, 'export', { detail:'Spreadsheet' })));
  for(const type of ['settings', 'profile', 'staff_changed']){
    await expect(`staff notes a ${type} change (owner only)`, false, ()=>setDoc(act('SA','b2'), ev(SA, type, { detail:'x' })));
    await expect(`owner notes a ${type} change`, true, ()=>setDoc(act('A','b-' + type), ev(A, type, { detail:'x' })));
  }
  await expect('staff sends the owner a question the mind could not answer', true, ()=>setDoc(act('SA','q1'), ev(SA, 'asked', { detail:'Where is the spare paper roll?' })));
  await expect('...but not in someone else\'s name', false, ()=>setDoc(act('SA','q2'), ev(A, 'asked', { detail:'x' })));
  await expect('...nor one that is too long', false, ()=>setDoc(act('SA','q3'), ev(SA, 'asked', { detail:'x'.repeat(201) })));
  await expect('staff notes an unknown kind of event', false, ()=>setDoc(act('SA','a6'), ev(SA, 'anything')));
  await expect('staff adds extra fields', false, ()=>setDoc(act('SA','a7'), ev(SA, 'login', { note:'hi' })));
  await expect('staff adds an over-long detail', false, ()=>setDoc(act('SA','a8'), ev(SA, 'delete', { detail:'x'.repeat(201) })));
  await expect('staff reads the activity', false, ()=>getDocs(collection(db.SA,'businesses',A,'activity')));
  await expect('owner notes a team change', true, ()=>setDoc(act('A','a9'), ev(A, 'staff_removed', { detail:'Test Staff' })));
  await expect('owner reads the activity', true, ()=>getDocs(collection(db.A,'businesses',A,'activity')));
  await expect('owner edits an activity entry', false, ()=>updateDoc(act('A','a1'), { type:'logout' }));
  await expect('owner removes an activity entry', false, ()=>deleteDoc(act('A','a2')));
  await expect('staff removes their own activity entry', false, ()=>deleteDoc(act('SA','a1')));
  await expect('a stranger notes activity in A', false, ()=>setDoc(doc(db.X,'businesses',A,'activity','x1'), ev(X, 'login')));
  await expect("another owner reads A's activity", false, ()=>getDocs(collection(db.B,'businesses',A,'activity')));
}

console.log('--- notes (the team leaves them for whoever takes over; nobody rewords one)');
{
  const at = (who, id, biz=A) => doc(db[who], 'businesses', biz, 'notes', id), note = (by, extra={}) => ({ text:'Change is finished', by, at:serverTimestamp(), to:null, about:null, seen:{}, done:false, ...extra });
  await expect('staff leaves a note', true, ()=>setDoc(at('SA','n1'), note(SA)));
  await expect('staff leaves a note as someone else', false, ()=>setDoc(at('SA','n2'), note(A)));
  await expect('staff leaves one with a time of their own', false, ()=>setDoc(at('SA','n2'), note(SA, { at:new Date(0) })));
  await expect('staff leaves an empty one', false, ()=>setDoc(at('SA','n2'), note(SA, { text:'' })));
  await expect('staff leaves a very long one', false, ()=>setDoc(at('SA','n2'), note(SA, { text:'x'.repeat(601) })));
  await expect('staff leaves one with something extra', false, ()=>setDoc(at('SA','n2'), note(SA, { x:1 })));
  await expect('staff leaves one already marked read', false, ()=>setDoc(at('SA','n2'), note(SA, { seen:{ [A]:1 } })));
  await expect('the owner leaves one', true, ()=>setDoc(at('A','n3'), note(A, { to:SA, about:'2026-12-27:opening' })));
  await expect('staff reads the notes', true, ()=>getDocs(collection(db.SA,'businesses',A,'notes')));
  await expect('staff marks one as read', true, ()=>updateDoc(at('SA','n3'), { [`seen.${SA}`]:serverTimestamp() }));
  await expect('staff marks one read for someone else', false, ()=>updateDoc(at('SA','n1'), { [`seen.${A}`]:serverTimestamp() }));
  await expect('staff rewords their own', false, ()=>updateDoc(at('SA','n1'), { text:'Something else' }));
  await expect("staff takes down the owner's", false, ()=>updateDoc(at('SA','n3'), { done:true }));
  await expect('staff takes down their own', true, ()=>updateDoc(at('SA','n1'), { done:true }));
  await expect('...and cannot put it back', false, ()=>updateDoc(at('SA','n1'), { done:false }));
  await expect("the owner takes down a staff member's", true, async()=>{ await setDoc(at('SA','n4'), note(SA)); await updateDoc(at('A','n4'), { done:true }); });
  await expect('staff deletes one', false, ()=>deleteDoc(at('SA','n1')));
  await expect("another owner reads A's notes", false, ()=>getDocs(collection(db.B,'businesses',A,'notes')));
  await expect("a stranger leaves one in A", false, ()=>setDoc(at('X','x1'), note(X)));
}

console.log('--- photos and files (the same people, the same time)');
{
  const at = (who, id, n=0, biz=A) => doc(db[who], 'businesses', biz, 'files', id, 'parts', String(n)), data = Bytes.fromUint8Array(new Uint8Array(3000)), one = (by, more={}) => ({ by, to:null, at:serverTimestamp(), data, ...more });
  const say = (who, id, by, file={}, more={}) => setDoc(doc(db[who],'businesses',A,'notes',id), { text:'Photo', by, at:serverTimestamp(), to:null, about:'msg:', seen:{}, done:false, file:{ k:'pic', n:'Photo.jpg', b:3000, p:1, w:800, h:600, ...file }, ...more });
  await expect('the owner sends a photo to staff', true, async()=>{ await say('A','f1',A,{},{ to:SA }); await setDoc(at('A','f1'), one(A,{ to:SA })); });
  await expect('staff opens it', true, ()=>getDoc(at('SA','f1')));
  await expect('staff sends a file in three pieces to the owner', true, async()=>{ await say('SA','f2',SA,{ k:'doc', n:'Statement.pdf', b:2500000, p:3 },{ to:A }); for(const n of [0,1,2]) await setDoc(at('SA','f2',n), one(SA,{ to:A })); });
  await expect('the owner opens one that is not theirs', false, async()=>{ await setDoc(at('SA','f3'), one(SA,{ to:'someoneElse' })); await getDoc(at('A','f3')); });
  await expect('one for everybody is opened by all', true, async()=>{ await setDoc(at('A','f4'), one(A)); await getDoc(at('SA','f4')); });
  await expect('a stranger opens one', false, ()=>getDoc(at('X','f4')));
  await expect('another owner opens one', false, ()=>getDoc(at('B','f4')));
  await expect('all of them are listed', false, ()=>getDocs(collection(db.SA,'businesses',A,'files','f4','parts')));
  await expect('one sent as somebody else', false, ()=>setDoc(at('SA','f5'), one(A)));
  await expect('one with a made-up time', false, ()=>setDoc(at('SA','f5'), one(SA,{ at:new Date(0) })));
  await expect('a seventh piece', false, ()=>setDoc(at('SA','f5',6), one(SA)));
  await expect('something more in it', false, ()=>setDoc(at('SA','f5'), one(SA,{ type:'text/html' })));
  await expect('a changed one', false, ()=>setDoc(at('A','f4'), one(A)));
  await expect('staff takes away one that is not theirs, before its time', false, ()=>deleteDoc(at('SA','f4')));
  await expect('its sender takes it back', true, ()=>deleteDoc(at('A','f4')));
  await expect('either of them stars it', true, ()=>updateDoc(doc(db.SA,'businesses',A,'notes','f1'), { [`keep.${SA}`]:true }));
  await expect('a file that says it is 50 MB', false, ()=>say('SA','f6',SA,{ b:50000000 }));
  await expect('a file of a kind that does not exist', false, ()=>say('SA','f6',SA,{ k:'app' }));
  await expect('a file with something else about it', false, ()=>say('SA','f6',SA,{ url:'https://example.com' }));
  const old = async (id, days, keep) =>{ const t = { timestampValue: new Date(Date.now() - days * 86400e3).toISOString() }, w = (c, f) => fetch(`http://127.0.0.1:8080/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${A}/${c}`, { method:'PATCH', headers:{ Authorization:'Bearer owner', 'Content-Type':'application/json' }, body: JSON.stringify({ fields:f }) });
    await w(`files/${id}/parts/0`, { by:{ stringValue:A }, to:{ stringValue:SA }, at:t }); await w(`notes/${id}`, { by:{ stringValue:A }, at:t, ...(keep ? { keep:{ mapValue:{ fields:{ [A]:{ booleanValue:true } } } } } : {}) }); };
  await old('g1', 31); await old('g2', 31, true); await old('g3', 91, true); await old('g4', 29);
  await expect('anyone on the team clears one after 30 days', true, ()=>deleteDoc(at('SA','g1')));
  await expect('...but not a starred one', false, ()=>deleteDoc(at('SA','g2')));
  await expect('...until 3 months', true, ()=>deleteDoc(at('SA','g3')));
  await expect('...nor one of 29 days', false, ()=>deleteDoc(at('SA','g4')));
  await expect('a stranger clears one', false, ()=>deleteDoc(at('X','g2')));
}

console.log('--- voice messages (only for the two, or the team; gone when their time is up)');
{
  const at = (who, id, biz=A) => doc(db[who], 'businesses', biz, 'voice', id), data = Bytes.fromUint8Array(new Uint8Array(3000)), snd = (by, more={}) => ({ by, to:null, at:serverTimestamp(), type:'audio/mp4', data, ...more });
  const say = (who, id, by, more={}) => setDoc(doc(db[who],'businesses',A,'notes',id), { text:'Voice message, 0:05', by, at:serverTimestamp(), to:null, about:'msg:', seen:{}, done:false, voice:{ s:5, w:'0123456789' }, ...more });
  await expect('the owner sends one to staff', true, async()=>{ await say('A','v1',A,{ to:SA }); await setDoc(at('A','v1'), snd(A,{ to:SA })); });
  await expect('staff opens it', true, ()=>getDoc(at('SA','v1')));
  await expect('staff sends one to the owner', true, async()=>{ await say('SA','v2',SA,{ to:A }); await setDoc(at('SA','v2'), snd(SA,{ to:A })); });
  await expect('the owner opens one that is not theirs', false, async()=>{ await setDoc(at('SA','v3'), snd(SA,{ to:'someoneElse' })); await getDoc(at('A','v3')); });
  await expect('one for everybody is opened by all', true, async()=>{ await setDoc(at('A','v4'), snd(A)); await getDoc(at('SA','v4')); });
  await expect('a stranger opens one', false, ()=>getDoc(at('X','v4')));
  await expect('another owner opens one', false, ()=>getDoc(at('B','v4')));
  await expect('one sent as somebody else', false, ()=>setDoc(at('SA','v5'), snd(A)));
  await expect('one with a made-up time', false, ()=>setDoc(at('SA','v5'), snd(SA,{ at:new Date(0) })));
  await expect('something that is not sound', false, ()=>setDoc(at('SA','v5'), snd(SA,{ type:'text/html' })));
  await expect('a changed one', false, ()=>updateDoc(at('A','v4'), { type:'audio/webm' }));
  await expect('staff takes away one that is not theirs, before its time', false, ()=>deleteDoc(at('SA','v4')));
  await expect('its sender takes it back', true, ()=>deleteDoc(at('A','v4')));
  await expect('either of them stars it', true, ()=>updateDoc(doc(db.SA,'businesses',A,'notes','v1'), { [`keep.${SA}`]:true }));
  await expect('...but not as the other', false, ()=>updateDoc(doc(db.SA,'businesses',A,'notes','v1'), { [`keep.${A}`]:true }));
  await expect('...and takes the star off again', true, ()=>updateDoc(doc(db.SA,'businesses',A,'notes','v1'), { [`keep.${SA}`]:deleteField() }));
  { const n3 = u => doc(db[u],'businesses',A,'notes','v1'), re = u => ({ SA, A })[u]; await expect('either of them reacts to a message', true, ()=>updateDoc(n3('SA'), { [`react.${SA}`]:'👍🏾' })); await expect('...the other one too', true, ()=>updateDoc(n3('A'), { [`react.${A}`]:'❤️' })); await expect('...and changes it', true, ()=>updateDoc(n3('A'), { [`react.${A}`]:'👨‍👩‍👧‍👦' })); await expect('...but not as someone else', false, ()=>updateDoc(n3('SA'), { [`react.${A}`]:'👎' })); await expect("...nor takes someone else's off", false, ()=>updateDoc(n3('SA'), { [`react.${A}`]:deleteField() })); await expect('...nor with a long text', false, ()=>updateDoc(n3('SA'), { [`react.${SA}`]:'x'.repeat(33) })); await expect('...nor with something that is not text', false, ()=>updateDoc(n3('SA'), { [`react.${SA}`]:5 })); await expect('...nor changing the words along with it', false, ()=>updateDoc(n3('SA'), { [`react.${SA}`]:'👍', text:'changed' })); await expect('...and takes their own off', true, ()=>updateDoc(n3('SA'), { [`react.${SA}`]:deleteField() })); await expect('a stranger reacts', false, ()=>updateDoc(n3('X'), { [`react.${X}`]:'👍' })); }
  await expect('a star on a message that is not voice', false, ()=>updateDoc(doc(db.SA,'businesses',A,'notes','n3'), { [`keep.${SA}`]:true }));
  await expect('a voice message that says it is an hour long', false, ()=>say('SA','v6',SA,{ voice:{ s:3600, w:'0' } }));
  const old = async (id, days, keep) =>{ const t = { timestampValue: new Date(Date.now() - days * 86400e3).toISOString() }, w = (c, f) => fetch(`http://127.0.0.1:8080/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${A}/${c}/${id}`, { method:'PATCH', headers:{ Authorization:'Bearer owner', 'Content-Type':'application/json' }, body: JSON.stringify({ fields:f }) });
    await w('voice', { by:{ stringValue:A }, to:{ stringValue:SA }, at:t }); await w('notes', { by:{ stringValue:A }, at:t, ...(keep ? { keep:{ mapValue:{ fields:{ [A]:{ booleanValue:true } } } } } : {}) }); };
  await old('o1', 31); await old('o2', 31, true); await old('o3', 91, true); await old('o4', 29);
  await expect('anyone on the team clears one after 30 days', true, ()=>deleteDoc(at('SA','o1')));
  await expect('...but not a starred one', false, ()=>deleteDoc(at('SA','o2')));
  await expect('...until 3 months', true, ()=>deleteDoc(at('SA','o3')));
  await expect('...nor one of 29 days', false, ()=>deleteDoc(at('SA','o4')));
  await expect('a stranger clears one', false, ()=>deleteDoc(at('X','o2')));
}

console.log('--- calls (only the people on one see it)');
{
  const at = (who, id, biz=A) => doc(db[who], 'businesses', biz, 'calls', id), call = (by, who, more={}) => ({ by, name:'Boss', who, all:false, st:{ [by]:'in:dev' }, at:serverTimestamp(), end:null, ...more }), Z = 'anotherStaff';
  const link = (who, id, a, b, more={}) => setDoc(doc(db[who],'businesses',A,'calls',id,'links',a+'_'+b), { who:[a,b], offer:'v=0', n:1, answer:'', an:0, ...more }), [L, H] = [A, SA].sort();
  await expect('the owner calls staff', true, ()=>setDoc(at('A','c1'), call(A,[A,SA])));
  await expect('staff sees who is calling', true, ()=>getDocs(query(collection(db.SA,'businesses',A,'calls'), where('who','array-contains',SA))));
  await expect('staff looks at every call', false, ()=>getDocs(collection(db.SA,'businesses',A,'calls')));
  await expect('staff answers', true, ()=>updateDoc(at('SA','c1'), { [`st.${SA}`]:'in:dev2' }));
  await expect('staff answers for the owner', false, ()=>updateDoc(at('SA','c1'), { [`st.${A}`]:'left' }));
  await expect('staff adds someone', false, ()=>updateDoc(at('SA','c1'), { who:[A,SA,Z] }));
  await expect('one side offers', true, ()=>link('A','c1',L,H));
  await expect('...the other answers', true, ()=>updateDoc(doc(db.SA,'businesses',A,'calls','c1','links',L+'_'+H), { answer:'v=0', an:1 }));
  await expect('...and both read it', true, ()=>getDocs(query(collection(db.SA,'businesses',A,'calls','c1','links'), where('who','array-contains',SA))));
  await expect('a link for two others', false, ()=>link('SA','c1',A,Z));
  await expect('a stranger reads the link', false, ()=>getDoc(doc(db.X,'businesses',A,'calls','c1','links',L+'_'+H)));
  await expect('either of two ends it', true, ()=>updateDoc(at('SA','c1'), { [`st.${SA}`]:'left', end:serverTimestamp() }));
  await expect('...and it stays ended', false, ()=>updateDoc(at('SA','c1'), { [`st.${SA}`]:'in:x' }));
  await expect('the link goes', true, ()=>deleteDoc(doc(db.SA,'businesses',A,'calls','c1','links',L+'_'+H)));
  await expect('the owner calls everyone', true, ()=>setDoc(at('A','c2'), call(A,[A,SA,Z],{ all:true })));
  await expect('staff ends it for everyone', false, ()=>updateDoc(at('SA','c2'), { end:serverTimestamp() }));
  await expect('staff calls the owner', true, ()=>setDoc(at('SA','c3'), call(SA,[SA,A])));
  await expect('staff calls everyone', false, ()=>setDoc(at('SA','c4'), call(SA,[SA,A,Z],{ all:true })));
  await expect('staff calls another staff member', false, ()=>setDoc(at('SA','c4'), call(SA,[SA,Z])));
  await expect('a call as somebody else', false, ()=>setDoc(at('SA','c4'), call(A,[A,SA])));
  await expect('a call already answered by the other', false, ()=>setDoc(at('A','c4'), call(A,[A,SA],{ st:{ [A]:'in:x', [SA]:'in:y' } })));
  await expect('a stranger calls the owner', false, ()=>setDoc(at('X','c4'), call(X,[X,A])));
  await expect('whoever called clears it away', true, ()=>deleteDoc(at('SA','c3')));
  await expect('...nobody else', false, ()=>deleteDoc(at('SA','c2')));
}

console.log("--- the chat with Ledger (each person's own, on all their devices)");
{
  const at = (who, uid, day='2026-12-30', biz=A) => doc(db[who], 'businesses', biz, 'chats', uid, 'days', day), say = (more) => ({ items: { m1: '{"id":"m1","text":"hi"}' }, at: serverTimestamp(), ...more });
  await expect('staff keeps their own chat', true, ()=>setDoc(at('SA',SA), say(), { merge:true }));
  await expect('staff reads their own chat', true, ()=>getDocs(collection(db.SA,'businesses',A,'chats',SA,'days')));
  await expect("the owner reads a staff member's chat", false, ()=>getDoc(at('A',SA)));
  await expect("the owner lists a staff member's chat", false, ()=>getDocs(collection(db.A,'businesses',A,'chats',SA,'days')));
  await expect("the owner writes in a staff member's chat", false, ()=>setDoc(at('A',SA), say()));
  await expect("staff reads the owner's chat", false, ()=>getDoc(at('SA',A)));
  await expect('a chat in another business', false, ()=>setDoc(at('B',B,'2026-12-30',A), say()));
  await expect('a chat kept with something else', false, ()=>setDoc(at('SA',SA), say({ x:1 })));
  await expect('a chat with a made-up time', false, ()=>setDoc(at('SA',SA), say({ at:new Date(0) })));
  await expect('a chat under something that is not a day', false, ()=>setDoc(at('SA',SA,'anything'), say()));
  await expect("the owner deletes a staff member's chat with their login", true, ()=>deleteDoc(at('A',SA)));
}

console.log("--- calculations (each person's own, on all their devices)");
{
  const at = (who, uid, biz=A) => doc(db[who], 'businesses', biz, 'pads', uid), items = { s1:{ q:'2 + 2', text:'4', atMs:1 } };
  await expect('staff keeps their own', true, ()=>setDoc(at('SA',SA), { items }, { merge:true }));
  await expect('staff reads their own', true, ()=>getDoc(at('SA',SA)));
  await expect('the owner reads a staff member\'s', false, ()=>getDoc(at('A',SA)));
  await expect('the owner lists them all', false, ()=>getDocs(collection(db.A,'businesses',A,'pads')));
  await expect('the owner writes in a staff member\'s', false, ()=>setDoc(at('A',SA), { items }));
  await expect("staff reads the owner's", false, ()=>getDoc(at('SA',A)));
  await expect('staff keeps something else there', false, ()=>setDoc(at('SA',SA), { items, x:1 }));
  await expect('staff keeps far too many', false, ()=>setDoc(at('SA',SA), { items:Object.fromEntries([...Array(201)].map((_, i)=>['s'+i, { atMs:i }])) }));
  await expect('a stranger keeps some in A', false, ()=>setDoc(at('X',X), { items }));
  await expect('another owner reads them', false, ()=>getDoc(at('B',SA)));
  await expect('the owner keeps their own', true, ()=>setDoc(at('A',A), { items }));
  await expect("the owner deletes a staff member's with their login", true, ()=>deleteDoc(at('A',SA)));
}

console.log('--- pending (the team adds and records payments; corrections leave a record; only the owner removes)');
{
  const owed = (who, id, biz=A) => doc(db[who], 'businesses', biz, 'pending', id);
  const debt = (by, extra={}) => ({ name:'Ada', amount:30000, givenDay:'2026-12-20', dueDay:null, paid:0, payments:[], settled:false, deleted:false, loggedBy:by, createdAt:serverTimestamp(), lastPaidAt:null, ...extra });
  const pay = (by, amount, prev=[]) => ({ paid: prev.reduce((a,p)=>a+p.amount,0) + amount, payments: prev.concat({ amount, day:'2026-12-24', by, atMs:1 }), lastPaidAt: serverTimestamp() });
  await expect('staff adds what a customer owes', true, ()=>setDoc(owed('SA','p1'), debt(SA)));
  await expect('staff adds one as someone else', false, ()=>setDoc(owed('SA','p2'), debt(A)));
  await expect('staff adds one already paid', false, ()=>setDoc(owed('SA','p2'), debt(SA, { paid:30000, settled:true })));
  await expect('staff adds one with no amount', false, ()=>setDoc(owed('SA','p2'), debt(SA, { amount:0 })));
  await expect('staff adds one with a phone number', true, ()=>setDoc(owed('SA','ph'), debt(SA, { phone:'2348031234567' })));
  await expect('staff adds one with something else as the number', false, ()=>setDoc(owed('SA','ph2'), debt(SA, { phone:'0803 <b>' })));
  await expect('staff corrects the number, leaving a record', true, ()=>updateDoc(owed('SA','ph'), { phone:'2348031234568', edits:[{ by:SA, atMs:1, from:30000, to:30000, name:'Ada', what:'x' }] }));
  await expect('staff corrects the number with no record', false, ()=>updateDoc(owed('SA','ph'), { phone:'2348031234569' }));
  await expect('staff records a part payment', true, ()=>updateDoc(owed('SA','p1'), { ...pay(SA, 10000), settled:false }));
  const first = [{ amount:10000, day:'2026-12-24', by:SA, atMs:1 }];
  await expect('staff records more than is left', false, ()=>updateDoc(owed('SA','p1'), { ...pay(SA, 25000, first), settled:true }));
  await expect('staff records a payment as someone else', false, ()=>updateDoc(owed('SA','p1'), { ...pay(A, 5000, first), settled:false }));
  await expect('staff rewrites an earlier payment', false, ()=>updateDoc(owed('SA','p1'), { ...pay(SA, 5000, [{ ...first[0], by:A }]), settled:false }));
  await expect('staff marks it settled with money left', false, ()=>updateDoc(owed('SA','p1'), { ...pay(SA, 5000, first), settled:true }));
  await expect('staff changes the amount owed with no record', false, ()=>updateDoc(owed('SA','p1'), { amount:20000 }));
  const edit = (by, from, to, extra={}) => ({ by, atMs:1, from, to, name:'Ada', what:'x', ...extra });
  await expect('staff edits as someone else', false, ()=>updateDoc(owed('SA','p1'), { amount:25000, edits:[edit(A, 30000, 25000)] }));
  await expect('staff edits and misstates the old amount', false, ()=>updateDoc(owed('SA','p1'), { amount:25000, edits:[edit(SA, 26000, 25000)] }));
  await expect('staff edits below what is already paid', false, ()=>updateDoc(owed('SA','p1'), { amount:9000, settled:true, edits:[edit(SA, 30000, 9000)] }));
  await expect('staff edits and changes who added it', false, ()=>updateDoc(owed('SA','p1'), { amount:25000, loggedBy:A, edits:[edit(SA, 30000, 25000)] }));
  await expect('staff edits and changes the payments', false, ()=>updateDoc(owed('SA','p1'), { amount:25000, paid:0, payments:[], edits:[edit(SA, 30000, 25000)] }));
  await expect('staff edits the amount, leaving a record', true, ()=>updateDoc(owed('SA','p1'), { amount:25000, settled:false, edits:[edit(SA, 30000, 25000)] }));
  await expect('staff edits again dropping the earlier record', false, ()=>updateDoc(owed('SA','p1'), { amount:30000, edits:[edit(SA, 25000, 30000)] }));
  await expect('staff edits again, keeping both', true, ()=>updateDoc(owed('SA','p1'), { amount:30000, name:'Ada O', edits:[edit(SA, 30000, 25000), edit(SA, 25000, 30000)] }));
  await expect('staff removes it', false, ()=>updateDoc(owed('SA','p1'), { deleted:true, settled:true }));
  await expect('the owner corrects the amount and keeps the old one', true, ()=>updateDoc(owed('A','p1'), { amount:31000, edits:[{ by:A, atMs:1, from:30000, to:31000, name:'Ada', what:'x' }] }));
  await expect('the owner puts it back', true, ()=>updateDoc(owed('A','p1'), { amount:30000 }));
  await expect('staff changes the record of edits', false, ()=>updateDoc(owed('SA','p1'), { edits:[] }));
  await expect('staff records the rest', true, ()=>updateDoc(owed('SA','p1'), { ...pay(SA, 20000, first), settled:true }));
  await expect('staff edits one already paid back', false, ()=>updateDoc(owed('SA','p1'), { amount:40000, settled:false, edits:[edit(SA, 30000, 40000)] }));
  await expect('the owner removes one', true, ()=>updateDoc(owed('A','p1'), { deleted:true, settled:true }));
  await expect('nobody erases one', false, ()=>deleteDoc(owed('A','p1')));
  await expect("another owner reads A's pending", false, ()=>getDocs(collection(db.B,'businesses',A,'pending')));
  await expect("a stranger adds to A's pending", false, ()=>setDoc(owed('X','p3'), debt(X)));
}

console.log('--- daily count (the team saves and corrects each part; who logged it first and every change are kept)');
{
  const cnt = (who, day) => doc(db[who], 'businesses', A, 'counts', day);
  const T = Date.now() - 5000, MIN = 60000;
  const part = (uid, cash, atMs = T) => ({ cash, terminals:[{ id:'Moniepoint', name:'Moniepoint', amount:5 }], by:uid, atMs });
  const save = (who, day, f, cash, extra={}) => ()=>setDoc(cnt(who, day), { day, [f]: part(accounts[who], cash), updatedBy:accounts[who], updatedAt:serverTimestamp(), ...extra }, { mergeFields:['day', f, 'updatedBy', 'updatedAt'] });
  await expect("staff changes their shop's settings, terminals included", false, ()=>setDoc(doc(db.SA, 'businesses', A, 'settings', 'shop'), { json:'{"terminals":[]}', updatedAt:serverTimestamp() }));
  await expect("the owner changes the shop's settings", true, ()=>setDoc(doc(db.A, 'businesses', A, 'settings', 'shop'), { json:'{"terminals":[]}', updatedAt:serverTimestamp() }));
  await expect('staff saves the opening', true, save('SA','2026-12-24','opening',1000));
  await expect('staff changes the saved opening', false, save('SA','2026-12-24','opening',900));
  const base = { ...part(SA, 900), firstBy:SA, firstAtMs:T, changes:[{ by:SA, atMs:2, from:1005 }] };
  const fix = (who, data) => ()=>setDoc(cnt(who, '2026-12-24'), { day:'2026-12-24', opening:data, updatedBy:accounts[who], updatedAt:serverTimestamp() }, { mergeFields:['day', 'opening', 'updatedBy', 'updatedAt'] });
  await expect('staff corrects it hiding who logged it first', false, fix('SA', { ...base, firstBy:A }));
  await expect('staff corrects it moving when it was logged', false, fix('SA', { ...base, firstAtMs:5 }));
  await expect('staff corrects it as someone else', false, fix('SA', { ...base, by:A }));
  await expect("staff corrects it with a change in someone else's name", false, fix('SA', { ...base, changes:[{ by:A, atMs:2, from:1005 }] }));
  await expect('staff corrects it, leaving a record', true, fix('SA', base));
  await expect('staff corrects it again dropping the earlier record', false, fix('SA', { ...base, changes:[{ by:SA, atMs:3, from:905 }, { by:SA, atMs:3, from:905 }] }));
  await expect('staff corrects it again with no new record', false, fix('SA', { ...base, cash:800 }));
  await expect('staff corrects it again, keeping both', true, fix('SA', { ...base, cash:800, changes: base.changes.concat({ by:SA, atMs:3, from:905 }) }));
  await expect('staff saves the afternoon', true, save('SA','2026-12-24','afternoon',1100));
  await expect('staff changes the saved afternoon', false, save('SA','2026-12-24','afternoon',1000));
  // A correction as the app makes it, of a part first saved by SA.
  const correct = (who, day, f, atMs = T, extra = {}) => ()=>setDoc(cnt(who, day), { day, [f]: { ...part(accounts[who], 7), firstBy:SA, firstAtMs:atMs, changes:[{ by:accounts[who], atMs:Date.now(), from:1 }], ...extra }, updatedBy:accounts[who], updatedAt:serverTimestamp() }, { mergeFields:['day', f, 'updatedBy', 'updatedAt'] });
  await expect('the owner changes the afternoon with no record', false, save('A','2026-12-24','afternoon',1150));
  await expect('the owner changes the afternoon', true, correct('A','2026-12-24','afternoon'));
  const saveAt = (day, f, atMs) => ()=>setDoc(cnt('SA', day), { day, [f]: part(SA, 5, atMs), updatedBy:SA, updatedAt:serverTimestamp() }, { mergeFields:['day', f, 'updatedBy', 'updatedAt'] });
  const ago = m => Date.now() - m * MIN, t9 = ago(9), t12 = ago(12), t119 = ago(119), t122 = ago(122), ahead = Date.now() + 60 * MIN;
  await expect('staff saves a report 9 minutes old', true, saveAt('2026-12-20','opening', t9));
  await expect('staff changes it within 10 minutes', true, correct('SA','2026-12-20','opening', t9));
  await expect('staff saves one 12 minutes old', true, saveAt('2026-12-20','afternoon', t12));
  await expect('staff changes it after 10 minutes', false, correct('SA','2026-12-20','afternoon', t12));
  await expect('...or by moving when it was first saved', false, correct('SA','2026-12-20','afternoon', T));
  await expect('the owner still can', true, correct('A','2026-12-20','afternoon', t12));
  await expect('staff saves one 119 minutes old', true, saveAt('2026-12-20','evening', t119));
  await expect('the owner changes it within 2 hours', true, correct('A','2026-12-20','evening', t119));
  await expect('staff saves one 122 minutes old', true, saveAt('2026-12-20','closing', t122));
  await expect('the owner changes it after 2 hours', false, correct('A','2026-12-20','closing', t122));
  { // One report at a time, and staff only from its time on (Nigeria, UTC+1).
    const inNg = n => new Date(Date.now() + 3600e3 + n * 864e5), dayNg = n => inNg(n).toISOString().slice(0, 10), mins = inNg(0).getUTCHours() * 60 + inNg(0).getUTCMinutes();
    await expect("staff saves two reports at once", false, ()=>setDoc(cnt("SA","2026-12-18"), { day:"2026-12-18", opening: part(SA, 1), afternoon: part(SA, 1), updatedBy:SA, updatedAt:serverTimestamp() }));
    await expect('staff saves one', true, save('SA','2026-12-18','opening',1));
    await expect('staff adds two more at once', false, ()=>updateDoc(cnt('SA','2026-12-18'), { afternoon: part(SA, 1), evening: part(SA, 1), updatedBy:SA, updatedAt:serverTimestamp() }));
    await expect('the owner adds two more at once', false, ()=>updateDoc(cnt('A','2026-12-18'), { afternoon: part(A, 1), evening: part(A, 1), updatedBy:A, updatedAt:serverTimestamp() }));
    await expect('staff adds the next one', true, save('SA','2026-12-18','afternoon',1));
    for(const [f, from] of [['opening', 390], ['afternoon', 720], ['evening', 1080], ['closing', 1320]]){
      if(Math.abs(mins - (from - 5)) > 1) await expect(`staff saves today's ${f} ${mins < from ? 'before' : 'after'} its time`, mins >= from - 5, save('SA', dayNg(0), f, 1));
      await expect(`staff saves tomorrow's ${f}`, false, save('SA', dayNg(1), f, 1));
      await expect(`...while the owner can save ${f} early`, true, save('A', dayNg(1), f, 1));
      await expect(`staff saves yesterday's ${f} late`, true, save('SA', dayNg(-2), f, 1));
    }
  }
  { // The owner opens a shift early for staff. Tomorrow's are all still shut, whatever the time is now.
    const d = new Date(Date.now() + 3600e3 + 864e5).toISOString().slice(0, 10).replace(/^\d{4}/, y => String(+y + 1));
    const open = (who, what) => ()=>setDoc(cnt(who, d), { day:d, opened:what, updatedBy:accounts[who], updatedAt:serverTimestamp() }, { merge:true }), at = who => ({ by:accounts[who], atMs:Date.now() });
    await expect('staff opens a shift early', false, open('SA', { evening: at('SA') }));
    await expect('the owner opens something that is no shift', false, open('A', { lunch: at('A') }));
    await expect('the owner opens the Evening early', true, open('A', { evening: at('A') }));
    await expect('staff opens the Night too', false, open('SA', { closing: at('SA') }));
    await expect('staff saves the Night, still shut', false, save('SA', d, 'closing', 1));
    await expect('another owner opens one there', false, open('B', { closing: at('B') }));
    await expect('the owner shuts it again', true, open('A', { evening: deleteField() }));
    await expect('staff saves the Evening, shut again', false, save('SA', d, 'evening', 1));
    await expect('the owner opens it once more', true, open('A', { evening: at('A') }));
    await expect('staff saves the Evening, opened early', true, save('SA', d, 'evening', 1));
  }
  { // Deleted by the owner, within the same 2 hours as a change.
    const gone = (who, day, f) => ()=>updateDoc(cnt(who, day), { [f]:deleteField(), updatedBy:accounts[who], updatedAt:serverTimestamp() }), noted = (who, id) => ()=>setDoc(doc(db[who], 'businesses', A, 'activity', id), { type:'report_deleted', uid:accounts[who], at:serverTimestamp(), detail:'Evening' });
    await expect('staff deletes a report they just saved', false, gone('SA','2026-12-20','opening'));
    await expect('another owner deletes one', false, gone('B','2026-12-20','evening'));
    await expect('the owner deletes one within 2 hours', true, gone('A','2026-12-20','evening'));
    await expect('...which can then be saved again', true, saveAt('2026-12-20','evening', t119));
    await expect('the owner notes that in Activity', true, noted('A', 'del1'));
    await expect('staff notes a report as deleted', false, noted('SA', 'del2'));
  }
  await expect('the owner erases a report after 2 hours', false, ()=>updateDoc(cnt('A','2026-12-20'), { closing:deleteField(), updatedBy:A, updatedAt:serverTimestamp() }));
  await expect('staff saves one from a clock an hour ahead', true, saveAt('2026-12-20','closingTo', ahead));
  await expect('...which does not stretch the time to change it', false, correct('SA','2026-12-20','closingTo', ahead));
  for(const f of ['openingTo', 'afternoonTo', 'eveningTo']) await expect('a full day is still accepted: ' + f, true, saveAt('2026-12-20', f, Date.now()));
  await expect('...and corrected', true, correct('SA','2026-12-20','eveningTo', (await getDoc(cnt('SA','2026-12-20'))).data().eveningTo.atMs));
  await expect('staff saves the evening', true, save('SA','2026-12-24','evening',1200));
  await expect('staff changes the saved evening', false, save('SA','2026-12-24','evening',1000));
  await expect('staff saves a handover', true, save('SA','2026-12-24','eveningTo',1200));
  await expect('staff changes a saved handover with no record', false, save('SA','2026-12-24','eveningTo',1100));
  await expect('staff erases a handover', false, ()=>updateDoc(cnt('SA','2026-12-24'), { eveningTo:deleteField(), updatedBy:SA, updatedAt:serverTimestamp() }));
  await expect('staff saves a report that does not exist', false, save('SA','2026-12-24','midnight',1));
  await expect('staff saves the closing', true, save('SA','2026-12-24','closing',1200));
  await expect('staff changes the saved closing', false, save('SA','2026-12-24','closing',1300));
  await expect('staff erases the opening', false, ()=>setDoc(cnt('SA','2026-12-24'), { day:'2026-12-24', updatedBy:SA, updatedAt:serverTimestamp() }));
  await expect('the owner changes the closing', true, correct('A','2026-12-24','closing'));
  await expect('staff saves under a bad date', false, save('SA','someday','opening',1));
  await expect('staff saves as someone else', false, save('SA','2026-12-23','opening',1,{ updatedBy:A }));
  await expect('nobody erases a count', false, ()=>deleteDoc(cnt('A','2026-12-24')));
  await expect('staff reads the counts', true, ()=>getDocs(collection(db.SA,'businesses',A,'counts')));
  await expect("another owner reads A's counts", false, ()=>getDocs(collection(db.B,'businesses',A,'counts')));
}

console.log('--- edit limits (name and own name every 30 days, phone every 90, email every 365)');
await expect('B renames its business again straight away', false, ()=>updateDoc(biz('B', B), { name:'B Stores 2', nameChangedAt: serverTimestamp() }));
await expect('B fakes an old change time to rename', false, ()=>updateDoc(biz('B', B), { name:'B Stores 2', nameChangedAt: Timestamp.fromDate(new Date(Date.now() - 40*86400e3)) }));
await backdate('businesses/' + B, { nameChangedAt: daysAgo(31) });
await expect('B renames its business 31 days later', true, ()=>updateDoc(biz('B', B), { name:'B Stores 2', nameChangedAt: serverTimestamp() }));
await expect('B changes its own name (first change)', true, ()=>{ const w=writeBatch(db.B); w.update(biz('B', B), { ownerName:'Bee Two', ownerNameChangedAt: serverTimestamp() }); w.set(biz('B', B,'staff',B), { name:'Bee Two' }, { merge:true }); return w.commit(); });
await expect('B changes its own name again straight away', false, ()=>{ const w=writeBatch(db.B); w.update(biz('B', B), { ownerName:'Bee Three', ownerNameChangedAt: serverTimestamp() }); w.set(biz('B', B,'staff',B), { name:'Bee Three' }, { merge:true }); return w.commit(); });
await expect('B renames its own Team row to something else (dodging the limit)', false, ()=>setDoc(biz('B', B,'staff',B), { name:'Sneaky' }, { merge:true }));
await expect('B renames a salesperson\'s row freely', true, ()=>setDoc(biz('B', B,'staff','someStaff'), { name:'Anyone' }, { merge:true }));
await expect('B changes its phone number (first change)', true, ()=>updateDoc(biz('B', B), { ownerPhone:'08030000001', phoneChangedAt: serverTimestamp() }));
await backdate('businesses/' + B, { phoneChangedAt: daysAgo(40) });
await expect('B changes its phone again 40 days later', false, ()=>updateDoc(biz('B', B), { ownerPhone:'08030000002', phoneChangedAt: serverTimestamp() }));
await backdate('businesses/' + B, { phoneChangedAt: daysAgo(91) });
await expect('B changes its phone to a badly formatted number', false, ()=>updateDoc(biz('B', B), { ownerPhone:'0803-000', phoneChangedAt: serverTimestamp() }));
await expect('B changes its phone again 91 days later', true, ()=>updateDoc(biz('B', B), { ownerPhone:'08030000002', phoneChangedAt: serverTimestamp() }));
await expect("B changes its email to one it isn't signed in with", false, ()=>updateDoc(biz('B', B), { ownerEmail:'new@mt.test', previousEmail:'b@mt.test', emailChangedAt: serverTimestamp(), emailChangedAt2:null, emailChangedAt3:null }));
{
  // Changes the login itself, as opening the emailed link does, then signs in with it.
  const auths = Object.fromEntries(['A', 'B'].map(k => [k, getAuth(getApp(k))]));
  const login = async (k, uid, email, verified = true) =>{
    await fetch(`${emu.AUTH}/identitytoolkit.googleapis.com/v1/projects/${emu.PROJECT}/accounts:update`, { method:'POST', headers: emu.ADMIN, body: JSON.stringify({ localId: uid, email, emailVerified: verified }) });
    await signOut(auths[k]); await signInWithEmailAndPassword(auths[k], email, 'secret123');
  };
  const change = (k, uid, to, from, two = null, three = null, extra = {}) => ()=> updateDoc(biz(k, uid), { ownerEmail: to, previousEmail: from, emailChangedAt: serverTimestamp(), emailChangedAt2: two, emailChangedAt3: three, ...extra });
  const times = async (k, uid) =>{ const d = (await getDoc(biz(k, uid))).data(); return [d.emailChangedAt || null, d.emailChangedAt2 || null]; };
  await login('B', B, 'b2@mt.test', false);
  await expect('B moves to an email it has not confirmed', false, change('B', B, 'b2@mt.test', 'b@mt.test'));
  await login('B', B, 'b2@mt.test');
  await expect('B changes its email without recording when', false, ()=>updateDoc(biz('B', B), { ownerEmail:'b2@mt.test' }));
  await expect('B records the wrong old email', false, change('B', B, 'b2@mt.test', 'x@mt.test'));
  await expect('B changes its email (first change)', true, change('B', B, 'b2@mt.test', 'b@mt.test'));
  await expect('B clears the change time', false, ()=>updateDoc(biz('B', B), { emailChangedAt: null }));
  await expect('B still reads its own business after it', true, ()=>getDoc(biz('B', B)));
  await login('B', B, 'b@mt.test');
  await expect('B undoes the change', true, ()=>updateDoc(biz('B', B), { ownerEmail:'b@mt.test', previousEmail: null }));
  await login('B', B, 'b3@mt.test');
  let [t1, t2] = await times('B', B);
  await expect('B changes its email again the same year', false, change('B', B, 'b3@mt.test', 'b@mt.test', t1, t2));
  await backdate('businesses/' + B, { emailChangedAt: daysAgo(366) }); [t1, t2] = await times('B', B);
  await expect('B changes its email again a year later', true, change('B', B, 'b3@mt.test', 'b@mt.test', t1, t2));
  await login('B', B, 'b@mt.test');
  await expect('B undoes that one too', true, ()=>updateDoc(biz('B', B), { ownerEmail:'b@mt.test', previousEmail: null }));
  await login('A', A, 'a@mt.test');
  await expect('the admin records their email for the first time', true, ()=>updateDoc(biz('A', A), { ownerEmail:'a@mt.test' }));
  for(const [n, allow] of [[1, true], [2, true], [3, true], [4, false]]){
    const from = n === 1 ? 'a@mt.test' : `a${n - 1}@mt.test`;
    await login('A', A, `a${n}@mt.test`); [t1, t2] = await times('A', A);
    await expect(`the admin's change number ${n} in a year`, allow, change('A', A, `a${n}@mt.test`, from, t1, t2));
  }
  await backdate('businesses/' + A, { emailChangedAt3: daysAgo(366) }); [t1, t2] = await times('A', A);
  await expect('...allowed once the first of the three is a year old', true, change('A', A, 'a4@mt.test', 'a3@mt.test', t1, t2));
}
await expect('the admin renames their own business as often as they like', true, async ()=>{ await updateDoc(biz('A', A), { name:'A one' }); await updateDoc(biz('A', A), { name:'A two' }); });

console.log('--- remove access for 3 months, then apply again');
await expect('X removes B\'s access', false, ()=>updateDoc(biz('X', B), { removed:true }));
await expect('admin removes B\'s access for 3 months', true, ()=>updateDoc(biz('A', B), { removed:true, removedAt: serverTimestamp(), removedUntil: Timestamp.fromDate(new Date(Date.now() + 90*86400e3)) }));
await expect('removed B still reads its business doc (to show the message)', true, ()=>getDoc(biz('B', B)));
await expect('removed B reads its transactions', false, ()=>getDocs(collection(db.B,'businesses',B,'transactions')));
await expect('removed B lifts the removal itself', false, ()=>updateDoc(biz('B', B), { removed:false }));
await expect('removed B applies again before 3 months are up', false, ()=>updateDoc(biz('B', B), { removed:false, approved:false, appliedAgainAt: serverTimestamp() }));
await backdate('businesses/' + B, { removedUntil: daysAgo(1) });
await expect('removed B applies again straight back to approved', false, ()=>updateDoc(biz('B', B), { removed:false, approved:true, appliedAgainAt: serverTimestamp() }));
await expect('removed B applies again after 3 months', true, ()=>updateDoc(biz('B', B), { removed:false, approved:false, declined:false, appliedAgainAt: serverTimestamp() }));
await expect('B, applied again, still can\'t read transactions until approved', false, ()=>getDocs(collection(db.B,'businesses',B,'transactions')));
await expect('admin approves B again', true, ()=>updateDoc(biz('A', B), { approved:true, approvedAt: serverTimestamp(), removed:false }));
await expect('re-approved B reads its transactions', true, ()=>getDocs(collection(db.B,'businesses',B,'transactions')));

console.log('--- sign-up blocks (removed: 3 months; suspended: for good)');
await expect('X blocks a phone number', false, ()=>setDoc(doc(db.X,'blocked','p:08099999999'), { until:null }));
await expect('admin blocks a suspended owner\'s phone for good', true, ()=>setDoc(doc(db.A,'blocked','p:08099999999'), { until:null, reason:'suspended' }));
await expect('admin blocks a removed owner\'s email for 3 months', true, ()=>setDoc(doc(db.A,'blocked','e:c@mt.test'), { until: Timestamp.fromDate(new Date(Date.now() + 90*86400e3)), reason:'removed' }));
await expect('anyone can check whether a detail is blocked', true, ()=>getDoc(doc(db.X,'blocked','p:08099999999')));
await expect('X lists the blocks', false, ()=>getDocs(collection(db.X,'blocked')));
await expect('C signs up with a phone blocked for good', false, ()=>setDoc(biz('C', C), { name:'C Shop', ownerUid:C, ownerName:'Cee', approved:false, ownerPhone:'08099999999', ...T() }));
await expect('C signs up with an email blocked for 3 months', false, ()=>setDoc(biz('C', C), { name:'C Shop', ownerUid:C, ownerName:'Cee', approved:false, ownerPhone:'08077777777', ...T() }));
await backdate('blocked/e:c@mt.test', { until: daysAgo(1) });
await expect('C signs up once the 3 months are over', true, ()=>setDoc(biz('C', C), { name:'C Shop', ownerUid:C, ownerName:'Cee', approved:false, ownerPhone:'08077777777', ...T() }));
await expect('C changes its phone to one blocked for good', false, ()=>updateDoc(biz('C', C), { ownerPhone:'08099999999', phoneChangedAt: serverTimestamp() }));

console.log('--- who has the app open (presence)');
await expect('B marks itself online', true, ()=>setDoc(biz('B', B,'presence',B), { lastSeen: serverTimestamp(), online:true }));
await expect('B reads who is online', true, ()=>getDocs(collection(db.B,'businesses',B,'presence')));
await expect('B shows who they are typing to', true, ()=>setDoc(biz('B', B,'presence',B), { lastSeen: serverTimestamp(), online:true, typing:SB }));
await expect('B puts something else there', false, ()=>setDoc(biz('B', B,'presence',B), { lastSeen: serverTimestamp(), online:true, typing:{ a:1 } }));
await expect('B marks someone else online', false, ()=>setDoc(biz('B', B,'presence',SB), { lastSeen: serverTimestamp(), online:true }));
await expect('B fakes its last-seen time', false, ()=>setDoc(biz('B', B,'presence',B), { lastSeen: Timestamp.fromDate(new Date(Date.now() + 86400e3)), online:true }));
await expect('B adds extra fields to its presence', false, ()=>setDoc(biz('B', B,'presence',B), { lastSeen: serverTimestamp(), online:true, note:'x' }));
await expect('B deletes its presence', false, ()=>deleteDoc(biz('B', B,'presence',B)));
await expect('SB (removed from B) marks itself online in B', false, ()=>setDoc(biz('SB', B,'presence',SB), { lastSeen: serverTimestamp(), online:true }));
await expect('X reads who is online in B', false, ()=>getDocs(collection(db.X,'businesses',B,'presence')));
await expect('X marks itself online in B', false, ()=>setDoc(biz('X', B,'presence',X), { lastSeen: serverTimestamp(), online:true }));

console.log('--- usernames');
{
  const { initializeApp: ia } = await import('firebase/app');
  const anonApp = ia(cfg, 'anon'); const anon = getFirestore(anonApp); connectFirestoreEmulator(anon,'127.0.0.1',8080);
  await expect('B claims username "sam" for SB', true, ()=>setDoc(doc(db.B,'usernames','sam'), { email:'sb@mt.test', businessId:B }));
  await expect('anyone signed out can look up "sam"', true, ()=>getDoc(doc(anon,'usernames','sam')));
  await expect('nobody can list all usernames', false, ()=>getDocs(collection(anon,'usernames')));
  await expect('A takes over "sam"', false, ()=>setDoc(doc(db.A,'usernames','sam'), { email:'x@mt.test', businessId:A }));
  await expect('A deletes "sam"', false, ()=>deleteDoc(doc(db.A,'usernames','sam')));
  await expect('X (no business) claims a username', false, ()=>setDoc(doc(db.X,'usernames','xname'), { email:'x@mt.test', businessId:X }));
  await expect('B claims a username for another business', false, ()=>setDoc(doc(db.B,'usernames','other'), { email:'o@mt.test', businessId:A }));
  await expect('B claims a badly formed username', false, ()=>setDoc(doc(db.B,'usernames','Bad Name!'), { email:'o@mt.test', businessId:B }));
  await expect('B adds extra fields to a username', false, ()=>setDoc(doc(db.B,'usernames','sam2'), { email:'o@mt.test', businessId:B, uid:'x' }));
  await expect('SB (a salesperson) claims a username', false, ()=>setDoc(doc(db.SB,'usernames','sbname'), { email:'sb@mt.test', businessId:SB }));
  await expect('B releases "sam"', true, ()=>deleteDoc(doc(db.B,'usernames','sam')));
}

console.log('--- an owner with several shops');
{
  const B2 = B + '-2', mine = { ownerUid:B, ownerName:'Bee', ownerEmail:'b@mt.test', ownerPhone:'08031234567' };
  // B's details as they stand now, set directly so the limits tested above don't get in the way.
  const admin = (path, fields) => emu.adminWrite(path, fields), str = v => ({ stringValue:v }), yes = v => ({ booleanValue:v });
  const first = more => admin(`businesses/${B}`, { name:str('B Stores'), ownerUid:str(B), ownerName:str('Bee'), ownerEmail:str('b@mt.test'), ownerPhone:str('08031234567'), approved:yes(true), ...more });
  await first();
  const shop = (o, id, more) => setDoc(biz(o, id), { name:'B Second', ...mine, createdAt: serverTimestamp(), ...more });
  await expect('X adds a shop under B', false, ()=>shop('X', B2));
  await expect('X adds a shop under B naming itself', false, ()=>shop('X', B2, { ownerUid:X }));
  await expect('X, with no business, adds a second shop of its own', false, ()=>setDoc(biz('X', X + '-2'), { name:'x', ownerUid:X, createdAt: serverTimestamp() }));
  await expect('SB (staff) adds a shop for B', false, ()=>shop('SB', B2));
  await expect('B adds a shop with an id outside the pattern', false, ()=>shop('B', B + '-11'));
  await expect('B adds a shop under a made-up id', false, ()=>shop('B', B + '-2-x'));
  await expect('B adds a shop with someone else as owner', false, ()=>shop('B', B2, { ownerUid:X }));
  await expect('B adds a shop carrying another email', false, ()=>shop('B', B2, { ownerEmail:'x@mt.test' }));
  await expect('B adds a shop with a status of its own', false, ()=>shop('B', B2, { approved:true }));
  await expect('B adds a shop with a made-up date', false, ()=>shop('B', B2, { createdAt: Timestamp.fromDate(new Date(0)) }));
  await expect('B adds a shop with no name', false, ()=>shop('B', B2, { name:'' }));
  await first({ approved: yes(false) });
  await expect('B adds a shop while the first one waits for approval', false, ()=>shop('B', B2));
  await first({ suspended: yes(true) });
  await expect('B adds a shop while suspended', false, ()=>shop('B', B2));
  await first();
  await expect('B adds a second shop, with its settings and own team row, in one go', true, ()=>{ const b = writeBatch(db.B);
    b.set(biz('B', B2), { name:'B Second', ...mine, createdAt: serverTimestamp() }); b.set(biz('B', B2, 'settings', 'shop'), { json:'{}' }); b.set(biz('B', B2, 'staff', B), { name:'Bee', email:'b@mt.test' }); return b.commit(); });
  await expect('B lists their own shops', true, async ()=>{ const s = await getDocs(query(collection(db.B, 'businesses'), where('ownerUid', '==', B))); if(s.size !== 2) throw new Error('found ' + s.size); });
  await expect('B lists every business', false, ()=>getDocs(collection(db.B, 'businesses')));
  await expect("X lists B's shops", false, ()=>getDocs(query(collection(db.X, 'businesses'), where('ownerUid', '==', B))));
  await expect("SB (not in it) opens B's second shop", false, ()=>getDoc(biz('SB', B2)));
  await expect('B logs a transaction in it', true, ()=>setDoc(biz('B', B2, 'transactions', 't1'), tx(B)));
  await expect('B reads its transactions', true, ()=>getDocs(collection(db.B, 'businesses', B2, 'transactions')));
  await expect('B notes an activity in it', true, ()=>setDoc(biz('B', B2, 'activity', 'a1'), { type:'settings', uid:B, at: serverTimestamp() }));
  await expect("X reads its transactions", false, ()=>getDocs(collection(db.X, 'businesses', B2, 'transactions')));
  await expect('X logs a transaction in it', false, ()=>setDoc(biz('X', B2, 'transactions', 'tx'), tx(X)));
  await expect("A (another owner) changes its settings", false, ()=>setDoc(biz('A', B2, 'settings', 'shop'), { json:'{"x":1}' }));
  await expect('B names themselves something else in it', false, ()=>setDoc(biz('B', B2, 'staff', B), { name:'Not Bee' }));
  await expect("B claims A's salesperson for it", false, ()=>setDoc(doc(db.B, 'users', SA), { businessId:B2, role:'staff' }));
  await expect("X links a login to B's second shop", false, ()=>setDoc(doc(db.X, 'users', 'someone9'), { businessId:B2, role:'staff' }));
  await expect('B links a login to a shop that does not exist', false, ()=>setDoc(doc(db.B, 'users', 'someone9'), { businessId:B + '-3', role:'staff' }));
  await expect('B adds SB to the second shop, with a username', true, ()=>{ const b = writeBatch(db.B); b.set(biz('B', B2, 'staff', SB), { name:'Sam', active:true }); b.set(doc(db.B, 'users', SB), { businessId:B2, role:'staff' }); b.set(doc(db.B, 'usernames', 'sam.two'), { email:'sb@mt.test', businessId:B2 }); return b.commit(); });
  await expect('B reads where SB works', true, ()=>getDoc(doc(db.B, 'users', SB)));
  await expect('X changes the username of someone in it', false, ()=>setDoc(doc(db.X, 'usernames', 'sam.two'), { email:'x@mt.test', businessId:B2 }));
  await expect('A releases that username', false, ()=>deleteDoc(doc(db.A, 'usernames', 'sam.two')));
  await expect('SB logs in the shop they work in', true, ()=>setDoc(biz('SB', B2, 'transactions', 's1'), tx(SB)));
  await expect("SB reads the first shop's transactions", false, ()=>getDocs(collection(db.SB, 'businesses', B, 'transactions')));
  await expect("SB reads the first shop's reports", false, ()=>getDocs(collection(db.SB, 'businesses', B, 'counts')));
  await expect("SB opens the first shop's record", false, ()=>getDoc(biz('SB', B)));
  await expect('SB lists the shops', false, ()=>getDocs(query(collection(db.SB, 'businesses'), where('ownerUid', '==', B))));
  await expect("SB changes the second shop's settings", false, ()=>setDoc(biz('SB', B2, 'settings', 'shop'), { json:'{"x":1}' }));
  await expect('SB renames it', false, ()=>updateDoc(biz('SB', B2), { name:'hijack', nameChangedAt: serverTimestamp() }));
  await expect('B renames it without saying when', false, ()=>updateDoc(biz('B', B2), { name:'New name' }));
  await expect('B renames it', true, ()=>updateDoc(biz('B', B2), { name:'New name', nameChangedAt: serverTimestamp() }));
  await expect('B renames it again the same day', false, ()=>updateDoc(biz('B', B2), { name:'Newer name', nameChangedAt: serverTimestamp() }));
  await expect("B puts another phone on it than the first shop's", false, ()=>updateDoc(biz('B', B2), { ownerPhone:'08030000000' }));
  await expect('B gives it a status', false, ()=>updateDoc(biz('B', B2), { approved:true }));
  await expect('B hands it to X', false, ()=>updateDoc(biz('B', B2), { ownerUid:X }));
  await expect('B deletes it', false, ()=>deleteDoc(biz('B', B2)));
  await first({ ownerPhone: str('08037654321') });
  await expect("B brings the first shop's new phone over", true, ()=>updateDoc(biz('B', B2), { ownerPhone:'08037654321' }));
  await first({ suspended: yes(true) });
  await expect('with the first suspended, B is out of the second too', false, ()=>getDocs(collection(db.B, 'businesses', B2, 'transactions')));
  await expect('...and so are its staff', false, ()=>setDoc(biz('SB', B2, 'transactions', 's2'), tx(SB)));
  await first({ removed: yes(true) });
  await expect('...and the same when access is removed', false, ()=>getDocs(collection(db.B, 'businesses', B2, 'transactions')));
  await first();
  await admin(`businesses/${B2}`, { name:str('B Second'), ownerUid:str(B), suspended:yes(true) });
  await expect('the admin suspends just the second: B is out of it', false, ()=>getDocs(collection(db.B, 'businesses', B2, 'transactions')));
  await expect('...but not of the first', true, ()=>getDocs(collection(db.B, 'businesses', B, 'transactions')));
  await expect('...and B cannot lift it', false, ()=>updateDoc(biz('B', B2), { suspended:false }));
  await expect('the admin can', true, ()=>updateDoc(biz('A', B2), { suspended:false }));
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0);
