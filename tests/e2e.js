// Browser tests for the whole app, against the local emulators. Run via ./run.sh (see README.md).
const { chromium } = require('playwright');
const perfAware = require('./perf-aware.cjs');
const path = require('path'); const fs = require('fs');
const emu = require('./emulator.cjs');
const FB = path.join(__dirname, 'node_modules/firebase/');
const JSPDF = path.join(__dirname, 'node_modules/jspdf/dist/jspdf.umd.min.js');
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const PAGE = emu.WEB + '/index.html?emulator=1';
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };
async function ctx(b, name){
  // Service workers are tested separately (pwa.js); here they'd get in the way of the routes below.
  const c = await b.newContext({ viewport:{width:390,height:844}, colorScheme:'light', serviceWorkers:'block', acceptDownloads:true }); await emu.usePorts(c);
  await c.route('https://www.gstatic.com/firebasejs/**', r => { const f = path.basename(new URL(r.request().url()).pathname); r.fulfill({ path: FB + f, contentType:'text/javascript' }); });
  await c.route('https://cdnjs.cloudflare.com/ajax/libs/jspdf/**', r => r.fulfill({ path: JSPDF, contentType:'text/javascript' }));
  await c.route('https://fonts.googleapis.com/**', r => r.abort());
  // Performance Overview's Filter / Summary / Reports panels and the Settings categories start
  // open in these tests (once: after that, what the page remembers is kept).
  await c.addInitScript(()=>{ try{ const k = 'ledger_perfOpen'; if(!localStorage.getItem(k)){ const o = { perfFilters:true, perfTotals:true, perfReports:true }; ['setCatAdmin','setCatBusiness','setCatTeam','setCatRates','setCatFees','setCatTips','setCatBackup'].forEach(id => o[id] = true); localStorage.setItem(k, JSON.stringify(o)); } }catch(e){} });
  await c.addInitScript(()=>{ window.__appShown = false; document.addEventListener('DOMContentLoaded', ()=>{ const el = document.getElementById('appWrap'); new MutationObserver(()=>{ if(el.style.display !== 'none') window.__appShown = true; }).observe(el, { attributes:true, attributeFilter:['style'] }); }); });
  const p = sideAware(perfAware(await c.newPage())); p.errs = []; p.on('pageerror', e => p.errs.push(name+': '+e.message));
  p.on('console', m => { if(m.type()==='error' && !/net::ERR|Failed to load resource/.test(m.text())) p.errs.push(name+' console: '+m.text().slice(0,200)); });
  return { c, p };
}
async function signIn(p, email, pw, as){ await p.goto(PAGE); await p.waitForSelector('#authForm', { state:'visible' });
  await p.click(`#authRole button[data-val="${as || (email.startsWith('owner') ? 'owner' : 'staff')}"]`);
  await p.fill('#authEmail', email); await p.fill('#authPassword', pw); await p.click('#authSubmit'); }
async function logTx(p, type, amount, fee){
  await p.click(`#typeSeg button[data-val="${type}"]`); await p.fill('#amount', amount); await p.fill('#customerFee', fee); await p.click('#addBtn');
}
const logCount = p => p.$$eval('#logList .log-item:not(.deleted)', e => e.length);
const wait = ms => new Promise(r => setTimeout(r, ms));
// Taps a "tap again" button twice. Its list can redraw between the two taps (a save arriving),
// which takes the first tap back, so the button is found afresh and tapped again if needed.
async function tapTwice(find){
  for(let i = 0; i < 6; i++){
    const first = await find(); if(!first) return;
    try{ await first.click({ timeout: 3000 }); await wait(500);
      const again = await find(); if(!again) return;
      if(await again.evaluate(el => el.dataset.armed === '1')){ await again.click({ timeout: 3000 }); return; }
    }catch(e){ /* redrawn mid-tap: try again */ }
  }
}
async function until(fn, ms=8000){ const t = Date.now(); while(Date.now()-t < ms){ try{ if(await fn()) return true; }catch(e){} await wait(200); } return false; }
// Back leads to the menu; close that too, to be on the home page again.
const leaveSettings = async p =>{
  // (From a page inside Settings the X goes to the list first.)
  for(let i = 0; i < 3 && await p.isVisible('#settingsBackBtn'); i++){ await p.click('#settingsBackBtn'); await wait(300); }
  if(await p.isVisible('#sideCloseBtn')) await p.click('#sideCloseBtn');
  await until(async()=> !(await p.isVisible('#sideDrawer')));
};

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
    if(typeof sel === 'string' && sel !== '#filterToggle' && sel !== '#sideCloseBtn'){
      // (Found the way Playwright finds it, so selectors like :has-text() work too.)
      // (Asked again if a list was redrawn just then, and the one found is no longer on the page.)
      let inSide = null;
      for(let i = 0; i < 5 && inSide === null; i++) inSide = await p.locator(sel).first().evaluate(el => el.isConnected ? !!el.closest('#sideDrawer') : null, null, { timeout: 3000 }).catch(()=> false);
      const st = await p.evaluate(()=> {
        const d = document.getElementById('sideDrawer');
        return { open: !!(d && d.classList.contains('open')), menu: document.body.classList.contains('has-side-menu'),
          full: !!document.querySelector('#settingsCard.settings-full, #safetyCard.tips-full, #activityCard.tips-full, #calcCard.calc-full') };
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
  // (Something looked up to be used: only what is on another Settings page is gone to.)
  for(const find of ['$', '$$']){ const real = p[find].bind(p); p[find] = async sel => { await reachSettings(p, realClick, sel); return real(sel); }; }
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
  const b = await chromium.launch();
  // ---------- the original ledger, before businesses ----------
  const admin = emu.adminWrite;
  const tenDaysAgo = new Date(Date.now() - 10*86400e3).toISOString();
  await admin('staff/LDtRV9smFfdcudaBjiWixXyyg9A2', { name:{ stringValue:'Test Staff' } });
  await admin('transactions/oldtop-1', { id:{stringValue:'oldtop-1'}, loggedBy:{ stringValue:'LDtRV9smFfdcudaBjiWixXyyg9A2' }, loggedByName:{stringValue:'Test Staff'}, deleted:{ booleanValue:false }, date:{ stringValue: tenDaysAgo }, createdAt:{ timestampValue: tenDaysAgo }, provider:{stringValue:'Moniepoint'}, type:{stringValue:'Withdrawal'}, amount:{integerValue:'4000'}, customerFee:{integerValue:'100'}, baseFee:{integerValue:'20'}, providerFee:{integerValue:'60'}, netProfit:{integerValue:'40'} });

  // a salesperson signing in before the owner has moved the ledger
  const Early = await ctx(b, 'early'); const ep = Early.p;
  await signIn(ep, 'staff@test.com', 'secret123');
  check('salesperson before the move is told to wait for the owner', await until(async()=> /moving to the new version/.test(await ep.textContent('#authBlocked'))), await ep.textContent('#authBlocked'));
  await Early.c.close();

  // ---------- owner ----------
  const O = await ctx(b, 'owner'); const op = O.p;
  const now = Date.now();
  const legacy = [
    { id:'legacy-1', date:new Date(now-60*86400e3).toISOString(), provider:'Moniepoint', type:'Withdrawal', amount:50000, customerFee:500, baseFee:100, vatAmt:0, stampAmt:0, autosaveAmt:40, providerFee:140, netProfit:360 },
    { id:'legacy-2', date:new Date(now-3*86400e3).toISOString(), provider:'Opay', type:'Transfer', amount:20000, customerFee:300, baseFee:20, vatAmt:1.5, stampAmt:50, autosaveAmt:0, providerFee:71.5, netProfit:228.5 },
    { id:'legacy-3', date:new Date(now-1*86400e3).toISOString(), provider:'Moniepoint', type:'Withdrawal', amount:10000, customerFee:200, baseFee:50, vatAmt:0, stampAmt:0, autosaveAmt:40, providerFee:90, netProfit:110 }
  ];
  await op.addInitScript(l => { if(!localStorage.getItem('seeded')){ localStorage.setItem('ledger_transactions', JSON.stringify(l)); localStorage.setItem('seeded','1'); } }, legacy);
  await signIn(op, 'owner@test.com', 'wrong-pass');
  check('wrong password is rejected with a clear message', await until(async()=> (await op.textContent('#authStatus')) === 'Wrong email or password.'), await op.textContent('#authStatus'));
  await op.fill('#authPassword','secret123'); await op.click('#authSubmit');
  check('original owner is asked to name their business', await until(()=> op.isVisible('#setupForm')) && /moves into it/.test(await op.textContent('#setupIntro')));
  await op.fill('#setupBizName', 'Triumph Ventures'); await op.fill('#setupOwnerName', 'Uweribe'); await op.click('#setupSubmit');
  check('setup without ticking the terms box is refused', await until(async()=> /Tick the box to agree/.test(await op.textContent('#authStatus'))) && !(await op.isVisible('#appWrap')), await op.textContent('#authStatus'));
  await op.check('#setupTerms'); await op.click('#setupSubmit');
  check('owner signs in and sees the app', await until(()=> op.isVisible('#appWrap'), 20000));
  check('header shows the business', await until(async()=> /^Triumph Ventures · /.test(await op.textContent('#whoLabel'))), await op.textContent('#whoLabel'));
  check('owner has Performance Overview in the bottom row; Tips and Settings are in the side menu, not on the page', await op.isVisible('#summaryToggle') && !(await op.isVisible('#settingsCard')) && !(await op.isVisible('#safetyCard')) && await op.evaluate(()=> ['safetyCard','settingsCard'].every(id => document.getElementById('sideCards').contains(document.getElementById(id)))));
  await op.evaluate(()=> scrollTo(0, 400)); await op.evaluate(()=> document.getElementById('homeBtn').click()); check('the Ledger logo only goes home, to the top, and opens nothing', await until(()=> op.evaluate(()=> scrollY === 0)) && !(await op.isVisible('#sideDrawer')) && await op.getAttribute('#homeBtn', 'aria-label') === 'Home');
  await op.click('#filterToggle');
  check('...the Filter icon opens the side menu with Tips and Settings', await until(async()=> await op.isVisible('#sideDrawer') && await op.isVisible('#safetyToggle') && await op.isVisible('#settingsToggle')));
  const drawerBox = () => op.evaluate(()=>{ const r = document.getElementById('sideDrawer').getBoundingClientRect(); return { left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height), vw: innerWidth, vh: innerHeight }; });
  check('...and on a phone it fills the screen', await until(async()=>{ const d = await drawerBox(); return d.left === 0 && d.width === d.vw && d.height >= d.vh; }), JSON.stringify(await drawerBox()));
  const pageBehindHidden = () => op.evaluate(()=> [...document.querySelectorAll('#appWrap :is(.top-bar, .top-context, .legal-footer, .dashboard-row > .card, .stack-col > .card)')].every(e => getComputedStyle(e).visibility === 'hidden'));
  check('...with the page behind it hidden once it has slid in (nothing shows through after an iPhone back swipe)', await until(pageBehindHidden));
  await op.goBack();
  check("...so does the phone's back button", await until(async()=> !(await op.isVisible('#sideDrawer')) && await op.isVisible('#appWrap')));
  check('...and the page is back straight away', !(await op.evaluate(()=> ['.top', '.dashboard-row', '.legal-footer'].some(c => getComputedStyle(document.querySelector('#appWrap > ' + c)).visibility === 'hidden'))));
  await op.click('#filterToggle'); await until(()=> op.isVisible('#sideDrawer')); await op.click('#sideCloseBtn');
  check('...and the × button', await until(async()=> !(await op.isVisible('#sideDrawer'))));
  // team names + import
  await fetch(emu.DB + '/v1/projects/ledger-3c7f0/databases/(default)/documents/staff/LDtRV9smFfdcudaBjiWixXyyg9A2', { method:'PATCH', headers:{ Authorization:'Bearer owner', 'Content-Type':'application/json' }, body: JSON.stringify({ fields:{ name:{ stringValue:'Test Staff' } } }) });
  await op.click('#settingsToggle');
  check('settings open without a password', await op.isVisible('#settingsContent'));
  check('import offers the 3 old transactions', await until(async()=> (await op.textContent('#importBtn')) === 'Upload 3 transactions'), await op.textContent('#importBtn'));
  const names = await op.$$('#teamInputs input');
  await names[0].fill('Uweribe'); await names[0].dispatchEvent('change');
  await op.click('#importBtn');
  check('old transactions upload', await until(async()=> /Uploaded 3 transactions/.test(await op.textContent('#importStatus'))), await op.textContent('#importStatus'));
  check('once uploaded, the old-records box goes away', await until(async()=> !(await op.isVisible('#importSection'))));
  check('header shows owner name', await until(async()=> (await op.textContent('#whoLabel')) === 'Triumph Ventures · Uweribe · OWNER'), await op.textContent('#whoLabel'));
  await leaveSettings(op);

  // ---------- staff ----------
  const St = await ctx(b, 'staff'); const sp = St.p;
  await signIn(sp, 'staff@test.com', 'secret123', 'owner');
  check('salesperson login with "Business Owner" chosen is refused', await until(async()=> /STAFF login — choose "STAFF"/.test(await sp.textContent('#authStatus'))), await sp.textContent('#authStatus'));
  check('...and stays on the sign-in screen', await sp.isVisible('#authForm') && !(await sp.isVisible('#appWrap')));
  check('...and the app never appeared, not even briefly', (await sp.evaluate(()=> window.__appShown)) === false);
  await signIn(sp, 'staff@test.com', 'secret123');
  check('staff signs in', await until(()=> sp.isVisible('#appWrap')));
  check('staff header shows their name', await until(async()=> (await sp.textContent('#whoLabel')) === 'Triumph Ventures · Test Staff · STAFF'), await sp.textContent('#whoLabel'));
  check('staff sees the total deducted box', await sp.isVisible('#machineTotal'));
  check('staff has Performance Overview in the bottom row (with money in/out in it); Tips are in the side menu, not on the page; no Settings', await sp.isVisible('#summaryToggle') && !!(await sp.$('#perfFilters #volumeBody')) && !(await sp.isVisible('#safetyCard')) && !!(await sp.$('#sideCards #safetyCard')) && !(await sp.$('#sideCards #settingsCard')) && await sp.evaluate(()=> document.body.classList.contains('has-side-menu')) && !(await sp.isVisible('#settingsCard')));
  await sp.click('#filterToggle');
  check("...tapping the logo opens the staff's menu, titled Filter, with the Tips icon and no Settings", await until(()=> sp.isVisible('#safetyToggle')) && (await sp.textContent('#sideDrawer .side-title')) === 'Filter' && await sp.isVisible('#periodTabs') && !(await sp.isVisible('#settingsToggle')));
  await sp.click('#safetyToggle');
  check('...which open full screen', await until(()=> sp.evaluate(()=> document.getElementById('safetyCard').classList.contains('tips-full'))));
  await sp.click('#tipsBackBtn');
  check('...and Back returns to the menu', await until(async()=> !(await sp.evaluate(()=> document.getElementById('safetyCard').classList.contains('tips-full')))) && await sp.isVisible('#sideDrawer'));
  await sp.click('#sideCloseBtn'); await until(async()=> !(await sp.isVisible('#sideDrawer'))); await wait(400);
  check('staff have the Filter and Tips icons only, and the logo', (await sp.$$eval('#topNav button', l => l.filter(e => e.offsetParent).map(e => e.dataset.page || 'logo').join())) === 'filter,logo,tips'); await sp.screenshot({ path: path.join(OUT, 'icons-staff.png') });
  await logTx(sp, 'Withdrawal', '20000', '300');
  await logTx(sp, 'Transfer', '15000', '250');
  check('staff sees its 2 entries', await until(async()=> (await logCount(sp)) === 2), String(await logCount(sp)));
  check('staff see the cost of each entry in the log', await until(async()=> /cost -₦/.test(await sp.textContent('#logList'))), (await sp.textContent('#logList')).replace(/\s+/g,' ').slice(0,160));
  const staffRowText = await sp.textContent('#logList .log-item');
  check('staff log shows profit and cost', /cost -₦/.test(staffRowText) && /profit\s*₦/i.test(staffRowText), staffRowText.replace(/\s+/g,' ').slice(0,140));

  // ---------- owner sees them live ----------
  await op.click('#logToggle');
  check('owner sees staff entries live (+ 1 imported from yesterday? no: today only)', await until(async()=> (await logCount(op)) === 2), String(await logCount(op)));
  const ownerRow = (await op.textContent('#logList .log-item')).replace(/\s+/g,' ');
  check('owner row says who logged it and shows cost', /by: Test Staff/.test(ownerRow) && /cost/.test(ownerRow), ownerRow.slice(0,160));
  // Tapping an entry shows its details; tapping again hides them.
  const ownerEntry = op.locator('#logList .log-item').first();
  check('an entry starts with its details hidden', !(await ownerEntry.locator('.log-details').isVisible()) && (await ownerEntry.locator('.log-main').getAttribute('aria-expanded')) === 'false');
  await ownerEntry.locator('.log-main').click();
  const ownerDetails = await ownerEntry.locator('.log-details').innerText().catch(()=> '');
  check('tapping an entry shows its details', await ownerEntry.locator('.log-details').isVisible() && /Transaction/.test(ownerDetails) && /Service fee/.test(ownerDetails) && /Logged by\s*Test Staff/.test(ownerDetails) && /Date and time/.test(ownerDetails), ownerDetails.replace(/\s+/g,' ').slice(0,200));
  check('...including the cost breakdown for the owner', /Base fee/.test(ownerDetails) && /Total cost/.test(ownerDetails), ownerDetails.replace(/\s+/g,' ').slice(0,200));
  await ownerEntry.locator('.log-main').click();
  check('tapping it again hides them', !(await ownerEntry.locator('.log-details').isVisible()) && (await ownerEntry.locator('.log-main').getAttribute('aria-expanded')) === 'false');
  const staffEntry = sp.locator('#logList .log-item').first();
  await staffEntry.locator('.log-main').click();
  const staffDetails = await staffEntry.locator('.log-details').innerText().catch(()=> '');
  check('staff see the details too, without the owner-only cost breakdown', /Service fee/.test(staffDetails) && /Profit|Loss/.test(staffDetails) && !/Base fee|Total cost|Auto-save/.test(staffDetails), staffDetails.replace(/\s+/g,' ').slice(0,200));
  check('...and still see the cost line on the entry', /cost -₦/.test(await staffEntry.locator('.log-main').innerText()));
  await staffEntry.locator('.log-main').click();
  await op.click('#summaryToggle');
  check('owner totals today = 2 transactions', await until(async()=> (await op.textContent('#txCount')).startsWith('2 transactions')), await op.textContent('#txCount'));

  // ---------- staff deletes (two taps), owner still sees it ----------
  await sp.click('#logList .del');
  check('one tap on delete only asks to confirm', /tap again to delete/.test(await sp.textContent('#logList .del')) && (await logCount(sp)) === 2, await sp.textContent('#logList .del'));
  await wait(3300);
  check('...and goes back to "delete" if not confirmed', (await sp.textContent('#logList .del')).trim() === 'delete' && (await logCount(sp)) === 2);
  await sp.click('#logList .del'); await wait(400); await sp.click('#logList .del');
  check('staff no longer sees deleted entry', await until(async()=> (await logCount(sp)) === 1));
  check('owner sees it struck through with who deleted it', await until(async()=> /Deleted by Test Staff/.test(await op.textContent('#logList'))));
  check('owner totals drop to 1', await until(async()=> (await op.textContent('#txCount')).startsWith('1 transaction')), await op.textContent('#txCount'));
  await op.click('#logList .restore');
  check('owner restore brings it back for staff', await until(async()=> (await logCount(sp)) === 2));

  // ---------- Activity (owner): who's on, last sign-ins, deletes ----------
  await op.click('#filterToggle'); await until(()=> op.isVisible('#activityToggle'));
  check('the heading and the menu show the logo, without the word Ledger', await op.evaluate(()=>{ const h = document.querySelector('.top-bar h1'); return h.textContent === 'Ledger' && h.getBoundingClientRect().width <= 1 && document.querySelectorAll('.top-right #homeBtn svg rect').length === 2; }));
  check("the owner's menu is titled Filter", (await op.textContent('#sideDrawer .side-title')) === 'Filter');
  check('the Filter is grouped by Period, Terminal and Logged by', (await op.$$eval('.filter-label', l => l.filter(e => e.offsetParent).map(e => e.textContent).join())) === 'Period,Terminal,Logged by');
  check('...with Activity, Settings and Tips as icons, and its own filled in', (await op.$$eval('#topNav button', l => l.filter(e => e.offsetParent).map(e => e.dataset.page || 'logo').join())) === 'filter,activity,settings,logo,tips' && await op.getAttribute('#filterToggle', 'aria-current') === 'page');
  await op.click('#sideCloseBtn'); await until(async()=> !(await op.isVisible('#sideDrawer')));
  if(!(await op.isVisible('#summaryContent'))) await op.click('#summaryToggle');
  check('Performance Overview says what the Filter is set to', /^Showing: .+Providers: All.*Logged by: .+/.test((await op.textContent('#filterSummaryText')).trim()), await op.textContent('#filterSummaryText'));
  if(!(await op.isVisible('#logContent'))) await op.click('#logToggle');
  check('Transaction Log says the same', (await op.textContent('#logFilterSummary .filter-summary-text')) === (await op.textContent('#filterSummaryText')));
  check('...each on a line of its own, the values lined up', await op.evaluate(()=>{ const r = [...document.querySelectorAll('#logFilterSummary strong')].map(e => e.getBoundingClientRect()); return r.length === 3 && new Set(r.map(x => Math.round(x.left))).size === 1 && r[0].bottom <= r[1].top && r[1].bottom <= r[2].top; }));
  check('...with Change on the Logged by line', await op.evaluate(()=>{ const y = q => { const r = document.querySelector('#logFilterSummary ' + q).getBoundingClientRect(); return r.top + r.height / 2; }; return Math.abs(y('.filter-summary-change') - y('strong:last-child')) < 1; }));
  await op.click('#logFilterSummary');
  check('...and tapping it opens the Filter too', await until(()=> op.isVisible('#periodTabs')));
  await op.click('#periodTabs button[data-val="week"]');
  check('...a new period shows in both', await until(()=> op.evaluate(()=> [...document.querySelectorAll('.filter-summary-text')].map(e => e.textContent).filter(t => /^Showing: This weekProviders: /.test(t)).length === 2)));
  await op.click('#periodTabs button[data-val="today"]');
  await op.click('#sideCloseBtn'); await until(async()=> !(await op.isVisible('#sideDrawer')));
  // Apply goes back to the list it was opened from.
  const applyFrom = async (bar, card) =>{
    await op.evaluate(()=> window.scrollTo(0, document.documentElement.scrollHeight));
    await op.click(bar); await until(()=> op.isVisible('#periodTabs')); await op.click('#periodTabs button[data-val="custom"]');
    await op.click('#applyDateFilterBtn'); await until(async()=> !(await op.isVisible('#sideDrawer'))); await wait(500);
    return op.evaluate(([bar, card])=>{ const r = document.querySelector(bar).getBoundingClientRect(), t = document.querySelector(card).getBoundingClientRect(); return { closed: !document.documentElement.classList.contains('side-open'), bar: Math.round(r.top), card: Math.round(t.top), head: Math.round(document.querySelector('.top-bar').getBoundingClientRect().bottom), high: innerHeight, text: document.querySelector(bar).textContent, step: !!(history.state && history.state.ledgerSide) }; }, [bar, card]);
  };
  const backAt = g => g.closed && !g.step && g.card >= g.head - 1 && g.bar < g.high && /^Showing: \d/.test(g.text);
  let back = await applyFrom('#logFilterSummary', '#txLogCard');
  check('Apply goes back to Transaction Log when the Filter was opened from it', backAt(back), JSON.stringify(back));
  back = await applyFrom('#filterSummary', '#perfCard');
  check('...and to Performance Overview when it was opened from there', back.closed && !back.step && back.card === 0 && /^Showing: \d/.test(back.text), JSON.stringify(back));
  await op.click('#logFilterSummary'); await until(()=> op.isVisible('#periodTabs')); await op.click('#periodTabs button[data-val="today"]');
  await op.click('#sideCloseBtn'); await until(async()=> !(await op.isVisible('#sideDrawer')));
  await op.click('#filterSummary');
  check('...and tapping it opens the Filter in the side menu', await until(()=> op.isVisible('#periodTabs')));
  check("the owner's menu holds the Filter alone: the other pages have their own icons", await op.evaluate(()=> { const ids = [...document.getElementById('sideCards').children].filter(e => e.offsetParent).map(e => e.id); return ids.join(',') === 'filterCard'; }), await op.evaluate(()=> [...document.getElementById('sideCards').children].filter(e => e.offsetParent).map(e => e.id).join(',')));
  await op.click('#activityToggle');
  check('...it opens full screen with an X button', await until(()=> op.evaluate(()=> document.getElementById('activityCard').classList.contains('tips-full'))) && await op.isVisible('#activityBackBtn'));
  check('...listing the team: Test Staff online now, with a last sign-in time', await until(async()=> /Test Staff[\s\S]*Online now[\s\S]*Last sign-in: /.test(await op.textContent('#activityTeam')), 10000), (await op.textContent('#activityTeam')).replace(/\s+/g, ' '));
  check('...and recent activity: their sign-in, the delete (with what it was) and the restore', await until(async()=> { const t = await op.textContent('#activityList'); return /Test Staff signed in/.test(t) && /Test Staff deleted a transaction/.test(t) && /logged by Test Staff/.test(t) && /restored a transaction/.test(t); }, 10000), (await op.textContent('#activityList')).replace(/\s+/g, ' ').slice(0, 300));
  // The Recent activity date filter, including a period older than the 7 days loaded for Team.
  const oldAt = new Date(Date.now() - 20 * 86400e3);
  await emu.adminWrite('businesses/0xxeZTLlaAeTzTgpezc58hwDxXp2/activity/old-delete', { type:{ stringValue:'delete' }, uid:{ stringValue:'0xxeZTLlaAeTzTgpezc58hwDxXp2' }, at:{ timestampValue: oldAt.toISOString() }, detail:{ stringValue:'Withdrawal from three weeks ago' } });
  const actList = () => op.textContent('#activityList');
  check('Recent activity starts on the last 7 days', (await op.textContent('#activitySub')) === 'last 7 days' && await op.isVisible('#activityRange') && !/three weeks ago/.test(await actList()));
  await op.click('#activityRange button[data-val="today"]');
  check('Today shows what happened today', (await op.textContent('#activitySub')) === 'today' && /signed in/.test(await actList()), await actList());
  await op.click('#activityRange button[data-val="yesterday"]');
  check('Yesterday shows only what was logged yesterday', await until(async()=> /logged a transaction/.test(await actList()) && !/signed in|just now/.test(await actList())), await actList());
  await op.click('#activityRange button[data-val="30d"]');
  check('30 days reaches the older delete', await until(async()=> /Withdrawal from three weeks ago/.test(await actList())) && /signed in/.test(await actList()), await actList());
  await op.click('#activityRange button[data-val="custom"]');
  check('Custom opens two dates, set to the last 7 days', await op.isVisible('#activityFrom') && (await op.inputValue('#activityFrom')) !== '' && (await op.inputValue('#activityTo')) !== '');
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  await op.fill('#activityFrom', ymd(oldAt)); await op.fill('#activityTo', ymd(oldAt));
  check('a custom day shows only that day', await until(async()=> /Withdrawal from three weeks ago/.test(await actList()) && !/signed in/.test(await actList())), await actList());
  check('...and says which day', (await op.textContent('#activitySub')) === new Intl.DateTimeFormat('en-NG', {day:'numeric', month:'short', year:'numeric'}).format(oldAt), await op.textContent('#activitySub'));
  await op.fill('#activityFrom', ymd(new Date())); await op.fill('#activityTo', ymd(oldAt));
  check('dates entered the wrong way round still work', await until(async()=> /three weeks ago/.test(await actList()) && /signed in/.test(await actList())), await actList());
  check('...and the Team list still shows the last sign-in', /Last sign-in: /.test(await op.textContent('#activityTeam')));
  await op.click('#activityRange button[data-val="7d"]');
  check('back to 7 days, the dates hide and the old delete goes', !(await op.isVisible('#activityFrom')) && !/three weeks ago/.test(await actList()) && /signed in/.test(await actList()));
  await op.click('#activityBackBtn');
  check('...and Back returns to the menu', await until(async()=> !(await op.evaluate(()=> document.getElementById('activityCard').classList.contains('tips-full')))) && await op.isVisible('#sideDrawer'));
  await op.click('#sideCloseBtn'); await until(async()=> !(await op.isVisible('#sideDrawer')));
  // ---------- Profit trend (Performance Overview) ----------
  {
    if(!(await op.isVisible('#summaryContent'))) await op.click('#summaryToggle');
    check('Performance Overview has a Profit trend chart', await until(()=> op.isVisible('#trendChart svg')));
    const naira = s => { const m = String(s).replace(/,/g, '').match(/(−|-)?₦([\d.]+)/); return m ? (m[1] ? -1 : 1) * parseFloat(m[2]) : NaN; };
    const sums = await op.evaluate(()=> [...document.querySelectorAll('#trendTable tr')].slice(1).map(r => r.children[1].textContent));
    const total = sums.reduce((a, v) => a + naira(v), 0), net = naira(await op.textContent('#netProfit'));
    check("...its hours add up to the Summary's net profit", sums.length > 0 && Math.abs(total - net) < 0.01, `${total} vs ${net}`);
    check('...by hour for Today', /hour/.test(await op.textContent('#trendStats')));
    check('...drawn as a line with a dot on the latest point', await op.isVisible('#trendChart path.line') && !!(await op.$('#trendChart circle.dot.end')));
    const hitI = await op.evaluate(()=> { const d = document.querySelector('#trendChart .dot.end'); const cx = +d.getAttribute('cx'); return [...document.querySelectorAll('#trendChart .hit')].find(h => cx >= +h.getAttribute('x') && cx < +h.getAttribute('x') + +h.getAttribute('width')).dataset.i; });
    // (Past the hour, the latest point can be an hour with nothing in it yet: then the one before.)
    for(let i = +hitI; i >= Math.max(0, hitI - 1); i--){ await op.click(`#trendChart .hit[data-i="${i}"]`); if(await until(async()=> /(profit|loss) .*₦/.test(await op.textContent('#trendTip')), 2500)) break; }
    check('...tapping the chart shows that hour\'s profit and transactions', await until(async()=> /(profit|loss) .*₦[\d,.]+ · \d+ transactions?/.test(await op.textContent('#trendTip'))), await op.textContent('#trendTip'));
  }
  check("staff don't have Activity", !(await sp.evaluate(()=> { const e = document.getElementById('activityCard'); return !!e && !!e.offsetParent; })));

  // ---------- offline logging ----------
  check('connection status shows Connected in green while online', (await sp.textContent('#syncBadge')) === 'Connected' && await sp.$eval('#syncBadge', e=> e.classList.contains('online')), await sp.textContent('#syncBadge'));
  await St.c.setOffline(true);
  await logTx(sp, 'Withdrawal', '5000', '150');
  check('offline: entry shows on staff phone at once', await until(async()=> (await logCount(sp)) === 3));
  check('offline: badge says waiting to upload', await until(async()=> /⏳ 1 to upload/.test(await sp.textContent('#syncBadge'))), await sp.textContent('#syncBadge'));
  await wait(1500);
  check('offline: owner does not have it yet', (await logCount(op)) === 2, String(await logCount(op)));
  await St.c.setOffline(false);
  check('back online: a green "Connected" shows once it has uploaded', await until(async()=> (await sp.textContent('#syncBadge')) === 'Connected' && await sp.$eval('#syncBadge', e=> e.classList.contains('online')), 30000), await sp.textContent('#syncBadge'));
  check('back online: owner receives it', await until(async()=> (await logCount(op)) === 3, 30000), String(await logCount(op)));
  check('owner sees it was logged offline', await until(async()=> /logged offline · uploaded/.test(await op.textContent('#logList'))));
  check('back online: it stays showing Connected', await wait(5000) || (await sp.textContent('#syncBadge')) === 'Connected', await sp.textContent('#syncBadge'));

  // ---------- owner filters ----------
  await op.click('#periodTabs button[data-val="all"]');
  check('All Time includes the 60-day-old imported entry and the moved old ledger', await until(async()=> (await op.textContent('#txCount')).startsWith('7 transactions')), await op.textContent('#txCount'));
  await op.click('#loggedByFilter button:has-text("Test Staff")');
  check('Logged-by filter: Test Staff = 4 (incl. moved entry)', await until(async()=> (await op.textContent('#txCount')).startsWith('4 transactions')), await op.textContent('#txCount'));
  await op.click('#loggedByFilter button:has-text("Uweribe")');
  check('Logged-by filter: owner = 3 imported', await until(async()=> (await op.textContent('#txCount')).startsWith('3 transactions')), await op.textContent('#txCount'));
  await op.click('#loggedByFilter button:has-text("Everyone")');
  // Who has the app open right now "breathes" in the owner's filter.
  check('the person picked is black in day mode, white in dark mode, like All', await until(()=> op.evaluate(()=>{ const [a, b] = ['#loggedByFilter', '#providerFilter'].map(f => getComputedStyle(document.querySelector(f + ' [data-val="All"]')).backgroundColor); return a === b && ['rgb(0, 0, 0)', 'rgb(255, 255, 255)'].includes(a); })), await op.$eval('#loggedByFilter [data-val="All"]', e => getComputedStyle(e).backgroundColor));
  const liveNames = () => op.$$eval('#loggedByFilter button.live', els => els.map(e => e.textContent.trim()));
  check('names of people with the app open are "breathing" (owner and Test Staff; not Everyone)', await until(async()=> { const n = await liveNames(); return n.includes('Test Staff') && n.includes('Uweribe') && !n.includes('Everyone'); }, 15000), JSON.stringify(await liveNames()));
  await fetch(`${emu.DB}/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${emu.TEST_ACCOUNTS[0].uid}/presence/${emu.TEST_ACCOUNTS[1].uid}?updateMask.fieldPaths=online`, { method:'PATCH', headers:{ Authorization:'Bearer owner', 'Content-Type':'application/json' }, body: JSON.stringify({ fields:{ online:{ booleanValue:false } } }) });
  check('...and stop when they put the app aside', await until(async()=> !(await liveNames()).includes('Test Staff'), 15000), JSON.stringify(await liveNames()));

  // ---------- staff view of the whole shop ----------
  await sp.click('#summaryToggle');
  await sp.click('#periodTabs button[data-val="all"]');
  const spCount = async () => parseInt(await sp.textContent('#txCount'));
  check('staff open on their own name, showing just their figures', await until(async()=> (await sp.textContent('#txCount')).startsWith('4 transactions')) && /Test Staff/.test(await sp.textContent('#loggedByFilter button.active')), await sp.textContent('#txCount'));
  await sp.click('#loggedByFilter button:has-text("Everyone")');
  check('...and Everyone shows the whole shop (more than their own 4)', await until(async()=> (await spCount()) > 4), await sp.textContent('#txCount'));
  check('staff sees net profit, VAT and stamp duty amounts', /₦/.test(await sp.textContent('#netProfit')) && /^−₦/.test(await sp.textContent('#sumVat')) && /^−₦/.test(await sp.textContent('#sumStamp')), (await sp.textContent('#sumVat')) + ' / ' + (await sp.textContent('#sumStamp')));
  check('staff sees the Moniepoint/OPay fee amount', /^−₦/.test(await sp.textContent('#sumBaseFee')), await sp.textContent('#sumBaseFee'));
  check('staff: auto-save row is hidden', !(await sp.isVisible('#sumAutosaveRow')));
  if(!(await op.isVisible('#summaryContent'))) await op.click('#summaryToggle');
  check('owner: auto-save row is shown', await until(()=> op.isVisible('#sumAutosaveRow')));
  await sp.click('#logToggle');
  await until(async()=> /Withdrawal/.test(await sp.textContent('#logList')));
  const importedRows = await sp.$$eval('#logList .log-item', els => els.filter(e => /₦10,000|₦20,000\.|₦50,000/.test(e.textContent) && !/by: /.test(e.textContent) ).length);
  const importedLabelled = await sp.$$eval('#logList .log-item', els => els.filter(e => /imported/.test(e.textContent)).length);
  check('imported rows show without "by"/"imported" labels', importedLabelled === 0, `labelled=${importedLabelled}`);
  const staffDeletable = await sp.$$eval('#logList .log-item', els => els.filter(e => e.querySelector('.del')).map(e => /by: Test Staff/.test(e.textContent)));
  check('staff can only delete their own entries', staffDeletable.length === 3 && staffDeletable.every(Boolean), JSON.stringify(staffDeletable));
  await sp.click('#periodTabs button[data-val="today"]');
  await sp.click('#logToggle');

  // ---------- settings sync to staff ----------
  await op.click('#settingsToggle');
  await op.fill('#mp_transfer', '30'); await op.dispatchEvent('#mp_transfer','change');
  await sp.click('#typeSeg button[data-val="Transfer"]'); await sp.fill('#amount','5000');
  check('owner rate change reaches staff (₦30 + 7.5% VAT = ₦32.25, auto-save ₦0)', await until(async()=> (await sp.$eval('#machineTotal', e=>e.textContent)) === '₦32.25', 10000), await sp.textContent('#machineTotal'));
  // Auto-save is the owner's: staff see it on the form under another name.
  const flatWas = await op.$eval('#autosaveFlat', e => e.value), setFlat = v => op.$eval('#autosaveFlat', (e, val) => { e.value = val; e.dispatchEvent(new Event('change', { bubbles:true })); }, v);
  await setFlat('50');
  check('staff see auto-save as "Kept for the shop" on the form', await until(async()=> /Kept for the shop ₦50$/.test(await sp.textContent('#machineBreakdown')), 10000), await sp.textContent('#machineBreakdown'));
  check('...and never by its own name', !/auto.?sav/i.test(await sp.evaluate(()=> document.querySelector('#machineBreakdown').textContent)) && !(await sp.isVisible('#comboHint .owner-only')));
  await setFlat(flatWas);
  await until(async()=> (await sp.textContent('#machineTotal')) === '₦32.25', 10000);
  await leaveSettings(op);

  await op.screenshot({ path: OUT + '/owner.png', fullPage: false });
  await sp.click('#logToggle').catch(()=>{});
  await sp.evaluate(()=> document.querySelector('#txLogCard').scrollIntoView());
  await sp.screenshot({ path: OUT + '/staff.png' });
  await op.evaluate(()=> document.querySelector('#txLogCard').scrollIntoView());
  await op.screenshot({ path: OUT + '/owner-log.png' });

  // ---------- owner adds a salesperson from Settings ----------
  await op.click('#settingsToggle');
  // Trainee: a label only. Tick it for Test Staff, then untick it.
  {
    const box = `.team-trainee-input[data-uid="${emu.TEST_ACCOUNTS[1].uid}"]`;
    await until(()=> op.isVisible(box));
    const rowText = amt => op.$$eval('#logList .log-item', (els, amt) => (els.find(e => e.textContent.includes(amt)) || {}).textContent || '', amt);
    const staffEntry = (id, amount) => admin(`businesses/${emu.TEST_ACCOUNTS[0].uid}/transactions/${id}`, { id:{stringValue:id}, loggedBy:{ stringValue: emu.TEST_ACCOUNTS[1].uid }, loggedByName:{stringValue:'Test Staff'}, deleted:{ booleanValue:false }, date:{ stringValue: new Date().toISOString() }, createdAt:{ timestampValue: new Date().toISOString() }, provider:{stringValue:'Moniepoint'}, type:{stringValue:'Withdrawal'}, amount:{integerValue:String(amount)}, customerFee:{integerValue:'100'}, baseFee:{integerValue:'20'}, providerFee:{integerValue:'20'}, netProfit:{integerValue:'80'} });
    const dropEntry = id => fetch(`${emu.DB}/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${emu.TEST_ACCOUNTS[0].uid}/transactions/${id}`, { method:'DELETE', headers:{ Authorization:'Bearer owner' } });
    await op.check(box);
    check('owner can mark staff as a Trainee', await until(async()=> /Trainee staff/.test(await op.textContent('#teamInputs'))), await op.textContent('#teamInputs'));
    check("...the trainee's own header says TRAINEE STAFF", await until(async()=> / · TRAINEE STAFF$/.test(await sp.textContent('#whoLabel'))), await sp.textContent('#whoLabel'));
    await wait(1100); await staffEntry('trainee-during', 4321);
    check('...an entry they log now says "by: Test Staff (TRAINEE STAFF)"', await until(async()=> /by: Test Staff \(TRAINEE STAFF\)/.test(await rowText('4,321'))), await rowText('4,321'));
    check('...but entries from before they were a trainee don\'t', !/TRAINEE/.test(await op.$$eval('#logList .log-item', els => els.filter(e => /by: Test Staff/.test(e.textContent) && !e.textContent.includes('4,321')).map(e => e.textContent).join(' '))));
    await op.uncheck(box);
    check('...unticking it makes them STAFF again', await until(async()=> / · STAFF$/.test(await sp.textContent('#whoLabel'))), await sp.textContent('#whoLabel'));
    await wait(1100); await staffEntry('trainee-after', 4322);
    check('...entries they logged as a trainee still say TRAINEE', await until(async()=> /\(TRAINEE STAFF\)/.test(await rowText('4,321')) && (await rowText('4,322')) !== ''), await rowText('4,321'));
    check('...and new ones don\'t: they say "by: Test Staff (STAFF)"', !/TRAINEE/.test(await rowText('4,322')) && /by: Test Staff \(STAFF\)/.test(await rowText('4,322')), await rowText('4,322'));
    await dropEntry('trainee-during'); await dropEntry('trainee-after');
  }
  const form = await op.evaluate(()=> ['Name', 'Email', 'Username', 'Password'].map(k =>{ const r = document.getElementById('newStaff' + k).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), r.top]; }));
  check('Add staff asks for Name, Email, Username, Password, in boxes that line up', form.every((f, i) => f[0] === form[0][0] && f[1] === form[0][1] && f[1] > f[0] && (!i || f[2] > form[i - 1][2])), JSON.stringify(form));
  await op.fill('#newStaffName', 'New Person'); await op.fill('#newStaffEmail', 'new@test.com'); await op.fill('#newStaffUsername', 'newperson'); await op.fill('#newStaffPassword', 'start123');
  await op.click('#addStaffBtn');
  check('owner adds a salesperson from Settings', await until(async()=> /New Person added/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  check('owner is still signed in as owner after adding', (await op.textContent('#whoLabel')) === 'Triumph Ventures · Uweribe · OWNER', await op.textContent('#whoLabel'));
  check('new person appears in Team list', await until(async()=> (await op.$$eval('#teamInputs .team-name-input', els => els.map(e=>e.value))).includes('New Person')));
  await op.fill('#newStaffName', 'Again'); await op.fill('#newStaffEmail', 'new@test.com'); await op.fill('#newStaffUsername', 'newperson'); await op.fill('#newStaffPassword', 'wrongpass');
  await op.click('#addStaffBtn');
  check('re-adding an existing login with the wrong password explains what to do', await until(async()=> /already has a login, but not with this password/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  check('...and offers a password reset email', await op.isVisible('#addStaffResetBtn'));
  await op.fill('#newStaffName', ''); await op.fill('#newStaffEmail', ''); await op.fill('#newStaffPassword', '');
  const N = await ctx(b, 'newperson'); const np = N.p;
  await signIn(np, 'new@test.com', 'start123');
  check('new salesperson can sign in straight away', await until(async()=> (await np.textContent('#whoLabel')) === 'Triumph Ventures · New Person · STAFF'), await np.textContent('#whoLabel'));
  check('new salesperson cannot see Settings', !(await np.isVisible('#settingsCard')));
  await logTx(np, 'Withdrawal', '7000', '200');
  check("owner sees the new person's entry live", await until(async()=> /by: New Person/.test(await op.textContent('#logList'))));
  await wait(1000);
  if(!(await sp.isVisible('#logList'))) await sp.click('#logToggle');
  check("a salesperson's log shows another salesperson's entry", await until(async()=> /by: New Person/.test(await sp.textContent('#logList'))));
  if(!(await sp.isVisible('#summaryContent'))) await sp.click('#summaryToggle');
  await sp.click('#periodTabs button[data-val="today"]');
  const spToday = await sp.textContent('#txCount'); const opNames = await sp.$$eval('#logList .log-item', els => els.filter(e => /by: New Person/.test(e.textContent) && !e.querySelector('.del')).length);
  check("...but can't delete it", opNames >= 1, `undeletable=${opNames}`);
  check('staff see the team name chips too', await until(()=> sp.isVisible('#loggedByFilter button:has-text("New Person")')));
  check('...with the owner, who has the app open, "breathing"', await until(async()=> (await sp.$$eval('#loggedByFilter button.live', els => els.map(e => e.textContent.trim()))).includes('Uweribe'), 15000), JSON.stringify(await sp.$$eval('#loggedByFilter button.live', els => els.map(e => e.textContent.trim()))));
  await sp.click('#loggedByFilter button:has-text("New Person")');
  check("...and tapping a name shows just that person's entries in their log", await until(async()=> { const by = await sp.$$eval('#logList .log-item', els => els.map(e => /by: New Person/.test(e.textContent))); return by.length > 0 && by.every(Boolean); }), JSON.stringify(await sp.$$eval('#logList .log-item', els => els.map(e => e.textContent.replace(/\s+/g,' ').slice(0,90)))));
  check("...and their totals follow the chosen name too", await until(async()=> parseInt(await sp.textContent('#txCount')) === (await sp.$$eval('#logList .log-item:not(.deleted)', e => e.length)) && (await sp.textContent('#txCount')) !== spToday), `${await sp.textContent('#txCount')} vs ${spToday}`);
  await sp.click('#loggedByFilter button:has-text("Everyone")');
  check('logged-by filter lists the new person', await until(async()=> (await op.$$eval('#loggedByFilter button', els => els.map(e=>e.textContent))).includes('New Person')));

  // ---------- remove / restore access ----------
  await tapTwice(()=> op.$('#teamInputs .team-row:has(input[data-uid="LDtRV9smFfdcudaBjiWixXyyg9A2"]) .team-remove'));
  check('removed salesperson is locked out while signed in', await until(async()=> /access to this ledger has been removed/.test(await sp.textContent('#authBlocked')), 15000), await sp.textContent('#authBlocked'));
  check('...and the app is hidden from them', !(await sp.isVisible('#appWrap')));
  check('owner sees "access removed" on their row', await until(async()=> /access removed/.test(await op.textContent('#teamInputs'))));
  await sp.reload();
  check('removed salesperson stays blocked after reload', await until(async()=> /doesn't have access|has been removed/.test(await sp.textContent('#authBlocked'))), await sp.textContent('#authBlocked'));
  await op.click('#teamInputs .team-restore');
  await wait(1000);
  await sp.reload();
  check('restored salesperson gets back in', await until(async()=> (await sp.textContent('#whoLabel')) === 'Triumph Ventures · Test Staff · STAFF', 15000), await sp.textContent('#whoLabel'));
  // ---------- salesperson with a username ----------
  await op.fill('#newStaffName', 'Uche'); await op.fill('#newStaffEmail', ''); await op.fill('#newStaffUsername', 'Uche'); await op.fill('#newStaffPassword', 'start123');
  await op.click('#addStaffBtn');
  check('adding a salesperson without an email is refused', await until(async()=> /Enter their name, email, username and a password/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  await op.fill('#newStaffEmail', 'uche@test.com'); await op.fill('#newStaffUsername', 'u!');
  await op.click('#addStaffBtn');
  check('a badly formed username is refused', await until(async()=> /Usernames are 3–30 characters/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  await op.fill('#newStaffUsername', 'Uche'); await op.click('#addStaffBtn');
  check('owner adds a salesperson with a username', await until(async()=> /Uche added ✓ They can sign in now with uche/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  check('Team list shows the username and email', await until(async()=> /username: uche · uche@test\.com/.test(await op.textContent('#teamInputs'))), await op.textContent('#teamInputs'));
  await op.fill('#newStaffName', 'Other'); await op.fill('#newStaffEmail', 'other@test.com'); await op.fill('#newStaffUsername', 'uche'); await op.fill('#newStaffPassword', 'notTheirs1');
  await op.click('#addStaffBtn');
  check('a username already in use is reported as taken', await until(async()=> /username "uche" is already taken/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  check("...and no login was created for the other email", (await (await fetch(emu.AUTH + '/identitytoolkit.googleapis.com/v1/projects/ledger-3c7f0/accounts:lookup', { method:'POST', headers:{ Authorization:'Bearer owner', 'Content-Type':'application/json' }, body: JSON.stringify({ email:['other@test.com'] }) })).json()).users === undefined);
  await op.fill('#newStaffName', ''); await op.fill('#newStaffEmail', ''); await op.fill('#newStaffUsername', ''); await op.fill('#newStaffPassword', '');
  // give an existing email-login salesperson a username too (no delete needed)
  await op.fill('#newStaffName', 'New Person'); await op.fill('#newStaffEmail', 'new@test.com'); await op.fill('#newStaffUsername', 'newp'); await op.fill('#newStaffPassword', 'start123');
  await op.click('#addStaffBtn');
  check('an email-login salesperson can be given a username', await until(async()=> /New Person added back/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  check('changing their username releases the old one', (await fetch(emu.DB + '/v1/projects/ledger-3c7f0/databases/(default)/documents/usernames/newperson', { headers:{ Authorization:'Bearer owner' } })).status === 404);
  check('their Team row shows both username and email', await until(async()=> /username: newp · new@test\.com/.test(await op.textContent('#teamInputs'))), await op.textContent('#teamInputs'));
  const NP2 = await ctx(b, 'newp'); const n2 = NP2.p;
  await n2.goto(PAGE); await n2.waitForSelector('#authForm', { state:'visible' });
  await n2.click('#authRole button[data-val="staff"]'); await n2.fill('#authEmail', 'newp'); await n2.click('#authForgot');
  check('"Forgot password?" on a username with an email sends the reset to that email', await until(async()=> /reset link is on its way/.test(await n2.textContent('#authStatus'))), await n2.textContent('#authStatus'));
  await n2.fill('#authPassword', 'start123'); await n2.click('#authSubmit');
  check('...and they can sign in with the username', await until(async()=> (await n2.textContent('#whoLabel')) === 'Triumph Ventures · New Person · STAFF', 15000), await n2.textContent('#whoLabel'));
  await NP2.c.close();
  await op.fill('#newStaffName', ''); await op.fill('#newStaffEmail', ''); await op.fill('#newStaffUsername', ''); await op.fill('#newStaffPassword', '');
  const U = await ctx(b, 'uche'); const up = U.p;
  await up.goto(PAGE); await up.waitForSelector('#authForm', { state:'visible' });
  await up.click('#authRole button[data-val="staff"]'); await up.fill('#authEmail', 'uche'); await up.click('#authForgot');
  check('"Forgot password?" with the username sends the link to their email', await until(async()=> /reset link is on its way/.test(await up.textContent('#authStatus'))), await up.textContent('#authStatus'));
  await up.fill('#authEmail', 'UCHE'); await up.fill('#authPassword', 'start123'); await up.click('#authSubmit');
  check('salesperson signs in with just their username', await until(async()=> (await up.textContent('#whoLabel')) === 'Triumph Ventures · Uche · STAFF', 15000), await up.textContent('#whoLabel'));
  check('there is no "Change my password" card on the home page', !(await up.$('#passwordCard')));
  await U.c.close();

  // ---------- removed people leave the filter; permanent delete ----------
  const npRow = async () => op.$('#teamInputs .team-row:has(.team-meta:has-text("new@test.com"))');
  const npButton = cls => async () => { const row = await npRow(); return row && row.$(cls); };
  await tapTwice(npButton('.team-remove'));
  check('removed person disappears from the logged-by filter', await until(async()=> !(await op.$$eval('#loggedByFilter button', els => els.map(e=>e.textContent))).includes('New Person')), JSON.stringify(await op.$$eval('#loggedByFilter button', els => els.map(e=>e.textContent))));
  check('removed person can be deleted permanently (button shown)', await until(async()=> !!(await (await npRow()).$('.team-delete'))));
  await tapTwice(npButton('.team-delete'));
  check('permanently deleted person leaves the Team list', await until(async()=> !(await npRow())));
  check("their past entry still shows their name", /by: New Person/.test(await op.textContent('#logList')));
  await np.reload();
  check('permanently deleted person is blocked', await until(async()=> /doesn't have access|has been removed/.test(await np.textContent('#authBlocked')), 15000), await np.textContent('#authBlocked'));
  // ...and can be added back later with the same email
  await op.fill('#newStaffName', 'New Person'); await op.fill('#newStaffEmail', 'new@test.com'); await op.fill('#newStaffUsername', 'newp'); await op.fill('#newStaffPassword', 'start123');
  await op.click('#addStaffBtn');
  check('a permanently deleted person can be added back with their email', await until(async()=> /New Person added back/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  check('...and is in the Team list again', await until(async()=> !!(await npRow())));
  await np.reload();
  check('...and can sign in again', await until(async()=> (await np.textContent('#whoLabel')) === 'Triumph Ventures · New Person · STAFF', 15000), await np.textContent('#whoLabel'));
  check('owner stayed signed in as owner', (await op.textContent('#whoLabel')) === 'Triumph Ventures · Uweribe · OWNER', await op.textContent('#whoLabel'));
  await leaveSettings(op);

  // ---------- old-ledger recopy ----------
  await op.click('#settingsToggle');
  check('the old-ledger box is hidden when nothing is missing', await until(async()=> /none/.test(await op.$eval('#legacySection', e => e.style.display)), 10000) && !(await op.isVisible('#legacySection')));
  await leaveSettings(op);
  await admin('transactions/oldtop-2', { id:{stringValue:'oldtop-2'}, loggedBy:{ stringValue:'LDtRV9smFfdcudaBjiWixXyyg9A2' }, deleted:{ booleanValue:false }, date:{ stringValue: tenDaysAgo }, createdAt:{ timestampValue: tenDaysAgo }, provider:{stringValue:'Opay'}, type:{stringValue:'Withdrawal'}, amount:{integerValue:'1000'}, customerFee:{integerValue:'100'}, baseFee:{integerValue:'10'}, providerFee:{integerValue:'10'}, netProfit:{integerValue:'90'} });
  await op.reload(); await until(()=> op.isVisible('#appWrap'), 20000);
  await op.click('#settingsToggle');
  check('the old-ledger box shows when an entry is missing', await until(()=> op.isVisible('#legacySection'), 10000));
  await op.click('#legacyRecopyBtn');
  check('recopy picks up an entry logged on the old version', await until(async()=> /Copied 1 missing entry/.test(await op.textContent('#legacyStatus'))), await op.textContent('#legacyStatus'));
  check('...and the box goes away once everything is copied', await until(async()=> !(await op.isVisible('#legacySection')), 10000));
  await op.fill('#bizNameInput', 'Triumph Ventures Ltd'); await op.click('#bizNameBtn');
  const boxIcon = (p, id) => p.$eval(id, e => { const i = getComputedStyle(e).backgroundImage; return i.includes('circle') ? 'tick' : i.includes('path') ? 'pencil' : 'none'; });
  check('...and its box has a green tick once it is saved', await until(async()=> await boxIcon(op, '#bizNameInput') === 'tick'), await boxIcon(op, '#bizNameInput'));
  await op.click('#bizNameInput'); check('...a pencil again when it is tapped, as on the phone number and username', (await Promise.all(['#bizNameInput', '#ownerPhoneInput', '#ownerUsernameInput'].map(i => boxIcon(op, i)))).join() === 'pencil,pencil,pencil');
  check('owner can rename the business', await until(async()=> /^Triumph Ventures Ltd · /.test(await op.textContent('#whoLabel'))), await op.textContent('#whoLabel'));
  check("salesperson sees the new business name", await until(async()=> /^Triumph Ventures/.test(await sp.textContent('#whoLabel'))), await sp.textContent('#whoLabel'));
  await op.fill('#bizNameInput', 'Triumph Ventures'); await op.click('#bizNameBtn');
  await until(async()=> /^Triumph Ventures · /.test(await op.textContent('#whoLabel')));
  await leaveSettings(op);

  // ---------- Withdraw+Transfer: the amount kept counts as the fee charged ----------
  {
    await op.click('#typeSeg button[data-val="WithdrawTransfer"]');
    await op.fill('#amount', '5200');
    await op.fill('#transferAmountsGrid .field:first-child .transfer-amount-input', '5000');
    await until(()=> op.isVisible('#remainingHandlingBalanceCheck'));
    await op.check('#remainingHandlingBalanceCheck');
    check('ticking "kept as service fee" hides the Service Fee box', !(await op.isVisible('#customerFee')));
    await op.click('#addBtn');
    const row = op.locator('#logList .log-item:has-text("withdrew ₦5,200")').first();
    check('the kept ₦200 is recorded as the fee charged', await until(async()=> /charged ₦200/.test(await row.textContent()) && !/loss/i.test(await row.textContent())), (await row.textContent().catch(()=>'')).replace(/\s+/g,' ').slice(0,200));
    await op.click('#typeSeg button[data-val="Withdrawal"]');
  }

  // ---------- Bill with a withdrawal: no transfer needed ----------
  {
    const money = async () => [await op.textContent('#trendMoneyIn'), await op.textContent('#trendMoneyOut')].map(t => parseFloat(t.replace(/[^\d.]/g,'')) || 0);
    const before = await money();
    await op.click('#typeSeg button[data-val="WithdrawTransfer"]');
    await op.fill('#amount', '20300');
    await op.click('#addBtn');
    check('Withdraw+Transfer with no transfer points to Bill', await until(async()=> /at least one transfer amount.*Bills and tick Withdrawal/.test(await op.textContent('#status'))), await op.textContent('#status'));
    await op.click('#typeSeg button[data-val="Bill"]');
    await op.click('#billerSeg button[data-val="DSTV"]');
    check('a plain Bill shows the Withdrawal tick but not its boxes', await op.isVisible('#billWithdrawCheck') && !(await op.isVisible('#billWithdrawAmount')) && !(await op.isVisible('#billCashCheck')));
    await op.fill('#amount', '11000');
    await op.check('#billWithdrawCheck');
    check('ticking Withdrawal shows the amount, cash and kept options', await op.isVisible('#billWithdrawAmount') && await op.isVisible('#billCashCheck') && await op.isVisible('#billKeptCheck'));
    await op.fill('#billWithdrawAmount', '20300');
    check('Remaining counts what is left after the bill', /9,300/.test(await op.textContent('#billRemainingVal')), await op.textContent('#billRemainingVal'));
    await op.fill('#customerFee', '300');
    await op.click('#addBtn');
    check('an unallocated amount blocks the entry', await until(async()=> /9,300.*still unallocated/.test(await op.textContent('#status'))), await op.textContent('#status'));
    await op.check('#billCashCheck');
    await op.fill('#billCashAmount', '30000');
    check('more than was withdrawn shows as over', /over/.test(await op.textContent('#billRemainingVal')), await op.textContent('#billRemainingVal'));
    await op.click('#addBtn');
    check('going over blocks the entry', await until(async()=> /exceed the ₦20,300/.test(await op.textContent('#status'))), await op.textContent('#status'));
    await op.fill('#billCashAmount', '9000');
    await op.check('#billKeptCheck');
    check('ticking "kept" hides Service Fee and claims the ₦300 left', !(await op.isVisible('#customerFee')) && /Kept ₦300/.test(await op.textContent('#billKeptLabel')) && /fully allocated/.test(await op.textContent('#billRemainingVal')), await op.textContent('#billKeptLabel'));
    await op.locator('#entryCard').screenshot({ path: 'out/withdraw-bill.png' });
    await op.click('#addBtn');
    const row = op.locator('#logList .log-item:has-text("withdrew ₦20,300")').first();
    const rowText = async () => (await row.textContent().catch(()=>'')).replace(/\s+/g,' ');
    check('the entry is labelled just Withdraw+Bill', await until(async()=> (await row.locator('.type').textContent()).trim() === 'Withdraw+Bill'), (await rowText()).slice(0,200));
    check('the log says what really happened and no transfer', /withdrew ₦20,300 \+ ₦11,000 DSTV payment \+ gave ₦9,000 cash to customer \+ ₦300 kept as service fee\/charge/.test(await rowText()) && !/sent/.test(await rowText()), (await rowText()).slice(0,240));
    check('the kept ₦300 is the fee charged', /charged ₦300/.test(await rowText()), (await rowText()).slice(0,240));
    check('the form clears after adding', !(await op.isChecked('#billWithdrawCheck')) && !(await op.isVisible('#billWithdrawAmount')) && await op.isVisible('#customerFee'));
    const after = await money();
    check('Money In and Money Out count the withdrawal and the bill', after[0] - before[0] === 20300 && after[1] - before[1] === 11000, `${before} -> ${after}`);
    const shown = (await rowText()).replace(/,/g,'');
    const cost = parseFloat((shown.match(/cost -₦([\d.]+)/) || [])[1]);
    const profit = parseFloat((shown.match(/profit\s*₦([\d.]+)/) || [])[1]);
    check('profit is the ₦300 kept less the machine cost', cost > 0 && profit === 300 - cost, shown.slice(0,240));
    // Auto-save: one each for the Moniepoint withdrawal and every bill, none for OPay.
    const setAutosave = async v => { await op.$eval('#autosaveFlat', (e, val) => { e.value = val; e.dispatchEvent(new Event('change', { bubbles:true })); }, v); await wait(300); };
    const total = async () => parseFloat((await op.textContent('#machineTotal')).replace(/[^\d.]/g,''));
    const savedAutosave = await op.$eval('#autosaveFlat', e => e.value);
    await setAutosave('0');
    await op.fill('#amount', '11000');
    const plainBill0 = await total();
    await op.check('#billWithdrawCheck');
    await op.fill('#billWithdrawAmount', '20300');
    const noAutosave = await total();
    await setAutosave('50');
    check('Moniepoint auto-save applies to the withdrawal and the bill', (await total()) === noAutosave + 100, `${noAutosave} -> ${await total()}`);
    await op.click('#billerSeg button[data-val="GOTV"]');
    await op.fill('#billWdBillerAmounts input[data-biller="GOTV"]', '1000');
    check('...and again for each extra bill', (await total()) === noAutosave + 150, `${noAutosave} -> ${await total()}`);
    await op.click('#billerSeg button[data-val="GOTV"]');
    await op.click('#providerSeg button[data-val="Opay"]');
    const opayWith = await total();
    await setAutosave('0');
    check('OPay has no auto-save on the withdrawal in Bills', (await total()) === opayWith, `${opayWith} -> ${await total()}`);
    await op.click('#providerSeg button[data-val="Moniepoint"]');
    await op.uncheck('#billWithdrawCheck');
    await setAutosave('50');
    check('a Moniepoint Bill on its own has one auto-save', (await total()) === plainBill0 + 50, `${plainBill0} -> ${await total()}`);
    await op.click('#providerSeg button[data-val="Opay"]');
    check('an OPay Bill has no auto-save', (await total()) === plainBill0, `${plainBill0} -> ${await total()}`);
    await op.click('#providerSeg button[data-val="Moniepoint"]');
    // A bill inside Withdraw+Transfer counts too: withdrawal + transfer + bill.
    const billAmount = await op.inputValue('#amount');
    await op.click('#typeSeg button[data-val="WithdrawTransfer"]');
    await op.fill('#amount', '6000');
    await op.fill('#transferAmountsGrid .field:first-child .transfer-amount-input', '5000');
    await until(()=> op.isVisible('#remainingHandlingBillCheck'));
    await op.check('#remainingHandlingBillCheck');
    await op.click('#comboBillerSeg button[data-val="Airtime/Data"]');
    await op.fill('#comboBillerAmounts input[data-biller="Airtime/Data"]', '1000');
    check('Withdraw+Transfer can pay Airtime, with auto-save on each part', /auto-save ₦150/.test(await op.textContent('#machineBreakdown')), await op.textContent('#machineBreakdown'));
    await op.fill('#amount', '');
    await op.click('#typeSeg button[data-val="Bill"]');
    await op.fill('#amount', billAmount);
    await setAutosave(savedAutosave);
    // Several bills in one visit, each with its own amount.
    const billInput = b => `#billWdBillerAmounts input[data-biller="${b}"]`;
    await op.fill('#amount', '11000');
    await op.check('#billWithdrawCheck');
    check('ticking Withdrawal moves the bill into its own box', (await op.inputValue(billInput('DSTV'))) === '11,000' && !(await op.isVisible('#amount')), await op.inputValue(billInput('DSTV')));
    await op.click('#billerSeg button[data-val="GOTV"]');
    check('a second bill can be selected and the first stays', await op.isVisible(billInput('GOTV')) && (await op.$$eval('#billerSeg button.active', e => e.map(x => x.dataset.val).join())) === 'DSTV,GOTV' && (await op.inputValue(billInput('DSTV'))) === '11,000');
    await op.fill(billInput('GOTV'), '4000');
    await op.fill('#billWithdrawAmount', '20000');
    check('Remaining takes off both bills', /5,000/.test(await op.textContent('#billRemainingVal')), await op.textContent('#billRemainingVal'));
    await op.check('#billCashCheck'); await op.fill('#billCashAmount', '4700');
    await op.check('#billKeptCheck');
    await op.click('#addBtn');
    const multi = op.locator('#logList .log-item:has-text("withdrew ₦20,000 + ₦11,000 DSTV")').first();
    check('both bills show in the log', await until(async()=> /₦11,000 DSTV payment \+ ₦4,000 GOTV payment \+ gave ₦4,700 cash to customer \+ ₦300 kept/.test((await multi.textContent()).replace(/\s+/g,' '))), (await multi.textContent().catch(()=>'')).replace(/\s+/g,' ').slice(0,240));
    // Airtime is a bill like the others, on its own or with a withdrawal.
    await op.click('#billerSeg button[data-val="Airtime/Data"]');
    await op.fill('#amount', '2000'); await op.fill('#customerFee', '100');
    await op.click('#addBtn');
    const airtime = op.locator('#logList .log-item:has-text("Bill · Airtime/Data")').first();
    check('an Airtime bill saves on its own', await until(async()=> /paid ₦2,000/.test(await airtime.textContent())), (await airtime.textContent().catch(()=>'')).replace(/\s+/g,' ').slice(0,200));
    await op.fill('#amount', '1000');
    await op.check('#billWithdrawCheck');
    await op.fill('#billWithdrawAmount', '1200');
    await op.check('#billKeptCheck');
    await op.click('#addBtn');
    const wdAirtime = op.locator('#logList .log-item:has-text("withdrew ₦1,200")').first();
    check('a withdrawal to buy Airtime saves as Withdraw+Bill', await until(async()=> /₦1,000 Airtime\/Data payment \+ ₦200 kept/.test((await wdAirtime.textContent()).replace(/\s+/g,' '))), (await wdAirtime.textContent().catch(()=>'')).replace(/\s+/g,' ').slice(0,200));
    await op.click('#billerSeg button[data-val="DSTV"]');
    // Unticking returns to one bill; leaving Bills puts the other forms back.
    await op.check('#billWithdrawCheck');
    await op.click('#billerSeg button[data-val="GOTV"]');
    await op.fill(billInput('GOTV'), '4000');
    await op.uncheck('#billWithdrawCheck');
    check('unticking Withdrawal returns to one bill with its amount', (await op.inputValue('#amount')) === '4,000' && (await op.isVisible('#amount')), await op.inputValue('#amount'));
    await op.check('#billWithdrawCheck');
    await op.click('#typeSeg button[data-val="WithdrawTransfer"]');
    check('Withdraw+Transfer does not show the Bills withdrawal boxes', !(await op.isVisible('#billWithdrawGroup')) && await op.isVisible('#amount'));
    await op.click('#typeSeg button[data-val="Bill"]');
    check('coming back to Bills starts unticked', !(await op.isChecked('#billWithdrawCheck')) && !(await op.isVisible('#billWithdrawAmount')));
    await op.click('#typeSeg button[data-val="Withdrawal"]');
    await op.fill('#amount', ''); await op.fill('#customerFee', '');
  }

  // ---------- custom date filter ----------
  {
    const ymd = n => { const d = new Date(); d.setDate(d.getDate()-n); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
    if(!(await op.isVisible('#summaryContent'))) await op.click('#summaryToggle');
    await op.click('#periodTabs button[data-val="all"]'); await wait(500);
    const all = parseInt(await op.textContent('#txCount'));
    await op.click('#periodTabs button[data-val="custom"]');
    await op.fill('#customStartDate', ymd(70)); await op.fill('#customEndDate', ymd(50));
    check('the Custom start and end dates fit inside the Filter on a phone', await op.evaluate((()=>{ const box = document.querySelector('#filterCard').getBoundingClientRect(); return ['#customStartDate','#customEndDate'].every(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return r.width > 0 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5; }); })));
    check('custom dates apply as soon as they are picked', await until(async()=> (await op.textContent('#txCount')).startsWith('1 transaction') && /Showing .* · 1 transaction/.test(await op.textContent('#customDateStatus'))), `${await op.textContent('#txCount')} / ${await op.textContent('#customDateStatus')}`);
    await op.fill('#customStartDate', ymd(0)); // later than the end date (50 days ago)
    check('a start date after the end date is swapped round', await until(async()=> (await op.$eval('#customStartDate', e=>e.value)) === ymd(50) && (await op.$eval('#customEndDate', e=>e.value)) === ymd(0) && parseInt(await op.textContent('#txCount')) === all - 1), `${await op.$eval('#customStartDate', e=>e.value)} ${await op.textContent('#txCount')} vs ${all - 1}`);
    await op.click('#applyDateFilterBtn');
    check('Apply confirms it was applied', await until(async()=> /Applied ✓/.test(await op.textContent('#applyDateFilterBtn'))));
    await op.click('#periodTabs button[data-val="today"]');
    check('leaving Custom clears its message', await until(async()=> (await op.textContent('#customDateStatus')) === ''));
  }

  // ---------- Volume Analysis follows the Filter ----------
  {
    const money = async () => [await op.textContent('#trendMoneyIn'), await op.textContent('#trendMoneyOut')].map(t => parseFloat(t.replace(/[^\d.]/g,'')) || 0);
    check('Volume Analysis has no date buttons of its own, and sits inside Filter', !(await op.$('#trendPeriodTabs')) && !(await op.$('#perfVolume')) && !!(await op.$('#perfFilters #trendMoneyIn')));
    await op.click('#periodTabs button[data-val="all"]'); await op.click('#providerFilter button[data-val="All"]'); await wait(400);
    const all = await money();
    check('the count under Transaction Log matches the filter', await until(async()=> (await op.textContent('#logCount')) === (await op.textContent('#txCount')).split(' · ')[0] && parseInt(await op.textContent('#logCount')) > 1), `${await op.textContent('#logCount')} vs ${await op.textContent('#txCount')}`);
    await op.click('#providerFilter button[data-val="Moniepoint"]'); await wait(400); const mp = await money();
    const barColours = () => op.evaluate(()=> [...document.querySelectorAll('.filter-summary-text')].map(t =>{ const s = t.querySelectorAll('strong'); return [s[1].textContent, getComputedStyle(s[1]).color, getComputedStyle(s[2]).color]; }));
    const barMp = await barColours();
    await op.click('#providerFilter button[data-val="Opay"]'); await wait(400); const opay = await money();
    const barOp = await barColours();
    check('the Showing bar has the provider picked in its own colour', barMp.length === 2 && barMp.every(b => b[0] === 'Moniepoint' && b[1] !== b[2] && b[1] === barMp[0][1]) && barOp.every(b => b[0] === 'OPay' && b[1] !== b[2] && b[1] !== barMp[0][1]), JSON.stringify([barMp, barOp]));
    check('Volume Analysis follows the provider filter', all[0] > 0 && all[0] === mp[0] + opay[0] && all[1] === mp[1] + opay[1] && (mp[0] !== all[0] || opay[0] !== all[0]), JSON.stringify({all, mp, opay}));
    await op.click('#providerFilter button[data-val="All"]');
    const ymd = n => { const d = new Date(); d.setDate(d.getDate()-n); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
    await op.click('#periodTabs button[data-val="custom"]');
    await op.fill('#customStartDate', ymd(3000)); await op.fill('#customEndDate', ymd(2999)); await wait(500);
    const none = await money();
    check("...and the Filter's dates (custom too)", none[0] === 0 && none[1] === 0, JSON.stringify(none));
    await op.click('#periodTabs button[data-val="today"]');
  }

  // ---------- calculator: full screen, back, sums ----------
  {
    await op.click('#calcToggle');
    const full = await op.evaluate(()=>{ const r = document.getElementById('calcCard').getBoundingClientRect(); return r.top === 0 && Math.round(r.width) === innerWidth && Math.round(r.height) === innerHeight; });
    check('calculator opens full screen with an X button', full && await op.isVisible('#calcBackBtn'));
    // Where the keypad starts on the actual screen (found by probing, so the text-size zoom can't skew it).
    const keypadTop = () => op.evaluate(()=>{ const g = document.querySelector('#calcCard .calc-grid'); const x = innerWidth / 2; for(let y = 0; y < innerHeight; y += 2){ const e = document.elementFromPoint(x, y); if(e && g.contains(e)) return y; } return -1; });
    const topNormal = await keypadTop();
    await op.evaluate(()=> document.getElementById('textSizeToggle').click()); await wait(300);
    const topSmall = await keypadTop();
    await op.evaluate(()=> document.getElementById('textSizeToggle').click()); await wait(300);
    check("the calculator's sections keep their size with the smaller text (Aa)", Math.abs(topNormal - topSmall) <= 12, `keypad starts at ${topNormal}px / ${topSmall}px`);
    const press = async ks => { for(const k of ks) await op.click(`#calcBody .calc-btn[data-calc="${k}"]`); };
    const shown = async () => (await op.textContent('#calcDisplay')).replace(/\s+/g,' ').trim();
    await press(['clear','5','0','%','3','=']); check('a digit after % starts a new number', (await shown()) === '3', await shown());
    await press(['clear','5','+','3','+','=']); check('= straight after an operator ignores it (5 + 3 + = is 8)', (await shown()) === '8', await shown());
    await press(['clear','0','.','1','+','0','.','2','=']); check('0.1 + 0.2 = 0.3', (await shown()) === '0.3', await shown());
    await press(['clear','5','0','+','1','0','%','=']); check('50 + 10% = 55', (await shown()) === '55', await shown());
    await press(['clear','1','0','/','0','=']); check('dividing by zero shows Error', (await shown()) === 'Error', await shown());
    await press(['clear','1','3','0','0','*','4','+','1','4','0','0','*','1','0']);
    check('× and ÷ come before + and − (running answer: 1,300 × 4 + 1,400 × 10 = 19,200)', (await op.textContent('#calcPreview')).trim() === '19,200', await op.textContent('#calcPreview'));
    await press(['=']); check('...and the same with =', (await shown()) === '19,200', await shown());
    await press(['clear','1','0','0','-','2','0','/','4','+','3','*','2','=']); check('100 − 20 ÷ 4 + 3 × 2 = 101', (await shown()) === '101', await shown());
    await press(['clear','2','*','3','+','1','0','%','=']); check('2 × 3 + 10% = 6.6 (10% of the 6 so far)', (await shown()) === '6.6', await shown());
    await op.click('#calcBackBtn');
    check('Back returns to the home page', !(await op.isVisible('#calcBody')) && await op.isVisible('#calcToggle') && await op.isVisible('#entryCard') && !(await op.isVisible('#calcCard')));
    await op.click('#calcToggle'); await op.goBack();
    check("the phone's own back button closes it too", await until(async()=> !(await op.isVisible('#calcBody')) && await op.isVisible('#appWrap')));
  }
  {
    const PC = await ctx(b, 'pc-calc'); const pc = PC.p;
    await pc.setViewportSize({ width: 1500, height: 900 });
    await signIn(pc, 'owner@test.com', 'secret123');
    await until(()=> pc.isVisible('#appWrap'), 20000);
    check('on a computer the tables start open', await until(async()=> await pc.isVisible('#logContent') && await pc.isVisible('#countContent') && await pc.isVisible('#pendingContent')));
    const isFull = () => pc.evaluate(()=> document.getElementById('calcCard').classList.contains('calc-full'));
    await pc.click('#calcToggle');
    check('on a computer the calculator opens as a page of its own', await isFull() && await pc.isVisible('#calcBody') && await pc.isVisible('#calcBackBtn'));
    {
      // The keypad's place on screen (found by probing the screen) never changes: not for a long sum, not with the history opened.
      const keypad = () => pc.evaluate(()=>{ const g = document.querySelector('#calcCard .calc-grid'); const r = g.getBoundingClientRect(); const x = (r.left + r.right) / 2; let top = -1, bot = -1; for(let y = 0; y < innerHeight; y++){ const e = document.elementFromPoint(x, y); if(e && g.contains(e)){ if(top < 0) top = y; bot = y; } } return top + '-' + bot; });
      const pressPc = async ks => { for(const k of ks) await pc.click(`#calcBody .calc-btn[data-calc="${k}"]`); };
      const k0 = await keypad();
      for(let i = 0; i < 5; i++) await pressPc(['1','2','+','3','=']);
      await pressPc(['clear']); for(let i = 0; i < 8; i++) await pressPc(['5','5','5','5','5','5','5','+']);
      const k1 = await keypad();
      if(!(await pc.isVisible('#calcHistoryList'))) await pc.click('#calcHistoryToggle'); await wait(300);
      const k2 = await keypad();
      check('on a computer the keypad never moves or shrinks (long sum, history opened)', k0 === k1 && k1 === k2 && !k0.startsWith('-1'), `${k0} | ${k1} | ${k2}`);
      await pc.click('#calcHistoryToggle'); await pressPc(['clear']);
    }
    await pc.keyboard.type('7*6'); await pc.keyboard.press('Enter');
    check('...the keyboard works in it', (await pc.textContent('#calcDisplay')).trim() === '42', await pc.textContent('#calcDisplay'));
    await pc.keyboard.press('Escape');
    check('...and Esc closes it', await until(async()=> !(await isFull()) && !(await pc.isVisible('#calcBody'))));
    await pc.click('#calcToggle'); await pc.click('#calcBackBtn');
    check('...so does the X', await until(async()=> !(await isFull()) && !(await pc.isVisible('#calcBody'))));
    await pc.click('#logToggle');
    check('...the Transaction Log closes too', await until(async()=> !(await pc.isVisible('#logContent'))));
    await pc.click('#logToggle');
    // The Filter on a computer: a page like the others, opened by its icon and never by the mouse passing over the logo.
    await pc.hover('#homeBtn'); await wait(700); check('on a computer pointing at the Ledger logo opens nothing', !(await pc.isVisible('#sideDrawer')));
    await pc.click('#filterToggle'); check('...the Filter icon opens the Filter', await until(()=> pc.isVisible('#sideDrawer'))); await wait(400);
    await pc.mouse.move(1200, 600, { steps: 10 }); await wait(1200);
    check('...and it stays open when the pointer moves away', await pc.isVisible('#sideDrawer'));
    await pc.click('#sideCloseBtn');
    check('...its back arrow closes it', await until(async()=> !(await pc.isVisible('#sideDrawer'))));
    check('...with only the four working cards on the page', await pc.evaluate(()=> [...document.querySelector('.dashboard-row').children].flatMap(e => e.id ? [e] : [...e.children]).filter(e => e.offsetParent).length) === 4);
    // Settings on a computer open full screen straight away (no separate full-screen button).
    const settingsFull = () => pc.evaluate(()=> document.getElementById('settingsCard').classList.contains('settings-full'));
    await pc.click('#settingsToggle');
    check('on a computer settings open full screen, with an X and no full-screen button', await until(settingsFull) && await pc.isVisible('#settingsBackBtn') && !(await pc.isVisible('#settingsExpandBtn')));
    const shows = sel => pc.locator(sel).first().isVisible(), title = () => pc.textContent('#settingsTitle');
    check('settings is a list in four groups, with every page closed', (await pc.$$eval('.settings-group-title', l => l.map(e => e.textContent).join())) === 'Your shop,Money and reports,Fees,More' && await pc.$$eval('.settings-cat-body', l => l.every(e => !e.offsetParent)));
    check('...My business last in its group, Backups and emails last of all', (await pc.$$eval('.settings-cat .settings-row-title', l => l.map(e => e.textContent).join())) === 'Team,Terminals,Lock screen,My business,Capital,Deductions,Transactions in reports,What you charge,What providers charge,Safety tips,Master admin,Backups and emails');
    check('...each row showing what is set now', await pc.$$eval('.settings-cat:not([style*="none"]) .settings-row-value', l => l.length >= 10 && l.every(e => e.textContent.trim())), await pc.$$eval('.settings-row-value', l => l.map(e => e.textContent).join(' | ')));
    await pc.click('#setCatTips .settings-row');
    check('each tip in Settings shows in full while editing (its box fits the text)', await until(()=> pc.evaluate(()=> { const t = [...document.querySelectorAll('#safetyTipsEditor .tip-textarea')]; return t.length > 0 && t.every(x => x.scrollHeight <= x.clientHeight + 2); })));
    await pc.keyboard.press('Escape'); await until(async()=> (await title()) === 'Settings');
    await pc.click('#setCatRates .settings-row');
    check('a row opens its own page, with its name on top and the list gone', await until(()=> shows('#billFee')) && (await title()) === 'What providers charge' && !(await shows('#setCatTeam')) && await shows('#settingsBackBtn') && (await pc.getAttribute('#settingsBackBtn', 'aria-label')) === 'Back' && (await pc.$$eval('#settingsCard .settings-topbar :is(.calc-back, .side-close)', l => l.filter(e => e.offsetParent).length)) === 1, await title());
    await pc.keyboard.press('Escape');
    check('...Esc returns to the list', await until(async()=> (await title()) === 'Settings' && await shows('#setCatTeam') && !(await shows('#billFee'))) && await settingsFull());
    await pc.click('#setCatRates .settings-row'); await wait(300); await pc.goBack();
    check('...so does the browser\'s back button', await until(async()=> (await title()) === 'Settings' && await shows('#setCatTeam')) && await settingsFull());
    await pc.goForward(); check('...and forward opens it again', await until(()=> shows('#billFee')));
    await pc.click('#settingsBackBtn'); check('...and the X, its only button', await until(()=> shows('#setCatTeam')) && await settingsFull());
    await wait(300); await pc.keyboard.press('Escape');
    check('...Esc from the list closes settings, back to the main screen it was opened from', await until(async()=> !(await settingsFull()) && !(await pc.isVisible('#settingsContent'))) && await until(async()=> !(await pc.isVisible('#sideDrawer'))));
    await pc.click('#settingsToggle'); await until(settingsFull); await pc.click('#setCatRates .settings-row'); await wait(300); await pc.click('#settingsBackBtn'); await until(()=> shows('#setCatTeam')); await wait(300); await pc.click('#settingsBackBtn');
    check('the back arrow goes from a page to the list, then out', await until(async()=> !(await settingsFull()) && !(await pc.isVisible('#sideDrawer'))) && await until(()=> pc.evaluate(()=> !(history.state && (history.state.ledgerSide || history.state.ledgerSettings)))), await pc.evaluate(()=> JSON.stringify(history.state)));
    await pc.click('#settingsToggle'); await until(settingsFull); await pc.click('#settingsBackBtn');
    check('...so does the back arrow on the list', await until(async()=> !(await settingsFull()) && !(await pc.isVisible('#sideDrawer'))));
    // Educational & Safety Tips open full screen too.
    const tipsFull = () => pc.evaluate(()=> document.getElementById('safetyCard').classList.contains('tips-full'));
    await pc.click('#safetyToggle');
    check('Educational & Safety Tips open full screen with an X button', await until(tipsFull) && await pc.isVisible('#tipsBackBtn') && await pc.isVisible('#safetyTipsList'));
    await pc.keyboard.press('Escape');
    check('...Esc closes them, back to the main screen', await until(async()=> !(await tipsFull()) && !(await pc.isVisible('#sideDrawer'))));
    await pc.click('#safetyToggle'); await until(tipsFull); await pc.click('#tipsBackBtn');
    check('...so does Back', await until(async()=> !(await tipsFull())));
    // Back from Tips / Settings, opened over the Filter, returns to the Filter.
    await pc.keyboard.press('Escape'); await until(async()=> !(await pc.isVisible('#sideDrawer')));
    // (Real pointer moves: on a wide screen the full-screen Back button sits beside the menu.)
    const centre = async sel => {
      // Wait until it's on screen and has stopped sliding.
      await pc.locator(sel).waitFor({ state: 'visible' });
      let r = null; await until(async()=>{ const n = await pc.locator(sel).boundingBox(); const still = r && n && r.x === n.x && r.y === n.y; r = n; return still; }); return [r.x + r.width/2, r.y + r.height/2]; };
    const pointAndClick = async sel => { const [x, y] = await centre(sel); await pc.mouse.move(x, y, { steps: 10 }); await pc.mouse.down(); await pc.mouse.up(); };
    await pc.setViewportSize({ width: 1920, height: 900 }); await pc.waitForTimeout(300);
    await pc.mouse.move(1500, 600, { steps: 5 }); await pc.waitForTimeout(900);
    const openFilter = async () => {
      await pointAndClick('#filterToggle'); await until(()=> pc.locator('#periodTabs').isVisible()); await wait(400); };
    await openFilter();
    await pointAndClick('#safetyToggle'); await until(tipsFull); await pointAndClick('#tipsBackBtn');
    await until(async()=> !(await tipsFull())); await pc.waitForTimeout(1000);
    check('Back from Tips returns to the Filter it was opened over (not the home page)', await pc.isVisible('#sideDrawer') && await pc.isVisible('#safetyToggle'), await pc.evaluate(()=> JSON.stringify([history.state, document.getElementById('sideDrawer').className, document.getElementById('safetyCard').className])));
    await pointAndClick('#settingsToggle'); await until(settingsFull); await pointAndClick('#settingsBackBtn');
    await until(async()=> !(await settingsFull())); await pc.waitForTimeout(1000);
    check('...and so does Back from Settings', await pc.isVisible('#sideDrawer') && await pc.isVisible('#settingsToggle'));
    { const [x, y] = await centre('#safetyToggle'); await pc.mouse.move(x, y, { steps: 10 }); } await pc.waitForTimeout(200);
    await pc.mouse.move(1500, 600, { steps: 10 }); await wait(1200);
    check('...it stays open while the pointer is away', await pc.isVisible('#sideDrawer'));
    await pc.mouse.click(1500, 600, { delay: 20 }); await wait(400);
    check('...and it is a page of its own: a click beside its card leaves it open, over the whole screen', await pc.isVisible('#sideDrawer') && await pc.evaluate(()=>{ const r = document.getElementById('sideDrawer').getBoundingClientRect(); return r.left === 0 && Math.abs(r.right - innerWidth) < 2 && r.bottom >= innerHeight - 1; }));
    await pointAndClick('#sideCloseBtn'); check('...until its X', await until(async()=> !(await pc.isVisible('#sideDrawer'))));
    await pc.setViewportSize({ width: 1500, height: 900 }); await pc.waitForTimeout(300);
    await pc.mouse.move(1200, 600); await pc.waitForTimeout(900);
    await openFilter();
    check('on a computer its back arrow is in the top row, last, after Sign out', await pc.isVisible('#sideCloseBtn') && await pc.evaluate(()=> document.querySelector('#sideDrawer .top-right #sideCloseBtn') && [...document.querySelectorAll('.top-right button')].filter(e => e.offsetParent).slice(-2).map(e => e.id).join() === 'signOutBtn,sideCloseBtn'));
    check('on a computer Aa is on to begin with (78%)', await pc.evaluate(()=> getComputedStyle(document.documentElement).getPropertyValue('--app-zoom').trim()) === '0.78' && await pc.getAttribute('#textSizeToggle', 'aria-pressed') === 'true');
    await pc.evaluate(()=> document.getElementById('textSizeToggle').click()); await wait(300); // (straight, so the open menu stays open)
    check('...and off, a gentle step bigger (85%)', await pc.evaluate(()=> getComputedStyle(document.documentElement).getPropertyValue('--app-zoom').trim()) === '0.85');
    await pc.evaluate(()=> document.getElementById('textSizeToggle').click()); await wait(300);
    check('with the smaller text size (Aa) the menu still reaches the bottom of the screen', await until(()=> pc.evaluate(()=> { const e = document.elementFromPoint(10, innerHeight - 3); return !!e && document.getElementById('sideDrawer').contains(e); })));
    await pc.keyboard.press('Escape');
    check('...Esc closes it', await until(async()=> !(await pc.isVisible('#sideDrawer'))));
    { if(!(await pc.isVisible('#summaryContent'))) await pc.click('#summaryToggle'); const ft = await pc.$('#perfFilters .perf-section-toggle'); if((await ft.getAttribute('aria-expanded')) !== 'true') await ft.click();
      await pc.click('#periodTabs button[data-val="custom"]'); await wait(300);
      check('the Custom start and end dates fit inside the Filter on a computer', await pc.evaluate((()=>{ const box = document.querySelector('#filterCard').getBoundingClientRect(); return ['#customStartDate','#customEndDate'].every(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return r.width > 0 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5; }); })));
      await pc.click('#periodTabs button[data-val="today"]'); }
    if(await pc.isVisible('#sideDrawer')) await pc.keyboard.press('Escape'); await wait(400);
    check('on a computer the Filter opened from Performance Overview closes back to it (Esc)', await pc.evaluate(()=> document.getElementById('perfCard').classList.contains('tips-full') && !document.getElementById('sideDrawer').classList.contains('open')));
    check('Performance Overview\'s Summary starts open', await pc.isVisible('#netProfit'));
    for(const id of ['perfFilters','perfTotals','perfReports']) if(!(await pc.$eval('#'+id, e=>e.classList.contains('open')))) await pc.click('#'+id+' .perf-section-toggle');
    check('on a computer Performance Overview fills the screen and scrolls inside', await pc.$eval('#perfCard', e=> Math.round(e.getBoundingClientRect().height) >= innerHeight) && await pc.$eval('#summaryContent', e=> e.scrollHeight > e.clientHeight));
    await PC.c.close();
  }

  // ---------- settings open full screen ----------
  {
    await op.click('#settingsToggle');
    const full = await op.evaluate(()=>{ const r = document.getElementById('settingsCard').getBoundingClientRect(); return r.top === 0 && Math.round(r.height) === innerHeight; });
    check('settings open full screen with a back arrow', full && (await op.textContent('#settingsBackBtn')).trim() === '' && (await op.getAttribute('#settingsBackBtn', 'aria-label')) === 'Back' && await op.isVisible('#settingsBackBtn') && await op.isVisible('#settingsContent'));
    await op.click('#settingsBackBtn');
    check('every page has the back arrow, none an X', await op.evaluate(()=>{ const l = ['settingsBackBtn', 'activityBackBtn', 'tipsBackBtn', 'perfBackBtn', 'sideCloseBtn', 'sheetClose', 'calcBackBtn'].map(id => document.getElementById(id)); return l.every(b => b.getAttribute('aria-label') === 'Back' && b.innerHTML === l[0].innerHTML && /M20 12H4/.test(b.innerHTML)); }));
    check('Back closes settings', !(await op.isVisible('#settingsContent')) && await op.isVisible('#settingsToggle'));
    await op.click('#settingsToggle'); await op.goBack();
    check("the phone's back button closes settings too", await until(async()=> !(await op.isVisible('#settingsContent')) && await op.isVisible('#appWrap')));
  }

  // ---------- old records on a second device ----------
  {
    const D2 = await ctx(b, 'second-device'); const dp = D2.p;
    const same = Object.assign({}, legacy[1], { id: 'other-device-copy-of-legacy-2' }); // already uploaded from the first device
    const fresh = { id:'only-on-device-2', date:new Date(now-5*86400e3).toISOString(), provider:'Moniepoint', type:'Withdrawal', amount:7300, customerFee:150, baseFee:37, vatAmt:0, stampAmt:0, autosaveAmt:0, providerFee:37, netProfit:113 };
    await dp.addInitScript(l => { if(!localStorage.getItem('seeded2')){ localStorage.setItem('ledger_transactions', JSON.stringify(l)); localStorage.setItem('seeded2','1'); } }, [legacy[0], same, fresh]);
    await signIn(dp, 'owner@test.com', 'secret123');
    await until(()=> dp.isVisible('#appWrap'), 20000);
    await dp.click('#settingsToggle');
    check('a second device only offers old records the cloud does not have yet', await until(async()=> (await dp.isVisible('#importSection')) && (await dp.textContent('#importBtn')) === 'Upload 1 transaction', 15000), await dp.textContent('#importBtn'));
    await dp.click('#importIgnoreBtn');
    check('Ignore hides the old-records box', !(await dp.isVisible('#importSection')));
    await dp.reload(); await until(()=> dp.isVisible('#appWrap'), 20000);
    check('...a refresh keeps Settings open', await until(()=> dp.evaluate(()=> document.getElementById('settingsCard').classList.contains('settings-full')))); await wait(3000);
    check('...and it stays hidden on that device', !(await dp.isVisible('#importSection')));
    await D2.c.close();
  }

  // ---------- Performance Overview panels open and close ----------
  {
    const P = await ctx(b, 'panels'); const pp = P.p;
    await pp.addInitScript(()=>{ try{ if(!sessionStorage.getItem('x')){ localStorage.removeItem('ledger_perfOpen'); sessionStorage.setItem('x','1'); } }catch(e){} });
    await signIn(pp, 'owner@test.com', 'secret123');
    await until(()=> pp.isVisible('#appWrap'), 20000);
    await pp.click('#summaryToggle');
    check('Summary starts open; Filter and Reports start closed', await pp.isVisible('#netProfit') && !(await pp.isVisible('#periodTabs')) && !(await pp.isVisible('#csvBtn')));
    await pp.click('#perfTotals .perf-section-toggle');
    check('tapping Summary closes it', !(await pp.isVisible('#netProfit')));
    await pp.click('#perfReports .perf-section-toggle');
    await pp.reload(); await until(()=> pp.isVisible('#appWrap'), 20000);
    check('a refresh keeps Performance Overview open', await until(()=> pp.isVisible('#summaryContent')));
    check('the phone remembers which panels were open (Summary closed, Reports open)', await until(()=> pp.isVisible('#csvBtn')) && !(await pp.isVisible('#netProfit')));
    await pp.click('#perfTotals .perf-section-toggle');
    check('tapping Summary again opens it', await until(()=> pp.isVisible('#netProfit')));
    await P.c.close();
  }

  // ---------- reports and backups ----------
  if(!(await sp.isVisible('#summaryContent'))) await sp.click('#summaryToggle');
  await sp.click('#periodTabs button[data-val="all"]');
  await sp.click('#loggedByFilter button:has-text("Everyone")');
  await wait(800);
  {
    const [dl] = await Promise.all([ sp.waitForEvent('download'), sp.click('#sharePdfBtn') ]);
    const raw = fs.readFileSync(await dl.path(), 'latin1');
    check("salesperson's PDF with Everyone covers the whole shop", /Uweribe/.test(raw) && /Test Staff/.test(raw));
  }
  await sp.click('#loggedByFilter button:has-text("Test Staff")'); await wait(500);
  {
    const [dl] = await Promise.all([ sp.waitForEvent('download'), sp.click('#sharePdfBtn') ]);
    const raw = fs.readFileSync(await dl.path(), 'latin1');
    check("...and with their own name picked, only their entries", /by Test Staff/.test(raw) && !/Uweribe/.test(raw));
  }
  check('salesperson sees Share PDF and Excel, but not Download PDF', await sp.isVisible('#sharePdfBtn') && await sp.isVisible('#csvBtn') && !(await sp.isVisible('#downloadPdfBtn')));
  if(await op.isVisible('#sideDrawer')){ await op.click('#sideCloseBtn'); await until(async()=> !(await op.isVisible('#sideDrawer'))); }
  if(!(await op.isVisible('#summaryContent'))) await op.click('#summaryToggle');
  check('owner sees Download PDF', await op.isVisible('#downloadPdfBtn'));
  {
    const [dl] = await Promise.all([ sp.waitForEvent('download'), sp.click('#csvBtn') ]);
    const rows = fs.readFileSync(await dl.path(), 'utf8').replace('\ufeff','').trim().split('\r\n');
    const head = rows[0].split(',');
    check("salesperson's spreadsheet with their own name picked has only their entries", rows.length > 1 && rows.slice(1).every(r => r.split(',')[head.indexOf('Logged by')] === 'Test Staff'), rows.slice(1).map(r => r.split(',')[4]).join('|'));
    check("...without the owner-only columns", !head.includes('Auto-save') && !head.includes('Total cost') && head.includes('Net profit'), rows[0]);
  }
  await sp.click('#loggedByFilter button:has-text("Everyone")');
  // Deleted entries leave the owner's log two hours after they were deleted.
  {
    const ago = h => new Date(Date.now() - h*3600e3).toISOString();
    const delTx = (id, amount, h) => admin(`businesses/0xxeZTLlaAeTzTgpezc58hwDxXp2/transactions/${id}`, { id:{stringValue:id}, loggedBy:{ stringValue:'LDtRV9smFfdcudaBjiWixXyyg9A2' }, loggedByName:{stringValue:'Test Staff'}, deleted:{ booleanValue:true }, deletedBy:{ stringValue:'LDtRV9smFfdcudaBjiWixXyyg9A2' }, deletedAt:{ timestampValue: ago(h) }, date:{ stringValue: new Date().toISOString() }, createdAt:{ timestampValue: ago(0) }, provider:{stringValue:'Moniepoint'}, type:{stringValue:'Withdrawal'}, amount:{integerValue:String(amount)}, customerFee:{integerValue:'100'}, baseFee:{integerValue:'20'}, providerFee:{integerValue:'20'}, netProfit:{integerValue:'80'} });
    await delTx('del-1h', 6111, 1); await delTx('del-3h', 6333, 3);
    check('an entry deleted an hour ago is still shown to the owner', await until(async()=> /6,111/.test(await op.textContent('#logList'))));
    check('an entry deleted three hours ago is gone from the log', !/6,333/.test(await op.textContent('#logList')));
  }
  // Staff can delete (and Clear) only on the day an entry was logged, within 2 hours; the owner within 24 hours.
  {
    const minsToday = ms => { const d = new Date(ms); return d.getHours()*60 + d.getMinutes(); };
    const watMins = Math.floor(((Date.now() + 3600e3) % 86400e3) / 60e3);
    if(Math.min(minsToday(Date.now()), watMins) > 200){
      const ago = m => new Date(Date.now() - m*60e3).toISOString();
      const oldTx = (id, amount, m) => admin(`businesses/0xxeZTLlaAeTzTgpezc58hwDxXp2/transactions/${id}`, { id:{stringValue:id}, loggedBy:{ stringValue:'LDtRV9smFfdcudaBjiWixXyyg9A2' }, loggedByName:{stringValue:'Test Staff'}, deleted:{ booleanValue:false }, date:{ stringValue: ago(m) }, createdAt:{ timestampValue: ago(m) }, provider:{stringValue:'Moniepoint'}, type:{stringValue:'Withdrawal'}, amount:{integerValue:String(amount)}, customerFee:{integerValue:'100'}, baseFee:{integerValue:'20'}, providerFee:{integerValue:'20'}, netProfit:{integerValue:'80'} });
      await oldTx('old-130m', 7130, 130); await oldTx('old-190m', 7190, 190); await oldTx('old-25h', 7250, 25*60);
      const rowCtl = async (pg, amt) => pg.$$eval('#logList .log-item', (els, amt) => { const e = els.find(x => x.textContent.includes(amt)); return !e ? 'missing' : e.querySelector('.del') ? 'delete' : 'none'; }, amt);
      const spLogWasOpen = await sp.isVisible('#logContent'); if(!spLogWasOpen) await sp.click('#logToggle');
      check('staff: their own entry logged 2h10m ago has no delete link any more', await until(async()=> await rowCtl(sp, '7,130') === 'none'), await rowCtl(sp, '7,130'));
      if(!spLogWasOpen) await sp.click('#logToggle');
      check('owner: the same entry can still be deleted (under 24 hours)', await until(async()=> await rowCtl(op, '7,130') === 'delete'), await rowCtl(op, '7,130'));
      check('owner: an entry logged 3h10m ago can still be deleted', await rowCtl(op, '7,190') === 'delete', await rowCtl(op, '7,190'));
      await op.click('#periodTabs button[data-val="all"]');
      check('owner: an entry logged 25 hours ago has no delete link', await until(async()=> await rowCtl(op, '7,250') === 'none'), await rowCtl(op, '7,250'));
      await op.click('#periodTabs button[data-val="today"]'); await wait(300);
      await op.click('#clearLogBtn');
      const canDel = await op.$$eval('#logList .del', els => els.length);
      const clearLabel = await op.textContent('#clearLogBtn');
      check("owner: Clear only counts entries that can still be deleted", new RegExp('Clear ' + canDel + '\\?').test(clearLabel), `${clearLabel} vs ${canDel} deletable`);
      await wait(3500); // let the Clear confirmation lapse
    } else console.log('(skipped the 2h/3h delete-window checks: too close to midnight)');
  }
  {
    await op.click('#periodTabs button[data-val="all"]'); await wait(500);
    const shown = parseInt(await op.textContent('#txCount'));
    const [dl] = await Promise.all([ op.waitForEvent('download'), op.click('#csvBtn') ]);
    const csv = fs.readFileSync(await dl.path(), 'utf8'); const rows = csv.trim().split('\r\n');
    check('Excel download has a header and one row per entry shown', rows[0].replace('\ufeff','').startsWith('Date,Time,Provider,Type,Logged by,Amount') && rows.length - 1 === shown, `${rows.length - 1} rows vs ${shown}`);
    check('...named after the business', /^triumph-ventures-.*\.csv$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  }
  await logTx(sp, 'Transfer', '1234', '50');
  await until(async()=> /1,234/.test(await sp.textContent('#logList')));
  await sp.click('#logList .del'); await wait(400); await sp.click('#logList .del');
  await until(async()=> /Deleted by Test Staff/.test(await op.textContent('#logList')));
  await op.click('#settingsToggle');
  {
    const [dl] = await Promise.all([ op.waitForEvent('download'), op.click('#backupBtn') ]);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    check('full backup includes old entries (60 days)', /legacy-1/.test(csv));
    check('full backup includes deleted entries', /,yes,Test Staff,/.test(csv));
    const csvRows = csv.trim().split('\r\n');
    check('the spreadsheet has the bill and cash columns', /Bills paid,Bill amount,Cash given to customer,Kept as service fee/.test(csvRows[0]), csvRows[0]);
    check('the spreadsheet shows each bill, the total, the cash and the kept fee', csvRows.some(r => /Withdraw\+Bill,.*,DSTV 11000; GOTV 4000,15000,4700,300,/.test(r)), csvRows.find(r => /DSTV 11000; GOTV/.test(r)) || '');
  }
  await leaveSettings(op);

  // ---------- a wrong phone clock can't backdate an entry ----------
  const Clk = await ctx(b, 'clock'); const kp = Clk.p;
  await kp.addInitScript(() => { const shift = -2*86400e3; const RD = Date; class D extends RD { constructor(...a){ if(a.length) super(...a); else super(RD.now() + shift); } static now(){ return RD.now() + shift; } } window.Date = D; });
  await signIn(kp, 'staff@test.com', 'secret123');
  await until(()=> kp.isVisible('#appWrap'), 20000);
  const beforeClock = await logCount(op);
  await logTx(kp, 'Withdrawal', '7777', '100');
  check('entry from a phone 2 days behind reaches the owner', await until(async()=> (await logCount(op)) === beforeClock + 1, 15000));
  const clockItem = op.locator('#logList .log-item:has-text("7,777")').first();
  check("...dated by the server, not the phone", await until(async()=> /phone clock was 2 days behind/.test(await clockItem.textContent())), await clockItem.textContent().catch(()=>''));
  await Clk.c.close();

  // ---------- the owner's own username ----------
  await op.click('#settingsToggle');
  check('Save username only shows once it is changed', !(await op.isVisible('#ownerUsernameBtn')) && !(await op.isVisible('#ownerPhoneBtn')) && !(await op.isVisible('#bizNameBtn')));
  await op.fill('#ownerUsernameInput', 'uche'); await op.click('#ownerUsernameBtn');
  check("owner can't take a salesperson's username", await until(async()=> /already taken/.test(await op.textContent('#ownerUsernameStatus'))), await op.textContent('#ownerUsernameStatus'));
  await op.fill('#ownerUsernameInput', 'no good!'); await op.click('#ownerUsernameBtn');
  check('a badly formed owner username is refused', await until(async()=> /3–30 letters/.test(await op.textContent('#ownerUsernameStatus'))), await op.textContent('#ownerUsernameStatus'));
  await op.fill('#ownerUsernameInput', 'Uweribe'); await op.click('#ownerUsernameBtn');
  check('owner saves a username', await until(async()=> /Saved ✓/.test(await op.textContent('#ownerUsernameStatus'))) && (await op.$eval('#ownerUsernameInput', e=>e.value)) === 'Uweribe', await op.textContent('#ownerUsernameStatus'));
  await op.fill('#ownerUsernameInput', 'uweribe'); await op.click('#ownerUsernameBtn'); check('only the capitals can be changed too', await until(async()=> /Saved ✓ You can now sign in with "uweribe"/.test(await op.textContent('#ownerUsernameStatus'))), await op.textContent('#ownerUsernameStatus'));
  await op.fill('#ownerUsernameInput', 'Uweribe'); await op.click('#ownerUsernameBtn'); check('...and back, and it is kept', await until(async()=> /sign in with "Uweribe"/.test(await op.textContent('#ownerUsernameStatus'))) && (await fetch(emu.DB + '/v1/projects/ledger-3c7f0/databases/(default)/documents/usernames/uweribe', { headers:{ Authorization:'Bearer owner' } })).status === 200, await op.textContent('#ownerUsernameStatus'));
  await leaveSettings(op);
  {
    const OU = await ctx(b, 'owner-username'); const up = OU.p;
    for(const wrong of ['uweribe', 'UWERIBE']){
      await signIn(up, wrong, 'secret123', 'owner');
      check(`"${wrong}" does not open an account saved as "Uweribe"`, await until(async()=> /exactly as you saved it/.test(await up.textContent('#authStatus')), 15000) && !(await up.isVisible('#appWrap')), await up.textContent('#authStatus'));
      await up.reload(); await until(()=> up.isVisible('#authForm'), 15000);
      check('...and leaves nobody signed in', await up.isVisible('#authForm') && !(await up.isVisible('#appWrap')));
    }
    await signIn(up, 'Uweribe', 'secret123', 'owner');
    check('owner signs in with their username', await until(async()=> /^Triumph Ventures · /.test(await up.textContent('#whoLabel')), 20000), await up.textContent('#whoLabel'));
    await OU.c.close();
  }

  // ---------- a new business owner signs up ----------
  const Ada = await ctx(b, 'ada'); const ap = Ada.p;
  await ap.goto(PAGE); await ap.waitForSelector('#authForm', { state:'visible' });
  check('sign-in screen offers "Create a business account"', await ap.isVisible('#showSignup'));
  await ap.click('#showSignup');
  await ap.fill('#signupBizName', 'Ada Stores'); await ap.fill('#signupOwnerName', 'Ada'); await ap.fill('#signupEmail', 'owner@test.com'); await ap.fill('#signupPhone', '0803 123 4567'); await ap.fill('#signupPassword', 'secret123'); await ap.check('#signupTerms'); await ap.click('#signupSubmit');
  check('sign-up asks which terminals they use', await until(async()=> /Choose the terminals you use/.test(await ap.textContent('#authStatus'))) && (await ap.$$eval('#signupForm .uses-pick label', e => e.map(x => x.lastElementChild.textContent).join())) === 'Moniepoint,OPay,PalmPay,Nomba,FirstMonie,Baxi,Kolomoni,Paga,Kuda,Quickteller', await ap.textContent('#authStatus'));
  await ap.check('#signupForm .uses-pick input[value="Moniepoint"]'); await ap.click('#signupSubmit');
  check('signing up with an email that already has an account is refused', await until(async()=> /already has an account/.test(await ap.textContent('#authStatus'))), await ap.textContent('#authStatus'));
  check('sign-up form links the Terms of Use and Privacy Policy', !!(await ap.$('#signupForm a[href="terms.html"]')) && !!(await ap.$('#signupForm a[href="privacy.html"]')));
  await ap.fill('#signupEmail', 'ada@test.com'); await ap.fill('#signupPhone', '12345'); await ap.click('#signupSubmit');
  check('sign-up with a bad phone number is refused', await until(async()=> /valid phone number/.test(await ap.textContent('#authStatus'))) && !(await ap.isVisible('#verifyForm')), await ap.textContent('#authStatus'));
  await ap.fill('#signupPhone', '0803 123 4567');
  await ap.uncheck('#signupTerms'); await ap.fill('#signupEmail', 'ada@test.com'); await ap.click('#signupSubmit');
  check('sign-up without ticking the terms box is refused', await until(async()=> /Tick the box to agree/.test(await ap.textContent('#authStatus'))) && !(await ap.isVisible('#appWrap')), await ap.textContent('#authStatus'));
  await ap.check('#signupTerms'); await ap.fill('#signupUsername', 'uweribe'); await ap.click('#signupSubmit');
  check('sign-up with a taken username is refused', await until(async()=> /already taken/.test(await ap.textContent('#authStatus'))) && !(await ap.isVisible('#verifyForm')), await ap.textContent('#authStatus'));
  await ap.fill('#signupUsername', 'AdaStores'); await ap.click('#signupSubmit');
  check('a new owner is asked to confirm their email first', await until(async()=> await ap.isVisible('#verifyForm') && /ada@test\.com/.test(await ap.textContent('#verifyMsg')), 15000) && !(await ap.isVisible('#appWrap')));
  await ap.click('#verifyDone');
  check('...and can\'t continue before opening the link', await until(async()=> /Not confirmed yet/.test(await ap.textContent('#authStatus'))) && !(await ap.isVisible('#appWrap')), await ap.textContent('#authStatus'));
  await ap.reload();
  check('reopening the app goes back to the confirm-your-email step', await until(()=> ap.isVisible('#verifyForm'), 15000));
  check('the confirmation email was sent', await emu.verifyEmail('ada@test.com'));
  await ap.click('#verifyDone');
  check('a new owner waits for approval before using Ledger', await until(async()=> /waiting for approval/.test(await ap.textContent('#authBlocked')) && await ap.isVisible('#authBlocked'), 20000) && !(await ap.isVisible('#appWrap')), await ap.textContent('#authBlocked'));
  // the platform admin approves Ada from Settings
  await op.click('#settingsToggle'); await until(()=> op.isVisible('#adminRefreshBtn')); await op.click('#adminRefreshBtn');
  check('admin sees Ada waiting for approval, at the top of the list', await until(async()=> { const first = await op.$('#adminList .admin-biz'); return !!first && /Ada Stores/.test(await first.textContent()) && /Waiting for approval/.test(await first.textContent()); }) && /1 waiting for approval/.test(await op.textContent('#adminStatus')), await op.textContent('#adminStatus'));
  {
    const card = (await op.textContent('#adminList .admin-biz.pending')).replace(/\s+/g,' ');
    check('...as labelled lines: Name, Business name, Phone number, Email address, Time created, Status', /Name\s*Ada\s*Business name\s*Ada Stores\s*Phone number\s*0803 123 4567\s*Email address\s*ada@test\.com\s*Time created\s*\d{1,2} \w{3} \d{4}, \d{1,2}:\d{2}\s?[ap]\.?m\.?\s*Status\s*Waiting for approval/i.test(card), card);
  }
  check('...and each business shows its account type (MASTER ADMIN / BUSINESS OWNER), with no "(you)"', /MASTER ADMIN/.test(await op.textContent('#adminList')) && /BUSINESS OWNER/.test(await op.textContent('#adminList .admin-biz.pending')) && !/\(you\)/.test(await op.textContent('#adminList')), (await op.textContent('#adminList')).replace(/\s+/g,' ').slice(0,220));
  check('...with Approve and Decline, not Suspend', await op.isVisible('#adminList .admin-biz.pending .admin-approve') && await op.isVisible('#adminList .admin-biz.pending .admin-decline') && !(await op.$('#adminList .admin-biz.pending .admin-suspend')));
  await op.click('#adminList .admin-biz.pending .admin-decline');
  check('...Decline asks to confirm first, saying what will happen', await until(async()=> /Decline the sign-up for Ada Stores \(Ada\)\?[\s\S]*Approve after all/.test(await op.textContent('#adminList .admin-biz.pending .admin-confirm'))));
  await op.click('#adminList .admin-biz.pending .admin-confirm-no');
  check('...Cancel leaves it waiting', await until(async()=> !(await op.$('#adminList .admin-confirm'))) && /waiting for approval/.test(await ap.textContent('#authBlocked')));
  await op.click('#adminList .admin-biz.pending .admin-decline'); await op.click('#adminList .admin-biz.pending .admin-confirm-yes');
  check('a declined owner is told their account wasn\'t approved', await until(async()=> /wasn't approved/.test(await ap.textContent('#authBlocked')), 20000) && !(await ap.isVisible('#appWrap')), await ap.textContent('#authBlocked'));
  check('...and the admin list shows Declined, with "Approve after all"', await until(async()=> /Ada Stores[\s\S]*Status\s*Declined/.test(await op.textContent('#adminList')) && await op.isVisible('#adminList .admin-approve')), (await op.textContent('#adminList')).replace(/\s+/g,' ').slice(0,200));
  await op.click('#adminList .admin-approve');
  check('...approving it opens Ada\'s ledger by itself', await until(async()=> await ap.isVisible('#appWrap') && (await ap.textContent('#whoLabel')) === 'Ada Stores · Ada · OWNER', 20000), await ap.textContent('#whoLabel').catch(()=>''));
  check('...and the list shows Ada as Active', await until(async()=> /Ada Stores[\s\S]*Status\s*Active/.test(await op.textContent('#adminList'))), (await op.textContent('#adminList')).replace(/\s+/g,' ').slice(0,200));
  await leaveSettings(op);
  check('new owner gets their own business', await until(async()=> (await ap.textContent('#whoLabel')) === 'Ada Stores · Ada · OWNER', 20000), await ap.textContent('#whoLabel'));
  check('the username chosen at sign-up is saved', await until(async()=> (await ap.$eval('#ownerUsernameInput', e=>e.value)) === 'AdaStores'), await ap.$eval('#ownerUsernameInput', e=>e.value));
  check('a new business starts with auto-save at ₦0', await until(async()=> (await ap.$eval('#autosaveFlat', e=>e.value)) === '0'), await ap.$eval('#autosaveFlat', e=>e.value));
  check('the terminal chosen at sign-up is the only one in their Ledger', await until(async()=> !(await ap.isVisible('#providerSeg')) && await ap.$eval('#useMoniepoint', e=>e.checked) && !(await ap.$eval('#useOpay', e=>e.checked))) && (await ap.$$('#countFields input[data-key="t:Opay"]')).length === 0 && (await ap.$$('#countFields input[data-key="t:Moniepoint"]')).length === 1);
  await ap.click('#summaryToggle'); await ap.click('#periodTabs button[data-val="all"]');
  check("new business starts empty (can't see Triumph's data)", await until(async()=> (await ap.textContent('#txCount')).startsWith('0 transactions')), await ap.textContent('#txCount'));
  const triumphBefore = await logCount(op);
  await logTx(ap, 'Withdrawal', '9000', '200');
  check('new owner can log in their own business', await until(async()=> (await ap.textContent('#txCount')).startsWith('1 transaction')), await ap.textContent('#txCount'));
  await wait(1500);
  check("Triumph doesn't see Ada's transaction", (await logCount(op)) === triumphBefore, `${triumphBefore} -> ${await logCount(op)}`);
  await ap.click('#settingsToggle');
  check("Ada's team has only Ada", await until(async()=> (await ap.$$('#teamInputs .team-row')).length === 1));
  await ap.fill('#newStaffName', 'Taken'); await ap.click('#addStaffBtn >> xpath=..//summary'); await ap.fill('#newStaffUid', 'LDtRV9smFfdcudaBjiWixXyyg9A2'); await ap.click('#addStaffByUidBtn');
  check("Ada can't take Triumph's salesperson", await until(async()=> /belongs to another business/.test(await ap.textContent('#addStaffStatus'))), await ap.textContent('#addStaffStatus'));
  check("Ada doesn't see the old-ledger section", !(await ap.isVisible('#legacySection')));
  check("Ada doesn't see the platform admin section", !(await ap.isVisible('#adminSection')));
  await leaveSettings(ap);

  // ---------- platform admin ----------
  await op.click('#settingsToggle');
  check('platform admin sees the admin section', await op.isVisible('#adminSection'));
  await op.click('#adminRefreshBtn');
  check('admin list shows both businesses', await until(async()=> /2 businesses/.test(await op.textContent('#adminStatus'))), await op.textContent('#adminStatus'));
  const adaRow = async () => op.$('#adminList .admin-biz:has-text("Ada Stores")');
  check("admin list shows Ada's owner email", /ada@test\.com/.test(await (await adaRow()).textContent()));
  // Remove access for 3 months
  await (await (await adaRow()).$('.admin-remove')).click();
  check('Remove access asks to confirm first, saying what will happen', await until(async()=> /Remove access for Ada Stores \(Ada\) for 3 months\?[\s\S]*locked out until/.test(await (await adaRow()).textContent())), (await (await adaRow()).textContent()).replace(/\s+/g,' ').slice(0,260));
  await (await (await adaRow()).$('.admin-confirm-no')).click();
  check('...Cancel changes nothing', await until(async()=> !(await (await adaRow()).$('.admin-confirm'))) && /Status\s*Active/.test(await (await adaRow()).textContent()) && await ap.isVisible('#appWrap'));
  await (await (await adaRow()).$('.admin-remove')).click(); await (await (await adaRow()).$('.admin-confirm-yes')).click();
  check('admin removes Ada Stores\' access for 3 months', await until(async()=> /Access removed until/.test(await (await adaRow()).textContent())));
  check('Ada is locked out, told until when', await until(async()=> /access to Ledger has been removed until/.test(await ap.textContent('#authBlocked')), 15000) && !(await ap.isVisible('#appWrap')), await ap.textContent('#authBlocked'));
  check("...and can't apply again before the 3 months are up", !(await ap.isVisible('#authApplyAgain')));
  const trySignup = async (email, phone) => {
    const N = await ctx(b, 'signup-' + email); const np = N.p;
    await np.goto(PAGE); await np.waitForSelector('#authForm', { state:'visible' }); await np.click('#showSignup');
    await np.fill('#signupBizName', 'Again Ltd'); await np.fill('#signupOwnerName', 'Again'); await np.fill('#signupEmail', email); await np.fill('#signupPhone', phone);
    await np.fill('#signupPassword', 'secret123'); await np.check('#signupForm .uses-pick input[value="PalmPay"]'); await np.check('#signupTerms'); await np.click('#signupSubmit');
    await until(async()=> /can't be used|confirm|verify/i.test((await np.textContent('#authStatus')) + (await np.isVisible('#verifyForm') ? 'verify' : '')));
    const msg = await np.textContent('#authStatus'); const verify = await np.isVisible('#verifyForm');
    await N.c.close(); return { msg, verify };
  };
  {
    const r = await trySignup('ada.again@test.com', '+234 803 123 4567');
    check("...and Ada's phone number can't sign up again for 3 months (even written +234…)", /phone number can't be used to create a Ledger account until/.test(r.msg) && !r.verify, r.msg);
  }
  // After the 3 months (set the end date in the past): she can apply again, and waits for approval.
  {
    const adaId = await (await adaRow()).getAttribute('data-id');
    await fetch(`${emu.DB}/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${adaId}?updateMask.fieldPaths=removedUntil`, { method:'PATCH', headers:{ Authorization:'Bearer owner', 'Content-Type':'application/json' }, body: JSON.stringify({ fields:{ removedUntil:{ timestampValue: new Date(Date.now() - 86400e3).toISOString() } } }) });
    await ap.reload();
    check('after 3 months Ada can apply again', await until(()=> ap.isVisible('#authApplyAgain'), 15000) && /you can apply again/.test(await ap.textContent('#authBlocked')), await ap.textContent('#authBlocked'));
    await ap.click('#authApplyAgain');
    check('...which puts her back on the waiting screen', await until(async()=> /waiting for approval/.test(await ap.textContent('#authBlocked')), 15000), await ap.textContent('#authBlocked'));
    await op.click('#adminRefreshBtn');
    check('...and back in the admin\'s waiting list', await until(async()=> /Status\s*Waiting for approval/.test(await (await adaRow()).textContent())));
    await (await (await adaRow()).$('.admin-approve')).click();
    check('...approving her opens her ledger again', await until(async()=> await ap.isVisible('#appWrap') && (await ap.textContent('#whoLabel')) === 'Ada Stores · Ada · OWNER', 15000), await ap.textContent('#whoLabel').catch(()=>''));
    // remove again, to try restoring early
    await until(async()=> /Status\s*Active/.test(await (await adaRow()).textContent()));
    await (await (await adaRow()).$('.admin-remove')).click(); await (await (await adaRow()).$('.admin-confirm-yes')).click();
    await until(async()=> /access to Ledger has been removed until/.test(await ap.textContent('#authBlocked')), 15000);
  }
  // Ada's page can hear of it before the admin's own list has refreshed.
  check('...removed again, to restore early', await until(async()=> /Access removed until/.test(await (await adaRow()).textContent())));
  await (await (await adaRow()).$('.admin-restore')).click();
  check('admin restores Ada Stores early', await until(async()=> /Status\s*Active/.test(await (await adaRow()).textContent())));
  check('...which opens her ledger again by itself', await until(async()=> await ap.isVisible('#appWrap') && (await ap.textContent('#whoLabel')) === 'Ada Stores · Ada · OWNER', 15000), await ap.textContent('#whoLabel').catch(()=>''));
  // Suspend (for good)
  await (await (await adaRow()).$('.admin-suspend')).click();
  check('Suspend asks to confirm first, saying it is for good', await until(async()=> /Suspend Ada Stores \(Ada\) for good\?[\s\S]*never/.test(await (await adaRow()).textContent())), (await (await adaRow()).textContent()).replace(/\s+/g,' ').slice(0,260));
  await (await (await adaRow()).$('.admin-confirm-yes')).click();
  check('admin suspends Ada Stores', await until(async()=> /Suspended/.test(await (await adaRow()).textContent())));
  check('Ada is locked out straight away', await until(async()=> /has been suspended/.test(await ap.textContent('#authBlocked')), 15000), await ap.textContent('#authBlocked'));
  check("...and can't see the app", !(await ap.isVisible('#appWrap')));
  {
    const r = await trySignup('ada.third@test.com', '08031234567');
    check("a suspended owner's phone can never sign up again", /phone number can't be used to create a Ledger account\.$/.test(r.msg.trim()) && !r.verify, r.msg);
  }
  await ap.reload();
  check('Ada stays locked out after reload', await until(async()=> /has been suspended/.test(await ap.textContent('#authBlocked'))), await ap.textContent('#authBlocked'));
  await (await (await adaRow()).$('.admin-restore')).click();
  check('admin restores Ada Stores', await until(async()=> /Active/.test(await (await adaRow()).textContent())));
  await wait(800); await ap.reload();
  check('restored Ada gets back in', await until(async()=> (await ap.textContent('#whoLabel')) === 'Ada Stores · Ada · OWNER', 15000), await ap.textContent('#whoLabel'));
  {
    const r = await trySignup('ada.fourth@test.com', '0803 123 4567');
    check("...and restoring her lifts the block on her phone", r.verify || !/can't be used/.test(r.msg), r.msg);
  }
  // Edit limits: business name and own name once every 30 days, phone once every 3 months.
  await ap.click('#settingsToggle'); await until(()=> ap.isVisible('#bizNameInput'));
  check('her email is shown, with a button to change it, once a year', (await ap.isVisible('#emailChangeBtn')) && /once a year/.test(await ap.textContent('#ownerEmailLimit')) && (await ap.$eval('#ownerEmailShown', e=> e.disabled && e.value)) === 'ada@test.com');
  check('her phone number is shown', (await ap.inputValue('#ownerPhoneInput')) === '0803 123 4567', await ap.inputValue('#ownerPhoneInput'));
  await ap.fill('#bizNameInput', 'Ada Stores Ltd'); await ap.click('#bizNameBtn');
  check('Ada renames her business once', await until(async()=> /^Ada Stores Ltd · /.test(await ap.textContent('#whoLabel'))), await ap.textContent('#whoLabel'));
  check('...after which it says when she can next change it', await until(async()=> /you can change it again on/.test(await ap.textContent('#bizNameLimit'))), await ap.textContent('#bizNameLimit'));
  await ap.fill('#bizNameInput', 'Ada Again'); await ap.click('#bizNameBtn');
  check('...and a second rename straight away is refused', await until(async()=> /change your business name again on/.test(await ap.textContent('#bizNameStatus')) && (await ap.inputValue('#bizNameInput')) === 'Ada Stores Ltd' && await boxIcon(ap, '#bizNameInput') === 'pencil'), await ap.textContent('#bizNameStatus'));
  await ap.fill('#ownerPhoneInput', '0812 000 1111'); await ap.click('#ownerPhoneBtn');
  check('Ada changes her phone number once', await until(async()=> /Phone number saved/.test(await ap.textContent('#ownerPhoneStatus'))), await ap.textContent('#ownerPhoneStatus'));
  check('...with a green tick in the box', await boxIcon(ap, '#ownerPhoneInput') === 'tick', await boxIcon(ap, '#ownerPhoneInput'));
  await ap.fill('#ownerPhoneInput', '0812 000 2222'); await ap.click('#ownerPhoneBtn');
  check('...and not again for 3 months', await until(async()=> /change your phone number again on/.test(await ap.textContent('#ownerPhoneStatus'))), await ap.textContent('#ownerPhoneStatus'));
  await leaveSettings(ap);
  await op.click('#adminRefreshBtn');
  check('the admin list shows her new business name and phone', await until(async()=> /Ada Stores Ltd[\s\S]*0812 000 1111/.test(await (await adaRow()).textContent())), (await (await adaRow()).textContent()).replace(/\s+/g,' '));
  await leaveSettings(op);
  await Ada.c.close();

  // ---------- legal pages + copyright ----------
  const L = await ctx(b, 'legal'); const lp = L.p;
  await lp.goto(emu.WEB + '/terms.html');
  const year = new Date().getFullYear(), yearAt = ()=> lp.textContent('footer');
  check('Terms of Use has this year at the bottom', (await yearAt()).startsWith(`© ${year} Triumph Enterprise`), await yearAt());
  check('Terms of Use page names the operator and contact', /Terms of Use/.test(await lp.textContent('h1')) && /Triumph Enterprise/.test(await lp.textContent('body')) && !!(await lp.$('a[href="mailto:victoryuweribe25@gmail.com"]')) && !/\[Operator name\]|\[contact email\]/.test(await lp.textContent('body')));
  await lp.goto(emu.WEB + '/privacy.html');
  check('Privacy Policy has this year too', (await yearAt()).startsWith(`© ${year} Triumph Enterprise`), await yearAt());
  check('Privacy Policy page loads', /Privacy Policy/.test(await lp.textContent('h1')) && /NDPA|Nigeria Data Protection/.test(await lp.textContent('body')));
  check('copyright shows in the app footer', (await op.textContent('#appWrap .legal-footer')).includes(`© ${year} Triumph Enterprise · Ledger · All rights reserved`));
  await L.c.close();

  // ---------- calculator from the sign-in screen ----------
  {
    const G = await ctx(b, 'guest-calc'); const gp = G.p;
    await gp.goto(PAGE); await gp.waitForSelector('#authForm', { state:'visible' });
    check('the sign-in screen has a Calculator button', await gp.isVisible('#authCalcBtn'));
    await gp.click('#authCalcBtn');
    check('...which opens the calculator full screen without signing in', await until(()=> gp.isVisible('#calcBody')) && !(await gp.isVisible('#appWrap')));
    for(const k of ['1','2','+','3','=']) await gp.click(`#calcBody .calc-btn[data-calc="${k}"]`);
    check('...and it works', (await gp.textContent('#calcDisplay')).trim() === '15', await gp.textContent('#calcDisplay'));
    await gp.click('#calcBackBtn');
    check('Back returns to the sign-in screen', await until(()=> gp.isVisible('#authForm')) && !(await gp.isVisible('#calcBody')));
    await G.c.close();
  }

  // ---------- login choice ----------
  const W = await ctx(b, 'wrongchoice'); const wp = W.p;
  await signIn(wp, 'owner@test.com', 'secret123', 'staff');
  check('owner login with "Salesperson" chosen is refused', await until(async()=> /BUSINESS OWNER login — choose "BUSINESS OWNER"/.test(await wp.textContent('#authStatus'))), await wp.textContent('#authStatus'));
  check('...and the app never appeared, not even briefly', (await wp.evaluate(()=> window.__appShown)) === false);
  await wp.reload(); await wp.waitForSelector('#authForm', { state:'visible' });
  check('nothing is pre-selected when the sign-in screen opens', !(await wp.$('#authRole button.active')) && /Choose how/.test(await wp.textContent('#authSub')), await wp.textContent('#authSub'));
  await wp.fill('#authEmail','owner@test.com'); await wp.fill('#authPassword','secret123'); await wp.click('#authSubmit');
  check('signing in without choosing is refused', await until(async()=> /Choose BUSINESS OWNER or STAFF first/.test(await wp.textContent('#authStatus'))) && !(await wp.isVisible('#appWrap')), await wp.textContent('#authStatus'));
  await wp.click('#authRole button[data-val="owner"]'); await wp.fill('#authEmail','owner@test.com'); await wp.fill('#authPassword','secret123'); await wp.click('#authSubmit');
  check('choosing Business Owner then lets the owner in', await until(async()=> (await wp.textContent('#whoLabel')) === 'Triumph Ventures · Uweribe · OWNER'), await wp.textContent('#whoLabel'));
  await wp.reload();
  check('a saved sign-in reopens without asking again', await until(()=> wp.isVisible('#appWrap')));

  // ---------- stranger ----------
  const X = await ctx(b, 'stranger'); const xp = X.p;
  await signIn(xp, 'stranger@test.com', 'secret123');
  check('unknown account is blocked', await until(async()=> /doesn't have access to (a|this) ledger/.test(await xp.textContent('#authBlocked'))));
  check('...and never sees the app', !(await xp.isVisible('#appWrap')));

  // ---------- sign out ----------
  const toolsIn = () => sp.evaluate(()=>{ const b = document.getElementById('signOutBtn'); b.closest('.top-right').scrollLeft = 9999; const r = b.getBoundingClientRect(); return (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b ? '' : 'covered ') + b.closest('.side-head, .tips-topbar, .top-bar').className; });
  await sp.evaluate(()=> document.getElementById('filterToggle').click()); await wait(500);
  check('Aa, day/dark and Sign out are on the menu too', (await toolsIn()) === 'side-head', await toolsIn());
  await sp.click('#safetyToggle'); await wait(500);
  check('...and on Tips', /^calc-topbar tips-topbar/.test(await toolsIn()), await toolsIn());
  await sp.click('#signOutBtn'); check('sign out asks to confirm', (await sp.textContent('#signOutBtn')) === 'Confirm'); await wait(600); await sp.click('#signOutBtn');
  check('staff signs out back to the sign-in form', await until(()=> sp.isVisible('#authForm')));
  check('...with nothing left open over it', await sp.evaluate(()=>{ const r = document.getElementById('authEmail').getBoundingClientRect(); return !document.querySelector('.tips-full, .settings-full, .side-drawer.open') && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).id === 'authEmail'; }));
  check('the calculator has its own bar, without those buttons', !(await sp.$('#calcCard .top-right')) && !!(await sp.$('.top-bar .top-right')));
  check('after signing out, no option is selected for the next person', !(await sp.$('#authRole button.active')));
  // ---------- settings never carry over between businesses on the same phone ----------
  await op.click('#signOutBtn'); await wait(600); await op.click('#signOutBtn');
  await op.waitForSelector('#authForm', { state:'visible' });
  await op.click('#authRole button[data-val="owner"]'); await op.fill('#authEmail', 'AdaStores'); await op.fill('#authPassword', 'secret123'); await op.click('#authSubmit');
  check('a second owner signs in on the same phone', await until(async()=> (await op.textContent('#whoLabel')) === 'Ada Stores Ltd · Ada · OWNER', 15000), await op.textContent('#whoLabel'));
  check("...and starts with their own rates, not the previous business's", await until(async()=> (await op.$eval('#mp_transfer', e=>e.value)) === '20' && (await op.$eval('#autosaveFlat', e=>e.value)) === '0'), `${await op.$eval('#mp_transfer', e=>e.value)} / ${await op.$eval('#autosaveFlat', e=>e.value)}`);
  // ---------- links in the app's emails open on Ledger's own page ----------
  const authApi = (path, body) => fetch(`${emu.AUTH}/identitytoolkit.googleapis.com/v1/${path}?key=test`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) }).then(r=>r.json());
  const latestCode = async (email, type) => (await (await fetch(emu.AUTH + '/emulator/v1/projects/ledger-3c7f0/oobCodes')).json()).oobCodes.filter(c => c.email === email && c.requestType === type).pop().oobCode;
  const LINK = await ctx(b, 'emaillink'); const lk = LINK.p;
  // ---------- "Forgot password?" goes through Ledger's email service ----------
  const emailService = await (await import('./email-service-harness.mjs')).startEmailService({ port: 8787 });
  await authApi('accounts:signUp', { email:'viaservice@test.com', password:'oldpass1', returnSecureToken:true });
  await lk.goto(PAGE); await lk.waitForSelector('#authForm', { state:'visible' });
  await lk.fill('#authEmail', 'viaservice@test.com'); await lk.click('#authForgot');
  check('"Forgot password?" says a link is on its way', await until(async()=> /reset link is on its way/.test(await lk.textContent('#authStatus'))), await lk.textContent('#authStatus'));
  const serviceMail = emailService.state.sent.at(-1);
  check('...and the email service sent it, as Ledger', !!serviceMail && serviceMail.to[0].email === 'viaservice@test.com' && serviceMail.sender.name === 'Ledger');
  const serviceLink = serviceMail.htmlContent.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&');
  await lk.goto(serviceLink); await lk.waitForSelector('#resetForm', { state:'visible' });
  await lk.fill('#resetPassword', 'viapass12'); await lk.fill('#resetPassword2', 'viapass12'); await lk.click('#resetSubmit');
  await lk.waitForSelector('#actionForm', { state:'visible' });
  check('the link in that email opens Ledger\'s page and changes the password', !!(await authApi('accounts:signInWithPassword', { email:'viaservice@test.com', password:'viapass12', returnSecureToken:true })).idToken);
  // A signed-up owner's "send the email again" goes the same way.
  const verifyOwner = await ctx(b, 'verifyowner'); const vp = verifyOwner.p;
  const sentBefore = emailService.state.sent.length;
  await vp.goto(PAGE); await vp.waitForSelector('#authForm', { state:'visible' });
  await vp.click('#showSignup'); await vp.fill('#signupBizName', 'Mail Shop'); await vp.fill('#signupOwnerName', 'Mail Owner'); await vp.fill('#signupEmail', 'mailowner@test.com'); await vp.fill('#signupPhone', '08012345678'); await vp.fill('#signupPassword', 'secret123'); await vp.check('#signupForm .uses-pick input[value="Opay"]'); await vp.check('#signupTerms'); await vp.click('#signupSubmit');
  await vp.waitForSelector('#verifyForm', { state:'visible' });
  const verifyMail = emailService.state.sent.at(-1);
  check('a new owner\'s confirmation email comes from the service', emailService.state.sent.length === sentBefore + 1 && verifyMail.to[0].email === 'mailowner@test.com' && verifyMail.subject === 'Confirm your email for Ledger', verifyMail && verifyMail.subject);
  await vp.click('#verifyResend');
  check('"Send the email again" works', await until(async()=> /Sent again/.test(await vp.textContent('#authStatus'))) && emailService.state.sent.length === sentBefore + 2, await vp.textContent('#authStatus'));
  const verifyErrs = vp.errs.slice();
  await verifyOwner.c.close();
  // ---------- an owner changes their email (op is signed in as Ada here) ----------
  {
    const docs = async p => (await (await fetch(`${emu.DB}/v1/projects/ledger-3c7f0/databases/(default)/documents/${p}`, { headers:{ Authorization:'Bearer owner' } })).json());
    const adaUid = (await authApi('accounts:signInWithPassword', { email:'ada@test.com', password:'secret123', returnSecureToken:true })).localId;
    await fetch(`${emu.DB}/v1/projects/ledger-3c7f0/databases/(default)/documents/businesses/${adaUid}/transactions/keepme`, { method:'PATCH', headers:{ Authorization:'Bearer owner', 'Content-Type':'application/json' }, body: JSON.stringify({ fields:{ amount:{ integerValue:'5000' }, type:{ stringValue:'Withdrawal' }, provider:{ stringValue:'Moniepoint' }, profit:{ integerValue:'50' }, deleted:{ booleanValue:false }, loggedBy:{ stringValue:adaUid }, date:{ stringValue:new Date().toISOString() }, createdAt:{ timestampValue:new Date().toISOString() } } }) });
    // Everything the business has, less the three places its email is kept.
    const all = async () =>{
      const out = {};
      for(const c of ['transactions', 'settings', 'staff', 'counts', 'pending']) for(const d of (await docs(`businesses/${adaUid}/${c}?pageSize=300`)).documents || []){ const f = { ...d.fields }; if(c === 'staff' && d.name.endsWith(adaUid)) delete f.email; out[d.name] = f; }
      const f = { ...(await docs(`businesses/${adaUid}`)).fields }; ['ownerEmail', 'previousEmail', 'emailChangedAt', 'emailChangedAt2', 'emailChangedAt3'].forEach(k => delete f[k]); out.business = f;
      return JSON.stringify(out, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);
    };
    const before = await all();
    if(!(await op.isVisible('#emailChangeBtn')) && !(await op.isVisible('#settingsToggle'))) await op.click('#filterToggle'); await wait(400);
    if(!(await op.isVisible('#emailChangeBtn'))) await op.click('#settingsToggle'); await wait(400);
    if(!(await op.isVisible('#emailChangeBtn'))) await op.click('#setCatBusiness .settings-row');
    await op.click('#emailChangeBtn');
    const ask = async (email, pw) =>{ await op.fill('#newEmailInput', email); await op.fill('#emailPassword', pw); await op.click('#emailSendBtn'); };
    const says = re => until(async()=> re.test(await op.textContent('#ownerEmailStatus')));
    const mails = emailService.state.sent.length;
    await ask('ada.new@test.com', 'wrongpass'); check('a wrong password is refused', await says(/password isn't right/), await op.textContent('#ownerEmailStatus'));
    await ask('owner@test.com', 'secret123'); check('so is an email that already has a login', await says(/already has a Ledger login/), await op.textContent('#ownerEmailStatus'));
    check('...and nothing was sent', emailService.state.sent.length === mails);
    await op.fill('#newEmailInput', 'ada.new@test.com'); await op.locator('#emailChangeForm').scrollIntoViewIfNeeded(); await op.screenshot({ path: path.join(OUT, 'email-change.png') });
    await ask('ada.new@test.com', 'secret123');
    check('the link is on its way to the new email', await until(async()=> /We sent a link to ada\.new@test\.com/.test(await op.textContent('#emailWaiting'))), await op.textContent('#ownerEmailStatus'));
    await op.locator('#emailWaiting').scrollIntoViewIfNeeded(); await op.screenshot({ path: path.join(OUT, 'email-waiting.png') });
    check('nothing has changed yet', (await op.inputValue('#ownerEmailShown')) === 'ada@test.com' && !!(await authApi('accounts:signInWithPassword', { email:'ada@test.com', password:'secret123', returnSecureToken:true })).idToken);
    const changeMail = emailService.state.sent.slice(mails).find(m => m.to[0].email === 'ada.new@test.com');
    const oldPhone = await ctx(b, 'oldphone'); await signIn(oldPhone.p, 'ada@test.com', 'secret123', 'owner'); await until(()=> oldPhone.p.isVisible('#appWrap'));
    const linkTab = await op.context().newPage();
    await linkTab.goto(changeMail.htmlContent.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&')); await linkTab.waitForSelector('#actionForm', { state:'visible' });
    check('opening the link changes it', /Your email is now ada\.new@test\.com/.test(await linkTab.textContent('#actionMsg')), await linkTab.textContent('#actionMsg'));
    await linkTab.close();
    check('the phone is signed out', await until(()=> op.isVisible('#authForm'), 15000));
    await op.click('#authRole button[data-val="owner"]'); await op.fill('#authEmail', 'ada.new@test.com'); await op.fill('#authPassword', 'secret123'); await op.click('#authSubmit');
    check('she signs in with the new email, to the same business', await until(async()=> (await op.textContent('#whoLabel')) === 'Ada Stores Ltd · Ada · OWNER', 15000), await op.textContent('#whoLabel'));
    check('her business, Team row and username follow', await until(async()=> (await docs(`businesses/${adaUid}`)).fields.ownerEmail.stringValue === 'ada.new@test.com' && (await docs(`businesses/${adaUid}/staff/${adaUid}`)).fields.email.stringValue === 'ada.new@test.com' && (await docs('usernames/adastores')).fields.email.stringValue === 'ada.new@test.com'));
    check('nothing was wiped: every transaction, report, setting and staff member is the same', (await all()) === before);
    check('she sees when she can change it next', await until(async()=> /change it again on/.test(await op.textContent('#ownerEmailLimit')) && await op.$eval('#emailChangeBtn', e => e.disabled)), await op.textContent('#ownerEmailLimit'));
    await oldPhone.p.reload(); await wait(3000);
    check('a phone still on the old sign-in cannot put the old email back', (await docs(`businesses/${adaUid}`)).fields.ownerEmail.stringValue === 'ada.new@test.com');
    await oldPhone.c.close();
    const byName = await ctx(b, 'byname'); await signIn(byName.p, 'AdaStores', 'secret123', 'owner');
    check('her username signs in again', await until(()=> byName.p.isVisible('#appWrap'), 15000), await byName.p.textContent('#authStatus'));
    await byName.c.close();
  }
  // If the service can't send, Firebase's own email goes instead.
  emailService.state.smtp = 'sign-in';
  await authApi('accounts:signUp', { email:'fallback@test.com', password:'oldpass1', returnSecureToken:true });
  await lk.goto(PAGE); await lk.waitForSelector('#authForm', { state:'visible' });
  await lk.fill('#authEmail', 'fallback@test.com'); await lk.click('#authForgot');
  check('when Gmail refuses the person still sees a link is on its way', await until(async()=> /reset link is on its way/.test(await lk.textContent('#authStatus'))), await lk.textContent('#authStatus'));
  await emailService.close();
  await lk.goto(PAGE); await lk.waitForSelector('#authForm', { state:'visible' });
  await lk.fill('#authEmail', 'fallback@test.com'); await lk.click('#authForgot');
  check('when the service is down the person still sees a link is on its way', await until(async()=> /reset link is on its way/.test(await lk.textContent('#authStatus'))), await lk.textContent('#authStatus'));
  const fallbackCodes = (await (await fetch(emu.AUTH + '/emulator/v1/projects/ledger-3c7f0/oobCodes')).json()).oobCodes.filter(c => c.email === 'fallback@test.com' && c.requestType === 'PASSWORD_RESET');
  check('...because Firebase\'s own email went out both times', fallbackCodes.length >= 2, String(fallbackCodes.length));
  await authApi('accounts:signUp', { email:'forgot@test.com', password:'oldpass1', returnSecureToken:true });
  await authApi('accounts:sendOobCode', { requestType:'PASSWORD_RESET', email:'forgot@test.com' });
  const resetCode = await latestCode('forgot@test.com', 'PASSWORD_RESET');
  await lk.goto(`${PAGE}&mode=resetPassword&oobCode=${resetCode}&apiKey=test&lang=en`);
  await lk.waitForSelector('#resetForm', { state:'visible' });
  check('a reset link opens a Ledger page for that email', /forgot@test\.com/.test(await lk.textContent('#resetMsg')), await lk.textContent('#resetMsg'));
  check('...and not the sign-in form', !(await lk.isVisible('#authForm')));
  await lk.fill('#resetPassword', 'abc'); await lk.fill('#resetPassword2', 'abc'); await lk.click('#resetSubmit');
  check('a short new password is refused', /at least 6/.test(await lk.textContent('#authStatus')), await lk.textContent('#authStatus'));
  await lk.fill('#resetPassword', 'newpass1'); await lk.fill('#resetPassword2', 'newpass2'); await lk.click('#resetSubmit');
  check('two different passwords are refused', /don't match/.test(await lk.textContent('#authStatus')), await lk.textContent('#authStatus'));
  await lk.fill('#resetPassword2', 'newpass1'); await lk.click('#resetSubmit');
  await lk.waitForSelector('#actionForm', { state:'visible' });
  check('the new password is confirmed on the page', /password has been changed/.test(await lk.textContent('#actionMsg')), await lk.textContent('#actionMsg'));
  check('the new password works', !!(await authApi('accounts:signInWithPassword', { email:'forgot@test.com', password:'newpass1', returnSecureToken:true })).idToken);
  check('the old password no longer works', !(await authApi('accounts:signInWithPassword', { email:'forgot@test.com', password:'oldpass1', returnSecureToken:true })).idToken);
  await lk.click('#actionContinue');
  await lk.waitForSelector('#authForm', { state:'visible' });
  check('"Go to sign in" removes the used code from the address', !/oobCode/.test(lk.url()), lk.url());
  await lk.goto(`${PAGE}&mode=resetPassword&oobCode=${resetCode}`);
  await lk.waitForSelector('#actionForm', { state:'visible' });
  check('a used reset link says it expired', /expired or was already used/.test(await lk.textContent('#actionMsg')), await lk.textContent('#actionMsg'));
  await lk.goto(`${PAGE}&mode=recoverEmail&oobCode=not-a-real-code`);
  await lk.waitForSelector('#actionForm', { state:'visible' });
  check('a bad email-change link says it expired', /expired or was already used/.test(await lk.textContent('#actionMsg')), await lk.textContent('#actionMsg'));
  const linkSignIn = await authApi('accounts:signInWithPassword', { email:'forgot@test.com', password:'newpass1', returnSecureToken:true });
  await authApi('accounts:sendOobCode', { requestType:'VERIFY_EMAIL', idToken: linkSignIn.idToken });
  await lk.goto(`${PAGE}&mode=verifyEmail&oobCode=${await latestCode('forgot@test.com', 'VERIFY_EMAIL')}`);
  await lk.waitForSelector('#actionForm', { state:'visible' });
  check('a verify link confirms on a Ledger page', /email is verified/.test(await lk.textContent('#actionMsg')), await lk.textContent('#actionMsg'));
  check('...and the login really is verified', (await authApi('accounts:signInWithPassword', { email:'forgot@test.com', password:'newpass1', returnSecureToken:true }).then(u => authApi('accounts:lookup', { idToken:u.idToken }))).users[0].emailVerified === true);
  // ---------- the sign-in page ----------
  await lk.goto(PAGE); await lk.waitForSelector('#authForm', { state:'visible' });
  check('the sign-in page says what Ledger is', (await lk.textContent('.auth-tagline')) === 'Terminal profit tracker for agents', await lk.textContent('.auth-tagline'));
  const loginCard = await ctx(b, 'logindesk'); const ld = loginCard.p;
  await ld.setViewportSize({ width:1536, height:700 });
  await ld.goto(PAGE); await ld.waitForSelector('#authForm', { state:'visible' });
  const loginBox = await ld.evaluate(() => { const r = document.querySelector('.auth-card').getBoundingClientRect(); return { w: Math.round(r.width), bottom: Math.round(r.bottom) }; });
  check('on a computer the sign-in card is smaller and fits the screen', loginBox.w < 330 && loginBox.bottom <= 700, JSON.stringify(loginBox));
  await loginCard.c.close();
  const linkErrs = lk.errs.slice();
  await LINK.c.close();
  // ---------- Withdraw+Transfer, every part of the form ----------
  const setSetting = (sel, val) => op.evaluate(([s, v]) => { const e = document.querySelector(s); if(e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change', { bubbles:true })); }, [sel, val]);
  await setSetting('#mp_pct', '0.5'); await setSetting('#mp_flat', '100'); await setSetting('#mp_threshold', '20000'); await setSetting('#mp_transfer', '20'); await setSetting('#mp_vatRate', '7.5');
  await setSetting('#stampFlat', '50'); await setSetting('#stampThreshold', '10000'); await setSetting('#billFee', '0'); await setSetting('#bettingFee', '0');
  await setSetting('#autosaveEnabled', true); await setSetting('#autosaveFlat', '50'); await setSetting('#stampOnWithdrawal', false);
  // This shop picked only Moniepoint when signing up.
  await op.evaluate(()=>{ const e = document.querySelector('#useOpay'); if(!e.checked) e.click(); });
  await op.click('#providerSeg button[data-val="Moniepoint"]');
  const legInput = n => `#transferAmountsGrid .field:nth-child(${n}) .transfer-amount-input`;
  const legSame = n => `#transferAmountsGrid .field:nth-child(${n}) .samebank-check`;
  const deducted = () => op.textContent('#machineTotal');
  const remainingText = () => op.textContent('#runningTotalVal');
  const logCombo = text => op.locator(`#logList .log-item:has-text("${text}")`).first();
  const flat = async loc => (await loc.textContent()).replace(/\s+/g,' ');
  const statusText = () => op.textContent('#status');
  const openCombo = async () => { await op.click('#typeSeg button[data-val="WithdrawTransfer"]'); await op.waitForSelector(legInput(1), { state:'visible' }); };
  const clearCombo = async () => { await op.click('#typeSeg button[data-val="Withdrawal"]'); await op.fill('#amount', ''); await op.fill('#customerFee', ''); await op.click('#typeSeg button[data-val="WithdrawTransfer"]'); };

  // The entry from the screenshots: 6,900 + 7,000 cash, two transfers, a 3,500 bill, 400 kept.
  await openCombo();
  await op.fill('#amount', '6900');
  await op.fill(legInput(1), '5000'); await op.fill(legInput(2), '5000');
  check('6,900 withdrawn with 10,000 to send is 3,100 over', /3,100 over/.test(await remainingText()), await remainingText());
  await op.click('#addBtn');
  check('...and it will not save', /exceed available funds/.test(await statusText()), await statusText());
  await op.click('#addCashBtn'); await op.fill('#cashAmount', '7000');
  check('7,000 cash brought in leaves 3,900', /3,900/.test(await remainingText()), await remainingText());
  await op.click('#addBtn');
  check('the 3,900 has to be explained before saving', /Select if ₦3,900/.test(await statusText()), await statusText());
  await op.check('#remainingHandlingBillCheck');
  await op.click('#comboBillerSeg button[data-val="Airtime/Data"]');
  await op.fill('#comboBillerAmounts input[data-biller="Airtime/Data"]', '3500');
  check('the bill leaves 400', /₦400/.test(await remainingText()), await remainingText());
  await op.click('#addBtn');
  check('the last 400 has to be explained too', /₦400 is still unallocated/.test(await statusText()), await statusText());
  await op.check('#remainingHandlingBalanceCheck');
  check('ticking kept takes the 400', /Kept ₦400/.test(await op.textContent('#remainingHandlingBalanceLabel')) && /fully allocated/.test(await remainingText()), await op.textContent('#remainingHandlingBalanceLabel'));
  check('kept stands in for the service fee box', !(await op.isVisible('#customerFee')));
  check('the charges match the terminal: 34.50 + 40 + 3 VAT + 200 auto-save', (await deducted()) === '₦277.5', await deducted());
  check('the breakdown lists every part', /withdrawal fee ₦34\.5 \+ 2 transfer fees ₦40 · VAT ₦3 · stamp duty ₦0 · auto-save ₦200/.test(await op.textContent('#machineBreakdown')), await op.textContent('#machineBreakdown'));
  await op.click('#addBtn');
  const shot = logCombo('withdrew ₦6,900');
  check('it saves with the full story', await until(async()=> /withdrew ₦6,900 \+ ₦7,000 cash brought in \+ sent ₦5,000 \+ ₦5,000 \(2 transfers\) \+ paid ₦3,500 Airtime\/Data payment \+ ₦400 kept as service fee\/charge/.test(await flat(shot))), await flat(shot).catch(()=>''));
  check('the profit is the 400 kept less the charges', /122\.5/.test(await flat(shot)), await flat(shot).catch(()=>''));
  // Nothing from that entry carries into the next one.
  check('the form is clear afterwards', (await op.inputValue('#amount')) === '' && (await op.inputValue(legInput(1))) === '' && !(await op.isVisible('#cashField')) && !(await op.isVisible('#remainingHandlingGroup')) && (await op.isVisible('#customerFee')));
  await op.fill('#amount', '1000'); await op.fill(legInput(1), '500');
  check('and no tick or bill survives', !(await op.isChecked('#remainingHandlingBillCheck')) && !(await op.isChecked('#remainingHandlingBalanceCheck')) && (await op.$$eval('#comboBillerSeg button.active', e => e.length)) === 0 && (await op.inputValue('#customerFee')) === '');
  await clearCombo(); await op.fill(legInput(1), '');

  // Changing a figure after ticking updates everything.
  await op.fill('#amount', '10000'); await op.fill(legInput(1), '8000');
  await op.check('#remainingHandlingBalanceCheck');
  check('kept follows the amount', /Kept ₦2,000/.test(await op.textContent('#remainingHandlingBalanceLabel')), await op.textContent('#remainingHandlingBalanceLabel'));
  await op.fill(legInput(1), '9000');
  check('...when a transfer changes', /Kept ₦1,000/.test(await op.textContent('#remainingHandlingBalanceLabel')), await op.textContent('#remainingHandlingBalanceLabel'));
  await op.fill(legInput(1), '10000');
  check('a transfer that uses it all brings the service fee box back', await op.isVisible('#customerFee') && !(await op.isVisible('#remainingHandlingGroup')));
  await op.click('#addBtn');
  check('...and asks for the fee', /Enter the fee/.test(await statusText()), await statusText());
  await op.fill(legInput(1), '9500');
  check('money left again shows kept still ticked', /Kept ₦500/.test(await op.textContent('#remainingHandlingBalanceLabel')), await op.textContent('#remainingHandlingBalanceLabel'));
  await op.uncheck('#remainingHandlingBalanceCheck');

  // Cash and bill boxes.
  await op.check('#remainingHandlingCustomerCheck'); await op.fill('#cashGivenAmount', '200');
  check('cash given counts down', /₦300/.test(await remainingText()), await remainingText());
  await op.fill('#cashGivenAmount', '800');
  check('too much cash given shows over', /300 over/.test(await remainingText()), await remainingText());
  await op.click('#addBtn');
  check('...and will not save', /exceed the ₦500 remaining/.test(await statusText()), await statusText());
  await op.fill('#cashGivenAmount', '500');
  await op.fill('#customerFee', '100');
  await op.click('#addBtn');
  const given = logCombo('gave ₦500 cash to customer');
  check('cash given saves, with the service fee as the charge', await until(async()=> /charged ₦100/.test(await flat(given))), await flat(given).catch(()=>''));

  // Several bills, each with its own fee and auto-save.
  await setSetting('#billFee', '10'); await setSetting('#bettingFee', '25');
  await op.fill('#amount', '5000'); await op.fill(legInput(1), '1000');
  await op.check('#remainingHandlingBillCheck');
  await op.click('#comboBillerSeg button[data-val="DSTV"]'); await op.click('#comboBillerSeg button[data-val="Betting"]');
  await op.fill('#comboBillerAmounts input[data-biller="DSTV"]', '3000'); await op.fill('#comboBillerAmounts input[data-biller="Betting"]', '1000');
  check('each bill adds its own fee and auto-save', /\+ bill fee ₦35/.test(await op.textContent('#machineBreakdown')) && /auto-save ₦200/.test(await op.textContent('#machineBreakdown')), await op.textContent('#machineBreakdown'));
  await op.click('#comboBillerSeg button[data-val="Betting"]');
  check('deselecting a bill takes it off', /\+ bill fee ₦10/.test(await op.textContent('#machineBreakdown')) && /₦1,000/.test(await remainingText()), await op.textContent('#machineBreakdown'));
  await op.uncheck('#remainingHandlingBillCheck');
  check('unticking bills takes them all off', !/bill fee/.test(await op.textContent('#machineBreakdown')) && /₦4,000/.test(await remainingText()), await remainingText());
  await setSetting('#billFee', '0'); await setSetting('#bettingFee', '0');

  // Same bank.
  await op.fill('#amount', '10000'); await op.fill(legInput(1), '4000'); await op.fill(legInput(2), '6000');
  const paidBoth = await deducted();
  await op.check(legSame(1));
  check('one same-bank transfer drops only its own fee', (await deducted()) !== paidBoth && /1?2? ?transfer fees ₦20/.test(await op.textContent('#machineBreakdown')), await op.textContent('#machineBreakdown'));
  await op.uncheck(legSame(1));
  await op.check('#overrideFee');
  check('all same bank ticks every transfer', await op.isChecked(legSame(1)) && await op.isChecked(legSame(2)) && /transfer fees ₦0/.test(await op.textContent('#machineBreakdown')), await op.textContent('#machineBreakdown'));
  await op.click('#addTransferBtn');
  check('a transfer added afterwards is same bank too', await op.isChecked(legSame(3)), String(await op.isChecked(legSame(3))));
  await op.uncheck(legSame(1));
  check('unticking one transfer unticks all same bank', !(await op.isChecked('#overrideFee')));
  await op.check(legSame(1));
  check('ticking them all ticks it again', await op.isChecked('#overrideFee') === (await op.isChecked(legSame(3)) && await op.isChecked(legSame(4))));
  await clearCombo();

  // More transfers, and stamp duty.
  await op.fill('#amount', '30000'); await op.fill(legInput(1), '10000');
  check('stamp duty applies from the threshold', /stamp duty ₦50/.test(await op.textContent('#machineBreakdown')), await op.textContent('#machineBreakdown'));
  await op.fill(legInput(1), '9999');
  check('...and not below it', /stamp duty ₦0/.test(await op.textContent('#machineBreakdown')), await op.textContent('#machineBreakdown'));
  await op.click('#addTransferBtn'); await op.fill(legInput(3), '12000'); await op.fill(legInput(4), '8001');
  check('four transfers count', /4 transfer|3 transfer fees/.test(await op.textContent('#machineBreakdown')) && /fully allocated/.test(await remainingText()), await op.textContent('#machineBreakdown'));
  await op.click('#transferAmountsGrid .field:nth-child(4) [data-remove]');
  check('removing a transfer gives its money back', /8,001/.test(await remainingText()), await remainingText());
  await clearCombo();

  // Provider and the other forms.
  await op.fill('#amount', '6900'); await op.fill(legInput(1), '5000');
  const mpCost = await deducted();
  await op.click('#providerSeg button[data-val="Opay"]');
  check('OPay has no auto-save and its own rates', !/autosave/.test(await op.textContent('#machineBreakdown')) && (await deducted()) !== mpCost, await op.textContent('#machineBreakdown'));
  await op.click('#providerSeg button[data-val="Moniepoint"]');
  check('back on Moniepoint the charge returns', (await deducted()) === mpCost, await deducted());
  await op.fill(legInput(1), '');
  await op.click('#typeSeg button[data-val="Transfer"]');
  check('other forms hide the transfer section', !(await op.isVisible(legInput(1))) && !(await op.isVisible('#remainingHandlingGroup')));
  await op.fill('#amount', ''); await op.click('#typeSeg button[data-val="WithdrawTransfer"]');

  // Kobo mustn't leave a stray remainder.
  await op.fill('#amount', '1000.10'); await op.fill(legInput(1), '800.20'); await op.fill(legInput(2), '199.90');
  check('kobo adds up to fully allocated', /fully allocated/.test(await remainingText()), await remainingText());
  await op.fill('#customerFee', '100');
  await op.click('#addBtn');
  const kobo = logCombo('withdrew ₦1,000.1');
  check('...and saves', await until(async()=> await kobo.count() > 0), await statusText());
  await op.fill(legInput(1), ''); await op.fill(legInput(2), ''); await clearCombo();

  // Missing pieces.
  await op.click('#addCashBtn'); await op.fill('#cashAmount', '5000'); await op.fill(legInput(1), '5000');
  await op.click('#addBtn');
  check('no withdrawal amount is asked for', /Enter the amount withdrawn/.test(await statusText()), await statusText());
  await op.fill(legInput(1), ''); await op.click('#cashRemoveBtn');
  await op.fill('#amount', '5000');
  await op.click('#addBtn');
  check('no transfer points to Bills', /No transfer\?/.test(await statusText()), await statusText());
  await op.fill('#amount', '');

  await op.click('#typeSeg button[data-val="Withdrawal"]');
  // ---------- day or night follows the system ----------
  const themeNow = () => op.evaluate(() => document.documentElement.getAttribute('data-theme'));
  await op.emulateMedia({ colorScheme:'light' }); await op.reload(); await op.waitForSelector('#themeToggle', { state:'visible' });
  check('a light system setting shows day', (await themeNow()) === 'day', await themeNow());
  await op.emulateMedia({ colorScheme:'dark' });
  check('switching the system to dark switches the app straight away', await until(async()=> (await themeNow()) === 'night'), await themeNow());
  await op.click('#themeToggle');
  check('the sun/moon button still picks the other one', (await themeNow()) === 'day');
  await op.reload(); await op.waitForSelector('#themeToggle', { state:'visible' });
  check('...and it is remembered over the system setting', (await themeNow()) === 'day', await themeNow());
  await op.click('#themeToggle');
  check('choosing the system\'s own again', (await themeNow()) === 'night');
  await op.emulateMedia({ colorScheme:'light' });
  check('...goes back to following the system', await until(async()=> (await themeNow()) === 'day'), await themeNow());
  const darkCtx = await b.newContext({ viewport:{ width:390, height:844 }, colorScheme:'dark', serviceWorkers:'block' }); await emu.usePorts(darkCtx);
  await darkCtx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ path: FB + path.basename(new URL(r.request().url()).pathname), contentType:'text/javascript' }));
  await darkCtx.route('https://cdnjs.cloudflare.com/ajax/libs/jspdf/**', r => r.fulfill({ path: JSPDF, contentType:'text/javascript' }));
  await darkCtx.addInitScript(() => { try{ localStorage.setItem('ledger_theme', 'day'); }catch(e){} document.addEventListener('DOMContentLoaded', () => { window.__firstTheme = document.documentElement.getAttribute('data-theme'); }); });
  const dk = await darkCtx.newPage();
  await dk.goto(PAGE); await dk.waitForSelector('#authForm', { state:'visible' });
  check('a dark phone opens the sign-in page in night, from the first paint', (await dk.evaluate(() => window.__firstTheme)) === 'night' && (await dk.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'night');
  check('...ignoring a day choice saved by the old button', (await dk.evaluate(() => localStorage.getItem('ledger_theme'))) === null);
  await darkCtx.close();
  const errs = [...op.errs, ...sp.errs, ...xp.errs, ...linkErrs, ...verifyErrs];
  check('no page errors', errs.length === 0, errs.join(' | ').slice(0,400));
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  await b.close(); process.exit(failures?1:0);
})().catch(e=>{ console.error('CRASH', e); process.exit(2); });
