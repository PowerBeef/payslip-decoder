// usage: node tests/assistant.mjs [--show]      (made-up payslips from tests/fixtures.mjs)
//        PAYSLIP=/path/real.pdf [PAYSLIP2=/path/other.pdf] node tests/assistant.mjs [--show]
// The assistant's question model and answers, outside the browser:
//  1. the JS model gives the same question type as the Python trainer on every test question (parity.json)
//  2. accuracy on the hand-written test sets (test_blind.tsv was never used to tune anything), and every suggested question
//  3. answers to sample questions carry the numbers from the analysis, in the question's language
import * as pdfjs from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import fs from 'fs';
import '../src/parser.js';
import '../src/agreement.js';
import '../src/analyze.js';
import '../src/i18n.js';
import '../src/sample.js';
import '../src/assistant-model.js';
import '../src/assistant.js';
const PD = globalThis.PD;
const ROOT = new URL('..', import.meta.url);
const ok = (n, c, extra = '') => {
  console.log((c ? 'PASS ' : 'FAIL ') + n + (extra ? '  ' + extra : ''));
  if (!c) process.exitCode = 1;
};
const show = process.argv.includes('--show');
// the app's own formatter, taken from ui.js
const ui = fs.readFileSync(new URL('src/ui.js', ROOT), 'utf8');
const src = ui.slice(ui.indexOf('function makeL('), ui.indexOf('  const val = (x, L)'));
const makeL = new Function('PD', src + '; return makeL;')(PD);

// 1-2: model
const parity = JSON.parse(fs.readFileSync(new URL('assistant/parity.json', ROOT), 'utf8'));
let same = 0;
for (const p of parity) if (PD.Ask.classify(p.q).intent === p.intent) same++;
ok(`JS model matches the Python model on ${parity.length} questions`, same === parity.length, `${same}/${parity.length}`);
const tsv = (f) =>
  fs.existsSync(new URL('assistant/' + f, ROOT))
    ? fs
        .readFileSync(new URL('assistant/' + f, ROOT), 'utf8')
        .split('\n')
        .filter((l) => l && !l.startsWith('#'))
        .map((l) => l.split('\t'))
    : [];
// what the person sees: below 35% confidence the assistant says it isn't sure
const understood = (q) => {
  const d = PD.Ask.decide(q, null);
  return d.conf < 0.35 && !['greeting', 'thanks'].includes(d.intent) ? 'unsure' : d.intent;
};
for (const f of ['test_questions.tsv', 'test_final.tsv', 'test_blind.tsv']) {
  const rows = tsv(f);
  if (!rows.length) continue;
  let right = 0;
  const miss = [];
  for (const [gold, q] of rows) {
    const got = understood(q);
    if (got === gold) right++;
    else miss.push(`${gold} -> ${got}: ${q}`);
  }
  ok(`${f}: ${right}/${rows.length} questions understood (${((100 * right) / rows.length).toFixed(1)}%)`, right / rows.length >= 0.85);
  if (show) miss.forEach((m) => console.log('   miss ' + m));
}
{
  const want = ['net', 'sick_left', 'breakdown', 'maximums', 'explain', 'holidays'];
  const bad = [];
  for (const lang of ['en', 'fr']) {
    const k = PD.STR[lang].ask;
    k.starters.forEach((q, i) => {
      if (understood(q) !== want[i]) bad.push(`${q} -> ${understood(q)}`);
    });
    if (understood(k.starterCompare) !== 'compare') bad.push(k.starterCompare);
  }
  ok('every suggested question is understood (EN and FR)', !bad.length, bad.join('; '));
}
const t0 = performance.now();
for (let i = 0; i < 200; i++) PD.Ask.classify('combien de jours de maladie il me reste cette semaine');
const ms = (performance.now() - t0) / 200;
ok(`one question takes ${ms.toFixed(2)} ms`, ms < 5);

// 3: answers, on the made-up payslips and agreement (tests/fixtures.mjs) unless real ones are given
{
  const FX = await (await import('./fixtures.mjs')).fixtures();
  PD.PACKS = JSON.parse(fs.readFileSync(new URL('packs.enc.json', ROOT), 'utf8')).concat([FX.pack]);
  if (!process.env.PAYSLIP) {
    process.env.PAYSLIP = FX.payslip;
    process.env.PAYSLIP2 = FX.week3;
  }
  const load = async (f) => {
    const { pages } = await PD.extractPages(pdfjs, new Uint8Array(fs.readFileSync(f)));
    const parsed = PD.parsePayslip(pages);
    await PD.unlockFor(parsed.header);
    return { name: f, parsed, A: PD.analyze(parsed) };
  };
  const recs = [await load(process.env.PAYSLIP)];
  if (process.env.PAYSLIP2) recs.unshift(await load(process.env.PAYSLIP2));
  const cur = recs.length - 1,
    A = recs[cur].A;
  const ask = (q, uiLang = 'fr') => {
    const r = PD.Ask.answer(q, { recs, cur, makeL, lang: uiLang });
    if (show)
      console.log(
        `\n? ${q}\n  [${r.intent} ${r.conf.toFixed(2)} ${r.lang}] ${PD.Ask.text(r).replace(/\n/g, ' | ')}${r.links.length ? '  links: ' + r.links.map((l) => l[1]).join(',') : ''}`,
      );
    return r;
  };
  const Lf = makeL('fr', A.agreement),
    Le = makeL('en', A.agreement);
  const txt = (r) => PD.Ask.text(r).replace(/\n/g, ' ');
  const has = (r, t) => txt(r).includes(t);
  let r = ask('combien j’ai reçu cette semaine');
  ok('net pay (fr)', r.intent === 'net' && has(r, Lf.money(A.summary.net)) && r.lang === 'fr');
  r = ask('how much did I take home?');
  ok('net pay (en question, fr app): answers in English', r.intent === 'net' && has(r, Le.money(A.summary.net)) && r.lang === 'en');
  r = ask('il me reste combien de maladie');
  ok(
    'sick time left is never negative',
    r.intent === 'sick_left' && A.timeOff && has(r, Lf.h(A.timeOff.sick.left)) && !/(^|\s)-\d/.test(r.paras[0]),
  );
  const q = A.taxes.find((t) => t.kind === 'qpp');
  r = ask('combien de RRQ');
  ok('QPP amount', r.intent === 'line_amount' && q && has(r, Lf.money(q.amount)));
  r = ask("c'est quoi le RQAP");
  ok('explains QPIP', r.intent === 'explain' && has(r, Lf.kind('qpip')));
  r = ask('when do I stop paying EI');
  ok('EI maximum', r.intent === 'maximums' && /EI|Employment/.test(txt(r)));
  r = ask('pourquoi ma paie est si basse');
  ok('breakdown names the split', r.intent === 'breakdown' && has(r, Lf.money(A.summary.gross)));
  r = ask('combien gagne une classe 3 niveau B');
  ok('wage scale lookup', r.intent === 'wage_scale' && (!A.agreement || /3/.test(r.paras[0])));
  r = ask('c’est quand le prochain férié');
  ok('next holiday', r.intent === 'holidays' && r.paras.length > 0);
  r = ask('quel temps fait-il demain');
  ok('off-topic question is declined', ['other', 'unsure'].includes(r.intent));
  if (A.agreement && A.agreement.askWords) {
    // the pack's own first word for a line (the made-up pack: "hres ord" for regular hours)
    const [id, words] = A.agreement.askWords[0];
    const d = PD.Ask.decide('combien de ' + words[0], A.agreement),
      d0 = PD.Ask.decide('combien de ' + words[0], null);
    ok(
      'a workplace’s own word for a line is understood only with its pack',
      (d.ents.line || d.ents.term) === id && (d0.ents.line || d0.ents.term) !== id,
    );
  }
  if (A.agreement && A.agreement.kinds && A.agreement.kinds.charity && A.agreement.kinds.charity.name)
    ok(
      'a pack can name a kind of line its own way',
      Lf.kind('charity') === A.agreement.kinds.charity.name.fr && makeL('fr', null).kind('charity') === PD.KINDS.charity.fr,
    );
  r = ask('montant de la case 14');
  ok('T4 box 14', r.intent === 'slips' && /14/.test(txt(r)));
  r = ask('ma paie est-tu correcte');
  ok('checks summary', r.intent === 'checks');
  r = ask('pourquoi ma paie est différente de la semaine passée');
  if (recs.length > 1) ok('comparison explains the change with two payslips', r.intent === 'compare' && r.paras.length >= 3);
  else ok('comparison asks for a second payslip', r.intent === 'compare' && r.open === true);
  if (recs.length > 1) {
    const ys = recs.map((x) => (x.A.meta.payDate || '').slice(0, 4));
    if (ys[0] !== ys[1])
      ok(
        'comparison across years names both years',
        ys.every((y) => r.paras[0].includes(y)),
      );
  }
  // holiday names, the more specific first ("lendemain de Noël" is not Noël, "jour de l'An" has no word longer than 3 letters)
  if (A.agreement && A.agreement.holidayIds) {
    const ids = A.agreement.holidayIds,
      nameOf = (id) => (A.agreement.holidays.fr || [])[ids.indexOf(id)];
    for (const [q2, id] of [
      ['c’est quand le lendemain de Noël', 'boxing'],
      ['when is christmas', 'christmas'],
      ['c’est quand le jour de l’An', 'newYear'],
      ['le lendemain du jour de l’an tombe quand', 'dayAfterNewYear'],
      ['when is new year’s eve', 'newYearsEve'],
      ['c’est quand Pâques', 'easterMonday'],
    ]) {
      if (!ids.includes(id)) continue;
      const d = PD.Ask.decide(q2, A.agreement);
      ok(`holiday name: “${q2}”`, d.hol === ids.indexOf(id), `got ${d.hol >= 0 ? nameOf(ids[d.hol]) : 'none'}`);
    }
  }
}
// A change in regular pay can reflect both hours and rates. Use only the made-up worker and rates.
{
  const { makePayslip, RATES } = await import('../tools/fake_payslip.mjs');
  const slip = (position, rows, start) => ({ A: PD.analyze(makePayslip({ header: { position }, start, rows: () => rows })) });
  const regular = (h, rate) => ['Heures régulières', h, rate, h];
  const night = (h) => ['Prime de nuit', h, RATES.night, h];
  const retro = [...regular(60, 0.75), null, { from: '2026-05-03', to: '2026-05-09' }];
  const earlier = slip('Poste Alpha', [regular(40, RATES.second), night(40)], '2025-11-02');
  const later = slip('Poste Beta', [regular(16, RATES.main), regular(16, RATES.main), night(16), night(16), retro]);
  const en = makeL('en', null);
  const ask = (q, recs = [earlier, later], cur = 1) => PD.Ask.text(PD.Ask.answer(q, { recs, cur, makeL, lang: 'en' }));
  const q = 'Why is my paycheck lower?';
  const a = ask(q);
  ok(
    'comparison names both years in order, even if the older payslip is selected last',
    /2025.*2026/.test(a) && a === ask(q, [later, earlier]),
  );
  ok('positions differ without repeating job titles', a.includes('different positions') && !/Alpha|Beta/.test(a));
  ok(
    'rate change stays visible alongside the five largest money changes',
    a.includes(en.s.ask.drvRate(en.money(RATES.second), en.money(RATES.main))) && a.split('\n- ').length === 6,
  );
  ok('worked hours exclude split shift premiums and retroactive pay', a.includes('from 40 h to 32 h'));
  ok(
    'regular pay effects reconcile on top of premiums and back pay',
    a.includes('−' + en.money(32 * (RATES.second - RATES.main))) && a.includes('−' + en.money(8 * RATES.second)),
  );
  const fr = ask('Pourquoi ma paie a baissé?');
  ok('comparison in French', fr.includes('postes différents') && fr.includes('de 40 h à 32 h') && fr.includes('avant retenues'));
  ok('a back-pay adjustment is not a second hourly rate', !ask('What is my hourly rate?').includes(en.money(retro[2])));
  const mixed = slip('  poste   ALPHÁ ', [regular(30, RATES.main), regular(10, RATES.second)]);
  const b = ask('Why did my hourly rate change?', [earlier, mixed]);
  ok(
    'mixed rates show hours at each rate with no inferred position change or single-rate estimate',
    b.includes('30 h × ' + en.money(RATES.main)) &&
      b.includes('10 h × ' + en.money(RATES.second)) &&
      !/different positions|accounts for/.test(b),
  );
  const plain = slip('', [regular(40, RATES.second), night(39.8)]);
  const c = ask('Compare my night shift premiums', [earlier, plain]);
  ok('a named premium change under 50 cents is still shown', c.includes('−' + en.money(0.25)) && !/different positions/.test(c));
  const d = ask('What changed in my regular hours?', [slip('', [regular(40, 30)]), slip('', [regular(50, 24)])]);
  ok('equal total earnings can hide a change in hours', d.includes('+10 h') && !d.includes('is the same'));
  ok('absent earnings are not mistaken for an unchanged amount', ask('Compare my vacation pay').includes('Neither payslip'));
  ok(
    'employer pension is compared separately from employee deductions',
    ask('Compare my employer pension').includes('−' + en.money(earlier.A.employer[0].amount - later.A.employer[0].amount)),
  );
  const unpriced = slip('', [[...regular(32, RATES.main), null, null, 32 * RATES.main + 1]]);
  ok('no attribution when hours × rate fails to reconcile', !ask(q, [earlier, unpriced]).includes('accounts for'));
}
// double time is overtime at twice the rate: a question about it gets only those lines, or hears there are none
{
  const { makePayslip, VARIANTS } = await import('./fixtures.mjs');
  const base = VARIANTS.payslip();
  const dp = makePayslip({ ...base, rows: (E) => [...base.rows(E), ['Temps double (01, 210)', 2, 55.7, 2, null]] });
  await PD.unlockFor(dp.header);
  const DA = PD.analyze(dp);
  const askOn = (q, recs) => PD.Ask.text(PD.Ask.answer(q, { recs, cur: recs.length - 1, makeL, lang: 'en' })).replace(/\n/g, ' ');
  const t = askOn('how much double time did I get?', [{ parsed: dp, A: DA }]);
  ok('double time: only the lines at twice the rate', /^Double time: \$111\.40 this pay \(2 h at \$55\.70\)/.test(t), t.slice(0, 90));
  const plain = makePayslip(base);
  await PD.unlockFor(plain.header);
  const t2 = askOn('combien de temps double cette semaine?', [{ parsed: plain, A: PD.analyze(plain) }]);
  ok(
    'no double time on the pay: it says so, then gives the overtime',
    /^Aucun temps double sur cette paie\. Temps supplémentaire/.test(t2),
    t2.slice(0, 90),
  );
  const t3 = askOn('how much overtime did I get?', [{ parsed: dp, A: DA }]);
  ok('an overtime question still gets all the overtime', /^Overtime: \$278\.52 this pay \(6 h\)/.test(t3), t3.slice(0, 90));
}

// "this year" in the text means the payslip's year once that year is over
{
  const y = new Date().getFullYear() - 1;
  const en = makeL('en', null, y).s,
    fr = makeL('fr', null, y).s,
    now = makeL('en', null, y + 1).s;
  ok(
    'earlier year: titles name the year (EN)',
    en.h.ytdSplit.includes(String(y)) && !/this year/i.test(en.h.ytdSplit) && en.projLater.includes(String(y)),
    en.h.ytdSplit,
  );
  ok(
    'earlier year: titles name the year (FR), “cette année-là” stays',
    fr.h.ytdSplit.includes(String(y)) && !/cette année(?!-là)/i.test(fr.h.ytdSplit) && fr.rulesAsOf('x').includes('cette année-là'),
    fr.h.ytdSplit,
  );
  ok(
    'earlier year: function texts too',
    en.pensionTotal('$1', '$2').includes(`So far in ${y}`) && fr.ask.maxLater.includes(`en ${y}`),
    en.pensionTotal('$1', '$2'),
  );
  ok('current year: text unchanged', now === PD.STR.en);
}

// Regressions from the product review. These use only fictional inputs even in a private test run.
{
  const { makePayslip, payslipPdf } = await import('./fixtures.mjs');
  const read = async (p) => {
    const { doc, pages } = await PD.extractPages(pdfjs, await payslipPdf(p));
    try {
      return PD.analyze(PD.parsePayslip(pages));
    } finally {
      await doc.loadingTask.destroy();
    }
  };
  const en = makeL('en'),
    fr = makeL('fr');
  const ask = (q, ...slips) =>
    PD.Ask.text(
      PD.Ask.answer(q, {
        recs: slips.map((A, i) => ({ A, id: 11 + i })),
        cur: slips.length - 1,
        makeL,
        lang: 'en',
      }),
    );
  const p = makePayslip();
  const base = await read(p);
  const older = await read(makePayslip({ start: '2025-12-14' }));
  const different = (meta) => ({ ...older, meta: { ...older.meta, ...meta } });
  const q = 'What changed since my last payslip?';
  for (const meta of [{ employeeId: '000999' }, { company: 'Example B' }, { name: 'Example B' }, { employeeId: '' }]) {
    const worker = different(meta);
    ok(
      'comparison requires a matching ' + Object.keys(meta)[0],
      !PD.Ask.sameWorker(base, worker) &&
        ask(q, worker, base).includes('same name') &&
        !ask('Why is my pay lower?', worker, base).includes('$'),
    );
  }
  const unrelated = different({ employeeId: '123', payDate: '2026-10-01' });
  ok('irrelevant worker between dates is skipped', ask(q, older, unrelated, base) === ask(q, older, base));
  const sameDay = different({ payDate: base.meta.payDate });
  const two = ask(q, sameDay, base);
  ok('same-day payment labels use stable session identifiers', two.includes('#11') && two.includes('#12'));
  const blank = makePayslip();
  blank.summary.columns.at(-1).current = null;
  const missing = await read(blank);
  ok(
    'unavailable net never implies a zero or an invented difference',
    ask('What is my net pay?', missing).includes('could not be read') &&
      ask(q, missing, base).includes('net pay difference is unavailable') &&
      !ask('What is my net pay?', missing).includes(en.money(0)),
  );
  const zero = { ...base, summary: { ...base.summary, net: 0 }, payments: [] };
  ok('a real net amount of zero stays visible', ask('What is my net pay?', zero).includes(en.money(0)));

  const incomplete = makePayslip();
  incomplete.sections[0].rows.push({
    desc: 'Temps supplémentaire 1.5',
    dates: incomplete.sections[0].rows[0].dates,
    values: { hours: 5, rate: 30 },
  });
  const unpriced = await read(incomplete);
  ok('unpriced earnings do not become a zero-valued change', ask(q, older, unpriced).includes('line is incomplete'));

  const inflated = makePayslip();
  const row = inflated.sections[1].rows[1].values;
  row.amount += 100;
  row.ytd += 100;
  for (const key of ['current', 'ytd']) {
    inflated.summary.columns[2][key] += 100;
    inflated.summary.columns[4][key] -= 100;
  }
  inflated.payments[0].amount -= 100;
  const delta = await read(inflated); // the printed subtotal is now inconsistent too
  const noRules = makePayslip();
  for (const key of ['periodStart', 'periodEnd', 'payDate']) noRules.header[key] = noRules.header[key].replace('2026', '2022');
  const unknown = await read(noRules);
  const split = makePayslip();
  const first = split.payments[0];
  split.payments = [
    { ...first, bank: 'Alpha', amount: 150 },
    { ...first, bank: 'Beta', amount: first.amount - 150 },
  ];
  const deposits = await read(split);
  for (const [L, query, deposit] of [
    [en, 'Is my pay correct?', 'When is my deposit?'],
    [fr, 'Ma paie est-tu correcte?', 'Quand est mon dépôt?'],
  ]) {
    const check = ask(query, delta),
      gap = ask(query, unknown);
    ok(
      'shared verdict and precise tax difference in ' + L.lang,
      check.includes(PD.checkVerdict(delta, L).headline) && check.includes(L.money(100)),
    );
    ok('unsupported year explained in ' + L.lang, gap.includes(PD.checkVerdict(unknown, L).headline) && gap.includes('2022'));
    const answer = ask(deposit, deposits);
    ok(
      'individual deposits in ' + L.lang,
      answer.includes('Alpha') && answer.includes('Beta') && answer.includes(L.money(150)) && answer.includes(L.money(first.amount - 150)),
    );
  }
  const unreadable = { ...deposits, payments: [{ ...first, amount: null }] };
  ok('unknown deposit is not assigned the net amount', ask('When is my deposit?', unreadable).includes('amount unavailable'));
  const other = { ...base, province: 'other' };
  ok('no Québec EI maximum outside Québec', ask('When do I stop paying EI?', other).includes('cannot be verified'));
  const uncertain = { ...base, meta: { ...base.meta, frequencyUncertain: true } };
  ok(
    'no payment schedule forecast if cadence is unknown',
    ask('When do I stop paying EI?', uncertain).includes('Forecast date unavailable'),
  );

  for (const [question, expected] of [
    ['How much overtime have I earned this year?', en.money(2349.4)],
    ['Combien de temps supplémentaire depuis janvier?', fr.money(2349.4)],
    ['How many OT hours YTD?', '54 h'],
    ['Combien d’heures de temps double cette année?', '8 h'],
    ['How much double time since January?', en.money(445.6)],
    ['How much time and a half since January?', en.money(1903.8)],
    ['How much have I made in regular hours year to date?', en.money(40921.68)],
    ['How much sick pay have I earned this year?', en.money(445.6)],
    ['How much overtime did I get?', en.money(2349.4)],
  ])
    ok('one complete YTD snapshot for ' + question, ask(question, older, base).includes(expected));
  ok(
    'explicit request for a different year requires the right snapshot',
    ask('How much overtime have I worked in 2025?', base).includes('requested year'),
  );
  ok('an inactive line is labeled as prior earnings', ask('How much did I get for sick pay?', base).includes(en.money(445.6)));
  for (const question of ['T4 box 1', 'T4 box 17AA', 'What is in box A on my T4?', 'Box 14 on my RL-1', 'T4 box 50'])
    ok('exact form and ID required for ' + question, ask(question, base).includes('unsupported') && !ask(question, base).includes('$'));
  ok(
    'supported box 17A with no estimate points to Year rather than box 17',
    /no estimate.*\nSee Year/.test(ask('T4 box 17A', older)) && !ask('T4 box 17A', older).includes('$'),
  );
  ok('bare box code also stays scoped', ask('RL-1 B.B', base).includes('no estimate'));
  ok('exact box 17 stays available', ask('T4 box 17', base).includes('T4 box 17 ('));
  ok(
    'French lookup of RL-1 box B.A stays on the provincial form',
    /B\.A/.test(ask('Quel est le montant de la case B.A de mon relevé 1?', base)),
  );
  const withBackPay = await read(
    makePayslip({
      rows: () => [
        ['Heures régulières', 40, 30, 40],
        ['Heures régulières', 16, 0.75, 16, null, { from: '2026-05-03', to: '2026-05-09', raw: '05/03/2026 - 05/09/2026' }],
      ],
    }),
  );
  for (const [L, question] of [
    [en, 'How many regular hours did I work?'],
    [fr, 'Combien d’heures régulières?'],
  ]) {
    const result = ask(question, withBackPay);
    ok(
      'past hours separated from this period in ' + L.lang,
      result.includes('40 h') && result.includes('16 h') && result.includes(L.money(12)) && !result.includes('56 h'),
    );
  }
}
