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
  'handedProfit', 'noLoan', 'partNo', 'loanFor', 'loanIn', 'loanBetween', 'movedBetween', 'tookBetween', 'handedMoved', 'dayProfit', 'reportBase', 'reportPending', 'OLD_PAID_WITHIN', 'oldPaid', 'pendingFixed', 'oldPaidBetween', 'savedPending', 'keepsMoment', 'pendingToSave', 'fillReport', 'comparedWith', 'countCompare', 'diffOf', 'broughtUp'];
const code = [...new Set(NAMES.map(take))].join('\n');
let NOW = 0;
class Clock extends Date { constructor(...a){ if(a.length) super(...a); else super(NOW); } static now(){ return NOW; } }
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const app = new Function('Date', 'dayKey', 'toDateInputValue', `let pendingOpen = [], pendingRecent = [], counts = {}, transactions = [], settings = {}, currentUser = null, movedFrom = null, moved = [];
${code}
return { set: o =>{ counts = o.counts; transactions = o.tx.slice(); settings = o.settings; currentUser = { uid: o.user }; pendingOpen = o.pending; }, fillReport, diffOf, countCompare, partBefore, comparedWith, oldPaid };`)(Clock, dayKey, dayKey);

function rng(seed){ return ()=>{ seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const ORDER = [['opening', 6.5], ['openingTo', 8], ['afternoon', 12], ['afternoonTo', 13], ['evening', 17.5], ['eveningTo', 19], ['closing', 22]];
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
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
