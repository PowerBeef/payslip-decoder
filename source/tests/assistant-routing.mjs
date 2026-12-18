// Exercise the entire answer path with the built-in fictional sample, without an agreement.
import fs from 'node:fs';
import { PD } from '../tools/fake_payslip.mjs';
import '../src/i18n.js';
import '../src/sample.js';
import '../src/assistant-model.js';
import '../src/assistant.js';

const ui = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
const makeL = new Function('PD', ui.slice(ui.indexOf('function makeL('), ui.indexOf('  const val = (x, L)')) + ';return makeL')(PD);
const A = PD.analyze(PD.SAMPLE);
const ok = (name, passed) => {
  console.log((passed ? 'PASS ' : 'FAIL ') + name);
  if (!passed) process.exitCode = 1;
};
const check = (lang, question, intent, verify) => {
  const response = PD.Ask.answer(question, { recs: [{ A }], cur: 0, lang, makeL });
  ok(question, response.lang === lang && response.intent === intent && verify(PD.Ask.text(response), makeL(lang)));
};

const night = A.earnings.filter((x) => x.current && x.cat === 'night').reduce((n, x) => n + x.amount, 0);
const { gross, net } = A.summary;
for (const [lang, question, intent, expected] of [
  ['fr', 'Quel est mon salaire brut?', 'gross', gross],
  ['fr', 'Quelle est ma paie brute?', 'gross', gross],
  ['fr', 'Chu payé combien de l’heure au juste?', 'rate', A.mainRate],
  ['en', 'What was my base hourly rate?', 'rate', A.mainRate],
  ['en', 'What do I take home per paid hour?', 'per_hour', net / A.hoursPaid],
  ['en', 'What is my gross pay divided by my hours?', 'per_hour', gross / A.hoursPaid],
  ['fr', 'C’est combien ma prime de nuit en argent?', 'line_amount', night],
  ['en', 'How much extra did I get for working nights?', 'line_amount', night],
])
  check(lang, question, intent, (text, L) => text.includes(L.money(expected)));

for (const [lang, question] of [
  ['fr', 'Quelle est la différence entre le brut et le net?'],
  ['en', 'What is the difference between gross and net?'],
])
  check(lang, question, 'breakdown', (text, L) => [gross, net, gross - net].every((value) => text.includes(L.money(value))));

for (const [lang, question] of [
  ['fr', 'Combien d’heures ils m’ont payé en tout?'],
  ['en', 'How many hours did payroll pay me for altogether?'],
])
  check(lang, question, 'hours', (text, L) => text.includes(L.h(A.hoursPaid)));
check('fr', 'Est-ce qu’ils m’ont payé du rétro sur cette paye?', 'retro', (text) => /rétro/i.test(text));

// A recognized payroll word in an unsupported request must not trigger a current amount.
for (const [lang, question, boundary] of [
  ['fr', 'Ma prochaine paie sera versée quand?', /calendrier/i],
  ['en', 'What date will my next pay be?', /calendar/i],
  ['en', 'When will I be paid?', /calendar/i],
  ['fr', 'Quand vais-je recevoir mon dépôt?', /calendrier/i],
  ['fr', 'Vais-je avoir un retour d’impôt cette année?', /remboursement/i],
  ['en', 'Will I get an income tax refund this year?', /refund/i],
  ['fr', 'Si je fais 12 heures de plus la semaine prochaine ça va me donner combien net?', /prévoir/i],
  ['en', 'What will my take-home be if I work 12 extra hours next week?', /cannot predict/i],
  ['en', 'How much will I make next week?', /cannot predict/i],
  ['en', 'What time do I start my shift tomorrow?', /work schedule/i],
  ['fr', 'Y va-tu neiger en fin de semaine?', /talon/i],
  ['en', 'Is there snow in the forecast for Saturday?', /payslip/i],
  ['fr', 'Tu me recommandes combien dans mon REER?', /placement/i],
  ['en', 'How much should I invest in my RRSP?', /cannot recommend/i],
  ['en', 'Can you update my bank account?', /contact payroll/i],
  ['fr', 'Peux-tu modifier mon dépôt direct?', /service de la paie/i],
])
  check(lang, question, 'other', (text) => boundary.test(text) && !text.includes('$'));
