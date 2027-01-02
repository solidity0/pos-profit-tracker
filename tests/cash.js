// Pending, Daily Reports, other terminals and Transaction Log search, against the local
// emulators, on a phone and a computer screen. Run via ./run.sh cash (see README.md).
const { chromium } = require('playwright');
const perfAware = require('./perf-aware.cjs');
const path = require('path'); const fs = require('fs');
const emu = require('./emulator.cjs');
const FB = path.join(__dirname, 'node_modules/firebase/');
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const PAGE = emu.WEB + '/index.html?emulator=1';
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms=8000){ const t = Date.now(); while(Date.now()-t < ms){ try{ if(await fn()) return true; }catch(e){} await wait(150); } return false; }
const [OWNER, STAFF] = emu.TEST_ACCOUNTS.map(a => a.uid);
const str = v => ({ stringValue: v });
const ymd = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };

(async()=>{
  await emu.reset(emu.TEST_ACCOUNTS);
  await emu.adminWrite(`businesses/${OWNER}`, { name: str('Test Shop'), ownerUid: str(OWNER), ownerName: str('Boss'), approved: { booleanValue: true } });
  await emu.adminWrite(`businesses/${OWNER}/staff/${OWNER}`, { name: str('Boss') });
  await emu.adminWrite(`businesses/${OWNER}/staff/${STAFF}`, { name: str('Helper'), active: { booleanValue: true } });
  await emu.adminWrite(`users/${STAFF}`, { businessId: str(OWNER), role: str('staff') });
  const b = await chromium.launch();
  const errs = [];
  async function open(email, as, size){
    const c = await b.newContext({ viewport: size, colorScheme: 'light', serviceWorkers: 'block' }); await emu.usePorts(c);
    await c.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ path: FB + path.basename(new URL(r.request().url()).pathname), contentType: 'text/javascript' }));
    await c.route('https://fonts.googleapis.com/**', r => r.abort());
    const p = perfAware(await c.newPage()); p.on('pageerror', e => errs.push(as + ': ' + e.message));
    await p.goto(PAGE); await p.waitForSelector('#authForm', { state: 'visible' });
    await p.click(`#authRole button[data-val="${as}"]`);
    await p.fill('#authEmail', email); await p.fill('#authPassword', 'secret123'); await p.click('#authSubmit');
    await p.waitForSelector('#appWrap', { state: 'visible', timeout: 20000 });
    return p;
  }
  const phone = { width: 390, height: 844 }, pc = { width: 1500, height: 900 };
  const op = await open('owner@test.com', 'owner', phone);
  const text = (p, sel) => p.textContent(sel);
  const twice = async (p, sel) => { await p.click(sel); await wait(450); await p.click(sel); };
  // A terminal with a name takes two taps to remove, a blank one only one.
  const dropTerminal = async (p, x) => { await x.click(); await wait(450); const again = p.locator('.terminal-remove.armed'); if(await again.count()) await again.click(); };
  const card = async (p, id) => { if(!(await p.isVisible(`#${id}Content`))) await p.click(`#${id}Toggle`); };
  // Back leads to the menu; close that too, to be on the home page again.
  const leaveSettings = async p =>{
    for(let i = 0; i < 3 && await p.isVisible('#settingsBackBtn'); i++){ await p.click('#settingsBackBtn'); await wait(300); } // (from a page inside Settings the X goes to the list first)
    if(await p.isVisible('#sideCloseBtn')) await p.click('#sideCloseBtn');
    await until(async()=> !(await p.isVisible('#sideDrawer')));
  };
  // Settings live in the side menu.
  const inSettings = async (cat, fn) => {
    await op.click('#filterToggle'); await op.click('#settingsToggle');
    if(!(await op.isVisible(`#${cat}Body`))) await op.click(`#${cat} .settings-row`);
    await fn(); await leaveSettings(op); await until(async()=> !(await op.isVisible('#sideDrawer'))); await wait(300);
  };

  // ---------- other terminals ----------
  await inSettings('setCatTerminals', async()=>{
    const status = () => text(op, '#terminalsStatus'), last = () => op.locator('#terminalsEditor .terminal-row').last();
    await op.click('#addTerminalBtn'); await last().locator('.terminal-save').click();
    check('saving a terminal with no name asks for one', /Enter the terminal's name/.test(await status()), await status());
    await last().locator('input').fill('opay'); await last().locator('.terminal-save').click();
    check('a second one with the same name is numbered by itself', (await last().locator('input').inputValue()) === 'OPay 2' && /OPay 2 saved/.test(await status()), await status());
    await last().locator('input').fill('Kolomoni');
    check('the ✓ button lights up while the name is unsaved', await last().evaluate(e => e.classList.contains('unsaved')));
    await last().locator('.terminal-save').click();
    check('...and says so once it is saved', /Kolomoni saved ✓/.test(await status()) && !(await last().evaluate(e => e.classList.contains('unsaved'))), await status());
    for(const [name, size] of [['phone', phone], ['pc', pc]]){
      await op.setViewportSize(size); await wait(300);
      const g = await op.evaluate(()=>{ const r = s => document.querySelector(s).getBoundingClientRect(); const f = r('.terminal-row input'), s = r('.terminal-save'), x = r('.terminal-remove'), a = r('#addTerminalBtn'); return { left: f.left - a.left, right: x.right - a.right, tops: [s.top - f.top, x.top - f.top], heights: [s.height - f.height, x.height - f.height] }; });
      check(`name, ✓ and ✕ line up with each other and with Add terminal (${name})`, [g.left, g.right, ...g.tops, ...g.heights].every(n => Math.abs(n) <= 1), JSON.stringify(g));
      await op.locator('#setCatTerminals').screenshot({ path: path.join(OUT, `terminals-${name}.png`) });
    }
    await op.setViewportSize(phone); await wait(300);
    await last().locator('.terminal-remove').click(); check('one tap on ✕ only asks, the terminal stays', (await last().locator('.terminal-remove').textContent()) === 'Remove?'); await wait(450); await last().locator('.terminal-remove').click();
    check('✕ removes it', (await op.$$('.terminal-row')).length === 0);
  });
  const addTerminal = async name => { await op.click('#addTerminalBtn'); await op.locator('#terminalsEditor input').last().fill(name); await op.locator('.terminal-save').last().click(); };
  await inSettings('setCatTerminals', async()=>{ await addTerminal('Kudi'); await addTerminal('UBA'); await addTerminal('Moniepoint 2');
    const first = op.locator('#terminalsEditor input').first(), inCount = () => op.$$eval('#countFields label', e => e.map(x => x.textContent).join());
    await first.fill('Kuda'); await first.press('Enter'); await wait(300);
    check('a changed name is not saved without ✓', /Kuda is not saved yet/.test(await text(op, '#terminalsStatus')) && /Kudi 1/.test(await inCount()) && !/Kuda/.test(await inCount()), await inCount());
    await op.click('#addTerminalBtn'); await dropTerminal(op, op.locator('.terminal-remove').last());
    check('...and stays in the box, marked, when the list is redrawn', (await first.inputValue()) === 'Kuda' && await op.locator('.terminal-row').first().evaluate(e => e.classList.contains('unsaved')));
    await op.locator('.terminal-save').first().click(); await wait(300);
    check('✓ saves it', /Kuda 1/.test(await inCount()) && !/Kudi/.test(await inCount()), await inCount()); });
  check('staff have no Settings to change terminals in', await (async()=>{ const p = await open('staff@test.com', 'staff', phone); const ok = await p.evaluate(()=>{ const e = document.getElementById('settingsCard'); return !e || getComputedStyle(e).display === 'none'; }); await p.close(); return ok; })());
  // Settings changed one straight after another all survive, even as earlier saves come back.
  await inSettings('setCatTerminals', async()=>{
    for(let i = 1; i <= 8; i++) await addTerminal('Quick ' + i);
    await wait(1200);
    const kept = await op.$$eval('#terminalsEditor input', e => e.map(x => x.value));
    check('terminals added quickly are all kept', kept.join() === 'Kuda,UBA,Moniepoint 2,' + [1,2,3,4,5,6,7,8].map(i => 'Quick ' + i).join(), kept.join());
    for(let i = 1; i <= 8; i++) await dropTerminal(op, op.locator('.terminal-remove').last());
    await wait(600);
  });
  await op.reload(); await op.waitForSelector('#appWrap', { state: 'visible' });
  await card(op, 'count');
  const order = () => op.evaluate(()=> ['entryCard', 'txLogCard', 'countCard', 'pendingCard'].map(id =>{ const r = document.getElementById(id).getBoundingClientRect(); return { id, top: r.top, left: r.left }; }).sort((a, b)=> Math.abs(a.top - b.top) > 8 ? a.top - b.top : a.left - b.left).map(c => c.id).join());
  check('on a phone the main screen has four tables: log, transactions, reports, pending', (await order()) === 'entryCard,txLogCard,countCard,pendingCard' && !(await op.isVisible('#calcCard')) && !(await op.isVisible('#perfCard')), await order());
  await op.setViewportSize({ width: 1500, height: 900 }); await wait(300);
  // On a computer the wheel moves the page, even with the mouse over a card that has nothing more to scroll.
  await op.setViewportSize({ width: 1500, height: 600 }); await wait(300); // (shorter than the page)
  for(const box of ['#entryBody']){
    await op.evaluate(q =>{ scrollTo(0, 0); const e = document.querySelector(q); e.scrollTop = e.scrollHeight; }, box); await wait(300);
    const r = await op.locator(box).boundingBox(); await op.mouse.move(r.x + r.width / 2, Math.min(r.y + r.height / 2, 500)); await op.mouse.wheel(0, 200);
    check(`the wheel over ${box} moves the page`, await until(()=> op.evaluate(()=> scrollY > 0), 3000), String(await op.evaluate(()=> [scrollY, document.documentElement.scrollHeight, innerHeight])));
  }
  await op.evaluate(()=> scrollTo(0, 0)); await op.setViewportSize({ width: 1500, height: 900 }); await wait(300);
  check('on a computer they stand side by side in the same order', (await order()) === 'entryCard,txLogCard,countCard,pendingCard', await order());
  await op.setViewportSize(phone); await wait(300);
  const labels = () => op.$$eval('#countFields label', e => e.map(x => x.textContent));
  check('the count lists Moniepoint, OPay and the added terminals, renamed and kept after a reload', await until(async()=> (await labels()).join() === 'Moniepoint 1 (₦),Moniepoint 2 (₦),OPay 1 (₦),Kuda 1 (₦),UBA 1 (₦),Cash 1 (₦),Cash 2 (₦),Cash 3 (₦),Cash 4 (₦)'), (await labels()).join());
  // A misspelt Moniepoint still sits beside the first one.
  await inSettings('setCatTerminals', async()=>{ await addTerminal('Moinepoint'); await addTerminal('Money point 3'); await addTerminal('Kolomoni'); });
  await card(op, 'count');
  check('a misspelt Moniepoint still goes next to the first', await until(async()=> (await labels()).slice(0, -4).join() === 'Moniepoint 1 (₦),Moniepoint 2 (₦),Moniepoint 3 (₦),Moniepoint 4 (₦),OPay 1 (₦),Kuda 1 (₦),UBA 1 (₦),Kolomoni 1 (₦)'), (await labels()).join());
  await card(op, 'count');
  await inSettings('setCatTerminals', async()=>{ for(let i = 0; i < 3; i++) await dropTerminal(op, op.locator('.terminal-remove').last()); });
  check('other terminals are not in the transaction form', (await op.$$eval('#providerSeg button', e => e.filter(b => b.offsetParent).map(b => b.dataset.val).join())) === 'Moniepoint,Opay');

  // ---------- pending, given before today ----------
  await card(op, 'pending');
  const owe = async (p, name, amount, given, due) => { if(!(await p.isVisible('#pendingForm'))) await p.click('#pendingNewBtn'); await p.fill('#pendingName', name); await p.fill('#pendingPhone', '0803 123 4567'); await p.fill('#pendingAmount', amount); await p.fill('#pendingGiven', given); if(due) await p.fill('#pendingDue', due); await p.click('#pendingAddBtn'); };
  check('Pending opens on who owes, with the form for adding one closed', !(await op.isVisible('#pendingForm')) && await op.isVisible('#pendingNewBtn') && await op.isVisible('#pendingList'));
  await op.click('#pendingNewBtn');
  const opened = await op.evaluate(()=>{ const at = s => document.querySelector(s).getBoundingClientRect(); return { form: Math.round(at('#pendingForm').top), name: Math.round(at('#pendingName').bottom), typing: document.activeElement.id, phone: innerWidth < 900 }; });
  check('on a phone the form opens at the top, clear of the keyboard', opened.phone && opened.form >= 60 && opened.form < 130 && opened.name < 300 && opened.typing === 'pendingName', JSON.stringify(opened));
  await op.click('#pendingAddBtn');
  check('pending needs a name', /customer's name/.test(await text(op, '#pendingStatus')));
  await owe(op, 'Ada', '30000', ymd(-3), ymd(-1)); await owe(op, 'Jim', '1500', ymd(-3)); await owe(op, 'Chidi', '39800', ymd(-3));
  await owe(op, 'Amaka', '27000', ymd(-3), ymd(2)); await owe(op, 'Anita <b>', '2000', ymd(-3));
  check('pending adds up what is owed', await until(async()=> /₦100,300 owed · 5 customers/.test(await text(op, '#pendingTotal'))), await text(op, '#pendingTotal'));
  check('an overdue one comes first and says so', /Ada[\s\S]*overdue since/.test(await op.locator('#pendingList .owed-item').first().textContent()));
  check('names are shown as typed', /Anita <b>/.test(await text(op, '#pendingList')));

  check('each entry shows the date and time it was added, like the log', await op.$$eval('#pendingList .owed-item', e => e.length === 5 && e.every(x => /Added by Boss\d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]m/.test(x.textContent))), await text(op, '#pendingList'));
  // ---------- opening: the figures from the notebook ----------
  const zeros = p => p.evaluate(()=> document.querySelectorAll('#countFields input[data-key^="t:"]').forEach(i => { if(!i.value){ i.value = '0'; i.dispatchEvent(new Event('input', { bubbles: true })); } }));
  const fillCount = async (p, v) => { for(const [k, a] of Object.entries(v)) await p.fill(`#countFields input[data-key="${k}"]`, String(a)); };
  const ids = await op.$$eval('#countFields input', e => e.map(x => x.dataset.key));
  await op.fill('#countFields input[data-key="cash:0"]', '47000');
  await op.click('#addCashBoxBtn');
  check('the report is in groups, each with its own total', await op.$$eval('.count-group-head', e => e.map(x => x.textContent).slice(0, 2).join()) === 'Terminals₦0,Cash at hand₦47,000', await op.$$eval('.count-group-head', e => e.map(x => x.textContent).join()));
  check('a report opens with four cash boxes, and "+ Add 2 more" gives six, keeping what was typed', (await labels()).slice(-7).join() === 'UBA 1 (₦),Cash 1 (₦),Cash 2 (₦),Cash 3 (₦),Cash 4 (₦),Cash 5 (₦),Cash 6 (₦)' && (await op.inputValue('#countFields input[data-key="cash:0"]')) === '47,000', (await labels()).join());
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'cash-boxes.png') });
  check('both cards say the team sees what is entered', /Everyone on your team sees this list/.test(await text(op, '#pendingContent')) && await op.isVisible('.count-shared'));
  for(const [scheme, bg, fg] of [['dark', 'rgb(255, 255, 255)', 'rgb(0, 0, 0)'], ['light', 'rgb(0, 0, 0)', 'rgb(255, 255, 255)']]){
    await op.emulateMedia({ colorScheme: scheme });
    const look = () => op.$eval('#countPart button.active', e => { const c = getComputedStyle(e); return c.backgroundColor + ' / ' + c.color; });
    check(`the chosen Opening/Closing button is ${scheme === 'dark' ? 'white in dark' : 'black in day'} mode`, await until(async()=> (await look()) === bg + ' / ' + fg), await look());
    await op.locator('#countCard').screenshot({ path: path.join(OUT, `count-${scheme}.png`) });
  }
  // ✕ takes a box away and renumbers the rest, keeping their amounts; the last one stays.
  const cashNow = () => op.$$eval('#cashBoxes .cash-box', e => e.map(x => x.querySelector('label').textContent.replace(' (₦)', '') + '=' + x.querySelector('input').value).join());
  const removeCash = n => op.click(`#cashBoxes .cash-box:nth-child(${n}) .cash-box-x`);
  await removeCash(6); await removeCash(5);
  await fillCount(op, { 'cash:1': 500, 'cash:2': 1250000 });
  check('a big amount fits beside its ✕', await op.$eval('#countFields input[data-key="cash:2"]', e => e.scrollWidth <= e.clientWidth));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'cash-x-phone.png') });
  const before = await text(op, '#countTotal');
  await removeCash(2);
  check('✕ removes a cash box, renumbering the rest with their amounts', (await cashNow()) === 'Cash 1=47,000,Cash 2=1,250,000,Cash 3=', await cashNow());
  check('...and the total drops by what was in it', before === '₦1,397,800' && (await text(op, '#countTotal')) === '₦1,397,300', before + ' > ' + await text(op, '#countTotal'));
  await removeCash(3); await removeCash(2);
  check('the last cash box has no ✕', (await cashNow()) === 'Cash 1=47,000' && !(await op.isVisible('.cash-box-x')), await cashNow());
  await op.click('#addCashBoxBtn'); await op.click('#addCashBoxBtn'); await removeCash(5);
  check('more boxes can be added again', (await cashNow()) === 'Cash 1=47,000,Cash 2=,Cash 3=,Cash 4=', await cashNow());
  const book = { 'cash:0': 47000, 'cash:1': 430000, 'cash:2': 93500, 'cash:3': 7600, 't:Moniepoint': 59645, 't:Opay': 19106, [ids[3]]: 61236, [ids[4]]: 35500, [ids[1]]: 190566 };
  await fillCount(op, book);
  check('the opening total matches the notebook (terminals + cash + pending)', (await text(op, '#countTotal')) === '₦1,044,453', await text(op, '#countTotal'));
  // Money given out today, before the opening is saved, is part of it.
  await owe(op, 'Early', '2000', ymd(0));
  check('a debt dated today counts in the opening', await until(async()=> (await text(op, '#countPending')) === '₦102,300' && (await text(op, '#countTotal')) === '₦1,046,453'), await text(op, '#countTotal'));
  await twice(op, '.owed-item:has-text("Early") .owed-remove');
  check('...and goes when it is removed', await until(async()=> (await text(op, '#countTotal')) === '₦1,044,453'), await text(op, '#countTotal'));
  await twice(op, '#countSaveBtn');
  check('the opening is saved', await until(async()=> /Morning total₦1,044,453/.test(await text(op, '#countResult'))), await text(op, '#countResult'));

  check('it shows the date and time, and so does its button', /Logged by Boss · \d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]m/.test(await text(op, '#countResult')) && /^Morning\d{1,2} \w{3} \d{4} \d{1,2}:\d{2} [ap]m$/.test(await text(op, '#countPart button[data-val="opening"]')) && /^NightUsually 10 pm$/.test(await text(op, '#countPart button[data-val="closing"]')), await text(op, '#countPart'));
  const red = await op.evaluate(()=>{ const c = s => getComputedStyle(document.querySelector(s)).color; return [getComputedStyle(document.documentElement).getPropertyValue('--loss'), c('#pendingToggle > span:not(.log-caret)'), c('#pendingTotal'), c('#countResult .count-line.owed strong'), c('.owed-remove')]; });
  check('the Pending heading and totals are red', red.slice(1).every(x => x === red[4]), red.join(' '));
  check('...with the cash added up and each part shown', /Cash at hand₦578,100₦47,000 \+ ₦430,000 \+ ₦93,500 \+ ₦7,600/.test(await text(op, '#countResult')), await text(op, '#countResult'));
  await op.click('#countEditBtn');
  check('changing it brings every cash box back', await until(async()=> (await op.inputValue('#countFields input[data-key="cash:3"]')) === '7,600' && (await op.$$('#cashBoxes input')).length === 4));
  await op.click('#countPart button[data-val="closing"]');
  check('the closing starts with as many cash boxes as the opening, empty', await until(async()=> (await op.$$('#cashBoxes input')).length === 4 && (await op.inputValue('#countFields input[data-key="cash:0"]')) === ''));
  await op.click('#countPart button[data-val="opening"]');

  // ---------- a day's work ----------
  const setBox = (sel, on) => op.evaluate(([s, v]) => { const e = document.querySelector(s); if(typeof v === 'boolean') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change')); }, [sel, on]);
  await setBox('#autosaveEnabled', false); await setBox('#stampOnWithdrawal', false);
  await op.click('#typeSeg button[data-val="Withdrawal"]'); await op.fill('#amount', '20000'); await op.fill('#customerFee', '300'); await op.click('#addBtn'); // cost 100, profit 200
  await op.click('#typeSeg button[data-val="WithdrawTransfer"]');
  await op.fill('#amount', '20000'); await op.fill('#transferAmountsGrid .transfer-amount-input', '16500');
  const deducted = async () => parseFloat((await text(op, '#machineTotal')).replace(/[^\d.]/g, ''));
  await op.check('#remainingHandlingBillCheck'); await op.click('#comboBillerSeg button[data-val="Airtime/Data"]'); await op.fill('#comboBillerAmounts input', '3500');
  const cost = await deducted();
  await setBox('#stampOnWithdrawal', true);
  check('"Also apply to Withdrawals" adds stamp duty to Withdraw+Transfer', (await deducted()) === cost + 50, `${cost} -> ${await deducted()}`);
  await setBox('#stampOnWithdrawal', false);
  await op.fill('#customerFee', '500'); await op.click('#addBtn');
  const profit = 200 + 500 - cost;
  if(!(await op.isVisible('#summaryContent'))) await op.click('#summaryToggle');
  if(!(await op.isVisible('#volumeBody'))) await op.click('#perfFilters .perf-section-toggle');
  check('Money out counts the bill paid inside Withdraw+Transfer', await until(async()=> (await text(op, '#trendMoneyOut')) === '₦20,000'), await text(op, '#trendMoneyOut'));

  // Ada pays back ₦10,000, someone collects ₦5,000: neither changes the total.
  await op.click('.owed-item:has-text("Ada") .owed-some'); await op.fill('#pendingPartAmount', '40000'); await op.click('.owed-save');
  check('more than is owed is refused', /Only ₦30,000 is left/.test(await text(op, '#pendingStatus')), await text(op, '#pendingStatus'));
  await op.fill('#pendingPartAmount', '10000'); await op.click('.owed-save');
  check('a debt from before, only added today: it asks when the money was paid', /Was the ₦10,000 paid today\?/.test(await op.textContent('.owed-question')));
  await op.locator('#pendingCard').screenshot({ path: path.join(OUT, 'pending-question.png') });
  await op.click('.owed-question button:has-text("Yes, today")');
  check('a part payment leaves the rest', await until(async()=> /₦20,000[\s\S]*Paid ₦10,000 of ₦30,000/.test(await op.locator('.owed-item:has-text("Ada")').first().textContent())));
  await twice(op, '.owed-item:has-text("Jim") .owed-full'); await op.click('.owed-question button:has-text("Yes, today")');
  check('paid in full moves it to Paid back', await until(async()=> !/Jim/.test(await text(op, '#pendingList')) && /Jim/.test(await text(op, '#pendingPaid'))));
  check('...with the date and time it was paid', /Paid back \d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]mRecorded by Boss/.test(await text(op, '#pendingPaid')), await text(op, '#pendingPaid'));
  // Tapping a paid-back entry shows everyone who touched it.
  const n = v => ({ integerValue: String(v) }), map = fields => ({ mapValue: { fields } }), arr = values => ({ arrayValue: { values } }), t0 = Date.now() - 3600000;
  await emu.adminWrite(`businesses/${OWNER}/pending/history`, { name: str('Hist'), amount: n(3000), paid: n(3000), givenDay: str(ymd(0)), dueDay: { nullValue: null }, settled: { booleanValue: true }, deleted: { booleanValue: false }, loggedBy: str(STAFF),
    createdAt: { timestampValue: new Date(t0).toISOString() }, lastPaidAt: { timestampValue: new Date().toISOString() },
    payments: arr([map({ amount: n(1000), day: str(ymd(0)), by: str(STAFF), atMs: n(t0 + 60000) }), map({ amount: n(2000), day: str(ymd(0)), by: str(OWNER), atMs: n(t0 + 180000) })]),
    edits: arr([map({ by: str(OWNER), atMs: n(t0 + 120000), from: n(2500), to: n(3000), name: str('Hist'), what: str('Hist · ₦2,500 → ₦3,000') })]) });
  await op.evaluate(()=>{ document.querySelector('#pendingPaidWrap').open = true; });
  await op.click('.paid-item:has-text("Hist")');
  const hist = ()=> op.textContent('.paid-item:has-text("Hist")');
  check('tapping a paid-back entry shows who added, part paid, edited and paid in full', /Added by Helper₦2,500.*Part payment by Helper₦1,000.*Edited by BossHist · ₦2,500 → ₦3,000.*Paid in full by Boss₦2,000/.test(await hist()), await hist());
  await op.locator('#pendingCard').screenshot({ path: path.join(OUT, 'paid-history.png') });
  await op.click('.paid-item:has-text("Hist")');
  check('...and tapping again closes it', !/Part payment by/.test(await hist()));
  await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/pending/history`, { method: 'DELETE', headers: emu.ADMIN });
  await until(async()=> !/Hist/.test(await text(op, '#pendingPaid')));
  await owe(op, 'Bola', '5000', ymd(0));
  // A save arriving between the two taps redraws the list; the first tap must still count.
  await op.click('.owed-item:has-text("Chidi") .owed-full');
  const redrawn = await op.evaluateHandle(()=> document.querySelector('#pendingList .owed-item'));
  await emu.adminWrite(`businesses/${OWNER}/pending/other-phone`, { name: str('Other phone'), amount: { integerValue: '1' }, paid: { integerValue: '0' }, payments: { arrayValue: {} }, givenDay: str(ymd(0)), dueDay: { nullValue: null }, settled: { booleanValue: false }, deleted: { booleanValue: false }, loggedBy: str(STAFF), lastPaidAt: { nullValue: null } });
  await until(()=> redrawn.evaluate(e => !e.isConnected), 2500);
  check('a redraw between two taps keeps the first', /Tap again/.test(await op.textContent('.owed-item:has-text("Chidi") .owed-full')));
  await wait(3200);
  check('...and it lets go after 3 seconds', (await op.textContent('.owed-item:has-text("Chidi") .owed-full')) === 'Paid in full');
  await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/pending/other-phone`, { method: 'DELETE', headers: emu.ADMIN });
  await until(async()=> !/Other phone/.test(await text(op, '#pendingList')));
  await owe(op, 'Mistake', '700', ymd(0)); await until(()=> op.isVisible('.owed-item:has-text("Mistake")')); await twice(op, '.owed-item:has-text("Mistake") .owed-remove');
  check('the owner can remove a mistake', await until(async()=> !/Mistake/.test(await text(op, '#pendingList')) && /₦93,800 owed/.test(await text(op, '#pendingTotal'))), await text(op, '#pendingTotal'));

  // ---------- closing, by the salesperson on a computer ----------
  const sp = await open('staff@test.com', 'staff', pc);
  await card(sp, 'count'); await card(sp, 'pending');
  check('staff see pending but cannot remove one', await until(async()=> /Bola/.test(await text(sp, '#pendingList'))) && !(await sp.$('.owed-remove')));
  await sp.click('#countPart button[data-val="closing"]');
  // The boxes change while a figure is half typed (here the owner starts using another terminal): the rest of it still goes in.
  { const at = `businesses/${OWNER}/settings/shop`, now = JSON.parse((await (await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/${at}`, { headers: { Authorization: 'Bearer owner' } })).json()).fields.json.stringValue), used = more => emu.adminPatch(at, 'json', str(JSON.stringify({ ...now, providers: [...now.providers, ...more] }))), boxes = () => sp.$$eval('#countFields input', e => e.map(x => x.dataset.key).join()), had = await boxes(), cash3 = '#countFields input[data-key="cash:3"]';
    await sp.click(cash3); await sp.keyboard.type('70'); await sp.keyboard.press('ArrowLeft'); await used(['PalmPay']); check('the report follows the terminals in use', await until(async()=> (await boxes()) !== had), await boxes());
    await sp.keyboard.type('5'); check('...and a figure being typed goes on where it was', (await sp.inputValue(cash3)) === '750', await sp.inputValue(cash3)); await sp.fill(cash3, ''); await used([]); await until(async()=> (await boxes()) === had); }
  // Short by 1,000: everything adds up except the cash.
  const inTerminals = 366053, shouldHold = 1044453 + profit, cash = shouldHold - 93800 - inTerminals - 1000;
  await sp.screenshot({ path: path.join(OUT, 'count-form-pc.png'), fullPage: true });
  await fillCount(sp, { 'cash:0': cash - 5000, 'cash:3': 5000, 't:Moniepoint': 59645, 't:Opay': 19106, [ids[3]]: 61236, [ids[4]]: 35500 });
  await sp.click('#countSaveBtn');
  check('a terminal left blank is asked for by name', /^Enter Moniepoint 2 \(0 if there is none\)/.test(await text(sp, '#countStatus')), await text(sp, '#countStatus'));
  await fillCount(sp, { [ids[1]]: 190566 });
  await twice(sp, '#countSaveBtn');
  check('the closing shows what is missing', await until(async()=> (await text(sp, '.count-verdict')) === 'Short by ₦1,000'), await text(sp, '#countResult'));
  check('...and the earlier error is gone', /Night saved/.test(await text(sp, '#countStatus')), await text(sp, '#countStatus'));
  check('staff can change a saved report too', !!(await sp.$('#countEditBtn')));
  check('...and are told until when', /Can be edited until \d{1,2}:\d{2} [ap]m/.test(await text(sp, '#countResult')), await text(sp, '#countResult'));
  await sp.locator('#countCard').scrollIntoViewIfNeeded(); await sp.screenshot({ path: path.join(OUT, 'cash-pc.png'), fullPage: true });
  const boxes = await sp.evaluate(()=> ['countCard', 'pendingCard'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left, r.right, r.width]; }));
  check('on a computer both cards sit side by side inside the page', boxes.every(r => r[0] >= 0 && r[1] <= pc.width && r[2] > 250) && boxes[0][1] <= boxes[1][0], JSON.stringify(boxes));

  const row = await sp.evaluate(()=>{ const r = id => document.getElementById(id).getBoundingClientRect(); return { tops: r('countCard').top - r('entryCard').top, top: r('pendingCard').top - r('txLogCard').top, first: r('entryCard').width - r('countCard').width, widths: r('pendingCard').width - r('countCard').width }; });
  check('...in one row with the other two, a quarter each', Object.values(row).every(n => Math.abs(n) <= 2), JSON.stringify(row));

  // ---------- the owner corrects it ----------
  await op.click('#countPart button[data-val="closing"]');
  check('the owner sees the same result', await until(async()=> (await text(op, '.count-verdict')) === 'Short by ₦1,000'));
  check('...with what was really made, which staff are not told', !!(await op.$('.count-made')) && !(await sp.$('.count-made')) && !!(await sp.$('.count-verdict')));
  await op.click('#countEditBtn'); check('a report has two groups only: money added or taken out is in Settings', (await op.$$eval('.count-group-head span', e => e.map(x => x.textContent).join())) === 'Terminals,Cash at hand' && !(await op.$('#countFields input[data-key="takenOut"]')));
  await op.click('#countPart button[data-val="closing"]');
  await emu.adminPatch(`businesses/${OWNER}/counts/${ymd(0)}`, 'closing.takenOut', n(1000)); // as an older report has it
  await until(async()=> /Balanced/.test(await text(op, '.count-verdict'))); await op.click('#countEditBtn'); await twice(op, '#countSaveBtn'); await wait(600);
  check('money taken out on an older report still counts, and stays when it is edited: balanced', await until(async()=> /Balanced/.test(await text(op, '.count-verdict'))), await text(op, '#countResult'));
  check('the heading and Past counts say so', /Night: Balanced/.test(await text(op, '#countSub')) && /Balanced/.test(await text(op, '#countHistory')));
  await op.locator('#countCard').scrollIntoViewIfNeeded(); await op.screenshot({ path: path.join(OUT, 'cash-phone.png'), fullPage: true });
  await op.click('#typeSeg button[data-val="Withdrawal"]'); await op.fill('#amount', '3500'); await op.fill('#customerFee', '100'); await op.click('#addBtn');
  check('one logged after the report is pointed out', await until(async()=> /1 logged since, for the next report/.test(await text(op, '#countResult'))));
  await op.locator('#pendingCard').screenshot({ path: path.join(OUT, 'pending-phone.png') }); await sp.locator('#pendingCard').screenshot({ path: path.join(OUT, 'pending-pc.png') });
  // ---------- everyone sees the same, with no reload ----------
  check("the owner's correction shows on the staff's screen by itself", await until(async()=> /Balanced/.test(await text(sp, '.count-verdict')) && /Money taken out−₦1,000/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  // ---------- the loan repayment comes off the Night report ----------
  const loan = async (amount, from, name = 'Loan repayment', to = '') => inSettings('setCatLoan', async()=>{ await op.fill('#loanName', name); await op.fill('#loanAmount', amount); await op.fill('#loanFrom', from); await op.fill('#loanTo', to); await op.click('#loanSaveBtn'); await until(async()=> /✓/.test(await text(op, '#loanDesc'))); });
  await inSettings('setCatLoan', async()=>{ await op.fill('#loanAmount', '500'); await op.click('#loanSaveBtn');
    check('the deduction needs a name', /Enter a name/.test(await text(op, '#loanStatus')), await text(op, '#loanStatus')); await op.locator('#setCatLoan').screenshot({ path: path.join(OUT, 'deductions.png') }); });
  await loan('500', ymd(0));
  check('a saved Night takes off the loan repayment, for staff too', await until(async()=> /^In profit[\s\S]*Loan repayment−₦500[\s\S]*Should have/.test(await text(sp, '#countResult')) && /Over by \+₦500/.test(await text(op, '#countResult'))), await text(sp, '#countResult'));
  check('...shown in red', await sp.evaluate(()=>{ const s = getComputedStyle(document.querySelector('#countResult .count-line.minus strong')).color, p = getComputedStyle(document.querySelector('#countResult .count-line.owed strong')).color; return s === p; }));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'loan-night.png') });
  await sp.evaluate(()=>{ document.querySelectorAll('[data-theme]').forEach(e => { e.dataset.was = e.getAttribute('data-theme'); e.setAttribute('data-theme', 'night'); }); }); await sp.locator('#countCard').screenshot({ path: path.join(OUT, 'deduction-dark.png') }); await sp.evaluate(()=> document.querySelectorAll('[data-was]').forEach(e => { e.setAttribute('data-theme', e.dataset.was); delete e.dataset.was; }));
  const byline = p => p.evaluate(()=> getComputedStyle(document.querySelector('#countResult .logged-by')).textAlign);
  check('Logged by is centred on a phone, not on a computer', await byline(op) === 'center' && await byline(sp) !== 'center', await byline(op) + ' ' + await byline(sp));
  check('over is green, and the deduction has its own colour', await sp.evaluate(()=>{ const c = q => getComputedStyle(document.querySelector(q)).color, p = document.createElement('i'); p.style.color = 'var(--profit)'; document.body.append(p); const green = getComputedStyle(p).color; p.remove(); return c('#countResult .count-verdict') === green && c('#countResult .count-line.minus span') === 'rgb(133, 112, 50)'; }));
  await op.click('#filterToggle'); await op.click('#settingsToggle');
  check('saving Deductions returns to the list, with what is set on its row', !(await op.isVisible('#setCatLoanBody')) && /^(Saved ✓ )?₦500 daily$/.test(await text(op, '#loanDesc')), await text(op, '#loanDesc'));
  const bar = await op.evaluate(()=>{ const row = document.querySelector('.settings-topbar .top-right'); row.scrollLeft = 0; const aa = document.querySelector('#textSizeToggle').getBoundingClientRect().left; row.scrollLeft = 9999; const r = q => document.querySelector(q).getBoundingClientRect(), b = r('#settingsBackBtn'), t = r('.settings-topbar .calc-topbar-title'), p = r('.settings-topbar'); const o = r('#signOutBtn'), s = document.querySelector('#signOutBtn'); return [b.left - o.right - 8, Math.abs(b.top - o.top) + p.right - b.right, Math.abs((t.left + t.right) / 2 - (p.left + p.right) / 2), b.top > 60 ? 9 : 0, t.top - o.bottom, document.elementFromPoint((o.left + o.right) / 2, (o.top + o.bottom) / 2) === s ? 1 : 0, Math.abs(aa - p.left), Math.abs(o.height - b.height)].map(Math.round); });
  check('there is no Done button: Back is the one way out', !(await op.$('#settingsDoneBtn')));
  check('in Settings the icons are in one row that slides from Aa to Sign out, up to the back arrow, the title centred below', bar[0] === 0 && bar[1] === 0 && bar[2] <= 1 && bar[3] <= 1 && bar[4] >= 0 && bar[5] === 1 && bar[6] <= 1 && bar[7] === 0, bar.join());
  await op.screenshot({ path: path.join(OUT, 'settings-phone.png'), fullPage: true });
  await op.click('#setCatLoan .settings-row');
  const canSave = () => op.isEnabled('#loanSaveBtn');
  check('the same thing cannot be saved twice', !(await canSave()));
  await op.fill('#loanAmount', '501'); const changed = await canSave(); await op.fill('#loanAmount', '500');
  check('...only once something is changed', changed && !(await canSave()));
  await op.fill('#loanName', 'Loan'); check('...such as the name', await canSave()); await op.fill('#loanName', 'Loan repayment');
  await leaveSettings(op); await until(async()=> !(await op.isVisible('#sideDrawer'))); await wait(300);
  await sp.click('#countPart button[data-val="closing"]');
  await loan('500', ymd(0), 'Ajo <b>');
  check('the owner can call it anything', await until(async()=> /Ajo <b>−₦500/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  await loan('500', ymd(0));
  await inSettings('setCatLoan', async()=>{ await op.fill('#loanTo', ymd(-1)); await op.click('#loanSaveBtn');
    check('it cannot end before it starts', /end date can't be before/.test(await text(op, '#loanStatus')), await text(op, '#loanStatus')); });
  await loan('500', ymd(-3), 'Loan repayment', ymd(-1));
  check('after its end date it is no longer deducted', await until(async()=> /Balanced/.test(await text(sp, '.count-verdict')) && !/Loan/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  await loan('500', ymd(-3), 'Loan repayment', ymd(0));
  check('...but it still is on the last night', await until(async()=> /Loan repayment−₦500/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  await inSettings('setCatLoan', async()=>{
    const g = await op.evaluate(()=> ['loanName', 'loanAmount', 'loanFrom', 'loanTo', 'loanSaveBtn', 'loanPart'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left, r.right, r.top, r.height].map(Math.round); }));
    const [nm, am, fr, to, sv, pt] = g, near = (a, b) => Math.abs(a - b) <= 1;
    check('every row ends at the same edge, and the reports and Save fill the width', [am, fr, to, sv, pt].every(x => near(x[1], nm[1])) && near(sv[0], pt[0]) && [am, fr, to].every(x => near(x[3], nm[3])), JSON.stringify(g));
    await op.locator('#setCatLoan').screenshot({ path: path.join(OUT, 'deductions.png') }); });
  // Not everyone's leaves at night. Afternoon was skipped here, so it comes off the next one saved.
  await inSettings('setCatLoan', async()=>{ await op.click('#loanPart button[data-val="afternoon"]'); await op.click('#loanSaveBtn'); });
  check('chosen for a report that was skipped, it comes off the next one', await until(async()=> /Loan repayment−₦500/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  await inSettings('setCatLoan', async()=>{ await op.click('#loanPart button[data-val="opening"]'); await op.click('#loanSaveBtn'); });
  check('chosen for Morning, it does not come off Night', await until(async()=> /Balanced/.test(await text(sp, '.count-verdict')) && !/Loan/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  await inSettings('setCatLoan', async()=>{ await op.click('#loanPart button[data-val="closing"]'); await op.click('#loanSaveBtn'); });
  check('...and back to Night, it does', await until(async()=> /Loan repayment−₦500/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  await loan('700', ymd(1));
  check('a change from tomorrow leaves tonight alone', await until(async()=> /Loan repayment−₦500/.test(await text(op, '#countResult'))) && !/₦700/.test(await text(op, '#countResult')), await text(op, '#countResult'));
  await loan('0', ymd(0));
  check('set to 0 it is gone', await until(async()=> /Balanced/.test(await text(sp, '.count-verdict')) && !/Loan/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  await owe(sp, 'Bisi', '4000', ymd(0));
  check('a customer added by staff shows for the owner by itself', await until(async()=> /Bisi₦4,000[\s\S]*Added by Helper\d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]m/.test(await text(op, '#pendingList'))), await text(op, '#pendingList'));
  await sp.click('.owed-item:has-text("Bisi") .owed-some'); await sp.fill('#pendingPartAmount', '1500'); await sp.click('.owed-save');
  check('...so does a part payment staff record', await until(async()=> /Paid ₦1,500 of ₦4,000 · \d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]m/.test(await text(op, '#pendingList'))), await text(op, '#pendingList'));
  await twice(op, '.owed-item:has-text("Bisi") .owed-remove');
  check('...and when the owner removes it, it goes from the staff\'s screen too', await until(async()=> !/Bisi/.test(await text(sp, '#pendingList'))), await text(sp, '#pendingList'));
  // ---------- Activity says who logged what ----------
  check('a corrected report keeps who logged it first', /Logged by Helper[\s\S]*Edited by Boss/.test(await text(op, '#countResult')), await text(op, '#countResult'));
  await op.click('#filterToggle'); await op.click('#activityToggle');
  const acts = async () => (await op.$$eval('#activityList .activity-item', e => e.map(x => x.textContent.replace(/\s+/g, ' ')))).join(' | ');
  const seen = await acts();
  check('Activity says who logged the opening', /Boss logged a daily report ?Morning · [^|]*₦1,044,453/.test(seen), seen);
  check('...and the closing, and who changed it', /Helper logged a daily report ?Night · [^|]*Balanced/.test(seen) && /Boss edited a daily report ?Night/.test(seen));
  check('...who added a pending payment', /Boss added a pending payment ?Bola · ₦5,000/.test(seen));
  check('...and who recorded one paid back', /Boss recorded a payment from a pending customer ?Ada paid ₦10,000/.test(seen) && /Jim paid ₦1,500 · nothing left to pay/.test(seen));
  check('...and the transactions, with who logged them', /(Boss|Helper) logged a transaction ?[^|]*₦/.test(seen), seen);
  check('...and settings changes', /Boss changed the settings ?[^|]*Terminal/.test(seen), seen);
  await op.screenshot({ path: path.join(OUT, 'activity-phone.png') });
  const chip = () => op.evaluate(()=>{ const c = getComputedStyle(document.querySelector('#activityKind button.active')); return c.backgroundColor + ' ' + c.color; });
  const themeWas = await op.evaluate(()=> document.documentElement.getAttribute('data-theme') || document.body.getAttribute('data-theme'));
  const paint = async t => { await op.evaluate(t => (document.documentElement.hasAttribute('data-theme') ? document.documentElement : document.body).setAttribute('data-theme', t), t); await wait(400); return chip(); };
  const dayChip = await paint('day'), nightChip = await paint('night');
  await op.screenshot({ path: path.join(OUT, 'activity-phone-dark.png') });
  await paint(themeWas);
  check('chosen buttons are black by day and white in the dark', dayChip === 'rgb(0, 0, 0) rgb(255, 255, 255)' && nightChip === 'rgb(255, 255, 255) rgb(0, 0, 0)', dayChip + ' / ' + nightChip);
  await op.click('#activityKind button[data-val="pending"]');
  check('it can show only pending payments', /pending payment/.test(await acts()) && !/daily report|signed in|transaction|settings/.test(await acts()), await acts());
  await op.click('#activityKind button[data-val="team"]');
  check('...or only team and settings', /changed the settings/.test(await acts()) && !/pending payment|daily report|logged a transaction/.test(await acts()), await acts());
  await op.click('#activityKind button[data-val="all"]');
  await owe(sp, 'Tunde', '900', ymd(0));
  check('...by itself when staff add one', await until(async()=> /Helper added a pending payment ?Tunde · ₦900/.test(await acts())), await acts());
  await op.click('#activityBackBtn'); await until(()=> op.isVisible('#sideDrawer')); await op.keyboard.press('Escape'); await until(async()=> !(await op.isVisible('#sideDrawer'))); await wait(300);
  // ---------- the owner edits an entry ----------
  await op.click('.owed-item:has-text("Tunde") .owed-edit');
  check('Edit opens with what was entered', (await op.inputValue('#pendingEditName')) === 'Tunde' && (await op.inputValue('#pendingEditAmount')) === '900' && (await op.inputValue('#pendingEditGiven')) === ymd(0));
  check('the buttons of an entry fit on one line', await op.evaluate(()=> new Set([...document.querySelector('.owed-actions').children].map(b => b.offsetTop)).size === 1));
  await op.locator('#pendingCard').screenshot({ path: path.join(OUT, 'pending-edit-phone.png') });
  await op.fill('#pendingEditAmount', '1250');
  await op.evaluate(()=>{ const i = document.getElementById('pendingEditName'); i.focus(); i.setSelectionRange(1, 3); });
  await owe(sp, 'Zed', '100', ymd(0)); await until(async()=> /Zed/.test(await text(op, '#pendingList')));
  check('...and the cursor stays where it was when a teammate adds one', await op.evaluate(()=>{ const i = document.activeElement; return i.id === 'pendingEditName' && i.selectionStart === 1 && i.selectionEnd === 3; }));
  check('...and keeps what is typed when a teammate adds one', (await op.inputValue('#pendingEditAmount')) === '1,250');
  await twice(op, '.owed-item:has-text("Zed") .owed-remove'); await until(async()=> !/Zed/.test(await text(op, '#pendingList')));
  await op.fill('#pendingEditName', 'Tunde B'); await op.click('.owed-edit-save'); await op.click('.owed-question button:has-text("No, correcting it")');
  check('the new amount shows for everyone, with who edited it', await until(async()=> /Tunde B₦1,250[\s\S]*Edited by Boss/.test(await text(sp, '#pendingList'))), await text(sp, '#pendingList'));
  await sp.click('.owed-item:has-text("Tunde B") .owed-edit'); await sp.fill('#pendingEditAmount', '1300'); await sp.click('.owed-edit-save'); await sp.click('.owed-question button:has-text("No, correcting it")');
  check('staff can edit an entry too, and the owner sees who did', await until(async()=> /Tunde B₦1,300[\s\S]*Edited by Helper/.test(await text(op, '#pendingList'))), await text(sp, '#pendingStatus') + await text(op, '#pendingList'));
  await op.click('.owed-item:has-text("Ada") .owed-edit'); await op.fill('#pendingEditAmount', '9000'); await op.click('.owed-edit-save');
  check("it can't go below what is already paid", /₦10,000 is already paid back/.test(await text(op, '#pendingStatus')), await text(op, '#pendingStatus'));
  await op.click('.owed-item:has-text("Ada") .owed-edit');
  await op.click('#filterToggle'); await op.click('#activityToggle');
  check('Activity says what was edited, and what was removed', await until(async()=>{ const t = await acts(); return /Boss edited a pending payment ?Tunde renamed Tunde B · ₦900 → ₦1,250/.test(t) && /Boss removed a pending payment ?Zed · ₦100 owed/.test(t) && /Helper added a pending payment ?Zed · ₦100/.test(t) && /Helper added a pending payment ?Tunde · ₦900/.test(t); }), await acts());
  await op.click('#activityBackBtn'); await until(()=> op.isVisible('#sideDrawer')); await op.keyboard.press('Escape'); await until(async()=> !(await op.isVisible('#sideDrawer'))); await wait(300);
  await twice(op, '.owed-item:has-text("Tunde") .owed-remove'); await until(async()=> !/Tunde/.test(await text(op, '#pendingList')));
  await sp.click('#countEditBtn'); await sp.fill('#countFields input[data-key="t:Opay"]', '19000'); await twice(sp, '#countSaveBtn');
  check('staff can correct a report; the owner sees the change and who logged it first', await until(async()=> /OPay 1₦19,000[\s\S]*Logged by Helper[\s\S]*Edited by Helper/.test(await text(op, '#countResult'))), await text(sp, '#countStatus') + await text(op, '#countResult'));
  await op.click('#filterToggle'); await op.click('#activityToggle');
  check("...and staff's edits are in Activity with the old and new figures", await until(async()=>{ const t = await acts(); return /Helper edited a daily report ?Night · [^|]*₦[\d,.]+ → ₦/.test(t) && /Helper edited a pending payment ?Tunde B · ₦1,250 → ₦1,300/.test(t) && /Boss edited a daily report/.test(t); }), await acts());
  await op.click('#activityBackBtn'); await until(()=> op.isVisible('#sideDrawer')); await op.keyboard.press('Escape'); await until(async()=> !(await op.isVisible('#sideDrawer'))); await wait(300);
  const spills = p => p.evaluate(()=> [...document.querySelectorAll('.cash-card input, .cash-card button')].filter(e => e.offsetParent).filter(e => { const r = e.getBoundingClientRect(), c = e.closest('.cash-card').getBoundingClientRect(); return r.left < c.left || r.right > c.right; }).map(e => e.id || e.className));
  for(const [name, p] of [['phone', op], ['computer', sp]]){ const out = await spills(p); check(`every box stays inside its card on a ${name}`, out.length === 0, out.join()); }

  // ---------- tomorrow's opening starts empty ----------
  await emu.adminWrite(`businesses/${OWNER}/counts/${ymd(-1)}`, { day: str(ymd(-1)), closing: { mapValue: { fields: { cash: { integerValue: '777' }, by: str(OWNER), atMs: { integerValue: '1' }, pending: { integerValue: '0' }, openingPending: { integerValue: '0' }, profit: { integerValue: '0' }, txCount: { integerValue: '0' }, terminals: { arrayValue: { values: [{ mapValue: { fields: { id: str('Opay'), name: str('OPay'), amount: { integerValue: '888' } } } }] } } } } }, opening: { mapValue: { fields: { cash: { integerValue: '1665' }, by: str(OWNER), atMs: { integerValue: '1' }, terminals: { arrayValue: {} } } } } });
  await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/counts/${ymd(0)}`, { method: 'DELETE', headers: emu.ADMIN });
  await op.click('#countPart button[data-val="opening"]');
  const boxesNow = p => p.$$eval('#countFields input', l => l.map(i => i.value).join('|'));
  check('nothing is filled in for them, though a Night report is there', await until(async()=> /^\|+$/.test(await boxesNow(op))) && !/Filled in/.test(await text(op, '#countHint')), await boxesNow(op) + await text(op, '#countHint'));
  // A page that reloads halfway keeps what was typed, and says it is theirs and not saved.
  await op.fill('#countFields input[data-key="cash:0"]', '4321'); await op.fill('#countFields input[data-key="t:Opay"]', '888'); await op.locator('#countCard').screenshot({ path: 'out/report-typed.png' });
  await op.reload(); await until(()=> op.isVisible('#appWrap')); await card(op, 'count'); await op.click('#countPart button[data-val="opening"]');
  check('what was typed is still there after a reload', await until(async()=> (await op.inputValue('#countFields input[data-key="cash:0"]')) === '4,321' && (await op.inputValue('#countFields input[data-key="t:Opay"]')) === '888'), await boxesNow(op));
  check('...and it says so', /^These are the figures you typed earlier\. Morning is not saved yet/.test(await text(op, '#countHint')), await text(op, '#countHint')); await op.locator('#countCard').screenshot({ path: 'out/report-kept.png' });
  check('pulling the page down does not reload it', await op.evaluate(()=> getComputedStyle(document.documentElement).overscrollBehaviorY === 'contain'));
  await op.fill('#countFields input[data-key="cash:0"]', '');

  // Started in the middle of the day: what was logged before the opening is already in its figures.
  check('an opening after some transactions asks for what is there now', /3 transactions are already logged today/.test(await text(op, '#countHint')), await text(op, '#countHint'));
  await op.fill('#countFields input[data-key="cash:0"]', ''); await until(async()=>{ await op.click('#countSaveBtn'); return /^Enter /.test(await text(op, '#countStatus')); }); // (just reloaded: the transactions may still be coming)
  check('saving asks for every terminal and the cash still blank', /^Enter Moniepoint 1, Moniepoint 2, Kuda 1, UBA 1 and cash at hand \(0 if there is none\)\.$/.test(await text(op, '#countStatus')), await text(op, '#countStatus'));
  check('...and goes to the first one', await op.evaluate(()=> document.activeElement.dataset.key === 't:Moniepoint'));
  await op.fill('#countFields input[data-key="cash:0"]', '777'); await zeros(op); await wait(400);
  await twice(op, '#countSaveBtn');
  check('...and includes everything owed', await until(async()=> /Pending₦93,800Morning total₦95,465/.test(await text(op, '#countResult'))), await text(op, '#countResult'));
  const report = async (part, v) => { await op.click(`#countPart button[data-val="${part}"]`); await fillCount(op, v); await zeros(op); await wait(400); await twice(op, '#countSaveBtn'); }; // (the button ignores a tap too soon after the last one)
  const fix = async v => { await op.click('.owed-item:has-text("Bola") .owed-edit'); await op.fill('#pendingEditAmount', v); await op.click('.owed-edit-save'); await op.click('.owed-question button:has-text("No, correcting it")'); };
  await fix('4000');
  await owe(op, 'Written Again', '700', ymd(-3));
  await until(async()=> /₦93,500 owed/.test(await text(op, '#pendingTotal'))); await wait(300);
  check('a debt corrected or written down again later leaves the saved Morning as it was', /₦93,500 owed/.test(await text(op, '#pendingTotal')) && /Pending₦93,800Morning total₦95,465/.test(await text(op, '#countResult')), await text(op, '#pendingTotal') + await text(op, '#countResult'));
  await report('afternoon', { 'cash:0': 677, 't:Opay': 888 });
  check('the Afternoon is compared with the Morning', await until(async()=> (await text(op, '.count-verdict')) === 'Short by ₦100' && /Morning total₦95,465Pending corrected−₦300Profit since Morning₦0Should have₦95,165Counted₦95,065/.test(await text(op, '#countResult'))), await text(op, '#countStatus') + await text(op, '#countResult'));
  await op.click('#typeSeg button[data-val="Withdrawal"]'); await op.fill('#amount', '20000'); await op.fill('#customerFee', '300'); await op.click('#addBtn'); // profit 200
  await until(async()=> /4 transactions/.test(await text(op, '#logCount')));
  await op.click('#countPart button[data-val="evening"]'); await op.click('#addCashBoxBtn');
  await report('evening', { 'cash:0': 877, 'cash:1': 0, 'cash:2': 0, 'cash:3': 0, 'cash:4': 0, 't:Opay': 888 });
  check('the Evening is compared with the Afternoon', await until(async()=> /^Balanced/.test(await text(op, '.count-verdict')) && /Afternoon total₦95,065Profit since Afternoon₦200/.test(await text(op, '#countResult'))), await text(op, '#countStatus') + await text(op, '#countResult'));
  check('under it, what was made between the two totals, and so far today', (await text(op, '.count-made')) === 'Total profit made ₦200Afternoon to Evening · Whole day ₦100', await text(op, '.count-made'));
  check('...the whole day in the same green', await op.evaluate(()=> getComputedStyle(document.querySelector('.count-made small b')).color === getComputedStyle(document.querySelector('.count-made strong')).color));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'profit-made.png') });
  await op.click('#countPart button[data-val="closing"]'); await wait(200);
  check('a report opens with as many cash boxes as the one before used, when that was more than four', (await op.$$('#cashBoxes input')).length === 5 && await op.$$eval('#cashBoxes input', e => e.every(i => !i.value)), String((await op.$$('#cashBoxes input')).length));
  await op.click('#countPart button[data-val="evening"]'); await op.click('#countEditBtn'); await wait(200);
  check('...and editing that one shows all five', (await op.$$('#cashBoxes input')).length === 5, String((await op.$$('#cashBoxes input')).length));
  await report('closing', { 'cash:0': 877, 't:Opay': 888 });
  check('the Night is compared with the Evening, and says how the whole day went', await until(async()=> /^Balanced/.test(await text(op, '.count-verdict')) && /Evening total₦95,265Profit since Evening₦0[\s\S]*Whole dayShort by ₦100/.test(await text(op, '#countResult'))), await text(op, '#countStatus') + await text(op, '#countResult'));
  check('Past reports list all four with who logged them and when', /MorningLogged by (?:Boss|Helper)\d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]m₦95,465AfternoonLogged by (?:Boss|Helper)\d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]m₦95,065Short by ₦100EveningLogged by (?:Boss|Helper)\d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]m₦95,265Balanced ✓NightLogged by (?:Boss|Helper)\d{1,2} \w{3} \d{4} · \d{1,2}:\d{2} [ap]m₦95,265Balanced/.test(await text(op, '#countHistory')), await text(op, '#countHistory'));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'reports-phone.png') });
  const offeredOn = async part =>{ await sp.evaluate(v => document.querySelector(`#countPart button[data-val="${v}"]`).click(), part); await wait(200); return !!(await sp.$('#handoverBtn')); };
  await until(()=> sp.evaluate(()=> /Balanced|Night|Short/.test(document.querySelector('#countHistory').textContent)));
  const offers = [await offeredOn('opening'), await offeredOn('afternoon'), await offeredOn('evening'), await offeredOn('closing')];
  check('taking over is offered on the latest report only, not on the ones before it', offers.join() === 'false,false,false,true', offers.join());
  await fix('5000'); await wait(450); await twice(op, '.owed-item:has-text("Written Again") .owed-remove'); await until(async()=> /₦93,800 owed/.test(await text(op, '#pendingTotal')));
  // The day can start with the Afternoon; an earlier report can't be added after it.
  await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/counts/${ymd(0)}`, { method: 'DELETE', headers: emu.ADMIN });
  await until(async()=> /Not started today/.test(await text(op, '#countSub')));
  await report('afternoon', { 'cash:0': 50 });
  check('a day can start with the Afternoon', await until(async()=> /Afternoon total₦93,850/.test(await text(op, '#countResult'))) && !(await op.$('.count-verdict')), await text(op, '#countStatus') + await text(op, '#countResult'));
  await op.click('#countPart button[data-val="opening"]');
  check('...and then the Morning can no longer be added', (await op.isDisabled('#countSaveBtn')) && /Afternoon is already saved/.test(await text(op, '#countHint')), await text(op, '#countHint'));
  // ---------- a handover ----------
  check('whoever saved the last report is not asked to take over', !(await op.$('#handoverBtn')));
  check('someone else is offered to take over', await until(async()=> /Boss saved Afternoon at .*Taking over\?/.test(await text(sp, '#countHandover'))), await text(sp, '#countHandover'));
  await sp.click('#countPart button[data-val="closing"]');
  await sp.evaluate(()=>{ document.querySelector('#countHistoryWrap').open = true; });
  await sp.click('#countHistory .past-report[data-part="afternoon"] >> nth=0');
  check('tapping it in Past reports opens it in full, with taking over right under it', await until(()=> sp.evaluate(()=> /Afternoon total/.test(document.querySelector('#countResult').textContent) && document.querySelector('#countResult').nextElementSibling.contains(document.querySelector('#handoverBtn')))), await text(sp, '#countResult'));
  await sp.locator('#countCard').screenshot({ path: path.join(OUT, 'handover-offer.png') });
  await sp.click('#handoverBtn');
  check('...counting again from blank boxes', /Taking over from Boss/.test(await text(sp, '#countHint')) && await sp.evaluate(()=> [...document.querySelectorAll('#countFields input')].every(i => !i.value) && !document.querySelector('#countFields input[data-key="takenOut"]')), await text(sp, '#countHint'));
  await sp.click('#handoverCancelBtn');
  check('...or can go back', !!(await sp.$('#handoverBtn')) && /Edit Afternoon report/.test(await text(sp, '#countResult')));
  await sp.click('#handoverBtn'); await fillCount(sp, { 'cash:0': 550 }); await zeros(sp); await wait(400); await twice(sp, '#countSaveBtn');
  await op.click('#countPart button[data-val="afternoon"]');
  check('the owner sees both counts and the difference', await until(async()=> /Logged by Boss[\s\S]*Handover\+₦500 more than handed overAfternoon total \(Boss\)₦93,850Helper opened with₦94,350[\s\S]*Cash at hand₦550\+₦500[\s\S]*Taken over by Helper/.test(await text(op, '#countResult'))), await text(sp, '#countStatus') + await text(op, '#countResult'));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'handover-phone.png') });
  check('a handover is not offered twice', !(await sp.$('#handoverBtn')) && !(await op.$('#handoverBtn')));
  await sp.click('#countPart button[data-val="evening"]'); await fillCount(sp, { 'cash:0': 450 }); await zeros(sp); await wait(400); await twice(sp, '#countSaveBtn');
  check('the next report is measured from the handover', await until(async()=> (await text(sp, '#countResult .count-verdict')) === 'Short by ₦100' && /Afternoon handover total₦94,350/.test(await text(sp, '#countResult'))), await text(sp, '#countResult'));
  check('Past reports say who logged and who took over', await until(async()=> /AfternoonLogged by Boss[\s\S]*Afternoon handoverTaken over by Helper[\s\S]*EveningLogged by Helper/.test(await text(op, '#countHistory'))), await text(op, '#countHistory'));
  await op.evaluate(()=>{ document.querySelector('#countHistoryWrap').open = true; }); await op.locator('#countHistoryWrap').screenshot({ path: path.join(OUT, 'past-reports.png') });
  await op.click('#filterToggle'); await op.click('#activityToggle');
  check('Activity says who took over', await until(async()=> /Helper took over ?Afternoon handover · [^|]*₦94,350 · \+₦500 more than handed over/.test(await acts())), await acts());
  await op.click('#activityBackBtn'); await until(()=> op.isVisible('#sideDrawer')); await op.keyboard.press('Escape'); await until(async()=> !(await op.isVisible('#sideDrawer'))); await wait(300);
  // Overnight: the Morning is the handover when someone else saved the last report.
  await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/counts/${ymd(0)}`, { method: 'DELETE', headers: emu.ADMIN });
  await until(async()=> /Not started today/.test(await text(sp, '#countSub')));
  await sp.click('#countHistory .past-report[data-part="closing"] >> nth=0');
  check('last night\'s report can be taken over the next morning', await until(async()=> (await sp.inputValue('#countDay')) !== ymd(0) && !!(await sp.$('#handoverBtn'))), await sp.inputValue('#countDay'));
  await sp.click('#handoverBtn');
  check('...which opens today\'s Morning', (await sp.inputValue('#countDay')) === ymd(0) && /Morning/.test(await text(sp, '#countPart .active')), await text(sp, '#countPart .active'));
  check("the next morning is counted from blank when someone else closed", /Taking over from Boss, who saved Night/.test(await text(sp, '#countHint')) && (await sp.inputValue('#countFields input[data-key="cash:0"]')) === '', await text(sp, '#countHint'));
  await fillCount(sp, { 'cash:0': 700, 't:Opay': 888 }); await zeros(sp); await wait(400); await twice(sp, '#countSaveBtn');
  check('...and compared with what they left', await until(async()=> /(more|less) than handed over[\s\S]*Night, .* total \(Boss\)₦1,665[\s\S]*Helper opened with/.test(await text(sp, '#countResult'))), await text(sp, '#countStatus') + await text(sp, '#countResult'));
  // ---------- what the next person is told ----------
  const less = by => emu.adminWrite(`businesses/${OWNER}/counts/${ymd(0)}`, { day: str(ymd(0)), opening: { mapValue: { fields: { cash: { integerValue: '1600' }, by: str(by), atMs: { integerValue: String(Date.now() - 3600000) }, pending: { integerValue: '0' }, terminals: { arrayValue: {} },
    from: { mapValue: { fields: { day: str(ymd(-1)), part: str('evening'), by: str(STAFF), total: { integerValue: '6670' }, profit: { integerValue: '0' } } } } } } } });
  await less(OWNER);
  await op.click('#countPart button[data-val="opening"]');
  check('whoever saved the report can leave a note for the next person', await until(()=> op.isVisible('#handNoteBtn')) && !(await op.$('.hand-brief')) && !(await sp.$('#handNoteBtn')));
  await op.click('#handNoteBtn');
  check('...in Ask Ledger, which asks what to say', await until(async()=> /What should I tell the next person\?/.test(await text(op, '#askLog'))), await text(op, '#askLog').catch(String));
  await op.fill('#askBox', ''); await op.type('#askBox', 'a customer sent 5100 and has not collected'); await op.click('#askForm button[type="submit"]');
  check('...and keeps it', await until(async()=> /Kept\. I will tell the next person\.“A customer sent ₦5,100 and has not collected their cash yet\.”/.test(await text(op, '#askLog'))), await text(op, '#askLog'));
  await op.locator('#askLog').screenshot({ path: path.join(OUT, 'note-left.png') });
  await sp.click('#countPart button[data-val="afternoon"]');
  const toldBrief = /₦[\d,]+ was missing when Boss counted for the Morning report\.Boss counted ₦[\d,]+\. It should have been ₦[\d,]+\.[\s\S]*before you took over[\s\S]*Boss's note \(\d{1,2}:\d{2} [ap]m\):“A customer sent ₦5,100 and has not collected their cash yet\.”/;
  check('the next person is told of the shortage and the note, over the report they are to count', await until(async()=> toldBrief.test(await text(sp, '#countHandover .hand-brief'))), await text(sp, '#countHandover'));
  await sp.locator('#countCard').screenshot({ path: path.join(OUT, 'brief-report.png') });
  check('...it speaks first about it, above Log a Transaction', await until(async()=> /Boss/.test(await text(sp, '#mindText')) && await sp.isVisible('#mindCard')), await text(sp, '#mindText'));
  await sp.screenshot({ path: path.join(OUT, 'brief-corner.png') });
  await sp.click('#mindBtn');
  check('...and in Ask Ledger, once', await until(async()=> toldBrief.test(await text(sp, '#askLog'))) && (await sp.$$('#askLog .ask-it')).length === 1, await text(sp, '#askLog'));
  await sp.screenshot({ path: path.join(OUT, 'brief-chat.png') });
  await sp.click('#askLog [data-ask="Got it"]');
  check('Got it puts it away', await until(async()=> /Good, Helper/.test(await text(sp, '#askLog'))) && await until(async()=> !(await sp.$('.hand-brief'))));
  await sp.fill('#askBox', 'now leave a note for the next staff that the gate key is with the guard'); await sp.click('#askForm button[type="submit"]');
  check('staff leave one by asking for it', await until(async()=> /I will tell the next person\.“The gate key is with the guard\.”/.test(await text(sp, '#askLog'))), await text(sp, '#askLog'));
  await sp.click('#sheetClose'); await until(async()=> !(await sp.isVisible('#sheet'))); await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet'))); await wait(400);
  await op.click('#countPart button[data-val="afternoon"]');
  check('...and the owner sees it too, with who left it', await until(async()=> /Helper left you a note\.Helper's note \(.*\):“The gate key is with the guard\.”/.test(await text(op, '.hand-brief'))), await text(op, '#countHandover'));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'brief-phone.png') });
  // ---------- calculations: on every device, and taken out on every device ----------
  { const other = await open('owner@test.com', 'owner', pc), log = p => p.locator('.ask-it').last(), ask = async (p, q, want) =>{ await p.fill('#askBox', q); await p.click('#askForm button[type="submit"]'); return until(async()=> want.test(await log(p).innerText().catch(()=> ''))); }, seen = async p => (await log(p).innerText().catch(()=> '')).replace(/\s+/g, ' ');
    await op.click('#mindBtn'); await until(()=> op.isVisible('#askForm')); await ask(op, '500,000-45,000', /455,000/); await ask(op, '20,000 + 5,000', /25,000/); await ask(op, '7,000 x 3', /21,000/);
    await wait(1500); await other.click('#mindBtn'); await until(()=> other.isVisible('#askForm'));
    check('calculations made on the phone are on the computer', await ask(other, 'show my calculations', /455,000[\s\S]*25,000[\s\S]*21,000/), await seen(other)); await other.screenshot({ path: path.join(OUT, 'calc-pc.png') });
    await ask(op, 'show my calculations', /455,000[\s\S]*21,000/); await op.screenshot({ path: path.join(OUT, 'calc-list.png') });
    await log(op).locator('[data-pad]').first().click(); check('one tap on × only asks', /Remove/.test(await seen(op)) && /455,000/.test(await seen(op)), await seen(op)); await op.screenshot({ path: path.join(OUT, 'calc-remove.png') });
    await wait(450); await log(op).locator('[data-pad]').first().click(); check('the second takes it out', await until(async()=> !/455,000/.test(await seen(op)) && /25,000/.test(await seen(op))), await seen(op));
    check('...and out of the list open on the computer', await until(async()=> !/455,000/.test(await seen(other)) && /25,000/.test(await seen(other))), await seen(other));
    await other.context().setOffline(true); await ask(other, 'remove the last calculation', /Removed/); await ask(op, '8,000 + 1', /8,001/); await other.context().setOffline(false);
    check('removed with no internet: gone from the phone once it is back', await until(async()=>{ await ask(op, 'show my calculations', /8,001/); return !/21,000/.test(await seen(op)) && /25,000/.test(await seen(op)); }, 30000), await seen(op));
    check('...and what the phone added meanwhile is not lost', await until(async()=>{ await ask(other, 'show my calculations', /calculation/); return /25,000[\s\S]*8,001/.test(await seen(other)) && !/21,000/.test(await seen(other)); }, 30000), await seen(other));
    await ask(op, 'clear my calculations', /cleared/); check('clearing them clears both', await until(async()=>{ await ask(other, 'show my calculations', /calculat/); return /haven't calculated/.test(await seen(other)); }, 20000), await seen(other));
    await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet'))); await other.context().close(); }
  // ---------- the mind: several things at once, what is still open, and "did you mean" ----------
  const mind = async (p, q, want) =>{ if(q) { await p.fill('#askBox', q); await p.click('#askForm button[aria-label="Ask"]'); } return until(async()=> (await p.evaluate(asked =>{ const all = [...document.querySelectorAll('.ask-it, .ask-me')], from = asked ? all.map(e => e.matches('.ask-me')).lastIndexOf(true) + 1 : -1; return (from > 0 ? all.slice(from) : all.slice(-1)).filter(e => e.matches('.ask-it')).map(e => e.innerText); }, !!q)).some(t => want.test(t))); }, chat = // (any answer since the question: a reminder may come right after it)
    p => text(p, '#askLog'), shot = async (p, name) =>{ await wait(500); await p.screenshot({ path: path.join(OUT, name) }); };
  await op.click('#mindBtn'); await until(()=> op.isVisible('#askForm'));
  check('Ask Ledger is a page of its own: nothing of the page before it is drawn', await op.evaluate(()=> ['#countCard', '#entryCard', '.top', '.side-drawer', '#mind'].every(s => getComputedStyle(document.querySelector(s)).visibility === 'hidden' || !document.querySelector(s).offsetParent) && getComputedStyle(document.querySelector('#askForm')).visibility === 'visible'));
  await mind(op, 'work out the afternoon report', /How much is in/);
  for(let i = 0; i < 8 && !/Short by|Over by|Balanced/.test(await op.locator('.ask-it').last().innerText()); i++){ const n = await op.locator('.ask-it').count(); await op.fill('#askBox', '100'); await op.click('#askForm button[type="submit"]'); await until(async()=> await op.locator('.ask-it').count() > n); }
  check('several things said at once are worked out one by one', await mind(op, 'someone sent 5100, I gave Ada 200 and bought fuel 150', /Given to Ada\s*−\u2060?₦200[\s\S]*Fuel\s*−\u2060?₦150[\s\S]*Was the cash for the ₦5,100 given/), await chat(op)); await shot(op, 'mind-many.png');
  await op.locator('#askLog [data-ask="They have not collected it"]').last().click(); check('...and again with the answer', await mind(op, '', /Not collected yet\s*\+\u2060?₦5,100/), await chat(op));
  check('what is missing stays open', await mind(op, 'what is still open?', /still open\.[\s\S]*missing in the Morning report/), await chat(op)); await shot(op, 'mind-open.png');
  await op.locator('#askLog .ask-next button', { hasText: 'is settled' }).last().click(); check('...until someone says how', await mind(op, '', /^Still open\s*How was the/) && await mind(op, 'The money was found in the second drawer', /^Settled\s*Settled\. The ₦[\d,]+ is closed/), await chat(op)); await shot(op, 'mind-settled.png');
  check('...which is kept for everyone', await until(async()=> (((await (await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/notes?pageSize=100`, { headers: emu.ADMIN })).json()).documents || []).map(d => d.fields)).some(n => /^closed:/.test((n.about || {}).stringValue || '') && /second drawer/.test(n.text.stringValue))));
  check('what it is not sure of, it asks', await mind(op, 'my ego don reach where', /^Did you mean/), await chat(op)); await shot(op, 'mind-guess.png');
  await op.locator('#askLog [data-ask="How much money do I have?"]').last().click(); check('...answers the one tapped, and learns it', await mind(op, '', /I will know it next time, for you and your staff/), await chat(op));
  check('...so the next time it is understood', await mind(op, 'my ego don reach where', /I took “my ego don reach where” to mean/), await chat(op)); await shot(op, 'mind-learnt.png');
  check('a sum typed without spaces is worked out', await mind(op, '500,000-14,000', /₦486,000/), await chat(op)); await shot(op, 'mind-sum.png');
  check('the name and the x stay at the top while the chat moves', await op.evaluate(()=>{ const s = document.querySelector('#sheet'); s.scrollTop = s.scrollHeight; const b = document.querySelector('#sheetClose').getBoundingClientRect(); return s.scrollTop > 100 && b.top >= 0 && b.top < 40; }));
  await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet'))); check('closing it brings the page back', await op.evaluate(()=> getComputedStyle(document.querySelector('#countCard')).visibility === 'visible'));
  // ---------- an entry typed in the chat goes in its form, and is saved only there ----------
  const fill = async want =>{ await op.locator('#askLog [data-ask="Fill in the form"]').last().click(); return until(async()=> !(await op.isVisible('#sheet')) && await want()); }, val = sel => op.inputValue(sel), logged = await text(op, '#logCount'), owed = await text(op, '#pendingTotal');
  await op.click('#mindBtn'); check('a withdrawal typed in the chat is understood', await mind(op, 'withdrew 20,000 on opay, fee 300', /Is this right\?[\s\S]*OPay[\s\S]*Withdrawal[\s\S]*₦20,000[\s\S]*₦300[\s\S]*Nothing is saved yet/), await chat(op)); await wait(900); await shot(op, 'form-chat.png');
  check('...and put in the form', await fill(async()=> (await val('#amount')) === '20,000' && (await val('#customerFee')) === '300' && await op.isVisible('#providerSeg [data-val="Opay"].active') && await op.isVisible('#typeSeg [data-val="Withdrawal"].active')), [await val('#amount'), await val('#customerFee')].join()); await shot(op, 'form-filled.png');
  await op.click('#mindBtn'); await mind(op, 'paid dstv 11,000 moniepoint fee 100', /Bill · DSTV/);
  check('a bill too, with the last one gone', await fill(async()=> (await val('#amount')) === '11,000' && (await val('#customerFee')) === '100' && await op.isVisible('#billerSeg [data-val="DSTV"].active') && await op.isVisible('#providerSeg [data-val="Moniepoint"].active')), [await val('#amount'), await val('#customerFee')].join());
  await op.click('#typeSeg [data-val="Withdrawal"]'); await op.fill('#amount', ''); await op.fill('#customerFee', ''); await op.evaluate(()=> document.activeElement.blur());
  await op.click('#mindBtn'); await mind(op, 'Ngozi owes 5,000, paying tomorrow', /Ngozi[\s\S]*₦5,000[\s\S]*Pay back by/); await wait(900); await shot(op, 'form-owe-chat.png');
  check('someone who owes goes in Pending', await fill(async()=> await op.isVisible('#pendingForm') && (await val('#pendingName')) === 'Ngozi' && (await val('#pendingAmount')) === '5,000' && (await val('#pendingDue')) === ymd(1) && (await val('#pendingGiven')) === ymd(0)), [await val('#pendingName'), await val('#pendingAmount'), await val('#pendingDue')].join()); await wait(900); await shot(op, 'form-owe.png');
  await op.fill('#pendingName', ''); await op.fill('#pendingAmount', ''); await op.fill('#pendingDue', ''); await op.click('#pendingNewBtn'); await op.evaluate(()=> document.activeElement.blur());
  await op.click('#mindBtn'); check('money paid back is understood', await mind(op, 'Ada paid 2,000', /Paid back[\s\S]*₦2,000[\s\S]*Left to pay/), (await chat(op)).slice(-400));
  check('money paid back goes to that customer', await fill(async()=> (await val('#pendingPartAmount')) === '2,000' && /Ada/.test(await op.locator('.owed-item:has(#pendingPartAmount)').innerText()))); await wait(900); await shot(op, 'form-paid.png');
  check('...with nothing left over from the form before', !/Add Pending/.test(await text(op, '#pendingStatus')), await text(op, '#pendingStatus'));
  await op.locator('.owed-item:has(#pendingPartAmount) .owed-some').click();
  check('none of it was saved by the chat', (await text(op, '#logCount')) === logged && (await text(op, '#pendingTotal')) === owed, `${await text(op, '#logCount')} ${await text(op, '#pendingTotal')}`);
  // ---------- long messages ----------
  await op.click('#mindBtn'); check('the question is found in a long message', await mind(op, 'good morning ledger, please i want to know how much profit we made today because i was not around and nobody told me anything', /profit today/), (await chat(op)).slice(-300)); await wait(900); await shot(op, 'long-ask.png');
  check('...and a story goes in the form', await mind(op, 'there was this woman called Ngozi who came in the afternoon and collected 5,000, she said she will pay tomorrow', /Ngozi[\s\S]*₦5,000[\s\S]*Pay back by/), (await chat(op)).slice(-300)); await wait(900); await shot(op, 'long-story.png');
  check('two questions in one get two answers', await mind(op, "i don't want to see the whole report, just tell me the profit for today and the pending balance", /owes? you/) && /profit today/.test((await op.locator('.ask-it').allInnerTexts()).slice(-2)[0]), (await chat(op)).slice(-400)); await wait(900); await shot(op, 'long-two.png');
  check('cash at hand is the cash alone', await mind(op, 'how much cash do i have at hand?', /cash at hand in the/) && !/Owed by customers/.test((await op.locator('.ask-it').allInnerTexts()).pop()), (await chat(op)).slice(-400)); await wait(900); await shot(op, 'cash-ask.png');
  check('what was lost counts the reports that were short', await mind(op, 'How much have we lost this month?', /this month|lost money/), (await chat(op)).slice(-400)); await wait(1800); await shot(op, 'lost-ask.png');
  // Is it enough? Set against ten days before this one, which are taken out again after.
  { const at = i => `${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/transactions/past-${i}`, H = { Authorization: 'Bearer owner', 'content-type': 'application/json' }, d0 = new Date(), had = await text(op, '#logCount');
    await Promise.all(Array.from({ length: 20 }, (_, i) =>{ const d = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - 1 - Math.floor(i / 2), 23, 50 + i % 2), s = v => ({ stringValue: v }), n = v => ({ integerValue: String(v) }); return fetch(at(i), { method: 'PATCH', headers: H, body: JSON.stringify({ fields: { id: s('past-' + i), date: s(d.toISOString()), provider: s('Moniepoint'), type: s(i % 2 ? 'Transfer' : 'Withdrawal'), amount: n(i % 2 ? 30000 : 900000), customerFee: n(300), netProfit: n(200), providerFee: n(100), loggedBy: s(OWNER), deleted: { booleanValue: false }, createdAt: { timestampValue: d.toISOString() }, changedAt: { timestampValue: d0.toISOString() } } }) }); }));
    check('with more paid out than was counted, “enough cash?” asks for a count', await mind(op, 'do we have enough cash?', /I can't tell[\s\S]*Count the cash again/), (await chat(op)).slice(-400));
    const rep = `businesses/${OWNER}/counts/${ymd(0)}`, cashWas = (await (await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/${rep}`, { headers: H })).json()).fields.opening.mapValue.fields.cash; await emu.adminPatch(rep, 'opening.cash', { integerValue: '561000' });
    check('“enough cash?” is a yes or no, from the last count', await until(async()=>{ await mind(op, 'So we have enough cash?', /10 days/); return /^\s*(Ledger\s*)?No, ₦[\d,]+ may not last the rest of today without a refill/.test(await op.locator('.ask-it').last().innerText()); }, 20000) && /not have been enough on any of the last 10 days\. It would usually have run out around/.test(await chat(op)), (await chat(op)).slice(-600)); await wait(1800); await shot(op, 'enough.png'); await op.evaluate(()=> document.documentElement.dataset.theme = 'night'); await shot(op, 'enough-dark.png'); await op.evaluate(()=> document.documentElement.dataset.theme = 'day'); await emu.adminPatch(rep, 'opening.cash', cashWas);
    await Promise.all(Array.from({ length: 20 }, (_, i) => fetch(at(i), { method: 'DELETE', headers: H }))); await until(async()=> (await text(op, '#logCount')) === had); }
  // ---------- reminders and messages, there and back ----------
  const held = async (p, sel) =>{ await p.locator(sel).last().click({ button: 'right' }); await p.waitForSelector('.hold', { timeout: 5000 }); return (await p.locator('.hold [data-hold]').allInnerTexts()).join(); }, pick = async (p, k) =>{ await p.click(`.hold [data-hold="${k}"]`); await wait(250); };
  check('the owner reminds staff in their own words', await mind(op, 'remind helper about the 2,000 she gave me.. she should add it to pending.', /I am reminding Helper now\.[\s\S]*Remember the ₦2,000 you gave me\. Please add it to Pending\./), (await chat(op)).slice(-400)); await wait(900); await shot(op, 'remind-sent.png');
  const passed = p => text(p, '#remindBar').catch(()=> '');
  check('...and it shows on top of their page', await until(async()=> /Reminder from Boss\s*Remember the ₦2,000 you gave me\. Please add it to Pending\.\s*(just now|a minute ago)\s*Done/.test(await passed(sp))) && await sp.isVisible('#remindBar'), await passed(sp));
  await sp.evaluate(()=> scrollTo(0, 0)); await shot(sp, 'remind-staff.png');
  await sp.click('#remindBar [data-got]'); check('Done puts it away', await until(async()=> !(await sp.isVisible('#remindBar'))));
  await wait(1500); check('...and the owner can see who has done it', await mind(op, 'show my reminders', /Done by Helper \(/), (await chat(op)).slice(-400)); await wait(900); await shot(op, 'remind-list.png');
  // A message: a draft first, that can be edited; the figures in order; then sent.
  check('a message is drafted first, the money before the sum', await mind(op, 'message helper, to send the 55k she was given by a customer to my moniepoint.. but she should subtract the 2,000 i am owning her from the 55,000 then send me 53k.', /Draft\s*Message\s*Send this to Helper\?\s*You received ₦55,000 from a customer\. Please subtract the ₦2,000 I owe you and send the remaining ₦53,000 to my Moniepoint\. Then update Pending\.\s*Send\s*Edit\s*My words\s*Delete/), (await chat(op)).slice(-500)); await wait(900); await shot(op, 'mail-draft.png');
  await wait(1500); check('...and nothing is sent yet', !(await sp.isVisible('#remindBar')));
  await op.locator('[data-mail="edit"]').last().click(); await shot(op, 'mail-edit.png'); await op.fill('#askBox', 'You received 55,000 from a customer. Please send me 53,000 tonight'); await op.click('#askForm > button[type="submit"]'); check('Edit changes the draft', await until(async()=> /You received ₦55,000 from a customer\. Please send me ₦53,000 tonight\.\s*Send/.test((await op.locator('.ask-it').last().innerText()))));
  await op.locator('[data-mail="send"]').last().click(); check('Send sends it', await until(async()=> /Sent to Helper\.[\s\S]*Not read yet/.test(await op.locator('.ask-it').last().innerText())) && await until(async()=> /Message from Boss\s*You received ₦55,000[\s\S]*Chat\s*One reply\s*Got it/.test(await passed(sp))), await passed(sp)); await wait(500); await shot(op, 'mail-sent.png'); await sp.evaluate(()=> scrollTo(0, 0)); await shot(sp, 'msg-staff.png');
  check('holding one that was sent offers Edit too', (await held(op, '#askLog > .ask-it')) === 'Reply,Forward,Copy,Edit,Add text to note,Info,Star,Delete,More…', await op.innerText('.hold-menu')); await wait(300); await shot(op, 'hold-owner.png'); await pick(op, 'edit'); await op.fill('#askBox', 'Please tell me if the generator is on.'); await op.click('#askForm > button[type="submit"]'); check('one that was sent can be changed, and they see the new one alone', await until(async()=> /Message from Boss\s*Please tell me if the generator is on\./.test(await passed(sp)) && !/55,000/.test(await passed(sp))), await passed(sp));
  await mind(op, 'tell helper to go home', /Send this to Helper/); await op.locator('[data-mail="send"]').last().click(); await until(async()=> /go home/.test(await passed(sp))); await held(op, '#askLog > .ask-it'); await pick(op, 'drop'); check('Delete asks whether for everyone', /Delete for everyone\s*Delete for me\s*Cancel/.test(await op.innerText('.hold-menu'))); await pick(op, 'drop:all'); check('Delete takes it off their phone', await until(async()=> !/go home/.test(await passed(sp))) && /Message deleted/.test(await op.locator('.ask-it').last().innerText()), await passed(sp));
  // The owner sees it arrive, and then that it was read, and when.
  await mind(op, 'tell helper to lock the gate', /Send this to Helper/); await op.locator('[data-mail="send"]').last().click();
  check('the owner sees that a message was received', await until(async()=> /Received by Helper\. Not read yet\./.test(await op.locator('.ask-it').last().innerText())), await op.locator('.ask-it').last().innerText()); await shot(op, 'mail-got.png');
  await until(async()=> /lock the gate/.test(await passed(sp))); await sp.locator('#remindBar [data-got]').last().click();
  check('...and, once they tap Got it, that it was read and when', await until(async()=> /Read by Helper, \d{1,2}:\d\d [ap]m\./i.test(await op.locator('.ask-it').last().innerText())), await op.locator('.ask-it').last().innerText()); await shot(op, 'mail-read.png');
  while(await sp.locator('#remindBar [data-got]').count()){ await sp.locator('#remindBar [data-got]').first().click(); await wait(300); }
  await sp.click('#mindBtn'); await until(()=> sp.isVisible('#askForm'));
  await mind(op, 'show my messages', /Your messages:/); await wait(700); await shot(op, 'mail-list.png');
  // 10 minutes after a message went, Edit and Delete are gone from it, on their own.
  const clock = m => op.evaluate(m =>{ window.realNow = window.realNow || Date.now; Date.now = m ? ()=> window.realNow() + m * 60000 : window.realNow; document.dispatchEvent(new Event('visibilitychange')); }, m), locks = () => op.locator('.mail-one [data-mail]').count(), open10 = await locks();
  await clock(11); check('a message can be changed or deleted for 10 minutes only', open10 >= 4 && await until(async()=> (await locks()) === 0) && /generator is on/.test(await chat(op)), `${open10} ${await locks()}`); await wait(400); await shot(op, 'mail-late.png'); await clock(0);
  await mind(sp, 'tell the owner that the network is down', /Send this to Boss/); await sp.locator('[data-mail="send"]').last().click(); await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet'))); check('staff can write first, and the owner sees it over the page', await until(async()=> /Message from Helper\s*The network is down\./.test(await passed(op))), await passed(op)); await op.evaluate(()=> scrollTo(0, 0)); await shot(op, 'msg-owner.png');
  await op.click('#remindBar [data-got]'); await until(async()=> !(await op.isVisible('#remindBar')));
  await op.click('#mindBtn'); await until(()=> op.isVisible('#askForm')); check('who logged the pending is answered from Pending itself', await mind(op, 'who logged these pending transactions?', /added (all \d+|\d+|\w+,)[\s\S]* at \d{1,2}:\d{2} [ap]m/), (await chat(op)).slice(-500)); await wait(900); await shot(op, 'log-pending.png');
  check('...and what was done, from Activity', await mind(op, 'show me recent activity', /Your team today:/), (await chat(op)).slice(-500)); await wait(900); await shot(op, 'log-activity.png'); await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet')));
  await sp.click('#sheetClose'); await until(async()=> !(await sp.isVisible('#sheet')));
  await op.click('#mindBtn'); await until(()=> op.isVisible('#askForm'));
  await op.click('#sheetClose'); await until(async()=> !(await op.isVisible('#sheet')));
  await op.click('#handGotBtn'); check('...until they tap Got it', await until(async()=> !(await op.$('.hand-brief'))));
  await sp.reload(); await until(()=> sp.isVisible('#appWrap')); await card(sp, 'count'); await until(async()=> /1,600/.test(await text(sp, '#countHistory')));
  check('...and it stays away after Ledger is opened again', !(await sp.$('.hand-brief')), await text(sp, '#countHandover'));
  await op.click('#countPart button[data-val="opening"]');
  // ---------- reports lock: staff after 10 minutes, the owner after 2 hours ----------
  const fillCount2 = async p =>{ for(const i of await p.$$('#countFields input[data-key]')) await i.fill('1000'); };
  const seedMorning = atMs => emu.adminWrite(`businesses/${OWNER}/counts/${ymd(0)}`, { day: str(ymd(0)), opening: { mapValue: { fields: { cash: { integerValue: '4321' }, by: str(STAFF), atMs: { integerValue: String(Math.round(atMs)) }, pending: { integerValue: '0' }, terminals: { arrayValue: {} } } } } });
  await op.click('#countPart button[data-val="opening"]');
  await seedMorning(Date.now() - 10 * 60000 + 8000);
  await until(async()=> /4,321/.test(await text(sp, '#countResult')));
  await sp.click('#countEditBtn'); check('staff can still open it just before 10 minutes', await sp.isVisible('#countForm'));
  check('...then it locks by itself, closing the boxes', await until(async()=> !(await sp.isVisible('#countForm')) && !(await sp.$('#countEditBtn')) && /Locked\. Staff can edit a report for 10 minutes after it is first saved\.(?!.*owner)/.test(await text(sp, '#countResult')) && (await text(sp, '#countStatus')) === '', 12000), await text(sp, '#countResult'));
  await sp.locator('#countCard').screenshot({ path: path.join(OUT, 'report-locked.png') });
  check('...while the owner can still change it', await until(async()=> /4,321/.test(await text(op, '#countResult')) && !!(await op.$('#countEditBtn'))), await text(op, '#countResult'));
  // ---------- the owner deletes one, for as long as they can edit it ----------
  check('only the owner can delete a report', !!(await op.$('.count-del')) && !(await sp.$('.count-del')) && /Can be edited or deleted until/.test(await text(op, '#countResult')));
  { const f = (who, n, cash) => ({ mapValue: { fields: { cash: { integerValue: String(cash) }, by: str(who), atMs: { integerValue: String(Date.now() - n * 60000) }, pending: { integerValue: '0' }, terminals: { arrayValue: {} } } } }), parts = async () => Object.keys((await (await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/counts/${ymd(0)}`, { headers: emu.ADMIN })).json()).fields).filter(k => /^(opening|afternoon|evening|closing)/.test(k)).sort().join();
    await emu.adminWrite(`businesses/${OWNER}/counts/${ymd(0)}`, { day: str(ymd(0)), opening: f(STAFF, 50, 4321), afternoon: f(STAFF, 20, 5432) });
    check('one with a later report on top says which to delete first', await until(async()=> !(await op.$('.count-del')) && /To delete it, delete Afternoon first\./.test(await text(op, '#countResult'))), await text(op, '#countResult'));
    await op.click('#countPart button[data-val="afternoon"]'); check('the last one can be deleted', await until(async()=> (await text(op, '.count-del')) === 'Delete Afternoon report'));
    const shotDel = async n =>{ await op.locator('.count-del').scrollIntoViewIfNeeded(); await op.screenshot({ path: path.join(OUT, n) }); };
    await shotDel('report-delete.png'); await op.evaluate(()=> document.documentElement.dataset.theme = 'night'); await shotDel('report-delete-dark.png');
    await op.click('.count-del'); check('...after a second tap', (await text(op, '.count-del')) === 'Tap again to delete' && (await parts()) === 'afternoon,opening'); await shotDel('report-delete-tap-dark.png'); await op.evaluate(()=> document.documentElement.dataset.theme = 'day'); await op.setViewportSize({ width: 1302, height: 738 }); await wait(3300); await shotDel('report-delete-pc.png'); await op.setViewportSize(phone); await wait(300);
    await twice(op, '.count-del'); check('it is gone, and the boxes are empty again', await until(async()=> (await parts()) === 'opening' && /Afternoon report deleted/.test(await text(op, '#countStatus')) && await op.isVisible('#countForm')), (await parts()) + ' ' + await text(op, '#countStatus'));
    check('...for the staff too', await until(async()=>{ await sp.click('#countPart button[data-val="afternoon"]'); return !/5,432/.test(await text(sp, '#countResult')) && await sp.isVisible('#countForm'); })); await sp.click('#countPart button[data-val="opening"]');
    check('Activity keeps what it said', await until(async()=> /deleted a daily report[\s\S]*Afternoon · [^·]*· ₦5,432[\s\S]*logged by Helper/.test(await op.evaluate(()=> document.querySelector('#activityList').textContent))), await op.evaluate(()=> document.querySelector('#activityList').textContent.slice(0, 300)));
    await op.click('#countPart button[data-val="opening"]'); check('...and the Morning can be deleted now', await until(()=> op.isVisible('.count-del')));
  }
  // ---------- staff save a shift from its own time on ----------
  { const at = (p, min) => p.evaluate(m =>{ m === null ? localStorage.removeItem('ledger_test_minute') : localStorage.setItem('ledger_test_minute', m); document.querySelector('#countPart button[data-val="opening"]').click(); }, min), tabOf = (p, v) => text(p, `#countPart button[data-val="${v}"]`), go = (p, v) => p.click(`#countPart button[data-val="${v}"]`);
    await seedMorning(Date.now() - 60000); await until(async()=> /4,321/.test(await text(sp, '#countResult')));
    await at(sp, 394); await at(op, 394); check('before its time a shift says when it opens, to staff', /Opens12 pm|Opens 12 pm/.test(await tabOf(sp, 'afternoon')) && /Opens/.test(await tabOf(op, 'afternoon')), await tabOf(sp, 'afternoon'));
    await go(sp, 'afternoon'); check('...and has no boxes to fill', !(await sp.isVisible('#countForm')) && /^Afternoon opens at 12 pm\./.test(await text(sp, '#countHint')), await text(sp, '#countHint'));
    await sp.evaluate(()=>{ document.querySelectorAll('#countFields input').forEach(i =>{ i.value = '10'; }); const s = document.querySelector('#countSaveBtn'); s.click(); }); await wait(450); await sp.evaluate(()=> document.querySelector('#countSaveBtn').click()); await wait(700); check('...nor can it be saved some other way', !(await sp.$('#countResult .count-box')) && /^Afternoon opens/.test(await text(sp, '#countHint')));
    await sp.setViewportSize(phone); await sp.locator('#countPart').scrollIntoViewIfNeeded(); await sp.screenshot({ path: path.join(OUT, 'shift-shut.png') }); await sp.evaluate(()=> document.documentElement.dataset.theme = 'night'); await sp.screenshot({ path: path.join(OUT, 'shift-shut-dark.png') }); await sp.evaluate(()=> document.documentElement.dataset.theme = 'day'); await sp.setViewportSize(pc); await sp.screenshot({ path: path.join(OUT, 'shift-shut-pc.png') });
    await go(op, 'afternoon'); check('the owner can, and is asked to check', await op.isVisible('#countForm') && /^It's not 12 pm yet, so check that you mean Afternoon\./.test(await text(op, '#countHint')), await text(op, '#countHint')); await op.locator('#countPart').scrollIntoViewIfNeeded(); await op.screenshot({ path: path.join(OUT, 'shift-early-owner.png') });
    // The owner opens it early, and shuts it again.
    check('a switch says when staff can save it', await op.isVisible('#countOpenOn') && !(await op.isChecked('#countOpenOn')) && /Staff can save Afternoon from 12 pm/.test(await text(op, '#countOpenHint')) && !(await sp.isVisible('#countOpen')), await text(op, '#countOpen'));
    await op.click('#countOpenOn'); check('switched on, staff can save it now', await until(()=> sp.isVisible('#countForm')) && /Opened\s*early/.test(await tabOf(sp, 'afternoon')) && /Opens/.test(await tabOf(sp, 'evening')), await tabOf(sp, 'afternoon'));
    check('...and the owner sees who opened it', await until(async()=> /Staff can save Afternoon now\. Opened by .+ at \d/.test(await text(op, '#countOpenHint'))) && !/It's not 12 pm yet/.test(await text(op, '#countHint')), await text(op, '#countOpenHint'));
    for(const [n, size] of [['phone', phone], ['pc', pc]]) for(const th of ['day', 'night']){ await op.setViewportSize(size); await op.evaluate(t => document.documentElement.dataset.theme = t, th); await op.locator('#countPart').scrollIntoViewIfNeeded(); await wait(350); await op.screenshot({ path: path.join(OUT, `open-early-${n}-${th}.png`) }); }
    await op.evaluate(()=> document.documentElement.dataset.theme = 'day');
    await op.click('#countOpenOn'); check('switched off, it is shut for them again', await until(async()=> !(await sp.isVisible('#countForm'))) && /Opens/.test(await tabOf(sp, 'afternoon')));
    await op.click('#countOpenOn'); await until(()=> sp.isVisible('#countForm'));
    await at(sp, 720); await go(sp, 'afternoon'); check('at its time it opens', await sp.isVisible('#countForm') && /^Evening/.test(await tabOf(sp, 'evening')) && /Opens/.test(await tabOf(sp, 'evening')) && !/Opens/.test(await tabOf(sp, 'afternoon')));
    await fillCount2(sp); await sp.click('#countSaveBtn'); check('Save says which shift it is for', (await text(sp, '#countSaveBtn')) === 'Tap again to save Afternoon', await text(sp, '#countSaveBtn'));
    await go(sp, 'opening'); await go(sp, 'afternoon'); check('...and looking at another shift in between starts it over', (await text(sp, '#countSaveBtn')) === 'Save Afternoon'); await wait(450); await twice(sp, '#countSaveBtn');
    const saved = async () => Object.keys((await (await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/counts/${ymd(0)}`, { headers: emu.ADMIN })).json()).fields).filter(k => /^(opening|afternoon|evening|closing)/.test(k)).sort().join();
    // Staff change two figures: the owner sees each one, before and after.
    await go(sp, 'afternoon'); await until(()=> sp.isVisible('#countEditBtn')); await sp.click('#countEditBtn'); await sp.locator('#countFields input[data-key^="t:"]').first().fill('1500'); await sp.locator('#countFields input[data-key="cash:0"]').fill('700'); await wait(450);
    await twice(sp, '#countSaveBtn'); await until(()=> sp.isVisible('#countEditBtn'));
    await go(op, 'afternoon'); check('the owner sees what staff changed in a report', await until(async()=> /Edit history\s*1 edit\s*Edited by Helper · [\s\S]*₦1,000 → ₦1,500[\s\S]*Cash at hand\s*₦[\d,]+ → ₦[\d,]+[\s\S]*Total\s*₦[\d,]+ → ₦[\d,]+/.test(await text(op, '.edit-history'))), await text(op, '#countResult'));
    check('...and staff only who edited it', !(await sp.$('.edit-history')) && /Edited by Helper/.test(await text(sp, '#countResult')));
    for(const [n, size] of [['phone', phone], ['pc', pc]]) for(const th of ['day', 'night']){ await op.setViewportSize(size); await op.evaluate(t => document.documentElement.dataset.theme = t, th); await op.locator('.edit-history').scrollIntoViewIfNeeded(); await wait(350); await op.screenshot({ path: path.join(OUT, `edit-history-${n}-${th}.png`) }); }
    await op.evaluate(()=> document.documentElement.dataset.theme = 'day'); await op.setViewportSize(pc);
    check('one save goes into one shift only', await until(async()=> (await saved()) === 'afternoon,opening') && /4,321/.test(await (async()=>{ await go(sp, 'opening'); return text(sp, '#countResult'); })()), await saved());
    await at(sp, null); await at(op, null);
  }
  await seedMorning(Date.now() - 121 * 60000);
  check('after 2 hours it locks for the owner too', await until(async()=> !(await op.$('#countEditBtn')) && /Locked\. You can edit or delete a report for 2 hours/.test(await text(op, '#countResult'))), await text(op, '#countResult'));
  // No Night saved: the next Morning's handover takes off that night's repayment instead.
  await loan('100', ymd(-1));
  await emu.adminWrite(`businesses/${OWNER}/counts/${ymd(0)}`, { day: str(ymd(0)), opening: { mapValue: { fields: { cash: { integerValue: '900' }, by: str(STAFF), atMs: { integerValue: String(Date.now()) }, pending: { integerValue: '0' }, terminals: { arrayValue: {} },
    from: { mapValue: { fields: { day: str(ymd(-1)), part: str('evening'), by: str(OWNER), total: { integerValue: '1000' }, profit: { integerValue: '0' } } } } } } } });
  check('with no Night saved, the next Morning takes off the repayment', await until(async()=> /Matches the handover[\s\S]*Loan repayment−₦100Should have₦900/.test(await text(op, '#countResult'))), await text(op, '#countResult'));
  await inSettings('setCatLoan', async()=>{ await op.click('#loanPart button[data-val="opening"]'); await op.click('#loanSaveBtn'); });
  check('chosen for Morning, only this morning\'s comes off after yesterday\'s Evening', await until(async()=> /Matches the handover[\s\S]*Loan repayment−₦100Should have₦900/.test(await text(op, '#countResult'))), await text(op, '#countResult'));
  await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/counts/${ymd(0)}`, { method: 'DELETE', headers: emu.ADMIN });

  // ---------- search ----------
  const found = () => op.$$eval('#logList .log-item', e => e.length);
  const search = v => op.fill('#logSearch', v);
  if(!(await op.isVisible('#logContent'))) await op.click('#logToggle');
  await search('3,500'); check('searching an amount finds it, bills inside too', await until(async()=> (await found()) === 2 && (await text(op, '#logCount')) === '2 found'), await text(op, '#logCount'));
  check('Clear and Share PDF are put away while searching', !(await op.isVisible('#clearLogBtn')) && !(await op.isVisible('#logSharePdfBtn')));
  await search('airtime'); check('...words match too', await until(async()=> (await found()) === 1));
  await search('99999'); check('...nothing found says so and offers all time', await until(async()=> /Nothing matches "99999"/.test(await text(op, '#emptyState')) && await op.isVisible('#logSearchAllBtn')));
  await op.click('#logSearchClear');
  check('...and ✕ brings everything back', await until(async()=> (await found()) === 4 && await op.isVisible('#clearLogBtn') && (await text(op, '#logCount')) === '4 transactions'));

  // ---------- logged after the report: the owner chooses which report it counts in ----------
  const sale = async p =>{ await p.click('#typeSeg button[data-val="Withdrawal"]'); await p.fill('#amount', '20000'); await p.fill('#customerFee', '300'); await p.click('#addBtn'); await wait(700); };
  const result = p => text(p, '#countResult'), verdict = p => text(p, '.count-verdict'), history = () => text(op, '#countHistory');
  const tick = (group, i) => op.locator(`.move-group[data-group="${group}"] input[data-id]`).nth(i).click(), move = async part =>{ await op.click(`#movePart button[data-val="${part}"]`); };
  await op.click('#countPart button[data-val="opening"]'); await until(()=> op.isVisible('#countForm'));
  await report('opening', { 'cash:0': 1000, 't:Opay': 0 }); await until(async()=> /Logged by/.test(await result(op)));
  await report('afternoon', { 'cash:0': 1400 });
  check('counted before anything is logged, the Afternoon looks over', await until(async()=> (await verdict(op)) === 'Over by +₦400'), await result(op));
  for(let i = 0; i < 4; i++) await sale(sp);
  check('logging asks nothing, and the report says what came after it', await until(async()=> /Profit since Morning₦04 logged since, for the next report ›₦800/.test(await result(op))) && (await verdict(op)) === 'Over by +₦400', await result(op));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'late-note.png') });
  await op.click('#lateMoveBtn');
  check('its button opens the right place in Settings', await until(()=> op.isVisible('#moveList')) && await until(async()=> /Not in a report yet4 · ₦800Withdrawal ₦20,000Helper · \d{1,2}:\d{2} [ap]m₦200[\s\S]*Morning\d+ · /.test(await text(op, '#moveList'))), await text(op, '#moveList'));
  const ids4 = await op.$$eval('.move-group[data-group="none"] input[data-id]', e => e.map(x => parseInt(x.dataset.id, 10)));
  check('the latest logged is at the top', ids4.length === 4 && ids4.every((t, i) => !i || t < ids4[i - 1]), ids4.join());
  check('nothing can be moved until something is ticked', !(await op.isEnabled('#movePart button')) && /Tick transactions to move them/.test(await text(op, '#movePartLabel')) && /Afternoon\s*None\s*Over \+₦400/.test(await text(op, '#movePart')));
  check('on a phone the list and the four reports fit on one screen', await op.evaluate(()=> document.getElementById('movePart').getBoundingClientRect().bottom <= innerHeight && document.getElementById('moveList').getBoundingClientRect().top >= 0), await op.evaluate(()=> document.getElementById('movePart').getBoundingClientRect().bottom + ' of ' + innerHeight));
  await op.screenshot({ path: path.join(OUT, 'moves-screen.png') });
  await tick('none', 0); await tick('none', 1);
  check('it adds up what is ticked', (await text(op, '#movePartLabel')) === 'Move 2 (₦400 profit) to', await text(op, '#movePartLabel'));
  await op.locator('#setCatMoves').screenshot({ path: path.join(OUT, 'moves.png') });
  await op.click('.move-head input[data-group="none"]'); check('a heading ticks everything under it', /^Move 4 /.test(await text(op, '#movePartLabel')), await text(op, '#movePartLabel'));
  await op.click('.move-head input[data-group="none"]'); await tick('none', 0); await tick('none', 1);
  await move('afternoon');
  check('...and counts them in the report chosen', await until(async()=> /2 moved to Afternoon ✓/.test(await text(op, '#moveStatus')) && /Afternoon2 · ₦400Withdrawal/.test(await text(op, '#moveList')) && /Afternoon\s*2 · ₦400\s*Balanced/.test(await text(op, '#movePart'))), await text(op, '#moveStatus'));
  const wide = await op.evaluate(()=>{ const s = document.getElementById('setCatMoves').getBoundingClientRect(); return [...document.querySelectorAll('#setCatMoves button, #setCatMoves input, #moveList')].filter(e => e.offsetParent).every(e =>{ const r = e.getBoundingClientRect(); return r.left >= s.left && r.right <= s.right; }) && document.getElementById('movePart').scrollWidth <= document.getElementById('movePart').clientWidth; });
  check('...and everything stays inside the card', wide);
  check('each report has a colour of its own, and only its total is green', await op.evaluate(()=>{ const c = q => getComputedStyle(document.querySelector(q)).color, p = document.createElement('i'); p.style.color = 'var(--profit)'; document.body.append(p); const green = getComputedStyle(p).color; p.remove(); const names = ['opening', 'afternoon', 'evening', 'closing'].map(v => c(`#movePart [data-val="${v}"]`)); return new Set(names).size === 4 && c('.move-group[data-group="afternoon"] .move-head span') === names[1] && c('.move-group[data-group="afternoon"] .move-head strong b') === green && c('.move-group[data-group="afternoon"] label:not(.move-head) strong') === c('.move-group[data-group="afternoon"] label:not(.move-head) span') && c('#movePart [data-val="afternoon"] small span') !== green; }));
  await op.locator('#setCatMoves').screenshot({ path: path.join(OUT, 'moves-after.png') });
  await op.evaluate(()=> document.querySelectorAll('[data-theme]').forEach(e => { e.dataset.was = e.getAttribute('data-theme'); e.setAttribute('data-theme', 'night'); })); await wait(400);
  await op.locator('#setCatMoves').screenshot({ path: path.join(OUT, 'moves-dark.png') });
  await op.evaluate(()=> document.querySelectorAll('[data-was]').forEach(e => { e.setAttribute('data-theme', e.dataset.was); delete e.dataset.was; }));
  await op.setViewportSize(pc); await wait(500); await op.screenshot({ path: path.join(OUT, 'moves-pc.png') }); await op.setViewportSize({ width: 390, height: 844 }); await wait(500);
  await leaveSettings(op);
  check('the Afternoon picks them up', await until(async()=> /^Balanced/.test(await verdict(op)) && /Profit since Morning₦400/.test(await result(op)) && /Includes 2 logged later₦4002 logged since, for the next report ›₦400/.test(await result(op))), await result(op));
  check('...in the heading and Past reports too', await until(async()=> /Afternoon: Balanced/.test(await text(op, '#countSub')) && /Afternoon[\s\S]*?₦95,200Balanced/.test(await history())), await text(op, '#countSub'));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'late-after.png') });
  await sp.click('#countPart button[data-val="afternoon"]');
  check('staff see the same, but cannot move any', await until(async()=> /^Balanced/.test(await verdict(sp))) && !(await sp.$('#lateMoveBtn')) && !(await sp.isVisible('#setCatMoves')), await result(sp));
  await report('evening', { 'cash:0': 1800 });
  check('the Evening counts only the others', await until(async()=> /^Balanced/.test(await verdict(op)) && /Profit since Afternoon₦400/.test(await result(op)) && /Whole dayBalanced/.test(await result(op))), await result(op));
  await op.click('#countPart button[data-val="afternoon"]');
  check('once the rest count in the Evening, the Afternoon stops asking about them', await until(async()=> /Includes 2 logged later₦400Should have/.test(await result(op))) && !(await op.$('#lateMoveBtn')), await result(op));
  await op.click('#countPart button[data-val="evening"]'); await until(async()=> /Profit since Afternoon/.test(await result(op)));
  await inSettings('setCatMoves', async()=>{ await tick('evening', 0); await move('afternoon'); await until(async()=> /1 moved/.test(await text(op, '#moveStatus'))); });
  check('moved back from a saved Evening, the profit goes with it', await until(async()=> /Afternoon[\s\S]*?Short by ₦200[\s\S]*?Evening[\s\S]*?Over by \+₦200/.test(await history())), await history());
  await inSettings('setCatMoves', async()=>{ await tick('afternoon', 2); await move('evening'); await until(async()=> /1 moved/.test(await text(op, '#moveStatus'))); });
  check('...and can be put back', await until(async()=> /Afternoon[\s\S]*?₦95,200Balanced[\s\S]*?Evening[\s\S]*?₦95,600Balanced/.test(await history())), await history());
  await inSettings('setCatMoves', async()=>{ await tick('evening', 0); await move('closing'); await until(async()=> /1 moved/.test(await text(op, '#moveStatus'))); });
  await sp.evaluate(()=>{ const d = document.querySelector('#countHistory details, #countHistory'); if(d && 'open' in d) d.open = true; });
  const cardOf = p => p.evaluate(()=> document.getElementById('countCard').textContent);
  check('staff see "In profit" where the owner sees how much it is over by, past reports too', await until(async()=>{ const s = await cardOf(sp); return /In profit/.test(s) && !/Over by/.test(s); }) && /Over by \+₦200/.test(await cardOf(op)) && !/In profit/.test(await cardOf(op)), (await cardOf(sp)).slice(-400));
  check('moved on to the Night, it leaves the Evening', await until(async()=> /Evening[\s\S]*?₦95,600Over by \+₦200/.test(await history())), await history());
  await report('closing', { 'cash:0': 1800 });
  check('...and the Night has it once saved', await until(async()=> (await verdict(op)) === 'Short by ₦200' && /Profit since Evening₦200/.test(await result(op))), await result(op));
  check('Activity notes the changes', /2 transactions counted in Afternoon/.test(await op.evaluate(()=> document.getElementById('activityList').textContent)) || await (async()=>{ await op.click('#filterToggle'); await op.click('#activityToggle'); const ok = await until(async()=> /2 transactions counted in Afternoon/.test(await text(op, '#activityList'))); return ok; })());
  // ---------- swiping back ----------
  if(await op.isVisible('#activityBackBtn')) await op.click('#activityBackBtn'); await wait(400);
  if(!(await op.isVisible('#sideDrawer'))) await op.click('#filterToggle'); await wait(500);
  const box = ()=> op.evaluate(()=>{ const d = document.getElementById('sideDrawer'), r = d.getBoundingClientRect(); return [Math.round(r.left), getComputedStyle(d).visibility, getComputedStyle(d).transform]; });
  const openBox = await box();
  check('the open menu sits flush, so pages inside it fill the screen', openBox[0] === 0 && openBox[2] === 'none', openBox.join(' '));
  await op.click('#settingsToggle'); await wait(400);
  const page = await op.evaluate(()=>{ const r = document.getElementById('settingsCard').getBoundingClientRect(); return [r.left, r.top, Math.round(r.right - innerWidth)]; });
  check('Settings fills the screen', page.every(n => Math.abs(n) < 1), page.join(' '));
  const gone = await op.evaluate(()=> new Promise(done =>{ window.addEventListener('popstate', ()=> requestAnimationFrame(()=> done([document.getElementById('settingsCard').classList.contains('settings-full'), document.getElementById('sideDrawer').classList.contains('open')])), { once: true }); history.back(); }));
  check('swiping back from Settings returns to the menu', !gone[0] && gone[1], gone.join(' '));
  const shut = await op.evaluate(()=> new Promise(done =>{ window.addEventListener('popstate', ()=> requestAnimationFrame(()=> requestAnimationFrame(()=> done(getComputedStyle(document.getElementById('sideDrawer')).visibility))), { once: true }); history.back(); }));
  check('...and again closes the menu at once, with no second slide', shut === 'hidden', shut);
  await wait(300);
  // ---------- capital, and money the owner takes out ----------
  if(await op.isVisible('#activityBackBtn')) await op.click('#activityBackBtn'); await wait(400);
  if(await op.isVisible('#sideCloseBtn')) await op.click('#sideCloseBtn'); await until(async()=> !(await op.isVisible('#sideDrawer'))); await wait(300);
  check('with no capital set, reports say nothing about it', !(await op.$('.capital-line')));
  await inSettings('setCatCapital', async()=>{
    check('...nor does Settings', !(await op.isVisible('#capitalNow')) && !(await op.isEnabled('#capitalSaveBtn')));
    await op.fill('#capitalAmount', '95000'); await op.click('#capitalSaveBtn');
    check('the owner sets the capital and sees what is above it', await until(async()=> /In profitTotal so far₦600Last counted Night, .*Includes ₦93,800 pending\./.test(await text(op, '#capitalNow')) && (await text(op, '#capitalDesc')) === '₦95,000' && /^In profitTotal so far₦600Last counted Night, /.test(await text(op, '#settingsCapital'))), await text(op, '#capitalNow') + await text(op, '#capitalDesc'));
    check('the same capital cannot be saved twice', !(await op.isEnabled('#capitalSaveBtn')));
  });
  check('the report says so too, for the owner only', await until(async()=> /Night total₦95,600In profit ›₦600/.test(await result(op))) && !(await sp.$('.capital-line')), await result(op));
  const green = await op.evaluate(()=>{ const c = e => getComputedStyle(e).color, probe = document.createElement('i'); probe.style.color = 'var(--profit)'; document.getElementById('countCard').appendChild(probe); const want = c(probe); probe.remove(); return [c(document.querySelector('.capital-line strong')), c(document.querySelector('#settingsCapital strong')), want]; });
  check('what is above the capital is green, on the report and in Settings', green[0] === green[2] && green[1] === green[2], green.join(' / '));
  await op.click('#filterToggle'); await op.click('#settingsToggle'); await until(()=> op.isVisible('#settingsCapital')); await wait(400);
  await op.screenshot({ path: path.join(OUT, 'settings-list-phone.png') });
  check('nothing in the Settings list is cut off or runs over on a phone', await op.evaluate(()=> [...document.querySelectorAll('.settings-row')].filter(e => e.offsetParent).every(r => r.scrollWidth <= r.clientWidth && r.querySelector('.settings-row-title').getBoundingClientRect().height < 24)));
  await op.evaluate(()=> document.querySelectorAll('[data-theme]').forEach(e => { e.dataset.was = e.getAttribute('data-theme'); e.setAttribute('data-theme', 'night'); })); await wait(300);
  await op.screenshot({ path: path.join(OUT, 'settings-list-dark.png') });
  await op.evaluate(()=> document.querySelectorAll('[data-was]').forEach(e => { e.setAttribute('data-theme', e.dataset.was); delete e.dataset.was; }));
  const tallPc = sp.viewportSize(); await sp.setViewportSize({ width: tallPc.width, height: 500 }); await wait(300); await sp.evaluate(()=> scrollTo(0, 900)); await wait(300); // (shorter than the page)
  const barAt = p => p.evaluate(()=>{ const b = document.querySelector('.top-bar'), r = b.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { y: scrollY, top: Math.round(r.top), over: b.contains(at), out: document.getElementById('signOutBtn').getBoundingClientRect().top > 0 }; });
  const pcBar = await barAt(sp); await sp.screenshot({ path: path.join(OUT, 'bar-pc.png') });
  check('on a computer the Ledger bar stays on top while scrolling, with the page behind it', pcBar.y > 0 && pcBar.top === 0 && pcBar.over && pcBar.out, JSON.stringify(pcBar));
  // (Moved by hand: Playwright's own hover scrolls the page first.)
  await sp.evaluate(()=>{ window._sc = []; addEventListener('scroll', ()=> _sc.push([scrollY, document.documentElement.scrollHeight, document.documentElement.className])); });
  const logo = await sp.evaluate(()=>{ const r = document.getElementById('filterToggle').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await sp.mouse.click(logo[0], logo[1]); await wait(700); const withMenu = Object.assign(await barAt(sp), { open: await sp.evaluate(()=> document.documentElement.classList.contains('side-open')), sc: await sp.evaluate(()=> _sc.slice(0, 4)) }); check('...and stays put when the menu opens', withMenu.open && withMenu.top === 0 && withMenu.y === pcBar.y, JSON.stringify(withMenu));
  if(await sp.isVisible('#sideDrawer')){ await sp.keyboard.press('Escape'); await wait(400); } await sp.evaluate(()=> scrollTo(0, 0)); await sp.setViewportSize(tallPc);
  await op.click('#settingsCapital'); check('the figure on top opens Capital', await until(()=> op.isVisible('#takeBtn')));
  await wait(400); await op.screenshot({ path: path.join(OUT, 'settings-capital-page.png') });
  await leaveSettings(op); await wait(300);
  await op.evaluate(()=> scrollTo(0, 700)); await wait(300); const phoneBar = await barAt(op); await op.screenshot({ path: path.join(OUT, 'bar-phone.png') });
  check('on a phone too', phoneBar.y > 0 && phoneBar.top === 0 && phoneBar.over && phoneBar.out, JSON.stringify(phoneBar));
  await op.evaluate(()=> scrollTo(0, 0)); await wait(200); await op.screenshot({ path: path.join(OUT, 'bar-phone-top.png') });
  await op.click('.capital-line');
  check('...and tapping it opens the place to take money out', await until(()=> op.isVisible('#takeBtn')));
  await op.fill('#takeAmount', '700'); check('only the profit can be taken out, not the capital', /Only ₦600 is profit/.test(await text(op, '#takeLeaves')) && await op.isDisabled('#takeBtn'), await text(op, '#takeLeaves'));
  await op.fill('#takeAmount', '5000'); check('...or past what the shop has', /more than the ₦1,800 the shop has/.test(await text(op, '#takeLeaves')), await text(op, '#takeLeaves'));
  check('its heading and the amount typed are in the profit green', await op.evaluate(()=>{ const c = s => getComputedStyle(document.querySelector(s)).color, d = document.createElement('i'); d.style.color = 'var(--profit)'; document.body.append(d); const g = getComputedStyle(d).color; d.remove(); return c('#takeHeading') === g && c('#takeAmount') === g && c('#takeNote') !== g; }));
  await op.fill('#takeAmount', '400'); await op.fill('#takeNote', 'Rent'); check('...and says what would be left', /Leaves ₦200 in profit/.test(await text(op, '#takeLeaves')));
  await op.locator('#setCatCapital').screenshot({ path: path.join(OUT, 'capital.png') });
  const inside = await op.evaluate(()=>{ const s = document.getElementById('setCatCapital').getBoundingClientRect(); return [...document.querySelectorAll('#setCatCapital input, #setCatCapital button')].filter(e => e.offsetParent).every(e =>{ const r = e.getBoundingClientRect(); return r.left >= s.left && r.right <= s.right; }); });
  check('everything stays inside the card', inside);
  await twice(op, '#takeBtn');
  check('taken out, it comes off what is above the capital', await until(async()=> /In profitTotal so far₦200Last counted Night, .*less ₦400 taken out since/.test(await text(op, '#capitalNow')) && /^This week₦400Rent.*−₦400$/.test(await text(op, '#takeList'))), await text(op, '#capitalNow') + await text(op, '#takeList'));
  // With no profit there is nothing to take out.
  await op.fill('#capitalAmount', '200000'); await op.click('#addMoneyOn'); await op.click('#capitalSaveBtn');
  check('with no profit, taking out is closed and says why, and what was taken out stays listed', await until(async()=> !(await op.isVisible('#takeBtn')) && !(await op.isVisible('#takeAmount')) && /No profit to take out right now/.test(await text(op, '#takeClosed')) && await op.isVisible('#takeList .took-item')), await text(op, '#takeClosed'));
  await op.locator('#setCatCapital').screenshot({ path: path.join(OUT, 'capital-closed.png') });
  await op.fill('#capitalAmount', '95000'); await op.click('#capitalSaveBtn');
  check('...and it opens again once there is', await until(async()=> await op.isVisible('#takeBtn') && !(await op.isVisible('#takeClosed')) && (await text(op, '#capitalDesc')) === '₦95,000'));
  // Raising the capital: money put in, or only a correction.
  check('it only asks about added money when the capital is raised', !(await op.isVisible('#addMoney')));
  await op.fill('#capitalAmount', '95500'); await op.click('#addMoneyOn'); check('...and says which it is', /I added this ₦500 to the shop/.test(await text(op, '#addMoney')) && /Only the figure changes/.test(await text(op, '#addMoneyHint')) && !(await op.isVisible('#addWhen')), await text(op, '#addMoney'));
  await op.click('#capitalSaveBtn'); check('a correction adds nothing to the reports', await until(async()=> (await text(op, '#capitalDesc')) === '₦95,500' && !/added since/.test(await text(op, '#capitalNow')) && !(await text(op, '#addList'))), await text(op, '#capitalNow'));
  await op.fill('#capitalAmount', '95000'); check('lowering it does not ask', !(await op.isVisible('#addMoney'))); await op.click('#capitalSaveBtn'); await until(async()=> (await text(op, '#capitalDesc')) === '₦95,000');
  await op.fill('#capitalAmount', '96000'); check('added money is ticked by default, with when', await op.isChecked('#addMoneyOn') && await op.isVisible('#addWhen')); await op.locator('#setCatCapital').screenshot({ path: path.join(OUT, 'capital-raise.png') });
  await op.click('#capitalSaveBtn');
  check('added money raises the capital, and what is above it stays the same', await until(async()=> /In profitTotal so far₦200Last.*plus ₦1,000 added since/.test(await text(op, '#capitalNow')) && (await text(op, '#capitalDesc')) === '₦96,000' && /Added this week₦1,000Money added.*\+₦1,000/.test(await text(op, '#addList'))), await text(op, '#capitalNow') + await text(op, '#addList'));
  await op.evaluate(()=> document.querySelectorAll('[data-theme]').forEach(e => { e.dataset.was = e.getAttribute('data-theme'); e.setAttribute('data-theme', 'night'); })); await wait(400);
  await op.locator('#setCatCapital').screenshot({ path: path.join(OUT, 'capital-dark.png') });
  await op.evaluate(()=> document.querySelectorAll('[data-was]').forEach(e => { e.setAttribute('data-theme', e.dataset.was); delete e.dataset.was; }));
  await leaveSettings(op);
  check('a report from before the money was added keeps its own profit', /Night total₦95,600In profit ›₦600/.test(await result(op)), await result(op));
  check('the report it was taken after does not change', /^Short by ₦200/.test(await verdict(op)) && !/Taken out/.test(await result(op)), await result(op));
  await sp.click('#countPart button[data-val="closing"]'); await until(()=> sp.isVisible('#handoverBtn')); await sp.click('#handoverBtn'); await fillCount(sp, { 'cash:0': 2400 }); await zeros(sp); await wait(400); await twice(sp, '#countSaveBtn');
  check('the next one expects what was taken out less, and what was added more, for staff too', await until(async()=> /Matches the handover[\s\S]*Taken out by the owner−₦400Added by the owner\+₦1,000Should have₦96,200/.test(await result(sp)) && !/Rent/.test(await result(sp))), await result(sp));
  await op.locator('#countCard').screenshot({ path: path.join(OUT, 'capital-report.png') });
  const amounts = await op.evaluate(()=> [...document.querySelectorAll('#countResult .count-box')].map(box =>{ const all = [...box.querySelectorAll('.count-line strong')], of = f => [...new Set(all.map(f))]; return { ends: of(e => Math.round(e.getBoundingClientRect().right)).length, sizes: [...new Set(all.filter(e => !e.closest('.total')).map(e => getComputedStyle(e).fontSize + getComputedStyle(e).fontWeight))].length, all: all.length }; }));
  check('in a report every amount ends on the same line, and all but the totals are one size', amounts.length > 1 && amounts.every(a => a.ends === 1 && a.sizes === 1 && a.all > 1), JSON.stringify(amounts));
  await inSettings('setCatCapital', async()=>{ check('the take out history has a heading of its own, and no Remove', await op.evaluate(()=>{ const s = document.getElementById('takeList').closest('.settings-section'); return s.querySelector('h3').textContent === 'Take out history' && !s.querySelector('button'); }));
    check('...with what was taken out in a faded red, and only the capital in a richer green that glows', await op.evaluate(()=>{ const c = q => getComputedStyle(document.querySelector(q)); return c('#takeList .took-item strong').color === 'rgb(213, 138, 132)' || c('#takeList .took-item strong').color === 'rgb(180, 97, 91)' ? c('#capitalAmount').color !== c('#takeHeading').color && c('#capitalAmount').animationName === 'capital-alive' && c('#capitalNow strong').animationName === 'none' && c('#capitalNow strong').color === c('#takeHeading').color : false; }), await op.evaluate(()=> getComputedStyle(document.querySelector('#takeList .took-item strong')).color));
    await twice(op, '#takeUndo button'); check('one entered by mistake can be undone for a few minutes', await until(async()=> !(await op.$('#takeList .took-item'))) && /₦200Last counted Night handover/.test(await text(op, '#capitalNow')), await text(op, '#capitalNow')); });
  check('...and the report goes back', await until(async()=> /₦400 less than handed over/.test(await result(sp))), await result(sp));
  await inSettings('setCatCapital', async()=>{ await twice(op, '#addList button'); check('added money entered by mistake can be removed too, and the capital goes back', await until(async()=> !(await text(op, '#addList')) && (await text(op, '#capitalDesc')) === '₦95,000'), await text(op, '#capitalDesc')); });
  check('...and so does the report', await until(async()=> /\+₦600 more than handed over/.test(await result(sp)) && !/Added by the owner/.test(await result(sp))), await result(sp));
  // ---------- a shop with one terminal ----------
  await op.click('#providerSeg [data-val="Opay"]'); await op.fill('#amount', '5000'); await op.fill('#customerFee', '100'); await op.click('#addBtn');
  await until(async()=> /OPay/.test(await text(op, '#logList')));
  const shows = (p, s) => p.isVisible(s), termBoxes = p => p.$$eval('#countFields input[data-key^="t:"]', e => e.map(x => x.dataset.key).join());
  await card(sp, 'count'); await sp.click('#countPart button[data-val="closing"]');
  for(const id of ['setCatBusiness', 'setCatCapital', 'setCatLoan', 'setCatTeam', 'setCatFees']) await inSettings(id, async()=>{
    const bad = await op.evaluate(id =>{ const body = document.querySelector(`#${id} .settings-cat-body`), b = body.getBoundingClientRect(), mid = b.left + b.width / 2, all = q => [...body.querySelectorAll(q)].filter(e => e.offsetParent);
      const off = id === 'setCatFees' ? [] : all('h3, .field > label, .field > input, .team-meta, .pdfbtn').filter(e =>{ const r = e.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - mid) > 1.5; });
      return off.concat(all('.field > input').filter(e => e.scrollWidth > e.clientWidth + 1)).map(e => e.id || e.className || e.textContent); }, id);
    check(`${id}: ${id === 'setCatFees' ? '' : 'headings, names and boxes share one centre line, and '}nothing is cut off`, !bad.length, JSON.stringify(bad));
  });
  await inSettings('setCatTerminals', async()=>{
    await op.locator('#useOpay').click();
    check('OPay can be switched off in Settings', await until(async()=> /^OPay is off/.test(await text(op, '#usesStatus'))), await text(op, '#usesStatus'));
    await op.locator('#setCatTerminals').screenshot({ path: path.join(OUT, 'one-terminal.png') });
    await op.locator('#useMoniepoint').click();
    check('...but not both of them', await op.isChecked('#useMoniepoint') && /the only one on/.test(await text(op, '#usesStatus')), await text(op, '#usesStatus'));
    check('...and Settings names only the one in use', /^Moniepoint/.test(await text(op, '#setValTerminals')) && !/OPay/.test(await text(op, '#setValTerminals')), await text(op, '#setValTerminals'));
    check('...as tiles, one for each terminal', await op.evaluate(()=>{ const v = document.getElementById('setValTerminals'), names = v.querySelector('.sr-only').textContent.split(', ').length, tiles = v.querySelectorAll('.provider-avatar').length, more = v.querySelector('.more'); return tiles > 0 && tiles + (more ? +more.textContent.slice(1) : 0) === names; }), await op.$eval('#setValTerminals', e => e.textContent));
    check('each company\'s charges open with its tile and name, and its switch is in its colour', await op.evaluate(()=>{ const heads = [...document.querySelectorAll('#setCatRates .settings-box > .term-head:first-child')], a = document.getElementById('autosaveEnabled'), was = a.checked; a.checked = true; a.style.transition = 'none'; const col = getComputedStyle(a).backgroundColor; a.checked = was; a.style.transition = ''; return heads.length === 10 && heads.every(h => h.querySelector('.provider-avatar') && h.querySelector('h3').textContent) && col === 'rgb(59, 124, 255)'; }));
    check("...OPay's rates go too, Moniepoint's stay", await op.evaluate(()=> document.querySelector('[data-rates="Opay"]').style.display === 'none' && document.querySelector('.mp-heading').closest('.settings-section').style.display === ''));
  });
  check('with one terminal there is nothing to choose when logging, and it is Moniepoint', !(await shows(op, '#providerSeg')) && await op.getAttribute('#entryCard', 'data-provider') === 'Moniepoint');
  check('...nor in the filter', await op.evaluate(()=> document.querySelector('#providerFilter').closest('.filter-group').style.display === 'none'));
  check('...and staff see the same, without signing in again', await until(async()=> !(await shows(sp, '#providerSeg'))));
  check('an OPay transaction logged before is still there', /OPay/.test(await text(op, '#logList')) && (await text(op, '#sumBaseFeeLabel')) === 'Moniepoint/OPay fee', await text(op, '#sumBaseFeeLabel'));
  await op.evaluate(d =>{ const i = document.querySelector('#countDay'); i.value = d; i.dispatchEvent(new Event('change', { bubbles: true })); }, ymd(-20)); await wait(400);
  check('a new report has no box for OPay', /t:Moniepoint/.test(await termBoxes(op)) && !/t:Opay/.test(await termBoxes(op)), await termBoxes(op));
  await op.evaluate(d =>{ const i = document.querySelector('#countDay'); i.value = d; i.dispatchEvent(new Event('change', { bubbles: true })); }, ymd(0)); await wait(400);
  // The last report gets ₦5,000 in Moniepoint, for the warning below.
  await sp.click('#countPart button[data-val="closing"]'); await sp.click('#countEditToBtn'); await sp.fill('#countFields input[data-key="t:Moniepoint"]', '5000'); await twice(sp, '#countSaveBtn');
  await until(async()=> /₦5,000/.test(await op.evaluate(()=> document.querySelector('#countResult').textContent)));
  check('the switch is in Activity', await until(async()=> /OPay switched off/.test(await op.evaluate(()=> document.querySelector('#activityList').textContent))));
  await inSettings('setCatTerminals', async()=>{ await op.locator('#useOpay').click(); check('OPay can be switched back on', await until(async()=> /^OPay is on/.test(await text(op, '#usesStatus'))));
    await op.locator('#useMoniepoint').click();
    check('one with money in it says so when it is switched off', await until(async()=> /^Moniepoint is off\. Your last report had ₦5,000 in it/.test(await text(op, '#usesStatus'))), await text(op, '#usesStatus'));
    await op.locator('#useMoniepoint').click(); await until(async()=> /^Moniepoint is on/.test(await text(op, '#usesStatus')));
    check('its switch is in its own colour', await until(()=> op.$eval('#useOpay', e => getComputedStyle(e).backgroundColor === 'rgb(23, 196, 160)')));
    await op.locator('#usePalmPay').click();
    check('another company can be switched on, with what it takes', await until(async()=> /^PalmPay is on/.test(await text(op, '#usesStatus'))) && /Withdrawal 0\.5%, ₦100 above ₦20,000Transfer ₦20/.test(await text(op, '.uses-charges[data-p="PalmPay"]')), await text(op, '.uses-charges[data-p="PalmPay"]'));
    const listed = () => op.evaluate(()=> ['usesList', 'restList'].map(l => [...document.querySelectorAll(`#${l} .uses-row input`)].map(i => i.id.slice(3)).join()).join(' | '));
    await op.locator('#useKolomoni').click(); await until(async()=> /^Kolomoni is on/.test(await text(op, '#usesStatus')));
    check('the ones in use are in a box of their own, a new one with them', /^Moniepoint,Opay,PalmPay,Kolomoni \| Nomba,FirstMonie,/.test(await listed()), await listed());
    check('...with what was said about it still under it, on the screen', await until(()=> op.evaluate(()=>{ const n = document.getElementById('usesStatus'), r = n.getBoundingClientRect(); return n.previousElementSibling.contains(document.getElementById('useKolomoni')) && r.bottom <= innerHeight && document.getElementById('useKolomoni').getBoundingClientRect().top > 0; })));
    await op.locator('#useKolomoni').click(); await until(async()=> /^Kolomoni is off/.test(await text(op, '#usesStatus')));
    check('...and one switched off goes back to the box of those not in use', /^Moniepoint,Opay,PalmPay \| Nomba,FirstMonie,Baxi,Kolomoni,/.test(await listed()), await listed());
    await op.click('.uses-charges[data-p="PalmPay"]');
    check('...Edit goes straight to its charges', await until(()=> op.isVisible('#palmpay_transfer')) && await op.evaluate(()=>{ const y = document.querySelector('[data-rates="PalmPay"]').getBoundingClientRect().top; return y > 0 && y < 300; }));
    const framed = s => op.$eval(s, e =>{ const c = getComputedStyle(e); return c.borderTopWidth !== '0px' && c.borderTopStyle === 'solid' && c.backgroundImage.includes('svg'); });
    check('figures that can be changed look it: a frame and a pencil', await framed('#palmpay_transfer') && await framed('#stampFlat') && await framed('#serviceFeeInputs input'));
    // Settings arriving from another phone while a figure is typed: that box keeps it, the rest fill in.
    const settingsDoc = () => op.evaluate(()=> Object.keys(localStorage).filter(k => /settings/i.test(k)).map(k => localStorage.getItem(k)).find(v => /customerFees/.test(v)));
    await wait(600); const other = JSON.parse(await settingsDoc()), arrives = () => emu.adminWrite(`businesses/${OWNER}/settings/shop`, { json: str(JSON.stringify(other)) });
    const type = async (sel, v) =>{ await op.focus(sel); await op.keyboard.press('Control+a'); await op.keyboard.type(v); };
    const value = sel => op.$eval(sel, e => e.value), nairaBill = await value('#billFee');
    await type('#palmpay_transfer', '15'); other.billFee = 77; await arrives();
    check('settings arriving from another phone fill the other boxes', await until(async()=> (await value('#billFee')) === '77'), await value('#billFee'));
    check('...but leave the one being typed in alone', (await value('#palmpay_transfer')) === '15' && await op.evaluate(()=> document.activeElement.id === 'palmpay_transfer'), await value('#palmpay_transfer'));
    await op.press('#palmpay_transfer', 'Tab');
    const ticked = () => op.$eval('#palmpay_transfer', e => e.classList.contains('just-saved') && getComputedStyle(e).backgroundImage.includes('circle'));
    const after = await ticked(); await op.focus('#palmpay_transfer'); const again = await ticked(); await op.press('#palmpay_transfer', 'Tab');
    check('...the pencil is a tick once a new figure is saved, and a pencil again when it is tapped', after && !again, [after, again].join());
    await wait(800); check('...and that figure is saved with the other phone\'s change', await until(async()=>{ const s = JSON.parse(await settingsDoc()); return s.rates.PalmPay.transfer === 15 && s.billFee === 77; }));
    await op.focus('#billFee'); Object.assign(other, JSON.parse(await settingsDoc())); other.billFee = Number(nairaBill.replace(/,/g, '')); await arrives(); await wait(700);
    const held = await value('#billFee'); await op.press('#billFee', 'Tab');
    check('a box only tapped takes the new figure once it is left', held === '77' && await until(async()=> (await value('#billFee')) === nairaBill), held + ' / ' + await value('#billFee')); });
  await inSettings('setCatFees', async()=>{
    const settingsDoc = () => op.evaluate(()=> Object.keys(localStorage).filter(k => /settings/i.test(k)).map(k => localStorage.getItem(k)).find(v => /customerFees/.test(v)));
    const was = await op.$eval('.svcfee-input[data-tier="500"]', e => e.value), other = JSON.parse(await settingsDoc()), box = '.svcfee-input[data-tier="500"]';
    await op.focus(box); await op.keyboard.press('Control+a'); await op.keyboard.type('1234'); other.customerFees[1000] = 321; await emu.adminWrite(`businesses/${OWNER}/settings/shop`, { json: str(JSON.stringify(other)) });
    check('a service fee being typed is kept too, with the others filled in', await until(()=> op.$eval('.svcfee-input[data-tier="1000"]', e => e.value === '321')) && await op.$eval(box, e => e.value === '1,234' && e === document.activeElement), await op.$eval(box, e => e.value));
    await op.press(box, 'Tab'); check('...and saved', await until(async()=> JSON.parse(await settingsDoc()).customerFees[500] === 1234));
    await op.fill(box, was); await op.press(box, 'Tab'); });
  await op.click('#providerSeg [data-val="PalmPay"]'); await op.click('#typeSeg [data-val="Transfer"]'); await op.fill('#amount', '5000'); await op.fill('#customerFee', '100');
  check('the charge set for it is what is taken off', await until(async()=> /₦16\.1/.test(await op.textContent('#entryCard'))), (await op.textContent('#entryCard')).match(/₦1\d[\d.]*/g)?.join() || '');
  check('staff can log with it too', await until(()=> shows(sp, '#providerSeg [data-val="PalmPay"]')));
  await op.fill('#amount', ''); await op.fill('#customerFee', ''); await op.click('#typeSeg [data-val="Withdrawal"]'); await op.click('#providerSeg [data-val="Moniepoint"]');
  check('the filter has the same tiles, in full rows', await op.evaluate(()=>{ const f = document.querySelector('#providerFilter'), on = [...f.children].filter(b => b.style.display !== 'none'); return on.length === 4 && on.slice(1).every(b => b.querySelector('.provider-avatar')) && f.style.getPropertyValue('--across') === '4'; }));
  check('...and count it in Daily Reports', await until(async()=> /t:PalmPay/.test(await termBoxes(op))), await termBoxes(op));
  await inSettings('setCatTerminals', async()=>{ await op.locator('#usePalmPay').click(); await until(async()=> /^PalmPay is off/.test(await text(op, '#usesStatus'))); });
  check('...and is back for everyone', await shows(op, '#providerSeg') && await until(()=> shows(sp, '#providerSeg')));
  // ---------- opening again ----------
  await op.evaluate(()=> scrollTo(0, 40)); await wait(300);
  await op.reload(); await op.waitForSelector('#appWrap', { state: 'visible', timeout: 20000 }); await wait(1200);
  check('Ledger opens at the top after a reload, not part-way down', await op.evaluate(()=> scrollY === 0), String(await op.evaluate(()=> scrollY)));
  // ---------- a refresh stays on the page it was done on ----------
  const refresh = async ()=>{ await op.reload(); await op.waitForSelector('#appWrap', { state: 'visible', timeout: 20000 }); await wait(900); };
  const at = () => op.evaluate(()=> [document.querySelector('#settingsCard.settings-full') ? document.getElementById('settingsTitle').textContent : '', document.querySelector('#activityCard.tips-full') ? 'Activity' : '', document.getElementById('sideDrawer').classList.contains('open') ? 'menu' : ''].join('/'));
  await op.click('#filterToggle'); await op.click('#settingsToggle'); await op.click('#setCatCapital .settings-row'); await wait(300);
  await refresh(); check('a refresh inside Settings > Capital stays there', (await at()) === 'Capital//menu' && await op.isVisible('#capitalAmount'), await at());
  check('...with the figures in place', await until(async()=> (await op.inputValue('#capitalAmount')) !== ''), await op.inputValue('#capitalAmount'));
  await op.goBack(); await wait(400); check('...Back still goes to the Settings list', (await at()) === 'Settings//menu', await at());
  await refresh(); check('...which a refresh stays on too', (await at()) === 'Settings//menu', await at());
  await op.goBack(); await wait(400); check('...then to the menu', (await at()) === '//menu', await at());
  await op.click('#activityToggle'); await wait(300); await refresh(); check('a refresh in Activity stays there', (await at()) === '/Activity/menu', await at());
  await op.goBack(); await wait(400); await op.goBack(); await wait(400); check('...and Back leads out to the main screen', (await at()) === '//', await at());
  await op.evaluate(()=>{ const c = document.getElementById('countContent'); if(c.style.display !== 'block') document.getElementById('countToggle').click(); document.getElementById('countCard').scrollIntoView(); }); await wait(400);
  const cardTop = () => op.evaluate(()=> Math.round(document.getElementById('countCard').getBoundingClientRect().top)), topWas = await cardTop();
  const was = await op.evaluate(()=> Math.round(scrollY)); await refresh();
  check('a refresh with Daily Reports open keeps it open, at the same place', await op.isVisible('#countPart') && await until(()=> op.evaluate(y => Math.abs(scrollY - y) < 60, was)), was + ' / ' + await op.evaluate(()=> scrollY));
  await wait(1500); check('...and has not moved once everything is loaded', Math.abs(await cardTop() - topWas) <= 2, topWas + ' / ' + await cardTop());
  // ---------- shortages by staff ----------
  const V = v => typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : Array.isArray(v) ? { arrayValue: { values: v.map(V) } } : { mapValue: { fields: F(v) } };
  const F = o => Object.fromEntries(Object.entries(o).map(([k, v])=> [k, V(v)]));
  const rep = (by, ago, cash, more) => Object.assign({ by, atMs: Math.round(Date.now() - ago * 86400e3), cash, cashParts: [cash], terminals: [], profit: 0, txCount: 0, pending: 0 }, more);
  const over = part => ({ basePart: part, basePending: 0, baseProfit: 0, added: 0, takenOut: 0 });
  await emu.adminWrite(`businesses/${OWNER}/counts/${ymd(-20)}`, F({ day: ymd(-20), opening: rep(STAFF, 20.4, 100000), closing: rep(STAFF, 20, 98500, over('opening')) }));
  await emu.adminWrite(`businesses/${OWNER}/counts/${ymd(-21)}`, F({ day: ymd(-21), opening: rep(STAFF, 21.4, 100000), closing: rep(STAFF, 21, 101000, over('opening')) }));
  await emu.adminWrite(`businesses/${OWNER}/counts/${ymd(-22)}`, F({ day: ymd(-22), opening: rep(OWNER, 22.4, 99300, { from: { day: ymd(-23), part: 'closing', by: STAFF, total: 100000, profit: 0 } }) }));
  const person = (p, who) => p.evaluate(w =>{ const e = [...document.querySelectorAll('#shortList > .short-item')].find(x => x.querySelector('span').firstChild.textContent === w); return e ? { all: e.textContent, sum: e.querySelector('strong').textContent, lines: [...e.querySelectorAll('.past-report')].map(l => l.dataset.day + ' ' + l.dataset.part + ' ' + l.querySelector('strong').textContent) } : null; }, who);
  check('a short report counts against whoever saved it', await until(async()=> (await person(op, 'Helper'))?.lines.includes(`${ymd(-20)} closing −₦1,500`)), JSON.stringify(await person(op, 'Helper')));
  const helper = await person(op, 'Helper'), money = t => +t.replace(/[^\d.]/g, '');
  check('...the total is the sum of theirs, and money over is not in it', money(helper.sum) === helper.lines.reduce((a, l)=> a + money(l.split('₦')[1]), 0) && !helper.lines.some(l => l.startsWith(ymd(-21))) && /Short in \d+ of \d+ reports/.test(helper.all), JSON.stringify(helper));
  await until(async()=> (await person(op, 'At handovers'))?.lines.includes(`${ymd(-22)} opening −₦700`));
  const handed = await person(op, 'At handovers');
  check('less than was handed over is kept apart, on nobody\'s total', !!handed && handed.lines.includes(`${ymd(-22)} opening −₦700`) && /Helper to Boss/.test(handed.all) && !JSON.stringify(await person(op, 'Boss')).includes(ymd(-22)), JSON.stringify(handed));
  check('staff do not see it', !(await sp.isVisible('#shortWrap')) && (await sp.textContent('#shortList')) === '');
  await op.evaluate(()=>{ document.getElementById('shortWrap').open = true; document.querySelectorAll('#shortList details').forEach(d => d.open = true); });
  await op.click(`#shortList .past-report[data-day="${ymd(-20)}"]`);
  check('tapping one opens that report', await until(()=> op.evaluate(d => document.getElementById('countDay').value === d, ymd(-20))));
  // ---------- a reminder on WhatsApp ----------
  await op.evaluate(()=>{ if(!document.querySelector('#pendingList').offsetParent) document.getElementById('pendingToggle').click(); });
  await owe(op, 'Late & Co', '4500', ymd(-9), ymd(-3)); await until(async()=> /Late & Co/.test(await text(op, '#pendingList')));
  const wa = async name => { const item = op.locator(`.owed-item:has-text("${name}")`), a = item.locator('.owed-wa'); if(!(await a.count())) await item.locator('.owed-ways').click({ timeout: 2000 }); return { to: new URL(await a.getAttribute('href')), blank: await a.getAttribute('target') }; };
  const late = await wa('Late & Co');
  check('Remind opens WhatsApp with the message written', late.to.origin + late.to.pathname === 'https://wa.me/2348031234567' && late.blank === '_blank' && /^\*PAYMENT REMINDER\*\n\*From:\* Test Shop\n\nHello Late & Co,\n\nThis is a reminder about the money you are yet to pay back\.\n\n\*Date given:\* \w+day, \d{1,2} [A-Z][a-z]+ \d{4}\n\*Amount given:\* ₦4,500\n\*Balance left:\* ₦4,500\n\*Pay back by:\* \w+day, \d{1,2} [A-Z][a-z]+ \d{4} \(OVERDUE\)\n\nThank you\.$/.test(late.to.searchParams.get('text')), late.to.searchParams.get('text'));
  check('the form closes again once one is added', !(await op.isVisible('#pendingForm')));
  await op.click('#pendingNewBtn'); await op.fill('#pendingName', 'No Phone'); await op.fill('#pendingAmount', '100');
  for(const bad of ['0803 123', 'call her', '0103 123 4567']){ await op.fill('#pendingPhone', bad); await op.click('#pendingAddBtn'); check(`a number like "${bad}" is not taken`, /That phone number isn't right/.test(await text(op, '#pendingStatus')) && await op.isVisible('#pendingForm')); }
  await op.fill('#pendingPhone', '+234 0805-555 0000'); await op.click('#pendingAddBtn');
  check('one with the country code is', await until(async()=> (await wa('No Phone')).to.pathname === '/2348055550000') && /0805 555 0000/.test(await op.locator('.owed-item:has-text("No Phone")').textContent()));
  const saidNow = (await wa('No Phone')).to.searchParams.get('text');
  check('one added on the day it was given says the time too', /\*Date given:\* \w+day, \d{1,2} [A-Z][a-z]+ \d{4} at \d{1,2}:\d{2}\s[AP]M\n\*Amount given:\* ₦100\n\*Balance left:\* ₦100\n\nThank you\.$/.test(saidNow), saidNow);
  const partly = op.locator('.owed-item:has-text("No Phone")'); await partly.locator('.owed-some').click(); await op.fill('#pendingPartAmount', '40'); await partly.locator('.owed-save').click();
  check('...and what has been paid so far', await until(async()=> /\*Amount given:\* ₦100\n\*Paid so far:\* ₦40\n\*Balance left:\* ₦60\n/.test((await wa('No Phone')).to.searchParams.get('text'))), (await wa('No Phone')).to.searchParams.get('text'));
  await emu.adminWrite(`businesses/${OWNER}/pending/old`, Object.assign(F({ name: 'Old One', amount: 700, givenDay: ymd(-1), paid: 0, loggedBy: OWNER }), { payments: { arrayValue: {} }, settled: { booleanValue: false }, deleted: { booleanValue: false }, dueDay: { nullValue: null }, lastPaidAt: { nullValue: null }, createdAt: { timestampValue: new Date().toISOString() } }));
  const oldOne = sp.locator('.owed-item:has-text("Old One")');
  check('one added before has no number yet, so there is no Remind', await until(async()=> /Old One/.test(await text(op, '#pendingList'))) && (await op.locator('.owed-item:has-text("Old One") .owed-remind').count()) === 0 && !/Add number/.test(await text(op, '#pendingList')));
  await oldOne.locator('.owed-edit').click(); await sp.fill('#pendingEditPhone', '08077778888'); await sp.click('.owed-edit-save');
  check('...and once staff add it with Edit, the owner can remind them', await until(async()=> (await wa('Old One')).to.pathname === '/2348077778888'));
  check('staff have no Remove button', (await sp.locator('.owed-remove').count()) === 0);
  // The number can wait, and be taken out again.
  await op.click('#pendingNewBtn'); await op.fill('#pendingName', 'Later On'); await op.fill('#pendingAmount', '250'); await op.click('#pendingAddBtn');
  const laterOn = op.locator('.owed-item:has-text("Later On")'), saveNumber = async n =>{ await laterOn.locator('.owed-edit').click(); await op.fill('#pendingEditPhone', n); await op.click('.owed-edit-save'); };
  check('a customer can be added without a phone number', await until(async()=> (await laterOn.count()) === 1) && !(await op.isVisible('#pendingForm')) && (await laterOn.locator('.owed-remind').count()) === 0, await text(op, '#pendingStatus'));
  check('...the date given stands out from the rest', await until(()=> laterOn.locator('.given').evaluate(e => /^Given: \d/.test(e.textContent) && getComputedStyle(e).color !== getComputedStyle(e.parentNode).color))); // (the list may be redrawn as the entry reaches the server)
  await saveNumber('08012345678');
  check('...the number is added later with Edit', await until(async()=> /0801 234 5678/.test(await laterOn.textContent()) && (await laterOn.locator('.owed-remind').count()) === 1));
  await saveNumber('');
  check('...and can be taken out again', await until(async()=> !/0801 234 5678/.test(await laterOn.textContent()) && (await laterOn.locator('.owed-remind').count()) === 0) && /Changes saved/.test(await text(op, '#pendingStatus')), await text(op, '#pendingStatus'));
  check('the total says how many are overdue', /· [1-9]\d* overdue$/.test(await text(op, '#pendingTotal')), await text(op, '#pendingTotal'));
  const lateOne = op.locator('.owed-item:has-text("Late & Co")');
  if(!(await lateOne.locator('.owed-reach').count())) await lateOne.locator('.owed-ways').click();
  check('Remind gives the owner two ways: call and WhatsApp', await until(async()=> (await lateOne.locator('.owed-reach a').allTextContents()).join() === 'Call,WhatsApp') && (await lateOne.locator('.owed-call').getAttribute('href')) === 'tel:+2348031234567');
  const edges = sel => lateOne.locator(sel).evaluate(e =>{ const r = e.getBoundingClientRect(); return [r.left, r.right, r.height].map(Math.round).join(); });
  check('Remind and Remove are the same size, one above the other', (await edges('.owed-ways')) === (await edges('.owed-remove')), (await edges('.owed-ways')) + ' / ' + (await edges('.owed-remove')));
  check('on a computer there is no WhatsApp Business choice', (await op.locator('.owed-wa-now, .owed-wa-ask').count()) === 0);
  await lateOne.locator('.owed-ways').click();
  check('...and closes them when tapped again', await until(async()=> (await op.locator('.owed-reach').count()) === 0));
  // Staff remind the business owner, never the customer.
  const lateStaff = sp.locator('.owed-item:has-text("Late & Co")'), biz = more => emu.adminWrite(`businesses/${OWNER}`, Object.assign({ name: str('Test Shop'), ownerUid: str(OWNER), ownerName: str('Boss'), approved: { booleanValue: true } }, more));
  await sp.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const staffWays = async ()=> (await lateStaff.locator('.owed-reach a, .owed-reach button').allTextContents()).join();
  await lateStaff.locator('.owed-ways').click();
  check('with no number for the owner, staff can still copy the message', (await staffWays()) === 'Copy message' && (await lateStaff.locator('.owed-ways').textContent()) === 'Remind owner', await staffWays());
  const cols = async sel => (await lateStaff.locator(sel).evaluateAll(b => b.map(x =>{ const r = x.getBoundingClientRect(); return [r.left, r.right].map(Math.round).join('-'); }))).join();
  await biz({ ownerPhone: str('08099990000') });
  check("staff's Remind goes to the business owner, or can be copied", await until(async()=> (await staffWays()) === 'Copy message,WhatsApp' && /^https:\/\/wa\.me\/2348099990000\?/.test(await lateStaff.locator('.owed-wa').getAttribute('href'))), await staffWays());
  check('their buttons line up in the same two columns', (await cols('.owed-actions button')) === [await cols('.owed-reach > *'), await cols('.owed-reach > *')].join() && (await lateStaff.locator('.owed-actions button').allTextContents()).join() === 'Paid in full,Part payment,Edit,Remind owner', await cols('.owed-actions button') + ' / ' + await cols('.owed-reach > *'));
  const told = new URL(await lateStaff.locator('.owed-wa').getAttribute('href')).searchParams.get('text');
  check('...saying who owes, how much and when it was due', /^\*PENDING PAYMENT REMINDER\*\n\*From:\* Helper \(Test Shop\)\n\nHello Boss,\n\nThis is a reminder about a customer who still has money to pay back\.\n\n\*Customer:\* Late & Co\n\*Phone number:\* 0803 123 4567\n\*Date given:\* \w+day, \d{1,2} [A-Z][a-z]+ \d{4}\n\*Amount given:\* ₦4,500\n\*Balance left:\* ₦4,500\n\*Pay back by:\* \w+day, \d{1,2} [A-Z][a-z]+ \d{4} \(OVERDUE\)\n\nThank you\.$/.test(told), told);
  await lateStaff.locator('.owed-copy').click();
  check('Copy message says it is copied', await until(async()=> /^Copied ✓/.test(await staffWays())), await staffWays());
  const plain = told.replace(/\*/g, ''), same = x => x.replace(/\r/g, '') === plain;
  check('...and it is the same message, ready to paste, without the marks for bold', same(await sp.evaluate(()=> navigator.clipboard.readText())));
  check('...then the button is ready again', await until(async()=> /^Copy message/.test(await staffWays()), 5000), await staffWays());
  await sp.evaluate(()=>{ navigator.clipboard.writeText = ()=> Promise.reject(new Error('blocked')); document.addEventListener('copy', ()=>{ window.oldWay = document.activeElement.value; }); });
  await lateStaff.locator('.owed-copy').click();
  check('...on an older phone too', await until(async()=> /^Copied ✓/.test(await staffWays())) && same(await sp.evaluate(()=> window.oldWay)), await staffWays());
  const to = await sp.$$eval('.owed-item a', a => a.map(x => x.href));
  check('...and nothing on a staff phone writes to or calls a customer', to.length === 1 && to.every(h => h.startsWith('https://wa.me/2348099990000?')), String(to.length));
  // A phone with WhatsApp Business: chosen once, then remembered.
  for(const [phone, ua, right] of [
    ['an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', h => h.startsWith('whatsapp-smb://send?phone=2348031234567&text=*PAYMENT%20REMINDER*%0A*From%3A*%20Test%20Shop%0A%0AHello%20Late%20%26%20Co%2C')],
    ['an Android phone', 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36', h => h.startsWith('intent://send?phone=2348031234567&text=*PAYMENT%20REMINDER*%0A*From%3A*%20Test%20Shop%0A%0AHello%20Late%20%26%20Co%2C') && /#Intent;scheme=whatsapp;package=com\.whatsapp\.w4b;S\.browser_fallback_url=https%3A%2F%2Fwa\.me%2F2348031234567[^;]*;end$/.test(h)]]){
    const cdp = await op.context().newCDPSession(op); await cdp.send('Emulation.setUserAgentOverride', { userAgent: ua });
    await op.evaluate(()=> localStorage.removeItem('ledger_whichWhatsApp'));
    const openIt = async ()=>{ await op.goto(PAGE); await op.waitForSelector('#appWrap', { state: 'visible', timeout: 20000 }); await op.evaluate(()=>{ if(!document.querySelector('#pendingList').offsetParent) document.getElementById('pendingToggle').click(); }); await lateOne.locator('.owed-ways').click(); };
    const names = async ()=> (await lateOne.locator('.owed-reach a, .owed-reach button').allTextContents()).join(), link = n => lateOne.locator('.owed-wa').nth(n || 0).getAttribute('href');
    await openIt(); await lateOne.locator('.owed-wa-ask').click();
    check(`${phone} asks which WhatsApp the first time`, /Which WhatsApp/.test(await lateOne.textContent()) && (await names()) === 'WhatsApp,WhatsApp Business' && /^https:\/\/wa\.me\//.test(await link()) && right(await link(1)), await names() + ' ' + await link(1));
    await op.evaluate(()=> document.addEventListener('click', e =>{ const a = e.target.closest('.owed-wa'); if(a){ window.wentTo = a.href; e.preventDefault(); } })); // the test has no WhatsApp to open
    await lateOne.locator('.owed-wa').nth(1).click();
    check('...opens the one tapped, at the same customer and message', right(await op.evaluate(()=> window.wentTo)));
    await openIt();
    check('...and remembers it, without asking again', (await names()) === 'Call,WhatsApp Business' && right(await link()), await names());
    await op.click('.owed-wa-now button');
    check('...until it is changed under the list', (await names()) === 'Call,WhatsApp' && /^https:\/\/wa\.me\//.test(await link()) && /Reminders open in WhatsApp\. /.test(await op.textContent('.owed-wa-now')));
    await cdp.detach();
  }
  {
    const cdp = await sp.context().newCDPSession(sp); await cdp.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
    await sp.goto(PAGE); await sp.waitForSelector('#appWrap', { state: 'visible', timeout: 20000 }); await sp.evaluate(()=>{ if(!document.querySelector('#pendingList').offsetParent) document.getElementById('pendingToggle').click(); });
    const mine = sp.locator('.owed-item:has-text("Late & Co")'); await mine.locator('.owed-ways').click(); await mine.locator('.owed-wa-ask').click();
    check('staff are asked too, the first time they tap WhatsApp', (await mine.locator('.owed-reach a').allTextContents()).join() === 'WhatsApp,WhatsApp Business');
    await sp.evaluate(()=> document.addEventListener('click', e =>{ if(e.target.closest('.owed-wa')) e.preventDefault(); }));
    await mine.locator('.owed-wa').nth(1).click();
    check('...after which it is remembered', await until(async()=> (await mine.locator('.owed-reach a, .owed-reach button').allTextContents()).join() === 'Copy message,WhatsApp Business' && /^whatsapp-smb:\/\/send\?phone=2348099990000&/.test(await mine.locator('.owed-wa').getAttribute('href'))));
    await cdp.detach();
    await sp.evaluate(()=> localStorage.removeItem('ledger_whichWhatsApp'));
  }
  // ---------- the emails to the owner (the email service itself has its own tests) ----------
  const posts = [], up = { ok: true };
  for(const p of [op, sp]) await p.context().route('http://127.0.0.1:8787/**', r =>{
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if(r.request().method() === 'POST') posts.push({ path: new URL(r.request().url()).pathname, body: JSON.parse(r.request().postData()), ok: up.ok });
    return r.fulfill({ status: up.ok ? 200 : 502, headers: cors, contentType: 'application/json', body: '{}' });
  });
  const mails = path => posts.filter(x => x.path === path && x.ok), week = ago => emu.adminWrite(`businesses/${OWNER}/settings/backup`, F({ atMs: Date.now() - ago * 86400e3, count: 5 }));
  await week(2);
  for(const p of [op, sp]) await p.evaluate(()=> Object.keys(localStorage).filter(k => k.startsWith('ledger_summaryDue_')).forEach(k => localStorage.removeItem(k))); // left by the reports saved above
  await op.goto(PAGE + '&mail=1'); await op.waitForSelector('#appWrap', { state: 'visible', timeout: 20000 });
  await op.evaluate(()=> document.querySelector('#periodTabs button[data-val="all"]').click()); await wait(5000);
  check('no backup is sent when the last one is under a week old', mails('/backup').length === 0, String(posts.length));
  await week(8);
  check('a week after the last one, the next goes by itself', await until(()=> mails('/backup').length === 1, 10000), String(mails('/backup').length));
  const sentFile = mails('/backup')[0], csv = sentFile ? Buffer.from(sentFile.body.file, 'base64').toString() : '';
  check('...with every transaction in it', /^\ufeffDate,Time,Provider/.test(csv) && csv.trim().split('\n').length === sentFile.body.count + 1 && sentFile.body.count > 0 && sentFile.body.from === null, csv.slice(0, 80));
  await wait(4000); check('...only once', mails('/backup').length === 1, String(mails('/backup').length));
  await op.click('#filterToggle'); await op.click('#settingsToggle'); await op.click('#setCatBackup .settings-row');
  check('Settings says when it went', await until(async()=> /Last sent .+, with \d+ transactions?\.$/.test(await text(op, '#autoBackupHint'))), await text(op, '#autoBackupHint'));
  const knob = () => op.evaluate(()=>{ const i = document.getElementById('autoBackup'); i.style.transition = 'none'; return getComputedStyle(i).backgroundColor + ' ' + getComputedStyle(i, '::after').backgroundColor; });
  check('a switch that is on is black with a white knob in day mode', (await knob()) === 'rgb(0, 0, 0) rgb(255, 255, 255)', await knob());
  await op.click('#autoBackup'); await week(9); await wait(4000);
  check('switched off, none goes', mails('/backup').length === 1, String(mails('/backup').length));
  await op.click('#mailBackupBtn');
  check('Email a backup now sends one all the same', await until(async()=> /^Sent to /.test(await text(op, '#mailBackupStatus'))) && mails('/backup').length === 2, await text(op, '#mailBackupStatus'));
  up.ok = false; await op.click('#mailBackupBtn');
  check('...and says so when it could not', await until(async()=> /Couldn't send it/.test(await text(op, '#mailBackupStatus'))), await text(op, '#mailBackupStatus'));
  // The Night report, saved by staff while the emails can't go out.
  await emu.adminWrite(`businesses/${OWNER}/counts/${ymd(0)}`, F({ day: ymd(0), opening: rep(OWNER, 0.01, 100000) }));
  await sp.goto(PAGE + '&mail=1'); await sp.waitForSelector('#appWrap', { state: 'visible', timeout: 20000 }); await wait(1000);
  if(!await sp.isVisible('#countPart')) await sp.click('#countToggle');
  await sp.click('#countPart button[data-val="closing"]'); await sp.waitForSelector('#countFields input[data-key^="cash"]');
  for(const box of await sp.locator('#countFields input').all()) await box.fill('0');
  await sp.fill('#countFields input[data-key^="cash"]', '50000'); await twice(sp, '#countSaveBtn');
  check('the Night report tries to send the summary', await until(()=> posts.some(x => x.path === '/summary' && !x.ok)));
  check('...and to alert the owner that it is off', await until(()=> posts.some(x => x.path === '/alert' && !x.ok)));
  up.ok = true;
  check('...and sends it once it can', await until(()=> mails('/summary').length === 1, 10000), JSON.stringify(posts.map(x => x.path + x.ok)));
  const s = mails('/summary')[0] ? mails('/summary')[0].body : {};
  check('...with the day\'s figures', s.business === OWNER && s.day === ymd(0) && s.figures.count > 0 && s.figures.owing > 0 && s.figures.overdue > 0 && typeof s.diffs.closing === 'number' && !/Late/.test(JSON.stringify(s)), JSON.stringify({ ...s, idToken: '' }));
  await wait(4000); check('...once', mails('/summary').length === 1, String(mails('/summary').length));
  const alerted = mails('/alert')[0] ? mails('/alert')[0].body : {};
  check('...and the alert too, once, with what it is off by', mails('/alert').length === 1 && alerted.business === OWNER && alerted.day === ymd(0) && alerted.part === 'closing' && alerted.diff === s.diffs.closing && Math.abs(alerted.diff) >= 1, JSON.stringify({ ...alerted, idToken: '' }));
  // Switching the alerts on, with the phone's own service stood in for.
  await op.evaluate(()=>{ window.phoneSub = null; const sub = { endpoint: 'https://web.push.apple.com/x1', toJSON: () => ({ endpoint: 'https://web.push.apple.com/x1', keys: { p256dh: 'BKey', auth: 'aKey' } }), unsubscribe: async ()=>{ window.phoneSub = null; return true; } };
    Object.defineProperty(navigator.serviceWorker, 'ready', { configurable: true, get: () => Promise.resolve({ pushManager: { getSubscription: async ()=> window.phoneSub, subscribe: async o =>{ window.subscribedWith = o; return window.phoneSub = sub; } } }) });
    window.allowed = 'denied'; Object.defineProperty(Notification, 'permission', { configurable: true, get: () => window.allowed }); Notification.requestPermission = async ()=> window.allowed; });
  const phones = async ()=>{ const d = await (await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/settings/alerts`, { headers: { Authorization: 'Bearer owner' } })).json(); return d.fields ? JSON.parse(d.fields.phones.stringValue) : []; };
  await op.click('#phoneAlerts'); check('alerts that the phone blocks are not switched on, and it says why', await until(async()=> /Alerts are blocked/.test(await text(op, '#phoneAlertsHint'))) && !(await op.isChecked('#phoneAlerts')) && !(await phones()).length, await text(op, '#phoneAlertsHint'));
  // The phone's service fails: it is tried once more, then the reason is given.
  await op.evaluate(async ()=>{ window.allowed = 'granted'; const reg = await navigator.serviceWorker.ready, real = reg.pushManager.subscribe; window.tries = 0; window.failing = 2;
    Object.defineProperty(navigator.serviceWorker, 'ready', { configurable: true, get: () => Promise.resolve({ pushManager: { getSubscription: async ()=> window.phoneSub, subscribe: async o =>{ window.tries++; if(window.failing-- > 0) throw new DOMException('Registration failed - push service error', 'AbortError'); return real(o); } } }) }); });
  await op.click('#phoneAlerts'); check("alerts that can't reach the phone's service are tried twice, then say so", await until(async()=> /couldn't connect to its alert service/.test(await text(op, '#phoneAlertsHint'))) && await op.evaluate(()=> window.tries) === 2 && !(await op.isChecked('#phoneAlerts')) && !(await phones()).length, await text(op, '#phoneAlertsHint'));
  await op.evaluate(()=>{ window.failing = 2; Object.defineProperty(navigator, 'brave', { configurable: true, value: {} }); }); await op.click('#phoneAlerts'); check('...and in Brave, which switch to turn on', await until(async()=> /Use Google services for push messaging/.test(await text(op, '#phoneAlertsHint'))), await text(op, '#phoneAlertsHint'));
  await op.evaluate(()=>{ delete navigator.brave; window.failing = 1; }); // only the first try now
  await op.click('#phoneAlerts');
  check('allowed, this phone is on the list', await until(async()=> (await op.isChecked('#phoneAlerts')) && (await phones()).length === 1) && (await phones())[0].p256dh === 'BKey' && await op.evaluate(()=> window.subscribedWith.userVisibleOnly && window.subscribedWith.applicationServerKey.length === 65), JSON.stringify(await phones()));
  await op.locator('#phoneAlerts').scrollIntoViewIfNeeded(); await op.screenshot({ path: path.join(OUT, 'alerts-settings.png') });
  await op.click('#phoneAlerts'); check('...and off it when switched off', await until(async()=> !(await phones()).length) && !(await op.isChecked('#phoneAlerts')));
  await op.click('#dailySummary'); await wait(1500);
  await sp.click('#countEditBtn'); await sp.fill('#countFields input[data-key^="cash"]', '51000'); await twice(sp, '#countSaveBtn'); await wait(4000);
  check('with the summary switched off, none goes', mails('/summary').length === 1, String(mails('/summary').length));
  const allTx = (await (await fetch(`${emu.DB}/v1/projects/${emu.PROJECT}/databases/(default)/documents/businesses/${OWNER}/transactions?pageSize=300`, { headers: { Authorization: 'Bearer owner' } })).json()).documents.map(d => d.fields), movedTx = allTx.filter(t => t.countIn);
  check('every transaction moved to another report is marked as changed, so other phones see it', movedTx.length > 0 && movedTx.every(t => t.changedAt), `${movedTx.filter(t => t.changedAt).length} of ${movedTx.length}`);
  check('no page errors', errs.length === 0, errs.join(' | ').slice(0, 400));
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  await b.close(); process.exit(failures ? 1 : 0);
})().catch(e=>{ console.error('CRASH', e); process.exit(2); });
