// Numeric answers must distinguish unreadable fields from printed zeroes. Use fictional PDFs only.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import fs from 'node:fs';
import { PD, makePayslip, payslipPdf } from './fixtures.mjs';
import '../src/i18n.js';
import '../src/assistant-model.js';
import '../src/assistant.js';
const ui = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
const makeL = new Function('PD', ui.slice(ui.indexOf('function makeL('), ui.indexOf('  const val = (x, L)')) + ';return makeL;')(PD);
const en = makeL('en', null);
const ok = (name, yes) => {
  console.log((yes ? 'PASS ' : 'FAIL ') + name);
  if (!yes) process.exitCode = 1;
};
async function read(change = () => {}, start = '2026-11-01') {
  const p = makePayslip({ start, rows: () => [['Heures régulières', 40, 24, 800]] });
  change(p.sections);
  const { pages, doc } = await PD.extractPages(pdfjs, await payslipPdf(p));
  try {
    return PD.analyze(PD.parsePayslip(pages));
  } finally {
    await doc.loadingTask.destroy();
  }
}
const ask = (q, ...items) => {
  const out = PD.Ask.text(PD.Ask.answer(q, { recs: items.map((A) => ({ A })), cur: items.length - 1, makeL, lang: 'en' }));
  if (process.argv.includes('--show')) console.log(q, out);
  return out;
};
const split = (entries, id) => entries.find((x) => x.id === id).amount;
const old = await read(undefined, '2026-10-25');
const missing = await read((s) => {
  for (const [sec, row] of [
    [1, 3],
    [3, 0],
    [4, 0],
  ])
    delete s[sec].rows[row].values.amount;
});
const qpp = ask('How much QPP did I pay?', missing);
ok(
  'a missing contribution has neither an invented percentage nor an invented amount',
  /amount unavailable/i.test(qpp) &&
    !qpp.includes('%') &&
    !qpp.includes(en.money(0)) &&
    missing.taxes.find((x) => x.kind === 'qpp').pctOfGross === null,
);
ok(
  'a missing current field invalidates its group but leaves complete YTD amounts available',
  ['gov', 'pensionUnion'].every((k) => split(missing.split, k) === null && split(missing.splitYtd, k) > 0),
);
for (const [line, amount] of [
  ['QPP', 57.3],
  ['union dues', 12.48],
  ['employer pension', 43.2],
]) {
  const answer = ask('Compare my ' + line, old, missing);
  ok(
    'no false drop or unchanged claim for missing ' + line,
    answer.includes('Amount unavailable') && !answer.includes(en.money(amount)) && !answer.includes('same on both'),
  );
}
const overall = ask('Compare my payslips', old, missing);
ok(
  'a general comparison identifies the missing deductions and excludes employer costs',
  /unavailable.*QPP.*Union dues/i.test(overall) && !/withheld|Nothing else|employer pension/i.test(overall),
);
const employer = ask('What did my employer contribute?', missing);
ok(
  'partial employer contributions cannot become a total',
  /Employer total unavailable/.test(employer) &&
    /pension contribution amount unavailable/.test(employer) &&
    employer.includes(en.money(16.9)),
);
for (const q of ['How much was withheld?', 'Why is my net pay so low?']) {
  const answer = ask(q, missing);
  ok(
    q + ' reconciles readable lines and the gap to the printed totals',
    /Incomplete breakdown/.test(answer) &&
      [305.02, 235.24, 69.78].every((n) => answer.includes(en.money(n))) &&
      (answer.match(/amount unavailable/g) || []).length === 2 &&
      !answer.includes('amount unavailable ('),
  );
}
const fr = ask('Compare mes cotisations syndicales', old, missing);
ok('missing comparison amounts are explained in French', /Montant indisponible.*syndical/i.test(fr) && !/identique/.test(fr));
const noHours = await read((s) => delete s[0].rows[0].values.hours);
for (const q of ['Compare my regular hours', 'Why is my pay lower?']) {
  const answer = ask(q, old, noHours);
  ok(
    q + ' cannot infer lost time from a blank hours field',
    /Hours unavailable/.test(answer) && !/40 h|same on both|Nothing else|accounts for/.test(answer),
  );
}
const zero = await read((s) => {
  s[1].rows[3].values.amount = 0;
  delete s[1].rows[3].values.ytd;
});
ok(
  'current zero and missing YTD are independent',
  split(zero.split, 'gov') > 0 && split(zero.splitYtd, 'gov') === null && ask('How much QPP did I pay?', zero).includes(en.money(0)),
);
ok('a printed zero can represent a real decrease', ask('Compare my QPP', old, zero).includes('−' + en.money(57.3)));
ok('a discrepancy is disclosed even when all rows are readable', ask('How much was withheld?', zero).includes(en.money(57.3)));
const absent = await read((s) => s[1].rows.splice(3, 1));
const oneSided = ask('Compare my QPP', old, absent);
ok(
  'a line on just one slip is identified without treating absence as zero',
  oneSided.includes('listed only') && !oneSided.includes('−' + en.money(57.3)),
);
const noGross = { ...zero, summary: { ...zero.summary, gross: null } };
ok(
  'unavailable gross cannot become a zero or a decrease',
  /Gross pay could not be read/.test(ask('What was my gross pay?', noGross)) &&
    /gross pay difference is unavailable/.test(ask('Compare my payslips', old, noGross)),
);
const complete = ask('How much was withheld?', old);
ok(
  'complete withholding totals still reconcile normally',
  complete.includes(en.money(305.02)) && !/incomplete|unavailable/i.test(complete),
);
const zeroHours = await read((s) => {
  Object.assign(s[0].rows[0].values, { hours: 0, amount: 0 });
});
const hourChange = ask('Compare my regular hours', old, zeroHours);
ok(
  'printed zero hours and earnings remain current values',
  zeroHours.earnings[0].current && hourChange.includes('−40 h') && !hourChange.includes('unavailable'),
);
const beforeGap = await read((s) => delete s[1].rows[3].values.amount, '2026-10-18');
const afterGap = ask('Compare my QPP', beforeGap, old);
ok('a missing earlier amount does not imply an increase', /Amount unavailable/.test(afterGap) && !afterGap.includes('+' + en.money(57.3)));
const partial = await read((s) => {
  s[0].rows.push({ desc: 'Heures régulières', dates: s[0].rows[0].dates, values: { rate: 24, amount: 48, ytdHours: 2, ytd: 48 } });
});
const partialHours = ask('Compare my regular hours', old, partial);
ok(
  'split earnings with partially missing hours can explain an amount change only',
  partialHours.includes('Hours unavailable') &&
    partialHours.includes('+' + en.money(48)) &&
    !/hours worked went|same on both|accounts for/i.test(partialHours),
);
const tax = await read((s) => delete s[1].rows[1].values.amount);
ok(
  'an unreadable income tax cannot become a subtotal or percentage',
  /total income tax is unavailable/i.test(ask('How much income tax did I pay?', tax)) && split(tax.split, 'incomeTax') === null,
);
