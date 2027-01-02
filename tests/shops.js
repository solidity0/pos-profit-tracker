// Several shops under one owner, All shops and the notification bell, against the local
// emulators, on a phone. Run via ./run.sh shops (see README.md).
const { chromium } = require('playwright');
const perfAware = require('./perf-aware.cjs');
const path = require('path');
const emu = require('./emulator.cjs');
const FB = path.join(__dirname, 'node_modules/firebase/');
const PAGE = emu.WEB + '/index.html?emulator=1';
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms=10000){ const t = Date.now(); while(Date.now()-t < ms){ try{ if(await fn()) return true; }catch(e){} await wait(150); } return false; }
const V = v => v === null ? { nullValue: null } : v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { doubleValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(V) } } : { mapValue: { fields: F(v) } };
const F = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, V(v)]));
const ymd = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const ADMIN = emu.TEST_ACCOUNTS[0].uid, BOSS = 'shopBoss00000000000000000001', HELP = 'shopHelper000000000000000001', RIVAL = 'rivalOwner000000000000000001', SECOND = BOSS + '-2';
const docs = p => `${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/${p}`;
const doc = async p => (await (await fetch(docs(p), { headers: emu.ADMIN })).json()).fields || null;
const list = async p => ((await (await fetch(docs(p) + '?pageSize=300', { headers: emu.ADMIN })).json()).documents || []).map(d => d.fields);

(async()=>{
  await emu.reset([emu.TEST_ACCOUNTS[0], { uid: BOSS, email: 'boss@test.com', verified: true }, { uid: HELP, email: 'helper@test.com' }, { uid: RIVAL, email: 'rival@test.com', verified: true }]);
  const now = Date.now(), H = 3600e3, midnight = new Date(ymd(0) + 'T00:00:00').getTime(), at = (day, h) => new Date(ymd(day) + 'T00:00:00').getTime() + h * H;
  const biz = (id, name, owner, email) => emu.adminWrite(`businesses/${id}`, F({ name, ownerUid: id, ownerName: owner, ownerEmail: email, ownerPhone: '08031234567', approved: true, createdAt: new Date(now) }));
  await biz(ADMIN, 'Admin Shop', 'Admin', 'owner@test.com'); await emu.adminWrite(`businesses/${ADMIN}/staff/${ADMIN}`, F({ name: 'Admin' }));
  await biz(BOSS, 'First Shop', 'Boss', 'boss@test.com'); await emu.adminWrite(`businesses/${BOSS}/staff/${BOSS}`, F({ name: 'Boss', email: 'boss@test.com' }));
  await biz(RIVAL, 'Rival Shop', 'Rival', 'rival@test.com'); await emu.adminWrite(`businesses/${RIVAL}/staff/${RIVAL}`, F({ name: 'Rival' }));
  await emu.adminWrite(`businesses/${BOSS}/staff/${HELP}`, F({ name: 'Helper', email: 'helper@test.com', username: 'helper', active: true }));
  await emu.adminWrite(`users/${HELP}`, F({ businessId: BOSS, role: 'staff' })); await emu.adminWrite('usernames/helper', F({ email: 'helper@test.com', businessId: BOSS }));
  const tx = (shop, id, profit, when, by, more) => emu.adminWrite(`businesses/${shop}/transactions/${id}`, F({ provider: 'Moniepoint', type: 'Withdrawal', amount: 20000, customerFee: 300, netProfit: profit, loggedBy: by, deleted: false, date: new Date(when).toISOString(), createdAt: new Date(when), ...more }));
  await tx(BOSS, 'a1', 200, now - 60e3, BOSS); await tx(BOSS, 'a2', 150, now - 50e3, HELP); await tx(BOSS, 'gone', 999, now - 40e3, HELP, { deleted: true, deletedBy: HELP, deletedAt: new Date(now) });
  const rep = (by, atMs, cash, more) => ({ by, atMs, cash, cashParts: [cash], terminals: [], profit: 0, txCount: 0, pending: 0, ...more });
  // The first shop enters Morning and Night every day; yesterday's Night was missed.
  for(const d of [-5, -4, -3, -2]) await emu.adminWrite(`businesses/${BOSS}/counts/${ymd(d)}`, F({ day: ymd(d), opening: rep(HELP, at(d, 6.5), 50000), closing: rep(HELP, at(d, 21), 50000, { basePart: 'opening', basePending: 0, baseProfit: 0, added: 0, takenOut: 0 }) }));
  await emu.adminWrite(`businesses/${BOSS}/counts/${ymd(-1)}`, F({ day: ymd(-1), opening: rep(HELP, at(-1, 6.5), 50000), afternoon: rep(HELP, at(-1, 12), 48500, { basePart: 'opening', basePending: 0, baseProfit: 0, added: 0, takenOut: 0 }) }));

  const b = await chromium.launch(), errs = [];
  async function page(size = { width: 390, height: 844 }){
    const c = await b.newContext({ viewport: size, colorScheme: 'light', serviceWorkers: 'block' }); await emu.usePorts(c);
    await c.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ path: FB + path.basename(new URL(r.request().url()).pathname), contentType: 'text/javascript' }));
    await c.route('https://fonts.googleapis.com/**', r => r.abort());
    const p = perfAware(await c.newPage()); p.setDefaultTimeout(12000); p.on('pageerror', e => errs.push(e.message));
    return p;
  }
  async function signIn(p, email, as){
    await p.goto(PAGE, { timeout: 45000 }); await p.waitForSelector('#authForm', { state: 'visible' });
    await p.click(`#authRole button[data-val="${as}"]`); await p.fill('#authEmail', email); await p.fill('#authPassword', 'secret123'); await p.click('#authSubmit');
  }
  const opened = p => p.waitForFunction(()=> document.querySelector('#appWrap').style.display !== 'none', null, { timeout: 25000 }); // (folded away while it's locked)
  const label = p => p.textContent('#whoLabel'), isShop = (p, who, ms = 20000) => until(async()=> (await p.isVisible('#appWrap')) && (await label(p)) === who, ms);
  const sheet = p => p.innerText('#sheetBody'), looked = [];
  const OUT = path.join(__dirname, 'out'); require('fs').mkdirSync(OUT, { recursive: true });
  const card = async (p, id) => { if(!(await p.isVisible(`#${id}Content`))) await p.click(`#${id}Toggle`); };
  const openShop = async (p, name) => { await p.click('#shopsBtn'); await p.click(`#sheetBody [data-shop]:has(b:text-is("${name}"))`); };
  const settingsPage = async (p, cat) => { await p.click('#filterToggle'); await p.click('#settingsToggle'); await p.click(`#${cat} .settings-row`); };

  // ---------- the shop card ----------
  const op = await page(); await signIn(op, 'boss@test.com', 'owner'); await opened(op);
  check('the card shows the shop and its owner', await isShop(op, 'First Shop · Boss · OWNER'), await label(op));
  await until(async()=> (await op.textContent('#syncBadge')) === 'Connected');
  const boxes = await op.evaluate(()=>{ const b = q => { const r = document.querySelector('.top-context ' + q).getBoundingClientRect(); return { t: r.top, b: r.bottom, r: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), m: Math.round(r.top + r.height / 2) }; }; return { net: b('#syncBadge'), day: b('#todayLabel'), chip: b('.role-chip'), btn: b('#shopsBtn'), biz: b('.who-biz'), name: b('.who-name') }; });
  const level = (x, y) => Math.abs(x.m - y.m) <= 2;
  check("on the owner's phone the OWNER badge and the Shops button share the first line, one size", boxes.chip.w === boxes.btn.w && boxes.chip.h === boxes.btn.h && boxes.chip.t === boxes.btn.t && boxes.chip.r < boxes.btn.r - boxes.btn.w, JSON.stringify(boxes));
  check('...below them the name over the business name, level with Connected and the date, which end where Shops does', boxes.name.t >= boxes.btn.b && boxes.name.b <= boxes.biz.t && level(boxes.name, boxes.net) && level(boxes.biz, boxes.day) && boxes.net.r === boxes.btn.r && boxes.day.r === boxes.btn.r, JSON.stringify(boxes));
  const longName = await op.evaluate(async ()=>{ const b = document.querySelector('.who-biz'), was = b.textContent, box = q => document.querySelector('.top-context ' + q).getBoundingClientRect(), card = document.querySelector('.top-context'), z = card.style.width; b.textContent = 'Blessed Mountain Digital Services and Stores'; card.style.width = (card.offsetWidth - 2) + 'px'; await new Promise(r => setTimeout(r, 400)); const n = box('.who-name'), c = box('#syncBadge'), d = box('#todayLabel'), z2 = b.getBoundingClientRect(); const out = { under: n.top >= c.bottom - 1 && n.bottom <= d.top + 1 && Math.abs(n.right - c.right) <= 1, clear: z2.right <= Math.min(n.left, c.left, d.left), two: z2.height > 35 }; b.textContent = was; card.style.width = z; await new Promise(r => setTimeout(r, 400)); return { ...out, back: !card.classList.contains('long') }; });
  check('...and a business name of two lines has the left side to itself, the name going under Connected', Object.values(longName).every(Boolean), JSON.stringify(longName));
  const myBiz = p => p.evaluate(()=> document.querySelector('#settingsCard.settings-full') && !document.getElementById('setCatBusinessBody').hidden && document.getElementById('settingsTitle').textContent);
  await op.click('.top-context .role-chip'); check('tapping OWNER opens My business', await until(async()=> (await myBiz(op)) === 'My business', 4000)); await wait(500);
  await op.click('#homeBtn'); await wait(900); check('...and the logo leads back home', !(await myBiz(op)) && await op.isVisible('#entryCard') && await op.evaluate(()=> !document.querySelector('.settings-full')));
  for(const w of [320, 360]){
    await op.setViewportSize({ width: w, height: 700 }); await wait(200);
    const fit = await op.evaluate(()=>{ const r = q => document.querySelector(q).getBoundingClientRect(); return { page: document.documentElement.scrollWidth, over: r('.role-chip').right > r('#shopsBtn').left || r('.who-biz').right > Math.min(r('#syncBadge').left, r('#todayLabel').left), out: r('#signOutBtn').right > innerWidth, hit: r('#safetyToggle').left < r('#settingsToggle').right }; });
    check(`nothing overlaps or runs off a ${w}px phone`, fit.page <= w && !fit.over && !fit.out && !fit.hit, JSON.stringify(fit));
  }
  await op.setViewportSize({ width: 390, height: 844 });

  // ---------- the page icons ----------
  const icons = p => p.$$eval('#topNav [data-page]', l => l.filter(e => e.offsetParent).map(e => e.dataset.page).join());
  const onPage = p => p.evaluate(()=> document.querySelector('#settingsCard.settings-full') ? 'settings' : document.querySelector('#activityCard.tips-full') ? 'activity' : document.querySelector('#safetyCard.tips-full') ? 'tips' : document.querySelector('#sideDrawer.open') ? 'filter' : document.querySelector('#perfCard.tips-full') ? 'performance' : 'home');
  const goes = (p, to) => until(async()=> (await onPage(p)) === to, 4000);
  // Each button inside the screen, none over another, and each one the thing that is there to tap.
  const room = p => p.evaluate(()=>{ const l = [...document.querySelectorAll('.top-right button')].filter(e => e.offsetParent && getComputedStyle(e).visibility === 'visible' && !e.closest('#calcCard, .mind > .mind-row')).filter(e =>{ const r = e.getBoundingClientRect(), x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return x === e || e.contains(x) || r.right > innerWidth || e.closest('.top-right'); }).map(e => ({ id: e.id, r: e.getBoundingClientRect() })).sort((a, c)=> a.r.left - c.r.left);
    const row = document.querySelector('.top-right'), slides = innerWidth < 600 && !row.closest('.top-bar') && getComputedStyle(row).overflowX === 'auto'; if(slides && row.getBoundingClientRect().right > innerWidth + .5) return 'the row runs off the screen';
    const sizes = new Set(l.filter(a => a.id !== 'signOutBtn').flatMap(a => [a.r.width, a.r.height].map(v => Math.round(v * 2) / 2)));
    if(Math.max(...sizes) - Math.min(...sizes) > .5) return 'sizes differ: ' + [...sizes].join();
    return l.map((a, i) => !slides && (a.r.right > innerWidth + .5 || a.r.left < -.5) ? a.id + ' is off the screen' : i && l[i - 1].r.right > a.r.left + .5 ? `${l[i - 1].id} is over ${a.id}` : '').filter(Boolean).join(', '); });
  const aaOn = () => op.getAttribute('#textSizeToggle', 'aria-pressed'), order = (p = op) => p.evaluate(()=> [...document.querySelectorAll('.top-right button')].filter(e => e.offsetParent).sort((a, c)=> a.getBoundingClientRect().left - c.getBoundingClientRect().left).map(e => e.id.replace(/Toggle|Btn/, '')).join(' ')),
    midLogo = (p = op) => p.evaluate(()=>{ const r = document.getElementById('homeBtn').getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 1.5 ? 'middle' : String(Math.round(r.left)); }), MID = 'middle', PHONE = 'textSize theme activity filter home settings safety bell signOut';
  check('Aa is on to begin with, first in the row; the logo is in the middle, Settings after it', (await aaOn()) === 'true' && await midLogo() === MID && await order() === PHONE, `${await aaOn()} ${await midLogo()} ${await order()}`);
  const inks = () => op.evaluate(()=>{ const c = (q, k) => getComputedStyle(document.querySelector(q))[k], v = k => getComputedStyle(Object.assign(document.body.appendChild(document.createElement('i')), { id: 'ink', style: `color:var(${k})` })).color, t = v('--text'); document.getElementById('ink').remove(); return [c('#homeBtn .brand-mark', 'backgroundImage') !== 'none', c('#textSizeToggle', 'backgroundColor') === t, t].join(); });
  const ink = []; for(const t of ['day', 'night']){ await op.evaluate(t => document.documentElement.setAttribute('data-theme', t), t); await wait(400); ink.push(await inks()); } await op.evaluate(()=> document.documentElement.setAttribute('data-theme', 'day'));
  check('Aa is black by day and white in the dark, the logo in its own colors', ink.every(x => /^true,true,/.test(x)) && ink[0] !== ink[1], ink.join(' | '));
  await op.click('#textSizeToggle'); await op.reload(); await opened(op); check('...turned off, it stays off after a refresh', (await aaOn()) === 'false'); await op.click('#textSizeToggle'); await op.reload(); await opened(op); check('...and back on', (await aaOn()) === 'true');
  await op.click('#settingsToggle'); await wait(500); check('...on a page they are in a row that slides', await op.evaluate(()=>{ const t = document.querySelector('.settings-topbar .top-right'); return t && t.scrollWidth > t.clientWidth + 40 && t.querySelectorAll('button:not([hidden])').length >= 12; })); await op.click('#settingsBackBtn'); await wait(500);
  check('the main screen has an icon for each page', (await icons(op)) === 'filter,activity,settings,tips', await icons(op));
  const lowX = async (p, q) => p.evaluate(q =>{ const r = document.querySelector(q).getBoundingClientRect(), m = [...document.querySelectorAll('.mind-btn')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { n: [...document.querySelectorAll('.calc-back, .side-close, .sheet-x')].filter(x => x.offsetParent && getComputedStyle(x).visibility === 'visible').length, top: Math.round(document.getElementById('bellBtn').getBoundingClientRect().width), gap: Math.round(innerHeight - r.bottom), mid: Math.round(r.left + r.width / 2 - innerWidth / 2), w: Math.round(r.width), row: m.length ? Math.round(m[0].width) : 0, after: r.top < 60 && innerWidth - r.right < 24 && m.every(b => Math.abs(b.top - r.top) < 1.5) && ![...document.querySelectorAll('.mind-row > *')].some(x => x.offsetParent), seen: !!e && !!e.closest(q) }; }, q);
  const lit = p => p.$$eval('[data-page][aria-current]', l => l.map(e => e.dataset.page).join());
  const ALL = [['filter', '#filterToggle', '#sideCloseBtn'], ['activity', '#activityToggle', '#activityBackBtn'], ['settings', '#settingsToggle', '#settingsBackBtn'], ['tips', '#safetyToggle', '#tipsBackBtn']];
  for(const [name, open, shut] of ALL){
    await op.click(open); check(`the ${name} icon opens it`, await goes(op, name), await onPage(op)); await wait(350);
    check('...all the icons stay, its own filled in', (await icons(op)) === ALL.map(x => x[0]).join() && (await lit(op)) === name, await lit(op));
    await op.screenshot({ path: path.join(OUT, `icons-${name}.png`) });
    const lx = await lowX(op, shut); check('...its back arrow at the end of the icons, as big as they are, and nothing at the bottom', lx.seen && lx.after && lx.w === lx.row && Math.abs(lx.row - lx.top) <= 1 && lx.n === 1, JSON.stringify(lx));
    await op.click(shut); check('...and the X leads back to the main screen', await goes(op, 'home') && (await icons(op)).split(',').length === 4, await onPage(op)); await wait(300);
    await op.click(open); await goes(op, name); await wait(200); await op.goBack(); check("...so does the phone's back button", await goes(op, 'home'), await onPage(op)); await wait(300);
  }
  await op.click('#settingsToggle'); await goes(op, 'settings'); await op.click('#setCatCapital .settings-row'); await wait(300); await op.click('#activityToggle');
  check('from inside a Settings page, straight to Activity', await goes(op, 'activity'), await onPage(op)); await wait(200);
  await op.click('#safetyToggle'); check('...on to Tips', await goes(op, 'tips')); await wait(300);
  await op.screenshot({ path: path.join(OUT, 'trail.png') });
  await op.click('#tipsBackBtn'); check('the X goes back through the pages one at a time: to Activity', await goes(op, 'activity'), await onPage(op)); await wait(300);
  await op.click('#activityBackBtn'); check('...then the page inside Settings', await goes(op, 'settings') && await op.isVisible('#setCatCapitalBody'), await onPage(op)); await wait(300);
  await op.click('#settingsBackBtn'); check('...then the Settings list', await until(()=> op.isVisible('#setCatTeam .settings-row')) && await onPage(op) === 'settings', await onPage(op)); await wait(300);
  await op.click('#settingsBackBtn'); check('...then the main screen', await goes(op, 'home'), await onPage(op)); await wait(300);
  await op.click('#summaryToggle'); await goes(op, 'performance'); await wait(200); await op.click('#safetyToggle'); await goes(op, 'tips'); await wait(200); await op.click('#summaryToggle'); await goes(op, 'performance'); await wait(300);
  await op.click('#activityToggle'); await goes(op, 'activity'); await wait(200); await op.goBack(); check("the phone's back button does the same: back to Performance Overview", await goes(op, 'performance'), await onPage(op)); await wait(300);
  await op.click('#perfBackBtn'); check('...and going back to a page just left adds no steps', await goes(op, 'home'), await onPage(op)); await wait(300);
  await op.click('#activityToggle'); await goes(op, 'activity'); await wait(200); await op.click('#safetyToggle'); await goes(op, 'tips'); await wait(200); await op.click('#filterToggle'); await goes(op, 'filter'); await wait(300); await op.click('#homeBtn'); check('the logo goes home past them all', await goes(op, 'home') && await op.evaluate(()=> !(history.state || {}).deep), await op.evaluate(()=> JSON.stringify(history.state))); await wait(300);
  await op.click('#activityToggle'); await goes(op, 'activity'); await wait(200); await op.click('#filterToggle'); check('from a page to the Filter', await goes(op, 'filter')); await wait(200); await op.click('#sideCloseBtn'); check('...which closes to that page', await goes(op, 'activity'), await onPage(op)); await wait(300); await op.click('#activityBackBtn'); await goes(op, 'home'); await wait(400);
  await op.evaluate(()=> document.documentElement.setAttribute('data-theme', 'night')); await wait(500); await op.screenshot({ path: path.join(OUT, 'icons-night.png') }); await op.click('#settingsToggle'); await goes(op, 'settings'); await wait(400);
  await op.screenshot({ path: path.join(OUT, 'icons-night-settings.png') }); await op.click('#settingsBackBtn'); await goes(op, 'home'); await op.evaluate(()=> document.documentElement.setAttribute('data-theme', 'day')); await wait(300);
  // Every page is on its own: nothing of the main screen, or of the page it came from, is still there under it.
  { const was = op.viewportSize(), under = () => op.evaluate(()=>{ const page = document.documentElement.dataset.sheet ? '#sheet' : document.querySelector('.calc-full') ? '.calc-full' : document.querySelector('.side-drawer .settings-full, .side-drawer .tips-full') ? '.settings-full, .side-drawer .tips-full' : document.querySelector('.side-drawer.open') ? '.side-drawer' : '.tips-full';
      const it = document.querySelector(page), box = it && it.getBoundingClientRect(); return { page, there: !!it && it.checkVisibility({ visibilityProperty: true }) && box.width >= innerWidth - 20 && box.height >= innerHeight - 1, seen: [...document.querySelectorAll('.top-context, #mindCard, .legal-footer, :is(.dashboard-row, .stack-col) > .card, #filterCard, .side-head, #settingsCard, #activityCard, #safetyCard')].filter(e => !e.closest(page) && e.checkVisibility({ visibilityProperty: true })).map(e => e.id || e.className) }; }), bad = [], names = [];
    for(const w of [390, 820, 1366]){ await op.setViewportSize({ width: w, height: 800 }); await wait(300);
      for(const [name, open] of [...ALL, ['performance', '#summaryToggle'], ['calculator', '#calcToggle'], ['ask', '#mindBtn'], ['bell', '#bellBtn']]){ await op.evaluate(q => document.querySelector(q).click(), open); await wait(450); const u = await under(); names.push(u.page); if(u.seen.length || !u.there) bad.push([w, name, u]); await op.goBack(); await wait(350); if(await onPage(op) !== 'home') bad.push([w, name, 'not home']); } }
    await op.setViewportSize(was); await wait(300);
    { const t = await op.getAttribute('html', 'data-theme'), bar = await op.evaluate(()=> ['night', 'day'].map(x =>{ document.documentElement.dataset.theme = x; return getComputedStyle(document.documentElement).scrollbarColor; })); await op.evaluate(t => document.documentElement.setAttribute('data-theme', t), t); check('the scroll bar is dark in the dark', bar[0] === 'rgb(58, 58, 64) rgb(0, 0, 0)' && bar[1] === 'auto', bar.join(' / ')); }
    check('every page is on its own, with nothing of another under it', !bad.length && new Set(names).size === 5, JSON.stringify([bad, [...new Set(names)]])); check('...and the main screen is all there again after', await op.isVisible('.top-context') && await op.isVisible('#entryCard') && await op.isVisible('#pendingCard')); }
  for(const [name, open] of ALL){ await op.click(open); await goes(op, name); await wait(700); await op.click('#homeBtn'); check(`the logo leads home from ${name}`, await goes(op, 'home') && await midLogo() === MID, await onPage(op)); await wait(400); }
  await op.click('#settingsToggle'); await goes(op, 'settings'); await op.click('#setCatCapital .settings-row'); await wait(300); await op.screenshot({ path: path.join(OUT, 'icons-capital.png') }); await op.click('#homeBtn'); check('...from inside a Settings page', await goes(op, 'home'), await onPage(op)); await wait(400);
  await op.click('#filterToggle'); await goes(op, 'filter'); await wait(300); await op.click('#safetyToggle'); await goes(op, 'tips'); await wait(300); await op.click('#homeBtn'); check('...and from a page opened over the Filter', await goes(op, 'home'), await onPage(op)); await wait(400);
  check('...leaving nothing behind for the back button', await op.evaluate(()=> !history.state || !Object.keys(history.state).some(k => /^ledger/.test(k))), await op.evaluate(()=> JSON.stringify(history.state)));
  await op.click('#settingsToggle'); await goes(op, 'settings'); await wait(200); await op.reload(); await opened(op); check('a refresh stays on the page', await goes(op, 'settings'), await onPage(op)); await wait(500);
  await op.click('#settingsBackBtn'); check('...and it still closes to the main screen', await goes(op, 'home'), await onPage(op)); await wait(400);
  // ---------- the bottom row's pages ----------
  const perf = p => p.evaluate(()=> document.getElementById('perfCard').classList.contains('tips-full')), calc = p => p.evaluate(()=> document.getElementById('calcCard').classList.contains('calc-full'));
  check('Calculator and Performance Overview are not tables on the main screen', !(await op.isVisible('#perfCard')) && !(await op.isVisible('#calcCard')) && await op.isVisible('#calcToggle') && await op.isVisible('#summaryToggle'));
  await op.click('#summaryToggle'); await wait(400);
  check('Performance Overview opens as a page, its own icon filled in', await perf(op) && await op.isVisible('#netProfit') && await op.isVisible('#summaryToggle') && (await lit(op)) === 'performance' && await op.isVisible('#calcToggle') && (await icons(op)).split(',').length === 4, await icons(op));
  await op.screenshot({ path: path.join(OUT, 'icons-perf.png') });
  const px = await lowX(op, '#perfBackBtn'); check('on a phone its back arrow is there too', px.seen && px.after && px.w === px.row, JSON.stringify(px));
  await op.click('#calcToggle'); await wait(300); check('the Calculator opens over it', await calc(op));
  const cx = await lowX(op, '#calcBackBtn'), keys2 = await op.evaluate(()=> document.querySelector('#calcCard .calc-grid').getBoundingClientRect().bottom - document.querySelector('#calcBackBtn').getBoundingClientRect().top); check('...its X in the middle under the keys, the same size', cx.seen && Math.abs(cx.mid) <= 1 && Math.abs(cx.w - px.w) <= 1 && cx.gap < 30 && keys2 < -6, JSON.stringify({ ...cx, keys2 }));
  await op.screenshot({ path: path.join(OUT, 'icons-calc.png') }); await op.click('#calcBackBtn'); await wait(300); check('...and closes back to it', !(await calc(op)) && await perf(op));
  await op.click('#mindBtn'); await wait(300); check("...Ask Ledger keeps its X at the top, with no row over what is typed", await op.evaluate(()=> document.querySelector('#sheetClose').getBoundingClientRect().top < 60 && ![...document.querySelectorAll('.mind-row > *')].some(e => e.offsetParent && getComputedStyle(e).visibility === 'visible'))); await op.keyboard.press('Escape'); await wait(400);
  await op.click('#bellBtn'); await wait(400); const bx = await lowX(op, '#sheetClose'); check('Notifications has its X there too', bx.seen && bx.after && bx.w === bx.row && bx.gap === px.gap && bx.mid === px.mid && bx.n === 1, JSON.stringify(bx));
  await op.click('#calcToggle'); await wait(500); check('...and the Calculator opens from it, in its place', await calc(op) && !(await op.isVisible('#sheet'))); await op.click('#calcBackBtn'); await wait(700); check('...closing to Notifications, where it was opened from', !(await calc(op)) && await op.evaluate(()=> document.documentElement.dataset.sheet) === 'bell');
  await op.click('#sheetClose'); await wait(700); check('...and that to the page before it', !(await op.isVisible('#sheet')) && await perf(op));
  await op.click('#filterToggle'); await goes(op, 'filter'); await wait(400); await op.goBack(); await wait(400); check('...and the Filter', (await onPage(op)) === 'performance' && await perf(op));
  await op.click('#filterToggle'); await goes(op, 'filter'); await wait(400); await op.click('#activityToggle'); await goes(op, 'activity'); await wait(300); await op.goBack(); await goes(op, 'filter'); await wait(300); check('...still there after a page opened over the Filter is closed', await perf(op));
  await op.click('#safetyToggle'); await goes(op, 'tips'); await wait(300); await op.click('#homeBtn'); await wait(900); check('the logo leads home through all of them', (await onPage(op)) === 'home' && !(await perf(op)), await onPage(op)); 
  check('...with nothing left behind', await op.evaluate(()=> !history.state || !Object.keys(history.state).some(k => /^ledger/.test(k))), await op.evaluate(()=> JSON.stringify(history.state)));
  await op.click('#summaryToggle'); await wait(300); await op.click('#settingsToggle'); await goes(op, 'settings'); await wait(300); await op.goBack(); await wait(400); check('back from a page opened from it leads to it again', (await onPage(op)) === 'performance'); await op.click('#perfBackBtn'); check('...then home', await goes(op, 'home'), await onPage(op)); await wait(300);
  await op.click('#summaryToggle'); await wait(300); await op.reload(); await opened(op); check('a refresh stays on it', await until(()=> perf(op))); await wait(500); await op.keyboard.press('Escape'); await wait(400); check('...and Esc closes it', !(await perf(op)) && await op.isVisible('#entryCard'));
  await op.click('#calcToggle'); await wait(300); check('the Calculator opens from the bottom row', await calc(op)); await op.goBack(); await wait(300); check("...and the phone's back button closes it", !(await calc(op)));
  await op.evaluate(()=>{ document.documentElement.setAttribute('data-theme', 'night'); }); await op.click('#summaryToggle'); await wait(500); await op.screenshot({ path: path.join(OUT, 'icons-perf-night.png') }); await op.click('#perfBackBtn'); await wait(500); await op.evaluate(()=> scrollTo(0, 9999)); await wait(300); await op.screenshot({ path: path.join(OUT, 'icons-foot.png') }); await op.evaluate(()=>{ scrollTo(0, 0); document.documentElement.setAttribute('data-theme', 'day'); });
  await op.setViewportSize({ width: 1500, height: 950 }); await wait(500); if(!(await op.isVisible('#logContent'))) await op.click('#logToggle'); for(const id of ['count', 'pending']) if(!(await op.isVisible(`#${id}Content`))) await op.click(`#${id}Toggle`); await op.evaluate(()=> scrollTo(0, 0)); await wait(300);
  check('on a computer they are in the top row, one size', await op.evaluate(()=>{ const l = [...document.querySelectorAll('.top-bar .top-right button')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()); return l.length === 12 && l.every(r => Math.abs(r.top - l[0].top) < 1 && Math.abs(r.width - l[0].width) < 1); }));
  check('...in their order, Settings after the logo', await order() === 'textSize theme activity safety calc summary home settings mind bell filter signOut', await order());
  const cols = await op.evaluate(()=> ['entryCard', 'txLogCard', 'countCard', 'pendingCard'].map(id =>{ const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.right)]; }));
  check('...and the four tables open side by side', cols.every((c, i) => c[1] === cols[0][1] && Math.abs(c[2] - cols[0][2]) <= 1 && (!i || c[0] > cols[i - 1][3])) && cols[3][3] <= 1500, JSON.stringify(cols));
  await op.screenshot({ path: path.join(OUT, 'icons-pc.png') });
  await op.click('#settingsToggle'); await goes(op, 'settings'); await wait(300); await op.click('#calcToggle'); await wait(300); check('the Calculator opens over Settings', await calc(op)); await op.keyboard.press('Escape'); await wait(400); check('...and Esc closes only the Calculator', !(await calc(op)) && (await onPage(op)) === 'settings');
  await op.screenshot({ path: path.join(OUT, 'icons-pc-settings.png') }); await op.click('#summaryToggle'); await wait(700); check('from Settings straight to Performance Overview', await perf(op) && (await onPage(op)) === 'performance'); await op.goBack(); await wait(400); check('...one step back is Settings', !(await perf(op)) && (await onPage(op)) === 'settings', await onPage(op)); await op.click('#settingsBackBtn'); check('...and the X there leads home', await goes(op, 'home'), await onPage(op)); await wait(300);
  await op.click('#filterToggle'); await goes(op, 'filter'); await wait(400); await op.screenshot({ path: path.join(OUT, 'icons-pc-filter.png') }); await op.click('#homeBtn'); await wait(500); await op.click('#summaryToggle'); await wait(500); await op.screenshot({ path: path.join(OUT, 'icons-pc-perf.png') }); await op.click('#perfBackBtn'); await wait(300);
  // Aa makes the page smaller, never the icons: each keeps its size and its place.
  const spots = p => p.evaluate(()=> [...document.querySelectorAll('.top-right button, .mind-btn, .calc-back, .side-close')].filter(e =>{ const r = e.getBoundingClientRect(); const row = e.closest('.top-right'); return e.offsetParent && getComputedStyle(e).visibility === 'visible' && ((row && row.scrollWidth > row.clientWidth + 4) || (r.left >= 0 && r.right <= innerWidth)) && !e.closest('#calcCard'); }).map(e =>{ const r = e.getBoundingClientRect(), row = e.closest('.top-right'); return [e.id || 'logo', r.left + (row ? row.scrollLeft : 0), r.top, r.width, r.height]; }));
  const normal = {}, still = async (w, name, small) =>{ const now = await spots(op), k = w + name; if(!small){ normal[k] = now; return ''; } const was = normal[k]; return now.length !== was.length ? 'not the same icons' : now.map((a, i) => a.slice(1).some((v, j) => Math.abs(v - was[i][j + 1]) > .6) ? `${a[0]} moved: ${was[i].slice(1).map(Math.round)} to ${a.slice(1).map(Math.round)}` : '').filter(Boolean).slice(0, 3).join(', '); };
  for(const [w, h] of [[320, 640], [360, 740], [390, 844], [430, 932], [600, 900], [768, 1000], [971, 925], [1024, 760], [1366, 800]]) for(const small of [false, true]){
    await op.setViewportSize({ width: w, height: h }); if((await op.getAttribute('#textSizeToggle', 'aria-pressed') === 'true') !== small) await op.evaluate(()=> document.getElementById('textSizeToggle').click()); await wait(200);
    const bad = []; let x = await room(op) || await still(w, 'main', small); if(x) bad.push('main: ' + x);
    if([360, 390, 1366].includes(w)) await op.screenshot({ path: path.join(OUT, `icons-main-${w}${small ? '-small' : ''}.png`), clip: { x: 0, y: 0, width: w, height: 300 } });
    for(const [name, open] of ALL){ await op.evaluate(q => document.querySelector(q).click(), open); await goes(op, name); await wait(320); x = await room(op) || await still(w, name, small); if(x) bad.push(`${name}: ${x}`); if(name === 'settings' && w === 390) await op.screenshot({ path: path.join(OUT, `icons-settings${small ? '-small' : ''}.png`) }); if(name === 'activity' && w === 1366 && !small) await op.screenshot({ path: path.join(OUT, 'icons-pc-activity.png') }); await op.goBack(); await goes(op, 'home'); await wait(320); }
    if(w >= 600 && w < 1024) check(`...and at ${w}px the row is full, from Aa to Sign out`, await op.evaluate(()=>{ const l = [...document.querySelectorAll('.top-bar .top-right button')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()).sort((a, b)=> a.left - b.left), c = document.querySelector('.top-context').getBoundingClientRect(); return l.length === 12 && Math.abs(l[0].left - c.left) < 1.5 && Math.abs(l[11].right - c.right) < 1.5 && l.every((r, i) => !i || Math.abs((r.left - l[i - 1].right) - (l[2].left - l[1].right)) < 1.5); }));
    if(w >= 1024) check(`...at ${w}px they stand together in the middle with the logo, bigger`, await op.evaluate(()=>{ const l = [...document.querySelectorAll('.top-bar .top-right button')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()).sort((a, b)=> a.left - b.left); return l.length === 12 && Math.abs((l[0].left + l[11].right) / 2 - document.documentElement.clientWidth / 2) < 1.5 && l.every(r => r.width > 50 && r.width === r.height) && l.every((r, i) => !i || Math.abs(r.left - l[i - 1].right - 8.5) < 1.6); }), JSON.stringify(await spots(op)));
    if(w === 971) await op.screenshot({ path: path.join(OUT, `icons-mid${small ? '-small' : ''}.png`) });
    if(w === 390) await op.screenshot({ path: path.join(OUT, `icons-home${small ? '-small' : ''}.png`) }); if(w === 1366) await op.screenshot({ path: path.join(OUT, `icons-home-pc${small ? '-small' : ''}.png`) });
    check(`every icon fits a ${w}px screen${small ? ', and Aa leaves them where they were' : ''}`, !bad.length, bad.join(' | '));
  }
  if(await op.getAttribute('#textSizeToggle', 'aria-pressed') === 'true') await op.evaluate(()=> document.getElementById('textSizeToggle').click());
  check('each says what it is when pointed at', (await op.$$eval('#topNav [data-page]', l => l.map(e => e.title.split(':')[0]).join())) === 'Filter,Activity,Settings,Educational & Safety Tips');
  await op.setViewportSize({ width: 390, height: 844 }); await wait(200);
  await op.click('#signOutBtn'); await wait(100); check('Sign out says Confirm in words, with room for it', (await op.textContent('#signOutBtn')) === 'Confirm' && !(await room(op)), await room(op)); await op.screenshot({ path: path.join(OUT, 'icons-confirm.png'), clip: { x: 0, y: 0, width: 390, height: 120 } });
  await until(async()=> (await op.textContent('#signOutBtn')) === 'Sign out');

  // ---------- adding one ----------
  await op.click('#shopsBtn');
  check('Shops lists the one shop, and offers to add another', /First Shop/.test(await sheet(op)) && /You are here/.test(await sheet(op)) && !/All shops/.test(await sheet(op)) && await op.isVisible('[data-sheet="add"]'), await sheet(op));
  await op.goBack(); check("the phone's back button closes it", await until(async()=> !(await op.isVisible('#sheet'))));
  await op.click('#shopsBtn'); await op.click('[data-sheet="add"]');
  check('a new shop starts with the same terminals as this one', (await op.$$eval('#newUses input[type=checkbox]', l => l.map(x => x.dataset.use).join())) === 'Moniepoint,Opay');
  const says = () => op.textContent('#newShopStatus');
  await op.click('#newShopBtn'); check('it needs a name', /Enter the shop's name/.test(await says()), await says());
  await op.fill('#newShopName', ' first shop '); await op.click('#newShopBtn'); check('...not one already used', /already have a shop with that name/.test(await says()), await says());
  await op.click('#newOpay'); await op.click('#newMoniepoint');
  check('...and at least one terminal', /at least one terminal/.test(await says()) && await op.isChecked('#newMoniepoint'), await says());
  await op.click('#newPalmPay');
  check('one switched on moves up to In use', (await op.$$eval('#newUses input[type=checkbox]', l => l.map(x => x.dataset.use).join())) === 'Moniepoint,PalmPay');
  await op.click('#newUses .uses-charges[data-p="PalmPay"]'); await op.fill('[data-rate="transfer"]', '35'); await op.click('#newUses .uses-charges[data-p="PalmPay"]');
  check('what a terminal charges can be changed', /Transfer ₦35/.test(await op.innerText('#newUses .uses-charges[data-p="PalmPay"]')), await op.innerText('#newUses'));
  await op.fill('#newShopName', 'Second Shop'); await op.click('#newShopBtn');
  check('it joins the list', await until(async()=> /Second Shop added ✓/.test(await sheet(op)) && (await op.locator('#sheetBody [data-shop]').count()) === 2 && /All shops/.test(await sheet(op))), await sheet(op));
  const made = await doc(`businesses/${SECOND}`), set = JSON.parse((await doc(`businesses/${SECOND}/settings/shop`)).json.stringValue);
  check("...with the owner's details and no status of its own", made.ownerUid.stringValue === BOSS && made.ownerEmail.stringValue === 'boss@test.com' && !made.approved && !made.suspended, JSON.stringify(made));
  check('...its terminals and charges, and nothing of the first shop\'s money', set.providers.join() === 'Moniepoint,PalmPay' && set.rates.PalmPay.transfer === 35 && set.capital === 0 && !set.takeOuts.length && !set.loanRepayments.length, JSON.stringify(set).slice(0, 200));
  check('the first shop is untouched', (await doc(`businesses/${BOSS}`)).name.stringValue === 'First Shop' && (await list(`businesses/${BOSS}/transactions`)).length === 3);

  // ---------- opening it ----------
  await op.click(`#sheetBody [data-shop="${SECOND}"]`);
  check('tapping it opens it', await isShop(op, 'Second Shop · Boss · OWNER'), await label(op));
  check('...on the main screen', !(await op.isVisible('#sheet')) && !(await op.isVisible('#sideDrawer')));
  await card(op, 'log'); await wait(1200);
  check("...with none of the first shop's transactions", !/20,000/.test(await op.textContent('#logList')), (await op.textContent('#logList')).slice(0, 120));
  check('...and its own terminals to log with', await op.isVisible('#providerSeg [data-val="PalmPay"]') && !(await op.isVisible('#providerSeg [data-val="Opay"]')));
  await op.fill('#amount', '7000'); await op.fill('#customerFee', '150'); await op.click('#addBtn');
  check('a transaction logged here is saved here', await until(async()=> (await list(`businesses/${SECOND}/transactions`)).length === 1) && (await list(`businesses/${BOSS}/transactions`)).length === 3);
  await until(async()=> (await op.textContent('#syncBadge')) === 'Connected');
  await op.reload(); check('a refresh stays in this shop', await isShop(op, 'Second Shop · Boss · OWNER'), await label(op));

  // ---------- the owner's own details, changed from the second shop ----------
  await settingsPage(op, 'setCatTeam');
  const mine = `.team-name-input[data-uid="${BOSS}"]`; const boss = `.team-row:has(${mine})`, nameNow = async () => (await doc(`businesses/${BOSS}`)).ownerName.stringValue, first = await nameNow(), shown = () => op.isVisible(`${boss} .team-save`);
  check('Cancel and Save are hidden until a name is changed', !(await shown()) && !(await op.isVisible('.team-cancel')));
  await op.fill(mine, 'Not This'); await op.press(mine, 'Tab'); await wait(900);
  check('a changed name is not saved by leaving its box', await shown() && await nameNow() === first && await op.inputValue(mine) === 'Not This', await nameNow());
  await op.screenshot({ path: 'out/names-pc.png' }); const wide = op.viewportSize(); await op.setViewportSize({ width: 390, height: 844 }); await op.evaluate(() => document.querySelector('.team-save:not([hidden])').scrollIntoView({ block: 'center' })); await op.evaluate(() => { const h = document.documentElement; h.dataset.was = h.dataset.theme || ''; h.dataset.theme = 'night'; }); await wait(300); await op.screenshot({ path: 'out/names-dark.png' });
  await op.evaluate(() => { document.documentElement.dataset.theme = 'day'; }); await wait(300); await op.screenshot({ path: 'out/names-day.png' }); await op.evaluate(() => { const h = document.documentElement; h.dataset.theme = h.dataset.was; }); await op.setViewportSize(wide);
  await op.click(`${boss} .team-cancel`); check('Cancel puts the old name back', !(await shown()) && await op.inputValue(mine) === first && await nameNow() === first, await op.inputValue(mine));
  await op.fill(mine, 'Not This'); await op.press(mine, 'Escape'); check('...as Esc does, without leaving the page', await op.isVisible(mine) && await op.inputValue(mine) === first && !(await shown()));
  await op.fill(mine, ''); await op.click(`${boss} .team-save`); check('an empty name is not saved', /Enter a name/.test(await op.textContent(`${boss} .team-edit .status`)) && await nameNow() === first);
  await op.fill(mine, 'Left Behind'); await op.goBack(); await wait(400); await op.click('#setCatTeam .settings-row'); await wait(300); check('leaving the page drops what was not saved', await op.inputValue(mine) === first && !(await shown()), await op.inputValue(mine));
  await op.fill(mine, 'Big Boss'); await op.click(`${boss} .team-save`);
  check('Save saves it, with a tick in the box', await until(async()=> await op.$eval(mine, e => e.classList.contains('just-saved'))) && !(await shown()));
  check("the owner's name changes in both shops", await until(async()=> (await doc(`businesses/${BOSS}`)).ownerName.stringValue === 'Big Boss' && (await doc(`businesses/${SECOND}`)).ownerName.stringValue === 'Big Boss'
    && (await doc(`businesses/${BOSS}/staff/${BOSS}`)).name.stringValue === 'Big Boss' && (await doc(`businesses/${SECOND}/staff/${BOSS}`)).name.stringValue === 'Big Boss'), JSON.stringify([(await doc(`businesses/${BOSS}`)).ownerName, (await doc(`businesses/${SECOND}`)).ownerName]));

  // ---------- staff belong to one shop ----------
  const addStaff = async (name, email, user) => { await op.fill('#newStaffName', name); await op.fill('#newStaffEmail', email); await op.fill('#newStaffUsername', user); await op.fill('#newStaffPassword', 'secret123'); await op.click('#addStaffBtn'); };
  await addStaff('Helper', 'helper@test.com', 'helper');
  check('someone working in the first shop is not taken from it', await until(async()=> /Helper works in First Shop\. Remove their access there first/.test(await op.textContent('#addStaffStatus'))) && (await doc(`users/${HELP}`)).businessId.stringValue === BOSS, await op.textContent('#addStaffStatus'));
  await addStaff('Second Staff', 'second@test.com', 'second.staff');
  check('new staff are added to the shop that is open', await until(async()=> /Second Staff added ✓/.test(await op.textContent('#addStaffStatus'))), await op.textContent('#addStaffStatus'));
  const sp = await page(); await signIn(sp, 'second.staff', 'staff'); await opened(sp);
  check('they sign in to that shop', await isShop(sp, 'Second Shop · Second Staff · STAFF'), await label(sp));
  check('...the STAFF badge is only a label', await sp.evaluate(()=> document.querySelector('.top-context .role-chip').tagName === 'SPAN'));
  check('...without the Shops button, with the bell', !(await sp.isVisible('#shopsBtn')) && await sp.isVisible('#bellBtn'));
  await sp.click('#loggedByFilter button[data-val="All"]').catch(()=>{}); await sp.fill('#amount', '9000'); await sp.fill('#customerFee', '200'); await sp.click('#addBtn');
  check('...and log in it', await until(async()=> (await list(`businesses/${SECOND}/transactions`)).length === 2));
  const peek = await sp.evaluate(async ([first, port])=>{ // straight at the database, as this login
    const fs = await import('https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js'), app = await import('https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js');
    const db = fs.getFirestore(app.getApp()), out = {};
    for(const c of ['transactions', 'counts', 'pending', 'staff', 'activity']) out[c] = await fs.getDocsFromServer(fs.collection(db, 'businesses', first, c)).then(()=> 'read', e => e.code);
    return out;
  }, [BOSS]).catch(e => ({ error: e.message }));
  check('...and can read nothing of the first shop', ['transactions', 'counts', 'pending', 'staff', 'activity'].every(k => peek[k] === 'permission-denied'), JSON.stringify(peek));

  // ---------- the bell ----------
  const SEC = (await list('users')).length && (await (async()=> { const u = await sp.evaluate(()=> null); return u; })(), Object.keys((await (await fetch(docs(`businesses/${SECOND}/staff`), { headers: emu.ADMIN })).json()).documents.reduce((o, d) => (o[d.name.split('/').pop()] = 1, o), {})).find(x => x !== BOSS));
  await emu.adminWrite(`businesses/${SECOND}/counts/${ymd(0)}`, F({ day: ymd(0), opening: rep(SEC, midnight + 60e3, 30000), afternoon: rep(SEC, Date.now() - 1000, 29000, { basePart: 'opening', basePending: 0, baseProfit: 0, added: 0, takenOut: 0 }) }));
  await emu.adminWrite(`businesses/${SECOND}/activity/x1`, F({ type: 'delete', uid: SEC, at: new Date(), detail: 'Withdrawal ₦9,000 · PalmPay' }));
  await emu.adminWrite(`businesses/${SECOND}/pending/p1`, F({ name: 'Mama Tee', amount: 5000, givenDay: ymd(-3), dueDay: ymd(-1), paid: 2000, payments: [{ amount: 2000, day: ymd(0), by: SEC, atMs: Date.now() - 2000 }], settled: false, deleted: false, loggedBy: SEC, createdAt: new Date(now), lastPaidAt: new Date() }));
  await emu.adminWrite(`businesses/${BOSS}/pending/p9`, F({ name: 'Uncle Joe', amount: 700, givenDay: ymd(-3), dueDay: ymd(-1), paid: 0, payments: [], settled: false, deleted: false, loggedBy: HELP, createdAt: new Date(now), lastPaidAt: null }));
  await op.goto('about:blank'); await op.goto(PAGE); await isShop(op, 'Second Shop · Big Boss · OWNER');
  await openShop(op, 'First Shop'); check('and back to the first shop', await isShop(op, 'First Shop · Big Boss · OWNER'), await label(op));
  const after8 = new Date().getHours() >= 8;
  check('the bell counts what is new, in every shop', await until(async()=> Number(await op.textContent('#bellCount')) >= 3), await op.textContent('#bellCount'));
  await op.click('#bellBtn'); await until(async()=> /Transaction deleted/.test(await sheet(op)));
  let said = await sheet(op);
  check('it tells of a short report in the other shop, and by how much', /Short by ₦1,000\s+Second Shop · Afternoon · Second Staff/.test(said), said);
  check('...a transaction deleted there', /Transaction deleted\s+Second Shop · Second Staff · Withdrawal ₦9,000/.test(said));
  check('...money paid back, and what is left', /Mama Tee\s+paid back ₦2,000\s+Second Shop · ₦3,000 left/.test(said));
  check("...yesterday's missed Night report in this one", /Night report not entered\s+First Shop/.test(said), said);
  check('...and a shortage here from yesterday', /Short by ₦1,500\s+First Shop · Afternoon · Helper/.test(said), said);
  if(after8) check('...customers overdue in both', /Mama Tee\s+is overdue\s+Second Shop · ₦3,000/.test(said) && /Uncle Joe\s+is overdue\s+First Shop · ₦700/.test(said), said);
  await emu.adminWrite(`businesses/${SECOND}/pending/p2`, F({ name: 'Mr Tunji Provisions and Cold Drinks', amount: 90000, givenDay: ymd(-3), dueDay: ymd(5), paid: 45000, payments: [{ amount: 45000, day: ymd(0), by: SEC, atMs: Date.now() - 1000 }], settled: false, deleted: false, loggedBy: SEC, createdAt: new Date(now), lastPaidAt: new Date() }));
  const longRow = op.locator('.bell-row:has-text("Mr Tunji")'); await longRow.waitFor();
  check('a long name is shortened, never the amount', await longRow.locator('.named').evaluate(b => { const [n, r] = b.children; return n.scrollWidth > n.clientWidth && r.scrollWidth <= r.clientWidth + 1 && r.getBoundingClientRect().right <= b.getBoundingClientRect().right + 1; }));
  check('opening it clears the count', await op.isHidden('#bellCount') && (await op.locator('.bell-at i.new').count()) >= 3);
  await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet'))); await wait(500);
  check('...and it stays cleared', await op.isHidden('#bellCount'));
  await op.click('#bellBtn'); check('...with nothing marked new the next time', (await op.locator('.bell-row').count()) >= 5 && (await op.locator('.bell-at i.new').count()) === 0);
  await op.click('.bell-row:has-text("Night report not entered")');
  check('tapping one goes to it', await until(async()=> !(await op.isVisible('#sheet')) && await op.isVisible('#countContent') && (await op.inputValue('#countDay')) === ymd(-1) && await op.isVisible('#countPart button.active[data-val="closing"]')), await op.inputValue('#countDay'));
  await op.click('#bellBtn'); await op.click('.bell-row:has-text("Short by ₦1,000")');
  check("...and one from another shop opens that shop, at its report", await isShop(op, 'Second Shop · Big Boss · OWNER') && await until(async()=> await op.isVisible('#countContent') && await op.isVisible('#countPart button.active[data-val="afternoon"]') && /Short by ₦1,000/.test(await op.textContent('#countResult'))), await label(op));
  await sp.click('#bellBtn'); await wait(500); said = await sheet(sp);
  check('staff are not told of shortages, deletions or payments', !/Short|deleted|paid back|First Shop/.test(said) && (!after8 || /Mama Tee\s+is overdue/.test(said)), said);
  await sp.click('[data-sheet="ask"]'); const staffAsk = async (q, want) =>{ await sp.fill('#askBox', q); await sp.press('#askBox', 'Enter'); return until(async()=> want.test((await sp.locator('.ask-it').last().innerText()).replace(/\s*×\s*$/, ''))); };
  check('staff can ask what to do, and get the steps', await staffAsk("customer didn't pay for a transfer, what do i do", /Write down what they owe:[\s\S]*Add a customer who owes/), await sp.innerText('#askLog'));
  await sp.screenshot({ path: path.join(OUT, 'ask-staff.png') });
  check('...what to charge, from the fee table', await staffAsk('How much do I charge for 5,000?', /^Charge ₦150 for ₦5,000\./), await sp.innerText('#askLog'));
  check('...whether the owner is online', await staffAsk('is the owner online', /(is|is not) online now/), await sp.innerText('#askLog'));
  check('...and be advised when the owner is away', await staffAsk('customer is shouting at me', /Stay calm, and let them speak first\.[\s\S]*the owner will call/), await sp.innerText('#askLog'));
  await sp.screenshot({ path: path.join(OUT, 'ask-advice.png') });
  check('staff can ask for a story, which ends with a question', await staffAsk('tell me a story', /\?\s+\d+:\d\d [ap]m$/i) && (await sp.locator('.ask-tale span').count()) === 3 && /^A customer withdraws\s*₦[\d,]+\s*Our service fee\s*₦[\d,]+[\s\S]*Left from one customer\s*₦[\d,.]+/.test(await sp.innerText('.ask-tale dl')) && !/auto.?sav/i.test(await sp.innerText('.ask-tale dl')) && (await sp.locator('.ask-next.pick button').count()) === 3, await sp.innerText('#askLog'));
  await wait(600); await sp.screenshot({ path: path.join(OUT, 'ask-story.png') });
  check('...fits the screen', await sp.evaluate(()=> [...document.querySelectorAll('.ask-tale span, .ask-tale dl div, .ask-next.pick button')].every(x => x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= innerWidth)));
  await sp.locator('.ask-next.pick button').first().click();
  check('...and tapping an answer teaches the lesson', await until(async()=> /^(That's right\. Well done!|Good try\.)[\s\S]*Try it today:[\s\S]*finished 1 of 35 stories/.test(await sp.locator('.ask-it').last().innerText())), await sp.innerText('#askLog'));
  await wait(600); await sp.screenshot({ path: path.join(OUT, 'ask-story-answer.png') });
  check('...but not what is for the owner', await staffAsk('how much capital do we have', /^Only the owner can see that/), await sp.innerText('#askLog'));
  await sp.context().route('https://en.wikipedia.org/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' }));
  // ---------- Sums, a report worked out first, and what it couldn't answer ----------
  check('staff can calculate with it, step by step', await staffAsk('let me calculate here first', /^Go ahead/) && await staffAsk('250,000 + 175,000', /₦425,000/) && await staffAsk('add 20,000 to that', /^₦445,000/) && await staffAsk('what was the total i calculated earlier', /₦445,000/), await sp.innerText('#askLog'));
  await wait(600); await sp.screenshot({ path: path.join(OUT, 'ask-sums.png') });
  check('something said, not asked, gets a human answer and is not a question for the owner', await staffAsk('who owes', /owe/) && await staffAsk('People are wicked!', /^(It hurts when you help|I understand\. You helped)[\s\S]*Tell the owner, who decides/) && await staffAsk('my neighbour bought a car', /^(I hear you|I'm listening|I see)\./) && !(await sp.locator('.ask-next button:text-is("Ask the owner")').count()), await sp.innerText('#askLog'));
  await wait(600); await sp.screenshot({ path: path.join(OUT, 'ask-remark.png') });
  // The keyboard covers the lower part of the screen: the page is the part that is left, with the box on the keyboard.
  const keys = async (p, height, top = 0) =>{ await p.evaluate(([h, t]) =>{ const v = visualViewport; if(h){ Object.defineProperty(v, 'height', { get: () => h, configurable: true }); Object.defineProperty(v, 'offsetTop', { get: () => t, configurable: true }); } else { delete v.height; delete v.offsetTop; } v.dispatchEvent(new Event('resize')); }, [height, top]); await wait(120); };
  const box = p => p.evaluate(()=>{ const s = document.querySelector('#sheet').getBoundingClientRect(), f = document.querySelector('#askForm').getBoundingClientRect(); return { top: Math.round(s.top), bottom: Math.round(s.bottom), form: Math.round(f.bottom), typing: document.querySelector('#sheet').className }; });
  await sp.fill('#askBox', ''); await sp.focus('#askBox'); await sp.keyboard.type('189499');
  const typed = p => p.evaluate(()=>{ const x = document.querySelector('#askBox'); return x.value + '|' + x.selectionStart; });
  check('figures get their commas as they are typed', (await typed(sp)) === '189,499|7', await typed(sp));
  await sp.keyboard.press('ArrowLeft'); await sp.keyboard.press('ArrowLeft'); await sp.keyboard.type('5'); check('...also in the middle, where the cursor stays', (await typed(sp)) === '1,894,599|7', await typed(sp));
  await sp.keyboard.press('End'); for(let i = 0; i < 4; i++) await sp.keyboard.press('Backspace'); check('...and when figures are taken out', (await typed(sp)) === '189|3', await typed(sp));
  await sp.fill('#askBox', '');
  await sp.focus('#askBox'); await keys(sp, 430); let spot = await box(sp);
  check('with the keyboard open, the question box sits right above it', spot.top === 0 && Math.abs(spot.bottom - 430) <= 1 && Math.abs(spot.form - 430) <= 1, JSON.stringify(spot));
  await sp.screenshot({ path: path.join(OUT, 'ask-keyboard.png') });
  await keys(sp, 430, 90); spot = await box(sp); check('...also when the phone has moved the page up', Math.abs(spot.top - 90) <= 1 && Math.abs(spot.form - 520) <= 1, JSON.stringify(spot));
  await sp.evaluate(()=>{ window._log = document.querySelector('#askLog').innerHTML; document.querySelector('#askLog').innerHTML = ''; }); await keys(sp, 430); spot = await box(sp); check('...and before anything has been asked', Math.abs(spot.form - 430) <= 1, JSON.stringify(spot));
  await sp.screenshot({ path: path.join(OUT, 'ask-keyboard-empty.png') }); await sp.evaluate(()=>{ document.querySelector('#askLog').innerHTML = window._log; });
  // An iPhone can change the size late, and say nothing.
  const quiet = (p, h) => p.evaluate(h =>{ const v = visualViewport; if(h) Object.defineProperty(v, 'height', { get: () => h, configurable: true }); else delete v.height; }, h);
  await keys(sp, 0); await sp.focus('#askBox'); await quiet(sp, 440); check('...and when the phone gives the new size late', await until(async()=> Math.abs((await box(sp)).form - 440) <= 1, 1500), JSON.stringify(await box(sp)));
  await sp.evaluate(()=> document.activeElement.blur()); await quiet(sp, 0); check('...or the old one back', await until(async()=> Math.abs((await box(sp)).form - await sp.evaluate(()=> innerHeight)) <= 1, 1500), JSON.stringify(await box(sp))); await sp.focus('#askBox');
  // An iPhone that never says its keyboard is open, or gives a wrong place for the page: the box is put clear of it when tapped.
  await sp.evaluate(()=>{ document.activeElement.blur(); Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Safari' }); }); await keys(sp, 0);
  const tapBox = (p, q) => p.evaluate(q =>{ const b = document.querySelector(q), e = new Event('touchend', { bubbles: true, cancelable: true }); b.dispatchEvent(e); return { on: document.activeElement === b, held: e.defaultPrevented }; }, q), safe = await sp.evaluate(()=> Math.round(Math.max(screen.width, screen.height) * .41));
  const tapped = await tapBox(sp, '#askBox'); spot = await box(sp); check('an iPhone that says nothing about its keyboard still has the box above it, at once', tapped.on && tapped.held && spot.top === 0 && Math.abs(spot.form - safe) <= 1, JSON.stringify([spot, safe, tapped]));
  await sp.screenshot({ path: path.join(OUT, 'ask-iphone.png') });
  { // Opened from the Home Screen: no browser bars, and the phone may say nothing when the keyboard is put away.
    const tall = () => sp.evaluate(()=> innerHeight), was = sp.viewportSize(); await sp.evaluate(()=> document.activeElement.blur()); await sp.setViewportSize({ width: 390, height: 797 });
    await sp.evaluate(()=>{ window._sw = Object.getOwnPropertyDescriptor(screen, 'height'); Object.defineProperty(screen, 'height', { configurable: true, get: () => 844 }); Object.defineProperty(screen, 'width', { configurable: true, get: () => 390 }); Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' }); }); await wait(300);
    await tapBox(sp, '#askBox'); await wait(200); spot = await box(sp); check('the installed app has the box just above the keyboard, with no gap', spot.top === 0 && spot.form >= 395 && spot.form <= 411, JSON.stringify(spot)); await sp.screenshot({ path: path.join(OUT, 'ask-installed.png') });
    // As on the user's phone: the size it gives ends above its own bar (arrows and a tick) over the keyboard.
    const over = s => s.top === 0 && Math.abs(s.form - 402) <= 1;
    await keys(sp, 402); spot = await box(sp); check('...and above the bar the phone puts over its keyboard', over(spot), JSON.stringify(spot));
    await keys(sp, 0); await wait(200); await keys(sp, 402); await wait(900); spot = await box(sp); check('...also after it gave the whole size for a moment', over(spot), JSON.stringify(spot));
    await sp.evaluate(()=> document.activeElement.blur()); await wait(300); spot = await box(sp); check('...and at the foot of the screen with the keyboard closed, though the size stays small', Math.abs(spot.form - await tall()) <= 1, JSON.stringify(spot));
    await sp.evaluate(()=> document.querySelector('#askBox').focus()); await wait(300); spot = await box(sp); check('...above the bar again when typing begins some other way', over(spot), JSON.stringify(spot));
    await sp.evaluate(()=> document.activeElement.blur()); await keys(sp, 0); await wait(700); await tapBox(sp, '#askBox'); await wait(200);
    await sp.evaluate(()=>{ const b = document.querySelector('#askBox'), m = b.matches; b.matches = q => q === ':focus' ? false : m.call(b, q); }); check('...and at the foot of the screen once the keyboard is put away, with nothing said', await until(async()=> Math.abs((await box(sp)).form - await tall()) <= 1 && !/typing/.test((await box(sp)).typing), 2000), JSON.stringify(await box(sp)));
    await sp.evaluate(()=>{ delete document.querySelector('#askBox').matches; }); await keys(sp, 411); spot = await box(sp); check('...also when it goes on giving the old size', Math.abs(spot.form - await tall()) <= 1 && spot.top === 0, JSON.stringify(spot)); await keys(sp, 0); await sp.screenshot({ path: path.join(OUT, 'ask-installed-closed.png') });
    const again = await tapBox(sp, '#askBox'); await wait(200); spot = await box(sp); check('...and tapped again, the page is not pushed up', again.on && again.held && spot.top === 0 && spot.form >= 395 && spot.form <= 411, JSON.stringify([again, spot]));
    await sp.evaluate(()=>{ document.activeElement.blur(); delete screen.height; delete screen.width; Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Safari' }); }); await sp.setViewportSize(was); await keys(sp, 0); await wait(300); await tapBox(sp, '#askBox');
  }
  await wait(400); spot = await box(sp); check('...and it stays there', Math.abs(spot.form - safe) <= 1, JSON.stringify(spot));
  await keys(sp, 700, 90); spot = await box(sp); check('...also when the sizes it gives are wrong', Math.abs(spot.form - safe) <= 1 && spot.top >= 0, JSON.stringify(spot));
  await keys(sp, 0); await sp.evaluate(()=> document.activeElement.blur()); await wait(150); spot = await box(sp); check('...and at the foot of the page again after', Math.abs(spot.form - await sp.evaluate(()=> innerHeight)) <= 1 && spot.top === 0, JSON.stringify(spot));
  await quiet(sp, 430); await wait(1700); spot = await box(sp); check('...in Safari too, when the size it gives stays small', Math.abs(spot.form - await sp.evaluate(()=> innerHeight)) <= 1 && spot.top === 0, JSON.stringify(spot)); await keys(sp, 0);
  // Safari showing the page at 85%, as on the user's phone (390 x 844): the page is 459 wide, its scale at rest is .85, and what can be
  // seen is given in the phone's measure or the page's. A Ledger on the Home Screen follows it.
  {
    const was = sp.viewportSize(), Z = 390 / 459; await sp.evaluate(()=> document.activeElement.blur());
    const shown = async (tall, app) =>{ await sp.setViewportSize({ width: 459, height: Math.round(tall / Z) }); await sp.evaluate(app =>{ Object.defineProperty(screen, 'height', { configurable: true, get: () => 844 }); Object.defineProperty(screen, 'width', { configurable: true, get: () => 390 }); Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' + (app ? 'Mobile/15E148' : 'Version/26.1 Mobile/15E148 Safari/604.1') }); }, app); };
    const gives = async (h, own) =>{ await sp.evaluate(([h, own, Z]) =>{ const v = visualViewport, k = own ? 1 : Z, set = (n, x) => Object.defineProperty(v, n, { configurable: true, get: () => x }); set('scale', Z); set('width', 390 / k); set('height', h / k); v.dispatchEvent(new Event('resize')); }, [h, own, Z]); await wait(800); };
    const foot = async () => Math.round((await box(sp)).form * Z); // in the phone's measure
    const moved = async (by, own) =>{ await sp.evaluate(([by, own, Z]) =>{ const v = visualViewport; if(by) Object.defineProperty(v, 'offsetTop', { configurable: true, get: () => by / (own ? 1 : Z) }); else delete v.offsetTop; v.dispatchEvent(new Event('scroll')); }, [by, own, Z]); await wait(300); const b = await box(sp); return [Math.round(b.top * Z) - by, Math.round(b.form * Z) - by]; }; // where the top and the box are then seen
    for(const own of [true, false]){
      const as = own ? "the phone's measure" : "the page's measure";
      await shown(663, false); await gives(663, own); let f = await foot(); check(`Safari at 85%, in ${as}: the question box stays above the address bar`, Math.abs(f - 663) <= 2, String(f));
      await shown(797, true); await gives(797, own); f = await foot(); check('...in the saved app it is at the foot of the screen', Math.abs(f - 797) <= 2, String(f));
      await tapBox(sp, '#askBox'); await gives(402, own); f = await foot(); check("...while typing it is right above the phone's bar over the keyboard, with no gap", Math.abs(f - 402) <= 2, String(f)); if(own) await sp.screenshot({ path: path.join(OUT, 'ask-85-typing.png') });
      let m = await moved(44, own); check('...and stays there when words are selected and the phone moves the page up', Math.abs(m[0]) <= 2 && Math.abs(m[1] - 402) <= 2, m.join()); m = await moved(395, own); check('...also when it moves the page up by the whole keyboard: the chat is not left out of sight', Math.abs(m[0]) <= 2 && Math.abs(m[1] - 402) <= 2, m.join()); m = await moved(0, own); check('...and after', Math.abs(m[0]) <= 2 && Math.abs(m[1] - 402) <= 2, m.join());
      await sp.evaluate(()=> document.activeElement.blur()); await gives(797, own); f = await foot(); check('...and back at the foot once the keyboard is closed', Math.abs(f - 797) <= 2, String(f));
      await gives(402, own); f = await foot(); check('...also when it goes on giving the small size', Math.abs(f - 797) <= 2, String(f));
      await shown(663, false); await gives(663, own); await tapBox(sp, '#askBox'); await gives(354, own); f = await foot(); check("...and typing in Safari, right above its address", Math.abs(f - 354) <= 2, String(f)); m = await moved(44, own); check('...with words selected too', Math.abs(m[0]) <= 2 && Math.abs(m[1] - 354) <= 2, m.join()); m = await moved(309, own); check('...and with the page moved all the way up', Math.abs(m[0]) <= 2 && Math.abs(m[1] - 354) <= 2, m.join()); await moved(0, own); await sp.evaluate(()=> document.activeElement.blur()); await gives(663, own);
    }
    await sp.evaluate(()=>{ delete screen.height; delete screen.width; for(const n of ['scale', 'width', 'height']) delete visualViewport[n]; }); await sp.setViewportSize(was); await keys(sp, 0); await wait(300);
  }
  await sp.evaluate(()=> Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) CriOS/142 Safari' })); await keys(sp, 766); spot = await box(sp); check('...and Chrome, which gives the right size, is left as it was', Math.abs(spot.form - 766) <= 1, JSON.stringify(spot)); await keys(sp, 0);
  await sp.evaluate(()=>{ delete navigator.userAgent; }); await sp.focus('#askBox');
  await keys(sp, 0); spot = await box(sp); check('...and the page is whole again when the keyboard closes', !/typing/.test(spot.typing) && spot.bottom >= await sp.evaluate(()=> innerHeight) && Math.abs(spot.form - spot.bottom) <= 1, JSON.stringify(spot));
  await keys(sp, 700); spot = await box(sp); check("...the question box rests at the foot of the screen when the browser's own bar comes and goes", Math.abs(spot.form - 700) <= 1 && Math.abs(spot.bottom - 700) <= 1, JSON.stringify(spot)); await keys(sp, 0); spot = await box(sp); check('...with no chat under it', Math.abs(spot.form - await sp.evaluate(()=> innerHeight)) <= 1, JSON.stringify(spot));
  check('...and is asked before a question goes to the owner', await staffAsk('where is the spare paper roll', /didn't understand|couldn't/) && await sp.locator('.ask-next button:text-is("Ask the owner")').last().isVisible() && !(await list(`businesses/${SECOND}/activity`)).some(x => x.type.stringValue === 'asked'), await sp.innerText('#askLog'));
  await sp.locator('.ask-next button:text-is("Ask the owner")').last().click();
  check('...then it is sent', await until(async()=> /Sent to the owner/.test(await sp.locator('.ask-it').last().innerText())) && (await list(`businesses/${SECOND}/activity`)).some(x => x.type.stringValue === 'asked' && x.detail.stringValue === 'where is the spare paper roll'), await sp.innerText('#askLog'));
  await sp.context().unroute('https://en.wikipedia.org/**'); await sp.context().route('https://en.wikipedia.org/**', r => { looked.push(decodeURIComponent(r.request().url())); return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ query: { pages: { 1: { index: 1, title: 'Elephant', extract: 'Elephants are the largest living land animals. Three living species are recognised.' } } } }) }); });
  check('a general question is looked up', await staffAsk('tell me about elephants', /largest living land animals[\s\S]*From Wikipedia/) && looked.length === 1, await sp.innerText('#askLog'));
  check('...but never one with a customer or a staff member in it', await staffAsk('who is mama tee', /./) && await staffAsk('who is the second staff person', /./) && looked.length === 1, looked.join(' '));
  // The conversation is kept for 3 months. What it was about is let go after 7 minutes.
  const later = mins => sp.evaluate(m =>{ window.realNow = window.realNow || Date.now; Date.now = m ? ()=> window.realNow() + m * 60000 : window.realNow; document.dispatchEvent(new Event('visibilitychange')); }, mins);
  await later(6); check('the conversation is still there after 6 minutes', (await sp.locator('.ask-me').count()) > 2);
  const talked = await sp.locator('.ask-me').count(); await sp.fill('#askBox', 'half a quest'); await later(7.2);
  check('...and after 7, with their sums at the end and what is being typed', await until(async()=> /₦445,000/.test((await sp.locator('.ask-it').last().innerText()))) && (await sp.locator('.ask-me').count()) === talked && (await sp.inputValue('#askBox')) === 'half a quest');
  await sp.reload({ timeout: 45000 }); await sp.waitForSelector('#askForm', { state: 'visible', timeout: 25000 }); check('...and after Ledger is opened again', await until(async()=> (await sp.locator('.ask-me').count()) >= Math.min(talked, 15)) && /elephants/.test(await sp.innerText('#askLog')), `${talked} ${await sp.locator('.ask-me').count()}`);
  await wait(600); await sp.screenshot({ path: path.join(OUT, 'ask-kept.png') });
  await later(0);
  check('what was asked before can be asked for', await staffAsk('what did i ask you about elephants', /You asked me[\s\S]*tell me about elephants/), (await sp.innerText('#askLog')).slice(-300));
  const keptOnes = () => sp.evaluate(()=>{ const k = Object.keys(localStorage).find(x => /mindChat_/.test(x) && !/_up$/.test(x)); return JSON.parse(localStorage.getItem(k)).map(m => m.id); }), n1 = (await keptOnes()).length;
  const stamps = await sp.evaluate(()=> [...document.querySelectorAll('#askLog > :is(.ask-it, .ask-me)')].map(e => (e.querySelector('.ask-at') || {}).textContent || '')), days = await sp.locator('.ask-day').allInnerTexts();
  check('every message says its time on a 12-hour clock, under its date', stamps.length > 2 && stamps.every(t => /^(1[0-2]|[1-9]):\d\d [ap]m$/i.test(t)) && days.length > 0 && days.every(t => /\d{1,2} \w+ 20\d\d$/.test(t)), JSON.stringify([stamps, days]));
  // Press and hold opens what can be done with a message; a finger that moves is scrolling.
  const press = (id, ms, move) => sp.evaluate(async ({ id, ms, move }) =>{ const el = document.querySelector(`#askLog [data-mid="${id}"]`); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(), at = d => new Touch({ identifier: 1, target: el, clientX: b.left + b.width / 2, clientY: b.top + 12 + d }), go = (type, d) =>{ const e = new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [at(d)], changedTouches: [at(d)] }); el.dispatchEvent(e); return e.defaultPrevented; }; go('touchstart', 0); if(move) go('touchmove', move); await new Promise(r => setTimeout(r, ms)); return go('touchend', move || 0); }, { id, ms, move: move || 0 });
  const acts = () => sp.locator('.hold [data-hold]').allInnerTexts(), pick = async k =>{ await sp.click(`.hold [data-hold="${k}"]`); await wait(250); }, mine1 = sp.locator('#askLog > .ask-me').nth(Math.max(0, await sp.locator('#askLog > .ask-me').count() - 5)), id1 = await mine1.getAttribute('data-mid'), words1 = await mine1.locator(':scope > span').innerText(), idL = await sp.locator('#askLog > .ask-it').last().getAttribute('data-mid');
  await press(id1, 150); check('a tap opens no menu', !(await sp.locator('.hold').count())); await press(id1, 600, 40); check('...nor does scrolling', !(await sp.locator('.hold').count()));
  const kept = await press(id1, 600); check('holding a message opens its menu, and letting go chooses nothing', kept && (await acts()).join() === 'Reply,Forward,Copy,Add text to note,Info,Star,Delete,More…', (await acts()).join());
  const fits = () => sp.evaluate(()=>{ const m = document.querySelector('.hold-menu').getBoundingClientRect(), b = document.querySelector('.hold-msg').getBoundingClientRect(); return m.top >= b.bottom && b.top >= 0 && m.bottom <= innerHeight && m.left >= 0 && m.right <= innerWidth; }); check('...all of it on the screen, under the message', await fits()); await wait(300); await sp.screenshot({ path: path.join(OUT, 'hold-menu.png') });
  await pick('info'); check('Info says when it was sent', /From\s*You\s*Sent\s*\d{1,2} \w+ 20\d\d · \d{1,2}:\d\d [ap]m/i.test(await sp.innerText('.hold-info')), await sp.innerText('.hold-menu')); await sp.screenshot({ path: path.join(OUT, 'hold-info.png') }); await pick('close'); check('...and closes', !(await sp.locator('.hold').count()));
  await sp.evaluate(()=>{ Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t =>{ window.copiedText = t; } } }); }); await press(id1, 600); await pick('copy'); check('Copy copies the words alone', (await sp.evaluate(()=> window.copiedText)) === words1, await sp.evaluate(()=> window.copiedText));
  await press(id1, 600); await pick('reply'); check('Reply shows the message over the box', new RegExp('^You\\s*' + words1.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(await sp.innerText('#askReply .ask-quote')) && (await sp.getAttribute('#askBox', 'placeholder')) === 'Reply to The Mind', await sp.innerText('#askReply')); await wait(300); await sp.screenshot({ path: path.join(OUT, 'hold-reply.png') });
  await sp.click('[data-reply-end]'); check('...and x takes it away', await sp.isHidden('#askReply'));
  await press(idL, 600); await pick('reply'); await sp.fill('#askBox', 'what did i ask you about elephants'); await sp.click('#askForm button[aria-label="Ask"]'); check('a reply to The Mind is a question, with what it answers in the bubble', await until(async()=> /^The Mind/.test(await sp.locator('.ask-me').last().locator('.ask-quote').innerText().catch(()=> ''))) && await until(async()=> /You asked me/.test(await sp.locator('.ask-it').last().innerText())) && await sp.isHidden('#askReply')); await wait(300); await sp.screenshot({ path: path.join(OUT, 'hold-quoted.png') });
  const n2 = (await keptOnes()).length; await press(id1, 600); await pick('drop'); check('Delete asks first', /Delete this message\?\s*Delete\s*Cancel/.test(await sp.innerText('.hold-menu')) && (await keptOnes()).includes(id1), await sp.innerText('.hold-menu')); await pick('drop:me');
  check('...then takes that message out, and only that one', await until(async()=> !(await keptOnes()).includes(id1)) && (await keptOnes()).length === n2 - 1 && n2 >= n1, `${n1} ${n2} ${(await keptOnes()).length}`);
  // Over 3 months old: offered, and only that part goes.
  await sp.evaluate(()=>{ const k = Object.keys(localStorage).find(x => /mindChat_/.test(x) && !/_up$/.test(x)), l = JSON.parse(localStorage.getItem(k)); l.slice(0, 3).forEach(m =>{ m.at -= 100 * 86400e3; }); localStorage.setItem(k, JSON.stringify(l)); });
  await sp.reload({ timeout: 45000 }); await sp.waitForSelector('#askForm', { state: 'visible', timeout: 25000 }); await until(()=> sp.isVisible('#askForm'));
  const offered = await until(async()=> /over 3 months old/.test(await sp.innerText('#askLog'))); await wait(500); await sp.screenshot({ path: path.join(OUT, 'chat-old.png') });
  if(offered) await sp.locator('.ask-next button:text-is("Clear the old chat")').click(); check('chat over 3 months old is offered to be cleared, and that part alone goes', offered && await until(async()=> /The old part is cleared/.test(await sp.innerText('#askLog'))) && /elephants/.test(await sp.innerText('#askLog')) && await sp.evaluate(()=>{ const k = Object.keys(localStorage).find(x => /mindChat_/.test(x) && !/_up$/.test(x)); return JSON.parse(localStorage.getItem(k)).every(m => m.at > Date.now() - 90 * 86400e3); }), (await sp.innerText('#askLog')).slice(-400));
  await sp.fill('#askBox', 'clear the chat'); await sp.click('#askForm button[aria-label="Ask"]'); check('clearing the chat is asked first', await until(async()=> /Clear our whole chat\?/.test(await sp.innerText('#askLog'))) && /elephants/.test(await sp.innerText('#askLog'))); await wait(500); await sp.screenshot({ path: path.join(OUT, 'chat-clear.png') }); await sp.locator('.ask-next button:text-is("Yes, clear it")').click(); check('...then it goes', await until(async()=> /The chat is cleared/.test(await sp.innerText('#askLog')) && !/elephants/.test(await sp.innerText('#askLog'))), (await sp.innerText('#askLog')).slice(0, 300));
  await sp.goBack(); await until(()=> sp.isVisible('[data-sheet="ask"]')); await sp.click('#sheetClose'); await until(()=> sp.isHidden('#sheet')); // it was opened from another page, so back goes there first

  // ---------- Teaching it ----------
  await op.click('#bellBtn'); check('the owner is offered alerts on this phone', await until(async()=> /Alert this (phone|computer)\s+When a report is short or over, even with Ledger closed/.test(await sheet(op))), await sheet(op)); await wait(400); await op.screenshot({ path: path.join(OUT, 'alerts-bell.png') }); await op.click('#sheetClose'); await until(()=> op.isHidden('#sheet'));
  await sp.click('#bellBtn'); check('...and staff are not', !/Alert this (phone|computer)/.test(await sheet(sp))); await sp.click('#sheetClose');
  await op.click('#bellBtn'); check('the owner is told of the question', await until(async()=> /Question to answer\s+Second Shop · Second Staff · where is the spare paper roll/.test(await sheet(op))), await sheet(op));
  await op.click('.bell-row:has-text("Question to answer")'); await op.locator('[data-teach="0"]').waitFor();
  await wait(500); await op.screenshot({ path: path.join(OUT, 'teach.png') });
  await op.click('[data-teach="0"]'); check('...and answers it', (await op.inputValue('#teachQ')) === 'where is the spare paper roll');
  await op.fill('#teachA', 'In the top drawer, behind the ink.'); await wait(300); await op.screenshot({ path: path.join(OUT, 'teach-form.png') }); await op.click('#teachForm [type="submit"]');
  check('...which is kept in the list', await until(async()=> /I know that one now[\s\S]*None\.[\s\S]*What you taught[\s\S]*top drawer/.test(await sheet(op))), await sheet(op));
  await wait(300); await op.screenshot({ path: path.join(OUT, 'teach-saved.png') }); await op.click('#sheetClose'); check('...and closing it goes back to Notifications, where it was opened', await until(async()=> (await op.evaluate(()=> document.documentElement.dataset.sheet)) === 'bell')); await wait(300); await op.click('#sheetClose'); await until(()=> op.isHidden('#sheet'));
  await sp.click('#bellBtn'); await sp.click('[data-sheet="ask"]');
  check('staff are then given that answer', await until(async()=> staffAsk('where is the spare paper roll?', /In the top drawer/), 15000), await sp.innerText('#askLog'));

  // ---------- It speaks first ----------
  await op.evaluate(()=> Object.keys(localStorage).filter(k => /mindSaid|bellSeen|noticed/.test(k)).forEach(k => localStorage.removeItem(k))); await op.reload({ timeout: 45000 }); await opened(op);
  check('the owner is greeted with the news, or a hello', await until(()=> op.isVisible('#mindCard')) && (await op.textContent('#mindText')).length > 10, await op.textContent('#mindText'));
  await wait(400); await op.screenshot({ path: path.join(OUT, 'mind.png') });
  check('...in the middle of its card, clear of the ✕', await op.evaluate(()=>{ const r = q => document.querySelector(q).getBoundingClientRect(), c = r('#mindCard'), f = document.querySelector('.mind-from').children, t = document.createRange(); t.selectNodeContents(document.querySelector('#mindText')); const x = t.getBoundingClientRect(), mid = (a, b) => Math.abs((a + b) / 2 - (c.left + c.right) / 2) < 1.5; return innerWidth < 600 && mid(f[0].getBoundingClientRect().left, f[1].getBoundingClientRect().right) && [...t.getClientRects()].every(l => mid(l.left, l.right) || l.width < 6) && x.right <= r('#mindX').left + 1; }));
  const between = ()=> op.evaluate(()=>{ const r = q => document.querySelector(q).getBoundingClientRect(), t = r('.top-context'), c = r('#mindCard'), l = r('#entryCard'); return c.top >= t.bottom + 8 && c.bottom <= l.top - 8 && Math.abs(c.left - t.left) < 1 && Math.abs(c.right - t.right) < 1; });
  check('...between the shop and Log a Transaction, as wide as the shop card', await between());
  await op.evaluate(()=> scrollTo(0, 0)); await op.screenshot({ path: path.join(OUT, 'mind-between.png') });
  const phone0 = op.viewportSize(); await op.setViewportSize({ width: 1366, height: 860 }); await wait(400); for(const [w, small] of [[1366, false], [1366, true], [1024, false], [1024, true], [1900, false]]){
    await op.setViewportSize({ width: w, height: 860 }); await op.evaluate(s =>{ if((document.getElementById('textSizeToggle').getAttribute('aria-pressed') === 'true') !== s) document.getElementById('textSizeToggle').click(); }, small); await wait(400);
    const inside = await op.evaluate(()=>{ const r = q => document.querySelector(q).getBoundingClientRect(), t = r('.top-context'), c = r('#mindCard'), chip = r('.top-context .role-chip'), shop = r('#shopsBtn'), all = ['.who-biz', '.who-name', '.top-context .role-chip', '#shopsBtn', '#syncBadge', '#todayLabel'].map(r), txt = document.querySelector('#mindText'); return { in: c.top > t.top + 3 && c.bottom < t.bottom - 3, mid: innerWidth < 1280 || Math.abs((c.left + c.right) / 2 - (t.left + t.right) / 2) < 2, clear: all.every(x => x.right <= c.left || x.left >= c.right) && shop.left - chip.right > 4 && shop.left - chip.right < 12 && Math.abs(chip.top - shop.top) < 1 && Math.abs(chip.width - shop.width) < 1 && shop.right < r('#todayLabel').left && Math.abs(r('#syncBadge').right - r('#todayLabel').right) < 1.5, cut: txt.scrollHeight - txt.clientHeight, x: r('#mindX').right <= c.right, center: (()=>{ const g = document.createRange(); g.selectNodeContents(txt); return [...g.getClientRects()].every(l => l.width < 6 || Math.abs((l.left + l.right) / 2 - (c.left + c.right) / 2) < 2); })() }; });
    check(`...on a computer it is inside the shop card, clear of all that is there (${w}px${small ? ', Aa' : ''})`, inside.in && inside.mid && inside.center && inside.clear && inside.x && inside.cut <= 1, JSON.stringify(inside));
  }
  await op.evaluate(()=>{ if(document.getElementById('textSizeToggle').getAttribute('aria-pressed') === 'true') document.getElementById('textSizeToggle').click(); }); await op.setViewportSize({ width: 1500, height: 740 }); await wait(400);
  await op.evaluate(()=>{ for(const id of ['log', 'count', 'pending']) if(document.getElementById(id + 'Content').style.display !== 'block') document.getElementById(id + 'Toggle').click(); }); await wait(400);
  const tall = await op.evaluate(()=> ['entryCard', 'txLogCard', 'countCard', 'pendingCard'].map(id => Math.round(document.getElementById(id).getBoundingClientRect().height)));
  check('the four open tables are one height', Math.max(...tall) - Math.min(...tall) <= 1, tall.join());
  const inner = await op.evaluate(()=>{ const c = document.getElementById('pendingContent'), b = document.getElementById('pendingCard').getBoundingClientRect(); c.scrollTop = 0; const more = c.scrollHeight - c.clientHeight; c.scrollTop = 99999; const l = [...c.children].filter(e => e.getClientRects().length).pop().getBoundingClientRect(), y = scrollY; const out = { more, end: Math.round(b.bottom - l.bottom), y }; return out; });
  check('...and the longer ones scroll inside, down to their last line', inner.more > 50 && inner.end >= 0 && inner.y === 0, JSON.stringify(inner)); await op.evaluate(()=>{ document.getElementById('pendingContent').scrollTop = 40; });
  for(const [w, h, small] of [[1302, 738, true], [1302, 738, false], [1485, 699, true], [1628, 922, false], [1920, 1000, false], [1366, 768, false]]){
    await op.setViewportSize({ width: w, height: h }); await op.evaluate(s =>{ if((document.getElementById('textSizeToggle').getAttribute('aria-pressed') === 'true') !== s) document.getElementById('textSizeToggle').click(); }, small); await wait(500);
    const fit = await op.evaluate(()=>{ const r = q => document.querySelector(q).getBoundingClientRect(), b = r('#addBtn'), e = r('#entryBody'), acts = [...document.querySelectorAll('#pendingCard .owed-actions')].map(a => [...a.children].map(c => c.getBoundingClientRect())); return { ends: ['#entryCard', '#txLogCard', '#countCard', '#pendingCard'].map(q => Math.round(r(q).bottom)), page: document.documentElement.scrollHeight - innerHeight, add: b.bottom <= e.bottom + 1, line: r('#appWrap > .legal-footer').bottom <= innerHeight + 1 && r('#appWrap > .legal-footer').top >= r('#entryCard').bottom, rows: Math.max(...acts.map(l => new Set(l.map(x => Math.round(x.top))).size)), cut: [...document.querySelectorAll('#pendingCard .owed-actions button')].some(x => x.scrollWidth > x.clientWidth + 1), h: innerHeight }; });
    check(`the four tables suit a ${w} by ${h} window${small ? ', Aa too' : ''}`, Math.max(...fit.ends) - Math.min(...fit.ends) <= 1 && fit.add && !fit.cut && fit.rows <= (small || w > 1540 ? 1 : 2) && fit.ends[0] <= fit.h - 8 && fit.ends[0] > fit.h - 90 && fit.page <= 0 && fit.line, JSON.stringify(fit));
    if(small || w === 1628) await op.screenshot({ path: path.join(OUT, `tables-${w}${small ? '-aa' : ''}.png`) }); }
  await op.evaluate(()=>{ if(document.getElementById('textSizeToggle').getAttribute('aria-pressed') === 'true') document.getElementById('textSizeToggle').click(); document.getElementById('pendingContent').scrollTop = 40; }); await op.setViewportSize({ width: 1500, height: 740 }); await wait(400); await op.evaluate(()=>{ document.getElementById('pendingContent').scrollTop = 40; });
  await op.reload({ timeout: 45000 }); await opened(op); check('...and a refresh leaves them where they were', await until(()=> op.evaluate(()=> document.getElementById('pendingContent').scrollTop > 35)), String(await op.evaluate(()=> document.getElementById('pendingContent').scrollTop))); await op.evaluate(()=>{ document.getElementById('pendingContent').scrollTop = 0; }); await until(()=> op.isVisible('#mindCard'));
  await op.screenshot({ path: path.join(OUT, 'mind-between-pc.png') }); await op.evaluate(()=> document.documentElement.setAttribute('data-theme', 'night')); await wait(400); await op.screenshot({ path: path.join(OUT, 'mind-between-night.png') }); await op.evaluate(()=> document.documentElement.setAttribute('data-theme', 'day')); await op.setViewportSize(phone0); await wait(300);
  const under = () => op.evaluate(()=>{ const r = q => document.querySelector(q).getBoundingClientRect(), c = r('#calcToggle'), p = r('#summaryToggle'), m = r('#mindBtn'), f = r('#safetyToggle'), a = r('#settingsToggle'); return [(p.left + p.right) / 2 - innerWidth / 2, (p.left - c.right) - (f.left - a.right), (m.left - p.right) - (f.left - a.right), c.top - m.top, p.top - m.top, c.width - f.width, p.width - f.width, m.width - f.width, m.height - f.height].map(x => Math.round(Math.abs(x))); });
  const edge = () => op.evaluate(()=>{ const w = q => parseFloat(getComputedStyle(document.querySelector(q)).borderTopWidth); return { same: w('.top-context') === w('#txLogCard'), fade: +getComputedStyle(document.querySelector('.top-bar'), '::after').opacity }; });
  await op.evaluate(()=> scrollTo(0, 0)); await wait(400); const e0 = await edge(); await op.evaluate(()=> scrollTo(0, 200)); await wait(400); const e1 = await edge(); await op.evaluate(()=> scrollTo(0, 0)); await wait(300);
  check('the shop card is outlined like the other cards, with nothing dimming it until the page is scrolled', e0.same && e0.fade === 0 && e1.fade === 1, JSON.stringify([e0, e1]));
  for(const z of [1, .88]){
    await op.evaluate(z => document.documentElement.style.setProperty('--app-zoom', z), z); await wait(150);
    check(`Calculator, Performance Overview and Ask Ledger stand together in the middle at the bottom, the size and spacing of the icons at the top${z < 1 ? ', smaller text too' : ''}`, (await under()).every(x => x <= 1), (await under()).join());
  }
  await op.evaluate(()=> document.documentElement.style.removeProperty('--app-zoom'));
  await op.click('#mindX'); check('...✕ puts it away and leaves the button', await op.isHidden('#mindCard') && await op.isVisible('#mindBtn'));
  await op.reload({ timeout: 45000 }); await opened(op); await wait(2500); check('...and it does not come back', await op.isHidden('#mindCard'), await op.textContent('#mindText'));
  // A hello shown before the news has loaded: ✕ on it must not let that news pop up in its place.
  await op.evaluate(()=> Object.keys(localStorage).filter(k => /mindSaid/.test(k)).forEach(k => localStorage.setItem(k, '[]'))); await op.reload({ timeout: 45000 }); await opened(op); await until(()=> op.isVisible('#mindCard'));
  await op.evaluate(()=>{ document.querySelector('#mindX').click(); }); await wait(2500); check('...nor older news in its place', await op.isHidden('#mindCard') && await op.evaluate(()=> Object.keys(localStorage).filter(k => /mindSaid/.test(k)).some(k => JSON.parse(localStorage.getItem(k)).some(x => typeof x === 'number'))), await op.textContent('#mindText'));
  await emu.adminWrite(`businesses/${SECOND}/activity/x2`, F({ type: 'delete', uid: SEC, at: new Date(), detail: 'Transfer ₦1,234 · PalmPay' }));
  check('...until something new happens', await until(async()=> await op.isVisible('#mindCard') && /deleted a transaction: Transfer ₦1,234/.test(await op.textContent('#mindText'))), await op.textContent('#mindText')); await op.click('#mindX');
  // More than one: the rest are a tap away, and each opens what it is about.
  // (The others arrive while the first is already showing.)
  const gone = (id, n) => emu.adminWrite(`businesses/${SECOND}/activity/${id}`, F({ type: 'delete', uid: SEC, at: new Date(), detail: `Transfer ₦${n} · PalmPay` }));
  await gone('x3', '2,345'); await until(async()=> await op.isVisible('#mindCard') && /₦2,345/.test(await op.textContent('#mindText'))); await gone('x4', '3,456'); await gone('x5', '4,567');
  check('what arrives while a message shows is counted with it', await until(async()=> /and 2 more/.test(await op.textContent('#mindMore')) && /₦2,345/.test(await op.textContent('#mindText'))), await op.textContent('#mindCard')); await op.click('#mindOpen'); await until(()=> op.isVisible('.ask-news button'));
  check('the first message says how many more there are', /There are 2 more/.test(await op.innerText('#askLog')), await op.innerText('#askLog')); await wait(400); await op.screenshot({ path: path.join(OUT, 'news-more.png') });
  await op.click('.ask-news button'); check('...tapping that shows them all', await until(async()=> (await op.locator('.ask-news [data-note]').count()) === 3 && /Here are all 3, newest first:[\s\S]*₦4,567[\s\S]*₦3,456[\s\S]*₦2,345/.test(await op.innerText('#askLog'))), await op.innerText('#askLog')); await wait(500); await op.screenshot({ path: path.join(OUT, 'news-all.png') });
  const phoneSize = op.viewportSize(); await op.setViewportSize({ width: 1280, height: 860 }); await wait(400); await op.screenshot({ path: path.join(OUT, 'news-all-pc.png') }); await op.setViewportSize(phoneSize); await wait(300);
  await op.fill('#askBox', 'show me all that happened'); await op.press('#askBox', 'Enter'); check('...and so does asking for all that happened', await until(async()=> (await op.locator('.ask-it').last().locator('.ask-news [data-note]').count()) >= 4), await op.innerText('#askLog')); await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet')));
  await op.click('#mindBtn'); check('...the button opens the questions', await until(()=> op.isVisible('#askBox')) && await op.isHidden('#mindCard')); await op.click('#sheetClose');

  // ---------- A report worked out first ----------
  const mind = async (q, want) =>{ await sp.fill('#askBox', q); await sp.press('#askBox', 'Enter'); return until(async()=> want.test(await sp.locator('.ask-it').last().innerText())); }, countsBefore = JSON.stringify(await list(`businesses/${SECOND}/counts`));
  check('staff can work out a report before entering it', await mind('work out my report', /How much is in|already/), await sp.innerText('#askLog'));
  let asking = await sp.locator('.ask-it').last().innerText();
  for(let i = 0; i < 6 && /How much/.test(asking); i++){ const was = await sp.locator('.ask-it').count(); await mind(/cash/i.test(asking.split('\n').find(x => /How much/.test(x))) ? '20,000 + 5,000' : '10,000', /./); await until(async()=> (await sp.locator('.ask-it:not(.wait)').count()) > was); asking = await sp.locator('.ask-it').last().innerText(); }
  check('...it adds it up, marked as a draft', /Draft/i.test(asking) && /comes to ₦/.test(asking) && !/Short by|Over by/i.test(asking), asking);
  await wait(600); await sp.screenshot({ path: path.join(OUT, 'ask-draft.png') });
  await mind('put it in daily reports', /./);
  check('...and puts it in the form', await until(async()=> !(await sp.isVisible('#sheet')) && await sp.isVisible('#countContent') && (await sp.inputValue('#countFields input[data-key="cash:0"]')) === '20,000' && (await sp.inputValue('#countFields input[data-key="cash:1"]')) === '5,000'), await sp.innerText('#countContent'));
  await wait(600); await sp.screenshot({ path: path.join(OUT, 'ask-filled.png') });
  const savedNow = JSON.stringify(await list(`businesses/${SECOND}/counts`)); check('...with nothing saved', savedNow === countsBefore, savedNow);
  await wait(3200); check('...and says so until Save is tapped', /Filled in from your draft\. Check it, then tap Save\./.test(await sp.textContent('#countStatus')), await sp.textContent('#countStatus'));

  // ---------- Asking about every shop ----------
  await op.click('#bellBtn'); await op.click('[data-sheet="ask"]');
  const bossAsk = async (q, want) =>{ await op.fill('#askBox', q); await op.press('#askBox', 'Enter'); return until(async()=> want.test(await op.locator('.ask-it').last().innerText()), 25000); };
  check('the owner is told the profit of every shop, then each', await bossAsk('how much have i made this month', /in 2 shops\.[\s\S]*First Shop: [\s\S]*₦/) && /Second Shop: /.test(await op.locator('.ask-it').last().innerText()), await op.innerText('#askLog'));
  const told = await op.locator('.ask-it').last().innerText(), figure = (t, of) => Number((t.match(new RegExp(of + '₦([\\d,]+(?:\\.\\d+)?)')) || [])[1].replace(/,/g, '')); // (by name: on the 1st of a month there is no second figure for each)
  check('...and they add up', Math.abs(figure(told, '^') - figure(told, 'First Shop: ') - figure(told, 'Second Shop: ')) < 0.01, told);
  check('...a yes or no when that is asked', await bossAsk('am i making profit?', /^Yes\. ₦[\s\S]*in 2 shops/), await op.innerText('#askLog'));
  await wait(600); await op.screenshot({ path: path.join(OUT, 'ask-shops.png') });
  check('...what is pending', await bossAsk('What is the new pending balance?', /owes? you ₦|^Nobody owes/), await op.innerText('#askLog'));
  const before = await op.locator('.ask-it').count(); await op.fill('#askBox', 'Tell me about pending balance? Who paid?'); await op.press('#askBox', 'Enter');
  check('...and two questions in one message get two answers', await until(async()=> (await op.locator('.ask-it:not(.wait)').count()) === before + 2) && /owes? you ₦|Nobody owes/.test(await op.locator('.ask-it').nth(before).innerText()) && /paid back/.test(await op.locator('.ask-it').last().innerText()), await op.innerText('#askLog'));
  await wait(600); await op.screenshot({ path: path.join(OUT, 'ask-two.png') });
  check('...with the day said once', await bossAsk('how many transactions did we carry out yesterday and how much did we make?', /yesterday/) && !/today/.test(await op.locator('.ask-it').last().innerText()), await op.innerText('#askLog'));
  check('small talk is answered, with today in it', await bossAsk("what's up?", /logged/), await op.innerText('#askLog'));
  check('...and "yes" takes up what it offered', /full story/.test(await op.locator('.ask-say').last().innerText()) && await bossAsk('yes please', /Here is today|Nothing|No /), await op.innerText('#askLog'));
  check('...a hello before a question is returned', await bossAsk('Hi, how much did we make today?', /^Good (morning|afternoon|evening).* profit/), await op.innerText('#askLog'));
  check('...what one withdrawal leaves', await bossAsk('How much will I make from a 5,000 naira withdrawal?', /You make ₦.* from a ₦5,000 withdrawal/), await op.innerText('#askLog'));
  await wait(600); await op.screenshot({ path: path.join(OUT, 'ask-earn.png') });
  check('...and an amount is looked for', await bossAsk('What about the 987,654?', /can't find ₦987,654/), await op.innerText('#askLog'));
  await bossAsk('how far?', /logged/); await wait(600); await op.screenshot({ path: path.join(OUT, 'ask-chat.png') });
  check('...and how many staff there are', await bossAsk('how many staffs do i have now?', /^You have (\d+|no) staff/), await op.innerText('#askLog'));
  await op.goBack(); await until(()=> op.isVisible('[data-sheet="ask"]')); await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet')));

  // ---------- All shops ----------
  const own = async ()=> { await card(op, 'summary'); await until(async()=> /₦/.test(await op.textContent('#pendingTotal'))); return { owed: (await op.textContent('#pendingTotal')).split(' owed')[0] }; };
  const second = await own();
  await op.click('#shopsBtn'); await op.click('[data-sheet="all"]');
  await until(async()=> !/…/.test(await sheet(op)), 20000);
  const all = await op.evaluate(()=>({ total: document.querySelector('.all-total strong').textContent, three: [...document.querySelectorAll('.all-three b')].map(x => x.textContent), cards: [...document.querySelectorAll('.shop-card')].map(c => ({ name: c.querySelector('.shop-head b').textContent, lines: Object.fromEntries([...c.querySelectorAll('.shop-line')].map(l => [l.querySelector('span').textContent, l.querySelector('b').textContent])) })) }));
  const saved = async id => (await list(`businesses/${id}/transactions`)).filter(t => !t.deleted.booleanValue).reduce((a, t) => a + Number(t.netProfit.doubleValue ?? t.netProfit.integerValue), 0);
  const naira = t => Number(t.replace(/[₦,]/g, '').replace('−', '-')), one = await saved(BOSS), two = await saved(SECOND);
  check("each shop's profit today is its own", naira(all.cards[0].lines['Profit today']) === one && one === 350 && naira(all.cards[1].lines['Profit today']) === two && two > 0, JSON.stringify([one, two, all]));
  check('the total is all of them together', naira(all.total) === one + two && all.three[1] === '4', JSON.stringify(all));
  check('what customers owe is there for each, as in the shop itself', all.cards[0].lines['Customers owe'] === '₦700' && all.cards[1].lines['Customers owe'] === second.owed && second.owed === '₦48,000' && all.three[2] === '₦48,700', JSON.stringify([all, second]));
  check('...and how the latest report came out, and whose', /^Short by ₦1,000Second Staff, /.test(all.cards[1].lines['Afternoon report']) && /^Short by ₦1,500Helper, /.test(all.cards[0].lines['Afternoon report']), JSON.stringify(all.cards));
  await tx(BOSS, 'late1', 50, Date.now(), HELP);
  check('it follows what is logged while it is open', await until(async()=> naira(await op.textContent('.all-total strong')) === one + two + 50), await op.textContent('.all-total strong'));
  await op.reload(); await op.waitForSelector('.shop-cards', { state: 'visible', timeout: 25000 }); // a page of its own: nothing behind it shows
  check('a refresh stays on All shops', await until(async()=> await op.isVisible('.shop-cards') && naira(await op.textContent('.all-total strong')) === one + two + 50, 20000), await op.textContent('#sheetBody').catch(()=> ''));
  await op.click('.shop-card:has-text("First Shop")'); check('tapping a shop there opens it', await isShop(op, 'First Shop · Big Boss · OWNER'), await label(op));

  // ---------- moving someone from one shop to the other ----------
  const hp = await page(); await signIn(hp, 'helper', 'staff'); await isShop(hp, 'First Shop · Helper · STAFF');
  await settingsPage(op, 'setCatTeam'); const rm = `.team-remove[data-uid="${HELP}"]`; await op.click(rm); await wait(450); await op.click(rm);
  check('removed from the first shop, they are out', await until(async()=> /access to this ledger has been removed/.test(await hp.textContent('#authBlocked'))), await hp.textContent('#authBlocked'));
  await op.goto('about:blank'); await op.goto(PAGE); await isShop(op, 'First Shop · Big Boss · OWNER'); await openShop(op, 'Second Shop'); await isShop(op, 'Second Shop · Big Boss · OWNER');
  await settingsPage(op, 'setCatTeam'); await addStaff('Helper', 'helper@test.com', 'helper');
  check('they can then be added to the second', await until(async()=> /Helper added back ✓/.test(await op.textContent('#addStaffStatus'))) && (await doc(`users/${HELP}`)).businessId.stringValue === SECOND, await op.textContent('#addStaffStatus'));
  await hp.click('#authBlockedSignOut'); await hp.waitForSelector('#authForm', { state: 'visible' }); await signIn(hp, 'helper', 'staff');
  check('...and their login opens it', await isShop(hp, 'Second Shop · Helper · STAFF'), await label(hp));
  await op.goto('about:blank'); await op.goto(PAGE); await isShop(op, 'Second Shop · Big Boss · OWNER'); await openShop(op, 'First Shop'); await isShop(op, 'First Shop · Big Boss · OWNER');
  await settingsPage(op, 'setCatTeam'); await op.click(`.team-restore[data-uid="${HELP}"]`); await wait(1500);
  check('the first shop cannot take them back meanwhile', (await doc(`businesses/${BOSS}/staff/${HELP}`)).active.booleanValue === false && (await doc(`users/${HELP}`)).businessId.stringValue === SECOND);
  const del = `.team-delete[data-uid="${HELP}"]`; await op.click(del); await wait(450); await op.click(del);
  check('...and deleting their old row there leaves their login alone', await until(async()=> !(await doc(`businesses/${BOSS}/staff/${HELP}`))) && (await doc(`users/${HELP}`))?.businessId.stringValue === SECOND && !!(await doc('usernames/helper')));

  // ---------- another owner ----------
  const rp = await page(); await signIn(rp, 'rival@test.com', 'owner'); await isShop(rp, 'Rival Shop · Rival · OWNER');
  await rp.click('#shopsBtn'); await wait(800); check("another owner's list has only their own", (await rp.locator('#sheetBody [data-shop]').count()) === 1 && !/First|Second/.test(await sheet(rp)), await sheet(rp));
  await rp.evaluate(([me, theirs])=>{ for(const s of [sessionStorage, localStorage]) Object.keys(s).filter(k => /shop_/.test(k)).forEach(k => s.setItem(k, theirs)); }, [RIVAL, SECOND]);
  await rp.goto('about:blank'); await rp.goto(PAGE); check("...and tampering with which shop is open doesn't open someone else's", await isShop(rp, 'Rival Shop · Rival · OWNER'), await label(rp));
  await rp.evaluate(me =>{ for(const s of [sessionStorage, localStorage]) Object.keys(s).filter(k => /shop_/.test(k)).forEach(k => s.setItem(k, me + '-7')); }, RIVAL);
  await rp.goto('about:blank'); await rp.goto(PAGE); check('a shop that is not there falls back to the first', await isShop(rp, 'Rival Shop · Rival · OWNER'), await label(rp));

  // ---------- an old payment written down between two reports ----------
  const base = Date.now() - 1800e3, debt = more => F({ name: 'Mama Old', givenDay: '2025-06-27', dueDay: null, settled: false, deleted: false, loggedBy: RIVAL, createdAt: new Date(base - 60e3), lastPaidAt: new Date(), ...more });
  await emu.adminWrite(`businesses/${RIVAL}/counts/${ymd(0)}`, F({ day: ymd(0), afternoon: rep(RIVAL, base, 36000, { owed: { old1: 14000 }, owedAtMs: base, pending: 14000 }) }));
  await emu.adminWrite(`businesses/${RIVAL}/pending/old1`, debt({ amount: 20000, paid: 6000, edits: [{ by: RIVAL, atMs: base + 600e3, from: 14000, to: 20000, what: '' }], payments: [{ amount: 6000, day: ymd(0), by: RIVAL, atMs: base + 610e3 }] }));
  await rp.goto('about:blank'); await rp.goto(PAGE); await opened(rp); await card(rp, 'count'); await wait(1200); await rp.click('#countPart button[data-val="evening"]');
  for(const i of await rp.$$('#countFields input[data-key^="t:"]')) await i.fill('0');
  await rp.locator('#countFields input:not([data-key^="t:"])').first().fill('36000');
  await rp.click('#countSaveBtn'); await wait(500); await rp.click('#countSaveBtn');
  const result = () => rp.textContent('#countResult'), balanced = async ()=> /Balanced/.test(await result()) && !/Pending corrected/.test(await result()) && /₦6,000 was marked paid, but written down as an old payment/.test(await result());
  check('a debt raised and part paid at once is not money the report expects', await until(balanced), (await rp.textContent('#countStatus')) + (await result()));
  const day0 = await until(async()=> !!(await doc(`businesses/${RIVAL}/counts/${ymd(0)}`)).evening) && (await doc(`businesses/${RIVAL}/counts/${ymd(0)}`)), eve = day0.evening.mapValue.fields;
  check('...and that is saved with it', Number(eve.oldPaid.integerValue ?? eve.oldPaid.doubleValue) === 6000, JSON.stringify(eve.oldPaid));
  delete eve.oldPaid; delete eve.corrected; await emu.adminWrite(`businesses/${RIVAL}/counts/${ymd(0)}`, day0); await rp.goto('about:blank'); await rp.goto(PAGE); await opened(rp); await card(rp, 'count'); await rp.click('#countPart button[data-val="evening"]');
  check('...a report saved before this comes right too', await until(balanced), await result());
  await emu.adminWrite(`businesses/${RIVAL}/pending/old1`, debt({ amount: 20000, paid: 6000, edits: [{ by: RIVAL, atMs: base + 60e3, from: 14000, to: 20000, what: '' }], payments: [{ amount: 6000, day: ymd(0), by: RIVAL, atMs: base + 1200e3 }] }));
  check('...but money paid later on is still expected', await until(async()=> /Short by ₦6,000/.test(await result())), await result());
  // ---------- Ledger working out what happened ----------
  const think = () => rp.innerText('#countResult .think');
  check('a short report says what may have happened, and what that would leave', await until(async()=> /Mama Old was marked as paying ₦6,000 at .*Was it really paid since Afternoon\?\s*Fits exactly/.test(await think())), await think());
  await rp.locator('#countCard').screenshot({ path: path.join(OUT, 'think-owner.png') });
  // Staff see it too, before a report is saved, so it can be put right by whoever counted.
  await emu.adminWrite(`businesses/${RIVAL}/pending/old1`, debt({ amount: 20000, paid: 6000, edits: [{ by: RIVAL, atMs: base + 600e3, from: 14000, to: 20000, what: '' }], payments: [{ amount: 6000, day: ymd(0), by: RIVAL, atMs: base + 610e3 }] }));
  await card(rp, 'pending');
  check('a debt whose old payment was written down says so, in words', await until(async()=> /It looks like the ₦6,000 was paid before \d+ \w+ \d{4} and only written down that day\. Reports don't count it as new cash\./.test(await rp.innerText('#pendingList .think'))), await rp.innerText('#pendingList'));
  await rp.locator('.owed-item[data-id="old1"]').screenshot({ path: path.join(OUT, 'think-debt.png') });
  await rp.click('#countEditBtn'); const box1 = rp.locator('#countFields input:not([data-key^="t:"])').first(), cashNow = async ()=> Number((await doc(`businesses/${RIVAL}/counts/${ymd(0)}`)).evening.mapValue.fields.cash.integerValue);
  await box1.fill('3600'); await rp.click('#countSaveBtn');
  check('a count that looks like a slip is stopped before it is saved', await until(async()=> /Before you save[\s\S]*Check Cash at hand: ₦3,600\. A zero may be missing\.[\s\S]*tap Save again/.test(await rp.innerText('#countDoubt'))) && (await cashNow()) === 36000, await rp.innerText('#countDoubt'));
  await rp.locator('#countCard').screenshot({ path: path.join(OUT, 'think-before.png') });
  await wait(500); await box1.fill('36000'); check('...and goes away once it is changed', (await rp.locator('#countDoubt').count()) === 0);
  await wait(500); await rp.click('#countSaveBtn'); await wait(500); await rp.click('#countSaveBtn');
  await rp.click('#bellBtn'); await rp.click('[data-sheet="story"]'); const story = () => rp.innerText('#sheetBody');
  check('the owner is told all that happened, in words', await until(async()=> /Evening, by Rival at .*: Balanced/.test(await story()) && /wrote down ₦6,000 that Mama Old had paid before\. No cash came in\./.test(await story()) && /corrected Mama Old from ₦14,000 to ₦20,000/.test(await story())), await story());
  check('...with what Ledger asked, and that it was changed', /Ledger asked Rival: “Check Cash at hand: ₦3,600\. A zero may be missing\.” They changed it before saving\./.test(await story()), await story());
  await rp.locator('#sheetBody').screenshot({ path: path.join(OUT, 'think-story.png') });
  await rp.click('[data-story]:has-text("Yesterday")'); check('...for yesterday too', await until(async()=> /None logged\.[\s\S]*None saved\./.test(await story())), await story());
  await rp.goBack(); await rp.click('[data-sheet="ask"]'); const said1 = () => rp.innerText('#askLog');
  check('Ask Ledger opens with questions to tap', await until(async()=> (await rp.locator('.ask-next button').count()) >= 5));
  await rp.click('.ask-next button:has-text("Who owes me?")'); check('...tapping one answers it', await until(async()=> /customers? owes? you ₦14,000\./.test(await said1())), await said1());
  await rp.fill('#askBox', 'how much does mama old owe'); await rp.press('#askBox', 'Enter');
  check('...and so does typing one', await until(async()=> /Mama Old owes ₦14,000\.[\s\S]*₦6,000 was an old payment, written down on/.test(await said1())) && (await rp.inputValue('#askBox')) === '', await said1());
  await rp.fill('#askBox', 'Tell me what staff is doing right.'); await rp.press('#askBox', 'Enter');
  check('it understands a question about staff, and says when there are none', await until(async()=> /You have no staff in Ledger yet/.test(await said1())), await said1());
  await rp.fill('#askBox', '<b>were we short today</b>'); await rp.click('#askForm button[type="submit"]'); await until(async()=> /short/i.test(await said1()) && (await rp.locator('.ask-it').count()) === 4);
  check('what is typed is only ever text', (await rp.locator('#askLog .ask-me b').count()) === 0);
  const fitAsk = await rp.evaluate(()=>{ const f = document.querySelector('#askForm').getBoundingClientRect(); return { wide: document.documentElement.scrollWidth <= innerWidth, seen: f.bottom <= innerHeight + 1 && f.top > 0, small: Math.min(...[...document.querySelectorAll('.ask-next button, #askForm button[type="submit"]')].filter(b => b.offsetParent).map(b => b.getBoundingClientRect().height)) }; });
  check('the question box stays in view and nothing runs off', fitAsk.wide && fitAsk.seen && fitAsk.small >= 40, JSON.stringify(fitAsk));
  await rp.screenshot({ path: path.join(OUT, 'ask.png') });
  await rp.goBack(); await until(()=> rp.isVisible('[data-sheet="ask"]')); await rp.screenshot({ path: path.join(OUT, 'ask-bell.png') }); await rp.goBack(); await until(async()=> !(await rp.isVisible('#sheet')));
  check('...then saves as usual', await until(async()=> /Balanced/.test(await result())) && (await rp.locator('.think', { hasText: 'may have happened' }).count()) === 0, await result());
  // When nothing written explains it, that one line sits in the middle, under its heading.
  const recount = async v =>{ await rp.click('#countEditBtn'); await box1.fill(v); await rp.click('#countSaveBtn'); await wait(500); await rp.click('#countSaveBtn'); };
  await recount('36700'); check('a report nothing explains says so in the middle', await until(async()=> /^Nothing written in Ledger explains it/.test(await rp.innerText('#countResult .think .lone')) && (await rp.locator('#countResult .think .lone').evaluate(p => getComputedStyle(p).textAlign)) === 'center'), await result());
  await rp.locator('#countResult .think').screenshot({ path: path.join(OUT, 'think-lone.png') });
  const wasSize = rp.viewportSize(); await rp.setViewportSize({ width: 1280, height: 900 }); await wait(400); await rp.locator('#countResult .think').screenshot({ path: path.join(OUT, 'think-lone-pc.png') }); await rp.setViewportSize(wasSize); await wait(400);
  await recount('36000'); check('...and it goes once the count is right', await until(async()=> /Balanced/.test(await result())), await result());
  // A changed amount or payment that could mean either is asked about, not guessed.
  await card(rp, 'pending'); const mama = rp.locator('.owed-item[data-id="old1"]'), old1 = async ()=> (await doc(`businesses/${RIVAL}/pending/old1`)), nums = f => Number(f.integerValue ?? f.doubleValue);
  const change = async (to, words, answer) =>{ await mama.locator('.owed-edit').click(); await rp.fill('#pendingEditAmount', to); await rp.click('.owed-edit-save'); const asked = await rp.textContent('.owed-question b'); await rp.click(`.owed-question button:has-text("${answer}")`); return asked === words; };
  check('a raised debt asks if more was collected today', await change('21000', 'Did Mama Old collect the extra ₦1,000 today?', 'Yes, today'));
  check('...yes: the extra is an entry of its own, given today', await until(async()=> /Mama Old₦1,000/.test(await rp.textContent('#pendingList')) && /Mama Old₦14,000/.test(await rp.textContent('#pendingList'))) && nums((await old1()).amount) === 20000, await rp.textContent('#pendingList'));
  check('a lowered debt asks if it was paid today', await change('19000', 'Did Mama Old pay the ₦1,000 today?', 'Yes, paid today'));
  check('...yes: it is a payment, and the debt stays as it was', await until(async()=>{ const d = await old1(), last = d.payments.arrayValue.values.at(-1).mapValue.fields; return nums(d.paid) === 7000 && nums(d.amount) === 20000 && last.old.booleanValue === false; }));
  await mama.locator('.owed-some').click(); await rp.fill('#pendingPartAmount', '500'); await rp.click('.owed-save'); await rp.click('.owed-question button:has-text("No, before today")');
  check('a payment on a debt raised today can be marked as an old one', await until(async()=>{ const d = await old1(), last = d.payments.arrayValue.values.at(-1).mapValue.fields; return nums(d.paid) === 7500 && last.old.booleanValue === true; }));
  check('...and no other question is left open', (await rp.locator('.owed-question').count()) === 0);

  // ---------- the lock screen ----------
  const isLocked = p => p.isVisible('#lockScreen'), age = (p, uid, mins) => p.evaluate(([k, m])=>{ const v = JSON.parse(localStorage.getItem(k)); v.at = Date.now() - m * 60000; localStorage.setItem(k, JSON.stringify(v)); window.dispatchEvent(new Event('focus')); }, ['ledger_used_' + uid, mins]);
  const setSays = () => op.textContent('#lockStatusSet'), code = async (p, v) =>{ await p.fill('#lockInput', ''); await p.type('#lockInput', v); };
  await op.goto('about:blank'); await op.goto(PAGE); await isShop(op, 'First Shop · Big Boss · OWNER'); await opened(hp);
  await age(hp, HELP, 600); check('with no lock set, Ledger never locks', !(await isLocked(hp)));
  await settingsPage(op, 'setCatLock');
  check('with no lock there is no Lock now button', !(await op.isVisible('#lockNowBtn')) && !(await hp.isVisible('#lockNowBtn')));
  check('the lock screen starts off, with nothing to save', !(await op.isChecked('#lockOn')) && !(await op.isVisible('#lockFields')) && await op.isDisabled('#lockSaveBtn'));
  await op.check('#lockOn'); await op.click('#lockSaveBtn'); check('...turning it on needs a code', /Enter a 6-digit code/.test(await setSays()), await setSays());
  await op.fill('#lockCode', '12a34'); await op.click('#lockSaveBtn'); check('...of six digits, figures only', /must be 6 digits/.test(await setSays()) && (await op.inputValue('#lockCode')) === '1234', await setSays());
  await op.fill('#lockCode', '123456'); await op.click('#lockSaveBtn'); check('...that is not easy to guess', /too easy/.test(await setSays()), await setSays());
  await op.fill('#lockCode', '482913'); await op.click('#lockAfter [data-val="10"]'); check('...the old message goes as a new code is typed', !(await setSays())); await wait(400); await op.screenshot({ path: path.join(OUT, 'lock-settings.png') }); await op.click('#lockSaveBtn');
  check('...then it saves, and shows the code once', await until(async()=> /482913/.test(await op.textContent('#lockSaved'))) && (await op.inputValue('#lockCode')) === '' && await op.isDisabled('#lockSaveBtn') && (await op.textContent('#lockDesc')) === 'After 10 minutes', await op.textContent('#lockSaved'));
  await op.screenshot({ path: path.join(OUT, 'lock-saved.png') });
  const rowNow = p => p.evaluate(()=>{ const l = [...document.querySelectorAll('.top-right button')].filter(e => e.offsetParent).sort((a, c)=> a.getBoundingClientRect().left - c.getBoundingClientRect().left), b = l.map(e => e.getBoundingClientRect()); return { ids: l.map(e => e.id).join(), even: b.every(r => Math.abs(r.top - b[0].top) < 1 && Math.abs(r.width - b[0].width) < 1), fits: document.querySelector('.top-right').getBoundingClientRect().right <= innerWidth }; });
  let rn = await rowNow(op); check('...and Lock now joins the icons, before Sign out', /,mindBtn,bellBtn,filterToggle,lockNowBtn,signOutBtn$/.test(rn.ids) && rn.even && rn.fits && !(await hp.isVisible('#lockNowBtn')), JSON.stringify(rn));
  const nowSize = op.viewportSize();
  for(const w of [320, 600, 768, 971, 1024, 1280, 1500]){ await op.setViewportSize({ width: w, height: 860 }); await wait(400); const t = await op.evaluate(()=>{ const l = [...document.querySelectorAll('#settingsCard .settings-topbar .top-right button, #settingsCard .settings-topbar .home-btn')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()); return { n: l.length, end: [...document.querySelectorAll('#settingsCard .top-right button')].filter(e => e.offsetParent).slice(-3).map(e => e.id).join(), xs: [...document.querySelectorAll('.calc-back, .side-close, .sheet-x')].filter(e => e.offsetParent && getComputedStyle(e).visibility === 'visible').length, one: l.every(r => Math.abs(r.top - l[0].top) < 1 && Math.abs(r.width - l[0].width) < 1), fits: Math.min(...l.map(r => r.left)) >= 0 && Math.max(...l.map(r => r.right)) <= innerWidth, over: document.documentElement.scrollWidth - innerWidth }; }); check(`...with every icon in one row at ${w}px`, t.one && (t.fits || w < 600) && t.over <= 0 && t.xs === 1 && (w < 600 || t.end === 'lockNowBtn,signOutBtn,settingsBackBtn'), JSON.stringify(t)); if(w === 1280 || w === 600) await op.screenshot({ path: path.join(OUT, `lock-row-${w}.png`) }); }
  // The Filter, on anything wider than a phone: the same place, width and icons as Settings.
  await op.click('#homeBtn'); await goes(op, 'home'); await wait(400); await op.click('#settingsToggle'); await goes(op, 'settings'); await op.click('#setCatLock .settings-row'); await wait(300);
  for(const w of [600, 971, 1500]){ await op.setViewportSize({ width: w, height: 860 }); await wait(300);
    const at = card => op.evaluate(card =>{ const l = [...document.querySelectorAll('.top-right button')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()).sort((a, b)=> a.left - b.left), c = document.querySelector(card).getBoundingClientRect(); return [l.length, l[0].left, l[0].top, l[0].width, l[l.length - 1].right, c.left, c.right].map(Math.round); }, card);
    const a = await at('#settingsContent'); await op.click('#filterToggle'); await goes(op, 'filter'); await wait(400); const b = await at('#filterCard');
    check(`the Filter opens at ${w}px like the other pages, its icons in the same places`, a.every((v, i) => Math.abs(v - b[i]) <= 1), JSON.stringify([a, b])); if(w !== 600) await op.screenshot({ path: path.join(OUT, `filter-page-${w}.png`) });
    await op.click('#sideCloseBtn'); check('...and its back arrow leads back to the page in Settings', await goes(op, 'settings') && await op.isVisible('#lockOn'), await onPage(op)); await wait(300); }
  await op.setViewportSize(nowSize); await wait(300);
  const red = () => op.evaluate(()=>{ const c = getComputedStyle(document.querySelector('#lockNowBtn')); return c.borderTopColor + ' ' + c.color + (c.backgroundColor === getComputedStyle(document.querySelector('#mindBtn')).backgroundColor ? ' same' : ' filled'); });
  const redDay = await red(); await op.evaluate(()=> document.documentElement.setAttribute('data-theme', 'night')); await wait(400); const redDark = await red(); check('Lock now is red by its lines only, not filled, day and dark', redDay === 'rgb(196, 18, 26) rgb(196, 18, 26) same' && redDark === 'rgb(255, 59, 65) rgb(255, 59, 65) same', `${redDay} / ${redDark}`);
  await op.screenshot({ path: path.join(OUT, 'lock-red-night.png') }); await op.evaluate(()=> document.documentElement.setAttribute('data-theme', 'day')); await wait(400); await op.screenshot({ path: path.join(OUT, 'lock-red-day.png') });
  await op.fill('#lockCode', '482913'); await op.click('#lockSaveBtn'); check('the code already in use is not taken as a new one', await until(async()=> /That is your code now/.test(await setSays())) && (await op.textContent('#lockSaveBtn')) === 'Save' && await op.isHidden('#lockSaved'), await setSays()); await op.screenshot({ path: path.join(OUT, 'lock-same.png') });
  await op.fill('#lockCode', '735164'); await op.click('#lockSaveBtn'); await until(async()=> /735164/.test(await op.textContent('#lockSaved'))); await op.fill('#lockCode', '482913'); await op.click('#lockSaveBtn');
  check('...nor one used before', await until(async()=> /You have used that code before/.test(await setSays())), await setSays()); await op.click('#lockNowBtn'); await code(op, '735164'); check('...and the last code saved still opens it', await until(async()=> !(await isLocked(op))));
  { const l = (await doc(`businesses/${BOSS}/settings/lock`)).people.mapValue.fields[BOSS].mapValue.fields; check('old codes are kept only scrambled', l.old.arrayValue.values.length === 1 && !/482913|735164/.test(JSON.stringify(l)), JSON.stringify(l).slice(0, 200)); }
  await op.click('#lockNowBtn'); check('a tap on it locks at once', await isLocked(op)); await code(op, '735164'); check('...and the code opens the same page', await until(async()=> !(await isLocked(op))) && await op.isVisible('#lockOn'));
  const kept1 = async (id, who = BOSS) => JSON.stringify((await doc(`businesses/${id}/settings/lock`))?.people.mapValue.fields[who]) || '';
  check('...in every one of their shops, with the code itself kept nowhere', await until(async()=> /"on"/.test(await kept1(BOSS)) && (await kept1(BOSS)) === (await kept1(SECOND))) && !/482913/.test(await kept1(BOSS)) && !(await op.evaluate(()=> JSON.stringify(localStorage))).includes('482913'), await kept1(SECOND));
  check('...and noted in Activity, without the code', await until(async()=>{ const l = JSON.stringify(await list(`businesses/${BOSS}/activity`)); return /Lock screen turned on, after 10 minutes/.test(l) && !/482913/.test(l); }));
  check('nobody is locked out in the middle of their work', !(await isLocked(op)));
  await age(hp, HELP, 600); check("...and the owner's own lock is not the staff's", !(await isLocked(hp)));
  // Each staff member's is set on their row in Team.
  await openShop(op, 'Second Shop').catch(async ()=>{ await op.goto('about:blank'); await op.goto(PAGE); await openShop(op, 'Second Shop'); }); await isShop(op, 'Second Shop · Big Boss · OWNER'); await settingsPage(op, 'setCatTeam');
  const theirs = `.team-lock[data-uid="${HELP}"]`; check("each staff member's lock is on their row in Team", await until(async()=> /Lock screen\s*Off/.test(await op.innerText(theirs))) && (await op.locator('.team-lock').count()) === (await op.locator('.team-row').count()) - 1, await op.innerText(theirs));
  await hp.fill('#amount', '1'); await op.click(theirs); await op.check('#lockOn'); await op.fill('#lockCode', '640728'); await op.click('#lockAfter [data-val="10"]'); await op.locator(theirs).scrollIntoViewIfNeeded(); await wait(400); await op.screenshot({ path: path.join(OUT, 'lock-team.png') }); await op.click('#lockSaveBtn');
  check('...with a code and time of their own', await until(async()=> /Helper's code is 640728/.test(await op.textContent('#lockSaved'))) && /After 10 minutes/.test(await op.innerText(theirs)) && await until(async()=> /"on"/.test(await kept1(SECOND, HELP))) && (await kept1(SECOND, HELP)) !== (await kept1(SECOND)) && !(await kept1(BOSS, HELP)), await op.textContent('#lockSaved'));
  await wait(400); await op.screenshot({ path: path.join(OUT, 'lock-team-saved.png') });
  await until(()=> hp.evaluate(()=> Object.keys(localStorage).some(k => /^ledger_lock_/.test(k) && /true/.test(localStorage[k]))));
  await age(hp, HELP, 9); check('a staff phone stays open for the time the owner chose', !(await isLocked(hp)));
  await hp.fill('#amount', '7500'); await hp.evaluate(()=>{ for(const id of ['log', 'count', 'pending']) if(document.getElementById(id + 'Content').style.display !== 'block') document.getElementById(id + 'Toggle').click(); }); await wait(500); await hp.evaluate(()=>{ document.activeElement.blur(); scrollTo(0, 420); }); await wait(300); const wasAt = await hp.evaluate(()=> Math.round(scrollY));
  await age(hp, HELP, 11);
  check('...and locks after it', await until(()=> isLocked(hp)) && await hp.evaluate(()=> document.querySelector('#appWrap').inert && document.activeElement.id === 'lockInput'));
  // A page of its own: nothing of Ledger is left to see, or to scroll to, whatever the browser's bars do.
  const alone = p => p.evaluate(()=>{ const a = document.querySelector('#appWrap'), l = document.querySelector('#lockScreen').getBoundingClientRect(); return { left: Math.round(a.getBoundingClientRect().height), seen: getComputedStyle(a).opacity, more: document.documentElement.scrollHeight - innerHeight, top: Math.round(l.top), short: Math.round(innerHeight - l.bottom), y: scrollY }; });
  const al = await alone(hp); check('the lock screen is a page of its own, with nothing of Ledger under it', al.left === 0 && al.seen === '0' && al.more <= 0 && al.top === 0 && al.short <= 0 && al.y === 0 && wasAt > 200, JSON.stringify([al, wasAt]));
  const lockAt = p => p.evaluate(()=>{ const c = document.querySelector('.lock-card').getBoundingClientRect(); return { x: Math.round((c.left + c.right) / 2 - innerWidth / 2), y: Math.round((c.top + c.bottom) / 2), top: Math.round(c.top), end: Math.round(c.bottom), h: innerHeight }; }), keysUp = (p, h) => p.evaluate(h =>{ h ? Object.defineProperty(visualViewport, 'height', { value: innerHeight - h, configurable: true }) : delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize')); }, h);
  let la = await lockAt(hp); check('the lock card is in the middle of the screen', Math.abs(la.x) <= 1 && Math.abs(la.y - la.h / 2) <= 1, JSON.stringify(la));
  await keysUp(hp, 300); la = await lockAt(hp); check('...and of what is left above the keyboard', Math.abs(la.y - (la.h - 300) / 2) <= 1 && la.top >= 0 && la.end <= la.h - 300, JSON.stringify(la));
  await hp.screenshot({ path: path.join(OUT, 'lock-keys.png') }); await keysUp(hp, 0); la = await lockAt(hp); check('...then back again', Math.abs(la.y - la.h / 2) <= 1, JSON.stringify(la));
  await hp.evaluate(()=> Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'iPhone Safari' })); await tapBox(hp, '#lockInput'); await wait(100); la = await lockAt(hp); const clearTo = await hp.evaluate(()=> Math.round(Math.max(screen.width, screen.height) * .41));
  check('...also on an iPhone that says nothing about its keyboard', la.top >= 0 && la.end <= clearTo, JSON.stringify([la, clearTo])); await hp.screenshot({ path: path.join(OUT, 'lock-iphone.png') });
  await hp.evaluate(()=>{ document.activeElement.blur(); delete navigator.userAgent; }); await wait(100); await hp.focus('#lockInput');
  await hp.screenshot({ path: path.join(OUT, 'lock-day.png') });
  await hp.evaluate(()=> document.activeElement.blur()); await hp.keyboard.type('48'); check('...no key reaches the page behind', (await hp.inputValue('#lockInput')).length >= 1 && (await hp.inputValue('#amount')) === '7,500', await hp.inputValue('#lockInput'));
  await code(hp, '111222'); check('a wrong code says so', await until(async()=> /Wrong code/.test(await hp.textContent('#lockStatus'))) && await isLocked(hp), await hp.textContent('#lockStatus'));
  await hp.evaluate(()=> document.documentElement.setAttribute('data-theme', 'night')); await wait(400); await hp.screenshot({ path: path.join(OUT, 'lock-dark.png') }); await hp.evaluate(()=> document.documentElement.setAttribute('data-theme', 'day'));
  await code(hp, '735164'); check("...and so is the owner's", await until(async()=> /Wrong code/.test(await hp.textContent('#lockStatus'))) && await isLocked(hp));
  await code(hp, '640728'); await until(async()=> !(await isLocked(hp)));
  check('unlocked, it is back where it was', await until(()=> hp.evaluate(y => Math.abs(scrollY - y) <= 3, wasAt), 3000), `${await hp.evaluate(()=> scrollY)} / ${wasAt}`);
  // Staff have fewer icons: at every width they fill the row, evenly, from one edge of the card to the other.
  { const size = hp.viewportSize(), full = card => hp.evaluate(card =>{ const l = [...document.querySelectorAll('.top-right button')].filter(e => e.offsetParent && getComputedStyle(e).visibility === 'visible').map(e => e.getBoundingClientRect()).sort((a, b)=> a.left - b.left), c = document.querySelector(card).getBoundingClientRect(), gap = l[1].left - l[0].right; return { n: l.length, ends: [l[0].left - c.left, l[l.length - 1].right - c.right].map(v => +v.toFixed(1)), gap: +gap.toFixed(1), even: l.every((r, i) => !i || Math.abs(r.left - l[i - 1].right - gap) < 1), w: Math.round(l[0].width) }; }, card), bad = [];
    for(const w of [320, 360, 393, 412, 469, 540, 599, 768, 971]){ await hp.setViewportSize({ width: w, height: 900 }); await wait(250); const x = await full('.top-context'); if(!x.even || x.ends.some(v => Math.abs(v) > 1.5) || x.gap < 2) bad.push([w, x]); if(w === 469) await hp.screenshot({ path: path.join(OUT, 'staff-icons-469.png') });
      await hp.click('#filterToggle'); await goes(hp, 'filter'); await wait(400); const y = await full('#filterCard'), arrow = await hp.evaluate(()=> document.querySelector('#sideCloseBtn').getBoundingClientRect().right - document.querySelector('#filterCard').getBoundingClientRect().right); /* on a phone they slide, up to the arrow at the edge */ if(!y.even || (w < 600 ? [y.ends[0], arrow] : y.ends).some(v => Math.abs(v) > 1.5) || y.gap < 2) bad.push([w, 'filter', y]); if(w === 469) await hp.screenshot({ path: path.join(OUT, 'staff-icons-filter.png') }); await hp.click('#sideCloseBtn'); await goes(hp, 'home'); await wait(300); }
    await hp.setViewportSize(size); await wait(300); check('...the logo in the middle of theirs on a phone, Tips after it', await midLogo(hp) === MID && await order(hp) === 'textSize filter theme home safety bell signOut', `${await midLogo(hp)} ${await order(hp)}`); { const now = hp.viewportSize(); await hp.setViewportSize({ width: 1366, height: 800 }); await wait(400); check('...and on a computer', await order(hp) === 'textSize filter calc summary theme home safety mind bell lockNow signOut', await order(hp)); await hp.setViewportSize(now); await wait(300); } check('staff icons fill the row at every width, on the main screen and on a page', !bad.length, JSON.stringify(bad)); }
  check('the right one opens it, just as it was left, with their own Lock now', await until(async()=> !(await isLocked(hp))) && (await hp.inputValue('#amount')) === '7,500' && await hp.isVisible('#lockNowBtn') && !(await hp.evaluate(()=> document.querySelector('#appWrap').inert)), await hp.textContent('#lockStatus'));
  await age(hp, HELP, 11); await until(()=> isLocked(hp)); await hp.reload();
  await opened(hp); check('a reload does not get past it', await isLocked(hp));
  for(let i = 0; i < 5; i++){ await until(()=> hp.isEnabled('#lockInput')); await code(hp, '90909' + i); await until(async()=> (await hp.inputValue('#lockInput')) === ''); }
  check('five wrong codes bring a wait', await until(async()=> /Too many wrong codes. Try again in \d+ seconds/.test(await hp.textContent('#lockStatus'))) && await hp.isDisabled('#lockInput'), await hp.textContent('#lockStatus'));
  await hp.reload(); await opened(hp); check('...which a reload does not end', await isLocked(hp) && await hp.isDisabled('#lockInput'));
  await hp.click('#lockForgot'); await wait(450); await hp.click('#lockForgot'); await hp.waitForSelector('#authForm', { state: 'visible' });
  check('a forgotten code: signing out leaves the lock', !(await isLocked(hp)));
  await signIn(hp, 'helper', 'staff'); await opened(hp); await wait(800); check('...and the password opens Ledger again', !(await isLocked(hp)));
  const pcSize = op.viewportSize(); await op.setViewportSize({ width: 1280, height: 860 }); await age(op, BOSS, 11); check("the owner's locks too", await until(()=> isLocked(op)));
  const pcAlone = await alone(op); check('...on a computer too', pcAlone.left === 0 && pcAlone.more <= 0 && pcAlone.short <= 0, JSON.stringify(pcAlone)); await op.screenshot({ path: path.join(OUT, 'lock-pc.png') }); await op.setViewportSize(pcSize); await code(op, '735164'); await until(async()=> !(await isLocked(op)));
  await age(hp, HELP, 11); await until(()=> isLocked(hp));
  if(!(await op.isVisible(theirs))) await settingsPage(op, 'setCatTeam'); if(!(await op.isVisible('#lockOn'))) await op.click(theirs); await op.uncheck('#lockOn'); await op.click('#lockSaveBtn');
  check('turned off by the owner, their phone opens by itself, with no Lock now', await until(async()=> !(await isLocked(hp)), 15000) && !(await hp.isVisible('#lockNowBtn')) && /Off/.test(await op.innerText(theirs)) && (await op.textContent('#lockDesc')) === 'After 10 minutes');

  // ---------- the platform admin ----------
  const ap = await page(); await signIn(ap, 'owner@test.com', 'owner'); await opened(ap);
  await settingsPage(ap, 'setCatAdmin'); await ap.click('#adminRefreshBtn');
  check('the admin sees each owner once, with their other shops on the card', await until(async()=> (await ap.locator('.admin-biz').count()) === 3 && /Second Shop/.test(await ap.textContent(`.admin-biz[data-id="${BOSS}"]`)) && /^3 businesses/.test(await ap.textContent('#adminStatus'))), await ap.textContent('#adminStatus'));
  await ap.click(`.admin-biz[data-id="${BOSS}"] .admin-suspend`); await ap.click('.admin-confirm-yes');
  check('suspending the owner shuts every shop', await until(async()=> (await op.isVisible('#authBlocked')) && (await sp.isVisible('#authBlocked')) && (await hp.isVisible('#authBlocked')), 15000), JSON.stringify([await op.isVisible('#authBlocked'), await sp.isVisible('#authBlocked')]));
  await ap.click(`.admin-biz[data-id="${BOSS}"] .admin-restore`); await until(async()=> (await doc(`businesses/${SECOND}`)).suspended?.booleanValue === false);
  await signIn(op, 'boss@test.com', 'owner').catch(()=>{}); await op.reload();
  check('...and restoring opens them again', await until(async()=> /Shop · Big Boss · OWNER/.test(await label(op)), 20000), await label(op));

  check('no page errors', errs.length === 0, errs.join(' | ').slice(0, 400));
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  await b.close(); process.exit(failures ? 1 : 0);
})().catch(e=>{ console.error('CRASH', e.message.slice(0, 1500)); console.log(`${failures} failed before that`); process.exit(2); });
