// Independent verdict and completeness checks. All payroll data here is fictional.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PD, makePayslip, VARIANTS, payslipPdf } from './fixtures.mjs';

const ok = (name, condition) => {
  console.log((condition ? 'PASS ' : 'FAIL ') + name);
  if (!condition) process.exitCode = 1;
};
const by = (a, id) => a.checks.find((c) => c.id === id);
const money = (v) => Math.round(v * 100) / 100;
const L = { lang: 'en', money: (v) => '$' + v.toFixed(2), num: String };
async function sample(change = () => {}) {
  const p = makePayslip(VARIANTS.payslip());
  change(p);
  const { pages, doc } = await PD.extractPages(pdfjs, await payslipPdf(p));
  try {
    return PD.analyze(PD.parsePayslip(pages));
  } finally {
    await doc.loadingTask.destroy();
  }
}
const control = await sample();
const clear = PD.checkVerdict(control, L);
ok(
  'complete pay distinguishes direct checks from two income tax estimates',
  clear.complete &&
    !clear.attention.length &&
    control.checkStats.estimate === 2 &&
    control.checkStats.verified + 2 === control.checkStats.total,
);
ok(
  'a printed zero rate and amount remain valid',
  (
    await sample((p) =>
      p.sections[0].rows.push({
        desc: 'Heures régulières',
        values: { hours: 1, rate: 0, amount: 0, ytdHours: 1, ytd: 0 },
      }),
    )
  ).checkStats.review === 0,
);

const adjustedTax = (delta) =>
  sample((p) => {
    for (const r of [p.sections[1].rows[1], p.sections[1].total]) {
      r.values.amount = money(r.values.amount + delta);
      r.values.ytd = money(r.values.ytd + delta);
    }
    for (const k of ['current', 'ytd']) {
      p.summary.columns[2][k] = money(p.summary.columns[2][k] + delta);
      p.summary.columns[4][k] = money(p.summary.columns[4][k] - delta);
    }
    p.payments[0].amount = money(p.payments[0].amount - delta);
  });
const tax = await adjustedTax(100);
const close = await adjustedTax(0.5);
const withoutRules = await sample((p) => {
  Object.assign(p.header, { payDate: '2022-11-12', periodStart: '2022-11-01', periodEnd: '2022-11-07' });
});
const missingClaims = await sample((p) => {
  p.withholding = [];
});
for (const lang of ['en', 'fr']) {
  const locale = { ...L, lang };
  const diff = PD.checkVerdict(tax, locale);
  ok(
    `${lang} • balanced $100 income tax difference stays in the verdict`,
    !diff.complete &&
      diff.attention[0]?.id === 'fedTax' &&
      diff.attention[0]?.outcome === 'different' &&
      diff.attention[0].title(locale).includes('100.00') &&
      tax.checkStats.ok < tax.checkStats.total &&
      (lang === 'fr' ? /écart/i : /difference/i).test(diff.headline),
  );
  const skipped = PD.checkVerdict(withoutRules, locale);
  ok(
    `${lang} • unsupported year never reports verified tax formulas`,
    !skipped.complete &&
      by(withoutRules, 'noParams')?.outcome === 'unavailable' &&
      skipped.attention.some((c) => c.title(locale).includes('2022')) &&
      withoutRules.checkStats.estimate === 0,
  );
  const claims = PD.checkVerdict(missingClaims, locale);
  ok(
    `${lang} • missing claim section identifies both unverified tax amounts`,
    !claims.complete &&
      claims.attention.filter((c) => c.id.startsWith('skipped-')).length === 2 &&
      claims.attention.every((c) => c.outcome === 'unavailable'),
  );
}
ok('a small difference remains approximate', by(close, 'fedTax')?.outcome === 'close' && !PD.checkVerdict(close, L).complete);
const missingNet = await sample((p) => {
  p.summary.columns.at(-1).current = null;
});
ok(
  'blank current net leaves the annual check intact',
  missingNet.summary.net == null &&
    missingNet.incomplete &&
    by(missingNet, 'netCalc')?.outcome === 'unavailable' &&
    by(missingNet, 'netYtd')?.outcome === 'verified' &&
    by(missingNet, 'deposit')?.outcome === 'unavailable',
);
const noNetColumn = await sample((p) => {
  p.summary.columns.pop();
});
ok('a missing net column never falls back to another amount', noNetColumn.summary.net == null && noNetColumn.summary.netYtd == null);
const zeroNet = await sample((p) => {
  const amount = p.summary.columns.at(-1).current;
  p.summary.columns.at(-1).current = 0;
  p.payments[0].amount = 0;
  p.summary.columns[1].current = money(p.summary.columns[1].current + amount);
  const post = p.sections[2];
  post.rows.push({ desc: 'Other', values: { amount, ytd: 0 } });
  post.total.values.amount = p.summary.columns[1].current;
});
ok(
  'a net of exactly zero still runs reconciliation',
  zeroNet.summary.net === 0 && by(zeroNet, 'netCalc')?.status === 'ok' && by(zeroNet, 'deposit')?.status === 'ok',
);

const unreadablePayment = makePayslip(VARIANTS.payslip());
unreadablePayment.payments[0].amount = null;
ok('unknown deposit is not a mismatch', by(PD.analyze(unreadablePayment), 'deposit')?.outcome === 'unavailable');
const incomplete = await sample((p) =>
  p.sections[0].rows.push({
    desc: 'Temps supplémentaire 1.5',
    dates: p.sections[0].rows[0].dates,
    values: { hours: 5, rate: 30 },
  }),
);
ok(
  'incomplete line names the missing payment and blocks a clean verdict',
  incomplete.incomplete &&
    by(incomplete, 'incompleteLines')?.detail(L).includes('5 h') &&
    by(incomplete, 'earnSum')?.outcome === 'unavailable',
);
for (const [idx, id] of [
  [0, 'earnSum'],
  [1, 'taxSum'],
  [2, 'dedSum0'],
]) {
  const subtotal = await sample((p) => {
    p.sections[idx].total.values.amount += 100;
  });
  ok(
    `${id} • a discrepancy only in the printed subtotal gets flagged`,
    by(subtotal, id)?.outcome === 'different' &&
      by(subtotal, id).detail(L).includes('printed subtotal') &&
      !PD.checkVerdict(subtotal, L).complete,
  );
}
const ytd = await sample((p) => {
  p.sections[0].total.values.ytd += 100;
});
ok('printed annual subtotal is checked even when summary and lines agree', by(ytd, 'netYtd')?.status === 'warn');
const retro = PD.analyze(makePayslip(VARIANTS.backpay()));
ok(
  'prior hours and earnings stay separate from current work',
  retro.retroAmount === 30 &&
    retro.retroHours === 40 &&
    retro.hoursWorked === control.hoursWorked &&
    retro.hoursPaid === control.hoursPaid &&
    retro.hoursByCat.find((x) => x.cat === 'regular')?.hours === control.hoursByCat.find((x) => x.cat === 'regular')?.hours,
);
