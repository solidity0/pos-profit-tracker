// Firebase charges for every entry it sends, so a phone that has the ledger must not load it all
// again each time Ledger opens, and must still never miss anything. Run via ./run.sh.
const { chromium } = require('playwright');
const perfAware = require('./perf-aware.cjs');
const path = require('path'), fs = require('fs');
const emu = require('./emulator.cjs');
const FB = path.join(__dirname, 'node_modules/firebase/');
const PAGE = emu.WEB + '/index.html?emulator=1';
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms=12000){ const t = Date.now(); while(Date.now()-t < ms){ try{ if(await fn()) return true; }catch(e){} await wait(150); } return false; }
const [OWNER, STAFF] = emu.TEST_ACCOUNTS.map(a => a.uid);
const str = v => ({ stringValue: v }), num = v => ({ doubleValue: v }), yes = v => ({ booleanValue: v }), at = ms => ({ timestampValue: new Date(ms).toISOString() });
const DAY = 86400e3, txPath = id => `businesses/${OWNER}/transactions/${id}`;
const entry = (id, amount, when, more) => emu.adminWrite(txPath(id), Object.assign({ id: str(id), loggedBy: str(STAFF), loggedByName: str('Helper'), type: str('Withdrawal'), provider: str('Moniepoint'),
  amount: num(amount), customerFee: num(100), machineFee: num(0), vat: num(0), stamp: num(0), autosave: num(0), totalCost: num(0), netProfit: num(100), deleted: yes(false), date: str(new Date(when).toISOString()), createdAt: at(when) }, more));

(async()=>{
  await emu.reset(emu.TEST_ACCOUNTS);
  await emu.adminWrite(`businesses/${OWNER}`, { name: str('Test Shop'), ownerUid: str(OWNER), ownerName: str('Boss'), approved: yes(true) });
  await emu.adminWrite(`businesses/${OWNER}/staff/${OWNER}`, { name: str('Boss') });
  await emu.adminWrite(`businesses/${OWNER}/staff/${STAFF}`, { name: str('Helper'), active: yes(true) });
  const now = Date.now(), all = [];
  for(let i = 0; i < 60; i++) all.push(['old' + i, 1000 + i, now - 60 * DAY - i * 60e3]);
  for(let i = 0; i < 60; i++) all.push(['mid' + i, 2000 + i, now - 10 * DAY - i * 60e3]);
  for(let i = 0; i < 5; i++) all.push(['new' + i, 3000 + i, now - 3600e3 * 2 - i * 60e3]);
  await Promise.all(all.map(([id, amount, when]) => entry(id, amount, when)));

  const b = await chromium.launch(), errs = [];
  const c = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', acceptDownloads: true }); await emu.usePorts(c);
  await c.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ path: FB + path.basename(new URL(r.request().url()).pathname), contentType: 'text/javascript' }));
  await c.route('https://fonts.googleapis.com/**', r => r.abort());
  const p = perfAware(await c.newPage()); p.on('pageerror', e => errs.push(e.message));
  await p.goto(PAGE); await p.waitForSelector('#authForm', { state: 'visible' });
  await p.click('#authRole button[data-val="owner"]'); await p.fill('#authEmail', 'owner@test.com'); await p.fill('#authPassword', 'secret123'); await p.click('#authSubmit');
  await p.waitForSelector('#appWrap', { state: 'visible', timeout: 25000 });
  const kept = () => p.evaluate(()=>{ const k = Object.keys(localStorage).find(x => x.startsWith('ledger_txKept_')); return k ? JSON.parse(localStorage.getItem(k)) : null; });
  // Month against last month needs the start of last month, whatever the Filter's period is.
  if(!(await p.isVisible('#summaryContent'))) await p.click('#summaryToggle');
  check('Month against last month is open in Performance Overview, with the Filter on Today', await until(()=> p.isVisible('#perfMonthBody .month-row.now')) && /Today/.test(await p.textContent('#filterSummaryText')));
  const today = new Date(now), wholeOf = back =>{ const a = new Date(today.getFullYear(), today.getMonth() - back, 1), z = new Date(today.getFullYear(), today.getMonth() - back + 1, 1); return all.filter(x => x[2] >= a && x[2] < z).length * 100; };
  const naira = s => +String(s).replace(/[^\d.]/g, '');
  check("...it shows this month's profit so far", await until(async()=> naira(await p.textContent('#perfMonthBody .month-row.now > strong')) === wholeOf(0)), `${await p.textContent('#perfMonthBody .month-row.now > strong')} / ${wholeOf(0)}`);
  const listed = () => p.evaluate(()=> [...document.querySelectorAll('#perfMonthBody .month-past')].map(r => r.querySelector('strong').textContent.replace(/[^\d.]/g, '') + '/' + parseInt(r.querySelector('small').textContent)).join());
  const months = [1, 2, 3].map(wholeOf).filter(Boolean).map(v => v + '/' + v / 100).join();
  check('...and every past month, with its own total', await until(async()=> await listed() === months, 20000), `${await listed()} / ${months}`);
  await p.click('#perfMonth .perf-section-toggle');
  check('...and it closes with a tap', !(await p.isVisible('#perfMonthBody')));
  const allTime = () => p.evaluate(()=> document.querySelector('#periodTabs button[data-val="all"]').click());
  // What the phone has, from its own full backup: entry id -> { amount, deleted }.
  const has = async ()=>{
    const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.evaluate(()=> document.getElementById('backupBtn').click())]);
    const rows = fs.readFileSync(await d.path(), 'utf8').replace(/^\ufeff/, '').trim().split(/\r?\n/).map(l => l.split(',').map(x => x.replace(/^"|"$/g, ''))), head = rows.shift(), col = n => head.indexOf(n);
    return Object.fromEntries(rows.map(x => [x[col('Entry ID')].replace(/^'/, ''), { amount: +x[col('Amount')], deleted: !!x[col('Deleted')] && x[col('Deleted')] !== 'No' }]));
  };
  const open = async ()=>{ await p.goto(PAGE); await p.waitForSelector('#appWrap', { state: 'visible', timeout: 25000 }); await allTime(); };
  await allTime();
  check('the first time, everything is loaded', await until(async()=> /^125 transactions/.test(await p.textContent('#txCount'))), await p.textContent('#txCount'));
  check('...and the phone notes that it has it all', await until(async()=> (await kept())?.older === true), JSON.stringify(await kept()));
  await wait(1500); await p.goto('about:blank'); // closed

  // ---------- opening again ----------
  // Every entry is changed behind the app's back, with nothing to say so: whichever ones show the
  // new amount were sent again.
  await Promise.all(all.map(([id, amount, when]) => entry(id, amount + 50000, when)));
  // Meanwhile, elsewhere: one logged, one of today's deleted, an old one moved, and one that waited
  // offline for weeks before it uploaded.
  await entry('fresh', 4001, Date.now());
  await entry('new0', 3000, now - 2 * 3600e3, { deleted: yes(true), deletedBy: str(STAFF), deletedAt: at(Date.now()) });
  await entry('mid7', 7777, now - 10 * DAY - 7 * 60e3, { changedAt: at(Date.now()) });
  await entry('old7', 7070, now - 60 * DAY - 7 * 60e3, { changedAt: at(Date.now()) });
  await entry('waited', 4002, now - 50 * DAY, { createdAt: at(Date.now()), offline: yes(true) });
  await open();
  check('opened again, the whole ledger is there', await until(async()=> /^12[67] transactions/.test(await p.textContent('#txCount')) && !/loading/.test(await p.textContent('#txCount'))), await p.textContent('#txCount'));
  let got = null; await until(async()=>{ got = await has(); return Object.keys(got).length === 127 && got.old7.amount === 7070; });
  const again = Object.keys(got).filter(id => got[id].amount > 50000);
  check('none of the older entries were sent again', again.every(id => id.startsWith('new')) && again.length <= 5, `${again.length} of 125 sent again: ${again.join()}`);
  check('an entry logged meanwhile is there', got.fresh?.amount === 4001);
  check('...one deleted meanwhile is deleted', got.new0?.deleted === true, JSON.stringify(got.new0));
  check('...older ones that were changed have the change', got.mid7?.amount === 7777 && got.old7?.amount === 7070, JSON.stringify([got.mid7, got.old7]));
  check('...and one that waited weeks to upload is there, on its own day', got.waited?.amount === 4002);

  // ---------- while it is open ----------
  await entry('live', 4003, Date.now()); await entry('old9', 9090, now - 60 * DAY - 9 * 60e3, { changedAt: at(Date.now()) });
  check('new and changed entries still arrive by themselves', await until(async()=>{ const g = await has(); return g.live?.amount === 4003 && g.old9?.amount === 9090; }));

  // ---------- something missing ----------
  // Entries nothing points to: only counting shows that this phone doesn't have them.
  await wait(1000); await entry('lost-mid', 5001, now - 12 * DAY);
  await open();
  check('a missing entry from this month is noticed and loaded', await until(async()=> (await has())['lost-mid']?.amount === 5001, 25000));
  await until(async()=> (await kept())?.older === true, 45000);
  await entry('lost-old', 5002, now - 70 * DAY);
  await open();
  check('...and one from months ago', await until(async()=> (await has())['lost-old']?.amount === 5002, 25000));

  // ---------- no internet ----------
  await until(async()=> (await kept())?.older === true, 45000); await wait(1000);
  await c.setOffline(true); await p.evaluate(()=> 0);
  await p.fill('#amount', '6100'); await p.fill('#customerFee', '100'); await p.click('#addBtn');
  await wait(800); await c.setOffline(false);
  check('one logged with no internet uploads', await until(async()=> (await p.textContent('#syncBadge')) === 'Connected', 40000), await p.textContent('#syncBadge'));
  await open();
  check('...and nothing is lost or doubled after opening again', await until(async()=> Object.keys(await has()).length === 131, 20000), String(Object.keys(await has()).length));

  // ---------- the owner's own changes to older entries say so ----------
  const doc = async id => (await (await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/${txPath(id)}`, { headers: { Authorization: 'Bearer owner' } })).json()).fields;
  if(!(await p.isVisible('#logContent'))) await p.evaluate(()=> document.getElementById('logToggle').click());
  await until(()=> p.isVisible('.restore'));
  await p.evaluate(()=> document.querySelector('.restore').click()); await wait(500);
  if(await p.isVisible('.restore')) await p.evaluate(()=> document.querySelector('.restore').click());
  check('restoring an entry is marked, so other phones see it', await until(async()=>{ const d = await doc('new0'); return d.deleted.booleanValue === false && !!d.changedAt; }), JSON.stringify((await doc('new0')).changedAt || null));
  check('no page errors', errs.length === 0, errs.join(' | ').slice(0, 400));
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  await b.close(); process.exit(failures ? 1 : 0);
})().catch(e=>{ console.error('CRASH', e); process.exit(2); });
