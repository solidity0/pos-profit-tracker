// "Month against last month": the sums, on dates that are easy to get wrong. The code is read
// from app.js itself. Run via ./run.sh.
const src = require('fs').readFileSync(require('path').join(__dirname, '../app.js'), 'utf8');
const from = src.indexOf('  const WEEK_DAYS ='), to = src.indexOf('  function renderMonth(){');
let failures = 0;
const check = (label, ok, extra='') => { if(!ok) failures++; console.log(`${ok?'PASS':'FAIL'}  ${label}${extra?'  ['+extra+']':''}`); };
check('the sums are found in app.js', from > 0 && to > from);
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const run = (now, transactions, provider = 'All', who = 'All') => new Function('transactions', 'state', 'matchesLoggedBy', 'dayKey', src.slice(from, to) + '\nreturn monthFigures;')
  (transactions, { providerFilter: provider }, t => who === 'All' || t.loggedBy === who, dayKey)(new Date(now));
const tx = (when, netProfit, more) => Object.assign({ date: new Date(when).toISOString(), netProfit, provider: 'Moniepoint', loggedBy: 'a' }, more);
const is = (label, f, want) => { const got = [f.one.net, f.two.net, f.whole.net]; check(label, got.join() === want.join(), `${got} / wanted ${want}`); };

const list = [tx('2026-11-01T00:00', 1), tx('2026-11-15T11:59', 10), tx('2026-11-15T12:01', 100), tx('2026-11-30T23:59', 1000), tx('2026-12-01T00:00', 20), tx('2026-12-15T11:00', 200),
  tx('2026-10-31T23:59', 9e6), tx('2026-12-15T09:00', 9e6, { deleted: true }), tx('2026-12-15T13:00', 9e6)];
is('the same days are compared, up to the same time of day', run('2026-12-15T12:00', list), [220, 11, 1111]);
is('on the 31st, the whole of a 30-day month is compared', run('2026-12-31T08:00', [tx('2026-11-30T23:59', 5), tx('2026-12-31T07:00', 7)]), [7, 5, 5]);
is('on 29 March, the whole of February is compared', run('2027-03-29T08:00', [tx('2027-02-28T23:00', 5), tx('2027-03-01T07:00', 7)]), [7, 5, 5]);
is('on 1 January, December is the last month', run('2027-01-01T10:00', [tx('2026-12-01T09:00', 3), tx('2026-12-31T09:00', 4), tx('2027-01-01T09:00', 6)]), [6, 3, 7]);
is('a loss counts against the month', run('2026-12-15T12:00', [tx('2026-12-02T09:00', 50), tx('2026-12-03T09:00', -80)]), [-30, 0, 0]);
is('the provider and person picked in the Filter are followed', run('2026-12-15T12:00', [tx('2026-12-02T09:00', 1, { provider: 'Opay', loggedBy: 'b' }), tx('2026-12-02T09:00', 2, { provider: 'Opay' }), tx('2026-12-02T09:00', 4)], 'Opay', 'b'), [1, 0, 0]);
// 4 and 11 December 2026 are Fridays, the 7th a Monday.
const w = run('2026-12-15T12:00', [tx('2026-12-04T09:00', 100), tx('2026-12-04T10:00', 100), tx('2026-12-11T09:00', 400), tx('2026-12-07T09:00', 250)]).week;
check('each day of the week is the average of its days', w[4] === 300 && w[0] === 250, JSON.stringify(w));
check('...and one with nothing logged has no figure', w[6] === null && w[1] === null);
const m = run('2027-02-10T12:00', [tx('2025-03-05T09:00', 9), tx('2026-12-31T23:59', 5), tx('2026-12-01T00:00', 6), tx('2027-01-01T00:00', 7), tx('2027-02-03T09:00', 8), tx('2026-12-09T09:00', 9e6, { deleted: true })]).months;
check('past months are listed newest first, without this month, deleted ones or empty months', m.map(x => dayKey(x.at) + '=' + x.net + '/' + x.n).join() === '2027-01-01=7/1,2026-12-01=11/2,2025-03-01=9/1', m.map(x => dayKey(x.at) + '=' + x.net).join());
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
