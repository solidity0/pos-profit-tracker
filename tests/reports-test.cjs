// Daily Reports against thousands of made-up days. Every sum a report uses is read from app.js
// itself; a pretend shop keeps the true cash. When all that happened was written down, each report
// has to balance, whatever the order. Run via ./run.sh.
const src = require('fs').readFileSync(require('path').join(__dirname, '../app.js'), 'utf8').replace(/\r/g, '');
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };
function take(name){
  const fn = src.match(new RegExp(`^  function ${name}\\(`, 'm'));
  if(fn) return src.slice(fn.index, src.indexOf('\n  }\n', fn.index) + 5);
  const c = src.match(new RegExp(`^  const (?:[^\\n=]*, )?${name} =|^  const [^\\n]*, ${name} = `, 'm'));
  if(!c) throw new Error('not found in app.js: ' + name);
  let end = c.index, depth = 0;
  for(;;){ const n = src.indexOf('\n', end + 1), line = src.slice(end, n); depth += (line.match(/[{(\[]/g) || []).length - (line.match(/[})\]]/g) || []).length; end = n; if(depth <= 0 && /;\s*(\/\/.*)?$/.test(line)) break; }
  return src.slice(c.index, end + 1);
}
const NAMES = ['money2', 'allPending', 'owedLeft', 'pendingOn', 'balances', 'PARTS', 'isHandover', 'loggerOf', 'partsIn', 'partBefore', 'partAfter', 'lastReportBefore', 'handedFrom', 'profitSince', 'reportRank', 'profitTakenAt', 'hadIt', 'movedTx', 'movedProfit',
  'handedProfit', 'noLoan', 'partNo', 'loanFor', 'loanIn', 'loanBetween', 'movedBetween', 'tookBetween', 'handedMoved', 'dayProfit', 'reportBase', 'reportPending', 'OLD_PAID_WITHIN', 'oldPaid', 'pendingFixed', 'oldPaidBetween', 'savedPending', 'keepsMoment', 'pendingToSave', 'fillReport', 'comparedWith', 'countCompare', 'diffOf', 'broughtUp',
  'lettersApart', 'terminalStem', 'terminalKind', 'cashPartsOf', 'firstAt', 'PART_NAMES', 'countSlips', 'countUnmoved', 'measuredFrom', 'whyOff', 'countDoubts', 'reportFor', 'lateHtml'];
const code = [...new Set(NAMES.map(take))].join('\n');
let NOW = 0;
class Clock extends Date { constructor(...a){ if(a.length) super(...a); else super(NOW); } static now(){ return NOW; } }
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const app = new Function('Date', 'dayKey', 'toDateInputValue', 'fmt', 'dayText', 'stampText', 'providerDisplay', `let pendingOpen = [], pendingRecent = [], counts = {}, transactions = [], settings = {}, currentUser = null, movedFrom = null, moved = [];
const role = 'owner', signedFmt = fmt;
const countTerminals = () => [], PROVIDERS = [];  // what a transfer costs is checked in ask-test.cjs
${code}
return { set: o =>{ counts = o.counts; transactions = o.tx.slice(); settings = o.settings; currentUser = { uid: o.user }; pendingOpen = o.pending; }, fillReport, diffOf, countCompare, partBefore, comparedWith, oldPaid, whyOff, countDoubts, lateHtml, reportFor, isHandover, PARTS, partsIn };`)(Clock, dayKey, dayKey, n => '₦' + n.toLocaleString('en-US'), d => d, ms => dayKey(new Date(ms)) + ' · ' + new Date(ms).toTimeString().slice(0, 5), p => p === 'Opay' ? 'OPay' : p);

function rng(seed){ return ()=>{ seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const ORDER = [['opening', 6.5], ['openingTo', 8], ['afternoon', 12], ['afternoonTo', 13], ['evening', 17.5], ['eveningTo', 19], ['closing', 22]];
let once = null, moves = false, looked = 0;
// Every transaction counts in one report and no more: what the reports say they made is what is listed under them in
// Transactions in Reports, and whatever no report has yet is pointed out under the newest one alone.
function countedOnce(s){
  const out = [], sum = l => Math.round(l.reduce((a, t)=> a + t.netProfit, 0) * 100) / 100, day0 = Object.keys(s.counts).sort()[0], days = Object.keys(s.counts).sort(), last = days[days.length - 1];
  for(const day of days){
    const parts = app.partsIn(s.counts[day]), own = parts.filter(p => !app.isHandover(p)), at = s.tx.map(t => app.reportFor(t));
    let before = 0;
    for(const p of parts){
      const c = app.countCompare(day, p); looked++;
      if(p === 'opening'){ continue; }
      before += c.base ? c.profit : 0;
      if(app.isHandover(p)) continue;
      const listed = sum(s.tx.filter((t, i) => at[i] && at[i].day === day && at[i].part === p));
      if(c.base && parts[0] === 'opening' && !s.tx.some(t => t.countIn && t.countIn.day === day && t.countIn.part === 'opening') && Math.abs(before - listed) > .01) out.push(`${p} says ${before} but lists ${listed}`);
      before = 0;
    }
    for(const p of own){
      const n = Number((app.lateHtml(day, p).match(/>(\d+) logged since/) || [])[1] || 0), newest = day === last && p === own[own.length - 1], left = s.tx.filter((t, i) => !at[i] && dayKey(new Date(t.date)) === day).length;
      if(n !== (newest ? left : 0)) out.push(`${p} points out ${n}, not ${newest ? left : 0}`);
    }
  }
  return out;
}
function shop(seed, only){
  const r = rng(seed), pick = l => l[Math.floor(r() * l.length)], n = (a, b) => Math.round(a + r() * (b - a)) * 50, log = [];
  const s = { counts: {}, tx: [], pending: [], user: 'a', settings: { capital: 0, takeOuts: [], addIns: [], loanRepayments: r() < .4 ? [{ from: '2026-12-01', to: null, amount: 8000, name: 'Savings', part: 'closing' }] : [] } };
  let cash = 1000000, id = 0; const bad = [];
  const day = () => dayKey(new Date(NOW)), open = () => s.pending.filter(p => !p.settled), stamp = ms => ({ toMillis: () => ms });
  const add = (amount, givenDay) =>{ const p = { id: 'p' + id++, amount, givenDay, paid: 0, payments: [], settled: false, deleted: false, createdAt: stamp(NOW) }; s.pending.push(p); return p; };
  const pay = (p, amount, old) =>{ p.payments = p.payments.concat({ amount, day: day(), by: s.user, atMs: NOW, ...(old === undefined ? {} : { old }) }); p.paid += amount; p.settled = p.paid >= p.amount; if(!old) cash += amount; };
  const edit = (p, to) =>{ p.edits = (p.edits || []).concat({ atMs: NOW, from: p.amount, to }); p.amount = to; p.settled = p.paid >= to; };
  const before = d => dayKey(new Date(NOW - d * 86400e3));
  const EVENTS = {
    sale: ()=>{ const p = n(-1, 12); s.tx.push({ date: new Date(NOW).toISOString(), netProfit: p, deleted: false }); cash += p; },
    lend: ()=>{ const a = n(20, 200); add(a, day()); cash -= a; },
    addOld: ()=> add(n(20, 200), before(1 + Math.floor(r() * 300))),
    addOldPartPaid: ()=>{ const p = add(n(100, 200), before(5)); NOW += 60e3; pay(p, n(10, 80), true); },
    paidBack: ()=>{ const p = pick(open()); if(p){ const left = p.amount - p.paid; pay(p, r() < .5 ? left : Math.min(left, n(1, 40)), false); } },
    correct: ()=>{ const p = pick(open()); if(p) edit(p, Math.max(p.paid + 50, p.amount + n(-60, 60))); },
    raiseWithOldPayment: ()=>{ const p = pick(open()); if(p){ const a = n(10, 100); edit(p, p.amount + a); NOW += 10e3; pay(p, a, true); } },
    // (Money handed out since the last report was no mistake.)
    removeMistake: ()=>{ const p = pick(open().filter(p => p.givenDay < day())); if(p){ p.deleted = p.settled = true; } },
    takeOut: ()=>{ const a = n(10, 100); s.settings.takeOuts.push({ atMs: NOW, amount: a }); cash -= a; },
    putIn: ()=>{ const a = n(10, 100); s.settings.addIns.push({ atMs: NOW, amount: a }); cash += a; },
  };
  const names = only || Object.keys(EVENTS);
  const save = (d, part) =>{
    app.set(s); const c = s.counts[d] || {}, was = c[part], before = was ? app.comparedWith(c, part) : app.partBefore(c, part);
    const data = { cash, cashParts: [cash], terminals: [], by: s.user, atMs: NOW };
    if(was) Object.assign(data, { firstBy: was.firstBy || was.by, firstAtMs: was.firstAtMs || was.atMs });
    app.fillReport(data, d, part, c, before);
    s.counts[d] = Object.assign({}, c, { [part]: JSON.parse(JSON.stringify(data)) });
    app.set(s); const diff = app.diffOf(d, part);
    if(diff !== null && Math.abs(diff) > .01) bad.push(`seed ${seed} ${d} ${part}: ${diff} after ${log.slice(-9).join(', ')}`);
    log.push(`[${part}]`);
    if(moves && r() < .2){ const saved = app.partsIn(s.counts[d]).filter(p => !app.isHandover(p)); s.tx = s.tx.map(t => dayKey(new Date(t.date)) === d && r() < .15 ? { ...t, countIn: { day: d, part: pick(saved) } } : t); app.set(s); }
    if(once) once.push(...countedOnce(s).map(x => `seed ${seed} ${d} ${part}: ${x} after ${log.slice(-9).join(', ')}`));
  };
  const happen = many =>{ for(let i = Math.floor(r() * many); i > 0; i--){ const e = pick(names); NOW += 120e3 + Math.floor(r() * 600e3); EVENTS[e](); log.push(e); } };
  NOW = new Date('2026-12-20T05:30:00').getTime(); for(let i = 0; i < 3; i++) add(n(50, 300), before(3 + i));
  for(let d = 0; d < 5; d++){
    const start = new Date(2026, 11, 20 + d).getTime(), key = dayKey(new Date(start));
    for(const [part, hour] of ORDER){
      NOW = Math.max(NOW, start + (hour - 1.4) * 3600e3); happen(5);
      if((part.endsWith('To') && r() < .7) || (part !== 'opening' && part !== 'closing' && r() < .25)) continue;
      if(part.endsWith('To')){ if(!(s.counts[key] || {})[part.slice(0, -2)]) continue; s.user = s.user === 'a' ? 'b' : 'a'; }
      if(part === 'closing' && s.settings.loanRepayments.length) cash -= 8000; // gone by the time Night is counted
      NOW = Math.max(NOW + 60e3, start + hour * 3600e3); if(part === 'closing' && r() < .2) NOW = start + 24 * 3600e3 + 900e3; // counted after midnight
      if(part === 'opening') s.user = pick(['a', 'b']);
      save(key, part);
      if(r() < .25){ NOW += 240e3; save(key, part); } // corrected straight away, with nothing else done
    }
  }
  return bad;
}
{ // What came after a report is only pointed out until the next one has counted it, moved or not.
  const t = h => new Date(`2026-12-28T${h}:00`).getTime(), sale = h => ({ date: new Date(t(h)).toISOString(), netProfit: 100, deleted: false }), rep = (h, profit, txCount) => ({ cash: 1000, cashParts: [1000], terminals: [], pending: 0, by: 'a', atMs: t(h), profit, txCount });
  const day = '2026-12-28', tx = [...Array.from({ length: 5 }, () => sale('09:00')), ...Array.from({ length: 38 }, () => sale('15:00'))], c = { opening: rep('06:40', 0, 0), afternoon: rep('12:40', 500, 5) }, set = (counts, l = tx) => app.set({ counts, tx: l, pending: [], settings: { takeOuts: [], addIns: [], loanRepayments: [] }, user: 'a' });
  set({ [day]: c }); check('what was logged after the last report is for the next one', /38 logged since, for the next report/.test(app.lateHtml(day, 'afternoon')) && app.lateHtml(day, 'opening') === '', app.lateHtml(day, 'afternoon'));
  set({ [day]: { ...c, evening: rep('17:00', 4300, 43) } }); check('...and once that is saved, the earlier report says nothing of them', ['opening', 'afternoon', 'evening'].every(p => app.lateHtml(day, p) === ''), app.lateHtml(day, 'afternoon'));
  set({ [day]: { ...c, evening: rep('17:00', 4300, 43) } }, tx.concat(sale('18:00'))); check('...while the next ones show under the newest report only', app.lateHtml(day, 'afternoon') === '' && /1 logged since/.test(app.lateHtml(day, 'evening')));
  set({ [day]: c, '2026-12-29': { opening: rep('06:40', 0, 0) } }); check('...or the next morning, when it is the next report', app.lateHtml(day, 'afternoon') === '');
}
for(const [name, only, move] of [['sales', ['sale'], false], ['sales, some moved', ['sale'], true], ['everything', null, false], ['everything, some moved', null, true]]){
  once = []; looked = 0; moves = move; for(let i = 0; i < 120; i++) shop(i * 7 + 1, only);
  check(`every transaction counts in one report, and no more: ${name}`, looked > 10000 && !once.length, `${once.length} of ${looked} reports ${once.slice(0, 3).join(' | ')}`);
}
moves = false; once = null;
{ // Later transactions are offered as the reason only when the next report agrees: it would be short without them.
  const t = h => new Date(`2026-12-28T${h}:00`).getTime(), rep = (h, cash, profit, txCount, base) => ({ cash, cashParts: [cash], terminals: [], pending: 0, by: 'a', atMs: t(h), profit, txCount, ...(base ? { basePart: base[0], basePending: 0, baseProfit: base[1], corrected: 0, oldPaid: 0 } : {}) }), day = '2026-12-28';
  const tx = Array.from({ length: 5 }, () => ({ date: new Date(t('15:00')).toISOString(), netProfit: 100, deleted: false })), said = evening =>{ app.set({ counts: { [day]: { opening: rep('06:40', 1000, 0, 0), afternoon: rep('12:40', 1400, 0, 0, ['opening', 0]), ...(evening ? { evening: rep('17:00', evening, 500, 5, ['afternoon', 0]) } : {}) } }, tx, pending: [], settings: { takeOuts: [], addIns: [], loanRepayments: [] }, user: 'a' }); return app.whyOff(day, 'afternoon').map(f => f.text).join(' '); };
  check('later transactions may explain a report that is over, until the next one is in', /5 transactions were logged after this report/.test(said()), said());
  check('...and after it, if that one is short', /5 transactions were logged after this report/.test(said(1500)), said(1500));
  check('...but not when it balanced or was over', !/logged after this report/.test(said(1900)) && !/logged after this report/.test(said(2100)), said(1900));
}
const RUNS = 1500, kinds = [['only sales', ['sale']], ['money given and paid back', ['sale', 'lend', 'paidBack']], ['debts corrected', ['sale', 'correct']], ['older debts added', ['sale', 'addOld', 'addOldPartPaid']],
  ['old payments written down', ['sale', 'raiseWithOldPayment', 'paidBack']], ['debts removed as mistakes, some part paid', ['sale', 'removeMistake', 'paidBack', 'addOld']], ['the owner taking out and adding money', ['sale', 'takeOut', 'putIn']], ['everything at once', null]];
for(const [name, only] of kinds){
  let bad = []; for(let i = 1; i <= RUNS; i++) bad = bad.concat(shop(i, only));
  check(`${RUNS * 5} days, ${name}: every report balances`, !bad.length, bad.length ? `${bad.length} wrong · ${bad.slice(0, 3).join(' | ')}` : '');
}

// What happened on a real day, before the question was asked: the payment has no "old" on it.
NOW = new Date('2026-12-27T14:10:00').getTime();
const t = h => new Date('2026-12-27T' + h).getTime(), was = { atMs: t('12:11:29'), owedAtMs: t('12:11:29'), by: 'a', cash: 978855, terminals: [], owed: { x: 14000 }, pending: 14000, profit: 7357, txCount: 56 };
const debt = { id: 'x', amount: 20000, paid: 6000, givenDay: '2025-06-27', settled: false, createdAt: { toMillis: () => t('11:04:59') }, edits: [{ from: 14000, to: 20000, atMs: t('14:04:44') }], payments: [{ amount: 6000, day: '2026-12-27', atMs: t('14:04:54') }] };
const now = { atMs: t('17:33:25'), firstAtMs: t('17:28:44'), owedAtMs: t('17:33:25'), by: 'a', cash: 983256, terminals: [], pending: 14000, basePart: 'afternoon', basePending: 20000, profit: 11437, baseProfit: 7357, txCount: 98 };
app.set({ counts: { '2026-12-27': { afternoon: was, evening: now } }, tx: [], pending: [debt], settings: { takeOuts: [], addIns: [], loanRepayments: [] }, user: 'a' });
check('a saved report that expected an old payment comes right: short by 5,679 becomes over by 321', app.diffOf('2026-12-27', 'evening') === 321, String(app.diffOf('2026-12-27', 'evening')));
debt.payments[0].atMs = t('16:00:00');
check('...while one made hours later is still expected', app.diffOf('2026-12-27', 'evening') === -5679, String(app.diffOf('2026-12-27', 'evening')));
// ---------- working out why ----------
// A day that balances, then one thing goes wrong that Ledger was told about differently. It has to
// name that thing, and say nothing while the day balances.
const D = '2026-12-23', T = (h, m = 0) => new Date(2026, 11, 23, h, m).getTime(), stamp = ms => ({ toMillis: () => ms });
function day(change){
  const tx = []; let profit = 0;
  for(let i = 0; i < 12; i++){ const type = i % 3 ? 'Withdrawal' : 'Transfer', p = 60 + i * 7; profit += p; tx.push({ id: 't' + i, date: new Date(T(12, 30 + i * 6)).toISOString(), provider: i % 2 ? 'Opay' : 'Moniepoint', type, amount: 5300 + i * 1130, customerFee: 200, netProfit: p, deleted: false }); }
  const s = { user: 'a', tx, settings: { takeOuts: [], addIns: [], loanRepayments: [] }, counts: {}, box: { Moniepoint: 141237, Opay: 60318, cash: 402650 },
    pending: [{ id: 'ada', name: 'Ada', amount: 20000, paid: 0, payments: [], givenDay: '2026-12-20', settled: false, deleted: false, createdAt: stamp(T(9) - 3 * 86400e3) }, { id: 'obi', name: 'Obi', amount: 7400, paid: 0, payments: [], givenDay: '2026-12-21', settled: false, deleted: false, createdAt: stamp(T(9) - 2 * 86400e3) }] };
  const terminals = b => [['Moniepoint', 'Moniepoint 1'], ['Opay', 'OPay 1']].map(([id, name]) => ({ id, name, amount: b[id] }));
  const save = (part, b, at, prev) =>{ NOW = at; app.set({ ...s, tx: s.tx.filter(t => Date.parse(t.date) <= at) }); const data = { cash: b.cash, cashParts: [b.cash], terminals: terminals(b), by: 'a', atMs: at }; app.fillReport(data, D, part, s.counts[D] || {}, prev); return data; };
  s.counts[D] = { afternoon: save('afternoon', s.box, T(12), null) };
  const then = { Moniepoint: s.box.Moniepoint - 30120, Opay: s.box.Opay + 41230, cash: s.box.cash - 11110 + profit };
  if(change) change(s, then);
  const eve = save('evening', then, T(18), 'afternoon');
  NOW = T(20); app.set(s); const doubt = app.countDoubts(D, 'evening', eve), clean = !s.counts[D].evening;
  s.counts[D] = { ...s.counts[D], evening: eve }; app.set(s);
  return { diff: app.diffOf(D, 'evening'), why: app.whyOff(D, 'evening').map(f => f.text), doubt, clean };
}
const plain = day();
check('a report that balances gets no explanation, and nothing to check before saving', plain.diff === 0 && !plain.why.length && !plain.doubt && plain.clean, JSON.stringify(plain));
const find = id => s => s.pending.find(p => p.id === id), paid = (s, id, amount, more) =>{ const p = find(id)(s); p.payments = [{ amount, day: D, atMs: T(14), by: 'a', ...more }]; p.paid = amount; p.settled = p.paid >= p.amount; };
const edited = (s, id, to) =>{ const p = find(id)(s); p.edits = [{ from: p.amount, to, atMs: T(14) }]; p.amount = to; };
const added = (s, amount, givenDay) => s.pending.push({ id: 'new', name: 'Uche', amount, paid: 0, payments: [], givenDay, settled: false, deleted: false, createdAt: stamp(T(15)) });
const CASES = [
  ['a payment marked today that was really paid before', s => paid(s, 'ada', 6000), /^Ada was marked as paying ₦6,000/, 1],
  ['...even with ₦300 more in the cash box', (s, b) =>{ paid(s, 'ada', 6000); b.cash += 300; }, /^Ada was marked as paying ₦6,000/, 1],
  ['money that came in but was called an old payment', (s, b) =>{ paid(s, 'ada', 6000, { old: true }); b.cash += 6000; }, /^₦6,000 from Ada was taken as an old payment/],
  ['a debt raised as a correction when cash was given', (s, b) =>{ edited(s, 'obi', 12400); b.cash -= 5000; }, /^Obi's debt was raised by ₦5,000/, 1],
  ['a debt lowered as a correction when it was paid', (s, b) =>{ edited(s, 'obi', 4000); b.cash += 3400; }, /^Obi's debt was lowered by ₦3,400/],
  ['cash given today but dated an earlier day', (s, b) =>{ added(s, 9200, '2026-12-22'); b.cash -= 9200; }, /^Uche's ₦9,200 was added as an older debt/, 1],
  ['a debt from before dated today', s => added(s, 9200, D), /^Uche's ₦9,200 was added at 15:00/],
  ['a debt removed that was paid back', (s, b) =>{ Object.assign(find('obi')(s), { deleted: true, settled: true, removedAtMs: T(16) }); b.cash += 7400; }, /^Obi's ₦7,400 was removed/],
  ['money taken out on paper only', s => s.settings.takeOuts.push({ atMs: T(16), amount: 24000 }), /^₦24,000 was recorded as taken out/],
  ['money added on paper only', s => s.settings.addIns.push({ atMs: T(16), amount: 24000 }), /^₦24,000 was recorded as added/, 1],
  ['a transfer the customer never paid for', (s, b) =>{ b.cash -= 5300 + 6 * 1130 + 200; }, /^A Moniepoint transfer of ₦12,080 at 13:06/, 1],
  ['a withdrawal whose cash was not collected', (s, b) =>{ b.cash += 5300 + 4 * 1130; }, /^A Moniepoint withdrawal of ₦9,820 at 12:54/],
  ['one customer logged twice', (s, b) =>{ s.tx.push({ ...s.tx[7], id: 'again', netProfit: 109, date: new Date(Date.parse(s.tx[7].date) + 60e3).toISOString() }); }, /was logged twice within 2 minutes/, 1],
  ['two digits the wrong way round', (s, b) =>{ b.Opay = 110548; }, /^OPay 1 was entered as ₦110,548/, 1],
  ['a zero missed out', (s, b) =>{ b.Moniepoint = 11111; }, /^Moniepoint 1 was entered as ₦11,111, but a zero may be missing/, 1],
  ['a zero too many', (s, b) =>{ b.Opay = 1015480; }, /^OPay 1 was entered as ₦1,015,480, but there may be a zero too many/, 1],
  ['a balance copied from the last report', (s, b) =>{ b.Opay = s.box.Opay; }, /^OPay 1 has the same balance as in Afternoon, though 6 transactions/, 1],
  ['customers served before the report but logged after it', (s, b) =>{ b.cash += 700; for(const i of [0, 1]) s.tx.push({ id: 'late' + i, date: new Date(T(18, 20 + i)).toISOString(), provider: 'Opay', type: 'Withdrawal', amount: 9000, customerFee: 400, netProfit: 350, deleted: false }); }, /^2 transactions were logged after this report, with ₦700 profit/],
  ['cash given and never written down', (s, b) =>{ b.cash -= 4000; }, /₦4,000 is a round figure, so it may be cash given to a customer/, 0],
];
for(const [name, change, want, stopped] of CASES){
  const got = day(change);
  check(`it names ${name}`, got.diff !== 0 && got.why.some(w => want.test(w)) && got.clean, `off by ${got.diff}: ${got.why.join(' | ')}`);
  if(stopped) check('...and says so before the report is saved, without the amount it is off by', !!got.doubt && !/short|over by/i.test(got.doubt), got.doubt);
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
