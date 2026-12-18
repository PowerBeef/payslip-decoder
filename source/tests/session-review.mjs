// Regression tests for visible session controls, original-PDF masking and the hosted offline cache.
// Run after node build.mjs. Uses its own local origin and fictional files only.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import { fixtures, addTestPack } from './fixtures.mjs';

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
