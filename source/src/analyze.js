/* Payslip decoder — turns the parsed layout into meaning: categories, plain-language
   explanations, money split, and independent verification checks. */
(function (G) {
  'use strict';
  const PD = (G.PD = G.PD || {});
  const key = PD.key;
  const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const sum = (a) => r2(a.reduce((s, v) => s + (v || 0), 0));
  const T = (en, fr) => (L) => (L.lang === 'fr' ? fr : en);
  PD.T = T;

  /* ---------- government parameters by year, Québec employee ----------
     A payslip is checked against the rules in force on its pay date, never today's.
     fed and qc may be a list of editions when a rate changed mid-year: each has the first pay date it applies to
     (federal 2025: the lowest rate went from 15% to 14% for pays from July 1). null: not included (not published yet,
     or not estimated); those checks are skipped with a notice and the rest still run. */
  PD.GOV = {
    // January 2027: CRA T4127, 124th edition, tables 8.1–8.9 and Revenu Québec TP-1015.F (2027-01).
    2027: {
      qpp: {
        rate: 0.063,
        base: 0.053,
        enh: 0.01,
        mga: 76700,
        exempt: 3500,
        truncateExemption: true,
        max: 4611.6,
        rate2: 0.04,
        mga2: 87400,
        max2: 428,
      },
      ei: { rate: 0.0129, mie: 70800, max: 913.32 },
      qpip: { rate: 0.0043, mie: 106000, max: 455.8 },
      fed: {
        th: [60044, 120088, 186157, 265203],
        rates: [0.14, 0.205, 0.26, 0.29, 0.33],
        k: [0, 3903, 10508, 16092, 26701],
        low: 0.14,
        bpa: 16879,
        cea: 1540,
        abatement: 0.165,
      },
      qc: { th: [56055, 112105, 136410], rates: [0.14, 0.19, 0.24, 0.2575], low: 0.14, bpa: 19549, workerRate: 0.06, workerMax: 1495 },
    },
    2026: {
      qpp: { rate: 0.063, base: 0.053, enh: 0.01, mga: 74600, exempt: 3500, max: 4479.3, rate2: 0.04, mga2: 85000, max2: 416 },
      ei: { rate: 0.013, mie: 68900, max: 895.7 },
      qpip: { rate: 0.0043, mie: 103000, max: 442.9 },
      fed: {
        th: [58523, 117045, 181440, 258482],
        rates: [0.14, 0.205, 0.26, 0.29, 0.33],
        low: 0.14,
        bpa: 16452,
        cea: 1501,
        abatement: 0.165,
      },
      qc: { th: [54345, 108680, 132245], rates: [0.14, 0.19, 0.24, 0.2575], low: 0.14, bpa: 18952, workerRate: 0.06, workerMax: 1450 },
    },
    2025: {
      qpp: { rate: 0.064, base: 0.054, enh: 0.01, mga: 71300, exempt: 3500, max: 4339.2, rate2: 0.04, mga2: 81200, max2: 396 },
      ei: { rate: 0.0131, mie: 65700, max: 860.67 },
      qpip: { rate: 0.00494, mie: 98000, max: 484.12 },
      fed: [
        {
          from: '2025-01-01',
          th: [57375, 114750, 177882, 253414],
          rates: [0.15, 0.205, 0.26, 0.29, 0.33],
          low: 0.15,
          bpa: 16129,
          cea: 1471,
          abatement: 0.165,
        },
        {
          from: '2025-07-01',
          th: [57375, 114750, 177882, 253414],
          rates: [0.14, 0.205, 0.26, 0.29, 0.33],
          low: 0.14,
          bpa: 16129,
          cea: 1471,
          abatement: 0.165,
        },
      ],
      qc: { th: [53255, 106495, 129590], rates: [0.14, 0.19, 0.24, 0.2575], low: 0.14, bpa: 18571, workerRate: 0.06, workerMax: 1420 },
    },
    2024: {
      qpp: { rate: 0.064, base: 0.054, enh: 0.01, mga: 68500, exempt: 3500, max: 4160, rate2: 0.04, mga2: 73200, max2: 188 },
      ei: { rate: 0.0132, mie: 63200, max: 834.24 },
      qpip: { rate: 0.00494, mie: 94000, max: 464.36 },
      fed: {
        th: [55867, 111733, 173205, 246752],
        rates: [0.15, 0.205, 0.26, 0.29, 0.33],
        low: 0.15,
        bpa: 15705,
        cea: 1433,
        abatement: 0.165,
      },
      qc: { th: [51780, 103545, 126000], rates: [0.14, 0.19, 0.24, 0.2575], low: 0.14, bpa: 18056, workerRate: 0.06, workerMax: 1380 },
    },
    2023: {
      qpp: { rate: 0.064, base: 0.054, enh: 0.01, mga: 66600, exempt: 3500, max: 4038.4 }, // no second contribution before 2024
      ei: { rate: 0.0127, mie: 61500, max: 781.05 },
      qpip: { rate: 0.00494, mie: 91000, max: 449.54 },
      fed: {
        th: [53359, 106717, 165430, 235675],
        rates: [0.15, 0.205, 0.26, 0.29, 0.33],
        low: 0.15,
        bpa: 15000,
        cea: 1368,
        abatement: 0.165,
      },
      qc: null, // Québec cut its two lowest rates for pays after June 30, 2023: tax estimate not attempted
    },
  };
  /* the edition in force on a pay date */
  const edition = (x, iso) => (Array.isArray(x) ? x.filter((e) => !iso || e.from <= iso).pop() || x[0] : x);

  // TP-1015.F (2027-01), p. 39: drop fractions of a cent from the per-pay exemption (52 pays give $67.30).
  PD.qppExemption = (qpp, n) => (qpp.truncateExemption ? Math.floor((100 * qpp.exempt) / n) / 100 : qpp.exempt / n);

  /* How many pay dates the pay date's year holds at this frequency: weekly pays fall 53 times in some years
     (2025 had 53 Wednesdays), biweekly 27. Per-pay amounts (the QPP exemption, annualized income) divide by it. */
  PD.payDatesInYear = (iso, stepDays) => {
    if (!iso || !stepDays) return null;
    const t = Date.parse(iso + 'T12:00:00Z'),
      y = new Date(t).getUTCFullYear();
    let n = 0;
    for (let x = t; new Date(x).getUTCFullYear() === y; x -= stepDays * 864e5) n++;
    for (let x = t + stepDays * 864e5; new Date(x).getUTCFullYear() === y; x += stepDays * 864e5) n++;
    return n;
  };

  /* Revenu Québec's form of the same tax (TP-1015.F): rate × income − K, with K cut to the dollar as Revenu Québec
     publishes it (2026: 2 717, 8 151, 10 465). Workday follows it: with the exact K the estimate was 1–2¢ low. */
  const rqTax = (inc, th, rates) => {
    let i = 0;
    while (i < th.length && inc > th[i]) i++;
    let K = 0;
    for (let j = 1; j <= i; j++) K += (rates[j] - rates[j - 1]) * th[j - 1];
    return Math.max(0, rates[i] * inc - Math.floor(K + 1e-6));
  };
  PD.rqTax = rqTax;
  // Federal tax before credits. Use the CRA's published whole-dollar constants when supplied.
  PD.federalBracketTax = (inc, { th, rates, k }) => {
    if (k) {
      let i = 0;
      while (i < th.length && inc > th[i]) i++;
      return Math.max(0, rates[i] * inc - k[i]);
    }
    let tax = 0,
      prev = 0;
    for (let i = 0; i < rates.length; i++) {
      const top = i < th.length ? th[i] : Infinity;
      if (inc > prev) tax += (Math.min(inc, top) - prev) * rates[i];
      prev = top;
    }
    return tax;
  };

  /* ---------- classification ---------- */
  const EARN = [
    // hours recorded at $0 so the week adds up (unpaid absence): not a pay line to recalculate
    ['unpaid', /\babs\.?\s*n\.?\s*p\b|absence\s+non\s+pay|non\s+pay[ée]e?s?\b|sans\s+solde|unpaid|without\s+pay|\blwop\b/i],
    // "TEMPS 1.5", "T 1.5", "Temps supplémentaire 1.5", "Heures supplémentaires", "Overtime", "OT"
    ['overtime', /\b(temps\s*(supp\S*\s*)?\d+([.,]\d+)?\s*x?|t\s*1[.,]5|overtime|o\/?t|double|temps double)\b|\b(heures?|temps)\s+suppl?/i],
    ['evening', /prime\s+de\s+soir|evening|2e quart|second shift/i],
    ['night', /prime\s+de\s+nuit|night|3e quart|third shift/i],
    ['premium', /\bprime\b|premium|differential/i],
    ['vacationBank', /banque\s+de\s+vac|vacation\s+bank|vac\w*\s+pay(e|ée)/i],
    ['vacation', /vacances|vacation/i],
    ['holiday', /f[ée]ri[ée]|statutaire|holiday|\bstat\b/i],
    ['sick', /maladie|sick/i],
    ['bereavement', /deuil|bereavement/i],
    ['award', /award|prix|bonus|boni|gratification/i],
    ['retro', /r[ée]tro/i],
    ['misc', /divers|misc/i],
    ['regular', /r[ée]gul|regular|heures\s+norm/i],
  ];
  /* A workplace's own label spellings come from its agreement pack (ag.labels: { earn, ded, emp }, each a list of
     [pattern, kind]); they are tried first, then the generic rules here. */
  const own = (ag, part, d) => {
    const rules = ag && ag.labels && ag.labels[part];
    if (!rules) return null;
    for (const [re, kind] of rules) if (new RegExp(re, 'i').test(d)) return kind;
    return null;
  };
  const earnCat = (d, ag) => own(ag, 'earn', d) || (EARN.find(([, re]) => re.test(d)) || ['other'])[0];
  const otMult = (d) => {
    // the multiplier written in the label ("1.5", "2.0"), not the codes in brackets: "Temps double (01, 210)" is 2
    const m = d.replace(/\([^)]*\)/g, ' ').match(/(\d+(?:[.,]\d+)?)/);
    const v = m ? parseFloat(m[1].replace(',', '.')) : NaN;
    return v >= 1 && v <= 3 ? v : /double/i.test(d) ? 2 : 1.5;
  };

  const taxKind = (d) => {
    const k = key(d);
    if (/rrq\s*2|qpp\s*2|deuxieme cotisation/.test(k)) return 'qpp2';
    if (/cpp\s*2|rpc\s*2/.test(k)) return 'cpp2';
    if (/^ae\b|assurance-emploi|assurance emploi|^ei\b|employment insurance/.test(k)) return 'ei';
    if (/^rqap|assurance parentale|qpip/.test(k)) return 'qpip';
    if (/^cpp|^rpc|canada pension|regime de pensions du canada/.test(k)) return 'cpp';
    if (/^rrq|regime de rentes|qpp/.test(k)) return 'qpp';
    if (/^irf|^fit\b|federal/.test(k)) return 'fedTax';
    if (/^irp|^pit\b|provincial|quebec income/.test(k)) return 'qcTax';
    return 'otherTax';
  };
  const dedKind = (d, ag) => {
    const o = own(ag, 'ded', d);
    if (o) return o;
    const k = key(d);
    if (/syndic|union due|cotisation syndicale/.test(k)) return 'union';
    if (/pension|retraite|rpp|rrsp|reer/.test(k) && !/\ber\b|employeur|employer/.test(k)) return /reer|rrsp/.test(k) ? 'rrsp' : 'pension';
    if (/med|dent|sante|health/.test(k) && /ass|group|insur|assur/.test(k)) return 'medDent';
    if (/ass\.? ?groupe|assurance|insurance|life|vie/.test(k)) return 'life';
    if (/\bdons?\b|donation|charit|bienfaisance|centraide|united way/.test(k)) return 'charity';
    if (/solidarite|ftq|fondaction/.test(k)) return 'ftq';
    if (/virement|transfer|depot|deposit/.test(k)) return 'transfer';
    return 'other';
  };
  const empKind = (d, ag) => {
    const o = own(ag, 'emp', d);
    if (o) return o;
    const k = key(d);
    if (/pension|retraite|rpp/.test(k)) return 'erPension';
    if (/avantage|taxable benefit|benefit/.test(k)) return /prov/.test(k) ? 'provTB' : /fed/.test(k) ? 'fedTB' : 'bothTB';
    return 'erOther';
  };
  const TAX_RE = /^(ae|ei|irf|irp|rrq|rqap|qpp|qpip|cpp|rpc)\b|imp[oô]t sur le revenu|assurance-emploi|employment insurance|income tax/i;
  const TAXABLE_RE = /salaires\s+(assujettis|imposables)|taxable wages|subject wages|gross wages/i;

  function classifySections(parsed) {
    const res = { earnings: null, taxes: null, dedGroups: [], employer: null, taxable: null, absences: null };
    const titleSeen = {};
    for (const s of parsed.sections) {
      const roles = s.columns.map((c) => c.role);
      const descs = s.rows.map((r) => r.desc);
      const frac = (re) => (descs.length ? descs.filter((d) => re.test(d)).length / descs.length : 0);
      const tk = key(s.title);
      titleSeen[tk] = (titleSeen[tk] || 0) + 1;
      if (roles.includes('available') || roles.includes('accrued')) {
        res.absences = s;
        continue;
      }
      if (roles.includes('hours') && roles.includes('rate')) {
        res.earnings = s;
        continue;
      }
      if (frac(TAXABLE_RE) >= 0.5) {
        res.taxable = s;
        continue;
      }
      if (frac(TAX_RE) >= 0.5) {
        res.taxes = s;
        continue;
      }
      if (/employeur|employer/.test(tk) || titleSeen[tk] > 1 || descs.some((d) => /\bER\b|\bTB\b/.test(d))) {
        res.employer = s;
        continue;
      }
      res.dedGroups.push(s);
    }
    return res;
  }

  // Preserve legacy check statuses for the support report. The same evidence
  // and verdict feed the overview, detailed checks and both languages of Ask.
  function outcome(c) {
    if (c.status === 'warn') return 'different';
    if (c.outcome) return c.outcome;
    const incomeTax = c.id === 'fedTax' || c.id === 'qcTax';
    if (c.status === 'ok') return incomeTax ? 'estimate' : 'verified';
    if (c.status === 'okish') return 'close';
    if (incomeTax || c.id === 'qpp2') return 'different';
    return c.group === 'agreement' ? 'note' : 'unavailable';
  }
  const outcomeRank = { different: 0, unavailable: 1, close: 2, note: 3, estimate: 4, verified: 5 };
  PD.compareChecks = (a, b) => outcomeRank[a.outcome] - outcomeRank[b.outcome] || Number(b.status === 'warn') - Number(a.status === 'warn');
  PD.checkVerdict = function (A, L) {
    const fr = L.lang === 'fr',
      st = A.checkStats;
    const attention = A.checks.filter((c) => c.status !== 'ok').sort(PD.compareChecks);
    const parts = [];
    const add = (n, en, french) => {
      if (n) parts.push(`${n} ${(fr ? french : en).replaceAll('*', n === 1 ? '' : 's')}`);
    };
    add(st.verified, 'verified', 'vérification* conforme*');
    add(st.estimate, 'matching tax estimate*', 'estimation* d’impôt conforme*');
    add(st.close, 'approximate', 'résultat* approximatif*');
    add(st.different, 'difference*', 'écart*');
    add(st.unavailable, 'unavailable', 'vérification* impossible*');
    add(st.note, 'note*', 'note*');
    const headline = st.different
      ? T('Differences to review', 'Écarts à vérifier')
      : st.unavailable || !st.total
        ? T('Some checks could not run', 'Vérifications incomplètes')
        : st.review
          ? T('Checks with notes', 'Vérifications avec notes')
          : T('The checked amounts match', 'Les montants vérifiés concordent');
    return { headline: headline(L), summary: parts.join(' · '), attention, complete: st.total > 0 && !st.review };
  };

  // Pay periods are calendar intervals. A short February half is still semi-monthly.
  const cadence = (n) => (n === 53 ? 52 : n === 27 ? 26 : n);
  const endDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based
  function schedule(H, override) {
    const { periodStart: start, periodEnd: end, payDate } = H;
    const days = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 864e5) + 1 : null;
    const payPeriods = [12, 24, 26, 27, 52, 53].includes(override) ? override : null;
    const Ps = [];
    if (payDate && payPeriods) Ps.push(payPeriods);
    else if (payDate && days > 0) {
      const [y, m, d] = end.split('-').map(Number);
      const from = +start.slice(-2);
      if (start.slice(0, 7) === end.slice(0, 7)) {
        if ((from === 1 && d === 15) || (from === 16 && d === endDay(y, m))) Ps.push(24);
        if (from === 1 && d === endDay(y, m)) Ps.push(12);
      }
      if (days === 7 || days === 14) {
        const base = days === 7 ? 52 : 26;
        Ps.push(base);
        if (PD.payDatesInYear(payDate, days) === base + 1) Ps.push(base + 1);
      } else if (!Ps.length && days >= 28 && days <= 31) Ps.push(12);
    }
    const Pyear = Ps.length === 1 ? Ps[0] : null;
    const P = Ps.length && Ps.every((n) => cadence(n) === cadence(Ps[0])) ? cadence(Ps[0]) : null;
    return { days, payPeriods, P, Ps, Pyear, frequencyUncertain: !Pyear };
  }

  // Estimates use calendar months, preserving an end-of-month payday, including leap years.
  function futurePay(iso, P, n) {
    if (P === 52 || P === 26) return new Date(Date.parse(iso) + n * (P === 52 ? 7 : 14) * 864e5).toISOString().slice(0, 10);
    const [y, m, d] = iso.split('-').map(Number);
    const eom = d === endDay(y, m);
    const step = P === 24 ? n + (d > 15 ? 1 : 0) : n * 2;
    const month = m + Math.floor(step / 2);
    const first = d <= 15 ? d : eom ? 15 : d - 15;
    const target = P === 12 ? (eom ? 31 : d) : step % 2 === 0 ? first : first === 15 ? 31 : first + 15;
    return new Date(Date.UTC(y, month - 1, Math.min(target, endDay(y, month)))).toISOString().slice(0, 10);
  }

  // Keep the printed rows for export and audit. Current corrections belong to the same plan.
  // Annual figures may repeat on multiple rows. Only combine duplicates if the printed total
  // supports the interpretation, otherwise leave that plan's YTD unverified.
  function taxTotals(rows, printed) {
    const groups = new Map();
    rows.forEach((t) => {
      const k = t.kind === 'otherTax' ? t : t.kind;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    });
    const all = [...groups.values()];
    const reference = rows.every((r) => r.ytd != null) && printed != null ? Math.round(100 * printed) : null;
    const repeated = (g) => g.length > 1 && g.every((t) => t.ytd === g[0].ytd);
    const raw = Math.round(100 * sum(rows.map((r) => r.ytd)));
    const distinct = Math.round(100 * sum(all.flatMap((g) => (repeated(g) ? [g[0]] : g)).map((r) => r.ytd)));
    return all.map((g) => {
      if (g.length === 1) return g[0];
      const ytd =
        reference === raw ? sum(g.map((r) => r.ytd)) : reference === distinct ? (repeated(g) ? g[0].ytd : sum(g.map((r) => r.ytd))) : null;
      return {
        kind: g[0].kind,
        desc: g.map((r) => r.desc).join(' + '),
        amount: g.every((r) => r.amount != null) ? sum(g.map((r) => r.amount)) : null,
        ytd,
        components: g,
      };
    });
  }

  // Revenu Québec, Insurance Plans: private health services (J) and group life (L) are
  // different benefits. A generic provincial taxable-benefit line does not identify the plan.
  function benefitBox(r) {
    if (!['provTB', 'bothTB'].includes(r.kind)) return null;
    const d = key(r.desc);
    const health = /\b(health|dental|medical|phsp|maladie|sante|dentaire|medicaments?)\b/.test(d);
    const life = /\bgroup life\b|\blife insurance\b|\bassurance[- ]vie\b/.test(d);
    return life === health ? null : life ? 'L' : 'J';
  }

  /* ---------- main ---------- */
  PD.analyze = function analyze(parsed, opts = {}) {
    const H = parsed.header || {};
    const sec = classifySections(parsed);
    const year = +(H.payDate || H.periodEnd || '').slice(0, 4) || null;
    const gov = PD.GOV[year] || null;
    const timing = schedule(H, opts.payPeriods);
    const { P, Ps } = timing;
    // an agreement opened through a fallback spelling applies only if the main hourly rate is on its scale (findAgreement)
    const pay = {
      rows: ((sec.earnings && sec.earnings.rows) || []).map((r) => ({
        rate: r.values && r.values.rate,
        hours: r.values && r.values.hours,
      })),
      date: H.periodStart || H.payDate,
    };
    const ag = opts.agreement === false ? null : PD.findAgreement(H, pay);
    const A = { meta: { ...H, ...timing, year, rulesDate: H.payDate || H.periodEnd || null }, gov, agreement: ag, checks: [], notes: [] };
    // a check's title states what was checked; `close` (within a dollar) and `bad` (anything else) say how it came out
    const chk = ({ close, bad, ...c }) =>
      A.checks.push({ ...c, title: c.status === 'okish' && close ? close : !['ok', 'okish'].includes(c.status) && bad ? bad : c.title });

    /* summary columns */
    const cols = (parsed.summary && parsed.summary.columns) || [];
    const findCol = (re) => cols.find((c) => re.test(key(c.label)));
    const grossCol = findCol(/\bbrute?\b|\bgross\b/);
    const netCol = findCol(/\bnet(te)?\b/);
    const taxCol = cols.find((c) => /impot|tax/.test(key(c.label)) && !/deduction|retenue|revenu/.test(key(c.label)));
    const otherCols = cols.filter((c) => c !== grossCol && c !== netCol && c !== taxCol);
    A.summary = {
      gross: grossCol?.current ?? null,
      grossYtd: grossCol?.ytd ?? null,
      net: netCol?.current ?? null,
      netYtd: netCol?.ytd ?? null,
      taxes: taxCol?.current ?? null,
      taxesYtd: taxCol?.ytd ?? null,
      groups: otherCols.map((c) => ({ label: c.label, current: c.current, ytd: c.ytd })),
      columns: cols,
    };
    const S = A.summary;

    /* ---- earnings ---- */
    const er = sec.earnings ? sec.earnings.rows : [];
    A.earnings = er.map((r) => {
      const v = r.values;
      const cat = earnCat(r.desc, ag);
      const codes = (r.desc.match(/\(([^)]*)\)\s*$/) || [])[1];
      const base = r.desc.replace(/\s*\([^)]*\)\s*$/, '').trim();
      const truncated = /\([^)]*$|-$/.test(r.desc);
      const current = !!(v.amount || v.hours);
      const retro = cat === 'retro' || !!(r.dates && H.periodStart && r.dates.to < H.periodStart);
      return {
        retro,
        desc: r.desc,
        base,
        codes: codes ? codes.split(/\s*,\s*/) : null,
        truncated,
        cat,
        mult: cat === 'overtime' ? otMult(r.desc) : null,
        dates: r.dates || null,
        hours: v.hours ?? null,
        rate: v.rate ?? null,
        amount: v.amount ?? null,
        ytdHours: v.ytdHours ?? null,
        ytd: v.ytd ?? null,
        current,
        notes: [],
      };
    });
    const curE = A.earnings.filter((e) => e.current);
    const HOUR_CATS = ['regular', 'overtime', 'vacation', 'holiday', 'sick', 'bereavement'];
    // Back pay affects this deposit but doesn't add work or paid leave to the current period.
    const currentHours = curE.filter((e) => !e.retro && HOUR_CATS.includes(e.cat));
    const prior = curE.filter((e) => e.retro);
    A.retroHours = sum(prior.filter((e) => HOUR_CATS.includes(e.cat) || e.cat === 'retro').map((e) => e.hours));
    A.retroAmount = sum(prior.map((e) => e.amount));
    A.hoursPaid = sum(currentHours.map((e) => e.hours));
    A.hoursWorked = sum(currentHours.filter((e) => ['regular', 'overtime'].includes(e.cat)).map((e) => e.hours));
    A.hoursByCat = HOUR_CATS.map((c) => ({ cat: c, hours: sum(currentHours.filter((e) => e.cat === c).map((e) => e.hours)) })).filter(
      (x) => x.hours > 0,
    );
    A.earningsTotal = { current: sum(A.earnings.map((e) => e.amount)), ytd: sum(A.earnings.map((e) => e.ytd)) };
    // primary hourly rate = regular rate with the most hours this period
    const regs = curE.filter((e) => e.cat === 'regular' && e.rate && !e.retro); // back pay for an earlier period isn't the rate
    const byRate = {};
    regs.forEach((e) => (byRate[e.rate] = (byRate[e.rate] || 0) + (e.hours || 0)));
    A.mainRate = +Object.keys(byRate).sort((a, b) => byRate[b] - byRate[a])[0] || null;
    // one-off amounts (a bonus or award, back pay for an earlier period): payroll usually taxes them on their own
    A.oneOff = curE.filter((e) => e.amount && (e.retro || ['award', 'retro'].includes(e.cat)));

    // YTD by category
    const cats = {};
    for (const e of A.earnings) {
      const c = ['evening', 'night', 'premium'].includes(e.cat)
        ? 'premiums'
        : ['award', 'misc', 'retro', 'vacationBank', 'other', 'bereavement'].includes(e.cat)
          ? 'other'
          : e.cat;
      cats[c] = cats[c] || { hours: 0, amount: 0, cur: 0 };
      if (c !== 'premiums') cats[c].hours = r2(cats[c].hours + (e.ytdHours || 0));
      cats[c].amount = r2(cats[c].amount + (e.ytd || 0));
      cats[c].cur = r2(cats[c].cur + (e.amount || 0));
    }
    A.ytdByCat = cats;

    /* ---- taxes ---- */
    A.taxRows = (sec.taxes ? sec.taxes.rows : []).map((r) => ({
      desc: r.desc,
      kind: taxKind(r.desc),
      amount: r.values.amount ?? null,
      ytd: r.values.ytd ?? null,
    }));
    A.taxes = taxTotals(A.taxRows, S.taxesYtd ?? sec.taxes?.total?.values.ytd);
    A.taxesTotal = { current: sum(A.taxes.map((t) => t.amount)), ytd: sum(A.taxes.map((t) => t.ytd)) };
    const tx = (k) => A.taxes.find((t) => t.kind === k);
    // Québec payslips carry QPP and QPIP; elsewhere CPP and a provincial tax line.
    const tkinds = new Set(A.taxes.map((t) => t.kind));
    const qcPlan = tkinds.has('qpp') || tkinds.has('qpp2') || tkinds.has('qpip') || A.taxes.some((t) => /\bqc\b|quebec/.test(key(t.desc)));
    const cppPlan = A.taxes.some((t) => ['cpp', 'cpp2'].includes(t.kind) && (t.amount || t.ytd));
    // A worker with two jurisdictions needs the separate provincial earnings bases.
    A.province = qcPlan ? (cppPlan ? 'mixed' : 'QC') : A.taxes.length ? 'other' : null;
    if (A.province === 'other')
      [...A.taxRows, ...A.taxes].forEach((t) => {
        if (t.kind === 'qcTax') t.kind = 'provTax';
      });
    const INCOME_TAX = ['fedTax', 'qcTax', 'provTax'];

    /* ---- deductions ---- */
    A.dedGroups = sec.dedGroups.map((g) => {
      const rows = g.rows.map((r) => ({
        desc: r.desc,
        kind: dedKind(r.desc, ag),
        amount: r.values.amount ?? null,
        ytd: r.values.ytd ?? null,
      }));
      const pre = rows.filter((x) => ['pension', 'union', 'rrsp'].includes(x.kind)).length;
      return {
        title: g.title,
        rows,
        total: g.total ? g.total.values : null,
        pretax: pre > 0 && pre >= rows.length / 2,
        sum: sum(rows.map((x) => x.amount)),
        sumYtd: sum(rows.map((x) => x.ytd)),
      };
    });
    A.deductions = A.dedGroups.flatMap((g) => g.rows.map((x) => ({ ...x, group: g.title })));
    const ded = (k) => A.deductions.filter((d) => d.kind === k);
    const dedSum = (k) => sum(ded(k).map((d) => d.amount));

    /* ---- employer ---- */
    A.employer = (sec.employer ? sec.employer.rows : []).map((r) => ({
      desc: r.desc,
      kind: empKind(r.desc, ag),
      amount: r.values.amount ?? null,
      ytd: r.values.ytd ?? null,
    }));
    const emp = (k) => A.employer.filter((e) => e.kind === k);

    /* ---- taxable wages ---- */
    const tw = {};
    for (const r of sec.taxable ? sec.taxable.rows : []) {
      const k = key(r.desc);
      const jur = /irf|federal/.test(k) ? 'fed' : /irp|provinc|quebec/.test(k) ? 'prov' : null;
      const typ = /assujetti|subject|gross/.test(k) ? 'subject' : /imposable|taxable/.test(k) ? 'taxable' : null;
      if (jur && typ)
        tw[jur + typ[0].toUpperCase() + typ.slice(1)] = { cur: r.values.amount ?? null, ytd: r.values.ytd ?? null, desc: r.desc };
    }
    A.taxableWages = tw;

    /* ---- other blocks ---- */
    A.absences = (sec.absences ? sec.absences.rows : []).map((r) => ({ desc: r.desc, ...r.values }));
    A.vacation = parsed.vacation || [];
    A.withholding = parsed.withholding || [];
    A.payments = parsed.payments || [];
    const claim = (re) => {
      const w = A.withholding.find((x) => re.test(key(x.label)));
      return w || null;
    };
    const claimRow = claim(/montant total|total claim|claim amount/);
    A.claims = { fed: claimRow ? claimRow.federal : null, prov: claimRow ? claimRow.provincial : null };
    const extraRow = claim(/supplementaire|additional/);
    A.extraTax = { fed: extraRow ? extraRow.federal || 0 : 0, prov: extraRow ? extraRow.provincial || 0 : 0 };
    const nonZeroOther = A.withholding.filter(
      (w) => w !== claimRow && w !== extraRow && ((w.federal || 0) !== 0 || (w.provincial || 0) !== 0),
    );

    /* ---- money split (where the gross went) ---- */
    const incomeTax = sum(A.taxes.filter((t) => INCOME_TAX.includes(t.kind)).map((t) => t.amount));
    const govPlans = sum(A.taxes.filter((t) => !INCOME_TAX.includes(t.kind)).map((t) => t.amount));
    const pensionUnion = sum(A.deductions.filter((d) => ['pension', 'union', 'rrsp', 'ftq'].includes(d.kind)).map((d) => d.amount));
    const benefitsOther = sum(A.deductions.filter((d) => !['pension', 'union', 'rrsp', 'ftq'].includes(d.kind)).map((d) => d.amount));
    A.split = [
      { id: 'net', amount: S.net },
      { id: 'incomeTax', amount: incomeTax },
      { id: 'gov', amount: govPlans },
      { id: 'pensionUnion', amount: pensionUnion },
      { id: 'benefitsOther', amount: benefitsOther },
    ];
    const ytdIncomeTax = sum(A.taxes.filter((t) => INCOME_TAX.includes(t.kind)).map((t) => t.ytd));
    A.splitYtd = [
      { id: 'net', amount: S.netYtd },
      { id: 'incomeTax', amount: ytdIncomeTax },
      { id: 'gov', amount: r2(A.taxesTotal.ytd - ytdIncomeTax) },
      {
        id: 'pensionUnion',
        amount: sum(A.deductions.filter((d) => ['pension', 'union', 'rrsp', 'ftq'].includes(d.kind)).map((d) => d.ytd)),
      },
      {
        id: 'benefitsOther',
        amount: sum(A.deductions.filter((d) => !['pension', 'union', 'rrsp', 'ftq'].includes(d.kind)).map((d) => d.ytd)),
      },
    ];

    /* ---- ledger: every dollar from gross to net ---- */
    const order = ['fedTax', 'qcTax', 'provTax', 'qpp', 'qpp2', 'cpp', 'cpp2', 'ei', 'qpip', 'otherTax'];
    PD.TAX_ORDER = order;
    const dOrder = ['pension', 'rrsp', 'union', 'life', 'medDent', 'charity', 'ftq', 'transfer', 'other'];
    const ledgerItems = [
      ...A.taxes
        .slice()
        .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
        .map((t) => ({ type: 'tax', kind: t.kind, desc: t.desc, amount: t.amount })),
      ...A.deductions
        .slice()
        .sort((a, b) => dOrder.indexOf(a.kind) - dOrder.indexOf(b.kind))
        .map((d) => ({ type: 'ded', kind: d.kind, desc: d.desc, amount: d.amount })),
    ].filter((x) => x.amount);
    let run = S.gross || 0;
    A.ledger = ledgerItems.map((x) => {
      run = r2(run - x.amount);
      return { ...x, after: run };
    });

    /* ---- the codes in parentheses: one line per set of Workday worktag values ---- */
    const codeKey = (e) => (e.codes ? e.codes.join(', ') : null);
    const codeMap = {};
    for (const e of A.earnings) {
      const k = codeKey(e);
      if (!k) continue;
      const c = (codeMap[k] = codeMap[k] || {
        code: k,
        parts: e.codes,
        cats: new Set(),
        curHours: 0,
        curAmount: 0,
        ytdHours: 0,
        ytdAmount: 0,
        regHours: 0,
        regAmount: 0,
        rates: new Set(),
        hits: [],
      });
      c.cats.add(e.cat);
      c.curHours = r2(c.curHours + (e.hours || 0));
      c.curAmount = r2(c.curAmount + (e.amount || 0));
      c.ytdHours = r2(c.ytdHours + (e.ytdHours || 0));
      c.ytdAmount = r2(c.ytdAmount + (e.ytd || 0));
      if (e.cat === 'regular') {
        c.regHours = r2(c.regHours + (e.ytdHours || 0));
        c.regAmount = r2(c.regAmount + (e.ytd || 0));
      }
      if (e.current && e.rate && e.cat === 'regular') c.rates.add(e.rate);
    }
    A.codes = Object.values(codeMap)
      .map((c) => ({
        ...c,
        cats: [...c.cats],
        rates: [...c.rates],
        current: c.curHours > 0 || c.curAmount !== 0,
        avgRegRate: c.regHours ? r2(c.regAmount / c.regHours) : null,
      }))
      .sort((a, b) => b.current - a.current || b.ytdHours - a.ytdHours);
    const groupsBySecond = {};
    A.codes.forEach((c) => {
      const g = c.parts[c.parts.length - 1];
      groupsBySecond[g] = groupsBySecond[g] || { code: g, ytdHours: 0, current: false, members: [] };
      groupsBySecond[g].ytdHours = r2(groupsBySecond[g].ytdHours + c.ytdHours);
      groupsBySecond[g].current = groupsBySecond[g].current || c.current;
      groupsBySecond[g].members.push(c.code);
    });
    A.codeGroups = Object.values(groupsBySecond).sort((a, b) => b.current - a.current || b.ytdHours - a.ytdHours);
    // Paid holidays come in date order, so their split across codes dates a change of code.
    A.codeTimeline = null;
    if (ag && year && H.periodEnd) {
      const holi = {};
      A.earnings
        .filter((e) => e.cat === 'holiday' && e.codes && e.ytdHours > 0)
        .forEach((e) => {
          const k = codeKey(e);
          holi[k] = (holi[k] || 0) + e.ytdHours;
        });
      const keys = Object.keys(holi);
      const dates = PD.holidaysIn(year, ag.holidayIds).filter((d) => d <= H.periodEnd);
      const totalDays = keys.reduce((s2, k) => s2 + holi[k], 0) / 8;
      if (keys.length === 2 && Number.isInteger(totalDays) && totalDays === dates.length) {
        const curKeys = new Set(A.codes.filter((c) => c.current).map((c) => c.code));
        const later = keys.find((k) => curKeys.has(k));
        const earlier = keys.find((k) => k !== later);
        if (later && earlier && Number.isInteger(holi[earlier] / 8)) {
          const n = holi[earlier] / 8;
          A.codeTimeline = { from: earlier, to: later, nFrom: n, nTo: dates.length - n, lastFrom: dates[n - 1], firstTo: dates[n] };
        }
      }
    }

    /* ---- year-end tax slips so far (T4 / RL-1 boxes), from year-to-date amounts ---- */
    const ysum = (arr) => (arr.length && arr.every((x) => x.ytd != null) ? sum(arr.map((x) => x.ytd)) : null);
    const tY = (k) => ysum(A.taxes.filter((t) => t.kind === k));
    const dY = (k) => ysum(A.deductions.filter((d) => d.kind === k));
    const eY = (k) => ysum(A.employer.filter((e) => e.kind === k));
    const capped = (v, cap) => (v == null ? null : cap ? Math.min(v, cap) : v);
    // pensionable pay goes up to the second ceiling once a second QPP contribution is paid (T4 box 26, RL-1 box G, from 2024)
    const qppCap = gov && gov.qpp ? (gov.qpp.mga2 && tY('qpp2') > 0 ? gov.qpp.mga2 : gov.qpp.mga) : null;
    // since 2024 the RL-1 has box B.A for the QPP contribution and B.B for the second one; before, box B
    const rl1Qpp = year >= 2024 ? ['B.A', 'B.B'] : ['B', null];
    const fedSubjY = tw.fedSubject ? tw.fedSubject.ytd : S.grossYtd;
    const provSubjY = tw.provSubject ? tw.provSubject.ytd : S.grossYtd;
    const employeePension = dY('pension');
    const employerPension = eY('erPension');
    const estimates = {
      t4: [
        ['14', 'empIncome', fedSubjY],
        ['17', 'qpp', tY('qpp')],
        ['17A', 'qpp2', tY('qpp2')],
        ['18', 'ei', tY('ei')],
        ['20', 'rpp', dY('pension')],
        ['22', 'fedTax', tY('fedTax')],
        ['24', 'eiInsurable', capped(S.grossYtd, gov && gov.ei && gov.ei.mie)],
        ['26', 'qppPensionable', capped(provSubjY, qppCap)],
        ['44', 'union', dY('union')],
        ['46', 'donations', dY('charity')],
        ['52', 'pa', employeePension != null && employerPension != null ? Math.round(employeePension + employerPension) : null],
        ['55', 'qpip', tY('qpip')],
        ['56', 'qpipInsurable', capped(S.grossYtd, gov && gov.qpip && gov.qpip.mie)],
        ['85', 'healthPremiums', dY('medDent')],
      ],
      rl1: [
        ['A', 'empIncome', provSubjY],
        [rl1Qpp[0], 'qpp', tY('qpp')],
        [rl1Qpp[1], 'qpp2', tY('qpp2')],
        ['C', 'ei', tY('ei')],
        ['D', 'rpp', dY('pension')],
        ['E', 'qcTax', tY('qcTax')],
        ['F', 'union', dY('union')],
        ['G', 'qppPensionable', capped(provSubjY, qppCap)],
        ['H', 'qpip', tY('qpip')],
        ['I', 'qpipInsurable', capped(S.grossYtd, gov && gov.qpip && gov.qpip.mie)],
        ['J', 'employerHealth', ysum(A.employer.filter((r) => benefitBox(r) === 'J'))],
        ['L', 'employerLife', ysum(A.employer.filter((r) => benefitBox(r) === 'L'))],
        ['N', 'donations', dY('charity')],
        ['235', 'healthPremiums', dY('medDent')],
      ],
    };
    A.slips = {};
    A.slipBoxes = {};
    for (const [type, rows] of Object.entries(estimates)) {
      A.slipBoxes[type] = rows.map(([box]) => box).filter(Boolean);
      A.slips[type] = rows.filter(([box, , v]) => box && Number.isFinite(v));
      if (A.province !== 'QC') {
        // The remaining T4 values come straight from earnings, taxes or deductions.
        A.slips[type] = type === 'rl1' ? [] : A.slips[type].filter(([box]) => !['17', '17A', '24', '26', '55', '56'].includes(box));
      }
    }

    /* ============ CHECKS ============ */
    const near = (a, b, tol = 0.011) => a != null && b != null && Math.abs(a - b) <= tol;
    const fmt = (L, v) => L.money(v);

    // --- math ---
    const unavailable = (id, title, detail, group = 'math') => chk({ group, id, status: 'info', outcome: 'unavailable', title, detail });
    const seeOriginal = T(
      'Check the original PDF. The missing value was left out of this calculation.',
      'Consultez le PDF original. Cette vérification n’a pas pu être faite sans la valeur manquante.',
    );
    const warnings = parsed.warnings || [];
    if (warnings.some((w) => w.startsWith('dates-') || w === 'line-dates-invalid'))
      unavailable(
        'dates',
        T('Confirm the dates on the payslip', 'Confirmez les dates du talon'),
        T('A pay date or period could not be identified reliably.', 'Une date ou une période de paie demeure incertaine.'),
      );
    if (warnings.includes('number-ambiguous'))
      unavailable(
        'number',
        T('An amount or rate is ambiguous', 'Un montant ou un taux est ambigu'),
        T('Check the decimal separator in the original PDF.', 'Vérifiez le séparateur décimal dans le PDF original.'),
      );

    const amountMissing = curE.some((e) => e.amount == null && e.cat !== 'unpaid');
    // Compare each set of lines both to the printed subtotal (if present)
    // and to the summary. Use the same method for current and cumulative pay.
    const sections = [
      {
        id: 'earnSum',
        section: sec.earnings,
        col: grossCol,
        totals: A.earningsTotal,
        name: T('Earnings', 'Gains'),
        missing: amountMissing,
      },
      {
        id: 'taxSum',
        section: sec.taxes,
        col: taxCol,
        totals: A.taxesTotal,
        name: T('Taxes', 'Impôts'),
        missing: A.taxes.some((t) => t.amount == null),
        missingYtd: A.taxes.some((t) => t.ytd == null),
      },
      ...A.dedGroups.map((g, i) => ({
        id: 'dedSum' + i,
        section: sec.dedGroups[i],
        col: otherCols.find((c) => key(c.label) === key(g.title)) || otherCols[i],
        totals: { current: g.sum, ytd: g.sumYtd },
        name: () => g.title,
      })),
    ];
    const compareSection = (s, period, tolerance) => {
      const rows = s.totals[period];
      const printed = s.section?.total?.values[period === 'current' ? 'amount' : 'ytd'];
      const summary = s.col?.[period];
      const missing =
        !s.section || summary == null || (s.section.total && printed == null) || (period === 'current' ? s.missing : s.missingYtd);
      const matches = near(rows, summary, tolerance) && (printed == null || near(printed, rows, tolerance));
      const description = (L) => {
        const fr = L.lang === 'fr';
        const figures = [`${fr ? 'lignes' : 'lines'} ${fmt(L, rows)}`];
        if (printed != null) figures.push(`${fr ? 'sous-total imprimé' : 'printed subtotal'} ${fmt(L, printed)}`);
        if (summary != null) figures.push(`${fr ? 'sommaire' : 'summary'} ${fmt(L, summary)}`);
        return `${s.name(L)} · ${figures.join(' · ')}`;
      };
      return { missing, matches, description };
    };
    for (const s of sections) {
      const { missing, matches, description } = compareSection(s, 'current', 0.005);
      if (missing) {
        unavailable(
          s.id,
          (L) => (L.lang === 'fr' ? `${s.name(L)} · Données incomplètes` : `${s.name(L)} · Incomplete totals`),
          seeOriginal,
        );
      } else {
        chk({
          group: 'math',
          id: s.id,
          status: matches ? 'ok' : 'warn',
          title: (L) => `${s.name(L)} · ${L.lang === 'fr' ? 'Les totaux concordent' : 'Totals agree'}`,
          bad: (L) => `${s.name(L)} · ${L.lang === 'fr' ? 'Les totaux diffèrent' : 'Totals differ'}`,
          detail: description,
        });
      }
    }
    const hasSummary = (period) => [grossCol, netCol, taxCol, ...otherCols].every((c) => Number.isFinite(c?.[period]));
    if (!hasSummary('current')) {
      unavailable(
        'netCalc',
        S.net == null
          ? T('Current net pay is unreadable', 'La paie nette de cette période est illisible')
          : T('The pay summary is incomplete', 'Le sommaire de paie est incomplet'),
        seeOriginal,
      );
    } else {
      const calcNet = r2(S.gross - S.taxes - sum(S.groups.map((g) => g.current)));
      chk({
        group: 'math',
        id: 'netCalc',
        status: near(calcNet, S.net, 0.005) ? 'ok' : 'warn',
        title: T('Gross minus everything withheld equals net pay', 'Le brut moins tout ce qui est retenu donne la paie nette'),
        bad: T('Net pay differs from the calculated total', 'La paie nette diffère du total calculé'),
        detail: (L) =>
          [S.gross, S.taxes, ...S.groups.map((g) => g.current)].map((v) => fmt(L, v)).join(' − ') +
          ` = ${fmt(L, calcNet)} · ${L.lang === 'fr' ? 'net indiqué' : 'printed net'} ${fmt(L, S.net)}`,
      });
    }
    const ytdSections = sections.map((s) => compareSection(s, 'ytd', 0.02));
    if (!hasSummary('ytd') || ytdSections.some((s) => s.missing)) {
      unavailable('netYtd', T('Year-to-date totals are incomplete', 'Les cumuls annuels sont incomplets'), seeOriginal);
    } else {
      const calcNetY = r2(S.grossYtd - S.taxesYtd - sum(S.groups.map((g) => g.ytd)));
      const ytdOff = ytdSections.filter((s) => !s.matches);
      chk({
        group: 'math',
        id: 'netYtd',
        status: near(calcNetY, S.netYtd, 0.02) && !ytdOff.length ? 'ok' : 'warn',
        title: T('Year-to-date totals are consistent', 'Les cumuls annuels sont cohérents'),
        bad: T('Year-to-date totals differ', 'Les cumuls annuels diffèrent'),
        detail: (L) =>
          (L.lang === 'fr'
            ? `Net cumulé calculé ${fmt(L, calcNetY)} · net indiqué ${fmt(L, S.netYtd)}`
            : `Calculated YTD net ${fmt(L, calcNetY)} · printed YTD net ${fmt(L, S.netYtd)}`) +
          ytdOff.map((s) => '. ' + s.description(L)).join(''),
      });
    }
    if (A.payments.length && (S.net == null || A.payments.some((p) => !Number.isFinite(p.amount)))) {
      unavailable(
        'deposit',
        T('The deposit could not be checked', 'Le dépôt n’a pas pu être vérifié'),
        S.net == null
          ? T('The current net pay is missing.', 'La paie nette de cette période est manquante.')
          : T('At least one payment amount is unreadable.', 'Au moins un montant de dépôt est illisible.'),
      );
    } else if (A.payments.length) {
      const dep = sum(A.payments.map((p) => p.amount));
      chk({
        group: 'math',
        id: 'deposit',
        status: near(dep, S.net, 0.005) ? 'ok' : 'warn',
        title: T('Deposits add up to net pay', 'Le total des dépôts correspond à la paie nette'),
        bad: T('Deposits differ from net pay', 'Le total des dépôts diffère de la paie nette'),
        detail: (L) => A.payments.map((p) => `${p.bank} ${fmt(L, p.amount)}`).join(' + ') + ` = ${fmt(L, dep)}`,
      });
    }
    const hourly = curE.filter((e) => e.hours && e.cat !== 'unpaid');
    const priced = hourly.filter((e) => e.rate != null && e.amount != null);
    const unpriced = hourly.filter((e) => e.rate == null || e.amount == null);
    if (unpriced.length)
      unavailable(
        'incompleteLines',
        (L) =>
          L.lang === 'fr'
            ? `Taux ou montant manquant pour ${unpriced.length} ligne${unpriced.length > 1 ? 's' : ''}`
            : `Missing rate or amount on ${unpriced.length} line${unpriced.length > 1 ? 's' : ''}`,
        (L) => unpriced.map((e) => `${e.desc} · ${L.num(e.hours)} h`).join(', '),
      );
    const lineBad = priced.filter((e) => !near(r2(e.hours * e.rate), e.amount, 0.011));
    const lineCount = priced.length;
    if (lineCount)
      chk({
        group: 'math',
        id: 'lineMath',
        status: lineBad.length ? 'warn' : 'ok',
        title: (L) =>
          L.lang === 'fr'
            ? `Heures × taux (${lineCount} ligne${lineCount > 1 ? 's' : ''} vérifiée${lineCount > 1 ? 's' : ''})`
            : `Hours × rate (${lineCount} line${lineCount > 1 ? 's' : ''} checked)`,
        detail: (L) =>
          lineBad.length
            ? lineBad.map((e) => `${e.desc} · ${L.num(e.hours)} × ${L.money(e.rate)} ≠ ${L.money(e.amount)}`).join('. ')
            : L.lang === 'fr'
              ? 'Les montants vérifiés concordent à un cent près.'
              : 'The amounts checked agree to within one cent.',
      });

    // --- government plans ---
    A.govChecks = {};
    const pens = tw.provSubject ? tw.provSubject.cur : S.gross;
    if (gov && S.gross != null && A.province === 'QC') {
      const prevYtd = (t) => r2(t.ytd - t.amount);
      const complete = (t) => t?.amount != null && t.ytd != null;
      const q = tx('qpp'),
        q2 = tx('qpp2'),
        e = tx('ei'),
        qp = tx('qpip');
      const qppAmt = q?.amount ?? 0,
        q2Amt = q2?.amount ?? 0;
      const ytdP = tw.provSubject ? tw.provSubject.ytd : S.grossYtd;
      const fedT = tx('fedTax'),
        qcT = tx('qcTax');
      const F = edition(gov.fed, H.payDate),
        Q = edition(gov.qc, H.payDate);
      const canQpp = complete(q) && gov.qpp && pens != null;
      const canFed =
        F &&
        fedT?.amount != null &&
        tw.fedTaxable?.cur != null &&
        A.claims.fed != null &&
        gov.qpp &&
        gov.ei &&
        gov.qpip &&
        complete(q) &&
        complete(e) &&
        complete(qp);
      const canQC = Q && qcT?.amount != null && tw.provTaxable?.cur != null && A.claims.prov != null;
      const maxed = (t, max) => t.ytd >= max;
      const qppFor = (n) =>
        r2(Math.min(Math.max(0, pens - PD.qppExemption(gov.qpp, n)) * gov.qpp.rate, Math.max(0, gov.qpp.max - prevYtd(q))));
      const fedFor = (n) => {
        const Aann = n * tw.fedTaxable.cur;
        const basic = PD.federalBracketTax(Aann, F);
        const K1 = F.low * A.claims.fed;
        // once a yearly maximum is reached (even during this pay), the CRA formula uses the maximum for the rest of the year
        const qppBaseMax = (gov.qpp.mga - gov.qpp.exempt) * gov.qpp.base;
        const qppBase = maxed(q, gov.qpp.max) ? qppBaseMax : Math.min(n * qppAmt * (gov.qpp.base / gov.qpp.rate), qppBaseMax);
        const eiC = maxed(e, gov.ei.max) ? gov.ei.max : Math.min(n * (e ? e.amount : 0), gov.ei.max);
        const qpC = maxed(qp, gov.qpip.max) ? gov.qpip.max : Math.min(n * (qp ? qp.amount : 0), gov.qpip.max);
        const K2 = F.low * (qppBase + eiC + qpC);
        const K4 = F.low * Math.min(Aann, F.cea);
        const T3 = Math.max(0, basic - K1 - K2 - K4);
        return r2((T3 * (1 - F.abatement)) / n + (A.extraTax.fed || 0));
      };
      const qcFor = (n) => {
        const subjAnn = n * (tw.provSubject?.cur ?? tw.provTaxable.cur);
        const Y = n * tw.provTaxable.cur - Math.min(Q.workerRate * subjAnn, Q.workerMax);
        return r2(Math.max(0, rqTax(Y, Q.th, Q.rates) - Q.low * A.claims.prov) / n + (A.extraTax.prov || 0));
      };

      // A capped QPP contribution can match multiple schedules. Resolve a tie only
      // if the available taxes agree on one candidate. Never fit each tax separately.
      if (Ps.length > 1) {
        const matches = canQpp ? Ps.filter((n) => near(qppFor(n), q.amount, 0.02)) : [];
        const choices = matches.length ? matches : Ps;
        const supported =
          choices.length === 1
            ? choices
            : choices.filter((n) => (!canFed || near(fedFor(n), fedT.amount)) && (!canQC || near(qcFor(n), qcT.amount)));
        if (supported.length === 1) {
          A.meta.Pyear = supported[0];
          A.meta.P = cadence(supported[0]);
          A.meta.frequencyUncertain = false;
        }
      }
      if (A.meta.frequencyUncertain)
        chk({
          group: 'gov',
          id: 'frequency',
          status: 'info',
          outcome: 'unavailable',
          title: T('Pay schedule needs confirmation', 'Fréquence de paie à confirmer'),
          detail: T(
            'Confirm the number of pays this year to check the pension and income tax estimates.',
            'Confirmez le nombre de paies cette année pour vérifier la rente et les estimations d’impôt.',
          ),
        });

      // The absence of a plan can reflect eligibility, a correction or missing data.
      // Flag it for review without asserting an amount is owed.
      const required = [
        ['qpp', q, gov.qpp && (q || S.gross > 0), pens != null],
        ['ei', e, gov.ei && (e || S.gross > 0), true],
        ['qpip', qp, gov.qpip && (qp || S.gross > 0), true],
        ['qpp2', q2, gov.qpp?.rate2 && (q2 || ytdP > gov.qpp.mga), pens != null && ytdP != null],
      ];
      for (const [kind, row, applicable, basis] of required) {
        if (!applicable || (complete(row) && basis)) continue;
        chk({
          group: 'gov',
          id: 'missing-' + kind,
          status: 'info',
          outcome: 'unavailable',
          title: (L) => (L.lang === 'fr' ? `${L.kind(kind)} à vérifier` : `Review ${L.kind(kind)}`),
          detail: T(
            'A contribution or earnings figure is missing or ambiguous. Confirm eligibility, exemptions and totals with payroll.',
            'Une cotisation ou un revenu est manquant ou ambigu. Vérifiez l’admissibilité, les exemptions et les cumuls avec le service de la paie.',
          ),
        });
      }
      // A genuinely wrong deduction must not disappear merely because the calendar
      // is uncertain. Warn only when every plausible calculation disagrees.
      if (canQpp && !A.meta.Pyear && Ps.length && Ps.every((n) => !near(qppFor(n), q.amount, 0.02)))
        chk({
          group: 'gov',
          id: 'qpp',
          status: 'warn',
          title: T(
            'QPP contribution doesn’t match any plausible schedule',
            'La cotisation au RRQ ne correspond à aucune fréquence possible',
          ),
          detail: (L) =>
            Ps.map((n) => `${n} ${L.lang === 'fr' ? 'paies' : 'pays'} · ${fmt(L, qppFor(n))}`).join(', ') +
            `. Workday · ${fmt(L, q.amount)}`,
        });
      if (canQpp && A.meta.Pyear) {
        const n = A.meta.Pyear;
        const exp = qppFor(n);
        A.govChecks.qpp = { expected: exp, max: gov.qpp.max, pays: n };
        const ex = (L) =>
          n !== P
            ? L.lang === 'fr'
              ? ` (${L.money(gov.qpp.exempt)} ÷ ${n} paies en ${year})`
              : ` (${L.money(gov.qpp.exempt)} ÷ ${n} pays in ${year})`
            : '';
        chk({
          group: 'gov',
          id: 'qpp',
          status: near(exp, q.amount, 0.02) ? 'ok' : 'warn',
          title: T(`QPP contribution matches the ${year} formula`, `La cotisation au RRQ correspond à la formule ${year}`),
          bad: T(`QPP contribution doesn’t match the ${year} formula`, `La cotisation au RRQ ne correspond pas à la formule ${year}`),
          detail: (L) =>
            L.lang === 'fr'
              ? `(${fmt(L, pens)} − exemption ${fmt(L, PD.qppExemption(gov.qpp, n))}${ex(L)}) × ${L.pct(gov.qpp.rate * 100, 2)} = ${fmt(L, exp)}; Workday : ${fmt(L, q.amount)}`
              : `(${fmt(L, pens)} − ${fmt(L, PD.qppExemption(gov.qpp, n))} exemption${ex(L)}) × ${L.pct(gov.qpp.rate * 100, 2)} = ${fmt(L, exp)}; Workday: ${fmt(L, q.amount)}`,
        });
      }
      // EI
      if (complete(e) && gov.ei) {
        const exp = r2(Math.min(S.gross * gov.ei.rate, Math.max(0, gov.ei.max - prevYtd(e))));
        const expYtd = r2(Math.min((S.grossYtd || 0) * gov.ei.rate, gov.ei.max));
        // Workday rounds on the year-to-date total, so a few cents' catch-up is fine when the year's total is right
        const d = Math.abs(exp - e.amount);
        const ytdFits = near(r2(expYtd - prevYtd(e)), e.amount, 0.011);
        A.govChecks.ei = { expected: exp, max: gov.ei.max };
        chk({
          group: 'gov',
          id: 'ei',
          status: d <= 0.02 ? 'ok' : ytdFits && d <= 0.05 ? 'okish' : 'warn',
          title: T(
            `EI premium matches the ${year} Québec rate (${(gov.ei.rate * 100).toFixed(2)}%)`,
            `La cotisation d’AE correspond au taux québécois ${year} (${(gov.ei.rate * 100).toFixed(2).replace('.', ',')} %)`,
          ),
          bad: T(
            `EI premium doesn’t match the ${year} Québec rate (${(gov.ei.rate * 100).toFixed(2)}%)`,
            `La cotisation d’AE ne correspond pas au taux québécois ${year} (${(gov.ei.rate * 100).toFixed(2).replace('.', ',')} %)`,
          ),
          detail: (L) =>
            L.lang === 'fr'
              ? `${L.pct(gov.ei.rate * 100, 2)} × ${fmt(L, S.gross)} = ${fmt(L, exp)}; Workday : ${fmt(L, e.amount)}. Workday calcule sur le cumul annuel (${L.pct(gov.ei.rate * 100, 2)} × ${fmt(L, S.grossYtd)} = ${fmt(L, expYtd)}), d’où un écart possible de quelques cents.`
              : `${L.pct(gov.ei.rate * 100, 2)} × ${fmt(L, S.gross)} = ${fmt(L, exp)}; Workday: ${fmt(L, e.amount)}. Workday rounds on the year-to-date total (${L.pct(gov.ei.rate * 100, 2)} × ${fmt(L, S.grossYtd)} = ${fmt(L, expYtd)}), so a difference of a few cents is normal.`,
        });
      }
      // QPIP
      if (complete(qp) && gov.qpip) {
        const exp = r2(Math.min(S.gross * gov.qpip.rate, Math.max(0, gov.qpip.max - prevYtd(qp))));
        A.govChecks.qpip = { expected: exp, max: gov.qpip.max };
        chk({
          group: 'gov',
          id: 'qpip',
          status: near(exp, qp.amount, 0.02) ? 'ok' : 'warn',
          title: T(
            `QPIP premium matches the ${year} rate (${(gov.qpip.rate * 100).toFixed(3)}%)`,
            `La cotisation au RQAP correspond au taux ${year} (${(gov.qpip.rate * 100).toFixed(3).replace('.', ',')} %)`,
          ),
          bad: T(
            `QPIP premium doesn’t match the ${year} rate (${(gov.qpip.rate * 100).toFixed(3)}%)`,
            `La cotisation au RQAP ne correspond pas au taux ${year} (${(gov.qpip.rate * 100).toFixed(3).replace('.', ',')} %)`,
          ),
          detail: (L) =>
            `${L.pct(gov.qpip.rate * 100, 3)} × ${fmt(L, S.gross)} = ${fmt(L, exp)}; Workday${L.lang === 'fr' ? ' :' : ':'} ${fmt(L, qp.amount)}`,
        });
      }
      // QPP2: 4% on pensionable pay between the first and second ceilings, once the year-to-date total passes the first.
      if (complete(q2) && gov.qpp?.rate2 && ytdP != null && pens != null) {
        const prevP = r2((ytdP || 0) - pens);
        const band = Math.max(0, Math.min(ytdP || 0, gov.qpp.mga2) - Math.max(prevP, gov.qpp.mga));
        const exp = r2(Math.min(band * gov.qpp.rate2, Math.max(0, gov.qpp.max2 - prevYtd(q2))));
        A.govChecks.qpp2 = { expected: exp, max: gov.qpp.max2 };
        chk({
          group: 'gov',
          id: 'qpp2',
          status: near(exp, q2.amount, 0.05) ? 'ok' : 'info',
          title: T(
            `Second QPP contribution (QPP2) matches the ${year} formula`,
            `La deuxième cotisation au RRQ (RRQ2) correspond à la formule ${year}`,
          ),
          bad: (L) =>
            L.lang === 'fr'
              ? `La deuxième cotisation au RRQ (RRQ2) s’écarte de ${fmt(L, Math.abs(r2(q2.amount - exp)))} de la formule ${year}`
              : `Second QPP contribution (QPP2) differs from the ${year} formula by ${fmt(L, Math.abs(r2(q2.amount - exp)))}`,
          detail: (L) =>
            L.lang === 'fr'
              ? `4 % de la paie admissible entre ${fmt(L, gov.qpp.mga)} et ${fmt(L, gov.qpp.mga2)} dans l’année : ${fmt(L, exp)}; Workday : ${fmt(L, q2.amount)}`
              : `4% of pensionable pay between ${fmt(L, gov.qpp.mga)} and ${fmt(L, gov.qpp.mga2)} in the year: ${fmt(L, exp)}; Workday: ${fmt(L, q2.amount)}`,
        });
      }

      // Taxable wages reconciliation
      // the deductible part of QPP needs that year's rates; without them the taxable wages aren't explained
      const enhDed = gov.qpp && q?.amount != null && (!q2 || q2.amount != null) ? r2(qppAmt * (gov.qpp.enh / gov.qpp.rate)) : null;
      const pensionEE = dedSum('pension') + dedSum('rrsp');
      const union = dedSum('union');
      const provTB = sum(
        emp('provTB')
          .concat(emp('bothTB'))
          .map((x) => x.amount),
      );
      const fedTB = sum(
        emp('fedTB')
          .concat(emp('bothTB'))
          .map((x) => x.amount),
      );
      A.recon =
        enhDed == null
          ? null
          : {
              fed: {
                steps: [
                  ['gross', S.gross],
                  ['tb', fedTB],
                  ['pension', -pensionEE],
                  ['union', -union],
                  ['qppEnh', -enhDed],
                  ['qpp2', -q2Amt],
                ].filter(([, v]) => v),
                result: r2(S.gross + fedTB - pensionEE - union - enhDed - q2Amt),
                workday: tw.fedTaxable ? tw.fedTaxable.cur : null,
                subject: tw.fedSubject ? tw.fedSubject.cur : null,
              },
              prov: {
                steps: [
                  ['gross', S.gross],
                  ['tb', provTB],
                  ['pension', -pensionEE],
                  ['qppEnh', -enhDed],
                  ['qpp2', -q2Amt],
                ].filter(([, v]) => v),
                result: r2(S.gross + provTB - pensionEE - enhDed - q2Amt),
                workday: tw.provTaxable ? tw.provTaxable.cur : null,
                subject: tw.provSubject ? tw.provSubject.cur : null,
              },
              enhDed,
            };
      for (const j of A.recon ? ['fed', 'prov'] : []) {
        const R = A.recon[j];
        if (R.workday == null) continue;
        chk({
          group: 'gov',
          id: 'taxable-' + j,
          status: near(R.result, R.workday, 0.02) ? 'ok' : 'warn',
          title:
            j === 'fed'
              ? T('Federal taxable wages are explained line by line', 'Le salaire imposable fédéral s’explique ligne par ligne')
              : T('Québec taxable wages are explained line by line', 'Le salaire imposable du Québec s’explique ligne par ligne'),
          detail: (L) =>
            L.lang === 'fr'
              ? `Recalculé : ${fmt(L, R.result)}; Workday : ${fmt(L, R.workday)}`
              : `Recalculated: ${fmt(L, R.result)}; Workday: ${fmt(L, R.workday)}`,
        });
      }

      // Income tax estimates (T4127 / TP-1015.F style annualization)
      // a gap of more than a dollar gets a likely reason: a one-off amount taxed on its own, otherwise something to ask payroll
      const taxGap = (L, diff) => {
        if (Math.abs(diff) <= 1) return '';
        const names = A.oneOff.map((e) => e.desc.replace(/\s*\([^)]*\)\s*$/, '')).filter((d, i, a) => a.indexOf(d) === i);
        if (names.length)
          return L.lang === 'fr'
            ? ` Cette paie comprend un montant ponctuel (${names.join(', ')}). La paie impose habituellement un tel montant à part, plutôt que comme s’il revenait à chaque paie, ce qui explique un écart comme celui-ci.`
            : ` This pay includes a one-off amount (${names.join(', ')}). Payroll usually taxes such an amount on its own instead of as if it came every pay, which explains a gap like this.`;
        return L.lang === 'fr'
          ? ` Les tables de la paie peuvent s’écarter un peu de la formule; un écart qui revient chaque semaine vaut une question à la paie.`
          : ` Payroll’s tables can differ a little from the formula; a gap that comes back every week is worth asking payroll about.`;
      };
      if (canFed && A.meta.Pyear) {
        const n = A.meta.Pyear;
        const Aann = n * tw.fedTaxable.cur;
        const est = fedFor(n);
        const diff = r2(fedT.amount - est);
        A.govChecks.fedTax = { expected: est, annualTaxable: Aann, pays: n, low: F.low };
        const ed = (L) =>
          Array.isArray(gov.fed)
            ? L.lang === 'fr'
              ? `, taux le plus bas ${L.pct(F.low * 100, 0)} à cette date`
              : `, lowest rate ${L.pct(F.low * 100, 0)} on this date`
            : '';
        chk({
          group: 'gov',
          id: 'fedTax',
          status: Math.abs(diff) <= 0.005 ? 'ok' : Math.abs(diff) <= 1 ? 'okish' : 'info',
          title: T(`Federal income tax matches the CRA formula for ${year}`, `L’impôt fédéral correspond à la formule ${year} de l’ARC`),
          close: T(
            `Federal income tax is within $1 of the CRA formula for ${year}`,
            `L’impôt fédéral est à moins de 1 $ de la formule ${year} de l’ARC`,
          ),
          bad: (L) =>
            L.lang === 'fr'
              ? `L’impôt fédéral s’écarte de ${fmt(L, Math.abs(diff))} de la formule ${year} de l’ARC`
              : `Federal income tax differs from the CRA formula for ${year} by ${fmt(L, Math.abs(diff))}`,
          detail: (L) =>
            (L.lang === 'fr'
              ? `Revenu annualisé ${fmt(L, Aann)} (${n} paies), montant personnel ${fmt(L, A.claims.fed)}, crédits RRQ/AE/RQAP, montant canadien pour emploi, abattement du Québec de 16,5 %${ed(L)} → ${fmt(L, est)} par paie; Workday : ${fmt(L, fedT.amount)}`
              : `Annualized ${fmt(L, Aann)} (${n} pays), claim ${fmt(L, A.claims.fed)}, QPP/EI/QPIP credits, Canada employment amount, 16.5% Québec abatement${ed(L)} → ${fmt(L, est)} per pay; Workday: ${fmt(L, fedT.amount)}`) +
            taxGap(L, diff),
        });
      }
      if (canQC && A.meta.Pyear) {
        const P = A.meta.Pyear;
        const subjAnn = P * (tw.provSubject?.cur ?? tw.provTaxable.cur);
        const Y = P * tw.provTaxable.cur - Math.min(Q.workerRate * subjAnn, Q.workerMax);
        const est = qcFor(P);
        const diff = r2(qcT.amount - est);
        A.govChecks.qcTax = { expected: est, annualTaxable: Y, pays: P };
        chk({
          group: 'gov',
          id: 'qcTax',
          status: Math.abs(diff) <= 0.005 ? 'ok' : Math.abs(diff) <= 1 ? 'okish' : 'info',
          title: T(
            `Québec income tax matches the Revenu Québec formula for ${year}`,
            `L’impôt du Québec correspond à la formule ${year} de Revenu Québec`,
          ),
          close: T(
            `Québec income tax is within $1 of the Revenu Québec formula for ${year}`,
            `L’impôt du Québec est à moins de 1 $ de la formule ${year} de Revenu Québec`,
          ),
          bad: (L) =>
            L.lang === 'fr'
              ? `L’impôt du Québec s’écarte de ${fmt(L, Math.abs(diff))} de la formule ${year} de Revenu Québec`
              : `Québec income tax differs from the Revenu Québec formula for ${year} by ${fmt(L, Math.abs(diff))}`,
          detail: (L) =>
            (L.lang === 'fr'
              ? `Revenu annualisé ${fmt(L, P * tw.provTaxable.cur)} (${P} paies) − déduction pour travailleur, montant personnel ${fmt(L, A.claims.prov)} → ${fmt(L, est)} par paie; Workday : ${fmt(L, qcT.amount)}`
              : `Annualized ${fmt(L, P * tw.provTaxable.cur)} (${P} pays) − worker deduction, claim ${fmt(L, A.claims.prov)} → ${fmt(L, est)} per pay; Workday: ${fmt(L, qcT.amount)}`) +
            taxGap(L, diff),
        });
      }
      if (nonZeroOther.length) A.notes.push('withholding-adjustments');
      // a year added before all its figures were published (or a part not estimated): say which checks are skipped
      const missing = [
        ['qpp', !gov.qpp && q],
        ['qpip', !gov.qpip && qp],
        ['ei', !gov.ei && e],
        ['fedTax', !F && fedT],
        ['qcTax', !Q && qcT],
      ]
        .filter(([, x]) => x)
        .map(([k]) => k);
      if (missing.length)
        chk({
          group: 'gov',
          id: 'partParams',
          status: 'info',
          title: (L) =>
            L.lang === 'fr'
              ? `Certains chiffres gouvernementaux de ${year} ne sont pas inclus`
              : `Some ${year} government figures aren’t included`,
          detail: (L) =>
            L.lang === 'fr'
              ? `Non vérifié pour cette date de paie : ${missing.map((k) => L.kind(k)).join(', ')}. Les autres vérifications s’appliquent.`
              : `Not checked for this pay date: ${missing.map((k) => L.kind(k)).join(', ')}. The other checks still run.`,
        });
      // TD1 claims
      if (A.claims.fed != null && F)
        A.claimInfo = { fedIsBasic: near(A.claims.fed, F.bpa, 0.5), provIsBasic: near(A.claims.prov, Q ? Q.bpa : -1, 0.5) };
    } else if (A.province === 'mixed') {
      unavailable(
        'mixedProvince',
        T('More than one province may apply', 'Plus d’une province peut être en cause'),
        T(
          'CPP and Québec plan entries appear together. Ask payroll for the earnings per province before checking annual limits.',
          'Des lignes du RPC et des régimes québécois figurent ensemble. Demandez le revenu par province à la paie avant de vérifier les plafonds.',
        ),
        'gov',
      );
    } else if (A.province === 'other') {
      chk({
        group: 'gov',
        id: 'notQc',
        status: 'info',
        title: T('Government checks are for Québec payslips', 'Les vérifications gouvernementales visent les talons du Québec'),
        detail: T(
          'This payslip does not establish Québec employment. We check the arithmetic without applying Québec contribution limits or tax formulas.',
          'Ce talon ne confirme pas un emploi au Québec. Les calculs sont vérifiés sans appliquer les plafonds de cotisation ou les formules fiscales du Québec.',
        ),
      });
    } else if (!gov) {
      chk({
        group: 'gov',
        id: 'noParams',
        status: 'info',
        title: (L) =>
          L.lang === 'fr'
            ? `Paramètres gouvernementaux ${year || ''} non inclus`
            : `Government parameters for ${year || 'this year'} aren’t included`,
        detail: T(
          'Contribution and tax checks are skipped for this pay date. Math checks still run.',
          'Les vérifications des cotisations et de l’impôt sont sautées pour cette date de paie. Les vérifications arithmétiques s’appliquent.',
        ),
      });
    }

    // Income tax needs both a basis and a claim. A skipped calculation is a
    // first-class result even when the arithmetic reconciles perfectly.
    if (gov && A.province === 'QC' && !A.checks.some((c) => c.id === 'frequency' || c.id === 'partParams')) {
      for (const [id, jurisdiction, label] of [
        ['fedTax', 'fed', T('Federal income tax', 'Impôt fédéral')],
        ['qcTax', 'prov', T('Québec income tax', 'Impôt du Québec')],
      ]) {
        if (A.checks.some((c) => c.id === id)) continue;
        const reason =
          A.claims[jurisdiction] == null
            ? T('tax claim unavailable', 'montant de la déclaration manquant')
            : tw[jurisdiction + 'Taxable']?.cur == null
              ? T('taxable pay unavailable', 'salaire imposable manquant')
              : tx(id)?.amount == null
                ? T('withholding unavailable', 'retenue manquante')
                : T('estimate unavailable', 'estimation indisponible');
        unavailable(
          'skipped-' + id,
          (L) => `${label(L)} · ${reason(L)}`,
          T('There is not enough information for this estimate.', 'Les données ne suffisent pas pour cette estimation.'),
          'gov',
        );
      }
    } else if (gov && A.province == null) {
      unavailable(
        'province',
        T('The province of employment is unclear', 'La province d’emploi est incertaine'),
        T('Contribution and tax checks are unavailable.', 'Les cotisations et les impôts n’ont pas pu être vérifiés.'),
        'gov',
      );
    }

    /* ---- annual maximum progress ---- */
    A.taxes.forEach((t) => {
      if (!gov || A.province !== 'QC') return;
      const m = { qpp: gov.qpp && gov.qpp.max, qpp2: gov.qpp && gov.qpp.max2, ei: gov.ei && gov.ei.max, qpip: gov.qpip && gov.qpip.max }[
        t.kind
      ];
      if (m && t.ytd != null) {
        t.annualMax = m;
        t.maxPct = Math.max(0, Math.min(1, t.ytd / m));
        t.maxReached = t.ytd === m;
        t.excess = r2(Math.max(0, t.ytd - m));
        if (t.excess) {
          // A zero deduction today does not validate an excessive annual figure.
          const current = A.checks.find((c) => c.id === t.kind);
          const issue = {
            group: 'gov',
            id: t.kind,
            status: 'warn',
            outcome: 'different',
            title: (L) =>
              L.lang === 'fr'
                ? `${L.kind(t.kind)} dépasse le maximum annuel de ${fmt(L, t.excess)}`
                : `${L.kind(t.kind)} exceeds the annual maximum by ${fmt(L, t.excess)}`,
            detail: (L) =>
              L.lang === 'fr'
                ? `Cumul de ${fmt(L, t.ytd)} et maximum de ${fmt(L, m)} pour ${year}. Vérifiez les corrections et les changements de province avec la paie.`
                : `Year to date ${fmt(L, t.ytd)} against a ${year} maximum of ${fmt(L, m)}. Check corrections and province changes with payroll.`,
          };
          if (current) Object.assign(current, issue);
          else chk(issue);
        }
      }
      t.pctOfGross = S.gross ? (t.amount || 0) / S.gross : null;
      t.expected = t.excess ? null : (A.govChecks[t.kind]?.expected ?? null);
    });
    /* when each yearly maximum will be reached at this pace */
    A.projections = {};
    if (gov && H.payDate && A.province === 'QC') {
      A.taxes.forEach((t) => {
        if (!t.annualMax || t.excess) return;
        if (t.maxReached) {
          A.projections[t.kind] = { reached: true, thisPay: (t.amount || 0) > 0, perPay: t.amount };
          return;
        }
        if (!t.amount || t.amount <= 0 || A.meta.frequencyUncertain || t.ytd < 0) return;
        const remaining = r2(t.annualMax - (t.ytd || 0));
        const n = Math.ceil(remaining / t.amount - 1e-9);
        const iso = futurePay(H.payDate, A.meta.P, n);
        A.projections[t.kind] = { n, date: iso, thisYear: iso.slice(0, 4) === String(year), perPay: t.amount, remaining };
      });
    }

    /* ============ AGREEMENT ============ */
    if (ag) {
      const date = H.periodStart || H.payDate;
      const sc = PD.scaleFor(ag, date);
      A.meta.scaleFrom = sc ? sc.from : null;
      // a pay period older than every scale in the pack: say so instead of calling the rate wrong
      const first = ag.scales && ag.scales.length ? ag.scales[0].from : null;
      if (!sc && first) {
        chk({
          group: 'agreement',
          id: 'scaleMissing',
          status: 'info',
          title: T('The wage scale for this date isn’t included', 'L’échelle salariale de cette date n’est pas incluse'),
          detail: (L) =>
            L.lang === 'fr'
              ? `Les échelles incluses commencent le ${L.date(first)}. Les taux horaires de cette paie ne sont pas comparés.`
              : `The scales included start on ${L.date(first)}. The hourly rates on this pay aren’t compared.`,
        });
      }
      A.rateMatches = [];
      const seen = new Set();
      // after the agreement's end date a new contract may have changed the rates (see the note below)
      const ended = !!(ag.expires && date > ag.expires);
      const offScale = [];
      for (const ed of curE) {
        if (!ed.rate) continue;
        if (sc && (ed.cat === 'regular' || ed.cat === 'overtime')) {
          const base = ed.cat === 'overtime' ? r2(ed.rate / (ed.mult || 1.5)) : ed.rate;
          // a line carries its own dates (back pay, a raise in the middle of a period): either end's scale is right
          const d1 = (ed.dates && ed.dates.from) || date,
            d2 = (ed.dates && ed.dates.to) || H.periodEnd || date;
          let lk = PD.lookupRate(ag, d1, base);
          if (!(lk && lk.hits[0]) && d2 !== d1) {
            const lk2 = PD.lookupRate(ag, d2, base);
            if (lk2 && lk2.hits[0]) lk = lk2;
          }
          if (!lk) continue; // older than every scale: the notice above covers it
          const hit = lk.hits[0];
          const used = lk.scale;
          ed.scaleHit = hit || null;
          if (seen.has(base + '|' + used.from)) continue;
          seen.add(base + '|' + used.from);
          const back = !hit && ed.retro;
          A.rateMatches.push({ rate: base, hit, hours: sum(curE.filter((x) => x.rate === ed.rate).map((x) => x.hours)) });
          if (!hit && !back && ended) {
            offScale.push(base);
            continue;
          } // the note after the end date lists it
          chk({
            group: 'agreement',
            id: 'rate-' + base,
            status: hit ? 'ok' : back ? 'info' : 'warn',
            title: (L) =>
              hit
                ? L.lang === 'fr'
                  ? `${L.money(base)}/h = classe ${hit.cls}, niveau ${hit.level}${hit.premium ? ' + prime ' + L.money(hit.premium.amount) : ''}`
                  : `${L.money(base)}/h = class ${hit.cls}, level ${hit.level}${hit.premium ? ' + ' + L.money(hit.premium.amount) + ' premium' : ''}`
                : L.lang === 'fr'
                  ? `${L.money(base)}/h ne figure pas dans l’échelle`
                  : `${L.money(base)}/h isn’t on the wage scale`,
            detail: (L) => {
              const from = L.date(used.from);
              if (back)
                return L.lang === 'fr'
                  ? `Cette ligne vise une période antérieure (${L.date(ed.dates.from)} au ${L.date(ed.dates.to)}) : c’est sans doute un rajustement rétroactif plutôt qu’un taux horaire.`
                  : `This line is for an earlier period (${L.date(ed.dates.from)} to ${L.date(ed.dates.to)}), so it is probably a back-pay adjustment rather than an hourly rate.`;
              if (!hit) return PD.agText(ag, L.lang, 'rateMiss', { from });
              const isMain = base === A.mainRate;
              const extra =
                !isMain && A.mainRate && base > A.mainRate ? PD.agText(ag, L.lang, 'rateHigher', { main: L.money(A.mainRate) }) : '';
              return PD.agText(ag, L.lang, 'rateHit', { from, raise: L.num(used.raise) }) + extra;
            },
          });
        }
      }
      // shift premiums
      const prem = curE.filter((x) => !x.retro && (x.cat === 'evening' || x.cat === 'night'));
      const premRates = new Map(prem.map((x) => [x.cat + '-' + x.rate, x]));
      premRates.forEach(({ cat: lbl, rate }, id) => {
        const ok = rate != null && Math.abs(rate - ag.shiftPremium[lbl]) < 0.005;
        chk({
          group: 'agreement',
          id: 'shift-' + id,
          status: ok ? 'ok' : 'warn',
          title: (L) =>
            lbl === 'evening'
              ? L.lang === 'fr'
                ? `Prime de soir à ${L.money(rate)}/h`
                : `Evening premium at ${L.money(rate)}/h`
              : L.lang === 'fr'
                ? `Prime de nuit à ${L.money(rate)}/h`
                : `Night premium at ${L.money(rate)}/h`,
          detail: (L) =>
            PD.agText(ag, L.lang, ok ? 'shiftOk' : 'shiftBad', {
              ev: L.money(ag.shiftPremium.evening),
              ni: L.money(ag.shiftPremium.night),
            }),
        });
      });
      if (prem.length) {
        const ph = sum(prem.map((x) => x.hours));
        const wh = A.hoursWorked;
        A.premiumHours = ph;
        chk({
          group: 'agreement',
          id: 'premHours',
          status: ph <= wh + 0.01 ? (Math.abs(ph - wh) < 0.01 ? 'ok' : 'info') : 'warn',
          title: (L) =>
            L.lang === 'fr'
              ? `Prime versée sur ${L.num(ph)} h de ${L.num(wh)} h travaillées`
              : `Shift premium paid on ${L.num(ph)} of ${L.num(wh)} hours worked`,
          detail: (L) => PD.agText(ag, L.lang, 'premHours'),
        });
      }
      // overtime multiplier
      curE
        .filter((x) => !x.retro && x.cat === 'overtime' && x.rate)
        .forEach((o) => {
          // On a mixed-rate slip, only a matching work code can identify the correct base.
          const sameCode = regs.filter((r) => codeKey(o) && codeKey(r) === codeKey(o));
          const rates = [...new Set((sameCode.length ? sameCode : regs).map((r) => r.rate))];
          const baseRate = rates.length === 1 ? rates[0] : null;
          const expected = baseRate ? r2(baseRate * (o.mult || 1.5)) : null;
          chk({
            group: 'agreement',
            id: 'ot-' + o.desc,
            status: expected && Math.abs(expected - o.rate) < 0.02 ? 'ok' : 'info',
            title: (L) => (L.lang === 'fr' ? `Temps supplémentaire payé à ${L.money(o.rate)}/h` : `Overtime paid at ${L.money(o.rate)}/h`),
            detail:
              expected == null
                ? T('The applicable regular rate is unclear.', 'Le taux régulier applicable est incertain.')
                : (L) => `${L.num(o.mult || 1.5)} × ${L.money(baseRate)} = ${L.money(expected)}` + PD.agText(ag, L.lang, 'otRule'),
          });
        });
      // pension contributions, at the rate the pack gives (and its extra rate after some years)
      const pe = ded('pension')[0];
      if (pe) {
        const baseLines = curE.filter((x) => ['regular', 'overtime', 'vacation', 'holiday', 'sick', 'bereavement'].includes(x.cat));
        const base = sum(baseLines.map((x) => x.amount));
        const expBase = r2(base * ag.pension.rate),
          expExtra = r2(base * (ag.pension.rate + ag.pension.extraAfter10y));
        const er = emp('erPension')[0];
        const ok = near(expBase, pe.amount, 0.02) || near(expExtra, pe.amount, 0.02);
        A.pensionBase = base;
        if (base > 0)
          chk({
            group: 'agreement',
            id: 'pension',
            status: ok ? 'ok' : 'warn',
            title: (L) =>
              L.lang === 'fr'
                ? `Régime de retraite : ${L.pct((pe.amount / base) * 100, 1)} de votre salaire de base`
                : `Pension: ${L.pct((pe.amount / base) * 100, 1)} of your base pay`,
            detail: (L) =>
              PD.agText(ag, L.lang, 'pension', { base: fmt(L, base), exp: fmt(L, expBase) }) +
              (er
                ? near(er.amount, pe.amount, 0.02)
                  ? L.lang === 'fr'
                    ? ` L’employeur verse le même montant (${fmt(L, er.amount)}).`
                    : ` Your employer matches it (${fmt(L, er.amount)}).`
                  : L.lang === 'fr'
                    ? ` Part employeur : ${fmt(L, er.amount)}.`
                    : ` Employer share: ${fmt(L, er.amount)}.`
                : ''),
          });
      }
      // a charity fund taken as a set amount per hour paid (the rate, the label and the wording come from the pack)
      const hf = ded('charity')[0];
      if (hf && hf.amount && ag.charityRate) {
        const hrs = sum(curE.filter((x) => ['regular', 'overtime', 'vacation', 'holiday'].includes(x.cat)).map((x) => x.hours));
        const ok = near(r2(hrs * ag.charityRate), hf.amount, 0.011);
        chk({
          group: 'agreement',
          id: 'charity',
          status: ok ? 'ok' : 'info',
          title: (L) =>
            PD.agText(ag, L.lang, 'charityTitle', { h: L.num(hrs) }) ||
            (L.lang === 'fr' ? `Don de charité : ${L.num(hrs)} h payées` : `Charitable donation: ${L.num(hrs)} hours paid`),
          detail: (L) =>
            PD.agText(ag, L.lang, 'charity') +
            (ok
              ? ''
              : L.lang === 'fr'
                ? ` ${L.num(hrs)} h × ${L.money(ag.charityRate)} = ${L.money(r2(hrs * ag.charityRate))}; votre talon : ${L.money(hf.amount)}.`
                : ` ${L.num(hrs)} h × ${L.money(ag.charityRate)} = ${L.money(r2(hrs * ag.charityRate))}; your payslip: ${L.money(hf.amount)}.`),
        });
      }
      // sick time is not a check: the time-off panel shows what is left and explains Workday's balance

      // After the agreement's end date a new contract may change rates and premiums: a mismatch is then a note,
      // not a problem (the old agreement stays in force until a new one is signed, so a match still counts).
      if (ended) {
        A.meta.agreementEnded = ag.expires;
        for (const c of A.checks) {
          if (c.group !== 'agreement' || c.status !== 'warn') continue;
          c.status = 'info';
          const d = c.detail;
          c.detail = (L) =>
            (typeof d === 'function' ? d(L) : d || '') +
            (L.lang === 'fr'
              ? ' Comme cette paie est postérieure à la fin de la convention incluse, l’écart peut venir d’une nouvelle convention.'
              : ' Since this pay is after the end of the agreement in the app, the difference may come from a new agreement.');
        }
        chk({
          group: 'agreement',
          id: 'agreementEnded',
          status: 'info',
          title: (L) =>
            L.lang === 'fr'
              ? `La convention incluse a pris fin le ${L.date(ag.expires)}`
              : `The agreement in the app ended on ${L.date(ag.expires)}`,
          detail: (L) => {
            const list = offScale.map((r) => L.money(r) + (L.lang === 'fr' ? ' /h' : '/h')).join(', ');
            const off = !offScale.length
              ? ''
              : L.lang === 'fr'
                ? ` ${offScale.length > 1 ? 'Ces taux ne figurent' : 'Ce taux ne figure'} pas dans sa dernière échelle : ${list}. Une nouvelle convention a peut-être changé les taux.`
                : ` ${offScale.length > 1 ? 'These rates aren’t' : 'This rate isn’t'} on its last scale: ${list}. A new agreement may have changed the rates.`;
            return (
              (L.lang === 'fr'
                ? 'Elle reste en vigueur jusqu’à la signature d’une nouvelle convention. Les écarts avec ses taux et ses primes sont donc montrés comme des notes, pas comme des problèmes. L’application sera mise à jour une fois la nouvelle convention signée.'
                : 'It stays in force until a new agreement is signed, so differences from its rates and premiums are shown as notes, not problems. The app will be updated once the new agreement is signed.') +
              off
            );
          },
        });
      }
    }

    /* ---- what the Workday labels really mean ---- */
    const MAP = [
      [sec.earnings, 'earnings'],
      [sec.taxes, 'taxes'],
      [sec.employer, 'employer'],
      [sec.taxable, 'taxable'],
      [sec.absences, 'absences'],
      ...A.dedGroups.map((g, i) => [sec.dedGroups[i], g.pretax ? 'preTax' : 'postTax']),
    ];
    A.labelMap = MAP.filter(([s]) => s && s.title)
      .sort((a, b) => parsed.sections.indexOf(a[0]) - parsed.sections.indexOf(b[0]))
      .map(([s, role]) => ({ original: s.title, role }));
    A.summaryRoles = cols.map((c) => {
      if (c === grossCol) return 'gross';
      if (c === netCol) return 'net';
      if (c === taxCol) return 'taxes';
      const g = A.dedGroups.find((x) => key(x.title) === key(c.label));
      return g ? (g.pretax ? 'preTax' : 'postTax') : 'other';
    });
    A.truncated = A.earnings.filter((e) => e.truncated).map((e) => e.desc);
    [...new Set(A.earnings.filter((e) => /^prime de (soir|nuit) \S+$/i.test(e.desc)).map((e) => e.desc))].forEach((d) =>
      A.truncated.push(d),
    );

    /* ---- headline ---- */
    const stats = {
      total: A.checks.length,
      ok: 0,
      warn: 0,
      info: 0,
      verified: 0,
      estimate: 0,
      close: 0,
      different: 0,
      unavailable: 0,
      note: 0,
    };
    for (const check of A.checks) {
      check.outcome = outcome(check);
      stats[check.outcome]++;
      if (check.status !== 'okish') stats[check.status]++;
    }
    stats.review = stats.total - stats.ok;
    A.incomplete = stats.unavailable > 0;
    A.checkStats = stats;
    /* ---- time off left: sick days, banked hours, vacation (also used by the assistant) ---- */
    {
      const plan = (re, not) => A.absences.find((x) => re.test(x.desc) && !(not && not.test(x.desc)));
      const sick = plan(/maladie|sick/i),
        bank = plan(/banque|bank/i, /vacan|vacation/i),
        floating = plan(/flottant|floating/i);
      // the yearly sick allowance comes from the agreement (days x 8 h); Workday often counts hours used without loading it,
      // which shows as a negative balance: what is left is the allowance plus that balance, never below 0
      const allowance = ag && ag.sickDays ? ag.sickDays * 8 : null;
      let sickT = null;
      if (sick && sick.available != null) {
        if (allowance == null) sickT = { left: sick.available, of: null, raw: sick.available };
        else {
          const accrued = sick.accrued || 0,
            of = Math.max(allowance, accrued);
          const left = sick.available + (accrued >= allowance ? 0 : allowance - accrued);
          sickT = { left: Math.max(0, Math.min(of, left)), of, raw: sick.available };
        }
        sickT.hoursPerDay = 8;
      }
      const vb = A.vacation.find((v) => /solde|balance/i.test(v.label));
      const va = A.vacation.find((v) => /accum|accru/i.test(v.label));
      A.timeOff =
        sickT || bank || vb
          ? {
              sick: sickT,
              bank: bank && bank.available != null ? { left: bank.available } : null,
              floating: floating && (floating.accrued || floating.available) ? { left: floating.available } : null,
              vacation: vb
                ? {
                    balance: vb.value,
                    accruing: va ? va.value : null,
                    likelyDollars: !!ag,
                    dollars: !!ag && ag.vacationUnit === 'dollars', // the agreement says so: no "most likely"
                    hours: ag && A.mainRate ? r2(vb.value / A.mainRate) : null,
                  }
                : null,
            }
          : null;
    }
    return A;
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
