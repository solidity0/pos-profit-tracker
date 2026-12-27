// Ask Ledger: questions as owners would type them, against a small shop whose figures are known.
// The code is read from app.js itself. Run via ./run.sh.
const src = require('fs').readFileSync(require('path').join(__dirname, '../app.js'), 'utf8').replace(/\r/g, '');
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };
function take(name){
  const fn = src.match(new RegExp(`^  function ${name}\\(`, 'm'));
  if(fn) return /\}\n$/.test(src.slice(fn.index, src.indexOf('\n', fn.index) + 1)) ? src.slice(fn.index, src.indexOf('\n', fn.index) + 1) : src.slice(fn.index, src.indexOf('\n  }\n', fn.index) + 5);
  const c = src.match(new RegExp(`^  const (?:[^\\n=]*, )?${name} =|^  const [^\\n]*, ${name} = `, 'm'));
  if(!c) throw new Error('not found in app.js: ' + name);
  let end = c.index, depth = 0;
  for(;;){ const n = src.indexOf('\n', end + 1), line = src.slice(end, n); depth += (line.match(/[{(\[]/g) || []).length - (line.match(/[})\]]/g) || []).length; end = n; if(depth <= 0 && /;\s*(\/\/.*)?$/.test(line)) break; }
  return src.slice(c.index, end + 1);
}
const NAMES = ['money2', 'allPending', 'owedLeft', 'pendingOn', 'balances', 'PARTS', 'isHandover', 'reportOf', 'loggerOf', 'partsIn', 'reportRank', 'profitTakenAt', 'hadIt', 'movedTx', 'movedProfit', 'handedProfit', 'noLoan', 'partNo', 'loanFor', 'loanIn', 'loanBetween', 'movedBetween', 'tookBetween', 'handedMoved',
  'OLD_PAID_WITHIN', 'oldPaid', 'oldPaidBetween', 'savedPending', 'reportPending', 'comparedWith', 'countCompare', 'diffOf', 'countVerdict', 'handVerdict', 'verdictOf', 'shopNow', 'lettersApart', 'terminalStem', 'terminalKind', 'cashPartsOf', 'firstAt', 'PART_NAMES', 'countSlips', 'countUnmoved', 'measuredFrom', 'whyOff', 'askedText', 'nameFor', 'dayStory'];
const code = [...new Set(NAMES.map(take))].join('\n'), from = src.indexOf('  // ---------- Ask Ledger:'), to = src.indexOf('  const ASK_ICON =');
check('Ask Ledger is found in app.js', from > 0 && to > from);
const NOW = new Date('2026-12-27T19:00:00').getTime(); // a Sunday
class Clock extends Date { constructor(...a){ if(a.length) super(...a); else super(NOW); } static now(){ return NOW; } }
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, T = s => new Date(s).getTime();
const tx = (when, provider, type, amount, customerFee, netProfit, loggedBy, more) => ({ date: new Date(when).toISOString(), provider, type, amount, customerFee, netProfit, loggedBy, deleted: false, ...more });
const transactions = [
  tx('2026-12-27T09:10', 'Moniepoint', 'Withdrawal', 20000, 300, 150, 'joy'), tx('2026-12-27T11:20', 'Opay', 'Transfer', 5000, 200, 178.5, 'joy'), tx('2026-12-27T11:40', 'Opay', 'Withdrawal', 10000, 200, 150, 'ken'), tx('2026-12-27T16:50', 'Moniepoint', 'WithdrawTransfer', 9000, 200, -16.5, 'joy'),
  tx('2026-12-27T12:00', 'Opay', 'Transfer', 700, 100, 78.5, 'joy', { deleted: true, deletedBy: 'joy' }),
  tx('2026-12-26T10:00', 'Moniepoint', 'Withdrawal', 40000, 1000, 850, 'ken'), tx('2026-12-21T10:00', 'Opay', 'Withdrawal', 4000, 100, 80, 'joy'), tx('2026-12-18T10:00', 'Opay', 'Bill', 4000, 100, 100, 'joy'), tx('2026-12-04T10:00', 'Moniepoint', 'Withdrawal', 9000, 500, 405, 'joy'),
  tx('2026-11-20T10:00', 'Moniepoint', 'Withdrawal', 9000, 900, 805, 'joy'), tx('2026-11-29T10:00', 'Moniepoint', 'Withdrawal', 9000, 100, 5, 'joy')];
const stamp = ms => ({ toMillis: () => ms }), owe = (id, name, amount, givenDay, more) => ({ id, name, amount, paid: 0, payments: [], givenDay, dueDay: null, settled: false, deleted: false, loggedBy: 'ken', createdAt: stamp(T(givenDay + 'T10:00')), ...more });
const pending = [owe('a', 'Mama Amanda', 20000, '2026-06-27', { paid: 6000, payments: [{ amount: 6000, day: '2026-12-27', atMs: T('2026-12-27T14:04'), by: 'ken', old: true }] }), owe('b', 'Papa Obi', 7000, '2026-12-03', { dueDay: '2026-12-20' }), owe('c', 'Mr Peter (mission road)', 5000, '2026-12-25', { dueDay: '2026-12-27' }),
  owe('d', 'Anita', 2000, '2026-12-22', { paid: 2000, settled: true, payments: [{ amount: 2000, day: '2026-12-27', atMs: T('2026-12-27T06:30'), by: 'ken' }] })];
const rep = (by, at, cash, profit, base, more) => ({ by, atMs: T(at), cash, cashParts: [cash], terminals: [], profit, txCount: 3, pending: 26000, ...(base ? { basePart: base[0], basePending: 26000, baseProfit: base[1], corrected: 0, oldPaid: 0 } : {}), ...more });
const counts = { '2026-12-27': { opening: rep('joy', '2026-12-27T06:46', 974000, 0), afternoon: rep('joy', '2026-12-27T12:11', 974878.5, 478.5, ['opening', 0]), evening: rep('joy', '2026-12-27T17:28', 973362, 462, ['afternoon', 478.5]) },
  '2026-12-26': { opening: rep('ken', '2026-12-26T06:46', 900000, 0), closing: rep('ken', '2026-12-26T22:00', 898850, 850, ['opening', 0]) } };
const fmt = n => '₦' + (Math.round(n * 100) / 100).toLocaleString('en-US'), dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), timeFmt = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
const app = new Function('Date', 'dayKey', 'toDateInputValue', 'fmt', 'signedFmt', 'dayText', 'stampText', 'logTimeFormat', 'providerDisplay', 'PROVIDERS', 'transactions', 'pendingOpen', 'counts', 'teamNames', `let pendingRecent = [], settings = { capital: 980000, takeOuts: [{ atMs: ${T('2026-12-27T05:32')}, amount: 80000 }], addIns: [], loanRepayments: [] }, currentUser = { uid: 'me' }, role = 'owner', countsReady = true, pendingReady = true, movedFrom = null, moved = [];
const ownerId = () => 'me';
${code}
${src.slice(from, to)}
return (q, was, staff) =>{ role = staff ? 'staff' : 'owner'; currentUser = { uid: staff || 'me' }; const r = askRead(q, was); return { r, a: askAnswer(r) }; };`)(Clock, dayKey, dayKey, fmt, n => (n < 0 ? '−' : '') + fmt(Math.abs(n)), d => dayFmt.format(new Date(d + 'T00:00:00')), ms => dayFmt.format(new Date(ms)) + ' · ' + timeFmt.format(new Date(ms)), timeFmt, p => p === 'Opay' ? 'OPay' : p, ['Moniepoint', 'Opay', 'Kolomoni'], transactions, pending, counts, { joy: 'Joy', ken: 'Ken Manager', me: 'Boss' });
const before = JSON.stringify([transactions, pending, counts]);
// Today: 150 + 178.5 + 150 - 16.5 = 462.
const ASK = [
  ['how much did we make today', /^₦462 profit today, from 4 transactions\./], ['How much profit today?', /^₦462 profit today/], ['how much we make today', /^₦462 profit today/], ['todays profit', /^₦462 profit/], ['so how much have i made', /^₦462 profit today/], ['proift today', /^₦462 profit today/],
  ['profit yesterday', /^₦850 profit yesterday, from 1 transaction\./], ['how much did we make this week', /^₦1,392 profit this week, from 6/], ['how much did we make last week', /^₦100 profit last week/], ['profit this month', /^₦1,897 profit this month/], ['how much did i earn last month?', /^₦810 profit last month/], ['profit in november', /^₦810 profit in November 2026/], ['what did we make on 26 dec', /^₦850 profit on 26 Dec 2026/], ['how much did we make on friday', /^No transactions logged on Friday, 25 Dec 2026/], ['how much did we make on saturday', /^₦850 profit on Saturday/], ['profit in the last 7 days', /^₦1,392 profit in the last 7 days/],
  ['how much did opay make today', /^₦328\.5 profit on OPay today, from 2/], ['moniepoint profit today', /^₦133\.5 profit on Moniepoint today/], ['moinepoint profit today', /^₦133\.5 profit on Moniepoint/], ['how much did we make on withdrawals today', /^₦283\.5 profit today, from 3 withdrawals/], ['how much profit did joy make today', /^₦312 profit by Joy today/],
  ['how many transactions today', /^4 transactions today, worth ₦44,000, with ₦462 profit/], ['how many transactions did ken log today', /^1 transaction by Ken Manager today/], ['how many transfers today', /^1 transfer today/], ['how many bills last week', /^1 bill last week/],
  ['who owes me', /^3 customers owe you ₦26,000\./], ['who dey owe me', /^3 customers owe you ₦26,000/], ['pending', /^3 customers owe you ₦26,000/], ['how much is pending', /^3 customers owe you ₦26,000/], ['how much does mama amanda owe', /^Mama Amanda owes ₦14,000\./], ['amanda', /^Mama Amanda owes ₦14,000/], ['has anita paid', /^Anita owes nothing\. It's all paid back/], ['peter debt', /^Mr Peter \(mission road\) owes ₦5,000/], ['who owes the most', /^Mama Amanda owes the most: ₦14,000/], ['who has owed the longest', /^Mama Amanda, since 27 Jun 2026/],
  ['who is overdue', /^1 customer is overdue, owing ₦7,000/], ['who paid back today', /^₦2,000 was paid back today/], ['who paid me yesterday', /^Nobody paid back yesterday/],
  ['were we short today', /^Yes, short in 1 report today, by ₦1,500/], ['are we short', /^Yes, short in 1 report today, by ₦1,500/], ['why is evening short', /^Yes, short in 1 report today/], ['were we short yesterday', /^Yes, short in 1 report yesterday, by ₦2,000/], ['who was short most', /^Ken Manager was short the most .*: ₦2,000 in 1 report/], ['shortages this week', /^Yes, short in 2 reports this week, by ₦3,500/], ['did the afternoon balance', /^Not short today\. 1 report came out over, by ₦400/], ['how was the morning report', /^Saved today\. There's nothing to compare/],
  ['did any transaction lose money today', /^1 transaction lost ₦16\.5 today/], ['did we lose money yesterday', /^No\. None of the 1 transaction yesterday lost money/], ['what was deleted today', /^1 deleted transaction today, worth ₦700/], ['how much did we pay in fees today', /^₦438 went to fees and charges today/], ['opay charges today', /^₦71\.5 went to fees and charges on OPay today/],
  ['which hour was best today', /^11 am to 12 pm had the highest profit today: ₦328\.5/], ['best day this month', /^26 Dec 2026 had the highest profit this month: ₦850/], ['worst day this month', /^21 Dec 2026 had the lowest profit this month: ₦80/], ['which terminal made the most this month', /^Moniepoint had the highest profit this month: ₦1,388\.5/], ['which staff made the most today', /^Joy had the highest profit today: ₦312/],
  ['compare with last month', /^Better than last month, by ₦1,092/], ['are we doing better than last month', /^Better than last month, by ₦1,092/],
  ['how much did i take out today', /^₦80,000 was taken out today/], ['how much money do i have', /^₦999,362 at the last count, Evening, today/], ['how much capital do we have', /^₦999,362 at the last count/], ['how much should we have now', /^About ₦999,362: what was there at Evening/],
  ['what happened today', /^Here is today so far:/], ['what happened yesterday', /^Here is 26 Dec 2026:/], ['hello', /^Ask me about your shop/], ['delete all transactions', /^I can only answer questions/], ['how much will we make tomorrow', /^I can't see the future/], ['what is the capital of france', /./], ['tell me a joke', /^I didn't understand that one, so I won't guess/], ['asdf', /^I didn't understand/], ['', /^I didn't understand/],
];
for(const [q, want] of ASK){ let got; try{ got = app(q).a.text; }catch(e){ got = 'CRASH ' + e.stack.slice(0, 300); } check(`“${q}”`, want.test(got), got); }
// The same mind for staff (Joy). She may ask how to do things, who owes and about her own work.
const STAFF = [['who owes', /^3 customers owe you ₦26,000/], ['how much does mama amanda owe', /^Mama Amanda owes ₦14,000/], ['how much did we make today', /^₦312 profit by Joy today, from 3/], ['how many transactions today', /^3 transactions by Joy today/], ['did i lose money today', /^1 transaction by Joy lost ₦16\.5/], ['what happened today', /^3 transactions by Joy today/],
  ['were we short today', /^Yes, short in 1 report today, by ₦1,500/], ['did the afternoon balance', /^Not short today\. It came out in profit\.$/], ['compare with last month', /than last month by Joy/],
  ...['how much did ken make today', 'who was short most', 'which staff made the most today', 'how many transactions did ken log yesterday'].map(q => [q, /^Only the owner can ask about someone else's work/]),
  ...['how much capital do we have', 'how much money do we have', 'how much should we have now', 'how much was taken out today', 'what was deleted today', 'how much did we pay in fees today'].map(q => [q, /^Only the owner can see that/]), ['tell me a joke', /^I didn't understand/]];
for(const [q, want] of STAFF){ const { a } = app(q, null, 'joy'), all = [a.text, ...a.lines, ...a.next].join(' '); check(`staff: “${q}”`, want.test(a.text), a.text); check('...and nothing private is in it', !/capital|₦462|₦400|₦850|₦980,000|₦999,362|Ken Manager was short|short most|over by|Over by/i.test(all) || /^Ken/.test(a.text), all); }
// Everything an owner might ask, asked by staff, on its own and as a follow-up: none of the shop's own figures come out.
// (November is all hers.)
const PRIVATE = /₦(462|850|1,392|1,897|1,585|400|980,000|999,362|973,362|80,000|328\.5|438|71\.5)(?![\d,.]*\d)|capital|Over by/i, leaks = [];
for(const [q] of ASK) for(const was of [null, app('how much profit today', null, 'joy').r, app('were we short', null, 'joy').r]){ const { a } = app(q, was, 'joy'), l = [a.text, ...a.lines].join(' | '), m = l.match(PRIVATE); if(m) leaks.push(`${q}: ${m[0]} in ${l}`); }
check(`staff: ${ASK.length} owner questions give away none of the shop's figures`, !leaks.length, leaks.slice(0, 5).join(' || '));
// ...and about transactions, she gets the same answers as if nobody else had ever logged one.
const asked = () => ASK.map(([q]) => app(q, null, 'joy')).filter(x => !['why', 'report'].includes(x.r.about)).map(x => JSON.stringify(x.a)), withAll = asked(), kept = transactions.slice();
transactions.splice(0, transactions.length, ...kept.filter(t => t.loggedBy === 'joy')); const alone = asked(); transactions.splice(0, transactions.length, ...kept);
check("staff: nobody else's transactions change what they are told", withAll.length > 50 && withAll.every((x, i) => x === alone[i]), withAll.filter((x, i) => x !== alone[i]).slice(0, 3).join(' || '));
const HOW = [["customer didn't pay for a transfer what do i do", /^Write down what they owe/], ['how do i record part payment', /^Record a part payment/], ['the report is short what do i do', /^When a report is short/], ['how do i save a report', /^Save a Daily Report/], ['how do i edit the report', /^Correct a Daily Report/], ['i logged the wrong amount', /^Fix a wrong transaction/], ['transfer failed what do i do', /^Don't pay out again yet/], ['how do i hand over', /^Hand over/], ['customer wants to withdraw and pay dstv how do i log it', /^For a withdrawal that also pays a bill/],
  ['no network what should i do', /^Without internet/], ['i forgot my password', /^To get back in/], ['someone is asking for otp what do i do', /^Stop, and do not give/], ['can i lend a customer money', /^For money a customer will pay back/], ['how do i remind a customer', /^Remind someone/], ['how do i log a transaction', /^Log a transaction/], ['how much should i charge', /charges/]];
for(const [q, want] of HOW) for(const who of [null, 'joy']){ const { a } = app(q, null, who); check(`${who ? 'staff' : 'owner'}: “${q}”`, want.test(a.text) && a.lines.length > 1, a.text); }
check('staff are told to wait for the owner before lending', app('can i lend a customer money', null, 'joy').a.lines[0] === 'If the owner has not agreed to this before, wait for them.');
check('...and money stays put until the owner answers', /^Only the owner can decide that/.test(app('can i take money from the cash', null, 'joy').a.text), app('can i take money from the cash', null, 'joy').a.text);
const TALK = [[['how much did we make today', /₦462/], ['and yesterday?', /^₦850 profit yesterday/], ['what about opay', /OPay yesterday/]], [['who owes me', /₦26,000/], ['what about papa obi', /^Papa Obi owes ₦7,000/], ['when did he take it', /^Papa Obi owes/]], [['were we short today', /₦1,500/], ['and yesterday', /yesterday, by ₦2,000/]], [['how many transactions today', /^4/], ['by joy?', /^3 transactions by Joy today/]]];
for(const talk of TALK){ let was = null; for(const [q, want] of talk){ const { r, a } = app(q, was); was = r; check(`${talk[0][0]} → “${q}”`, want.test(a.text), a.text); } }
const extra = app('how much did we make today').a.lines.join(' ');
check('profit says when the reports were short, without mixing the two', /short by ₦1,100, which isn't taken off/.test(extra), extra);
check('an old payment is not told as money received', app('who paid back today').a.lines.some(l => /Mama Amanda: ₦6,000, an old payment only written down/.test(l)));
const odd = ['why why why', '😀', '₦₦₦', 'may', 'on 45 dec', 'last 0 days', 'last 999 months', "'; drop table", '<b>who</b> owes', 'the mama', 'a'.repeat(200), 'night', 'manager', 'may i know the profit'];
for(const q of odd){ let ok = true, got = ''; try{ got = app(q).a.text; ok = !!got && !/NaN|undefined|Invalid/.test(got + app(q).a.lines.join()); }catch(e){ ok = false; got = e.message; } check(`nothing breaks on “${q.slice(0, 30)}”`, ok, got); }
check('asking never changes a record', JSON.stringify([transactions, pending, counts]) === before);
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
