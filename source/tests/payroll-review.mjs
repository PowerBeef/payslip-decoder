// Regression checks for calendar selection, contribution limits, grouped rows and benefit classification.
// All source rows are fictional. Annual employee limits use the 2027 CRA T4127 and Revenu Québec tables.
import { PD, makePayslip, VARIANTS, TEST_PACK, TEST_MATERIALS } from './fixtures.mjs';
import { encryptPack } from '../tools/pack_crypto.mjs';

function ok(label, pass) {
  console.log((pass ? 'PASS ' : 'FAIL ') + label);
  if (!pass) process.exitCode = 1;
}
const cents = (x) => Math.round(100 * x) / 100;
const tax = (a, kind) => a.taxes.find((t) => t.kind === kind);
const check = (a, id) => a.checks.find((c) => c.id === id);
const box = (a, type, id) => a.slips[type].find(([k]) => k === id)?.[2];
const hasAlert = (a, kind) => check(a, kind)?.status === 'warn';
const limits = { ei: 913.32, qpip: 455.8, qpp: 4611.6, qpp2: 428 };
const capped = () =>
  makePayslip({
    start: '2027-11-01',
    prev: limits,
    rows: () => [['Heures régulières', 40, 65, 1720, 111800]],
  });
// Keep the printed subtotals, summary and net consistent. These changes should be
// caught by the plan itself, independent of the basic arithmetic.
function adjust(p, index, amount, ytd = amount) {
  const list = p.sections[1];
  for (const v of [list.rows[index].values, list.total.values]) {
    v.amount = cents(v.amount + amount);
    v.ytd = cents(v.ytd + ytd);
  }
  for (const [i, sign] of [
    [2, 1],
    [4, -1],
  ]) {
    const col = p.summary.columns[i];
    col.current = cents(col.current + sign * amount);
    col.ytd = cents(col.ytd + sign * ytd);
  }
  p.payments[0].amount = cents(p.payments[0].amount - amount);
}
for (const [index, kind] of [
  [0, 'ei'],
  [2, 'qpip'],
  [3, 'qpp'],
  [4, 'qpp2'],
]) {
  for (const change of [-0.01, 0, 0.01, 100]) {
    const p = capped();
    adjust(p, index, 0, change);
    const a = PD.analyze(p);
    const t = tax(a, kind);
    ok(
      kind + ' annual maximum, difference ' + change,
      t?.annualMax === limits[kind] &&
        t.maxReached === (change === 0) &&
        t.excess === Math.max(0, change) &&
        hasAlert(a, kind) === change > 0 &&
        check(a, 'netYtd')?.status === 'ok' &&
        (change <= 0 || !a.projections[kind]),
    );
  }
}
{
  const a = PD.analyze(
    makePayslip({
      start: '2027-11-01',
      prev: { qpp: 4611.6, ei: 913.32 },
      rows: () => [['Heures régulières', 40, 50, 1640, 82000]],
    }),
  );
  ok(
    'missing second pension line in the contribution band needs eligibility review',
    check(a, 'missing-qpp2')?.outcome === 'unavailable' && !a.govChecks.qpp2,
  );
  ok('no second pension review below the earnings threshold', !check(PD.analyze(makePayslip()), 'missing-qpp2'));
}
const regular = () => makePayslip({ start: '2027-11-01', rows: () => [['Heures régulières', 40, 40, 1700, 68000]] });
for (const correction of [false, true]) {
  const p = regular();
  const rows = p.sections[1].rows;
  if (!correction) adjust(p, 0, 30);
  const additional = correction ? -30 : 30;
  for (const k of ['amount', 'ytd']) rows[0].values[k] = cents(rows[0].values[k] - additional);
  rows.push({ desc: 'Assurance-emploi', values: { amount: additional, ytd: additional } });
  for (const order of ['original', 'reversed']) {
    if (order === 'reversed') rows.reverse();
    const a = PD.analyze(p);
    const t = tax(a, 'ei');
    ok(
      'EI ' + (correction ? 'correction' : 'duplicate') + ' in ' + order + ' order',
      a.taxRows.length === 6 &&
        a.taxes.length === 5 &&
        t.amount === (correction ? 20.64 : 50.64) &&
        hasAlert(a, 'ei') === !correction &&
        t.ytd === box(a, 't4', '18'),
    );
  }
}
{
  const p = regular();
  const rows = p.sections[1].rows;
  const ytd = rows[0].values.ytd;
  rows[0].values.amount = 10;
  rows.push({ desc: 'Assurance-emploi', values: { amount: 10.64, ytd } });
  const a = PD.analyze(p);
  ok(
    'a repeated annual figure reconciles once against printed totals',
    tax(a, 'ei')?.ytd === ytd && check(a, 'netYtd')?.status === 'ok' && !hasAlert(a, 'ei'),
  );
  rows.at(-1).values.ytd = null;
  const b = PD.analyze(p);
  ok(
    'unknown annual correction prevents a cap claim and a partial T4 amount',
    !tax(b, 'ei')?.annualMax && box(b, 't4', '18') == null && check(b, 'netYtd')?.outcome === 'unavailable',
  );
}
{
  const p = regular();
  const rows = p.sections[1].rows;
  rows[2].desc = 'Other Withholding';
  rows[3].desc = 'CPP - Canada Pension Plan';
  rows[4].desc = 'PIT ON - Provincial Income Tax';
  p.header.companyAddress = '123 Example, Example, ON A1A 1A1';
  const a = PD.analyze(p);
  ok(
    'outside Québec there is no Québec limit, RL-1 or EI forecast',
    a.province === 'other' && !tax(a, 'ei')?.annualMax && !a.slips.rl1.length && !a.projections.ei,
  );
}
{
  const p = regular();
  p.sections[1].rows.push({ desc: 'CPP - Canada Pension Plan', values: { amount: 0, ytd: 75 } });
  const a = PD.analyze(p);
  ok(
    'combined provincial histories require confirmation before checking annual contributions',
    a.province === 'mixed' && !tax(a, 'ei').annualMax && check(a, 'mixedProvince')?.outcome === 'unavailable',
  );
}
{
  const semimonth = (start, days) =>
    PD.analyze(
      makePayslip({
        start,
        days,
        payDate: '2027-03-02',
        qppPays: 24,
        rows: () => [['Heures régulières', 80, 35, 320, 11200]],
        back: 40,
      }),
    );
  for (const a of [semimonth('2027-02-01', 15), semimonth('2027-02-16', 13)]) {
    ok(
      'calendar half in February starting ' + a.meta.periodStart + ' uses 24 pays',
      a.meta.Pyear === 24 &&
        a.govChecks.qpp?.expected === 168.28 &&
        a.govChecks.fedTax?.expected === 199.23 &&
        a.govChecks.qcTax?.expected === 263.57,
    );
  }
  const leap = PD.analyze(makePayslip({ start: '2024-02-16', days: 14, qppPays: 24 }));
  ok('leap-day second half can resolve to semi-monthly', leap.meta.Pyear === 24 && leap.meta.Ps.includes(26));
  for (const n of [26, 27]) {
    const a = PD.analyze(makePayslip({ start: '2027-01-01', payDate: '2027-01-15', days: 14, qppPays: n }));
    ok(
      n + ' biweekly pays applied consistently',
      a.meta.P === 26 && a.meta.Pyear === n && [a.govChecks.qpp, a.govChecks.fedTax, a.govChecks.qcTax].every((x) => x?.pays === n),
    );
  }
  const p = capped();
  p.header.payDate = '2027-11-12';
  adjust(p, 1, 313.97 - 309.78);
  adjust(p, 5, 382.93 - 378.75);
  const a = PD.analyze(p);
  ok(
    'capped pension leaves the 53-pay calendar available for both tax estimates',
    a.meta.Pyear === 53 && a.govChecks.fedTax?.expected === 313.97 && a.govChecks.qcTax?.expected === 382.93,
  );
  adjust(p, 1, -4.19);
  const b = PD.analyze(p);
  ok(
    'contradictory evidence leaves the calendar unresolved',
    b.meta.frequencyUncertain && !b.govChecks.fedTax && !b.govChecks.qcTax && check(b, 'frequency')?.outcome === 'unavailable',
  );
  const c = PD.analyze(p, { payPeriods: 52 });
  ok(
    'a confirmed calendar overrides the tie and reveals the remaining difference',
    c.meta.Pyear === 52 &&
      c.govChecks.fedTax?.expected === 309.78 &&
      c.govChecks.qcTax?.expected === 378.75 &&
      check(c, 'qcTax')?.outcome === 'different',
  );
  const monthly = makePayslip({ start: '2027-01-01', days: 31, payDate: '2027-01-31', prev: { ei: 887 } });
  const row = monthly.sections[1].rows[0].values;
  row.ytd = 900;
  ok('monthly projection preserves end-of-month across February', PD.analyze(monthly).projections.ei?.date === '2027-02-28');
}
{
  const p = regular();
  const rows = p.sections.flatMap((s) => s.rows);
  const item = rows.find((r) => r.desc === 'Avantage imposable prov.');
  for (const [label, target] of [
    ['Avantage imposable provincial', null],
    ['Provincial taxable benefit - group life insurance', 'L'],
    ['Avantage imposable provincial - assurance maladie', 'J'],
    ['Provincial taxable benefit - group life and health', null],
  ]) {
    item.desc = label;
    const a = PD.analyze(p);
    ok(
      'insurance classification for ' + label,
      ['L', 'J'].every((k) => box(a, 'rl1', k) === (k === target ? 743.6 : undefined)),
    );
  }
  item.desc = 'Avantage imposable provincial - assurance maladie';
  item.values.ytd = 0;
  ok('a printed zero survives as zero', box(PD.analyze(p), 'rl1', 'J') === 0);
}
PD.PACKS = [await encryptPack(TEST_PACK, TEST_MATERIALS, 1000)];
PD.AGREEMENTS = [];
await PD.unlockFor(makePayslip(VARIANTS.payslip()).header);
for (const i of [6, 7]) {
  const p = makePayslip(VARIANTS.payslip());
  p.sections[0].rows[i].desc = 'Prime de soir';
  const a = PD.analyze(p);
  ok(
    'mislabeled shift is flagged regardless of order, row ' + (i + 1),
    a.checks.filter((c) => c.id.startsWith('shift-') && c.status === 'warn').length === 1,
  );
}
