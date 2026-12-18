/* Payslip decoder — UI (v3): five views, responsive shell, example payslip at rest. */
(function () {
  'use strict';
  const PD = window.PD;
  const BUILD = PD.BUILD || { target: 'offline' };
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const sum = (a) => r2(a.reduce((s, v) => s + (v || 0), 0));
  /* the tab bar; the full list of checks is its own view, reached from Pay, its warning card and the assistant.
     Pay holds what used to be two tabs (overview and line by line); #overview still opens it. */
  const TABS = ['pay', 'year', 'ask', 'guide'];
  const VIEWS = [...TABS, 'checks'];
  const ALIAS = { overview: 'pay' };
  const viewOf = (v) => ALIAS[v] || v;
  const tabOf = (v) => (v === 'checks' ? 'pay' : v);

  /* ---------- state ---------- */
  const store = {
    get(k) {
      try {
        return localStorage.getItem(k);
      } catch (e) {
        return null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, v);
      } catch (e) {
        /* storage unavailable */
      }
    },
  };
  // French by default (Québec workplace); a choice made in the app is remembered.
  const state = {
    slips: [],
    cur: -1,
    sample: null,
    demo: false,
    lang: ['en', 'fr'].includes(store.get('pd-lang')) ? store.get('pd-lang') : 'fr',
    priv: false,
    view: 'pay',
    loading: false,
    printing: false,
    anim: null,
    welcomed: false,
    helpMode: null,
    chat: [],
    pendingAsk: null, // one file picker request, never stored
  };
  // Stable, session-local references. Never use an amount, account or date as an identity.
  let nextRecord = 1;
  const rec = () => state.slips[state.cur] || (state.demo ? state.sample : null);
  const related = (x, r) => x === r || (!!r && PD.Ask.sameWorker(x.A, r.A));
  const visibleChat = () => state.chat.filter((x) => related(x.record, rec()));
  const sameDay = (r) => state.slips.some((x) => x !== r && x.A.meta.payDate === r.A.meta.payDate);
  function recordLabel(r, L) {
    const date = L.dateSY(r.A.meta.payDate);
    return sameDay(r) ? `#${r.id} · ${date}` : date;
  }
  function identicalPages(r, bytes, pages) {
    return (
      r.bytes.length === bytes.length &&
      r.pages.length === pages.length &&
      r.pages.every((n, i) => n === pages[i]) &&
      (r.bytes === bytes || r.bytes.every((v, i) => v === bytes[i]))
    );
  }
  /* motion: honour Reduce Motion; on low-memory or data-saver devices keep only light fades and drop blur */
  const mq = (q) => {
    try {
      return matchMedia(q).matches;
    } catch (e) {
      return false;
    }
  };
  const REDUCED = mq('(prefers-reduced-motion: reduce)');
  const LITE =
    REDUCED ||
    (navigator.deviceMemory && navigator.deviceMemory <= 2) ||
    !!(navigator.connection && navigator.connection.saveData) ||
    mq('(prefers-reduced-transparency: reduce)');
  if (LITE) document.documentElement.classList.add('lite');

  /* ---------- icons ---------- */
  const sv = (d, vb = 24, sw = 1.8) =>
    `<svg viewBox="0 0 ${vb} ${vb}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    check: sv('<path d="M3.5 8.5l3 3 6-7"/>', 16, 2.2),
    warn: sv('<path d="M8 3.5v5.5"/><circle cx="8" cy="12.3" r=".7" fill="currentColor"/>', 16, 2.2),
    info: sv('<path d="M8 7v5.5"/><circle cx="8" cy="4" r=".7" fill="currentColor"/>', 16, 2.2),
    tPay: sv('<path d="M6 2.8h12v18.4l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z"/><path d="M9 7.5h6M9 11h6M9 14.5h3.5"/>'),
    tAsk: sv(
      '<path d="M5.2 4.2h13.6a2.2 2.2 0 012.2 2.2v8.6a2.2 2.2 0 01-2.2 2.2H12l-4.6 3.6V17.2H5.2A2.2 2.2 0 013 15V6.4a2.2 2.2 0 012.2-2.2z"/><path d="M9.9 8.8a2.2 2.2 0 114.1 1.1c-.6.8-2 1.1-2 2.3"/><circle cx="12" cy="14.6" r=".55" fill="currentColor"/>',
    ),
    tYear: sv(
      '<rect x="3" y="4.5" width="18" height="16" rx="2.4"/><path d="M3 9h18M8 2.8v3.4M16 2.8v3.4"/><path d="M8 17v-3.5M12 17v-5M16 17v-2"/>',
    ),
    tGuide: sv('<path d="M12 6.5c-2-1.6-4.8-2-8-1.6v13c3.2-.4 6 0 8 1.6 2-1.6 4.8-2 8-1.6v-13c-3.2-.4-6 0-8 1.6z"/><path d="M12 6.5v13"/>'),
    upload: sv('<path d="M3 18V6c0-1 .7-2 2-2h5l2 2h7c1 0 2 1 2 2v2M3 18l2.5-8H22l-2.5 8a2 2 0 0 1-2 1.5h-13A1.5 1.5 0 0 1 3 18Z"/>'),
    dots: sv(
      '<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>',
      24,
      1,
    ),
    eye: sv('<path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6"/><path d="M4 20L20 4"/>'),
    csv: sv('<path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5"/><path d="M4.5 16v4h15v-4"/>'),
    print: sv('<path d="M6.5 8.5V3.5h11v5M6.5 17.5H3.8v-9h16.4v9h-2.7"/><path d="M6.5 14h11v6.5h-11z"/>'),
    lock: sv('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 018 0v2.5"/>'),
    alert: sv('<path d="M12 3.5l9.3 16.5H2.7z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.3" r=".8" fill="currentColor"/>'),
    undo: sv('<path d="M8.5 7.5L4.5 11.5l4 4"/><path d="M4.5 11.5h10a5 5 0 010 10h-3"/>'),
    trend: sv('<path d="M3.5 17.5l6-6 4 4 7-7.5"/><path d="M15 8h5.5v5.5"/>'),
    clock: sv('<circle cx="12" cy="12" r="8.8"/><path d="M12 7v5.2l3.4 2"/>'),
    piggy: sv(
      '<path d="M4.5 12.5a7 5.6 0 0113.4-2.3l2.6-.7-.6 3.3a6 6 0 01-2.4 3.8V20h-3v-2.1a9 9 0 01-3.4 0V20h-3v-2.6a6 6 0 01-3.6-4.9z"/><circle cx="15.3" cy="11.3" r=".8" fill="currentColor"/>',
    ),
    grid: sv('<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 9.2h17M3.5 14.8h17M9.2 3.5v17"/>'),
    sun: sv(
      '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
    ),
    pct: sv('<path d="M5 19L19 5"/><circle cx="7" cy="7" r="2.4"/><circle cx="17" cy="17" r="2.4"/>'),
    arrow: sv('<path d="M4 12h15M14 7l5 5-5 5"/>', 24, 2),
    chev: sv('<path d="M6 3.5L10.5 8 6 12.5"/>', 16, 2),
    x: sv('<path d="M6 6l12 12M18 6L6 18"/>', 24, 2),
    send: sv('<path d="M12 19.5V5M6 11l6-6 6 6"/>', 24, 2.2),
    qr: sv(
      '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.3"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.3"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.3"/><path d="M14 14h2.6v2.6M20.5 14v.01M14 20.5h.01M17.5 20.5h3v-3"/>',
    ),
    share: sv(
      '<path d="M12 15V3.8M7.8 7.6L12 3.5l4.2 4.1"/><path d="M8.5 11H6.3a1.8 1.8 0 00-1.8 1.8v6.4a1.8 1.8 0 001.8 1.8h11.4a1.8 1.8 0 001.8-1.8v-6.4a1.8 1.8 0 00-1.8-1.8h-2.2"/>',
    ),
    copy: sv('<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V5.5a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2h3"/>'),
    help: sv(
      '<path d="M6 2.8h8.5L19 7.3V21.2H6z"/><path d="M14.5 2.8v4.5H19"/><path d="M10 12.2a2.5 2.5 0 114.2 1.8c-.8.6-1.7 1.1-1.7 2.2"/><circle cx="12.5" cy="18.6" r=".6" fill="currentColor"/>',
    ),
    install: sv('<rect x="6.5" y="2.8" width="11" height="18.4" rx="2.4"/><path d="M12 7.5v7M9 11.5l3 3 3-3"/>'),
  };
  const TAB_ICON = { pay: I.tPay, ask: I.tAsk, year: I.tYear, guide: I.tGuide };
  // Show the highest-priority result first within and across groups.
  const checkGroups = (A) =>
    ['agreement', 'gov', 'math']
      .map((g) => [g, A.checks.filter((c) => c.group === g).sort(PD.compareChecks)])
      .filter(([, r]) => r.length)
      .sort((a, b) => PD.compareChecks(a[1][0], b[1][0]));
  const stIcon = (st) => (st === 'warn' ? I.warn : st === 'ok' ? I.check : I.info);
  const brandIcon =
    '<svg width="30" height="23" viewBox="0 0 28 22" aria-hidden="true"><rect x="1" y="1" width="26" height="20" rx="3.5" fill="var(--s-net)"/><path d="M1 14.5h26" stroke="var(--sheet)" stroke-width="1.6" stroke-dasharray="2 2"/><path d="M5 6h10M5 9.5h6" stroke="var(--sheet)" stroke-width="1.8" stroke-linecap="round"/></svg>';

  /* ---------- locale ---------- */
  // year: the payslip's year; the text is rewritten only when it isn't the current year
  function makeL(lang, ag, year) {
    const loc = lang === 'fr' ? 'fr-CA' : 'en-CA';
    const cur = new Intl.NumberFormat(loc, { style: 'currency', currency: 'CAD' });
    const rate = new Intl.NumberFormat(loc, { style: 'currency', currency: 'CAD', maximumFractionDigits: 6 });
    const cur0 = new Intl.NumberFormat(loc, { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
    const d = (iso) => new Date(iso + 'T12:00:00');
    const er = (t) => (lang === 'fr' ? t.replace(/(^|\s)1 (?=[a-zéû])/, '$11er ') : t); // « 1er février »
    return {
      lang,
      loc,
      s: year && year !== new Date().getFullYear() ? yearText(lang, year) : PD.STR[lang],
      money: (v) => (v == null || isNaN(v) ? '—' : cur.format(v)),
      money0: (v) => (v == null || isNaN(v) ? '—' : cur0.format(v)),
      moneyParts: (v) => cur.formatToParts(v),
      rate: (v) => (v == null || !Number.isFinite(v) ? '—' : rate.format(v)),
      num: (v, dd = 2) => (v == null || isNaN(v) ? '—' : new Intl.NumberFormat(loc, { maximumFractionDigits: dd }).format(v)),
      pct: (v, dd = 1) =>
        new Intl.NumberFormat(loc, { minimumFractionDigits: dd, maximumFractionDigits: dd }).format(v) + (lang === 'fr' ? ' %' : '%'),
      date: (iso) => (iso ? er(new Intl.DateTimeFormat(loc, { dateStyle: 'long' }).format(d(iso))) : '—'),
      dateW: (iso) =>
        iso ? er(new Intl.DateTimeFormat(loc, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(d(iso))) : '—',
      dateS: (iso) => (iso ? new Intl.DateTimeFormat(loc, { month: 'short', day: 'numeric' }).format(d(iso)) : '—'),
      dateSY: (iso) => (iso ? new Intl.DateTimeFormat(loc, { month: 'short', day: 'numeric', year: 'numeric' }).format(d(iso)) : '—'),
      month: (m) => new Intl.DateTimeFormat(loc, { month: 'short' }).format(new Date(2026, m, 15)).replace('.', ''),
      range: (a, b) => {
        if (!a || !b) return '—';
        const f = new Intl.DateTimeFormat(loc, { month: 'short', day: 'numeric', year: 'numeric' });
        return f.formatRange ? f.formatRange(d(a), d(b)) : `${f.format(d(a))} – ${f.format(d(b))}`;
      },
      // a line kind's name: the workplace's own name for it when its pack gives one, else the generic one
      kind: (k) => {
        const a = ag && ag.kinds && ag.kinds[k];
        return a && a.name ? a.name[lang] || a.name.en : PD.KINDS[k] ? PD.KINDS[k][lang] : k;
      },
      expl: (k) => {
        const a = ag && ag.kinds && ag.kinds[k];
        if (a) return a[lang] || a.en;
        const K = PD.KINDS[k];
        if (!K) return '';
        const t = lang === 'fr' ? K.dfr : K.den;
        // some explanations quote a year's figures: those of the payslip's year
        return typeof t === 'function'
          ? t(PD.GOV[year || new Date().getFullYear()] || {}, year || new Date().getFullYear(), cur0.format)
          : t;
      },
      h: (v) => (v == null ? '—' : new Intl.NumberFormat(loc, { maximumFractionDigits: 2 }).format(v) + ' h'),
    };
  }
  /* A payslip from an earlier year: "this year" in the text means that year, so name it. */
  const YEAR_TEXT = new Map();
  function yearText(lang, y) {
    const id = lang + y;
    if (YEAR_TEXT.has(id)) return YEAR_TEXT.get(id);
    const fix =
      lang === 'fr'
        ? (t) =>
            t === 'Cette année'
              ? String(y)
              : t
                  .replace(/Plus tôt cette année/g, `Plus tôt en ${y}`)
                  .replace(/Cette année(?!-là)/g, `En ${y}`)
                  .replace(/cette année(?!-là)/g, `en ${y}`)
                  .replace(/([Dd])epuis le début de l’année/g, `$1epuis le début de ${y}`)
        : (t) =>
            t === 'This year'
              ? String(y)
              : t
                  .replace(/\b(Earlier|[Ss]o far) this year\b/g, `$1 in ${y}`)
                  .replace(/\bThis year\b/g, `In ${y}`)
                  .replace(/\bthis year\b/g, `in ${y}`);
    const walk = (x) => {
      if (typeof x === 'string') return fix(x);
      if (typeof x === 'function')
        return (...a) => {
          const r = x(...a);
          return typeof r === 'string' ? fix(r) : r;
        };
      if (Array.isArray(x)) return x.map(walk);
      if (x && typeof x === 'object') {
        const o = {};
        for (const k of Object.keys(x)) o[k] = walk(x[k]);
        return o;
      }
      return x;
    };
    const out = walk(PD.STR[lang]);
    YEAR_TEXT.set(id, out);
    return out;
  }
  const val = (x, L) => (typeof x === 'function' ? x(L) : x);
  const catOf = (kind) =>
    ['fedTax', 'qcTax', 'provTax'].includes(kind)
      ? 'incomeTax'
      : ['qpp', 'qpp2', 'cpp', 'cpp2', 'ei', 'qpip', 'otherTax'].includes(kind)
        ? 'gov'
        : ['pension', 'union', 'rrsp', 'ftq'].includes(kind)
          ? 'pensionUnion'
          : 'benefitsOther';
  const dk = (k) => (k === 'other' ? 'otherDed' : k);
  const maskAcct = (v) => {
    const digits = String(v ?? '').replace(/\D/g, '');
    return digits.length >= 2 ? '••' + digits.slice(-4) : '';
  };
  const SHORT = { en: { qpp: 'QPP', qpp2: 'QPP2', ei: 'EI', qpip: 'QPIP' }, fr: { qpp: 'RRQ', qpp2: 'RRQ2', ei: 'AE', qpip: 'RQAP' } };
  const taxSort = (a, b) => (PD.TAX_ORDER || []).indexOf(a.kind) - (PD.TAX_ORDER || []).indexOf(b.kind);

  /* ---------- small components ---------- */
  // Fine lines sweep across the slip. Curves stay sharp without an external asset or a frame loop.
  function guilloche() {
    let lines = '';
    for (let i = 0; i <= 28; i++) {
      const u = i / 28;
      lines += `<path d="M0 ${90 + u * 160} C240 ${365 - u * 480} 334 ${-40 + u * 330} 520 ${165 - u * 38} S702 ${-20 + u * 360} 820 ${55 + u * 70}"/>`;
    }
    return `<svg class="guil" viewBox="0 0 800 232" preserveAspectRatio="none" fill="none" aria-hidden="true">${lines}</svg>`;
  }
  // Title, meta and body are HTML. Views escape any variable text before calling.
  const fold = (id, title, meta, body, open = false) =>
    `<details class="fold" id="${esc(id)}" ${open || state.printing ? 'open' : ''}><summary><span>${title}</span><b>${meta}</b>${I.chev}</summary><div class="fold-body">${body}</div></details>`;
  const card = (id, title, body, { intro = '', aside = '', cls = '' } = {}) =>
    `<section class="card ${cls}" id="${id}" aria-labelledby="${id}-h"><div class="card-h"><h2 id="${id}-h">${esc(title)}</h2>${aside ? `<div class="card-a">${aside}</div>` : ''}</div>${intro ? `<p class="card-i">${intro}</p>` : ''}${body}</section>`;
  const chip = (txt, cls = '', icon = '') => `<span class="chip ${cls}">${icon}${esc(txt)}</span>`;
  function li({ id, name, orig, calc, expl, amt, sub, chips = '', cls = '', extra = '' }) {
    const o = [orig ? `<span class="o">${esc(orig)}</span>` : '', calc ? `<span class="c">${esc(calc)}</span>` : ''].join('');
    return `<div${id ? ` id="${esc(id)}"` : ''} class="li ${cls}"><div class="li-m"><div class="li-n">${esc(name)}</div>${o ? `<div class="li-o">${o}</div>` : ''}${expl ? `<p class="li-x">${esc(expl)}</p>` : ''}${extra}${chips ? `<div class="chips">${chips}</div>` : ''}</div><div class="li-a"><b>${esc(amt)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`;
  }
  const meter = (pct, cls = '') =>
    `<div class="meter ${cls}" role="presentation"><i style="width:${Math.max(0, Math.min(100, pct)).toFixed(1)}%"></i></div>`;
  // a whole percent, but never "0%" for an amount that isn't zero
  const pct0 = (L, v) => (v > 0 && v < 0.5 ? (L.lang === 'fr' ? '< 1 %' : '<1%') : L.pct(v, 0));
  // Round the split percentages together so whole values add up to 100.
  // Year amounts are rounded independently to match the annual summary.
  function splitLegend(parts, total, L, { hover = false, balance: sqs = false } = {}) {
    const s = L.s;
    const sq = total ? (sqs ? balancedShares(parts, total) : parts.map((x) => Math.round((x.amount / total) * 100))) : parts.map(() => 0);
    return `<ul class="legend ${hover ? 'hov' : ''}">${parts.map((x, i) => `<li ${hover ? `data-cat="${x.id}" tabindex="0"` : ''}><span class="sw c-${x.id}"></span><span class="lab">${esc(s.split[x.id])}<small>${esc(s.splitSub[x.id])}</small></span><span class="val">${esc(L.money(x.amount))}<small>${esc(sq[i] || !x.amount ? L.pct(sq[i], 0) : pct0(L, (x.amount / total) * 100))}</small></span></li>`).join('')}</ul>`;
  }
  function balancedShares(parts, total, n = 100) {
    const raw = parts.map((p) => (p.amount / total) * n);
    const fl = raw.map(Math.floor);
    let rem = n - fl.reduce((a, b) => a + b, 0);
    raw
      .map((v, i) => [v - fl[i], i])
      .sort((a, b) => b[0] - a[0])
      .forEach(([, i]) => {
        if (rem > 0) {
          fl[i]++;
          rem--;
        }
      });
    return fl;
  }

  /* ================= VIEWS ================= */

  /* ---------- overview ---------- */
  function netHtml(L, v) {
    let main = '',
      cts = '',
      sym = '',
      after = false,
      seen = false;
    L.moneyParts(v).forEach((p) => {
      if (p.type === 'currency') {
        sym = p.value;
        after = seen;
      } else if (p.type === 'integer' || p.type === 'group' || p.type === 'minusSign') {
        main += p.value;
        seen = true;
      } else if (p.type === 'decimal' || p.type === 'fraction') cts += p.value;
    });
    return after
      ? `<span class="ni">${esc(main)}</span><span class="cts">${esc(cts)}</span><span class="cur"> ${esc(sym)}</span>`
      : `<span class="cur">${esc(sym)}</span><span class="ni">${esc(main)}</span><span class="cts">${esc(cts)}</span>`;
  }
  function depositInfo(payments, L) {
    if (!payments.length) return '';
    const rows = payments.map((p) => {
      const account = maskAcct(p.accountNumber || p.accountName);
      return `<b>${esc(p.bank || L.s.bankFallback)}${account ? ` <span class="pii">${esc(account)}</span>` : ''}</b>`;
    });
    if (payments.length === 1 && payments[0].amount != null) return `<div class="dep">${esc(L.s.depositedTo)} ${rows[0]}</div>`;
    return `<div class="dep">${esc(L.s.paymentCount(payments.length))}
      <ul class="pay-dest">${rows.map((row, i) => `<li>${row}<span>${esc(L.money(payments[i].amount))}</span></li>`).join('')}</ul></div>`;
  }
  function scheduleControls(A, L) {
    const r = rec(),
      m = A.meta,
      s = L.s;
    if (!r || r.sample || state.printing) return '';
    const dates = r.datePages
      ? r.dateChoices
          .map(
            (d) =>
              `<option value="${d.dateOrder}" ${r.dateOrder === d.dateOrder ? 'selected' : ''}>${esc(L.range(d.periodStart, d.periodEnd))} · ${esc(s.payDate)} ${esc(L.date(d.payDate))}</option>`,
          )
          .join('')
      : '';
    if (!dates && !m.payDate) return `<p class="note">${esc(s.dateUnknown)}</p>`;
    const current = m.payPeriods || (m.frequencyUncertain ? null : m.Pyear || m.P);
    const labels = { 52: s.weekly, 53: s.weekly, 26: s.biweekly, 27: s.biweekly, 24: s.semimonthly, 12: s.monthly };
    const rates = [52, 53, 26, 27, 24, 12]
      .map((n) => `<option value="${n}" ${m.payPeriods === n ? 'selected' : ''}>${n} · ${esc(labels[n])}</option>`)
      .join('');
    return `<details id="pay-options" class="pay-options" ${!current || !m.payDate ? 'open' : ''}>
      <summary>${esc(!m.payDate ? s.chooseDates : !current ? s.confirmSchedule : s.calendar(current))}</summary>
      ${dates ? `<label>${esc(s.chooseDates)}<select data-act="dates"><option value="">${esc(s.unconfirmed)}</option>${dates}</select></label>` : ''}
      ${m.payDate ? `<label>${esc(s.report.freq)}<select data-act="frequency"><option value="">${esc(s.autoSchedule)}</option>${rates}</select></label>` : ''}
      <p>${esc(s.calendarNote)}</p></details>`;
  }
  function stub(A, L) {
    const s = L.s,
      m = A.meta,
      S = A.summary;
    return `<section class="stub" aria-labelledby="net-lbl">
      <div class="stub-top">${guilloche()}
        <div class="stub-k"><span id="net-lbl">${esc(s.tookHome)}</span><span class="stub-d">${esc(L.dateW(m.payDate))}</span></div>
        ${S.net == null ? `<div class="net unreadable">${esc(s.missingNet)}</div>` : `<div class="net${Math.abs(S.net) >= 100000 ? ' long' : ''}">${netHtml(L, S.net)}</div>`}
        ${depositInfo(A.payments, L)}
      </div>
      ${reviewSummary(A, L)}
    </section>`;
  }
  function payDetails(A, L) {
    const m = A.meta,
      s = L.s;
    const freq = !m.payDate || m.frequencyUncertain ? '' : { 52: s.weekly, 26: s.biweekly, 24: s.semimonthly, 12: s.monthly }[m.P];
    return `<section class="pay-details" aria-label="${esc(s.period)}"><div class="stub-bot">
        <dl class="meta">
          <div><dt>${esc(s.period)}</dt><dd>${esc(L.range(m.periodStart, m.periodEnd))}${freq ? ` <span class="muted">(${esc(freq)})</span>` : ''}</dd></div>
          ${m.name ? `<div><dt>${esc(s.employee)}</dt><dd class="pii">${esc(m.name)}</dd></div>` : ''}
          ${m.position ? `<div><dt>${esc(s.position)}</dt><dd>${esc(m.position)}</dd></div>` : ''}
        </dl>
        ${scheduleControls(A, L)}
      </div>
    </section>`;
  }
  /* balances are as of the payslip: worth saying once it is a few weeks old */
  const isoOf = (t) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; // local date, never UTC
  const todayIso = () => isoOf(new Date());
  const stale = (A) => {
    const d = A.meta.payDate;
    if (!d) return false;
    const t = new Date();
    t.setDate(t.getDate() - 14);
    return d < isoOf(t);
  };
  /* which rules a payslip is held to: those in force on its pay date (on the card, only for an earlier year) */
  function asOf(A, L, onlyPast) {
    const d = A.meta.rulesDate;
    if (!d || !A.gov || A.province !== 'QC' || (onlyPast && +d.slice(0, 4) >= new Date().getFullYear())) return '';
    return `<p class="asof">${I.tYear}<span>${esc(L.s.rulesAsOf(L.date(d)))}</span></p>`;
  }
  // Keep the outcome distinct from urgency. An estimate that differs from
  // the printed tax warrants a review, not an assertion of a payroll error.
  function checkLabel(c, L) {
    const fr = L.lang === 'fr';
    switch (c.outcome) {
      case 'unavailable':
        return fr ? 'Non vérifié' : 'Unavailable';
      case 'different':
        return fr ? 'Écart' : 'Difference';
      case 'estimate':
        return fr ? 'Estimation conforme' : 'Estimate matches';
      case 'close':
        return fr ? 'Approximatif' : 'Approximate';
      default:
        return L.s.st[c.status];
    }
  }
  function reviewSummary(A, L) {
    const { headline, summary, attention, complete } = PD.checkVerdict(A, L);
    const flag = attention.slice(0, 2);
    return `<section class="review ${complete ? 'clear' : 'chk has-warn'}" id="c-checks" aria-labelledby="chk-h">
      <div class="chk-t"><h2 id="chk-h">${complete ? I.check : I.alert}${esc(headline)}</h2><p>${esc(summary)}</p>${asOf(A, L, true)}
      ${flag.length ? `<ul class="chk-l">${flag.map((c) => `<li class="${c.status}"><span>${esc(val(c.title, L))}</span><small>${esc(checkLabel(c, L))}</small></li>`).join('')}</ul>` : ''}
      <button class="link" data-go="checks">${esc(L.s.seeChecks)}${I.chev}</button></div>
    </section>`;
  }
  function whereCard(A, L) {
    const s = L.s,
      S = A.summary,
      g = S.gross;
    const parts = A.split.filter((x) => x.amount > 0);
    // A partial or negative split can't safely be charted as a whole pay.
    const consistent =
      S.net != null &&
      g > 0 &&
      A.split.every((x) => x.amount != null && x.amount >= 0) &&
      parts.length &&
      Math.abs(sum(parts.map((x) => x.amount)) - g) <= 0.02;
    const withheld = S.net == null || g == null ? null : r2(g - S.net);
    return `<section class="card where" id="p-where" aria-labelledby="where-h">
      <h2 id="where-h">${esc(s.breakdown)}</h2>
        <div class="eq"><div><span>${esc(s.gross)}</span><b>${esc(L.money(S.gross))}</b></div><i aria-hidden="true">−</i><div><span>${esc(s.withheld)}</span><b>${esc(L.money(withheld))}</b></div><i aria-hidden="true">=</i><div class="n"><span>${esc(s.net)}</span><b>${esc(L.money(S.net))}</b></div></div>
      ${
        consistent
          ? `<div class="where-b"><div class="waffle" aria-hidden="true">${parts.map((x) => `<i class="c-${x.id}" data-c="${x.id}" style="flex-grow:${x.amount}"></i>`).join('')}</div>
        ${splitLegend(parts, g, L, { hover: true, balance: true })}</div>`
          : ''
      }
    </section>`;
  }
  // Avoid combining an unreadable contribution with a known amount as if it were zero.
  function pensionTotals(A) {
    const employee = A.deductions.filter((d) => d.kind === 'pension');
    const employer = A.employer.filter((d) => d.kind === 'erPension');
    if (!employee.length || !employer.length) return null;
    const rows = [...employee, ...employer];
    if (rows.some((x) => x.amount == null || x.ytd == null)) return null;
    return { employee: sum(employee.map((x) => x.amount)), employer: sum(employer.map((x) => x.amount)), ytd: sum(rows.map((x) => x.ytd)) };
  }
  /* most specific to this pay first: back pay, overtime, holiday pay, a higher rate, then yearly and general facts */
  function insights(A, L) {
    const s = L.s,
      out = [],
      curE = A.earnings.filter((e) => e.current);
    const retro = curE.filter((e) => e.retro);
    if (retro.length)
      out.push({
        tone: 'info',
        icon: I.undo,
        title: s.ins.retroT,
        text: s.ins.retro(L.range(retro[0].dates.from, retro[0].dates.to), L.money(sum(retro.map((e) => e.amount)))),
        go: 'pay:c-earnings',
      });
    const ot = curE.filter((e) => !e.retro && e.cat === 'overtime' && e.amount);
    const multipliers = [...new Set(ot.map((e) => e.mult))];
    if (ot.length)
      out.push({
        tone: 'neutral',
        icon: I.clock,
        title: s.ins.otT(L.num(sum(ot.map((e) => e.hours)))),
        text:
          multipliers.length === 1 && multipliers[0]
            ? s.ins.ot(L.money(sum(ot.map((e) => e.amount))), L.num(ot[0].mult))
            : multipliers
                .map((mult) => {
                  const part = ot.filter((e) => e.mult === mult);
                  const amount = L.money(sum(part.map((e) => e.amount)));
                  return mult ? `${L.h(sum(part.map((e) => e.hours)))} × ${L.num(mult)} · ${amount}` : amount;
                })
                .join(' / '),
        go: 'pay:c-earnings',
      });
    const hol = curE.filter((e) => e.cat === 'holiday' && e.hours);
    if (hol.length)
      out.push({
        tone: 'neutral',
        icon: I.sun,
        title: s.ins.holidayT(L.num(sum(hol.map((e) => e.hours)))),
        text: s.ins.holiday,
        go: 'pay:c-earnings',
      });
    const higher = (A.rateMatches || []).filter((r) => r.hit && A.mainRate && r.rate > A.mainRate + 0.004);
    if (higher.length)
      out.push({
        tone: 'neutral',
        icon: I.trend,
        title: s.ins.higherT(L.num(higher[0].hours)),
        text:
          PD.agText(A.agreement, L.lang, 'insHigher', { rate: L.rate(higher[0].rate), cls: higher[0].hit.cls, lv: higher[0].hit.level }) ||
          s.ins.higher(L.rate(higher[0].rate), higher[0].hit.cls, higher[0].hit.level),
        go: 'pay:c-earnings',
      });
    const P = A.projections || {};
    const hit = ['ei', 'qpp', 'qpip', 'qpp2'].find((k) => P[k] && P[k].reached);
    const soon = ['ei', 'qpp', 'qpip', 'qpp2'].filter((k) => P[k] && P[k].thisYear).sort((a, b) => P[a].date.localeCompare(P[b].date))[0];
    if (hit) out.push({ tone: 'good', icon: I.trend, title: s.ins.maxHitT(SHORT[L.lang][hit]), text: s.ins.maxHit, go: 'year' });
    else if (soon)
      out.push({
        tone: 'good',
        icon: I.trend,
        title: s.ins.maxSoonT(SHORT[L.lang][soon], L.dateS(P[soon].date)),
        text: s.ins.maxSoon(L.money(P[soon].perPay)),
        go: 'year',
      });
    const pension = pensionTotals(A);
    if (pension?.employee)
      out.push({
        tone: 'neutral',
        icon: I.piggy,
        title: s.ins.pensionT(L.money(pension.employee + pension.employer)),
        text: s.ins.pension(L.money(pension.employee), L.money(pension.employer), L.money(pension.ytd)),
        go: PD.Ask.deductionTarget(A, 'pension'),
      });
    const main = (A.rateMatches || []).find((r) => r.hit && r.rate === A.mainRate);
    if (main && A.agreement && PD.scaleFor(A.agreement, A.meta.periodStart || A.meta.payDate))
      out.push({
        tone: 'neutral',
        icon: I.grid,
        title: s.ins.rateT(L.rate(main.rate), main.hit.cls, main.hit.level),
        text: s.ins.rate(L.date(PD.scaleFor(A.agreement, A.meta.periodStart || A.meta.payDate).from)),
        go: 'guide:agreement',
      });
    const it = A.split.find((x) => x.id === 'incomeTax');
    if (it && it.amount && A.summary.gross)
      out.push({
        tone: 'neutral',
        icon: I.pct,
        title: s.ins.taxT(L.pct((it.amount / A.summary.gross) * 100, 0)),
        text: s.ins.tax,
        go: 'pay:c-taxes',
      });
    return out.slice(0, 4);
  }
  function insightsBlock(A, L) {
    const list = insights(A, L);
    if (!list.length) return '';
    return `<section class="card ins" aria-labelledby="ins-h"><h2 id="ins-h">${esc(L.s.insTitle)}</h2>${list.map((x, i) => fold('ins-' + i, `<i class="ii t-${x.tone}">${x.icon}</i>${esc(x.title)}`, '', `<p>${esc(x.text)}</p>${x.go ? `<button class="link" data-go="${x.go}">${esc(L.s.seeMore)}${I.chev}</button>` : ''}`)).join('')}</section>`;
  }
  /* time off left: sick days (allowance minus what Workday shows as used), banked hours, vacation */
  function timeOffCard(A, L) {
    const T = A.timeOff,
      s = L.s,
      t = s.toff;
    if (!T) return '';
    const tiles = [];
    if (T.sick) {
      const d = T.sick.hoursPerDay,
        sub = T.sick.of ? t.daysOf(L.num(Math.round((T.sick.left / d) * 10) / 10), L.num(T.sick.of / d)) : t.workday;
      tiles.push(
        `<div class="tof"><span class="tof-l">${esc(t.sick)}</span><b class="tof-v">${esc(L.h(T.sick.left))}</b><small>${esc(sub)}</small>${T.sick.of ? meter((T.sick.left / T.sick.of) * 100, 'm-good') : ''}</div>`,
      );
    }
    if (T.bank)
      tiles.push(
        `<div class="tof"><span class="tof-l">${esc(t.bank)}</span><b class="tof-v">${esc(L.h(T.bank.left))}</b><small>${esc(t.bankSub)}</small></div>`,
      );
    if (T.vacation) {
      const v = T.vacation;
      tiles.push(
        `<div class="tof"><span class="tof-l">${esc(t.vacation)}</span><b class="tof-v">${esc(v.likelyDollars ? L.money(v.balance) : L.num(v.balance))}</b><small>${esc(v.hours != null ? t.vacHours(L.num(Math.round(v.hours * 10) / 10)) : t.vacUnknown)}</small></div>`,
      );
    }
    if (T.floating)
      tiles.push(`<div class="tof"><span class="tof-l">${esc(t.floating)}</span><b class="tof-v">${esc(L.h(T.floating.left))}</b></div>`);
    const notes = [];
    if (T.sick && T.sick.of && A.agreement)
      notes.push(PD.agText(A.agreement, L.lang, 'sickLeft', { days: L.num(T.sick.of / T.sick.hoursPerDay), hours: L.num(T.sick.of) }));
    if (T.vacation && T.vacation.likelyDollars && !T.vacation.dollars) notes.push(t.vacUnit);
    return `<section class="card toff" id="p-toff" aria-labelledby="toff-h">
      <div class="card-h"><h2 id="toff-h">${esc(t.title)}</h2></div>
      ${stale(A) ? `<p class="asof">${I.tYear}<span>${esc(t.asOf(L.date(A.meta.payDate)))}</span></p>` : ''}
      <div class="tof-g">${tiles.join('')}</div>
      ${notes
        .filter(Boolean)
        .map((n) => `<p class="tof-n">${esc(n)}</p>`)
        .join('')}
      <button class="link" data-go="year:y-off">${esc(t.details)}${I.chev}</button>
    </section>`;
  }

  /* ---------- pay ---------- */
  function earningName(e, L) {
    return e.cat === 'overtime' ? `${L.kind('overtime')} ×${L.num(e.mult || 1.5)}` : L.kind(e.cat);
  }
  function earningChips(e, A, L) {
    const s = L.s,
      out = [];
    if (e.retro && e.dates) out.push(chip(s.retroChip(L.dateS(e.dates.from), L.dateS(e.dates.to)), 'info'));
    if (e.scaleHit) out.push(chip(s.classLevel(e.scaleHit.cls, e.scaleHit.level), 'ok', I.check));
    if ((e.cat === 'evening' || e.cat === 'night') && A.agreement && e.rate && Math.abs(A.agreement.shiftPremium[e.cat] - e.rate) < 0.005)
      out.push(chip(PD.agText(A.agreement, L.lang, 'shiftRef') || L.kind(e.cat), 'ok', I.check));
    return out.join('');
  }
  /* Shift premiums (evening, night) are the same for every class and level, so lines split by department or job
     add nothing: they are shown as one total per rate. Back pay for an earlier period stays on its own line. */
  const SHIFT = ['evening', 'night'];
  function mergePremiums(rows, byCat = false) {
    const out = [];
    for (const e of rows) {
      if (!SHIFT.includes(e.cat) || e.retro) {
        out.push(e);
        continue;
      }
      const m = out.find((x) => x.merged && x.cat === e.cat && (byCat || x.rate === e.rate));
      if (!m) {
        out.push({ ...e, merged: 1, descs: [e.desc] });
        continue;
      }
      m.merged++;
      m.hours = r2((m.hours || 0) + (e.hours || 0));
      m.amount = r2((m.amount || 0) + (e.amount || 0));
      m.ytdHours = r2((m.ytdHours || 0) + (e.ytdHours || 0));
      m.ytd = r2((m.ytd || 0) + (e.ytd || 0));
      if (!m.descs.includes(e.desc)) m.descs.push(e.desc);
      if (m.rate !== e.rate) m.rate = null;
    }
    out.forEach((x) => x.descs && (x.desc = x.descs.join(', ')));
    return out;
  }
  function earningsCard(A, L) {
    const s = L.s;
    const cur = A.earnings.filter((e) => e.current);
    const order = [
      'regular',
      'overtime',
      'evening',
      'night',
      'premium',
      'holiday',
      'vacation',
      'sick',
      'bereavement',
      'vacationBank',
      'award',
      'retro',
      'misc',
      'other',
      'unpaid',
    ];
    const groups = order.map((c) => [c, cur.filter((e) => e.cat === c)]).filter(([, r]) => r.length);
    const calcOf = (e) => (e.hours && e.rate ? `${L.h(e.hours)} × ${L.rate(e.rate)}` : e.dates ? L.range(e.dates.from, e.dates.to) : '');
    const body = groups
      .map(([c, rows]) => {
        const h = sum(rows.filter((e) => !e.retro).map((e) => e.hours)),
          a = rows.some((e) => e.amount == null && e.hours && e.rate) ? null : sum(rows.map((e) => e.amount));
        const lines = SHIFT.includes(c) ? mergePremiums(rows) : rows;
        // a shift premium at one rate for the week: the header is the total, with the payslip's label, hours × rate and the check
        const one = SHIFT.includes(c) && lines.length === 1 && lines[0].merged ? lines[0] : null;
        const inHead = one
          ? `<div class="li-o"><span class="o">${esc(one.desc)}</span><span class="c">${esc(calcOf(one))}</span></div>${earningChips(one, A, L) ? `<div class="chips">${earningChips(one, A, L)}</div>` : ''}`
          : '';
        return `<div class="grp${one ? ' one' : ''}" data-cat="${c}"><div class="grp-h"><div><h3>${esc(L.kind(c))}</h3><p>${esc(L.expl(c))}</p>${inHead}</div><div class="grp-a">${h ? `<span>${esc(L.h(h))}</span>` : ''}<b>${esc(L.money(a))}</b></div></div>
        ${one ? '' : lines.map((e) => li({ name: e.desc, calc: calcOf(e), amt: L.money(e.amount), chips: earningChips(e, A, L), cls: 'sm' })).join('')}</div>`;
      })
      .join('');
    const past = mergePremiums(
      A.earnings.filter((e) => !e.current),
      true,
    );
    const pastT = past.length
      ? `<details class="more"><summary>${I.chev}${esc(s.earlierThisYear(past.length))}</summary><div class="lis">${past.map((e) => li({ name: earningName(e, L), orig: e.desc, amt: L.money(e.ytd), sub: e.ytdHours ? L.h(e.ytdHours) : '', cls: 'sm' })).join('')}</div></details>`
      : '';
    const trunc = A.truncated.length ? `<p class="note">${esc(s.truncNote(A.truncated.map((t) => `“${t}”`).join(', ')))}</p>` : '';
    // per hour, and whether the shift premium covers the hours worked
    const S = A.summary,
      tot = A.hoursPaid;
    const prem = A.checks.find((c) => c.id === 'premHours');
    const premKind = cur.some((e) => e.cat === 'night') ? L.kind('night') : L.kind('evening');
    const perHour =
      tot && !cur.some((e) => e.retro)
        ? `${prem && A.premiumHours ? `<p class="prem ${prem.status}">${prem.status === 'ok' ? I.check : I.info}<span>${esc(s.premOn(premKind, L.num(A.premiumHours), L.num(A.hoursWorked)))}</span></p>` : ''}
      <div class="minis"><div><span>${esc(s.avgHourly)}</span><b>${esc(L.money(S.gross / tot))}</b><small>${esc(s.avgHourlySub)}</small></div><div><span>${esc(s.takeHomeHourly)}</span><b>${esc(L.money(S.net == null ? null : S.net / tot))}</b><small>${esc(s.takeHomeSub)}</small></div></div>`
        : '';
    return fold(
      'c-earnings',
      esc(s.h.earnings),
      esc(L.money(S.gross)),
      `<div class="lis">${body}</div>
      <div class="tot"><span>${esc(s.grossPay)}</span><span class="th">${tot ? esc(L.h(tot)) : ''}</span><b>${esc(L.money(S.gross))}</b></div>${A.retroHours ? `<p class="note">${esc(s.priorHours(L.h(A.retroHours), L.money(A.retroAmount)))}</p>` : ''}${perHour}${trunc}${pastT}`,
    );
  }
  function taxesCard(A, L) {
    const s = L.s;
    const rows = A.taxes
      .slice()
      .sort(taxSort)
      .map((t) => {
        const c =
          A.checks.find((x) => x.id === t.kind) || A.checks.find((x) => x.id === 'missing-' + t.kind || x.id === 'skipped-' + t.kind);
        const label = c && c.outcome === 'verified' ? s.matchesFormula : c && checkLabel(c, L);
        const expected = c?.outcome === 'different' && t.expected != null ? ` · ${s.expected} ${L.money(t.expected)}` : '';
        const chips = c ? chip(label + expected, c.status === 'okish' ? 'info' : c.status, stIcon(c.status)) : '';
        const extra =
          t.annualMax && t.maxPct != null
            ? `<div class="mx">${meter(t.maxPct * 100, 'm-gov')}<span>${esc(t.excess ? s.aboveMax(L.money(t.excess)) : t.maxReached ? s.maxReached : s.ofMax(L.pct(t.maxPct * 100, 0), L.money(t.annualMax)))}</span></div>`
            : '';
        return li({
          name: L.kind(t.kind),
          orig: t.desc,
          expl: L.expl(t.kind),
          amt: L.money(t.amount),
          sub: t.pctOfGross != null ? `${L.pct(t.pctOfGross * 100)} ${s.pctOfGross}` : '',
          chips,
          extra,
        });
      })
      .join('');
    return fold('c-taxes', esc(s.h.taxes), esc(L.money(A.summary.taxes)), `<div class="lis">${rows}</div>`);
  }
  function dedCards(A, L) {
    const s = L.s;
    const cards = A.dedGroups
      .slice()
      .sort((a, b) => (b.pretax ? 1 : 0) - (a.pretax ? 1 : 0))
      .map((g, i) =>
        fold(
          'c-ded' + i,
          esc(g.pretax ? s.h.preTax : s.h.postTax),
          esc(L.money(g.rows.every((d) => d.amount != null) ? g.sum : null)),
          `<p class="card-i">${esc(g.title)}</p><div class="lis">${g.rows.map((d, j) => li({ id: `c-ded${i}-row${j}`, name: L.kind(dk(d.kind)), orig: d.desc, expl: L.expl(dk(d.kind)), amt: L.money(d.amount), sub: d.amount === 0 ? s.nothingThisPay : '' })).join('')}</div>`,
        ),
      );
    return cards.join('');
  }
  function employerCard(A, L) {
    const s = L.s;
    if (!A.employer.length) return '';
    const pension = pensionTotals(A);
    const note = pension
      ? `<p class="note">${esc(s.pensionTotal(L.money(pension.employee + pension.employer), L.money(pension.ytd)))}</p>`
      : '';
    return fold(
      'c-employer',
      esc(s.h.employer),
      '',
      `<p class="card-i">${esc(s.erIntro)}</p><div class="lis">${A.employer.map((e) => li({ name: L.kind(e.kind), orig: e.desc, expl: L.expl(e.kind), amt: L.money(e.amount) })).join('')}</div>${note}`,
    );
  }
  function taxableCard(A, L) {
    const s = L.s;
    if (!A.recon) return '';
    const rc = (j, title) => {
      const R = A.recon[j];
      if (R.workday == null) return '';
      const ok = Math.abs(R.result - R.workday) < 0.02;
      return `<div class="rcpt"><h3>${esc(title)}</h3>${R.steps.map(([k, v]) => `<div class="ln"><span>${esc(s.step[k])}</span><span class="num">${v < 0 ? '−' : k === 'gross' ? '' : '+'}${esc(L.money(Math.abs(v)))}</span></div>`).join('')}
        <div class="ln res"><span>${esc(s.equalsTaxable)}</span><span class="num">${esc(L.money(R.result))}</span></div>
        <div class="wd ${ok ? 'ok' : 'warn'}">${ok ? I.check : I.warn}<span>${esc(s.workdaySays)}${L.lang === 'fr' ? ' :' : ':'} ${esc(L.money(R.workday))}</span></div></div>`;
    };
    const q = A.taxes.find((t) => t.kind === 'qpp');
    const notes = [];
    if (q && A.recon.enhDed && A.gov) notes.push(s.qppEnhNote(L.money(q.amount), L.money(A.recon.enhDed), L.pct(A.gov.qpp.rate * 100, 1)));
    if (A.recon.fed.steps.some(([k]) => k === 'union')) notes.push(s.unionFedNote);
    let claims = '';
    if (A.claims.fed != null) {
      const ci = A.claimInfo || {};
      claims = `<h3 class="sub">${esc(s.claimsTitle)}</h3><div class="claims"><div class="cl-h"><span></span><span>${esc(s.federal)}</span><span>${esc(s.quebec)}</span></div>${A.withholding.map((w) => `<div class="cl"><span>${esc(PD.plainLabel(w.label, L.lang))}</span><span class="num">${esc(L.money(w.federal))}</span><span class="num">${esc(L.money(w.provincial))}</span></div>`).join('')}</div>
        <p class="note">${esc(ci.fedIsBasic && ci.provIsBasic ? s.claimBasic : s.claimOther)}</p>`;
    }
    return fold(
      'c-taxable',
      esc(s.h.taxable),
      '',
      `<p class="card-i">${esc(s.taxableIntro)}</p><div class="two in">${rc('fed', s.federal)}${rc('prov', s.quebec)}</div>${notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}${claims}`,
    );
  }
  // A direct disclosure for each calculation keeps totals in view.
  function vPay(A, L) {
    const top = `<div class="ov">${stub(A, L)}${whereCard(A, L)}${payDetails(A, L)}</div>`;
    const rows = earningsCard(A, L) + taxesCard(A, L) + dedCards(A, L) + employerCard(A, L) + taxableCard(A, L);
    const more = timeOffCard(A, L) + insightsBlock(A, L);
    return (
      top +
      `<div class="pay-more${more ? '' : ' single'}">
      <section class="card pay-lines" aria-labelledby="lines-h"><h2 id="lines-h">${esc(L.s.lineDetails)}</h2>${rows}</section>
      ${more ? `<div class="pay-support">${more}</div>` : ''}</div>`
    );
  }

  /* ---------- checks ---------- */
  function vChecks(A, L) {
    const s = L.s,
      fr = L.lang === 'fr',
      st = A.checkStats;
    const { headline, summary, complete, attention } = PD.checkVerdict(A, L);
    const back = `<button class="link check-back" data-go="pay">${I.arrow}${fr ? 'Retour à la paie' : 'Back to pay'}</button>`;
    // Use the same priority as Pay and Ask across all categories. Each result is shown once.
    const list = (rows) =>
      `<ul class="checks">${rows
        .map((c) => {
          const group = c.status === 'ok' ? '' : ` (${esc(s.grp[c.group])})`;
          return `<li class="${c.status}"><span class="ic" aria-hidden="true">${stIcon(c.status)}</span>
          <div><div class="ttl"><b>${esc(val(c.title, L))}</b><span class="st">${esc(checkLabel(c, L))}${group}</span></div>
          <p>${esc(val(c.detail, L))}</p></div></li>`;
        })
        .join('')}</ul>`;
    const actions = [];
    const r = rec();
    if (!state.printing && r?.bytes && !complete) {
      const confirm = !A.meta.payDate ? r.datePages && s.chooseDates : A.meta.frequencyUncertain && s.confirmSchedule;
      if (confirm) actions.push(`<button class="link" data-go="pay:pay-options">${esc(confirm)}${I.chev}</button>`);
      actions.push(
        `<button class="link" data-go="guide:original">${fr ? 'Comparer avec le PDF original' : 'Compare with the original PDF'}${I.chev}</button>`,
      );
    }
    const status = complete ? 'ok' : st.different ? 'warn' : 'info';
    const head = `<section class="card check-verdict ${status}" aria-labelledby="cs-h">
      <h2 id="cs-h"><span class="ic" aria-hidden="true">${stIcon(status)}</span>${esc(headline)}</h2>
      ${summary ? `<p class="check-counts">${esc(summary)}</p>` : ''}${asOf(A, L, false)}
      ${actions.length ? `<div class="check-actions">${actions.join('')}</div>` : ''}
      ${attention.length ? list(attention) : ''}</section>`;
    const lists = st.ok
      ? `<section class="check-matches" aria-labelledby="k-matches"><h2 id="k-matches">${fr ? 'Résultats concordants' : 'Matching results'} <span>${st.ok}/${st.total}</span></h2>
          ${checkGroups(A)
            .map(([g, rows]) => {
              const matches = rows.filter((c) => c.status === 'ok');
              return matches.length ? fold('k-' + g, esc(s.grp[g]), `${matches.length}/${rows.length}`, list(matches)) : '';
            })
            .join('')}</section>`
      : '';
    const report = card(
      'k-report',
      s.report.h,
      `<p class="lead">${esc(s.report.lead)}</p><button class="btn soft" data-act="report">${I.copy}<span>${esc(s.report.btn)}</span></button>`,
    );
    return back + head + lists + report;
  }

  // Only fixed application text and counts go to the clipboard. Overtime check IDs can include
  // the full payslip label, including words, so removing numbers alone would not protect it.
  function reportText(A, L) {
    const s = L.s.report,
      labels = L.s.payNav;
    const counts = [
      [labels.earnings, A.earnings.filter((x) => x.cat === 'other').length],
      [labels.ded, A.deductions.filter((x) => x.kind === 'other').length],
      [labels.employer, A.employer.filter((x) => x.kind === 'erOther').length],
      [labels.taxes, A.taxes.filter((x) => x.kind === 'otherTax').length],
    ]
      .filter(([, n]) => n)
      .map(([label, n]) => `${label}: ${n}`);
    const checks = A.checks.map(({ group, id, status }) => {
      const code = ['taxable-fed', 'taxable-prov'].includes(id) ? id : id.split('-')[0];
      return `${group}/${code}: ${status}`;
    });
    return [
      s.title,
      `${s.version}: ${(BUILD.built || '') + ' ' + (BUILD.target || '')}`.trim(),
      `${s.lang}: ${L.lang}`,
      `${s.freq}: ${A.meta.frequencyUncertain || !A.meta.payDate ? '—' : A.meta.Pyear || A.meta.P}`,
      `${s.agreement}: ${A.agreement ? s.yes : s.no}`,
      '',
      s.checks,
      ...checks,
      '',
      s.unknown,
      ...(counts.length ? counts : [s.none]),
    ].join('\n');
  }

  // Comparisons belong only to the selected payslip. A form is never kept as a file,
  // attached to the assistant, printed or included in the support report.
  const taxForms = new WeakMap();
  // Each picker operation owns one token. Removal or a selection change invalidates that
  // token even if the user returns to the same record before PDF.js finishes.
  let readingForms = null;
  function cancelFormRead() {
    if (!readingForms) return;
    clearTimeout(readingForms.timer);
    const status = $('#toast');
    if (status.textContent === readingForms.label) status.className = 'toast';
    readingForms = null;
  }
  async function compareForms(files) {
    const r = rec();
    if (!files.length || readingForms || !r || r.sample || r.A.meta.year !== 2025) return;
    const s = makeL(state.lang).s.compareForms;
    const job = { record: r, analysis: r.A, label: s.reading };
    readingForms = job;
    const current = () => readingForms === job && rec() === r && r.A === job.analysis && state.view === 'year';
    const issue = (key) => {
      if (current()) showAlert(s.error, s[key]);
    };
    const status = $('#toast');
    clearTimeout(toast.h);
    status.className = 'toast';
    job.timer = setTimeout(() => current() && toast(s.reading), 400);
    try {
      if (files.length > 2) return issue('duplicate');
      const forms = {};
      const pdfjs = await loadPdfjs();
      for (const file of files) {
        if (!current()) return;
        if (!isPdf(file)) return issue('layout');
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!current()) return;
        const { pages, doc } = await PD.extractPages(pdfjs, bytes);
        let result;
        try {
          if (!current()) return;
          result = PD.readTaxForm(pages, r.A.meta);
          if (result.needsConfirmation) {
            const title = result.type === 't4' ? 'T4' : PD.STR[state.lang].rl1;
            if (!window.confirm(s.confirmEmployer(title)) || !current()) return;
            result = PD.readTaxForm(pages, r.A.meta, { confirmedSuffix: true });
          }
        } finally {
          await doc.loadingTask.destroy();
        }
        if (result.error) return issue(result.error);
        if (forms[result.type]) return issue('duplicate');
        forms[result.type] = result.boxes;
      }
      if (!current()) return;
      taxForms.set(r.A, { ...taxForms.get(r.A), ...forms });
      refreshForms();
    } catch {
      issue('layout');
    } finally {
      if (readingForms === job) cancelFormRead();
    }
  }
  function refreshForms() {
    render();
    const el = $('#y-slips');
    if (el) {
      jumpTo('y-slips');
      el.querySelector('[data-act="tax-open"]')?.focus({ preventScroll: true });
    }
  }
  function taxComparison(title, estimates, boxes, L) {
    const s = L.s.compareForms;
    const rows = PD.taxRows(estimates, boxes);
    const count = rows.filter((r) => r.difference != null).length;
    const cells = rows
      .map(({ box, kind, estimate, actual, difference, supported }) => {
        let delta;
        if (!supported) delta = s.unsupported;
        else if (estimate == null) delta = s.formOnly;
        else if (actual == null) delta = s.payslipOnly;
        else delta = difference === 0 ? s.match : (difference > 0 ? '+' : '') + L.money(difference);
        return `<tr><th scope="row"><span class="bn">${esc(box)}</span> ${esc(L.s.slipName[kind] || kind)}</th>
        <td>${esc(L.money(estimate))}</td><td>${esc(L.money(actual))}</td><td>${esc(delta)}</td></tr>`;
      })
      .join('');
    return `<div class="slip compared"><div class="slip-h"><b>${esc(title)}</b><span>${esc(s.read(count))}</span></div>
      <table aria-label="${esc(title)}"><thead><tr><th class="sr" scope="col">${esc(L.s.box)}</th>${[s.estimate, s.actual, s.diff].map((v) => `<th scope="col">${esc(v)}</th>`).join('')}</tr></thead>
        <tbody>${cells}</tbody></table></div>`;
  }

  /* ---------- year ---------- */
  function vYear(A, L) {
    const s = L.s,
      S = A.summary,
      g = S.grossYtd;
    const withheld = g == null || S.netYtd == null ? null : r2(g - S.netYtd);
    const date = L.date(A.meta.payDate);
    const canSplit = withheld != null && g > 0 && S.netYtd >= 0 && withheld >= 0;
    const annual = (label, amount, color) =>
      `<div><dt>${color && canSplit ? `<i class="sw ${color}" aria-hidden="true"></i>` : ''}${esc(label)}</dt>
        <dd>${esc(L.money(amount))}${color && canSplit ? `<small>${esc(pct0(L, (amount / g) * 100))} ${esc(s.pctOfGross)}</small>` : ''}</dd></div>`;
    const overview = `<section class="year-overview" aria-labelledby="y-title">
        <div class="year-title"><h2 id="y-title">${esc(s.ytd)}</h2><span>${esc(A.meta.payDate ? date : s.unconfirmed)}</span></div>
        <dl>${annual(s.netPay, S.netYtd, 'c-net')}${annual(s.withheld, withheld, 'gr')}${annual(s.grossPay, g)}</dl>
        ${canSplit ? `<div class="year-ratio" aria-hidden="true"><span style="width:${(S.netYtd / g) * 100}%"></span></div>` : ''}
      </section>`;

    // Only draw a proportional split when the lines actually account for the total.
    const parts = A.splitYtd.filter((x) => x.amount !== 0);
    const balanced = canSplit && A.splitYtd.every((x) => x.amount != null && x.amount >= 0) && sum(parts.map((x) => x.amount)) === g;
    const split =
      withheld != null && parts.length
        ? fold(
            'y-split',
            esc(s.h.ytdSplit),
            '',
            `<p class="card-i">${esc(A.meta.payDate ? s.ytdIntro(date) : s.unconfirmed)}</p>` +
              (balanced
                ? `<div class="segbar" aria-hidden="true">${parts.map((x) => `<span class="c-${x.id}" style="flex:${x.amount}"></span>`).join('')}</div>
                   ${splitLegend(parts, g, L)}`
                : `<div class="lis">${parts.map((x) => li({ name: s.split[x.id], amt: L.money(x.amount) })).join('')}</div>`),
          )
        : '';
    const mx = A.taxes.filter((t) => t.annualMax).sort(taxSort);
    const P = A.projections || {};
    const maxes = mx.length
      ? fold(
          'y-max',
          esc(s.h.maxes),
          '',
          `<p class="card-i">${esc(s.maxIntro)}</p><div class="maxes">${mx
            .map((t) => {
              const p = P[t.kind];
              const txt = t.excess
                ? s.aboveMax(L.money(t.excess))
                : t.maxReached
                  ? s.projHit
                  : p && p.thisYear
                    ? s.projSoon(L.dateS(p.date), L.money(p.perPay))
                    : p
                      ? s.projLater
                      : '';
              return `<div class="mxr"><div class="mxr-h"><b>${esc(L.kind(t.kind))}</b><span>${esc(s.paidOfMax(L.money(t.ytd), L.money(t.annualMax)))}</span></div>${meter(t.maxPct * 100, t.maxReached ? 'm-good' : 'm-gov')}${txt ? `<p>${esc(txt)}</p>` : ''}</div>`;
            })
            .join('')}</div>`,
          mx.some((t) => t.excess),
        )
      : '';
    const order = ['regular', 'overtime', 'premiums', 'holiday', 'vacation', 'sick', 'other'];
    const cats = order.filter((c) => A.ytdByCat[c] && A.ytdByCat[c].amount);
    const top = Math.max(...cats.map((c) => A.ytdByCat[c].amount), 1);
    const byType = cats.length
      ? fold(
          'y-type',
          esc(s.h.byType),
          '',
          `<div class="hbars">${cats
            .map((c) => {
              const x = A.ytdByCat[c];
              return `<div class="hb"><span class="hb-l">${esc(s.cat[c])}${x.hours ? `<small>${esc(L.h(x.hours))}</small>` : ''}</span><span class="hb-t"><i style="width:${Math.max(0, (x.amount / top) * 100).toFixed(1)}%"></i></span><span class="hb-v">${esc(L.money(x.amount))}${g > 0 ? `<small>${esc(pct0(L, (x.amount / g) * 100))}</small>` : ''}</span></div>`;
            })
            .join('')}</div>`,
        )
      : '';
    const slipBox = (title, sub, rows) =>
      `<div class="slip"><div class="slip-h"><b>${esc(title)}</b><span>${esc(sub)}</span></div><div class="boxes">${rows.map(([b, k, v]) => `<div class="bx"><span class="bn">${esc(b)}</span><span class="bl">${esc(s.slipName[k] || k)}</span><span class="bv">${esc(L.money(v))}</span></div>`).join('')}</div></div>`;
    const c = s.compareForms,
      forms = state.printing ? null : taxForms.get(A);
    const controls =
      A.meta.year === 2025 && !state.demo && !state.printing
        ? `<div class="form-tools"><button class="btn soft" data-act="tax-open">${I.upload}<span>${esc(forms ? c.add : c.open)}</span></button>
          ${forms ? `<button class="link" data-act="tax-remove">${esc(c.remove)}</button>` : ''}</div>
          <p class="note form-note">${esc(forms ? c.lead : c.help)}</p>`
        : '';
    const section = (type, title, sub) =>
      forms?.[type] ? taxComparison(title, A.slips[type], forms[type], L) : slipBox(title, sub, A.slips[type]);
    // Keep form import and removal in sight even when the list of estimates is collapsed.
    let slips = '';
    if (A.slips && (controls || A.slips.t4.length || A.slips.rl1.length)) {
      const boxes = fold(
        controls ? 'y-boxes' : 'y-slips',
        esc(forms ? s.yearNav.slips : s.h.slips),
        '',
        `<p class="card-i">${esc(s.slipsIntro(date))}</p>
           <div class="two in">${section('t4', 'T4', s.t4Sub)}${section('rl1', s.rl1, s.rl1Sub)}</div>
           <ul class="tips">${s.slipTips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`,
        !!forms,
      );
      slips = controls ? `<div id="y-slips"><div class="year-import">${controls}</div>${boxes}</div>` : boxes;
    }
    let toff = '';
    if (A.vacation.length || A.absences.length) {
      const vac = A.vacation.length
        ? `<h3 class="sub">${esc(s.vacationTitle)}</h3><div class="tiles sm">${A.vacation.map((v) => `<div><span>${esc(PD.plainLabel(v.label, L.lang))}</span><b>${esc(L.num(v.value))}</b>${L.lang === 'fr' ? '' : `<small>${esc(v.label)}</small>`}</div>`).join('')}</div><p class="note">${esc(A.agreement ? PD.agText(A.agreement, L.lang, 'vacNote') : s.vacNoteGeneric)}</p>`
        : '';
      const plan = (a) => {
        const name = PD.plainLabel(a.desc, L.lang);
        return `<div class="year-plan"><div><b>${esc(name)}</b>${name === a.desc ? '' : `<small>${esc(a.desc)}</small>`}</div>
            <dl>
              <div><dt>${esc(s.accrued)}</dt><dd>${esc(L.num(a.accrued))}</dd></div>
              <div><dt>${esc(s.used)}</dt><dd>${esc(L.num(a.reduced))}</dd></div>
              <div><dt>${esc(s.available)}</dt><dd class="${a.available < 0 ? 'neg' : ''}">${esc(L.num(a.available))}</dd></div>
            </dl></div>${a.available < 0 ? `<p class="note">${esc(s.negBank(L.num(a.available)))}</p>` : ''}`;
      };
      const abs = A.absences.length ? `<h3 class="sub">${esc(s.plans)}</h3>${A.absences.map(plan).join('')}` : '';
      toff = fold(
        'y-off',
        esc(s.h.timeoff),
        '',
        vac + abs,
        A.absences.some((a) => a.available < 0),
      );
    }
    let hist = '';
    const historySlips = state.slips.filter((x) => related(x, rec()));
    if (historySlips.length > 1) {
      // One row per open record. The bars share a scale and never replace the exact figures.
      const max = Math.max(...historySlips.map((x) => x.A.summary.gross || 0), 1);
      const rows = historySlips
        .map((x) => {
          const { gross, net } = x.A.summary;
          const bar =
            gross > 0 && net != null && net >= 0 && net <= gross
              ? `<span class="year-track" aria-hidden="true"><i style="width:${(net / max) * 100}%"></i><i style="width:${(gross / max) * 100}%"></i></span>`
              : '';
          return `<tr class="col"${x === rec() ? ' aria-current="true"' : ''}>
            <th scope="row">${state.printing ? `<span class="cdt">${esc(recordLabel(x, L))}</span>` : `<button class="history-open cdt" data-record="${x.id}" data-go="pay"><span class="sr">${esc(s.tabs.pay)} </span>${esc(recordLabel(x, L))}${I.chev}</button>`}${bar}</th>
            <td>${esc(L.money(net))}</td><td>${esc(L.money(gross))}</td></tr>`;
        })
        .join('');
      hist = fold(
        'y-hist',
        esc(s.h.history),
        String(historySlips.length),
        `<p class="card-i">${esc(s.historyWorker)}</p>
           <table class="cols" aria-label="${esc(s.h.history)}"><thead><tr>
             <th scope="col">${esc(s.payDate)}</th><th scope="col"><i class="sw c-net" aria-hidden="true"></i>${esc(s.net)}</th>
             <th scope="col"><i class="sw gr" aria-hidden="true"></i>${esc(s.gross)}</th>
           </tr></thead><tbody>${rows}</tbody></table>`,
        historySlips.length <= 3,
      );
    }
    const allLines = mergePremiums(A.earnings, true); // a shift premium is one line for the year
    const all = allLines.length
      ? fold(
          'y-lines',
          esc(s.allLines),
          String(allLines.length),
          `<div class="lis">${allLines.map((e) => li({ name: earningName(e, L), orig: e.desc, amt: L.money(e.ytd), sub: e.ytdHours ? L.h(e.ytdHours) : '', cls: 'sm' })).join('')}</div>`,
        )
      : '';
    return overview + (controls ? slips : '') + hist + toff + maxes + split + byType + all + (controls ? '' : slips);
  }

  /* ---------- ask: the assistant runs on this device; questions and answers stay in memory ---------- */
  let nextTurn = 1;
  let previousAsk = null;
  let askRevision = 0;
  // A question waiting for a document belongs to one picker action. Changing the
  // conversation also invalidates a read that may still be waiting for PDF.js.
  function cancelResume() {
    state.pendingAsk = null;
    askRevision++;
  }
  function clearAskContext() {
    cancelResume();
    previousAsk = null;
  }
  function selectRecord(index) {
    if (index !== state.cur) clearAskContext();
    state.cur = index;
  }
  const askCtx = (r, pair) => ({
    recs: state.slips.length ? state.slips : [state.sample],
    cur: state.slips.length ? state.cur : 0,
    makeL,
    lang: state.lang,
    previous: !pair && previousAsk?.record === r && previousAsk.analysis === r.A ? previousAsk.context : undefined,
    pair,
    starters: (lang) => starters(makeL(lang, r.A.agreement, r.A.meta.year)),
  });
  function answerHtml(a) {
    const out = [];
    let ul = null;
    a.paras.forEach((p) => {
      if (p && p.li) {
        if (!ul) {
          ul = [];
          out.push(ul);
        }
        ul.push(p.li);
      } else {
        ul = null;
        out.push(p);
      }
    });
    return out.map((x) => (Array.isArray(x) ? `<ul>${x.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : `<p>${esc(x)}</p>`)).join('');
  }
  function questionRow(c) {
    return `<button class="qchip" data-ask="${esc(c)}"><span>${esc(c)}</span>${I.arrow}</button>`;
  }
  function qaHtml(x, L) {
    const a = x.a,
      k = makeL(a.lang).s.ask;
    const when = state.slips.length > 1 && x.record ? `<small class="q-d">${esc(recordLabel(x.record, L))}</small>` : '';
    return `<article class="qa" lang="${a.lang}" data-record="${x.record.id ?? 0}">
      <h3 class="q" tabindex="-1"><span class="sr">${esc(k.you)} </span><span class="q-t">${esc(x.q)}</span>${when}</h3>
      <div class="a">${answerHtml(a)}
        ${a.open ? `<button class="btn primary a-open" data-act="open" data-then="${x.id}">${I.upload}<span>${esc(k.openSecond)}</span></button>` : ''}
        ${x.choices?.length ? `<div class="qchips">${x.choices.map((choice) => `<button class="qchip" data-act="choose-pair" data-then="${x.id}" data-choice="${choice.id}"><span>${esc(recordLabel(choice, L))}</span>${I.arrow}</button>`).join('')}</div>` : ''}
        ${a.links.length ? `<div class="a-go">${a.links.map(([t, g]) => `<button class="link" data-go="${esc(g)}">${esc(t)}${I.chev}</button>`).join('')}</div>` : ''}
        ${a.chips.length ? `<div class="qchips">${a.chips.map(questionRow).join('')}</div>` : ''}
      </div></article>`;
  }
  function askLog(L) {
    const messages = visibleChat();
    const fr = L.lang === 'fr';
    return `<div class="ask-lh"${messages.length ? '' : ' hidden'}><h2>${fr ? 'Vos réponses' : 'Your answers'}</h2><button class="link" data-act="ask-clear">${fr ? 'Effacer les questions' : 'Clear questions'}</button></div>
      <div id="ask-log" aria-live="polite" aria-relevant="additions">${messages.map((x) => qaHtml(x, L)).join('')}</div>`;
  }
  function starters(L) {
    const k = L.s.ask,
      fr = L.lang === 'fr';
    const r = rec(),
      A = r.A;
    const canCompare = A.meta.payDate && state.slips.some((x) => x !== r && x.A.meta.payDate && related(x, r));
    const [net, sick, split, ei, qpip, holiday] = k.starters;
    return [
      canCompare && k.starterCompare,
      A.summary.net != null && net,
      A.timeOff?.sick && (A.timeOff.sick.of ? sick : fr ? 'Quel est le solde de mes heures de maladie?' : 'What is my sick leave balance?'),
      A.summary.net != null && split,
      A.province === 'QC' &&
        A.taxes.some(
          (t) => t.kind === 'ei' && t.annualMax && (t.maxReached || t.excess || (!A.meta.frequencyUncertain && A.projections?.ei)),
        ) &&
        ei,
      A.taxes.some((t) => t.kind === 'qpip') && qpip,
      A.agreement?.holidays && holiday,
      fr ? 'Ma paie est-elle correcte?' : 'Is my pay correct?',
      fr ? 'Quelle est ma paie brute?' : 'What is my gross pay?',
      A.mainRate && (fr ? 'Quel est mon taux horaire?' : 'What is my hourly rate?'),
      A.meta.periodStart && A.meta.periodEnd && (fr ? 'Quelle période couvre cette paie?' : 'Which dates does this payslip cover?'),
      fr ? 'C’est quoi le cumul annuel?' : 'What does year to date mean?',
    ]
      .filter(Boolean)
      .slice(0, 6);
  }
  function vAsk(A, L) {
    const s = L.s,
      k = s.ask,
      fr = L.lang === 'fr',
      hasAnswers = visibleChat().length > 0;
    const prompt = A.agreement
      ? fr
        ? 'Posez une question en français ou en anglais sur votre talon ou votre convention collective.'
        : 'Ask in English or French about your payslip or collective agreement.'
      : fr
        ? 'Posez une question en français ou en anglais sur les montants ou les termes de votre talon.'
        : 'Ask in English or French about the amounts or terms on your payslip.';
    return `<section class="ask" aria-labelledby="ask-h">
      <div class="ask-hd"><h2 id="ask-h">${fr ? 'Questions sur votre paie' : 'Questions about your pay'}</h2><p>${prompt}</p></div>
      <form class="ask-f" id="ask-f" role="search" autocomplete="off">
        <label class="sr" for="ask-q">${esc(k.title)}</label>
        <input id="ask-q" name="q" type="text" inputmode="text" enterkeyhint="send" autocapitalize="sentences" autocorrect="off" spellcheck="false" autocomplete="off" maxlength="240" placeholder="${esc(k.placeholder)}">
        <button class="ask-go" type="submit" disabled aria-label="${esc(k.send)}">${I.send}</button>
      </form>
      <div class="ask-tools">
        <p class="ask-pv">${I.lock}<span>${esc(s.privacy)}</span></p>
        <button class="link" id="ask-options" aria-expanded="false" aria-controls="ask-examples"${hasAnswers ? '' : ' hidden'}>Suggestions${I.chev}</button>
      </div>
      <div id="ask-examples" class="ask-st ${hasAnswers ? 'hide' : ''}">
        <h3>${fr ? 'Questions suggérées' : 'Suggested questions'}</h3>
        <div class="qchips">${starters(L).map(questionRow).join('')}</div>
      </div>
    </section>
    <div class="ask-log">${askLog(L)}</div>`;
  }
  /* ask a question: the newest answer goes on top, right under the box */
  function ask(q, pair) {
    q = String(q || '')
      .trim()
      .slice(0, 240);
    const r = rec();
    if (!q || !r || !PD.Ask) return;
    cancelResume();
    let a;
    try {
      a = PD.Ask.answer(q, askCtx(r, pair));
      if (a.record && a.record !== r && (!state.slips.includes(a.record) || !related(a.record, r))) throw new Error('Unrelated answer');
    } catch {
      a = { lang: state.lang, paras: [makeL(state.lang).s.ask.unsure], links: [], chips: starters(makeL(state.lang)).slice(0, 4) };
    }
    previousAsk = a.context ? { record: r, analysis: r.A, context: a.context } : null;
    state.chat.unshift({ id: nextTurn++, q, a, record: a.record || r });
    if (state.chat.length > 30) state.chat.length = 30;
    if (state.view !== 'ask') {
      go('ask');
      return;
    }
    const L = makeL(state.lang, r.A.agreement, r.A.meta.year),
      log = $('#ask-log');
    if (!log) return;
    // Only announce the new answer. Preserve earlier links and their keyboard focus.
    log.insertAdjacentHTML('afterbegin', qaHtml(state.chat[0], L));
    if (log.childElementCount > visibleChat().length) log.lastElementChild.remove();
    $('.ask-lh').hidden = false;
    $('.ask-st').classList.add('hide');
    const options = $('#ask-options');
    options.hidden = false;
    options.setAttribute('aria-expanded', 'false');
    const first = $('.qa', log);
    if (first && !REDUCED) {
      first.classList.add('qa-in');
      setTimeout(() => first.classList.remove('qa-in'), 260);
    }
    const f = $('#ask-f');
    if (f) {
      const top = f.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.4) f.scrollIntoView({ block: 'start', behavior: REDUCED ? 'auto' : 'smooth' });
    }
  }
  document.addEventListener('input', (e) => {
    if (e.target.id === 'ask-q') $('.ask-go').disabled = !e.target.value.trim();
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'ask-f') return;
    e.preventDefault();
    const q = $('#ask-q');
    const v = q.value;
    if (!v.trim()) return;
    q.value = '';
    $('.ask-go').disabled = true;
    // on phones, put the keyboard away so the answer is visible
    const touch = matchMedia('(pointer: coarse)').matches;
    if (touch) q.blur();
    ask(v);
    if (touch) $('#ask-log .qa .q')?.focus({ preventScroll: true });
  });
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-ask],[data-act="ask-clear"],#ask-options');
    if (!t) return;
    if (t.id === 'ask-options') {
      const hidden = $('.ask-st').classList.toggle('hide');
      t.setAttribute('aria-expanded', String(!hidden));
      return;
    }
    if (t.dataset.ask) {
      const qa = t.closest('.qa');
      if (qa) {
        const index = state.slips.findIndex((r) => r.id === Number(qa.dataset.record));
        if (index >= 0 && state.cur !== index) {
          selectRecord(index);
          render();
        }
      }
      ask(t.dataset.ask);
      if (e.detail === 0) $('#ask-log .qa .q')?.focus({ preventScroll: true });
      return;
    }
    clearAskContext();
    state.chat = state.chat.filter((x) => !related(x.record, rec()));
    const log = $('#ask-log');
    if (log) {
      log.replaceChildren();
      $('.ask-lh').hidden = true;
    }
    const st = $('.ask-st');
    if (st) st.classList.remove('hide');
    $('#ask-options').hidden = true;
    const q = $('#ask-q');
    if (q && (!matchMedia('(pointer: coarse)').matches || !e.detail)) q.focus();
  });

  /* ---------- guide ---------- */
  function topic(id, title, body, { intro = '' } = {}) {
    return fold(id, esc(title), '', (intro ? `<p class="card-i">${intro}</p>` : '') + body);
  }
  function codesCard(A, L) {
    const s = L.s;
    if (!A.codes || !A.codes.length) return '';
    const firsts = [...new Set(A.codes.filter((c) => c.current).map((c) => c.parts[0]))].join(', ') || '—';
    const T = A.codeTimeline;
    let tl = '';
    if (T) {
      const y = A.meta.year,
        t0 = Date.UTC(y, 0, 1),
        t1 = Date.UTC(y + 1, 0, 1);
      const pos = (iso) => (((Date.parse(iso + 'T00:00:00Z') - t0) / (t1 - t0)) * 100).toFixed(2);
      const dates = PD.holidaysIn(y, A.agreement.holidayIds).filter((d) => d <= A.meta.periodEnd);
      const months = Array.from(
        { length: 12 },
        (_, m) => `<span style="left:${pos(`${y}-${String(m + 1).padStart(2, '0')}-01`)}%">${esc(L.month(m))}</span>`,
      ).join('');
      tl = `<figure class="tl" aria-label="${esc(s.codesTimeline(`(${T.from})`, `(${T.to})`, T.nFrom, T.nTo, L.date(T.lastFrom), L.date(T.firstTo)))}">
        <div class="tl-track"><span class="tl-sw" style="left:${pos(T.lastFrom)}%;width:${(pos(T.firstTo) - pos(T.lastFrom)).toFixed(2)}%"></span>
        ${(() => {
          let last = -99,
            lv = 0;
          return dates
            .map((d, i) => {
              const p = +pos(d);
              lv = p - last < 2.4 ? lv + 1 : 0;
              last = p;
              return `<i class="${i < T.nFrom ? 'a' : 'b'}" style="left:${p}%;bottom:${8 + lv * 13}px" data-tip="${esc(`<b>${esc(L.date(d))}</b><br>(${esc(i < T.nFrom ? T.from : T.to)})`)}"></i>`;
            })
            .join('');
        })()}
        <span class="tl-now" style="left:${pos(A.meta.periodEnd)}%"></span></div>
        <div class="tl-m">${months}</div>
        <figcaption><span><i class="a"></i>(${esc(T.from)})</span><span><i class="b"></i>(${esc(T.to)})</span><span><i class="sw"></i>${esc(s.tlSwitch)}</span><span><i class="now"></i>${esc(s.tlToday)}</span></figcaption></figure>
        <p class="callout">${esc(s.codesTimeline(`(${T.from})`, `(${T.to})`, T.nFrom, T.nTo, L.date(T.lastFrom), L.date(T.firstTo)))}</p>`;
    }
    const catLbl = (c) => s.cat[c] || L.kind(c);
    const rows = A.codes
      .map(
        (c) =>
          `<div class="cd ${c.current ? 'now' : ''}"><span class="cc">(${esc(c.code)})</span><span class="cu">${esc(c.cats.map(catLbl).join(', '))}${c.avgRegRate ? `<small>${esc(s.avgRate)}: ${esc(L.money(c.avgRegRate))}</small>` : ''}</span><span class="num">${c.curHours ? esc(L.h(c.curHours)) : '—'}</span><span class="num">${esc(L.h(c.ytdHours))}</span></div>`,
      )
      .join('');
    return topic(
      'g-codes',
      s.h.codes,
      `<p class="lead">${esc(s.codesMeaning(firsts))}</p>${tl}
      <div class="codes"><div class="cd hd"><span>${esc(s.codeCol)}</span><span>${esc(s.usedFor)}</span><span class="num">${esc(s.thisPay)}</span><span class="num">${esc(s.thisYear)}</span></div>${rows}</div>
      <p class="note">${esc(s.codesConfirm)}</p>`,
      { intro: esc(PD.agText(A.agreement, L.lang, 'codesIntro') || s.codesIntro) },
    );
  }
  function labelsCard(A, L) {
    const s = L.s;
    const how = `<ul class="bul">${s.readHow.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
    let map = '';
    if (A.labelMap.length) {
      const RS = PD.ROLE_SHORT[L.lang];
      const loose = (x) =>
        PD.key(x)
          .split(/\s+/)
          .map((w) => w.replace(/s$/, ''))
          .join(' ');
      const sumRow = A.summary.columns.length
        ? `<div class="lm"><div class="lm-o"><b>${A.summary.columns.map((c) => `“${esc(c.label)}”`).join(', ')}</b></div><span class="lm-ar">${I.arrow}</span><div class="lm-r">${esc(s.summaryRow(A.summaryRoles.map((r) => RS[r]).join(', ')))}</div></div>`
        : '';
      const rows = A.labelMap
        .map((m) => {
          const wd = PD.WD_NAMES[m.role] || ['', ''];
          const same = loose(m.original) === loose(wd[1]) || loose(m.original) === loose(wd[0]);
          return `<div class="lm ${same ? '' : 'bad'}"><div class="lm-o"><b>“${esc(m.original)}”</b>${same ? '' : chip(s.notStd, 'warn')}</div><span class="lm-ar">${I.arrow}</span><div class="lm-r">${esc(s.role[m.role])}<small>${esc(s.stdName)}: ${esc(L.lang === 'fr' ? wd[1] : wd[0])}</small></div></div>`;
        })
        .join('');
      map = `<h3 class="sub">${esc(s.sectionTitles)}</h3><div class="lms">${sumRow}${rows}</div>`;
      if (A.labelMap.some((m) => PD.key(m.original) === 'revenus ou retenues')) map += `<p class="note">${esc(s.revOuRetNote)}</p>`;
    }
    return topic('g-labels', s.sectionTitles, how + map, { intro: esc(s.readIntro) });
  }
  function agreementCard(A, L) {
    const s = L.s,
      ag = A.agreement,
      lang = L.lang;
    if (!ag) return topic('g-agreement', s.h.agreement, `<p class="lead">${esc(s.noAgreement)}</p>`);
    const sc = PD.scaleFor(ag, A.meta.periodStart || A.meta.payDate);
    const hits = new Set((A.rateMatches || []).filter((r) => r.hit).map((r) => r.hit.cls + r.hit.level));
    const grid = sc
      ? `<h3 class="sub">${esc(s.scaleTitle(L.date(sc.from)))}</h3><div class="wg"><div class="wg-r hd"><span>${esc(s.cls)}</span><span class="num">A</span><span class="num">B</span><span class="num">C</span></div>
      ${Object.entries(sc.rates)
        .map(
          ([c, r]) =>
            `<div class="wg-r ${['A', 'B', 'C'].some((lv) => hits.has(c + lv)) ? 'on' : ''}"><span><b>${esc(s.cls)} ${c}</b><small>${esc((ag.jobs[c] || []).join(', '))}</small></span>${['A', 'B', 'C'].map((lv) => `<span class="num ${hits.has(c + lv) ? 'hl' : ''}">${esc(L.money(r[lv]))}</span>`).join('')}</div>`,
        )
        .join('')}</div>
      <p class="note">${esc(s.scaleNote)}</p>`
      : '';
    const F = (ag.facts && (ag.facts[lang] || ag.facts.en)) || [];
    const facts = `<h3 class="sub">${esc(s.facts)}</h3><div class="facts">${F.map(([v, k, a]) => `<div><b>${esc(v)}</b><span>${esc(k)}</span><small>${esc(a)}</small></div>`).join('')}</div>`;
    const vac = `<h3 class="sub">${esc(s.vacTable)} (${esc(PD.agText(ag, lang, 'vacRef'))})</h3><div class="vt"><div class="vt-r hd"><span>${esc(s.service)}</span><span>${esc(s.length)}</span><span class="num">${esc(s.pctPay)}</span></div>${ag.vacation.map((v) => `<div class="vt-r"><span>${esc(v.svc[lang])}</span><span>${esc(v.len[lang])}</span><span class="num">${esc(L.pct(v.pct, 1))}</span></div>`).join('')}</div>`;
    const y = A.meta.year || 2026,
      hd = PD.holidayList(y, ag.holidayIds);
    const hol = `<h3 class="sub">${esc(s.holidaysTitle(ag.holidays[lang].length, y))} (${esc(PD.agText(ag, lang, 'holidaysRef'))})</h3><ol class="holi">${ag.holidays[
      lang
    ]
      .map((h, i) => {
        const day = hd[i] || {},
          clash = day.clash;
        return `<li class="${day.date && day.date <= (A.meta.periodEnd || '') ? 'past' : ''}"><span class="hd">${clash ? '—' : esc(L.dateS(day.date))}</span><span>${esc(h)}${clash ? `<small>${esc(s.holClash)}</small>` : ''}</span></li>`;
      })
      .join('')}</ol>`;
    return topic(
      'g-agreement',
      s.h.agreement,
      grid +
        facts +
        vac +
        hol +
        `<p class="note">${esc(PD.agText(ag, lang, 'expires', { date: L.date(ag.expires) }))}${ag.expires && ag.expires < todayIso() ? ' ' + esc(s.agEnded) : ''}</p>`,
      { intro: esc(PD.agText(ag, lang, 'intro', { title: ag.title[lang], union: ag.union[lang] })) },
    );
  }
  function getPdfCard(L) {
    const s = L.s;
    return topic(
      'g-getPdf',
      s.h.getPdf,
      `<div class="two in"><div class="howto"><h3>${esc(s.phone)}</h3><ol class="steps">${s.phoneSteps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div><div class="howto"><h3>${esc(s.computer)}</h3><ol class="steps">${s.computerSteps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div></div>
      <p class="note">${esc(s.pdfTip)}</p><div class="cta-row"><button class="btn primary" data-act="open">${I.upload}${esc(s.open)}</button></div>`,
      { intro: esc(s.getPdfIntro) },
    );
  }
  function installCard(L) {
    const s = L.s;
    if (!PD.Install || (PD.BUILD || {}).target !== 'pages') return '';
    if (PD.Install.standalone()) return `<p class="installed" id="g-install">${I.check}${esc(s.install.already)}</p>`;
    const body = `<div class="cta-row"><button class="btn primary" data-act="install">${I.install}${esc(s.install.showMe)}</button></div>`;
    return topic('g-install', s.h.install, body, { intro: esc(s.install.cardIntro) });
  }
  function termCount(n, lang) {
    return lang === 'fr' ? `${n} terme${n > 1 ? 's' : ''}` : `${n} term${n === 1 ? '' : 's'}`;
  }
  // Search the full glossary from the index, in either language. After a search,
  // clearing restores a browsing session if the list was already open.
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'gl-q') return;
    const key = PD.key(e.target.value.trim()),
      glossary = $('#g-glossary');
    let count = 0;
    for (const row of $$('#gl > div')) {
      row.hidden = !!key && !row.dataset.q.includes(key);
      if (!row.hidden) count++;
    }
    $('#gl-none').hidden = count > 0;
    $('#gl-count').textContent = termCount(count, state.lang);
    if (key) {
      if (!glossary.open) glossary.dataset.search = '1';
      glossary.open = true;
    } else if (glossary.dataset.search) {
      glossary.open = false;
      delete glossary.dataset.search;
    }
  });
  function glossaryCard(L, A) {
    const s = L.s;
    const rows = [...PD.GLOSSARY, ...((A && A.agreement && A.agreement.glossary) || [])]; // the workplace's own terms come from its pack
    const search = sv('<circle cx="10.5" cy="10.5" r="6.8"/><path d="M15.5 15.5L21 21"/>');
    const field = `<label class="search">${search}<span class="sr">${esc(s.glossFilter)}</span><input type="search" id="gl-q" aria-controls="g-glossary" placeholder="${esc(s.glossFilter)}" autocomplete="off" spellcheck="false"></label>`;
    const count = `<span id="gl-count" role="status">${termCount(rows.length, L.lang)}</span>`;
    const list = `<dl class="gloss" id="gl">${rows.map(([t, en, fr]) => `<div data-q="${esc(PD.key(t + ' ' + en + ' ' + fr))}"><dt>${esc(t)}</dt><dd>${esc(L.lang === 'fr' ? fr : en)}</dd></div>`).join('')}</dl><p class="note" id="gl-none" hidden>${esc(s.glossNone)}</p>`;
    return field + fold('g-glossary', esc(s.h.glossary), count, list);
  }
  function originalCard(L) {
    const s = L.s,
      r = rec();
    if (!r || !r.bytes) return topic('g-original', s.h.original, `<p class="lead">${esc(s.originalSample)}</p>`);
    // The document needs an explicit open action. A link to g-original can only focus this row.
    return `<div id="g-original"><details class="fold" id="orig-d">
      <summary><span>${esc(s.h.original)}</span><b></b>${I.chev}</summary>
      <div class="fold-body"><p class="card-i">${esc(s.originalNote)}</p>
        <div class="original-confirm"${state.priv ? '' : ' hidden'}>
          <p class="lead" id="orig-warning">${esc(s.originalWarning)}</p>
          <button class="btn" data-act="reveal-original" aria-describedby="orig-warning">${esc(s.revealOriginal)}</button>
        </div>
        <div class="pages" id="orig-pages"></div></div></details></div>`;
  }
  function aboutCard(L) {
    const s = L.s;
    const url = (PD.BUILD || {}).appUrl;
    const app = url
      ? `<div><h3>${esc(s.appVersion[0])}</h3><p>${esc(s.appVersion[1])} <a href="${esc(url)}" target="_blank" rel="noopener">${esc(url.replace(/^https:\/\//, ''))}</a></p></div>`
      : '';
    // which build this is and which years' government figures it holds (a year can be partly filled in)
    const parts = ['qpp', 'ei', 'qpip', 'fed', 'qc'];
    const years = Object.keys(PD.GOV)
      .map(Number)
      .sort((a, b) => a - b);
    const full = years.filter((y) => parts.every((k) => PD.GOV[y][k]));
    const partial = years
      .filter((y) => !full.includes(y))
      .map((y) =>
        s.ver.partYear(
          y,
          parts.filter((k) => PD.GOV[y][k]).map((k) => s.ver.part[k]),
          parts.filter((k) => !PD.GOV[y][k]).map((k) => s.ver.part[k]),
        ),
      );
    const span = full.length ? (full.length > 1 ? s.ver.span(full[0], full[full.length - 1]) : String(full[0])) : '';
    const ver = `<div><h3>${esc(s.ver.title)}</h3><p>${esc([BUILD.built ? s.ver.updated(L.date(BUILD.built)) : '', s.ver.years(span, partial)].filter(Boolean).join(' '))}</p></div>`;
    return topic(
      'g-about',
      s.h.about,
      `<div class="about">${app}${s.about.map(([t, d]) => `<div><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}${ver}</div>`,
    );
  }
  function vGuide(A, L) {
    const fr = L.lang === 'fr';
    return `<section class="guide-topics" aria-labelledby="guide-h">
        <h2 id="guide-h">${fr ? 'Guide de paie' : 'Payslip guide'}</h2>
        ${glossaryCard(L, A)}
        ${agreementCard(A, L)}
        ${codesCard(A, L)}
        ${labelsCard(A, L)}
        ${originalCard(L)}
      </section>
      <section class="guide-topics" aria-labelledby="guide-help">
        <h2 id="guide-help">${fr ? 'Aide' : 'Help'}</h2>
        ${getPdfCard(L)}${installCard(L)}${aboutCard(L)}
      </section>`;
  }

  /* ================= SHELL ================= */
  function actionsHtml(L, withLang) {
    const s = L.s,
      out = [];
    // Both layouts use ordinary buttons. The compact disclosure also contains a language group.
    if (withLang)
      out.push(
        `<div class="act lang-row"><span>${esc(s.lang)}</span><div class="seg" role="group" aria-label="${esc(s.lang)}"><button data-lang="fr" aria-pressed="${state.lang === 'fr'}" lang="fr">FR</button><button data-lang="en" aria-pressed="${state.lang === 'en'}" lang="en">EN</button></div></div>`,
      );
    if (PD.Install && PD.Install.canOffer())
      out.push(`<button class="act" data-act="install">${I.install}<span>${esc(s.install.menu)}</span></button>`);
    if (BUILD.share) out.push(`<button class="act" data-act="share">${I.qr}<span>${esc(s.share.menu)}</span></button>`);
    if (!rec()) return out.join('');
    out.push(
      `<button class="act" data-act="priv" aria-pressed="${state.priv}">${I.eye}<span>${esc(s.hidePii)}</span><span class="tg" aria-hidden="true"></span></button>`,
    );
    out.push(`<button class="act" data-act="csv">${I.csv}<span>${esc(s.exportCsv)}</span></button>`);
    out.push(`<button class="act" data-act="print">${I.print}<span>${esc(s.print)}</span></button>`);
    if (state.slips.length) out.push(`<button class="act" data-act="end-session">${I.x}<span>${esc(s.endSession)}</span></button>`);
    return out.join('');
  }
  function renderBar(L, r) {
    const s = L.s;
    const picker =
      state.slips.length > 1
        ? `<label class="picker"><span class="sr">${esc(s.slipSelect)}</span><select data-act="slip">${state.slips.map((x, i) => `<option value="${i}" ${i === state.cur ? 'selected' : ''}>${esc(recordLabel(x, L))}</option>`).join('')}</select>${I.chev}</label>`
        : state.slips.length
          ? `<span class="slipd">${esc(L.dateSY(state.slips[0].A.meta.payDate))}</span>`
          : state.demo
            ? `<span class="pill ex">${esc(s.example.badge)}</span>`
            : '';
    $('#bar').innerHTML = `<div class="bar-in">
      <div class="brand">${brandIcon}<span>${esc(s.appName)}</span></div>
      <div class="bar-slip">${picker}</div>
      <div class="bar-tools">
        ${r ? `<button class="btn primary" data-act="open">${I.upload}<span class="l-l">${esc(state.slips.length ? s.addMore : s.open)}</span><span class="l-s">${esc(s.openShort)}</span></button>` : ''}
        ${!r && PD.Install?.canOffer() ? `<button class="link install-direct" data-act="install">${I.install}${esc(s.install.menu)}</button>` : ''}
        <div class="seg" role="group" aria-label="${esc(s.lang)}"><button data-lang="fr" aria-pressed="${state.lang === 'fr'}" lang="fr">FR</button><button data-lang="en" aria-pressed="${state.lang === 'en'}" lang="en">EN</button></div>
        <div class="menu-w" ${!r && !PD.Install?.canOffer() ? 'hidden' : ''}><button class="iconbtn" data-act="menu" aria-controls="menu" aria-expanded="false" aria-label="${esc(s.more)}">${I.dots}</button><div class="menu" id="menu" role="group" aria-label="${esc(s.more)}" hidden>${actionsHtml(L, true)}</div></div>
      </div></div>`;
  }
  /* The tab bar is built once per language/payslip and kept, so its indicator can glide between tabs. */
  function renderTabs(L, A) {
    const s = L.s;
    const host = $('#tabs');
    host.setAttribute('aria-label', L.lang === 'fr' ? 'Navigation principale' : 'Main navigation');
    const sig = [state.lang, !!A, !!state.slips.length, !!(PD.Install && PD.Install.canOffer())].join('|');
    if (host.dataset.sig !== sig) {
      host.dataset.sig = sig;
      host.classList.remove('ind-ready');
      host.innerHTML = `<div class="tabs-in"><span class="tab-ind" aria-hidden="true"></span>${TABS.map((v) => `<a class="tab" href="#${v}" data-view="${v}"><span class="ti">${TAB_ICON[v]}</span><span class="tlb">${esc(s.tabs[v])}</span></a>`).join('')}</div>
        <div class="rail-x"><div class="rail-acts">${actionsHtml(L)}</div><p class="rail-note">${I.lock}<span>${esc(s.privacy)}</span></p></div>`;
    }
    $$('#tabs .tab').forEach((t) => {
      if (t.dataset.view === tabOf(state.view)) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    placeInd();
  }
  function placeInd() {
    const host = $('#tabs'),
      ind = $('#tabs .tab-ind'),
      tab = $(`#tabs .tab[data-view="${tabOf(state.view)}"]`);
    if (!ind || !tab || !tab.offsetParent) return;
    const tgt = window.innerWidth < 760 ? tab.querySelector('.ti') : tab;
    const box = ind.parentElement.getBoundingClientRect(),
      rr = tgt.getBoundingClientRect();
    ind.style.width = rr.width + 'px';
    ind.style.height = rr.height + 'px';
    ind.style.transform = `translate3d(${rr.left - box.left}px,${rr.top - box.top}px,0)`;
    if (!host.classList.contains('ind-ready')) requestAnimationFrame(() => requestAnimationFrame(() => host.classList.add('ind-ready')));
  }
  let rz = 0;
  window.addEventListener(
    'resize',
    () => {
      cancelAnimationFrame(rz);
      rz = requestAnimationFrame(() => {
        $('#tabs').classList.remove('ind-ready');
        placeInd();
      });
    },
    { passive: true },
  );

  function banner(L) {
    if (!state.demo || state.slips.length) return '';
    const e = L.s.example;
    return `<div class="example"><span class="pill ex">${esc(e.badge)}</span>
      <span>${esc(e.title)}</span><button class="link" data-act="pdfhelp">${esc(e.how)}</button>
      <button class="iconbtn" data-act="leave-demo" aria-label="${esc(e.close)}">${I.x}</button></div>`;
  }

  /* ---------- welcome (no payslip open) ---------- */
  function vWelcome(L) {
    const s = L.s,
      w = s.welcome;
    const bw = [86, 66, 43, 30, 50];
    const rows = w.rows
      .map(
        ([c, word], i) =>
          `<li style="--r:${i}"><span class="wl-x"><span class="wl-code">${esc(c)}</span><span class="wl-word">${esc(word)}</span></span><i class="wl-bar" style="--bw:${bw[i]}%"></i><span class="wl-ok">${I.check}</span></li>`,
      )
      .join('');
    return `<section class="welcome" aria-labelledby="wl-h">
      <div class="wl-copy">
        <h1 id="wl-h">${esc(w.title)} <span>${esc(w.end)}</span></h1>
        <p class="wl-lead">${esc(w.lead)}</p>
        <div class="wl-actions">
          <button class="btn primary xl" data-act="open" ${state.loading ? 'disabled aria-busy="true"' : ''}>${state.loading ? '<span class="spin" aria-hidden="true"></span>' : I.upload}<span>${esc(state.loading ? s.reading : w.open)}</span></button>
          ${state.sample && !state.loading ? `<a class="btn soft xl" href="#demo">${esc(w.tryDemo)}${I.arrow}</a>` : ''}
        </div>
        <p class="wl-priv">${I.lock}<span>${esc(w.privacy)}</span></p>
      </div>
      <div class="wl-art" aria-hidden="true"><div class="wl-stub">
        <div class="wl-top">${guilloche()}${I.tPay}<span>${esc(w.stubTitle)}</span></div>
        <ul class="wl-rows">${rows}</ul>
        <div class="perf"></div>
        <div class="wl-net"><span>${esc(w.net)}</span><i class="wl-bar"></i></div>
      </div></div>
      <div class="wl-links"><button class="link" data-act="pdfhelp">${I.help}<span>${esc(w.how)}</span></button>
        <button class="link wl-share" data-act="share">${I.qr}<span>${esc(s.share.menu)}</span></button>
      </div>
    </section>`;
  }

  /* ---------- "How to get the PDF" sheet ---------- */
  function helpSheetHtml() {
    const L = makeL(state.lang),
      s = L.s,
      w = s.welcome;
    const m = state.helpMode;
    const steps = m === 'phone' ? s.phoneSteps : s.computerSteps;
    return `<div class="sh-bg" data-sheet="close"></div>
      <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="ph-t" tabindex="-1">
        <div class="sh-grab" aria-hidden="true"></div>
        <div class="sh-h2"><h2 id="ph-t">${esc(s.h.getPdf)}</h2><button class="iconbtn sh-x" data-sheet="close" aria-label="${esc(s.close)}">${I.x}</button></div>
        <p class="sh-sub">${esc(s.getPdfIntro)}</p>
        <div class="segc" role="tablist" style="--i:${m === 'phone' ? 0 : 1}"><span class="segc-t" aria-hidden="true"></span>
          <button role="tab" data-ph="phone" aria-selected="${m === 'phone'}">${esc(w.phoneTab)}</button><button role="tab" data-ph="computer" aria-selected="${m !== 'phone'}">${esc(w.computerTab)}</button></div>
        <ol class="steps">${steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
        <p class="sh-note">${esc(s.pdfTip)}</p>
        <div class="sh-f"><button class="btn primary big" data-act="open">${I.upload}${esc(w.open)}</button></div>
      </section>`;
  }
  /* ---------- "Share the app" sheet: a QR code drawn at build time, the address, send or copy ---------- */
  function shareSheetHtml() {
    const L = makeL(state.lang),
      s = L.s,
      k = s.share,
      sh = BUILD.share;
    const n = sh.qr.n,
      q = 4; // quiet zone of 4 modules, as the standard asks
    const canSend = typeof navigator.share === 'function';
    return `<div class="sh-bg" data-sheet="close"></div>
      <section class="sheet share-sheet" role="dialog" aria-modal="true" aria-labelledby="sh-t" tabindex="-1">
        <div class="sh-grab" aria-hidden="true"></div>
        <div class="sh-h2"><h2 id="sh-t">${esc(k.title)}</h2><button class="iconbtn sh-x" data-sheet="close" aria-label="${esc(s.close)}">${I.x}</button></div>
        <p class="sh-sub">${esc(k.sub)}</p>
        <figure class="qr"><svg viewBox="${-q} ${-q} ${n + 2 * q} ${n + 2 * q}" role="img" aria-label="${esc(k.qr)}" shape-rendering="crispEdges"><rect x="${-q}" y="${-q}" width="${n + 2 * q}" height="${n + 2 * q}" fill="#fff"/><path d="${sh.qr.d}" fill="#000"/></svg></figure>
        <p class="qr-url">${esc(sh.url.replace(/^https:\/\//, '').replace(/\/$/, ''))}</p>
        <div class="sh-f share-f">${canSend ? `<button class="btn primary big" data-share="send">${I.share}<span>${esc(k.send)}</span></button>` : ''}<button class="btn ${canSend ? 'soft' : 'primary'} big" data-share="copy">${I.copy}<span>${esc(k.copy)}</span></button></div>
        <p class="sh-note">${esc(k.note)}</p>
      </section>`;
  }
  const sheetHtml = () => (state.sheet === 'share' ? shareSheetHtml() : helpSheetHtml());
  async function shareAction(how) {
    const L = makeL(state.lang),
      k = L.s.share,
      url = BUILD.share.url;
    if (how === 'send') {
      try {
        await navigator.share({ title: L.s.appName, text: k.text, url });
      } catch (e) {
        /* closed by the person: nothing to do */
      }
      return;
    }
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch (e) {
      // older browsers and file:// pages: copy through a hidden field
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0;top:0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch (err) {
        ok = false;
      }
      ta.remove();
    }
    toast(ok ? k.copied : url, !ok);
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-share]');
    if (t) shareAction(t.dataset.share);
  });
  let sheetFocus = null,
    sheetVersion = 0;
  function openHelp() {
    openSheet('pdf');
  }
  function openSheet(kind) {
    const box = $('#psheet');
    state.sheet = kind;
    if (kind === 'pdf' && !state.helpMode)
      state.helpMode =
        /iPhone|iPad|Android/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
          ? 'phone'
          : 'computer';
    const version = ++sheetVersion;
    sheetFocus = document.activeElement;
    box.innerHTML = sheetHtml();
    box.hidden = false;
    document.documentElement.classList.add('sheet-open');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (version !== sheetVersion) return;
        box.classList.add('on');
        const sh = box.querySelector('.sheet');
        if (sh) sh.focus({ preventScroll: true });
      }),
    );
  }
  function closeHelp() {
    const box = $('#psheet');
    if (!box || box.hidden) return;
    const version = ++sheetVersion;
    box.classList.remove('on');
    document.documentElement.classList.remove('sheet-open');
    setTimeout(() => {
      if (version === sheetVersion) {
        box.hidden = true;
        box.innerHTML = '';
      }
    }, 420);
    if (sheetFocus && sheetFocus.focus) sheetFocus.focus({ preventScroll: true });
  }

  /* swipe a sheet down to dismiss it, like iOS */
  let drag = null;
  document.addEventListener('pointerdown', (e) => {
    const h = e.target.closest && e.target.closest('.sheet .sh-grab, .sheet .sh-h, .sheet .sh-h2');
    if (!h || e.target.closest('button')) return;
    const sh = h.closest('.sheet');
    drag = { sh, y0: e.clientY, t0: performance.now(), dy: 0, id: e.pointerId };
    sh.style.transition = 'none';
    try {
      h.setPointerCapture(e.pointerId);
    } catch (err) {
      /* ignore */
    }
  });
  document.addEventListener(
    'pointermove',
    (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.dy = Math.max(0, e.clientY - drag.y0);
      drag.sh.style.transform = `translate3d(0,${drag.dy}px,0)`;
    },
    { passive: true },
  );
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { sh, dy, t0 } = drag;
    drag = null;
    const v = dy / Math.max(1, performance.now() - t0);
    sh.style.transition = '';
    sh.style.transform = '';
    if (dy > 110 || (dy > 30 && v > 0.55)) {
      const c = sh.parentElement.querySelector('[data-sheet="close"], [data-ins="close"]');
      if (c) c.click();
    }
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);

  const VIEW_FN = { pay: vPay, ask: vAsk, checks: vChecks, year: vYear, guide: vGuide };
  const PRINT_VIEWS = ['pay', 'checks', 'year'];
  function render() {
    hideTip();
    const r = rec();
    cancelResume();
    if (previousAsk && (previousAsk.record !== r || previousAsk.analysis !== r?.A)) previousAsk = null;
    if (readingForms && (r !== readingForms.record || readingForms.analysis !== r?.A || state.view !== 'year')) cancelFormRead();
    const L = makeL(state.lang, r && r.A.agreement, r && r.A.meta.year);
    document.documentElement.lang = state.lang;
    document.title = L.s.docTitle;
    document.body.classList.toggle('private', state.priv);
    document.body.classList.toggle('at-rest', !r);
    if (PD.Install) PD.Install.syncLang(state.lang);
    renderBar(L, r);
    renderTabs(L, r && r.A);
    const sk = $('a.skip');
    if (sk) sk.textContent = L.s.skip;
    const main = $('#main');
    if (!r) {
      main.innerHTML = `${vWelcome(L)}<p class="foot">${esc(L.s.disclaimer)}</p>`;
      if (!state.welcomed && !REDUCED && !LITE) $('.welcome').classList.add('intro');
      state.welcomed = true;
      fitWelcome();
      return;
    }
    if (state.printing) {
      main.innerHTML =
        PRINT_VIEWS.map((v) => `<div class="pv">${VIEW_FN[v](r.A, L)}</div>`).join('') + `<p class="foot">${esc(L.s.disclaimer)}</p>`;
      return;
    }
    const h1 = `${state.view === 'checks' ? L.s.h.checks : L.s.tabs[state.view] || ''}${r.A.meta.payDate ? ', ' + L.date(r.A.meta.payDate) : ''}`;
    main.innerHTML = `${banner(L)}<h1 class="sr">${esc(h1)}</h1><div class="view v-${state.view}">${VIEW_FN[state.view](r.A, L)}</div><p class="foot">${esc(L.s.disclaimer)}</p>`;
    wireView();
    const kind = state.anim;
    state.anim = null;
    // Animate the paper and the chart, never interim pay values.
    if (kind && !REDUCED && !LITE) {
      const view = $('.view', main);
      view.classList.add(kind === 'full' ? 'anim' : 'anim-soft');
      setTimeout(() => view.classList.remove('anim', 'anim-soft'), 900);
    }
  }

  /* ---------- full screen: page or app layout ----------
     mode-doc: the page scrolls (Safari tabs, desktop browsers). mode-shell: installed app and in-app
     viewers; the page is exactly the measured screen height and only #main scrolls (set in index.html). */
  const root = document.documentElement;
  const isShell = () => root.classList.contains('mode-shell');
  const scroller = () => (isShell() ? $('#main') : document.scrollingElement || root);
  function toTop() {
    if (isShell()) {
      const m = $('#main');
      if (m) m.scrollTop = 0;
    }
    window.scrollTo(0, 0);
  }

  /* the welcome screen fits the screen: drop sample lines (keeping at least 2) until nothing scrolls */
  function fitWelcome() {
    const w = $('.welcome');
    if (!w) return;
    const rows = $$('.wl-rows li', w);
    rows.forEach((li) => {
      li.hidden = false;
    });
    const sc = scroller();
    const over = () => sc.scrollHeight > (isShell() ? sc.clientHeight : window.innerHeight) + 1;
    const art = $('.wl-art', w);
    if (art) art.hidden = false;
    for (let n = rows.length; n > 2 && over(); n--) rows[n - 1].hidden = true;
    // very short screens (small phones with the browser's bars): the words and buttons matter more than the picture
    if (art && over()) art.hidden = true;
  }

  let measureQueued = false,
    touching = false;
  function safeInsets() {
    const p = $('#sa-probe');
    if (!p) return { top: 0, bottom: 0 };
    const cs = getComputedStyle(p);
    return { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 };
  }
  /* some in-app viewers already keep the page below the status bar and above the home bar, yet still
     report safe-area insets: if the visible height is already short by that inset, don't add it again */
  /* In-app viewers (Instagram, Messenger) may already keep the page clear of the status bar and home bar
     while still reporting the insets; then the page is shorter than the screen and the insets would count twice.
     An installed app never does that: since iOS 26.1 it starts below the status bar (so it is shorter than the
     screen too) but still reaches under the home bar, so it always keeps its bottom inset. */
  function detectHostInsets() {
    if (!isShell() || root.classList.contains('is-standalone')) {
      root.classList.remove('host-top', 'host-bottom');
      return;
    }
    if (window.visualViewport && window.visualViewport.scale > 1.01) return;
    const ins = safeInsets();
    const landscape = window.innerWidth > window.innerHeight;
    const screenH = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
    const slack = screenH - window.innerHeight;
    const hostTop = ins.top > 0 && slack >= ins.top - 4;
    const hostBottom = ins.bottom > 0 && slack >= (hostTop ? ins.top : 0) + ins.bottom - 4;
    root.classList.toggle('host-top', hostTop);
    root.classList.toggle('host-bottom', hostBottom);
  }
  function measureViewport() {
    measureQueued = false;
    if (isShell()) {
      const vv = window.visualViewport;
      if (!(vv && vv.scale > 1.01)) {
        const h = Math.round(window.innerHeight);
        if (h > 120) root.style.setProperty('--app-h', h + 'px');
      }
      detectHostInsets();
      // the page itself must never stay scrolled (iOS can leave it offset after the keyboard or a rotation)
      if (!root.classList.contains('kb-open') && !touching && (window.scrollY || window.scrollX)) window.scrollTo(0, 0);
    }
    fitWelcome();
    if (typeof placeInd === 'function') placeInd();
  }
  function queueMeasure() {
    if (!measureQueued) {
      measureQueued = true;
      requestAnimationFrame(measureViewport);
    }
  }
  function settleMeasure() {
    queueMeasure();
    setTimeout(queueMeasure, 120);
    setTimeout(queueMeasure, 450);
    setTimeout(queueMeasure, 1000);
  }
  const isTextField = (n) =>
    !!n && (n.tagName === 'TEXTAREA' || (n.tagName === 'INPUT' && /^(text|search|number|email|url|tel|password)$/i.test(n.type || 'text')));
  function initViewport() {
    window.addEventListener('resize', queueMeasure);
    window.addEventListener('orientationchange', settleMeasure);
    window.addEventListener('pageshow', settleMeasure);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) settleMeasure();
    });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', queueMeasure);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueMeasure).catch(() => {});
    // iOS reports safe-area insets only some time after load (WebKit bug 191872): the probe's padding is the inset
    if (window.ResizeObserver) {
      const p = $('#sa-probe');
      if (p) new ResizeObserver(queueMeasure).observe(p, { box: 'border-box' });
    }
    // a hairline under the header once the content scrolls beneath it
    $('#main').addEventListener(
      'scroll',
      () => {
        if (!isShell()) return;
        const on = $('#main').scrollTop > 2;
        if (on !== document.body.classList.contains('scrolled')) document.body.classList.toggle('scrolled', on);
      },
      { passive: true },
    );
    // app layout: the page must never move under the finger; only real scroll areas may scroll,
    // and they don't hand the gesture over to the page at their ends
    let y0 = 0,
      x0 = 0;
    const scrollableAncestor = (n, dy) => {
      for (; n && n !== document.body && n !== root; n = n.parentElement) {
        if (n.nodeType !== 1) continue;
        const oy = getComputedStyle(n).overflowY;
        if ((oy === 'auto' || oy === 'scroll' || n.tagName === 'TEXTAREA') && n.scrollHeight > n.clientHeight + 1) {
          const atTop = n.scrollTop <= 0,
            atBottom = n.scrollTop + n.clientHeight >= n.scrollHeight - 1;
          if ((dy > 0 && !atTop) || (dy < 0 && !atBottom)) return n;
        }
      }
      return null;
    };
    document.addEventListener(
      'touchstart',
      (e) => {
        touching = true;
        if (e.touches.length === 1) {
          y0 = e.touches[0].clientY;
          x0 = e.touches[0].clientX;
        }
      },
      { passive: true },
    );
    const end = (e) => {
      if (!e.touches || !e.touches.length) {
        touching = false;
        queueMeasure();
      }
    };
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', end, { passive: true });
    document.addEventListener(
      'touchmove',
      (e) => {
        if (!isShell() || e.touches.length !== 1) return; // leave pinch-zoom alone
        const t = e.touches[0],
          dy = t.clientY - y0,
          dx = t.clientX - x0;
        if (Math.abs(dx) > Math.abs(dy)) return; // sideways swipes (jump bars, tables) are fine
        if (!scrollableAncestor(e.target, dy) && e.cancelable) e.preventDefault();
      },
      { passive: false },
    );
    window.addEventListener(
      'scroll',
      () => {
        if (isShell() && !touching && !root.classList.contains('kb-open') && (window.scrollY || window.scrollX)) queueMeasure();
      },
      { passive: true },
    );
    // typing (glossary search): hide the floating tab bar and let iOS scroll the field into view
    document.addEventListener('focusin', (e) => {
      if (isTextField(e.target) && mq('(pointer: coarse)')) root.classList.add('kb-open');
    });
    document.addEventListener('focusout', () => {
      setTimeout(() => {
        if (!isTextField(document.activeElement)) {
          root.classList.remove('kb-open');
          settleMeasure();
        }
      }, 60);
    });
    settleMeasure();
  }

  /* ---------- routing ---------- */
  function fromHash() {
    const h = viewOf((location.hash || '').slice(1));
    return VIEWS.includes(h) ? h : null;
  }
  function jumpTo(id, smooth = false) {
    const target = document.getElementById('g-' + id) || document.getElementById(id);
    if (!target) return;
    for (let node = target; node; node = node.parentElement) {
      if (node.matches('details.fold:not(#orig-d), details.pay-options')) node.open = true;
    }
    if (target.id === 'y-slips' && $('#y-boxes')) $('#y-boxes').open = true;
    const focus = target.querySelector(':scope > summary, :scope > #orig-d > summary, h2, h3') || target;
    if (!focus.matches('summary')) focus.tabIndex = -1;
    focus.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', behavior: smooth && !REDUCED ? 'smooth' : 'auto' });
  }
  function startView() {
    toTop();
    const heading = $('#main h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
  function go(target, push = true) {
    const [v0, sec] = String(target).split(':');
    const v = viewOf(v0);
    if (!VIEWS.includes(v)) return;
    const changed = v !== state.view;
    state.view = v;
    if (push && location.hash.slice(1) !== v) {
      try {
        location.hash = v;
      } catch (e) {
        /* ignore */
      }
    }
    if (changed && !sec) state.anim = 'soft';
    if (changed || sec) render();
    if (sec) requestAnimationFrame(() => jumpTo(sec));
    else startView();
  }
  function closeExample() {
    leaveDemo();
    state.view = 'pay';
    history.replaceState(null, '', location.pathname + location.search);
    render();
    toTop();
    $('.welcome [data-act="open"]')?.focus({ preventScroll: true });
  }
  window.addEventListener('hashchange', () => {
    if (!location.hash && state.demo) return closeExample();
    if (location.hash === '#demo') {
      if (state.slips.length) {
        history.replaceState(null, '', '#' + state.view);
        return;
      }
      state.demo = true;
      state.view = 'pay';
      state.anim = 'full';
      render();
      startView();
      return;
    }
    const v = fromHash() || 'pay';
    if (v !== state.view) {
      state.view = v;
      state.anim = 'soft';
      render();
      startView();
    }
  });

  /* ---------- interactions ---------- */
  let tipEl = null;
  function tip(el, x, y) {
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'tip';
      tipEl.setAttribute('role', 'tooltip');
      document.body.appendChild(tipEl);
    }
    tipEl.innerHTML = el.dataset.tip;
    tipEl.hidden = false;
    const r = tipEl.getBoundingClientRect();
    tipEl.style.left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x - r.width / 2)) + 'px';
    tipEl.style.top = (y - r.height - 14 < 8 ? y + 18 : y - r.height - 14) + 'px';
  }
  const hideTip = () => {
    if (tipEl) tipEl.hidden = true;
  };
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (el) tip(el, e.clientX, e.clientY);
    else hideTip();
  });
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (el && e.pointerType !== 'mouse') tip(el, e.clientX, e.clientY);
    else if (!el) hideTip();
  });
  window.addEventListener('scroll', hideTip, { passive: true, capture: true });

  function setFocusCat(cat) {
    const w = $('.waffle');
    if (w) {
      if (cat) w.dataset.focus = cat;
      else delete w.dataset.focus;
    }
    $$('.legend.hov li').forEach((li) => li.classList.toggle('on', li.dataset.cat === cat));
  }
  document.addEventListener('pointerover', (e) => {
    const li = e.target.closest && e.target.closest('.legend.hov li');
    if (li) setFocusCat(li.dataset.cat);
    else if (e.target.closest && !e.target.closest('.where')) setFocusCat(null);
  });
  document.addEventListener('focusin', (e) => {
    const li = e.target.closest && e.target.closest('.legend.hov li');
    setFocusCat(li ? li.dataset.cat : null);
  });

  function closeMenu(restoreFocus = false) {
    const m = $('#menu'),
      b = $('[data-act="menu"]');
    if (!m || m.hidden) return;
    const restore = restoreFocus || m.contains(document.activeElement);
    m.hidden = true;
    if (b) {
      b.setAttribute('aria-expanded', 'false');
      if (restore) b.focus({ preventScroll: true });
    }
  }
  document.addEventListener('focusin', (e) => {
    if (!e.target.closest('.menu-w')) closeMenu();
  });
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-go],[data-act],[data-lang],[data-scroll],a.tab');
    if (!t) {
      if (!(e.target.closest && e.target.closest('.menu-w'))) closeMenu();
      return;
    }
    if (t.matches('a.tab')) {
      e.preventDefault();
      go(t.dataset.view);
      return;
    }
    if (t.dataset.go) {
      const qa = t.closest('.qa, .history-open');
      if (qa) {
        const index = state.slips.findIndex((r) => r.id === Number(qa.dataset.record));
        if (index >= 0) selectRecord(index);
      }
      go(t.dataset.go);
      return;
    }
    if (t.dataset.scroll) {
      jumpTo(t.dataset.scroll, true);
      return;
    }
    if (t.dataset.lang) {
      const fromMenu = !!t.closest('#menu');
      const sections = $$('.view .fold:not(#orig-d), .pay-options').map((el) => [el.id, el.open]);
      const query = $('#gl-q')?.value;
      const searching = $('#g-glossary')?.dataset.search;
      state.lang = t.dataset.lang;
      store.set('pd-lang', state.lang);
      render();
      for (const [id, open] of sections) {
        const row = document.getElementById(id);
        if (row) row.open = open;
      }
      if (query && $('#gl-q')) {
        $('#gl-q').value = query;
        if (searching) $('#g-glossary').dataset.search = searching;
        $('#gl-q').dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (!$('#psheet').hidden) $('#psheet').innerHTML = sheetHtml();
      else if (fromMenu) $('[data-act="menu"]').focus({ preventScroll: true });
      else $(`.bar-tools > .seg [data-lang="${state.lang}"]`)?.focus({ preventScroll: true });
      return;
    }
    const a = t.dataset.act;
    if (a === 'leave-demo') return closeExample();
    if (a === 'open' || a === 'choose-pair') {
      if (state.loading) return;
      clearAskContext();
      if (t.dataset.then) {
        // A button in a historical answer belongs to that payment, even
        // when another payment for the same person is now selected.
        const turn = visibleChat().find((x) => x.id === Number(t.dataset.then));
        if (!turn || state.view !== 'ask') return;
        const source = turn.record;
        if (source !== rec()) {
          const index = state.slips.indexOf(source);
          if (index < 0) return;
          selectRecord(index);
          render();
        }
        if (a === 'choose-pair') {
          const chosen = turn.choices?.find((x) => x.id === Number(t.dataset.choice));
          if (!chosen || !state.slips.includes(chosen) || !related(chosen, source)) return;
          state.chat = state.chat.filter((x) => x !== turn);
          render();
          ask(turn.q, [source, chosen]);
          $('#ask-log .qa .q')?.focus({ preventScroll: true });
          return;
        }
        if (!turn.a.open) return;
        state.pendingAsk = { turn, analysis: source.A };
      }
      closeMenu();
      closeHelp();
      closeAlert();
      $('#file').click();
      warmPdf();
    } else if (a === 'pdfhelp') {
      closeMenu();
      closeAlert();
      openHelp();
    } else if (a === 'share') {
      closeMenu();
      closeAlert();
      if (BUILD.share) openSheet('share');
    } else if (a === 'menu') {
      const m = $('#menu');
      const open = m.hidden;
      m.hidden = !open;
      t.setAttribute('aria-expanded', String(open));
      if (open) {
        m.scrollTop = 0;
        const f = $$('button', m).find((el) => el.getClientRects().length);
        if (f) f.focus({ preventScroll: true });
      }
    } else if (a === 'priv') {
      state.priv = !state.priv;
      document.body.classList.toggle('private', state.priv);
      $$('[data-act="priv"]').forEach((b) => b.setAttribute('aria-pressed', String(state.priv)));
      const od = $('#orig-d');
      if (od) {
        od.open = false;
        resetOriginal(od);
      }
    } else if (a === 'reveal-original') {
      const od = t.closest('#orig-d');
      if (od && od.open && state.priv) {
        t.hidden = true;
        od.querySelector('summary').focus({ preventScroll: true });
        renderOriginal(true);
      }
    } else if (a === 'tax-open') {
      if (!readingForms) $('#tax-files').click();
    } else if (a === 'tax-remove') {
      cancelFormRead();
      if (rec()) taxForms.delete(rec().A);
      refreshForms();
      toast(PD.STR[state.lang].compareForms.removed);
    } else if (a === 'end-session') {
      cancelFormRead();
      clearAskContext();
      // Drop all in-memory state, including PDF reader workers, the agreement and the chat.
      closeMenu();
      location.reload();
    } else if (a === 'csv') {
      closeMenu();
      exportCsv();
    } else if (a === 'print') {
      closeMenu();
      printAll();
    } else if (a === 'install') {
      closeMenu();
      if (PD.Install) PD.Install.open();
    } else if (a === 'report') copyReport();
  });
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-sheet],[data-ph],[data-alert]');
    if (!t) return;
    if (t.dataset.alert === 'close') {
      closeAlert();
      return;
    }
    if (t.dataset.sheet === 'close') closeHelp();
    else if (t.dataset.ph) {
      state.helpMode = t.dataset.ph;
      const seg = $('#psheet .segc');
      if (seg) seg.style.setProperty('--i', state.helpMode === 'phone' ? 0 : 1);
      $$('#psheet [data-ph]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ph === state.helpMode)));
      const L = makeL(state.lang);
      const ol = $('#psheet .steps');
      if (ol) ol.innerHTML = (state.helpMode === 'phone' ? L.s.phoneSteps : L.s.computerSteps).map((x) => `<li>${esc(x)}</li>`).join('');
    }
  });
  document.addEventListener('change', (e) => {
    if (e.target.matches('[data-act="frequency"],[data-act="dates"]')) {
      const r = rec();
      if (!r || r.sample) return;
      const action = e.target.dataset.act;
      if (action === 'dates') {
        if (!r.datePages) return;
        r.dateOrder = e.target.value || undefined;
        r.parsed = PD.parsePayslip(r.datePages, { dateOrder: r.dateOrder });
        r.payPeriods = null;
      } else r.payPeriods = Number(e.target.value) || null;
      const previous = r.A;
      r.A = PD.analyze(r.parsed, { payPeriods: r.payPeriods });
      if (previous.meta.year === r.A.meta.year && taxForms.has(previous)) taxForms.set(r.A, taxForms.get(previous));
      taxForms.delete(previous);
      sortRecords(r);
      // Answers for this worker may reference the old date, amounts or comparison order.
      state.chat = state.chat.filter((x) => !related(x.record, r));
      render();
      const control = $(`[data-act="${action}"]`);
      if (control) {
        control.closest('details').open = true;
        control.focus({ preventScroll: true });
      }
      toast(makeL(state.lang).s.recalculated);
      return;
    }
    if (e.target.matches('[data-act="slip"]')) {
      selectRecord(+e.target.value);
      state.anim = 'soft';
      render();
      $('[data-act="slip"]')?.focus({ preventScroll: true });
      toTop();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.pendingAsk || state.loading) clearAskContext();
      closeMenu(true);
      hideTip();
      closeHelp();
      closeAlert();
    }
  });
  const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const box = ['#alert', '#psheet', '#sheet'].map((q) => $(q)).find((b) => b && !b.hidden && b.classList.contains('on'));
    if (!box) return;
    const f = [...box.querySelectorAll(FOCUSABLE)].filter(
      (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden',
    );
    if (!f.length) {
      e.preventDefault();
      return;
    }
    const i = f.indexOf(document.activeElement);
    if (i === -1 || (e.shiftKey && i === 0) || (!e.shiftKey && i === f.length - 1)) {
      e.preventDefault();
      (e.shiftKey ? f[f.length - 1] : f[0]).focus();
    }
  });
  // "skip to content": straight to the view, without changing the address (the hash names the view)
  document.addEventListener('click', (e) => {
    const k = e.target.closest && e.target.closest('a.skip');
    if (!k) return;
    e.preventDefault();
    const m = $('#main');
    if (m) m.focus();
  });

  function wireView() {
    const od = $('#orig-d');
    if (od)
      od.addEventListener('toggle', () => {
        if (!od.isConnected) return;
        if (!od.open) resetOriginal(od);
        else if (!state.priv) renderOriginal();
      });
  }

  function toast(msg, isErr) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toast.h);
    toast.h = setTimeout(
      () => {
        t.className = 'toast';
      },
      isErr ? 6000 : 2600,
    );
  }

  function resetOriginal(od) {
    // A late render must never put a previously revealed page back on screen.
    const box = od.querySelector('#orig-pages');
    box.replaceWith(box.cloneNode(false));
    delete od.querySelector('#orig-pages').dataset.done;
    od.querySelector('.original-confirm').hidden = !state.priv;
    od.querySelector('[data-act="reveal-original"]').hidden = false;
  }
  async function renderOriginal(confirmed = false) {
    const box = $('#orig-pages');
    if (!box || box.dataset.done || (state.priv && !confirmed)) return;
    box.dataset.done = '1';
    const current = rec();
    let task;
    try {
      const pdfjs = await loadPdfjs();
      if (!box.isConnected) return;
      task = pdfjs.getDocument({ data: current.bytes.slice(), isEvalSupported: false, verbosity: 0, useSystemFonts: true });
      const doc = await task.promise;
      for (const p of (current.pages || Array.from({ length: doc.numPages }, (_, i) => i)).map((n) => n + 1)) {
        const page = await doc.getPage(p);
        if (!box.isConnected) return;
        const w = Math.min(box.clientWidth || 600, 900);
        const vp0 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: (w / vp0.width) * Math.min(2, window.devicePixelRatio || 1) });
        const c = document.createElement('canvas');
        c.width = vp.width;
        c.height = vp.height;
        c.setAttribute('aria-label', `Page ${p}`);
        box.appendChild(c);
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp, canvas: c }).promise;
      }
    } catch (e) {
      box.textContent = PD.STR[state.lang].loadFail;
    } finally {
      if (task) await task.destroy().catch(() => {});
    }
  }

  /* ---------- CSV / print ---------- */
  function exportCsv() {
    const r = rec();
    if (!r) return;
    const L = makeL(state.lang, r.A.agreement, r.A.meta.year),
      A = r.A;
    const q = (v) => {
      const t = v == null ? '' : String(v);
      return /[",\n;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const rows = [['section', 'workday_line', 'plain_name', 'hours', 'rate', 'amount', 'ytd_hours', 'ytd_amount']];
    A.earnings.forEach((e) => rows.push(['earnings', e.desc, earningName(e, L), e.hours, e.rate, e.amount, e.ytdHours, e.ytd]));
    (A.taxRows || A.taxes).forEach((t) => rows.push(['taxes', t.desc, L.kind(t.kind), '', '', t.amount, '', t.ytd]));
    A.deductions.forEach((d) => rows.push(['deductions', d.desc, L.kind(dk(d.kind)), '', '', d.amount, '', d.ytd]));
    A.employer.forEach((e) => rows.push(['employer', e.desc, L.kind(e.kind), '', '', e.amount, '', e.ytd]));
    Object.values(A.taxableWages).forEach((t) => rows.push(['taxable_wages', t.desc, '', '', '', t.cur, '', t.ytd]));
    rows.push(['summary', 'gross', L.s.grossPay, A.hoursPaid, '', A.summary.gross, '', A.summary.grossYtd]);
    rows.push(['summary', 'net', L.s.netPay, '', '', A.summary.net, '', A.summary.netYtd]);
    const csv = '﻿' + rows.map((x) => x.map(q).join(',')).join('\r\n');
    const filename = `payslip-${A.meta.payDate || 'export'}${r.parsed.sample ? '-example' : ''}.csv`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function printAll() {
    state.printing = true;
    render();
    const done = () => {
      window.removeEventListener('afterprint', done);
      state.printing = false;
      render();
    };
    window.addEventListener('afterprint', done);
    setTimeout(() => {
      try {
        window.print();
      } catch (e) {
        done();
      }
    }, 60);
  }

  /* ---------- pdf.js ---------- */
  async function decodeEmbedded(id) {
    const b64 = document.getElementById(id).textContent.replace(/\s+/g, '');
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  }
  let pdfjsPromise = null;
  /* start loading the PDF reader as soon as someone shows intent: it then loads while the file picker is open */
  const warmPdf = () => {
    loadPdfjs().catch(() => {});
  };
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target.closest && e.target.closest('[data-act="open"]')) warmPdf();
    },
    { passive: true },
  );
  function loadPdfjs() {
    if (!pdfjsPromise)
      pdfjsPromise = (async () => {
        if (BUILD.pdfjs) {
          // GitHub Pages: the legacy build (for older phones) from the site's vendor folder; it parses on the main thread.
          const base = BUILD.pdfjs;
          try {
            window.pdfjsWorker = await import(base + 'pdf.worker.min.mjs');
            const pdfjs = await import(base + 'pdf.min.mjs');
            pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
            return pdfjs;
          } catch (e) {
            const err = new Error('net');
            err.cause = e;
            throw err;
          }
        }
        if (!('DecompressionStream' in window)) throw new Error('no-decompression');
        const [lib, worker] = await Promise.all([decodeEmbedded('pdfjs-lib'), decodeEmbedded('pdfjs-worker')]);
        const workerUrl = URL.createObjectURL(new Blob([worker], { type: 'text/javascript' }));
        const libUrl = URL.createObjectURL(new Blob([lib], { type: 'text/javascript' }));
        window.pdfjsWorker = await import(workerUrl);
        const pdfjs = await import(libUrl);
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        return pdfjs;
      })();
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
    return pdfjsPromise;
  }

  /* ---------- files ---------- */
  // what kind of file it is, so the message says what to do: a photo or screenshot, another kind of file, or a PDF
  const isPdf = (f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
  const isPicture = (f) => /^image\//i.test(f.type) || /\.(png|jpe?g|heic|heif|webp|gif|bmp|tiff?)$/i.test(f.name);
  function sortRecords(selected) {
    clearAskContext();
    state.slips.sort((a, b) => String(a.A.meta.payDate || '').localeCompare(String(b.A.meta.payDate || '')) || a.id - b.id);
    state.cur = selected ? state.slips.indexOf(selected) : state.slips.length - 1;
  }
  function comparisonPair({ turn, analysis }, opened) {
    const source = turn.record;
    if (source.sample) {
      // A demo has no real identity. Never mix the example and a real record.
      return opened.length === 2 && related(opened[0], opened[1]) ? opened : null;
    }
    if (rec() !== source || source.A !== analysis || !state.chat.includes(turn)) return null;
    const matches = opened.filter((r) => related(source, r));
    state.chat = state.chat.filter((x) => x !== turn);
    if (matches.length === 1) return [source, matches[0]];

    // Keep the question with its original employee. Only offer payments
    // from this import, identified by their session-local record IDs.
    const lang = turn.a.lang;
    const fr = lang === 'fr';
    const choose = fr ? 'Quel talon voulez-vous comparer à celui-ci?' : 'Which payslip do you want to compare with this one?';
    const unmatched = fr
      ? 'Je n’ai pas pu confirmer que le nom, le numéro d’employé et l’employeur correspondent. Ouvrez un autre talon.'
      : 'I couldn’t confirm a match for the name, employee ID and employer. Open another payslip.';
    turn.choices = matches;
    turn.a = { lang, intent: 'compare', paras: [matches.length ? choose : unmatched], open: !matches.length, links: [], chips: [] };
    state.chat.unshift(turn);
    return null;
  }
  async function handleFiles(files, request = null) {
    // Only a change event from the picker that started a comparison can
    // resume it. Drops and all other imports forget a cancelled request.
    const pending = request === state.pendingAsk ? request : null;
    clearAskContext();
    if (state.loading || !files?.length) return;
    const all = Array.from(files);
    const pdfs = all.filter(isPdf);
    const L0 = makeL(state.lang);
    const errors = all.filter((f) => !isPdf(f)).map((f) => ({ name: f.name, kind: isPicture(f) ? 'photo' : 'notPdf' }));
    if (!pdfs.length) return setErrs(errors);
    state.loading = true;
    closeAlert();
    if (!state.slips.length) {
      closeHelp();
      leaveDemo();
      render();
    } else toast(L0.s.reading);
    const revision = askRevision;
    let pdfjs;
    try {
      pdfjs = await loadPdfjs();
    } catch (e) {
      state.loading = false;
      return setErr(L0.s.alert.loadT, e && e.message === 'net' ? L0.s.loadFailNet : L0.s.loadFail);
    }
    const opened = [];
    let duplicates = 0;
    for (const f of pdfs) {
      let kind = 'notPayslip';
      try {
        const buf = new Uint8Array(await f.arrayBuffer());
        let pages;
        try {
          const data = await PD.extractPages(pdfjs, buf.slice());
          pages = data.pages;
          await data.doc.loadingTask.destroy();
        } catch (e) {
          if (e && e.name === 'PasswordException') kind = 'locked';
          throw e;
        }
        // no text at all: a scan or a photo saved as PDF
        if (pages.reduce((n, pg) => n + pg.items.length, 0) < 5) {
          kind = 'scan';
          throw new Error('no-text');
        }
        let ok = 0;
        // one file can hold several payslips: each is opened on its own, with its own pages
        for (const nums of PD.splitPayslips(pages)) {
          // Distinct documents and revisions always remain available. Only an identical file and page set is reused.
          const samePages = (r) => identicalPages(r, buf, nums);
          const duplicate = state.slips.some(samePages) || opened.some(samePages);
          if (duplicate) {
            duplicates++;
            ok++;
            continue;
          }
          const selected = nums.map((n) => pages[n]);
          const parsed = PD.parsePayslip(selected);
          await PD.unlockFor(parsed.header);
          const A = PD.analyze(parsed);
          if (!A.earnings.length || A.summary.gross == null) continue;
          const record = { id: nextRecord++, name: f.name, bytes: buf, pages: nums, parsed, A };
          if (parsed.header.dateChoices?.length > 1) {
            record.datePages = selected;
            record.dateChoices = parsed.header.dateChoices;
          }
          opened.push(record);
          ok++;
        }
        if (!ok) throw new Error('not-payslip');
      } catch {
        errors.push({ name: f.name, kind });
      }
    }
    state.loading = false;
    if (!opened.length) {
      if (errors.length) return setErrs(errors);
      return toast(L0.s.alreadyOpen(duplicates));
    }
    const turn = pending?.turn;
    // Preserve the reader's selection even if they changed it during a read.
    const selected =
      turn && !turn.record.sample ? rec() : opened.find((r) => !r.A.meta.payDate) || (opened.length === 1 ? opened[0] : null);
    const pair = pending && revision === askRevision && state.view === 'ask' && !errors.length ? comparisonPair(pending, opened) : null;
    state.slips.push(...opened);
    sortRecords(selected);
    if (state.view === 'guide') state.view = 'pay';
    if (location.hash.slice(1) !== state.view) {
      try {
        history.replaceState(null, '', '#' + state.view);
      } catch (e) {
        /* ignore */
      }
    }
    state.demo = false;
    state.anim = 'full';
    render();
    startView();
    if (pair) ask(turn.q, pair);
    if (pair || turn?.choices) $('#ask-log .qa .q')?.focus({ preventScroll: true });
    if (errors.length) alertFor(errors);
    else toast([L0.s.opened(opened.length), duplicates ? L0.s.alreadyOpen(duplicates) : ''].filter(Boolean).join(' · '));
  }
  /* one popup for the files that couldn't be opened: what each kind of problem is and what to do about it */
  function alertFor(errors) {
    const a = makeL(state.lang).s.alert;
    const kinds = [...new Set(errors.map((e) => e.kind))];
    if (kinds.length === 1)
      return showAlert(
        a[kinds[0] + 'T'],
        a[kinds[0]],
        errors.map((e) => e.name),
      );
    showAlert(
      a.mixedT,
      kinds
        .map((k) =>
          `${errors
            .filter((e) => e.kind === k)
            .map((e) => e.name)
            .join(', ')} : ${a[k + 'T']}. ${a[k]}`.replace(' : ', state.lang === 'fr' ? ' : ' : ': '),
        )
        .join('\n'),
    );
  }
  function setErrs(errors) {
    state.loading = false;
    if (!state.slips.length) {
      leaveDemo();
      render();
      toTop();
    }
    alertFor(errors);
  }
  /* reading a file from the example goes back to the welcome screen, where progress and errors are shown */
  function leaveDemo() {
    if (!state.demo) return;
    clearAskContext();
    state.demo = false;
    state.chat = [];
    if (location.hash === '#demo') {
      try {
        history.replaceState(null, '', '#pay');
      } catch (e) {
        /* ignore */
      }
    }
  }
  function setErr(title, text, files) {
    state.loading = false;
    if (!state.slips.length) {
      leaveDemo();
      render();
      toTop();
    }
    showAlert(title, text, files);
  }

  /* ---------- a problem with a file: a popup over the screen, so nothing underneath moves ---------- */
  let alertFocus = null,
    alertVersion = 0;
  function showAlert(title, text, files = []) {
    const s = makeL(state.lang).s,
      box = $('#alert');
    if (!box) return;
    const version = ++alertVersion;
    alertFocus = document.activeElement;
    box.innerHTML = `<div class="al-bg" data-alert="close"></div>
      <section class="alert" role="alertdialog" aria-modal="true" aria-labelledby="al-t" aria-describedby="al-d" tabindex="-1">
        <button class="iconbtn al-x" data-alert="close" aria-label="${esc(s.close)}">${I.x}</button>
        <span class="al-ic" aria-hidden="true">${I.warn}</span>
        <h2 id="al-t">${esc(title)}</h2>
        <p id="al-d">${esc(text)}</p>
        ${files.length ? `<p class="al-f">${esc(s.alert.files(files.length, files.join(', ')))}</p>` : ''}
      </section>`;
    box.hidden = false;
    document.documentElement.classList.add('alert-open');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (version !== alertVersion) return;
        box.classList.add('on');
        const d = box.querySelector('.alert');
        if (d) d.focus({ preventScroll: true });
      }),
    );
  }
  function closeAlert() {
    const box = $('#alert');
    if (!box || box.hidden) return;
    const version = ++alertVersion;
    box.classList.remove('on');
    document.documentElement.classList.remove('alert-open');
    setTimeout(() => {
      if (version === alertVersion) {
        box.hidden = true;
        box.innerHTML = '';
      }
    }, 320);
    if (alertFocus && alertFocus.focus && document.contains(alertFocus)) alertFocus.focus({ preventScroll: true });
  }

  /* drag & drop anywhere */
  let dragDepth = 0;
  const ov = () => $('#dropov');
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    ov().hidden = false;
    warmPdf();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) ov().hidden = true;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    ov().hidden = true;
    handleFiles(e.dataTransfer?.files);
  });

  /* ---------- boot ---------- */
  function boot() {
    state.view = fromHash() || 'pay';
    if (location.hash === '#demo') {
      state.demo = true;
      state.anim = 'full';
    }
    try {
      const P = PD.SAMPLE;
      state.sample = { name: 'example', bytes: null, parsed: P, A: PD.analyze(P), sample: true };
    } catch {
      state.sample = null;
    }
    $('#tax-files').addEventListener('change', (e) => {
      const files = Array.from(e.target.files);
      e.target.value = '';
      compareForms(files);
    });
    $('#file').addEventListener('cancel', clearAskContext);
    $('#file').addEventListener('change', (e) => {
      handleFiles(e.target.files, state.pendingAsk);
      e.target.value = '';
    });
    $('#dropov').innerHTML = `<div>${I.upload}<p></p></div>`;
    const setOv = () => {
      $('#dropov p').textContent = PD.STR[state.lang].dropOverlay;
    };
    setOv();
    new MutationObserver(setOv).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    render();
    // the PDF reader is loaded when someone reaches for a file (see warmPdf), not during start-up or animations
    if (PD.Install)
      PD.Install.boot({
        lang: () => state.lang,
        toast,
        refresh: () => {
          const r = rec(),
            L = makeL(state.lang, r && r.A.agreement, r && r.A.meta.year);
          renderBar(L, r);
          renderTabs(L, r && r.A);
        },
      });
    initViewport();
    // Separate the sticky header from scrolled content.
    const sen = $('#top-sentinel');
    if (sen && 'IntersectionObserver' in window)
      new IntersectionObserver(([en]) => document.body.classList.toggle('scrolled', !en.isIntersecting)).observe(sen);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  async function copyReport() {
    const r = rec();
    if (!r) return;
    const L = makeL(state.lang),
      text = reportText(r.A, L);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0;top:0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch (err) {
        ok = false;
      }
      ta.remove();
    }
    state.lastReport = text;
    toast(ok ? L.s.report.copied : L.s.report.failed, !ok);
  }
  window.PDUI = { handleFiles, state, go, render, ask, report: () => rec() && reportText(rec().A, makeL(state.lang)) };
})();
