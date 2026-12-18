// Stand-alone tests with fictional Workday documents. Never copy a personal PDF into a fixture.
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as pdfjs from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import puppeteer from 'puppeteer-core';
import { PD, fixtures, WORKER, VARIANTS, makePayslip, payslipPdf } from './fixtures.mjs';
await import('../src/taxforms.js');

const FX = await fixtures(),
  meta = { ...WORKER, year: 2025 };
const ok = (text, pass) => {
  console.log((pass ? 'PASS ' : 'FAIL ') + text);
  if (!pass) process.exitCode = 1;
};
async function makeForm(federal, alternate = false) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const draw = (s, x, y, right = false) =>
    page.drawText(s, { x: right ? x - font.widthOfTextAtSize(s, 10) : x, y: 792 - y, font, size: 10 });
  if (federal) {
    for (const dy of [0, 388]) {
      draw(WORKER.company, 45, 38 + dy);
      draw('FICTIF, Sam', 58, 216 + dy);
      draw('2025', 336, 48 + dy, true);
      draw('QC', 310, 134 + dy, true);
      for (const [s, x, y] of [
        ['61,200.01', 442, 86],
        ['7,140.25', 575, 86],
        ['3,625.42', 575, 119],
        ['95.00', 575, 154],
        ['61,200.01', 442, 190],
        ['61,990.00', 575, 190],
        ['801.72', 442, 222],
        ['895.00', 575, 222],
        ['3,040.00', 442, 253],
        ['28.00', 575, 253],
        ['6,080.00', 442, 286],
        ['302.33', 442, 319],
        ['85', 131, 351],
        ['1,640.00', 246, 351],
      ])
        draw(s, x, y + dy, true);
    }
    doc.addPage([612, 792]);
  } else {
    draw(alternate ? 'Usinage Fictif Co' : WORKER.company, 356, 651);
    draw(WORKER.name, 50, 670);
    if (alternate) draw('H1A 1B1', 50, 692);
    draw('2025', 353, 55, true);
    for (const [s, x, y] of [
      ['61 990,00', 110, 89],
      ['3 625,42', 205, 89],
      ['95,00', 300, 89],
      ['801,72', 395, 89],
      ['3 040,00', 490, 89],
      ['8 105,00', 585, 89],
      ['895,00', 110, 113],
      ['61 990,00', 205, 113],
      ['302,33', 300, 113],
      ['61 200,01', 395, 113],
      ['790,00', 490, 113],
      ['28,00', 300, 137],
      ['235', 91, 178],
      ['1 640,00', 149, 178],
    ])
      draw(s, x, y, true);
  }
  const filename = path.join(FX.dir, federal ? 'fictional-t4.pdf' : alternate ? 'fictional-alt.pdf' : 'fictional-rl1.pdf');
  const bytes = await doc.save();
  fs.writeFileSync(filename, bytes);
  const { pages, doc: pdf } = await PD.extractPages(pdfjs, bytes);
  await pdf.loadingTask.destroy();
  return { pages, filename };
}
const T = await makeForm(true),
  R = await makeForm(false),
  alternate = await makeForm(false, true);
const yearSlip = makePayslip(VARIANTS.y52());
yearSlip.header.employeeAddress += ' H1A 1B1';
const annual = path.join(FX.dir, 'fictional-annual.pdf');
fs.writeFileSync(annual, await payslipPdf(yearSlip));
const read = (pages, m = {}) => PD.readTaxForm(pages, { ...meta, ...m });
const t = read(T.pages),
  r = read(R.pages);
ok(
  'T4 employee copies agree and blank box 56 is absent',
  t.type === 't4' &&
    Object.keys(t.boxes).length === 13 &&
    t.boxes[14] === 61200.01 &&
    t.boxes[44] === 895 &&
    t.boxes[20] === 3040 &&
    !(56 in t.boxes),
);
ok(
  'RL-1 decimal commas, contributions and extra code',
  r.type === 'rl1' && Object.keys(r.boxes).length === 13 && r.boxes.A === 61990 && r.boxes['B.A'] === 3625.42 && r.boxes[235] === 1640,
);
ok(
  'Only a form type and mapped amounts returned',
  [t, r].every((x) => Object.keys(x).sort().join() === 'boxes,type' && Object.values(x.boxes).every(Number.isFinite)),
);
ok('Wrong year rejected', read(T.pages, { year: 2026 }).error === 'year');
ok(
  'Wrong name or company rejected',
  read(T.pages, { name: 'Another Worker' }).error === 'identity' && read(R.pages, { company: 'Other Shop' }).error === 'identity',
);
ok('Combined forms and blank pages rejected', read([...R.pages, ...T.pages]).error === 'layout' && read([T.pages[1]]).error === 'layout');
const changed = structuredClone(T.pages);
changed[0].items.find((i) => i.str === '61,200.01').str = '62,200.01';
ok('Different T4 copies rejected', read(changed).error === 'conflict');
const conflictingExtra = structuredClone(T.pages);
conflictingExtra[0].items.find((i) => i.str === '1,640.00').str = '1,800.00';
ok('Conflicting optional T4 copies rejected', read(conflictingExtra).error === 'conflict');
for (const [source, code, amount, dx] of [
  [T, '85', '1,640.00', 164],
  [R, '235', '1 640,00', 95],
]) {
  const pages = structuredClone(source.pages);
  for (const i of pages[0].items.filter((item) => [code, amount].includes(item.str))) {
    i.x0 += dx;
    i.x1 += dx;
  }
  ok('Matches code ' + code + ' in a later slot', read(pages).boxes?.[code] === 1640);
  pages[0].items.push(...source.pages[0].items.filter((i) => i.str === code));
  ok('Rejects duplicate code ' + code, read(pages).error === 'amount');
}
const employer = structuredClone(R.pages);
const business = employer[0].items.find((i) => i.str === WORKER.company);
employer[0].items.push({ str: 'H1A 1B1', x0: 50, x1: 88, y: 692 });
const address = { employeeAddress: '1 Main, Anywhere, QC H1A 1B1' };
business.str = 'Blue Valley West';
ok('Postal code cannot turn a branch name into a suffix', read(employer, { ...address, company: 'Blue Valley Inc' }).error === 'identity');
business.str = 'Blue Valley Co';
const suffixMeta = { ...meta, ...address, company: 'Blue Valley Inc' };
const pending = PD.readTaxForm(employer, suffixMeta);
ok(
  'Unrecognized abbreviations require confirmation for each import, with no boxes returned until then',
  pending.needsConfirmation &&
    !pending.boxes &&
    PD.readTaxForm(employer, suffixMeta, { confirmedSuffix: true }).boxes?.A === 61990 &&
    PD.readTaxForm(employer, suffixMeta).needsConfirmation &&
    PD.readTaxForm(employer, { ...suffixMeta, name: 'Another Worker' }, { confirmedSuffix: true }).error === 'identity',
);
business.str = 'Blue Valley Ltd.';
ok(
  'Equivalent legal suffix requires postal corroboration',
  read(employer, { ...address, company: 'Blue Valley Ltée' }).type === 'rl1' &&
    read(employer, { company: 'Blue Valley Ltée' }).error === 'identity',
);
function splitAmount(prefix, gap) {
  const pages = structuredClone(R.pages);
  const tail = pages[0].items.find((i) => i.str === '61 990,00');
  tail.str = '990,00';
  tail.x0 = tail.x1 - 31;
  pages[0].items.push({ str: prefix, x0: tail.x0 - gap - 14, x1: tail.x0 - gap, y: tail.y });
  return read(pages);
}
ok(
  'Leading digits across PDF text fragments survive',
  [3, 7].every((d) => splitAmount('61', d).boxes?.A === 61990),
);
ok('Separate negative sign survives', splitAmount('−', 3).boxes?.A === -990);
ok(
  'Overlapping, malformed, or distant fragments rejected',
  [splitAmount('61', -3), splitAmount('?', 4), splitAmount('61', 20)].every((x) => x.error === 'amount'),
);
const unrelated = structuredClone(R.pages);
unrelated[0].items.find((i) => i.str === '235').str = '999';
ok('Unrelated code is never used as health premiums', !(235 in read(unrelated).boxes));
const rows = PD.taxRows(
  [
    ['14', 'empIncome', 61200],
    ['55', 'qpip', 302.34],
    ['56', 'qpipInsurable', 61200],
  ],
  t.boxes,
);
ok(
  'Cent differences and missing values stay distinct',
  rows[0].difference === 0.01 && rows[1].difference === -0.01 && rows[2].difference === null,
);
for (const [result, key] of [
  [t, '17A'],
  [r, 'B.B'],
]) {
  const item = PD.taxRows([], result.boxes).find((row) => row.box === key);
  ok('Form-only box ' + key + ' remains visible', item?.actual === 95 && item.estimate === null && item.difference === null);
}
const zero = PD.taxRows(
  [
    ['17A', 'qpp2', 0],
    ['17', 'qpp', 0],
  ],
  { '17A': 0, 17: 1.25 },
);
ok('A printed zero can match or differ from a real zero estimate', zero[0].difference === 0 && zero[1].difference === 1.25);

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
  headless: true,
});
try {
  const tab = await browser.newPage();
  const requests = [],
    errors = [];
  tab.on('request', (r) => {
    if (!/^(file|blob|data):/.test(r.url())) requests.push(r.method());
  });
  tab.on('pageerror', () => errors.push('page'));
  tab.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('PrivateFilename')) errors.push('console');
  });
  await tab.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await tab.goto(new URL('../dist/payslip-decoder.html', import.meta.url).href);
  await tab.setOfflineMode(true);
  await (await tab.$('#file')).uploadFile(FX.payslip, annual);
  await tab.waitForFunction(() => PDUI.state.slips.length === 2 && !PDUI.state.loading);
  await tab.evaluate(() => PDUI.go('year'));
  ok(
    'History distinguishes years, no import for unsupported year',
    await tab.evaluate(
      () =>
        !document.querySelector('[data-act="tax-open"]') &&
        ['2025', '2026'].every((y) => document.querySelector('.cols').textContent.includes(y)),
    ),
  );
  await tab.select('select[data-act="slip"]', '0');
  const before = await tab.evaluate(() => PDUI.report());
  for (const confirm of [false, true]) {
    const reply = new Promise((resolve) => {
      tab.once('dialog', async (dialog) => {
        const relevant = dialog.type() === 'confirm' && /RL-1|Relevé 1/.test(dialog.message());
        if (confirm) await dialog.accept();
        else await dialog.dismiss();
        resolve(relevant);
      });
    });
    await (await tab.$('#tax-files')).uploadFile(alternate.filename);
    const prompt = await Promise.race([reply, new Promise((resolve) => setTimeout(() => resolve(false), 3500))]);
    if (confirm && prompt) await tab.waitForSelector('.compared', { timeout: 5000 });
    ok('Uncertain employer confirmation ' + (confirm ? 'accepted' : 'declined'), prompt && !!(await tab.$('.compared')) === confirm);
    if (confirm && prompt) await tab.click('[data-act="tax-remove"]');
  }
  const [chooser] = await Promise.all([tab.waitForFileChooser(), tab.click('[data-act="tax-open"]')]);
  await chooser.accept([T.filename, R.filename]);
  await tab.waitForFunction(() => document.querySelectorAll('.compared').length === 2, { timeout: 5000 });
  ok(
    'Both tax forms show together offline with missing amounts unfilled',
    await tab.evaluate(
      () =>
        Array.from(document.querySelectorAll('.compared td')).some((c) => c.textContent === '—') &&
        ['17A', 'B.B'].every((id) => {
          const row = Array.from(document.querySelectorAll('.compared .bn'))
            .find((b) => b.textContent === id)
            ?.closest('tr');
          return (
            row?.cells[1].textContent === '—' &&
            row.cells[2].textContent.includes('95') &&
            row.cells[3].textContent === PD.STR[PDUI.state.lang].compareForms.formOnly
          );
        }),
    ),
  );
  ok(
    'Tax data excluded from report, print, file picker and browser storage',
    await tab.evaluate((before) => {
      const safe =
        PDUI.report() === before &&
        !document.querySelector('#tax-files').value &&
        !sessionStorage.length &&
        Object.keys(localStorage).every((k) => ['pd-lang', 'pd-installed', 'pd-install-seen', 'pd-welcomed'].includes(k));
      PDUI.state.printing = true;
      PDUI.render();
      const printed = !!document.querySelector('.compared');
      PDUI.state.printing = false;
      PDUI.render();
      return safe && !printed;
    }, before),
  );
  await tab.evaluate(fs.readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8'));
  for (const [width, lang, theme] of [
    [360, 'fr', 'light'],
    [390, 'fr', 'dark'],
    [412, 'en', 'light'],
    [820, 'fr', 'light'],
    [1280, 'en', 'dark'],
  ]) {
    await tab.setViewport({ width, height: 844, isMobile: true, hasTouch: true });
    await tab.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
    await tab.evaluate((lang) => {
      PDUI.state.lang = lang;
      PDUI.render();
      document.querySelector('#y-slips').scrollIntoView();
    }, lang);
    await tab.evaluate(() => document.fonts.ready);
    const view = await tab.evaluate(async () => {
      const violations = (
        await axe.run(document.querySelector('#y-slips'), {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
        })
      ).violations;
      return {
        fits:
          document.documentElement.scrollWidth <= window.innerWidth + 1 &&
          Array.from(document.querySelectorAll('.compared td')).every((c) => c.scrollWidth <= c.clientWidth + 1),
        issues: violations.map((v) => v.id),
      };
    });
    ok(`Tax comparison fits ${width}px ${lang} ${theme} and passes axe ${view.issues.join(',')}`, view.fits && !view.issues.length);
    if (process.env.FORM_SHOTS) await tab.screenshot({ path: path.resolve(process.env.FORM_SHOTS, `tax-${width}.png`) });
  }
  await tab.select('select[data-act="slip"]', '1');
  ok('No comparison carried to a different pay', !(await tab.$('.compared')));
  await tab.select('select[data-act="slip"]', '0');
  for (const remove of [true, false]) {
    // Hold a real PDF.js result until after the user has invalidated the read.
    await tab.evaluate(() => {
      const extract = PD.extractPages;
      window.releaseRead = null;
      window.readerClosed = false;
      PD.extractPages = async (...args) => {
        PD.extractPages = extract;
        const result = await extract(...args);
        const task = result.doc.loadingTask;
        const destroy = task.destroy.bind(task);
        task.destroy = async () => {
          await destroy();
          window.readerClosed = true;
        };
        await new Promise((resolve) => (window.releaseRead = resolve));
        return result;
      };
    });
    await (await tab.$('#tax-files')).uploadFile(T.filename);
    await tab.waitForFunction(() => !!window.releaseRead, { timeout: 5000 });
    if (remove) {
      await tab.click('[data-act="tax-remove"]');
      ok('Remove clears form amounts', !(await tab.$('.compared')));
    } else {
      await tab.select('select[data-act="slip"]', '1');
      await tab.select('select[data-act="slip"]', '0');
    }
    await tab.evaluate(() => window.releaseRead());
    await tab.waitForFunction(() => window.readerClosed, { timeout: 5000 });
    ok('Pending form read discarded after ' + (remove ? 'removal' : 'switching away and back'), !(await tab.$('.compared')));
  }
  await tab.evaluate(() => PDUI.handleFiles([new File(['bad'], 'PrivateFilename.pdf', { type: 'application/pdf' })]));
  await tab.waitForSelector('#alert.on');
  await tab.keyboard.press('Escape');
  await tab.waitForFunction(() => document.querySelector('#alert').hidden);
  await tab.evaluate(() => {
    PDUI.go('ask');
    PDUI.ask('Why is my pay lower?');
  });
  await Promise.all([tab.waitForNavigation(), tab.click('.rail-acts [data-act="end-session"]')]);
  ok(
    'End session clears files, chat and agreement',
    await tab.evaluate(() => !PDUI.state.slips.length && !PDUI.state.chat.length && !PD.AGREEMENTS.length),
  );
  ok('No network requests, filenames in console or page errors', !errors.length && !requests.length);
} finally {
  await browser.close();
}
