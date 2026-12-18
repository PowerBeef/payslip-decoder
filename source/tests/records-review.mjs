// Local end-to-end checks of fictional payslips. No saved documents or network requests.
import puppeteer from 'puppeteer-core';
import { makePayslip, payslipPdf, VARIANTS } from './fixtures.mjs';

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ok = (name, condition) => {
  if (!condition) throw new Error('FAIL ' + name);
  console.log('PASS ' + name);
};
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(new URL('../dist/payslip-decoder.html', import.meta.url).href);
  await page.setOfflineMode(true);
  const ev = (f, ...a) => page.evaluate(f, ...a);
  const load = async (...files) =>
    ev(
      (xs) =>
        PDUI.handleFiles(
          xs.map(
            (x, i) => new File([Uint8Array.from(atob(x), (ch) => ch.charCodeAt(0))], 'fixture' + i + '.pdf', { type: 'application/pdf' }),
          ),
        ),
      files.map((x) => Buffer.from(x).toString('base64')),
    );
  const reset = async () => {
    await page.reload();
    await ev(() => {
      PDUI.state.lang = 'en';
      PDUI.go('pay');
      PDUI.render();
    });
  };
  await reset();
  const make = () => makePayslip(VARIANTS.payslip());
  const first = make(),
    second = make();
  Object.assign(second.header, { periodStart: '2026-10-25', periodEnd: '2026-10-31' });
  const one = await payslipPdf(first),
    two = await payslipPdf(second);
  await load(one, two);
  ok(
    'Same-day equal-net slips for different periods stay distinct',
    await ev(
      () => PDUI.state.slips.length === 2 && new Set([...document.querySelectorAll('.picker option')].map((o) => o.textContent)).size === 2,
    ),
  );
  await load(one);
  ok(
    'Reopening identical bytes keeps both originals and counts no new records',
    await ev(() => PDUI.state.slips.length === 2 && /already open/.test(document.querySelector('#toast').textContent)),
  );
  await ev(() => PDUI.ask('Is my pay correct?'));
  await page.select('select[data-act="slip"]', '0');
  await ev(() => PDUI.ask('Is my pay correct?'));
  ok(
    'Chat labels and links have stable per-record identities',
    await ev(() => new Set([...document.querySelectorAll('.qa .q-d')].map((t) => t.textContent)).size === 2),
  );
  await page.click('.qa:last-child [data-go]');
  ok('Following the older answer opens its own payment', await ev(() => PDUI.state.slips[PDUI.state.cur].id === 2));
  const foreign = make();
  foreign.header.name = 'Another Worker';
  foreign.header.employeeId = '00117788';
  await load(await payslipPdf(foreign));
  await ev(() => PDUI.go('year'));
  ok('Year history does not mix different employees', await ev(() => !document.querySelector('#y-hist')));
  await ev(() => PDUI.go('ask'));
  ok('Previous worker’s questions stay out of this view', await ev(() => !document.querySelector('.qa')));
  await page.select('select[data-act="slip"]', '0');
  await ev(() => PDUI.go('year'));
  ok(
    'History selects just the worker’s own records',
    await ev(
      () =>
        document.querySelectorAll('#y-hist .col').length === 2 &&
        new Set([...document.querySelectorAll('#y-hist .cdt')].map((t) => t.textContent)).size === 2,
    ),
  );
  const historyId = await page.$eval('#y-hist .col:last-child button', (el) => Number(el.dataset.record));
  await page.click('#y-hist .col:last-child button');
  ok(
    'Selecting a history date opens that exact payment',
    await ev((id) => PDUI.state.view === 'pay' && PDUI.state.slips[PDUI.state.cur].id === id, historyId),
  );
  await reset();
  const split = make();
  split.payments = [
    { ...split.payments[0], bank: 'Bank Alpha', amount: 150, accountNumber: '1234567890' },
    { ...split.payments[0], bank: 'Bank Beta', amount: 763.86, accountNumber: '******0002' },
  ];
  await load(await payslipPdf(split));
  const dep = await ev(() => document.querySelector('.dep')?.textContent);
  ok(
    'Pay lists both transfers, their amounts and masked destinations',
    dep && dep.includes('Alpha') && dep.includes('Beta') && dep.includes('150.00') && dep.includes('763.86') && !dep.includes('1234567890'),
  );
  await page.click('.pay-options summary');
  await page.select('[data-act="frequency"]', '53');
  ok(
    'Explicit pay schedule rechecks the selected slip',
    await ev(() => PDUI.state.slips[0].A.meta.Pyear === 53 && document.activeElement.dataset.act === 'frequency'),
  );
  await page.select('[data-act="frequency"]', '');
  ok('Automatic frequency is restored', await ev(() => !PDUI.state.slips[0].A.meta.payPeriods));
  await reset();
  const ambiguous = make();
  Object.assign(ambiguous.header, { periodStart: '2026-02-02', periodEnd: '2026-02-03', payDate: '2026-02-03' });
  await load(await payslipPdf(ambiguous));
  ok(
    'Ambiguous dates do not select payroll rules',
    await ev(() => !PDUI.state.slips[0]?.A.gov && document.querySelectorAll('[data-act="dates"] option').length === 3),
  );
  for (const [order, end] of [
    ['DMY', '2026-03-02'],
    ['MDY', '2026-02-03'],
  ]) {
    await page.select('[data-act="dates"]', order);
    ok(
      'Confirmed dates feed ' + order + ' analysis',
      await ev((d) => PDUI.state.slips[0].A.meta.payDate === d && !!PDUI.state.slips[0].A.gov, end),
    );
  }
  await reset();
  const incomplete = make();
  incomplete.summary.columns.at(-1).current = null;
  await load(await payslipPdf(incomplete));
  ok(
    'A missing net stays unavailable throughout Pay',
    await ev(
      () =>
        /unavailable/i.test(document.querySelector('.net').textContent) &&
        document.querySelector('.eq .n b').textContent === '—' &&
        !document.querySelector('#p-where .where-b') &&
        document.querySelector('.eq > div:nth-of-type(2) b').textContent === '—',
    ),
  );
  await reset();
  const zero = make();
  zero.summary.columns.at(-1).current = 0;
  await load(await payslipPdf(zero));
  ok('Printed zero remains a numeric amount', await ev(() => document.querySelector('.net .ni')?.textContent === '0'));
  await reset();
  const overtime = makePayslip({ ...VARIANTS.payslip(), rows: (E) => [...E, ['Temps supplémentaire 2.0 (01, 210)', 2, 55.7, 2, null]] });
  await load(await payslipPdf(overtime));
  ok(
    'Separate overtime rates are visible',
    await ev(
      () => /4 h × 1\.5/.test(document.querySelector('.ins').textContent) && /2 h × 2/.test(document.querySelector('.ins').textContent),
    ),
  );
  for (const lang of ['fr', 'en']) {
    await ev((l) => {
      PDUI.state.lang = l;
      PDUI.render();
    }, lang);
    ok(lang + ' Pay fits mobile width', await ev(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  ok('No page errors', errors.length === 0);
} finally {
  await browser.close();
}
