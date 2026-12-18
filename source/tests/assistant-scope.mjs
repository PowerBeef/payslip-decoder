// Regression checks for payment, date and employee selection. Only the fictional generator is used.
import fs from 'node:fs';
import { makePayslip, PD } from '../tools/fake_payslip.mjs';
import '../src/i18n.js';
import '../src/assistant-model.js';
import '../src/assistant.js';

const ui = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
const fmt = ui.slice(ui.indexOf('function makeL('), ui.indexOf('  const val = (x, L)'));
const makeL = new Function('PD', fmt + '; return makeL;')(PD);
const slip = (start, rate, id, employeeId = '1001') => ({
  id,
  A: PD.analyze(
    makePayslip({
      start,
      header: { employeeId },
      rows: () => [['Heures régulières', 40, rate, 800]],
    }),
  ),
});
const first = slip('2025-10-26', 30, 1);
const previous = slip('2026-10-25', 27, 2);
const latest = slip('2026-11-01', 24, 3);
const outsider = slip('2025-10-26', 41, 4, '2002');
const open = [latest, outsider, first, previous]; // deliberately unsorted
const en = makeL('en');
const fr = makeL('fr');
const reply = (q, current = latest, recs = open, pair) =>
  PD.Ask.text(PD.Ask.answer(q, { recs, cur: recs.indexOf(current), makeL, lang: 'fr', pair }));
const check = (label, value) => {
  console.log((value ? 'PASS ' : 'FAIL ') + label);
  if (!value) process.exitCode = 1;
};
const withheld = (s) => !!s.trim() && !s.includes('$');

check('explicit historical rate in English uses the matching year', reply('What was my hourly rate in 2025?').includes(en.money(30)));
check('explicit historical rate in French uses the matching year', reply('Quel était mon taux horaire en 2025?').includes(fr.money(30)));
check(
  'the selected worker is required for an earlier year',
  withheld(reply('What was my hourly rate in 2025?', latest, [outsider, latest])),
);
check('unknown future year does not quote the selected rate', withheld(reply('What will my hourly rate be in 2099?')));
check(
  'historical income uses that year’s cumulative figures',
  reply('How much did I earn in 2025?').includes(en.money(first.A.summary.grossYtd)),
);
const box = reply('What is box 14 on my 2025 T4?');
check('historical T4 estimate uses the requested year', box.includes('2025') && !box.includes('2026') && box.includes('14'));
check('unavailable tax year does not borrow an estimate', withheld(reply('What is box 14 on my 2025 T4?', latest, [latest])));
check(
  'earlier dates can be selected by month name in English',
  reply('What was my hourly rate on November 5, 2026?').includes(en.money(27)),
);
check(
  'earlier dates can be selected by month name in French',
  reply('Quel était mon taux horaire le 5 novembre 2026?').includes(fr.money(27)),
);
check(
  'a period end is distinct from a payment date',
  reply('What was my gross for the pay period ending October 31, 2026?').includes(en.money(previous.A.summary.gross)),
);
check('a month/day collision prompts for an unambiguous date', withheld(reply('What was my hourly rate on 05/11/2026?')));
check('a nonexistent calendar date does not silently pick an adjacent slip', withheld(reply('What was my hourly rate on 2026-02-30?')));
check(
  'a request for the previous payment uses the previous record',
  reply('What was my net pay on my previous payslip?').includes(en.money(previous.A.summary.net)),
);
check('last week is exactly one week earlier', reply('What was my gross pay last week?').includes(en.money(previous.A.summary.gross)));
check('a payment a year earlier is not last week', withheld(reply('What was my gross pay last week?', latest, [first, latest])));
check('previous never falls forward when the first payment is selected', withheld(reply('What changed since my last payslip?', first)));
check('a request for a missing period yields no amounts', withheld(reply('What was my net pay on my previous payslip?', first)));
const years = reply('Compare my 2025 and 2026 payslips');
check('multiple candidates for a requested year lead to clarification', withheld(years) && /date/i.test(years));
const pair = reply('Compare my 2025 and 2026 payslips', latest, [first, latest, outsider]);
check('two unique requested years compare directly', /2025.*2026/.test(pair) && pair.includes(en.money(240)));
const dated = reply('Compare my pay on 2025-11-06 and 2026-11-05');
check(
  'two dates identify a pair independently of the current payment',
  /2025.*2026/.test(dated) && dated.includes(en.money(120)) && !dated.includes(en.money(latest.A.summary.net)),
);
const from = reply('Pourquoi ma paie a baissé depuis 2025?');
check('French comparison against a stated baseline includes both years', /2025.*2026/.test(from) && from.includes(fr.money(240)));
const bound = reply('Why is my pay lower?', latest, open, [first, latest]);
check('an imported pair wins over a closer payment date', /2025.*2026/.test(bound) && bound.includes(en.money(240)));
check('a different employee cannot enter a forced pair', withheld(reply('Why is my pay lower?', latest, open, [outsider, latest])));
check(
  'a stale import whose originating record was closed cannot be replayed',
  withheld(reply('Why is my pay lower?', latest, [previous, latest], [first, latest])),
);
check(
  'a pair from a different selection cannot displace the selected worker',
  withheld(reply('Why is my pay lower?', outsider, open, [first, latest])),
);
