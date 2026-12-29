// The app opens without internet once it has been loaded (service worker + offline data).
// Run via ./run.sh (see README.md).
const { chromium } = require('playwright');
const perfAware = require('./perf-aware.cjs');
const path = require('path');
const emu = require('./emulator.cjs');
const FB = path.join(__dirname, 'node_modules/firebase/');
// (Runs on the usual ports: it tests the app's own files, so nothing in them is swapped.)
const PAGE = emu.WEB + '/index.html?emulator=1';
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms=10000){ const t = Date.now(); while(Date.now()-t < ms){ try{ if(await fn()) return true; }catch(e){} await wait(200); } return false; }

// Settings is a list, and each row opens its own page: like a person would, go to the page that
// holds something (or back to the list) before using it.
async function reachSettings(p, realClick, sel){
  if(typeof sel !== 'string' || /^#settings(Back|Page)/.test(sel)) return;
  const go = await p.locator(sel).first().evaluate(el => {
    if(!document.querySelector('#settingsCard.settings-full')) return null;
    const cat = el.closest('.settings-cat'), inPage = document.getElementById('settingsContent').classList.contains('in-page');
    if(!cat || cat.style.display === 'none') return null;
    if(!el.closest('.settings-cat-body')) return inPage ? { back: true } : null;
    return cat.classList.contains('open') ? null : { back: inPage, open: cat.id };
  }, null, { timeout: 2000 }).catch(()=> null);
  if(!go) return;
  if(go.back){ await realClick('#settingsBackBtn'); await p.waitForTimeout(150); }
  if(go.open){ await realClick(`#${go.open} .settings-row`); await p.waitForTimeout(300); }
}

// Owners reach Tips and Settings through the side menu: like a person would, open it before
// tapping something inside it, and close it before tapping something on the page.
function sideAware(p){
  const realClick = p.click.bind(p);
  p.click = async (sel, opts) => {
    if(typeof sel === 'string' && sel !== '#filterToggle' && sel !== '#sideCloseBtn' && sel !== '#sideBackdrop'){
      // (Found the way Playwright finds it, so selectors like :has-text() work too.)
      // (Asked again if a list was redrawn just then, and the one found is no longer on the page.)
      let inSide = null;
      for(let i = 0; i < 5 && inSide === null; i++) inSide = await p.locator(sel).first().evaluate(el => el.isConnected ? !!el.closest('#sideDrawer') : null, null, { timeout: 3000 }).catch(()=> false);
      const st = await p.evaluate(()=> {
        const d = document.getElementById('sideDrawer');
        return { open: !!(d && d.classList.contains('open')), menu: document.body.classList.contains('has-side-menu'),
          full: !!document.querySelector('#settingsCard.settings-full, #safetyCard.tips-full, #activityCard.tips-full') };
      }).catch(()=> null);
      if(st) st.inSide = inSide;
      if(st && st.inSide && !st.open && st.menu){ await realClick('#filterToggle'); await p.waitForTimeout(300); }
      if(st && !st.inSide && st.open && !st.full){ if(await p.isVisible('#sideCloseBtn')) await realClick('#sideCloseBtn'); else await p.keyboard.press('Escape'); await p.waitForTimeout(300); }
    }
    await reachSettings(p, realClick, sel);
    return realClick(sel, opts);
  };
  // The Filter lives in the side menu: typing into it opens the menu first, and checking
  // something on the page closes the menu first (on a phone it covers the page).
  const realFill = p.fill.bind(p), realIsVisible = p.isVisible.bind(p);
  const menuState = sel => p.locator(sel).first().evaluate(el => { const d = document.getElementById('sideDrawer');
    return { inSide: !!el.closest('#sideDrawer'), open: d.classList.contains('open'), menu: document.body.classList.contains('has-side-menu'),
      full: !!document.querySelector('#settingsCard.settings-full, #safetyCard.tips-full, #activityCard.tips-full, #calcCard.calc-full') }; }, null, { timeout: 2000 }).catch(()=> null);
  p.fill = async (sel, value, opts) => {
    const st = await menuState(sel);
    if(st && st.inSide && !st.open && st.menu){ await realClick('#filterToggle'); await p.waitForTimeout(300); }
    await reachSettings(p, realClick, sel);
    return realFill(sel, value, opts);
  };
  p.isVisible = async (sel, opts) => {
    if(typeof sel === 'string' && !/^#side|^#sideDrawer/.test(sel)){
      const st = await menuState(sel);
      if(st && !st.inSide && st.open && !st.full){ if(await realIsVisible('#sideCloseBtn')) await realClick('#sideCloseBtn'); else await p.keyboard.press('Escape'); await p.waitForTimeout(300); }
    }
    await reachSettings(p, realClick, sel);
    return realIsVisible(sel, opts);
  };
  return p;
}

(async()=>{
  await emu.reset(emu.TEST_ACCOUNTS);
  // a business to open
  await emu.adminWrite('businesses/' + emu.TEST_ACCOUNTS[0].uid, { name:{stringValue:'Offline Shop'}, ownerUid:{stringValue:emu.TEST_ACCOUNTS[0].uid}, ownerEmail:{stringValue:'owner@test.com'} });

  const b = await chromium.launch();
  const c = await b.newContext({ viewport:{ width:390, height:844 } });
  // Serve the libraries locally (also for the service worker's own requests, see run.sh).
  await c.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ path: FB + path.basename(new URL(r.request().url()).pathname), contentType:'text/javascript' }));
  await c.route('https://cdnjs.cloudflare.com/ajax/libs/jspdf/**', r => r.fulfill({ path: path.join(__dirname, 'node_modules/jspdf/dist/jspdf.umd.min.js'), contentType:'text/javascript' }));
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ body:'', contentType:'text/css' }));
  // Settings categories start open in this test (what the page remembers is kept after that).
  await c.addInitScript(()=>{ try{ const k = 'ledger_perfOpen'; if(!localStorage.getItem(k)){ const o = {}; ['setCatAdmin','setCatBusiness','setCatTeam','setCatRates','setCatFees','setCatTips','setCatBackup'].forEach(id => o[id] = true); localStorage.setItem(k, JSON.stringify(o)); } }catch(e){} });
  const p = sideAware(perfAware(await c.newPage())); const errs = []; p.on('pageerror', e => errs.push(e.message));

  await p.goto(PAGE);
  const manifest = await (await fetch(emu.WEB + '/manifest.webmanifest')).json();
  check('the app has an install manifest with icons', manifest.display === 'standalone' && manifest.icons.some(i => i.sizes === '512x512'));
  await p.waitForSelector('#authForm', { state:'visible' });
  await p.click('#authRole button[data-val="owner"]'); await p.fill('#authEmail', 'owner@test.com'); await p.fill('#authPassword', 'secret123'); await p.click('#authSubmit');
  check('owner signs in online', await until(async()=> /^Offline Shop · /.test(await p.textContent('#whoLabel')), 20000), await p.textContent('#whoLabel').catch(()=>''));
  check('service worker takes control', await until(()=> p.evaluate(()=> navigator.serviceWorker.ready.then(()=> !!navigator.serviceWorker.controller)), 15000) || (await p.reload(), await until(()=> p.evaluate(()=> !!navigator.serviceWorker.controller))));
  await until(()=> p.evaluate(async ()=> (await (await caches.open('ledger-v2')).keys()).length >= 8));
  await wait(1500);

  await p.fill('#amount', '4321'); await p.fill('#customerFee', '100'); await p.click('#addBtn');
  check('an entry logged online is saved', await until(async()=> /4,321/.test(await p.textContent('#logList')) && (await p.textContent('#syncBadge')) === 'Connected'), await p.textContent('#syncBadge'));
  await c.setOffline(true);
  await p.reload();
  check('with no internet the app still opens, signed in', await until(async()=> await p.isVisible('#appWrap') && /^Offline Shop · /.test(await p.textContent('#whoLabel')), 20000), await p.textContent('#whoLabel').catch(()=>''));
  if(!(await p.isVisible('#logContent'))) await p.click('#logToggle');
  check('...and shows the saved entries', await until(async()=> /4,321/.test(await p.textContent('#logList'))), (await p.textContent('#logList')).replace(/\s+/g,' ').slice(0,200));
  await p.fill('#amount', '2500'); await p.fill('#customerFee', '100'); await p.click('#addBtn');
  check('...and can log a new entry offline', await until(async()=> /2,500/.test(await p.textContent('#logList'))));
  check('...the status shows it is waiting to upload', await until(async()=> /⏳ 1 to upload/.test(await p.textContent('#syncBadge'))), await p.textContent('#syncBadge'));
  // Closing and reopening the app while offline keeps the entry that hasn't uploaded yet.
  await p.reload();
  await until(()=> p.isVisible('#appWrap'), 20000);
  if(!(await p.isVisible('#logContent'))) await p.click('#logToggle');
  check('...reopening the app offline keeps the not-yet-uploaded entry', await until(async()=> /2,500/.test(await p.textContent('#logList')) && /⏳ 1 to upload/.test(await p.textContent('#syncBadge')), 20000), await p.textContent('#syncBadge'));
  // The calculator works offline.
  await p.click('#calcToggle');
  for(const k of ['clear','1','2','*','3','=']) await p.click(`#calcBody .calc-btn[data-calc="${k}"]`);
  check('...the calculator works offline', (await p.textContent('#calcDisplay')).trim() === '36', await p.textContent('#calcDisplay'));
  await p.click('#calcBackBtn');
  // Settings: a rate change applies straight away offline (it uploads later).
  await p.click('#settingsToggle'); await until(()=> p.isVisible('#billFee'));
  await p.fill('#billFee', '77'); await p.dispatchEvent('#billFee', 'change');
  for(let i = 0; i < 3 && await p.isVisible('#settingsBackBtn'); i++){ await p.click('#settingsBackBtn').catch(()=>{}); await wait(300); }
  await p.click('#typeSeg button[data-val="Bill"]'); await p.fill('#amount', '1000');
  check('...a rate changed offline applies at once', await until(async()=> /77/.test(await p.textContent('#machineBreakdown')) || /77/.test(await p.textContent('#machineTotal'))), (await p.textContent('#machineTotal')) + ' / ' + (await p.textContent('#machineBreakdown')));
  await p.fill('#amount', ''); await p.click('#typeSeg button[data-val="Withdrawal"]');
  await p.click('#settingsToggle'); await until(()=> p.isVisible('#ownerUsernameInput'));
  // Something that truly needs the server says so instead of hanging.
  await p.fill('#ownerUsernameInput', 'offlinetest'); await p.click('#ownerUsernameBtn');
  check('...an action that needs the server says it needs internet (no endless "Saving…")', await until(async()=> /needs an internet connection/.test(await p.textContent('#ownerUsernameStatus'))), await p.textContent('#ownerUsernameStatus'));
  await p.fill('#ownerUsernameInput', '');
  for(let i = 0; i < 3 && await p.isVisible('#settingsBackBtn'); i++){ await p.click('#settingsBackBtn').catch(()=>{}); await wait(300); }
  // A CSV report downloads offline.
  await p.click('#summaryToggle');
  for(const id of ['perfReports']) if(!(await p.$eval('#'+id, e=>e.classList.contains('open')))) await p.click('#'+id+' .perf-section-toggle');
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 10000 }).catch(()=>null), p.click('#csvBtn')]);
  check('...a CSV report downloads offline', !!dl);
  const [pdf] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }).catch(()=>null), p.click('#downloadPdfBtn')]);
  check('...a PDF report downloads offline', !!pdf && /\.pdf$/i.test(pdf.suggestedFilename()), pdf ? pdf.suggestedFilename() : 'no download');
  await c.setOffline(false);
  check('it uploads when the internet is back', await until(async()=> (await p.textContent('#syncBadge')) === 'Connected', 30000), await p.textContent('#syncBadge'));
  // and the owner's data really reached the server
  const n = await fetch(`${emu.DB}/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${emu.TEST_ACCOUNTS[0].uid}/transactions`, { headers:{ Authorization:'Bearer owner' } }).then(r=>r.json());
  check('...both entries are on the server', (n.documents || []).length === 2, String((n.documents || []).length));

  // ---------- a signal, but nothing gets through ----------
  // The phone says it's online, while every request hangs: the page, the libraries and Firebase.
  await wait(1500);
  const stuck = [], hang = r => { stuck.push(r); }, letGo = ()=> Promise.all(stuck.splice(0).map(r => r.abort().catch(()=>{}))); // (they fail once the connection changes, as on a phone)
  await c.route('**/*', hang); let t0 = Date.now();
  await p.goto(PAGE, { waitUntil: 'commit', timeout: 20000 }).catch(e => console.log('goto', e.message.slice(0, 200)));
  check('on a connection where nothing loads, the app opens from its saved copy', await until(async()=> await p.isVisible('#appWrap') && /^Offline Shop · /.test(await p.textContent('#whoLabel')), 15000), ((Date.now() - t0) / 1000).toFixed(1) + 's');
  check('...within a few seconds', Date.now() - t0 < 9000, ((Date.now() - t0) / 1000).toFixed(1) + 's');
  check('...it is not online in name only: the status says the internet is weak', await until(async()=> (await p.textContent('#syncBadge')) === 'Weak internet', 15000), await p.textContent('#syncBadge'));
  if(!(await p.isVisible('#logContent'))) await p.click('#logToggle');
  check('...with the saved entries', await until(async()=> /4,321/.test(await p.textContent('#logList'))));
  await p.fill('#amount', '3300'); await p.fill('#customerFee', '100'); await p.click('#addBtn');
  check('...and a new entry is logged, waiting to upload', await until(async()=> /3,300/.test(await p.textContent('#logList')) && /⏳ 1 to upload/.test(await p.textContent('#syncBadge'))), await p.textContent('#syncBadge'));
  // Money owed and a daily report are kept on the phone too.
  await p.click('#pendingToggle'); await p.click('#pendingNewBtn'); await p.fill('#pendingName', 'Weak Net'); await p.fill('#pendingPhone', '08031234567'); await p.fill('#pendingAmount', '1500'); await p.click('#pendingAddBtn');
  check('...money owed is added', await until(async()=> /Weak Net/.test(await p.textContent('#pendingList'))), (await p.textContent('#pendingStatus')));
  await p.click('#countToggle'); await until(async()=> !(await p.isDisabled('#countSaveBtn')), 15000);
  await p.click('#countPart button[data-val="afternoon"]');
  for(const i of await p.$$('#countFields input[data-key]')) await i.fill('1000');
  await p.click('#countSaveBtn'); await wait(500); await p.click('#countSaveBtn');
  check('...and a daily report is saved', await until(async()=> /Afternoon total/.test(await p.textContent('#countResult')), 15000), (await p.textContent('#countStatus')) + ' ' + (await p.textContent('#countResult')).slice(0, 80));
  await c.unroute('**/*', hang); await letGo();
  check('...it uploads by itself once the internet is good again', await until(async()=> (await p.textContent('#syncBadge')) === 'Connected', 75000), await p.textContent('#syncBadge'));
  const onServer = async what => { const r = await fetch(`${emu.DB}/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${emu.TEST_ACCOUNTS[0].uid}/${what}`, { headers:{ Authorization:'Bearer owner' } }).then(r => r.json()); return (r.documents || []).length; };
  check('...along with the money owed and the report', await until(async()=> await onServer('transactions') === 3 && await onServer('pending') === 1 && await onServer('counts') === 1, 20000), [await onServer('transactions'), await onServer('pending'), await onServer('counts')].join());
  // An update that only half arrives isn't used; the next good load brings it.
  const html = await (await fetch(emu.WEB + '/index.html')).text(), title = () => p.evaluate(()=> document.title);
  const newer = r => r.fulfill({ body: html.replace(/<title>[^<]*/, '<title>Newer').replace(/app\.js\?v=\w{8}/, 'app.js?v=00000000'), contentType: 'text/html' }), isPage = u => /\/index\.html/.test(u.pathname);
  const wasTitle = await title(); await c.route(isPage, newer); await p.reload();
  check('a new page whose app.js has not arrived yet is left for later, and the app still opens', await until(()=> p.isVisible('#appWrap'), 20000) && (await title()) === wasTitle, await title());
  await c.unroute(isPage, newer);
  const good = r => r.fulfill({ body: html.replace(/<title>[^<]*/, '<title>Newer'), contentType: 'text/html' }); await c.route(isPage, good); await p.reload();
  check('...and a whole one is used at once', await until(async()=> (await title()) === 'Newer' && await p.isVisible('#appWrap'), 20000), await title());
  await c.unroute(isPage, good);
  // A tab left open moves to the newer version by itself, but not while something is being typed.
  await p.reload(); await until(()=> p.isVisible('#appWrap'), 20000);
  await p.evaluate(()=> ['#countDay', '#authEmail'].forEach(s =>{ const e = document.querySelector(s); if(s === '#authEmail') e.value = 'owner@test.com'; e.dispatchEvent(new Event('input', { bubbles: true })); })); // (a day picked and a login typed earlier don't hold it back)
  const js2 = await (await fetch(emu.WEB + '/app.js')).text() + '\n// newer', v2 = require('crypto').createHash('sha256').update(js2).digest('hex').slice(0, 8);
  const isRoot = u => /^\/(index\.html)?$/.test(u.pathname), root2 = r => r.fulfill({ body: html.replace(/app\.js\?v=\w{8}/, 'app.js?v=' + v2), contentType: 'text/html' });
  const isJs2 = u => u.pathname === '/app.js' && u.search === '?v=' + v2, runs = () => p.evaluate(()=> document.querySelector('script[src*="app.js"]').src.split('=')[1]);
  const comeBack = () => p.evaluate(()=>{ window.__same = true; document.dispatchEvent(new Event('visibilitychange')); });
  await comeBack(); await wait(5000);
  check('coming back with nothing new does not refresh', await p.evaluate(()=> window.__same === true));
  await c.route(isJs2, r => r.fulfill({ body: js2, contentType: 'text/javascript' })); await c.route(isRoot, root2);
  await p.fill('#amount', '7000'); await p.evaluate(()=> document.activeElement.blur()); await wait(10500); await comeBack();
  check('a newer version is saved on the phone first', await until(()=> p.evaluate(async v => !!(await (await caches.open('ledger-v2')).match(new URL('app.js?v=' + v, location.href).href)), v2), 15000));
  await wait(6000);
  check('...it waits while an amount is typed in', (await p.evaluate(()=> window.__same === true)) && (await p.inputValue('#amount')).replace(/,/g, '') === '7000' && (await runs()) !== v2, await runs());
  await p.fill('#amount', ''); await p.evaluate(()=> document.activeElement.blur());
  check('...then the open tab refreshes itself to it', await until(async()=> (await runs()) === v2 && await p.isVisible('#appWrap'), 20000), await runs());
  await p.evaluate(()=>{ window.__same = true; }); await wait(5000);
  check('...once, not again and again', await p.evaluate(()=> window.__same === true));
  await c.unroute(isRoot, root2);
  // An owner's other shop, never opened on this phone before, still opens with no internet.
  const own2 = emu.TEST_ACCOUNTS[0].uid, str = v => ({ stringValue: v });
  await emu.adminWrite(`businesses/${own2}-2`, { name: str('Other Shop'), ownerUid: str(own2), ownerName: str(''), ownerEmail: str('owner@test.com'), ownerPhone: str('') });
  await emu.adminWrite(`businesses/${own2}-2/staff/${own2}`, { name: str('Owner') });
  const goShop = async name => { await p.click('#shopsBtn'); await p.click(`#sheetBody [data-shop]:has(b:text-is("${name}"))`); return until(async()=> await p.isVisible('#appWrap') && (await p.textContent('#whoLabel')).startsWith(name + ' · '), 20000); };
  await p.click('#shopsBtn'); await until(async()=> (await p.locator('#sheetBody [data-shop]').count()) === 2); await p.click('#sheetClose'); await wait(3000);
  await c.setOffline(true);
  check('with no internet, an owner can still switch to their other shop', await goShop('Other Shop'), await p.evaluate(()=> document.body.innerText.slice(0, 160)));
  await p.fill('#amount', '6100'); await p.fill('#customerFee', '100'); await p.click('#addBtn');
  check('...log in it', await until(async()=> /⏳ 1 to upload/.test(await p.textContent('#syncBadge'))), await p.textContent('#syncBadge'));
  check('...and go back', await goShop('Offline Shop'), await p.textContent('#whoLabel'));
  await c.setOffline(false);
  const inOther = async ()=> ((await (await fetch(`${emu.DB}/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${own2}-2/transactions`, { headers: { Authorization: 'Bearer owner' } })).json()).documents || []).length;
  check('...and what was logged there uploads when the internet is back, though this shop is open', await until(async()=> await inOther() === 1, 60000), String(await inOther()));
  // A phone that has never opened this shop can't tell whether the login has access until Firebase answers.
  const c2 = await b.newContext({ viewport:{ width:390, height:844 }, serviceWorkers:'block' });
  await c2.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ path: FB + path.basename(new URL(r.request().url()).pathname), contentType:'text/javascript' }));
  // Nothing from the real internet: a slow answer there would hold up the page.
  const offWeb = async ()=>{ await c2.route('https://fonts.googleapis.com/**', r => r.fulfill({ body:'', contentType:'text/css' })); await c2.route('https://cdnjs.cloudflare.com/**', r => r.fulfill({ path: path.join(__dirname, 'node_modules/jspdf/dist/jspdf.umd.min.js'), contentType:'text/javascript' })); };
  await offWeb();
  await c2.route(u => u.port === '8080', hang); const q = await c2.newPage(); q.on('pageerror', e => errs.push(e.message));
  await q.goto(PAGE, { waitUntil: 'commit' }); await q.waitForSelector('#authForm', { state:'visible' });
  await q.click('#authRole button[data-val="owner"]'); await q.fill('#authEmail', 'owner@test.com'); await q.fill('#authPassword', 'secret123'); await q.click('#authSubmit');
  check('a new phone on a weak connection says so, not that the login has no access', await until(async()=> /internet is weak/.test(await q.evaluate(()=> document.body.innerText)), 25000), (await q.evaluate(()=> document.body.innerText)).slice(0, 160).replace(/\s+/g, ' '));
  await c2.unrouteAll({ behavior: 'ignoreErrors' }); await letGo(); await c2.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ path: FB + path.basename(new URL(r.request().url()).pathname), contentType:'text/javascript' }));
  await offWeb();
  await q.evaluate(()=>{ window.__asked = false; new MutationObserver(()=>{ if(document.getElementById('setupForm').offsetParent) window.__asked = true; }).observe(document.body, { subtree: true, childList: true, attributes: true }); });
  check('...and the ledger opens by itself when it gets through', await until(()=> q.isVisible('#appWrap'), 75000), (await q.evaluate(()=> document.body.innerText)).slice(0, 120).replace(/\s+/g, ' '));
  await wait(2500); check('...without ever asking an owner to set up a new business', !(await q.evaluate(()=> window.__asked)) && await q.isVisible('#appWrap'));
  // Chrome on an iPhone may run no sw.js: an open tab still moves to the newer version by itself.
  check('this browser has no service worker', await q.evaluate(()=> !(navigator.serviceWorker && navigator.serviceWorker.controller)));
  await c2.route(isJs2, r => r.fulfill({ body: js2, contentType: 'text/javascript' })); await c2.route(isRoot, root2);
  await q.evaluate(()=>{ window.__same = true; document.activeElement.blur(); }); await wait(3500); await q.evaluate(()=> document.dispatchEvent(new Event('visibilitychange')));
  check('...and an open tab there still moves to the newer version', await until(async()=> (await q.evaluate(()=> window.__same !== true && document.querySelector('script[src*="app.js"]').src.split('=')[1])) === v2, 25000));
  check('no page errors', errs.length === 0, errs.join(' | ').slice(0, 300));
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  await b.close(); process.exit(failures ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
