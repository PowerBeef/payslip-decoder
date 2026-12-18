// usage: BASE=http://localhost:8765/ node tools/mkshots.mjs  (serve dist/pages first; run from source/)
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const BASE = process.env.BASE || 'http://localhost:8765/';
const browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox'], headless: 'new' });
for (const lang of ['en', 'fr']) {
  for (const [kind, w, h, dpr, view, n] of [
    ['narrow', 390, 844, 2, 'pay', 1],
    ['narrow', 390, 844, 2, 'ask', 2],
    ['narrow', 390, 844, 2, 'year', 3],
    ['wide', 1280, 800, 1, 'welcome', 1],
  ]) {
    if (process.env.WIDE_ONLY === '1' && kind !== 'wide') continue;
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr, isMobile: kind === 'narrow', hasTouch: kind === 'narrow' });
    await page.evaluateOnNewDocument((l) => {
      localStorage.setItem('pd-lang', l);
      localStorage.setItem('pd-install-seen', '1');
      Object.defineProperty(navigator, 'standalone', { get: () => true });
      localStorage.setItem('pd-welcomed', '1');
    }, lang);
    // The desktop installation preview shows the first visit, before a document is opened.
    if (view === 'welcome') {
      await page.goto(BASE, { waitUntil: 'networkidle0' });
      await page.waitForSelector('.welcome');
      await page.evaluate(() => document.fonts.ready);
      await new Promise((r) => setTimeout(r, 1600));
      const empty = await page.evaluate(
        () => !window.PDUI.state.demo && !window.PDUI.state.slips.length && !document.querySelector('.net, .pii, .stub'),
      );
      if (!empty) throw new Error('Expected the empty welcome screen');
      await page.screenshot({ path: `assets/screenshots/${lang}-${kind}-${n}.webp`, type: 'webp', quality: 88 });
      await ctx.close();
      continue;
    }
    // The phone previews show the fictional example after the entrance motion settles.
    await page.goto(BASE + '#demo', { waitUntil: 'networkidle0' });
    await page.evaluate((v) => {
      window.PDUI.go(v);
      const e = document.querySelector('.example');
      if (e) e.remove();
    }, view);
    await new Promise((r) => setTimeout(r, 1800));
    // the assistant: two of its suggested questions, the newest on top
    if (view === 'ask')
      await page.evaluate(() => {
        const k = window.PD.STR[window.PDUI.state.lang].ask;
        window.PDUI.ask(k.starters[3]);
        window.PDUI.ask(k.starters[0]);
      });
    await page.evaluate(() => {
      const e = document.querySelector('.example');
      if (e) e.remove();
      document.querySelectorAll('.toast').forEach((t) => t.classList.remove('show'));
    });
    await new Promise((r) => setTimeout(r, 300));
    await page.screenshot({ path: `assets/screenshots/${lang}-${kind}-${n}.webp`, type: 'webp', quality: 88 });
    await ctx.close();
  }
}
await browser.close();
