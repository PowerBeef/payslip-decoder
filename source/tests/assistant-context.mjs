// Exercise conversations against the fictional sample and dated, made-up payments.
// No questions, answers, employee identifiers or payment amounts belong in the context.
import fs from 'node:fs';
import { PD, makePayslip } from '../tools/fake_payslip.mjs';
import '../src/i18n.js';
import '../src/sample.js';
import '../src/assistant-model.js';
import '../src/assistant.js';

const ui = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
const makeL = new Function('PD', ui.slice(ui.indexOf('function makeL('), ui.indexOf('  const val = (x, L)')) + ';return makeL')(PD);
const en = makeL('en'),
  fr = makeL('fr');
const sample = { A: PD.analyze(PD.SAMPLE) };
const check = (what, ok) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + what);
  if (!ok) process.exitCode = 1;
};
function ask(q, previous, recs = [sample], cur = 0) {
  const answer = PD.Ask.answer(q, { recs, cur, makeL, lang: 'en', previous: previous?.context });
  return { ...answer, text: PD.Ask.text(answer) };
}
const reply = (...qs) => qs.reduce((prev, q) => ask(q, prev), null);
const has = (s, ...amounts) => amounts.every((v) => s.text.includes(makeL(s.lang).money(v)));
const noAmounts = (s) => !!s.text && !s.text.includes('$');
const qpp = 'How much did I pay in QPP?';
const dues = 'Combien de cotisations syndicales?';
const ot = 'How much overtime did I get?';
const saved = ask(qpp);
const topic = JSON.stringify(saved.context);
check(
  'conversation context contains no question, pay figure or employee details',
  saved.context.line === 'qpp' && ![qpp, sample.A.meta.name, sample.A.meta.employeeId, '81.82'].some((x) => x && topic.includes(x)),
);
check(
  'same follow-up, different original subject',
  has(reply(dues, 'Et depuis janvier?'), 665.98) && has(reply(qpp, 'Et depuis janvier?'), 3083.49),
);
check('explicit subject wins even across languages', has(reply(dues, 'What about overtime?', 'Et depuis janvier?'), 2349.4));
check(
  'a new complete question is independent of the previous topic',
  has(reply(qpp, 'Quel est mon salaire brut?'), sample.A.summary.gross),
);
check(
  'a percentage follows the selected deduction',
  reply(qpp, 'What is that as a percentage of gross pay?').text.includes(en.pct((81.82 / sample.A.summary.gross) * 100)),
);
check('a prompt naming the percentage directly also selects the deduction', has(reply('What percent of my gross was QPP?'), 81.82));
check(
  'plan-specific follow-up restricts the maximum',
  has(reply(qpp, 'Quel est le maximum?'), 4479.3) && !has(reply(qpp, 'What is its maximum?'), 895.7),
);
check('brief explanation stays on the prior topic', reply(qpp, 'Peux-tu m’expliquer?').text.includes('RRQ'));
check('bare follow-up with cleared history asks for an item', noAmounts(reply('Et depuis janvier?')));
check('a refund question never inherits an amount', noAmounts(reply(qpp, 'Will I get a tax refund?')));
check('hours remain hours when a subcategory is named', reply('How many hours did I work?', 'What about overtime?').text.includes('4 h'));
check('overtime hours lead the answer', reply(ot, 'And in hours?').text.indexOf('4 h') < reply(ot, 'And in hours?').text.indexOf('$'));
check('annual overtime hours are taken from their own column', reply(ot, 'Et en heures cette année?').text.includes('54 h'));
check('an explicit multiplier supersedes the last one', has(reply(ot, 'And this year?', 'Et en temps double?'), 445.6));
check(
  'an amount can be converted to an hourly average',
  has(reply('What was my gross pay?', 'What is that per hour?'), sample.A.summary.gross / 44),
);
check('a rate has no cumulative total', noAmounts(reply('What is my hourly rate?', 'And since January?')));
check(
  'returning to one payment preserves income tax as the subject',
  has(reply('How much income tax did I pay this year?', 'And this pay?'), 240.98),
);
for (const [q, v] of [
  ['How much did I earn before deductions this year?', sample.A.summary.grossYtd],
  ['Combien ai-je gagné avant impôts cette année?', sample.A.summary.grossYtd],
  ['What is my net pay after taxes this year?', sample.A.summary.netYtd],
  ['Quel est mon net après impôts cette année?', sample.A.summary.netYtd],
  ['How much did I pay in deductions this year?', sample.A.summary.grossYtd - sample.A.summary.netYtd],
])
  check(q, has(reply(q), v));
const both = reply('How much QPP and QPIP did I pay?');
const clarify = ask('What is its maximum?', both);
check(
  'combined request gives two answers and an ambiguous follow-up gives two options',
  has(both, 81.82, 5.8) && noAmounts(clarify) && clarify.chips.length === 2,
);
check(
  'both clarification buttons select the corresponding item',
  clarify.chips.every((q, i) => has(reply(q), [81.82, 5.8][i])),
);
for (const q of [
  'Je veux le provincial, pas l’impôt fédéral',
  'Not federal tax, just provincial tax',
  'How much provincial, not federal tax?',
]) {
  const a = reply(q);
  check(q, has(a, 137.43) && !has(a, 103.55));
}
check('a leading exclusion does not remove the requested item', has(reply('Sauf le RRQ, combien pour le RQAP?'), 5.8));
check(
  'named federal and provincial amounts are both included',
  has(reply('Combien d’impôt provincial et fédéral séparément?'), 103.55, 137.43),
);
for (const [id, english, french] of [
  ['life', 'life insurance', 'assurance vie'],
  ['union', 'union dues', 'cotisations syndicales'],
  ['pension', 'pension', 'régime de retraite'],
  ['medDent', 'medical insurance', 'assurance médicaments'],
  ['charity', 'charity', 'dons de charité'],
]) {
  const item = sample.A.deductions.find((row) => row.kind === id);
  const target = PD.Ask.deductionTarget(sample.A, id);
  for (const question of ['How much did I pay for ' + english + '?', 'Combien ai-je payé en ' + french + '?']) {
    const a = reply(question);
    check(question, has(a, item.amount) && a.links[0]?.[1] === target && /row\d+$/.test(target));
  }
}

const slip = (start, rate, employeeId = '2301') => ({
  A: PD.analyze(makePayslip({ start, header: { employeeId }, rows: () => [['Heures régulières', 40, rate, 800]] })),
});
const current = slip('2026-11-01', 24),
  older = slip('2025-11-02', 32),
  previous = slip('2026-10-25', 23),
  unrelated = slip('2026-11-01', 33, '1204');
const recs = [current, older, previous, unrelated];
const annual = ask('How much QPP did I pay in 2025?', null, recs);
const yearNow = ask('And this year?', annual, recs);
check(
  'historical answer and follow-up use their respective years',
  annual.record === older && annual.text.includes('2025') && yearNow.text.includes('2026') && !yearNow.record,
);
check('switching the selected employee invalidates the topic', noAmounts(ask('Et depuis janvier?', annual, recs, 3)));
check('switching to a different pay date also resets the topic', noAmounts(ask('Et depuis janvier?', annual, recs, 2)));
check(
  'reanalyzing the selected record invalidates prior references',
  noAmounts(ask('Et depuis janvier?', annual, [{ A: { ...current.A } }, older])),
);
check('a closed historical record cannot lend context to another payslip', noAmounts(ask('Et depuis janvier?', annual, [current])));
const pick = ask('Compare my 2025 and 2026 payslips', null, recs);
const comparison = ask('The November 5 one', pick, recs);
const line = ask('And QPP?', comparison, recs);
check(
  'the requested date resolves the ambiguous year',
  noAmounts(pick) &&
    comparison.intent === 'compare' &&
    comparison.text.includes('2025') &&
    comparison.text.includes('2026') &&
    has(comparison, 360),
);
check(
  'a named item keeps the resolved pair, even with a third slip selected',
  line.intent === 'compare' && line.text.includes('2025') && line.text.includes('2026') && has(line, 360),
);
check(
  'unsupported custom ranges do not return a single weekly amount',
  noAmounts(ask('How much did I make in the last two weeks?', null, recs)),
);

const leave = {
  A: PD.analyze(
    makePayslip({
      rows: () => [
        ['Heures régulières', 32, 24, 700],
        ['Maladie', 8, 24, 16],
      ],
    }),
  ),
};
const worked = ask('How many hours did I work?', null, [leave]);
check(
  'worked hours precede paid hours when leave is present',
  worked.text.includes('32 h') && worked.text.indexOf('32 h') < worked.text.indexOf('40 h'),
);
check('cumulative hours exclude sick leave from work', ask('Et cette année?', worked, [leave]).text.includes(fr.h(700)));
const partial = {
  A: { ...leave.A, earnings: leave.A.earnings.map((x) => (x.cat === 'regular' ? { ...x, hours: null, ytdHours: null } : x)) },
};
check('missing hours do not reduce the denominator to paid leave', noAmounts(ask('How much do I earn per paid hour?', null, [partial])));
check(
  'missing annual hours cannot become current hours or zero',
  /unavailable/.test(ask('How many hours did I work this year?', null, [partial]).text),
);
