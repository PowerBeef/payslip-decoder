// Regression tests for visible session controls, original-PDF masking and the hosted offline cache.
// Run after node build.mjs. Uses its own local origin and fictional files only.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import { fixtures, addTestPack, VARIANTS, makePayslip, payslipPdf } from './fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const site = path.join(root, 'dist/pages');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-session-'));
const ok = (label, result) => {
  if (!result) throw new Error('FAIL ' + label);
  console.log('PASS ' + label);
};
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--allow-file-access-from-files'],
});
const errors = [];
let outage = false;
let update = false;
const types = {
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.html': 'text/html',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/seed') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('Independent test page');
  if (outage && url.pathname === '/app/') return res.writeHead(503).end('Temporarily unavailable');
  if (!url.pathname.startsWith('/app/')) return res.writeHead(404).end();
  const file = path.resolve(site, url.pathname.slice(5) || 'index.html');
  if (!file.startsWith(site + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/plain' });
  if (update && url.pathname === '/app/sw.js')
    return res.end(fs.readFileSync(file, 'utf8').replace(/PREFIX \+ '[a-f0-9]{12}'/, "PREFIX + '87654321abcd'"));
  fs.createReadStream(file).pipe(res);
});

try {
  const F = await fixtures(tmp);
  const page = await browser.newPage();
  await addTestPack(page, F.pack);
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const read = async () => {
    await (await page.$('#file')).uploadFile(F.week3, F.payslip);
    await page.waitForFunction(() => PDUI.state.slips.length === 2 && !PDUI.state.loading);
  };
  const verifyCleared = async (label) =>
    ok(
      label,
      await page.evaluate(
        () =>
          !!document.querySelector('.welcome') &&
          !PDUI.state.slips.length &&
          !PDUI.state.chat.length &&
          !PD.AGREEMENTS.length &&
          !document.querySelector('#orig-pages canvas'),
      ),
    );
  const end = '[data-act="end-session"]';
  const toggle = '.rail-acts [data-act="priv"]';
  const trigger = '[data-act="menu"]';
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(pathToFileURL(path.join(root, 'dist/payslip-decoder.html')).href);
  await read();
  ok(
    'Desktop offers a visible End session action after the first import',
    await page.waitForSelector('.rail-acts ' + end, { visible: true }),
  );
  await page.click(toggle);
  ok(
    'Desktop switch, mask and accessible state agree',
    await page.$eval(
      toggle,
      (button) =>
        button.getAttribute('aria-pressed') === 'true' &&
        getComputedStyle(button.querySelector('.tg'), '::after').transform !== 'none' &&
        getComputedStyle(document.querySelector('.pii')).filter.includes('blur'),
    ),
  );
  await page.click('[data-view="guide"]');
  const original = '#orig-d summary';
  const reveal = '[data-act="reveal-original"]';
  const canvas = '#orig-pages canvas';
  await page.click(original);
  await page.waitForSelector(reveal, { visible: true });
  ok('Opening a masked original requires confirmation', !(await page.$(canvas)));
  await page.click(reveal);
  await page.waitForSelector(canvas, { visible: true });
  await page.click(original);
  await page.waitForSelector(canvas, { hidden: true });
  await page.click(original);
  await page.waitForSelector(reveal, { visible: true });
  ok('Closing the original revokes permission to display it', !(await page.$(canvas)));
  await page.click(toggle);
  await page.click(original);
  await page.waitForSelector(canvas, { visible: true });
  await page.click(toggle);
  ok(
    'Enabling masking removes the open original',
    await page.evaluate(() => !document.querySelector('#orig-d').open && !document.querySelector('#orig-pages canvas')),
  );
  await page.evaluate(() => {
    PDUI.go('ask');
    PDUI.ask('How much did I earn?');
  });
  ok('Session has a question and a fictional agreement', await page.evaluate(() => PDUI.state.chat.length && PD.AGREEMENTS.length));
  await page.focus('.rail-acts ' + end);
  await Promise.all([page.waitForNavigation(), page.keyboard.press('Enter')]);
  await verifyCleared('Visible desktop action clears the entire session');

  // Shared devices: a second-file action must be scoped to its question and
  // an explicitly chosen record, even when the latest pay belongs to someone else.
  const otherEmployee = async (variant) => {
    const p = makePayslip(VARIANTS[variant]());
    Object.assign(p.header, { name: 'Taylor Example', employeeId: '00999999' });
    const file = path.join(tmp, 'other-' + variant + '.pdf');
    fs.writeFileSync(file, await payslipPdf(p));
    return file;
  };
  const older = await otherEmployee('y52');
  const newer = await otherEmployee('week3');
  const waitForCount = (n) => page.waitForFunction((n) => !PDUI.state.loading && PDUI.state.slips.length === n, {}, n);
  const compare = async (...files) => {
    await page.reload();
    await (await page.$('#file')).uploadFile(...files);
    await waitForCount(files.length);
    if (files.length > 1) await page.select('[data-act=slip]', '0');
    await page.evaluate(() => {
      PDUI.state.lang = 'en';
      PDUI.go('ask');
      PDUI.render();
      // Observe identity at the UI/engine boundary without substituting an answer.
      const answer = PD.Ask.answer;
      window.pairs = [];
      window.contexts = [];
      PD.Ask.answer = (q, ctx) => {
        if (ctx.pair) pairs.push(ctx.pair.map((r) => PDUI.state.slips.indexOf(r)));
        contexts.push(ctx.previous);
        return answer(q, ctx);
      };
      PDUI.ask('Compare my payslips');
    });
  };
  const secondFile = async () => {
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('.qa .a-open')]);
    return chooser;
  };
  await compare(older, F.payslip);
  await (await secondFile()).accept([F.week3]);
  await waitForCount(3);
  ok(
    'An unrelated import keeps the origin selected and asks for a matching file',
    await page.evaluate(() => {
      const { slips, cur, chat, pendingAsk } = PDUI.state;
      return (
        cur === 0 &&
        !pendingAsk &&
        !pairs.length &&
        chat.length === 1 &&
        chat[0].record === slips[0] &&
        chat[0].a.open &&
        !document.querySelector('.qa li')
      );
    }),
  );
  // A cancelled chooser in browsers without a cancel event must not
  // leave a question active after switching to another person and back.
  await (await secondFile()).cancel();
  await page.select('[data-act=slip]', '2');
  await page.select('[data-act=slip]', '0');
  ok('Switching employees cancels an unfinished comparison', await page.evaluate(() => !PDUI.state.pendingAsk));
  await (await secondFile()).accept([newer]);
  await waitForCount(4);
  ok(
    'A matching import compares only the origin and the explicit new record',
    await page.evaluate(() => {
      const { slips, cur, chat, pendingAsk } = PDUI.state;
      return (
        cur === 0 &&
        !pendingAsk &&
        pairs.length === 1 &&
        pairs[0][0] === 0 &&
        slips[pairs[0][1]].A.meta.name === 'Taylor Example' &&
        pairs[0][1] !== 0 &&
        chat.length === 1 &&
        chat[0].record.A.meta.name === 'Taylor Example' &&
        !document.querySelector('.a-open') &&
        !!document.querySelector('.qa li')
      );
    }),
  );
  await page.select('[data-act=slip]', '3');
  ok('The other employee cannot see that conversation', await page.evaluate(() => !document.querySelector('.qa')));
  await compare(F.y52);
  await (await secondFile()).accept([F.week3, F.payslip]);
  await waitForCount(3);
  ok(
    'Multiple matching imports ask for a choice first',
    await page.evaluate(() => !pairs.length && document.querySelectorAll('[data-act=choose-pair]').length === 2),
  );
  await page.focus('[data-act=choose-pair]:last-child');
  await page.keyboard.press('Enter');
  ok(
    'Keyboard choice sends exactly the chosen payment and refocuses the answer',
    await page.evaluate(
      () =>
        pairs.length === 1 &&
        pairs[0].join() === '0,2' &&
        document.activeElement.matches('.qa .q') &&
        !document.querySelector('[data-act=choose-pair]'),
    ),
  );

  await compare(F.payslip);
  await (await secondFile()).cancel();
  // Puppeteer intercepts the chooser without dispatching the native cancel event.
  await page.$eval('#file', (input) => input.dispatchEvent(new Event('cancel')));
  ok('Cancelling the native picker forgets the comparison', await page.evaluate(() => !PDUI.state.pendingAsk));
  await (await secondFile()).accept([F.text]);
  await page.waitForSelector('#alert:not([hidden])');
  ok('An invalid file consumes the request', await page.evaluate(() => !PDUI.state.pendingAsk && !pairs.length));
  await page.keyboard.press('Escape');
  await page.waitForSelector('#alert[hidden]');
  await (await secondFile()).accept([F.other]);
  await page.waitForSelector('#alert:not([hidden])');
  ok('An unreadable payslip consumes the request', await page.evaluate(() => !PDUI.state.pendingAsk && !pairs.length));
  await page.keyboard.press('Escape');
  await page.waitForSelector('#alert[hidden]');
  await (await secondFile()).cancel();
  await page.evaluate(
    (bytes) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([new Uint8Array(bytes)], 'dropped.pdf', { type: 'application/pdf' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer }));
    },
    Array.from(fs.readFileSync(F.week3)),
  );
  await waitForCount(2);
  ok(
    'A later drop does not replay the question',
    await page.evaluate(() => !PDUI.state.pendingAsk && !pairs.length && PDUI.state.chat.length === 1),
  );

  await compare(F.payslip);
  await page.evaluate(() => {
    const read = PD.extractPages;
    PD.extractPages = async (...args) => {
      await new Promise((resolve) => (window.resumeRead = resolve));
      return read(...args);
    };
  });
  await (await secondFile()).accept([F.week3]);
  await page.waitForFunction(() => !!window.resumeRead);
  await page.click('[data-act=ask-clear]');
  await page.evaluate(() => window.resumeRead());
  await waitForCount(2);
  ok(
    'Clearing questions while reading prevents a late reply',
    await page.evaluate(() => !pairs.length && !PDUI.state.chat.length && !document.querySelector('.qa')),
  );

  ok(
    'A follow-up keeps the subject and the referenced payment while the selection stays unchanged',
    await page.evaluate(() => {
      PDUI.ask('How much did I pay in union dues on my previous payslip?');
      PDUI.ask('And year to date?');
      const { slips, cur, chat } = PDUI.state;
      const ytd = slips[0].A.deductions.find((d) => d.kind === 'union').ytd;
      return (
        cur === 1 &&
        contexts.at(-1)?.line === 'union' &&
        chat[0].record === slips[0] &&
        chat[1].record === slips[0] &&
        document.querySelector('.qa .a').textContent.includes(ytd.toFixed(2))
      );
    }),
  );
  await page.click('.qa:nth-child(2) .a-go [data-go]');
  await page.waitForFunction(() => document.activeElement.matches('.li[id^="c-ded"]'));
  ok('A link in a historical answer opens the referenced payment', await page.evaluate(() => PDUI.state.cur === 0));
  await page.select('[data-act=slip]', '1');
  ok(
    'Switching back does not recover an older subject',
    await page.evaluate(() => {
      PDUI.ask('How about this year?');
      return !contexts.at(-1) && !document.querySelector('.qa .a').textContent.includes('Union dues');
    }),
  );
  await page.evaluate(() => PDUI.ask('How much do I pay in union dues?'));
  await page.click('[data-act=ask-clear]');
  ok(
    'Clearing chat forgets its subject',
    await page.evaluate(() => {
      PDUI.ask('How about this year?');
      return !contexts.at(-1);
    }),
  );
  await page.evaluate(() => {
    PDUI.ask('How much do I pay in union dues?');
    PDUI.go('pay');
  });
  await page.select('[data-act=frequency]', '26');
  ok(
    'Recalculation clears previous answers and context',
    await page.evaluate(() => {
      if (PDUI.state.chat.length) return false;
      PDUI.ask('How about this year?');
      return !contexts.at(-1);
    }),
  );
  await page.evaluate(() => {
    PDUI.state.slips[PDUI.state.cur].A.dedGroups.reverse();
    PDUI.ask('How much do I pay in life insurance?');
  });
  await page.focus('.qa .a-go [data-go]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement.matches('.li[id^="c-ded"]'));
  ok(
    'Life insurance opens and focuses its specific deduction row',
    await page.evaluate(
      () => document.activeElement.closest('details').open && document.activeElement.textContent.includes('Assurance vie collective'),
    ),
  );

  ok(
    'Unknown and zero deductions remain distinct, even with reversed groups',
    await page.evaluate(() => {
      const A = PDUI.state.slips[PDUI.state.cur].A;
      const rows = A.dedGroups.find((g) => g.pretax).rows;
      rows[0].amount = null;
      rows[1].amount = 0;
      PDUI.render();
      return (
        document.querySelector('#c-ded0 summary b').textContent === '—' &&
        document.querySelector('#c-ded0-row0 .li-a').textContent === '—' &&
        document.querySelector('#c-ded0-row1 .li-a b').textContent === '$0.00'
      );
    }),
  );

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const base = origin + '/app/';
  const prefix = 'payslip-decoder:' + base + ':';
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(origin + '/seed');
  await page.evaluate(async (prefix) => {
    localStorage.setItem('pd-install-seen', '1');
    localStorage.setItem('pd-lang', 'fr');
    await caches.open('sibling-demo-data');
    await caches.open('pd-aa0123456789');
    const legacy = await caches.open('pd-001122aabbcc');
    for (const path of ['', 'index.html', 'manifest.en.webmanifest', 'manifest.fr.webmanifest', 'vendor/pdfjs-1/pdf.min.mjs'])
      await legacy.put('/app/' + path, new Response('old'));
    await caches.open('payslip-decoder:' + location.origin + '/sibling/:123456789abc');
    await caches.open(prefix + '123456789abc');
  }, prefix);
  await page.goto(base);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  ok(
    'Only this installation’s old cache is removed',
    await page.evaluate(
      async (prefix) =>
        (await caches.has('sibling-demo-data')) &&
        (await caches.has('pd-aa0123456789')) &&
        (await caches.has('payslip-decoder:' + location.origin + '/sibling/:123456789abc')) &&
        !(await caches.has('pd-001122aabbcc')) &&
        !(await caches.has(prefix + '123456789abc')),
      prefix,
    ),
  );
  await read();
  await page.tap(trigger);
  ok(
    'French disclosure opens with focus on a visible button',
    await page.evaluate(
      () =>
        document.documentElement.lang === 'fr' && document.activeElement.closest('#menu') !== null && !!document.activeElement.offsetWidth,
    ),
  );
  await page.evaluate(fs.readFileSync(path.join(root, 'node_modules/axe-core/axe.min.js'), 'utf8'));
  const violations = await page.evaluate(async () => (await axe.run('#menu')).violations.map((v) => v.id));
  ok('Open action panel passes axe ' + violations.join(', '), !violations.length);
  await page.keyboard.press('Escape');
  ok(
    'Escape returns keyboard focus to the trigger',
    await page.$eval(trigger, (b) => document.activeElement === b && b.getAttribute('aria-expanded') === 'false'),
  );
  await page.setViewport({ width: 568, height: 320, isMobile: true, hasTouch: true });
  await page.click(trigger);
  await page.$eval('#menu ' + end, (b) => b.scrollIntoView({ block: 'nearest' }));
  ok(
    'Short French layout keeps the full action reachable',
    await page.$eval('#menu ' + end, (b) => {
      const rect = b.getBoundingClientRect();
      return (
        rect.height > 0 &&
        rect.top >= 0 &&
        rect.bottom <= innerHeight &&
        b.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
      );
    }),
  );
  await Promise.all([page.waitForNavigation(), page.tap('#menu ' + end)]);
  await verifyCleared('Visible touch action clears the entire session');

  update = true;
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update();
  });
  await page.waitForFunction(
    async (prefix) => {
      const owned = (await caches.keys()).filter((k) => k.startsWith(prefix));
      return owned.length === 1 && owned[0] === prefix + '87654321abcd';
    },
    {},
    prefix,
  );
  ok('Installing a new app version still preserves the sibling cache', await page.evaluate(() => caches.has('sibling-demo-data')));

  outage = true;
  const onError = await page.goto(base);
  ok(
    'HTTP 503 falls back to the installed app',
    onError.fromServiceWorker() && onError.status() === 200 && (await page.evaluate(() => !!window.PDUI)),
  );
  outage = false;
  await page.goto(base + 'index.html');
  await page.goto(base + 'README.md');
  await page.setOfflineMode(true);
  const offline = await page.goto(base);
  ok('Visiting the README cannot replace the cached app', offline.fromServiceWorker() && (await page.evaluate(() => !!window.PDUI)));
  await read();
  ok('PDF reader works offline after the outage', await page.evaluate(() => !!PDUI.state.slips[0].A.agreement));
  ok('No session or offline page errors', !errors.length);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
