// Workday layout regression checks. Only fictional local data is used.
import * as pdfjs from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { PD, VARIANTS, makePayslip, payslipPdf } from './fixtures.mjs';

let failures = 0;
const ok = (name, pass) => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name);
  if (!pass) failures++;
};
const draw = async (p) => {
  const { pages, doc } = await PD.extractPages(pdfjs, await payslipPdf(p));
  await doc.loadingTask.destroy();
  return pages;
};
const base = await draw(makePayslip(VARIANTS.payslip()));
// Keep the PDF.js coordinates constant while exercising alternative Workday print formats.
function rewrite(pages, edit) {
  const copy = structuredClone(pages);
  for (const [page, pg] of copy.entries()) for (const item of pg.items) item.str = edit(item, page) ?? item.str;
  return copy;
}
const asDate = (pages, style) =>
  rewrite(pages, ({ str }) => str.replace(/(\d\d)\/(\d\d)\/(\d{4})/g, style === 'DMY' ? '$2/$1/$3' : '$3-$1-$2'));
const headerDates = (...dates) =>
  rewrite(base, ({ str, y }) => {
    if (y === 157.5 && /\d\d\/\d\d\/\d{4}/.test(str)) return dates.shift() || '';
  });
const parse = PD.parsePayslip;
const first = (parsed) => parsed.sections[0].rows[0];
for (const style of ['MDY', 'DMY', 'YMD']) {
  const p = parse(style === 'MDY' ? base : asDate(base, style));
  const h = p.header;
  ok(
    style + ' header fits exactly one calendar period',
    h.periodStart === '2026-11-01' && h.periodEnd === '2026-11-07' && h.payDate === '2026-11-12' && h.dateOrder === style && !h.dateChoices,
  );
  ok(style + ' earnings use the header calendar', first(p).dates?.from === h.periodStart && first(p).dates?.to === h.periodEnd);
}
const back = asDate(await draw(makePayslip(VARIANTS.backpay())), 'DMY');
ok(
  'prior earnings retain their own dates',
  parse(back).sections[0].rows.some((r) => r.dates?.from === '2026-05-03' && r.dates.to === '2026-05-09'),
);
ok('merged year-first slips split correctly', JSON.stringify(PD.splitPayslips([...asDate(base, 'YMD'), ...back])) === '[[0,1],[2,3]]');
const ambiguous = headerDates('02/02/2026', '02/03/2026', '02/03/2026');
const unresolved = parse(ambiguous);
ok(
  'no pay date is assumed when two period interpretations fit',
  !unresolved.header.payDate && unresolved.header.dateChoices?.length === 2 && unresolved.warnings.includes('dates-ambiguous'),
);
ok(
  'a per-document choice resolves both interpretations and has no effect on the next parse',
  parse(ambiguous, { dateOrder: 'DMY' }).header.payDate === '2026-03-02' &&
    parse(ambiguous, { dateOrder: 'MDY' }).header.payDate === '2026-02-03' &&
    !parse(ambiguous).header.payDate,
);
for (const [label, dates] of [
  ['missing pay date', ['11/01/2026', '11/07/2026']],
  ['no dates', []],
  ['invalid leap day', ['2025-02-22', '2025-02-29', '2025-03-06']],
  ['April 31', ['2026-04-24', '2026-04-31', '2026-05-06']],
  ['reversed period', ['2026-11-07', '2026-11-01', '2026-11-12']],
  ['pay before period', ['2026-11-01', '2026-11-07', '2026-10-31']],
  ['implausible period', ['2026-01-11', '2026-07-11', '2026-12-11']],
]) {
  const p = parse(headerDates(...dates));
  ok(
    label + ' is reported without a guessed year',
    !p.header.payDate && !p.header.periodEnd && p.warnings.some((w) => w.startsWith('dates-')),
  );
}
ok('leap-day header accepted', parse(headerDates('2024-02-23', '2024-02-29', '2024-03-05')).header.periodEnd === '2024-02-29');
const mixed = parse(headerDates('2026-11-01', '2026-11-07', '2026-11-12'));
ok('year-first header and matching slash-formatted rows', first(mixed).dates?.to === '2026-11-07' && !mixed.warnings.length);
const badLine = parse(rewrite(base, ({ str }) => str.replace('11/01/2026 - 11/07/2026', '11/35/2026 - 11/07/2026')));
ok('unusable line dates do not roll over to a later month', !first(badLine).dates && badLine.warnings.includes('line-dates-invalid'));
const numeric = (pages, transform) => parse(rewrite(pages, ({ str, y, x1 }, page) => transform(str, y, x1, page)));
const cad = numeric(base, (s) => (s === '913.86' ? 'CA$ ' + s : s));
ok('CA$ amount recognized as current net and deposit', cad.summary.columns.at(-1).current === 913.86 && cad.payments[0].amount === 913.86);
const fr = rewrite(base, ({ str }) => (/\d\.\d{2}$/.test(str) ? str.replaceAll(',', '\u202f').replace('.', ',') : str));
const french = parse(fr);
ok(
  'French decimal deposit agrees with the summary',
  french.payments[0].amount === 913.86 && french.summary.columns.at(-1).current === 913.86,
);
ok('narrow-space grouping in year-to-date amounts', first(french).values.ytd === 20107.7);
const rateRow = (pages, rate, amount) =>
  numeric(pages, (s, y, x) => {
    if (y !== 241.5) return s;
    if (Math.abs(x - 235.4) < 0.5) return rate;
    if (Math.abs(x - 282.2) < 0.5) return amount;
    return s;
  });
ok('three-place comma rate', first(rateRow(fr, '28,125', '956,25')).values.rate === 28.125);
ok('three-place dot rate', first(rateRow(base, '28.125', '956.25')).values.rate === 28.125);
ok('line calculation resolves mixed format', first(rateRow(base, '28,125', '956.25')).values.rate === 28.125);
ok('grouped integer rate agrees with line calculation', first(rateRow(base, '1,025', '34,850.00')).values.rate === 1025);
const uncertain = rateRow(base, '28,125', '');
ok(
  'conflicting rate conventions stay unresolved without corroboration',
  first(uncertain).values.rate === null && uncertain.warnings.includes('number-ambiguous'),
);
ok('signed, grouped and parenthetical currency', PD.parseNum('(CA$ 2,150.33)') === -2150.33 && PD.parseNum('2 150,33-') === -2150.33);
ok('invalid currency fragments rejected', Number.isNaN(PD.parseNum('91$3.86')));
const split = makePayslip(VARIANTS.en());
split.payments = [
  { ...split.payments[0], bank: 'ABC', accountNumber: '00000123', amount: 150 },
  { ...split.payments[0], bank: 'XYZ', amount: 763.86 },
];
const payments = await draw(split);
const pay = parse(payments).payments;
ok(
  'three-letter bank names stay distinct from currency and account number',
  pay.length === 2 && pay[0].bank === 'ABC' && pay[1].bank === 'XYZ' && pay[0].currency === 'CAD' && pay[0].accountNumber === '00000123',
);
const unreadable = numeric(payments, (str, y, x, page) => (page && str === '150.00' ? '??' : str));
ok('unreadable transfer stays unknown', unreadable.payments[0].amount === null && unreadable.payments[1].amount === 763.86);
const fragmented = structuredClone(payments);
const units = fragmented[1].items.find((i) => i.str === '150.00');
fragmented[1].items.push({ ...units, str: '1', x0: units.x0 - 6, x1: units.x0 - 2 });
ok('a grouped payment split across PDF items keeps its thousands', parse(fragmented).payments[0].amount === 1150);
if (failures) process.exitCode = 1;
