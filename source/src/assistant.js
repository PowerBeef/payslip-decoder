/* Payslip assistant: a tiny trained question model (src/assistant-model.js) picks the question type,
   a lexicon finds which payslip line or term it is about, and the answer is built from the app's own
   analysis and the agreement pack. Nothing leaves the device and no number is made up. */
(function () {
  const PD = (globalThis.PD = globalThis.PD || {});

  /* ---------- text features: must match source/assistant/features.py ---------- */
  const normalize = (text) =>
    String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{Mn}/gu, '')
      .replace(/œ/g, 'oe')
      .replace(/æ/g, 'ae')
      .replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const tokens = (text) => normalize(text).split(' ').filter(Boolean);
  const fnv = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  };
  function featureIds(text, buckets) {
    const toks = tokens(text),
      out = [];
    for (const t of toks) {
      out.push(fnv('w:' + t) % buckets);
      if (t.length >= 2) {
        const w = '<' + t + '>';
        for (let n = 3; n <= 5; n++) for (let i = 0; i + n <= w.length; i++) out.push(fnv('c:' + w.slice(i, i + n)) % buckets);
      }
    }
    for (let i = 0; i + 1 < toks.length; i++) out.push(fnv('b:' + toks[i] + '_' + toks[i + 1]) % buckets);
    return out;
  }

  /* ---------- the model ---------- */
  let MW = null;
  const b64 = (s) => {
    const bin = atob(s),
      a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a.buffer;
  };
  // 4-bit weights: two per byte, each stored as value + 8, low nibble first (see pack4 in train.py)
  function unpack4(u, n) {
    const out = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      const v = u[i >> 1];
      out[i] = (i & 1 ? v >> 4 : v & 15) - 8;
    }
    return out;
  }
  function model() {
    if (MW) return MW;
    const M = PD.ASK_MODEL;
    MW = {
      M,
      E: M.bits === 4 ? unpack4(new Uint8Array(b64(M.e)), M.buckets * M.dim) : new Int8Array(b64(M.e)),
      S: new Float32Array(b64(M.s)),
      W: new Float32Array(b64(M.w)),
      K: M.intents.length,
      D: M.dim,
      B: M.buckets,
    };
    return MW;
  }
  function classify(text) {
    const { M, E, S, W, K, D, B } = model();
    const ids = featureIds(text, B);
    const h = new Float32Array(D);
    if (!ids.length) ids.push(0);
    for (const f of ids) {
      const sc = S[f] / ids.length,
        o = f * D;
      for (let d = 0; d < D; d++) h[d] += E[o + d] * sc;
    }
    const z = new Float32Array(K);
    let mx = -Infinity;
    for (let k = 0; k < K; k++) {
      let v = M.b[k];
      for (let d = 0; d < D; d++) v += h[d] * W[d * K + k];
      z[k] = v;
      if (v > mx) mx = v;
    }
    let sum = 0;
    for (let k = 0; k < K; k++) {
      z[k] = Math.exp(z[k] - mx);
      sum += z[k];
    }
    let best = 0;
    for (let k = 1; k < K; k++) if (z[k] > z[best]) best = k;
    return { intent: M.intents[best], conf: z[best] / sum, probs: Array.from(z, (x) => x / sum) };
  }

  /* ---------- what the question is about ---------- */
  const LEX = [
    ['qpp2', ['rrq2', 'rrq 2', 'qpp2', 'qpp 2', 'deuxieme cotisation', 'second qpp']],
    [
      'qpp',
      ['rrq', 'regime de rentes', 'rentes du quebec', 'rentes', 'qpp', 'quebec pension plan', 'regie des rentes', 'pension du quebec'],
    ],
    ['ei', ['ae', 'assurance emploi', 'assurance chomage', 'chomage', 'employment insurance', 'ei']],
    ['qpip', ['rqap', 'assurance parentale', 'parental insurance', 'qpip', 'parental']],
    ['fedTax', ['impot federal', 'impots federal', 'irf', 'federal tax', 'federal income tax', 'federal', 'federale', 'impot du canada']],
    [
      'qcTax',
      [
        'impot du quebec',
        'impot provincial',
        'impot quebec',
        'irp',
        'irp qc',
        'provinciale',
        'quebec tax',
        'provincial tax',
        'quebec income tax',
        'provincial',
      ],
    ],
    ['union', ['syndicat', 'cotisation syndicale', 'cotisations syndicales', 'union', 'union dues', 'dues', 'syndicale']],
    [
      'erPension',
      ['part de l employeur', 'part employeur', 'employer pension', 'employer contribution', 'cotisation employeur', 'employer match'],
    ],
    ['pension', ['regime de retraite', 'fonds de pension', 'pension', 'retraite', 'rpa', 'pension plan']],
    [
      'life',
      [
        'assurance collective',
        'assurance vie',
        'ass groupe',
        'assurance groupe',
        'group insurance',
        'life insurance',
        'assurances collectives',
      ],
    ],
    ['medDent', ['assurance medicaments', 'medicaments', 'dentaire', 'dental', 'medical insurance', 'drug plan']],
    [
      'charity',
      [
        'don de charite',
        'dons de charite',
        'don de bienfaisance',
        'charite',
        'charity',
        'donation',
        'donations',
        'centraide',
        'united way',
      ],
    ],
    ['ftq', ['ftq', 'fonds de solidarite', 'fonds des travailleurs', 'solidarity fund']],
    ['rrsp', ['reer', 'rrsp']],
    ['evening', ['prime de soir', 'soir', 'evening', '2e quart', 'deuxieme quart', 'evening premium', 'evening shift']],
    ['night', ['prime de nuit', 'nuit', 'night', '3e quart', 'troisieme quart', 'night premium', 'night shift', 'nights']],
    [
      'overtime',
      [
        'heures supplementaires',
        'heures supp',
        'heures sup',
        'temps supplementaire',
        'temps supp',
        'temps sup',
        'overtime',
        'ot',
        'temps et demi',
        'temps double',
        'double time',
        'time and a half',
        'supp',
      ],
    ],
    ['regular', ['heures regulieres', 'heures reg', 'regular hours', 'temps regulier', 'regulieres', 'regular']],
    ['holiday', ['ferie', 'feries', 'conge ferie', 'jour ferie', 'statutory holiday', 'stat holiday', 'holiday pay', 'stat']],
    ['vacation', ['paie de vacances', 'vacances', 'vacation pay', 'vacation']],
    ['sick', ['maladie', 'maladies', 'conge de maladie', 'sick pay', 'sick leave', 'sick']],
    ['bereavement', ['deuil', 'bereavement', 'funerailles']],
    ['unpaid', ['absence non payee', 'absnp', 'non paye', 'sans solde', 'unpaid', 'unpaid absence']],
    ['retro', ['retro', 'retroactif', 'retroactivite', 'back pay', 'retroactive']],
    ['award', ['prix de service', 'prix pour annees de service', 'long service', 'years of service']],
    ['vacationBank', ['banque de vacances payee', 'banque de vacances', 'vacation bank']],
    // terms
    ['t:t4', ['t4', 't 4']],
    ['t:rl1', ['releve 1', 'rl 1', 'rl1', 'releve']],
    ['t:td1', ['td1', 'tp 1015', 'tp1015', 'montant total de la demande', 'claim amount']],
    ['t:gross', ['brut', 'brute', 'gross']],
    ['t:net', ['net', 'nette']],
    ['t:ytd', ['cumul annuel', 'cumul', 'year to date', 'ytd']],
    [
      't:taxable',
      [
        'salaires imposables',
        'salaires assujettis',
        'taxable wages',
        'pensionable earnings',
        'insurable earnings',
        'assujettis',
        'imposables',
      ],
    ],
    ['t:worktag', ['worktag']],
    ['t:kronos', ['kronos', 'ukg']],
    ['t:transfer', ['virement', 'bank transfer', 'virement bancaire']],
    ['t:eeer', ['ee er', 'ee', 'er']],
    ['t:provtb', ['avantage imposable', 'taxable benefit']],
    ['t:codes', ['codes entre parentheses', 'parentheses', 'brackets']],
  ].map(([id, al]) => [id, al.map((a) => ' ' + normalize(a) + ' ')]);
  // one-letter-off matches for longer single words ("asurance", "sindicat")
  const near = (a, b) => {
    if (Math.abs(a.length - b.length) > 1 || a.length < 5) return false;
    let i = 0,
      j = 0,
      edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i++;
        j++;
        continue;
      }
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else if (a[i + 1] === b[j] && a[i] === b[j + 1]) {
        i += 2;
        j += 2;
      } else {
        i++;
        j++;
      }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  };
  const COMMON = new Set(
    'cette cettes semaine semaines combien pourquoi depuis quelle quelles comment toutes autres annee heures montant please there their where which would could should about payslip'.split(
      ' ',
    ),
  );
  // a workplace's own words for its lines (its payslip's spellings) come from its agreement pack: ag.askWords
  const lexFor = (ag) =>
    ag && ag.askWords ? LEX.concat(ag.askWords.map(([id, al]) => [id, al.map((a) => ' ' + normalize(a) + ' ')])) : LEX;
  function entities(text, ag) {
    const q = ' ' + normalize(text) + ' ',
      toks = q.trim().split(' ');
    const found = [],
      mentions = [];
    for (const [id, al] of lexFor(ag)) {
      let score = 0;
      for (const a of al) {
        if (q.includes(a)) {
          score = Math.max(score, a.length);
          const start = q.indexOf(a);
          mentions.push({ id, start, end: start + a.length - 1 });
        } else if (!a.trim().includes(' ') && a.trim().length >= 6 && toks.some((t) => !COMMON.has(t) && near(t, a.trim())))
          score = Math.max(score, a.length - 1);
      }
      if (score) found.push([id, score]);
    }
    found.sort((a, b) => b[1] - a[1]);
    // Keep separate, non-overlapping line names in reading order. "Pension" inside
    // "Quebec Pension Plan" must not turn a QPP question into a second pension request.
    const spans = [];
    for (const m of mentions.sort((a, b) => b.end - b.start - (a.end - a.start))) {
      if (!m.id.startsWith('t:') && !spans.some((x) => m.start < x.end && m.end > x.start)) spans.push(m);
    }
    spans.sort((a, b) => a.start - b.start);
    const out = [];
    for (const [id] of found) if (!out.includes(id)) out.push(id);
    const n = (re) => {
      const m = q.match(re);
      return m ? m[1] : null;
    };
    return {
      spans,
      ids: out,
      line: out.find((x) => !x.startsWith('t:')) || null,
      term: out.find((x) => x.startsWith('t:')) || null,
      // "box 17A", "case B.A", "case B-2" arrive as "17a", "b a", "b 2": kept without spaces
      box:
        (
          n(/ (?:case|box|code|boite) ([0-9]{1,3}(?: ?[a-z])?|[a-z](?: ?[a-z0-9])?) /) ||
          n(/ (?:case|box|boite) ([a-z0-9]+) /) ||
          n(/ (?:t ?4|rl ?1|releve 1) ([0-9]{1,3}[a-z]?|[a-z]|b ?[ab]) $/) ||
          ''
        ).replace(/ /g, '') || null,
      cls: n(/ (?:classe|class) ([0-9]{1,2}) /),
      level: n(/ (?:niveau|level|echelon) ([abc]) /),
      years: n(/ ([0-9]{1,2}) (?:ans|an|years|year|yrs) /),
      code: /\( ?[0-9]{2} ?, ?[0-9]+ ?\)/.test(text) || / [0-9]{2} [0-9]{3} /.test(q),
      // double time is overtime at twice the rate: asked about on its own, it gets only those lines
      dbl: / (temps double|double time|time double|taux double|temps x ?2|payees? double|paye double|heures doubles?) /.test(q),
      half: / (temps et demi|time and a half) /.test(q),
    };
  }
  // Québec's paid holidays by their usual names (public names, not agreement data), most specific first:
  // "lendemain de Noël" must not stop at "Noël", "veille du jour de l'An" not at "jour de l'An"
  const HOLIDAY_NAMES = [
    ['dayAfterNewYear', /\blendemain (du )?(jour de )?l an\b|\bday after new year|\b2 janvier\b|\bjanuary 2(nd)?\b/],
    ['newYearsEve', /\bveille (du )?(jour de )?l an\b|\bnew year s eve\b|\bnew years eve\b|\b31 decembre\b|\bdecember 31(st)?\b/],
    [
      'newYear',
      /\bjour de l an\b|\bnouvel an\b|\bnew year s( day)?\b|\bnew years( day)?\b|\bnew year\b|\b(1er|premier) janvier\b|\bjanuary 1(st)?\b/,
    ],
    ['christmasEve', /\bveille de noel\b|\bchristmas eve\b|\b24 decembre\b|\bdecember 24(th)?\b/],
    ['boxing', /\blendemain de noel\b|\bboxing\b|\b26 decembre\b|\bdecember 26(th)?\b/],
    ['christmas', /\bnoel\b|\bchristmas\b|\bxmas\b|\b25 decembre\b|\bdecember 25(th)?\b/],
    ['goodFriday', /\bvendredi saint\b|\bgood friday\b/],
    ['easterMonday', /\blundi de paques\b|\beaster monday\b|\bpaques\b|\beaster\b/],
    ['patriots', /\bpatriotes?\b|\bpatriots?\b|\bvictoria day\b|\bdollard\b/],
    ['stJean', /\bst jean\b|\bsaint jean\b|\bfete nationale\b|\bnational holiday\b|\b24 juin\b|\bjune 24(th)?\b/],
    ['canada', /\bconfederation\b|\bcanada day\b|\bfete du canada\b|\b(1er|premier) juillet\b|\bjuly 1(st)?\b|\bdominion day\b/],
    ['labour', /\bfete du travail\b|\blabou?r day\b/],
    ['thanksgiving', /\baction de graces?\b|\bthanksgiving\b/],
  ];
  function holidayIn(text, ag) {
    if (!ag || !ag.holidays) return -1;
    const nq = normalize(text);
    if (ag.holidayIds)
      for (const [id, re] of HOLIDAY_NAMES) if (re.test(nq) && ag.holidayIds.includes(id)) return ag.holidayIds.indexOf(id);
    const q = ' ' + nq + ' ';
    const words = (h) =>
      normalize(h)
        .split(' ')
        .filter((w) => w.length > 3 && !['jour', 'fete', 'conge', 'apres', 'veille', 'lendemain'].includes(w));
    let best = -1,
      bs = 0;
    for (const lang of ['fr', 'en'])
      (ag.holidays[lang] || []).forEach((h, i) => {
        const sc = words(h).filter((w) => q.includes(' ' + w + ' ')).length;
        if (sc > bs) {
          bs = sc;
          best = i;
        }
      });
    return best;
  }
  const FR_WORDS = new Set(
    'je j tu il on nous vous mon ma mes ton ta le la les un une des du de est c ce ca combien quoi pourquoi quand comment paie paye talon impot heures vacances maladie reste et ou avec pour sur dans pas plus moins semaine bonjour merci salut allo cette annee quelle quel qui ai commence demain depuis fais paye maintenant celle elles ils '.split(
      ' ',
    ),
  );
  const EN_WORDS = new Set(
    'i my me you your the a an is are what why when how much many pay paycheck payslip tax hours vacation sick left and or with for on in not more less week hello thanks hi this year did do does get got next will paycheck which was weather paid about that last previous since'.split(
      ' ',
    ),
  );
  function langOf(text, fallback) {
    let fr = 0,
      en = 0;
    for (const t of tokens(text)) {
      if (FR_WORDS.has(t)) fr++;
      if (EN_WORDS.has(t)) en++;
    }
    return fr === en ? fallback : fr > en ? 'fr' : 'en';
  }

  /* ---------- deciding the question type ---------- */
  const GREET = /^(bonjour|bonsoir|salut|allo|hello|hi|hey|yo|coucou|bon matin|good morning|good evening)( (ca va|there|toi))?$/;
  const THANKS = /^(merci( beaucoup| bcp)?|thanks?( you)?( a lot)?|parfait|super|cool|nice|genial|ok merci|great)( merci)?$/;
  // a short thank-you with a few words after it ("merci, c'est clair"), as long as it asks nothing
  const THANKS_START = /^(merci|thanks|thank you|thx|parfait|genial|super|great|ok merci)\b/;
  const ASKS =
    /\b(combien|comment|pourquoi|quand|quel|quelle|quels|quoi|qui|ou|est ce|how|what|when|why|which|where|who|is|are|do|does|did|can|could)\b/;
  function decide(text, ag) {
    const nq = normalize(text);
    const ents = entities(text, ag);
    if (!nq) return { intent: 'help', conf: 1, ents };
    if (/^(compare|comparez) (my (two )?(payslips|paychecks|paycheques)|mes (deux )?(talons( de paie)?|paies))$/.test(nq))
      return { intent: 'compare', conf: 1, ents };
    if (GREET.test(nq)) return { intent: 'greeting', conf: 1, ents };
    if (THANKS.test(nq) || (THANKS_START.test(nq) && nq.split(' ').length <= 5 && !ASKS.test(nq.replace(THANKS_START, ''))))
      return { intent: 'thanks', conf: 1, ents };
    // “Lower” asks about a change. “Why is my pay so low?” still asks for the breakdown of one pay.
    if (
      /^(why (is|was|has|did) )?my (net |gross )?(pay|paycheque|paycheck) (lower|higher|decreased?|increased?)( this (week|time|month))?$/.test(
        nq,
      ) ||
      /^(pourquoi )?ma pa[yi]e (a (baisse|diminue|augmente)|est plus (basse|haute))$/.test(nq) ||
      (ents.line && /^(compare|comparez) (my|ma|mes|mon) /.test(nq))
    )
      return { intent: 'compare', conf: 1, ents };
    const c = classify(text);
    let intent = c.intent;
    const hol = holidayIn(text, ag);
    if (ents.box && /\b(t4|t 4|rl1|rl 1|releve|case|box|boite)\b/.test(nq)) return { intent: 'slips', conf: 1, ents };
    // A named year-to-date amount can otherwise be classified as a rule or this week's hours.
    const cumulative = /\b(ytd|year to date|since january|cumul annuel|depuis janvier|depuis le debut de l annee)\b/.test(nq);
    const yearlyAmount =
      /\b(this year|cette annee|in 20\d\d|en 20\d\d)\b/.test(nq) &&
      /\b(earned|made|worked|paid|gagne|paye|travaille|retenu|how much|how many|combien)\b/.test(nq);
    if (
      (ents.line || /\b(impots?|tax|taxes)\b/.test(nq)) &&
      (cumulative || yearlyAmount) &&
      !/\b(left|remaining|reste|restant|solde|maximum|limit|when|quand|admissible|entitled|balance|bank|banque|compare|comparez)\b/.test(
        nq,
      ) &&
      !['maximums', 'holidays', 'sick_left', 'sick_rule', 'vacation_left', 'bank_left', 'compare', 'slips'].includes(intent)
    )
      return { intent: 'ytd', conf: 1, ents };
    if ((ents.code && ['explain', 'line_amount', 'other', 'hours'].includes(intent)) || (intent === 'explain' && ents.term === 't:codes'))
      intent = 'codes';
    else if (hol >= 0 && ['other', 'agreement', 'explain', 'deposit'].includes(intent)) intent = 'holidays';
    // an amount asked about a tax slip is a slips question ("what's a T4" stays a definition)
    else if (/\b(t4|t 4|rl1|rl 1|releve 1|releve)\b/.test(nq) && ['line_amount', 'ytd', 'gross', 'net', 'taxes_total'].includes(intent))
      intent = 'slips';
    // a type that needs a line or term, with none named: take the model's next best guess that doesn't
    const NEEDS = ['line_amount', 'explain'];
    if (NEEDS.includes(intent) && !ents.line && !ents.term && !ents.code) {
      const M = model().M;
      let bi = -1,
        rest = 0;
      c.probs.forEach((p, i) => {
        if (!NEEDS.includes(M.intents[i])) {
          rest += p;
          if (bi < 0 || p > c.probs[bi]) bi = i;
        }
      });
      // its confidence is measured among the types that fit a question with no line named
      if (bi >= 0 && c.probs[bi] > 0.02) {
        intent = M.intents[bi];
        c.conf = c.probs[bi] / rest;
      }
    }
    // a class named with a rate question asks about the wage scale ("what's the rate for class 3")
    if (ents.cls && ['rate', 'per_hour', 'line_amount', 'checks', 'other'].includes(intent)) intent = 'wage_scale';
    // a question that names a payslip line is never "something else"
    if (intent === 'other' && ents.line && c.conf < 0.9) intent = 'line_amount';
    if (intent === 'other' && ents.term && c.conf < 0.9) intent = 'explain';
    return { intent, conf: c.conf, ents, hol, probs: c.probs };
  }

  /* ---------- answers ---------- */
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const TAXK = ['fedTax', 'qcTax', 'provTax', 'qpp', 'qpp2', 'cpp', 'cpp2', 'ei', 'qpip', 'otherTax'];
  // The selected payslip is one snapshot. A line may have a cumulative amount and no current payment.
  const total = (rows, field) => (rows.length && rows.every((x) => Number.isFinite(x[field])) ? r2(sum(rows.map((x) => x[field]))) : null);
  const overtimeMatches = (e, x) => (e.dbl ? x.mult === 2 : e.half ? x.mult === 1.5 : true);
  const lineName = (id, e, L) => {
    if (id === 'overtime' && e.dbl) return L.s.ask.doubleName;
    if (id === 'overtime' && e.half) return L.lang === 'fr' ? 'Temps et demi' : 'Time and a half';
    return L.kind(id);
  };
  function lines(A, id, yearly = false) {
    if (!id) return [];
    if (
      [
        'regular',
        'overtime',
        'evening',
        'night',
        'premium',
        'holiday',
        'vacation',
        'sick',
        'bereavement',
        'award',
        'retro',
        'vacationBank',
        'misc',
        'other',
        'unpaid',
      ].includes(id)
    ) {
      const rows = A.earnings.filter((e) => {
        if (!yearly && !e.current) return false;
        if (id === 'retro') return e.retro || e.cat === 'retro';
        return e.cat === id && (yearly || !e.retro);
      });
      return rows.map((e) => ({
        type: 'earning',
        kind: id,
        desc: e.desc,
        amount: e.amount,
        hours: e.hours,
        rate: e.rate,
        ytd: e.ytd,
        ytdHours: e.ytdHours,
        mult: e.mult,
      }));
    }
    if (TAXK.includes(id))
      return A.taxes
        .filter((t) => t.kind === id)
        .map((t) => ({
          type: 'tax',
          kind: id,
          desc: t.desc,
          amount: t.amount,
          ytd: t.ytd,
          pct: t.pctOfGross,
          max: t.annualMax,
          maxPct: t.maxPct,
          reached: t.maxReached,
        }));
    if (id === 'erPension')
      return A.employer
        .filter((e) => e.kind === 'erPension')
        .map((e) => ({ type: 'employer', kind: id, desc: e.desc, amount: e.amount, ytd: e.ytd }));
    return A.deductions
      .filter((d) => (d.kind === 'other' ? 'otherDed' : d.kind) === id)
      .map((d) => ({ type: 'deduction', kind: id, desc: d.desc, amount: d.amount, ytd: d.ytd }));
  }
  // Match the order used by dedCards, including when the source PDF reverses the sections.
  function deductionTarget(A, id) {
    const groups = A.dedGroups.slice().sort((a, b) => Number(b.pretax) - Number(a.pretax));
    for (const [i, group] of groups.entries()) {
      const row = group.rows.findIndex((x) => x.kind === id);
      if (row >= 0) return `pay:c-ded${i}-row${row}`;
    }
    return 'pay';
  }
  function goFor(A, id) {
    if (!id) return 'pay';
    if (TAXK.includes(id)) return 'pay:c-taxes';
    if (id === 'erPension') return 'pay:c-employer';
    return A.deductions.some((x) => x.kind === id) ? deductionTarget(A, id) : 'pay:c-earnings';
  }

  const iso = (t) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  const todayIso = () => iso(new Date());
  const isoDaysAgo = (n) => {
    const t = new Date();
    t.setDate(t.getDate() - n);
    return iso(t);
  };

  // A model score cannot establish that the requested fact exists on a payslip.
  // Resolve explicit units and unsupported tasks before consulting earlier turns.
  function refine(question, d, ag, lang) {
    const q = normalize(question);
    const fr = lang === 'fr';
    const route = (intent, extra = {}) => ({ ...d, intent, conf: 1, ...extra });
    const decline = (frText, enText) => route('other', { message: fr ? frText : enText });
    const line = d.ents.line;
    if (
      /\b(refunds?|tax rebate|money back (on|from) (my )?(income )?tax(es)?|get a tax return|taxes? (back|owing)|owe (the )?cra|owe (in )?(income )?tax(es)?|retour d impots?|remboursement d impots?|recevoir (de l |des )?impots?|(devoir (payer )?|vais payer )(de l |des )?impots?)\b/.test(
        q,
      )
    )
      return decline(
        'Un talon seul ne permet pas de prévoir votre remboursement ou votre solde d’impôt. Je peux vous montrer les impôts retenus depuis janvier.',
        'A payslip alone cannot predict a tax refund or balance owing. I can show how much income tax has been withheld this year.',
      );
    if (
      /\b(should i|would you recommend|do you recommend|conseilles? tu|devrais je|je devrais|vaut il mieux|me recommandes?( tu)?|me conseilles?)\b/.test(
        q,
      ) &&
      /\b(invest\w*|plac\w*|epargn\w*|contribu\w*|cotis\w*|retir\w*|rrsp|reer|pension|tax(es)?|impots?|tfsa|celi|save|withdraw|stocks?|fonds|funds?)\b/.test(
        q,
      )
    )
      return decline(
        'Je peux expliquer les retenues de votre talon, mais je ne peux pas recommander un placement ou un montant à cotiser.',
        'I can explain the deductions on your payslip. I cannot recommend an investment or how much to contribute.',
      );
    if (
      /\b(what time is it|quelle heure est il|weather|sunny|snow(ing|fall)?|rain(ing)?|meteo|fait (tu )?beau|neig\w*|pleuvoir|pluie|quel temps .*faire|quel temps (il |va )?fera|hockey|soccer|win the game|team (win|lose)|equipe va (gagner|perdre)|pizza|recette|recipe|movie|film|chanson|song)\b/.test(
        q,
      )
    )
      return decline(
        'Je peux répondre aux questions sur votre talon et les termes de paie.',
        'I can answer questions about your payslip and payroll terms.',
      );
    if (
      /\b(change|update|switch|modify|edit|replace|changer|modifier|remplacer|mettre a jour)\b/.test(q) &&
      /\b(direct deposit|bank(ing)?( account)?|account number|address|depot direct|banque|compte bancaire|adresse)\b/.test(q) &&
      !/\b(why|pourquoi|did (my|the)|a change)\b/.test(q)
    )
      return decline(
        'Je peux lire le talon, mais je ne peux pas modifier vos renseignements. Adressez-vous au service de la paie pour les mettre à jour.',
        'I can read your payslip but cannot change your details. Contact payroll to update them.',
      );
    if (
      /\b(next shift|work schedule|prochain quart|horaire de travail)\b/.test(q) ||
      (/\b(what time|when|a quelle heure|quand|does my (shift|work)|will my (shift|work))\b/.test(q) &&
        /\b(start|finish|end my shift|clock in|clock out|commenc\w*|finis\w*|je rentre|mon quart)\b/.test(q) &&
        /\b(tomorrow|today|shift|work|demain|aujourd hui|quart|travail)\b/.test(q))
    )
      return decline(
        'Votre talon indique les heures payées. Pour le début ou la fin de votre quart, consultez votre horaire de travail.',
        'Your payslip shows paid hours. Check your work schedule for the start or end of your shift.',
      );

    // Don't use the selected pay as a forecast. Leave contribution limits and
    // collective agreement rates to the handlers that can look them up.
    const payDate =
      /\b(when (will i (be|get)|am i (getting|going to be)) paid|when (is|s) pay ?day|quand (est ce que je vais|vais je|je vais|serai je) (etre pa[yi]e|pa[yi]e|recevoir (ma pa[yi]e|mon depot)))\b/.test(
        q,
      );
    const nextPay =
      payDate ||
      /\b(next (pay(day|check|cheque|ment)?|cheque|check|deposit)|pay(day)? (next|date next)|paid next|pa(ye|ie) la prochaine fois|prochaine? (paie|paye|cheque|depot|versement)|pa[yi]e suivante|depot suivant)\b/.test(
        q,
      );
    const hypothetical =
      /\b(if i|if my|what if|if we|how much would|combien serais je|ferais|prevision|predict|suppose|si je|si j|si on|si mon|si ma|si mes|mettons|admettons)\b/.test(
        q,
      );
    const future =
      /\b(next (week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|tomorrow|semaine prochaine|mois prochain|an prochain|annee prochaine|demain|(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) prochain)\b/.test(
        q,
      );
    const projected =
      /\b(net(te)?|gross|brut(e)?|take home|make|earn|paycheck|paycheque|deposit|pay be|be paid|get paid|gagner\w*|recev\w*|rapporter\w*|donner\w*|ma pa[yi]e|combien|how much|what if i work\w*)\b/.test(
        q,
      );
    const forecast =
      /\b(how much (would|will|could) i (get|take|earn|make|bring)|if i (work|worked|do|did|pick|took|take)|what if i|how much (will|would) my (pay(check|cheque)?|net|gross|deposit)|prevision de ma pa[yi]e|combien (je vais|vais je|est ce que je vais) (faire|toucher|recevoir|gagner))\b/.test(
        q,
      );
    const futureAmount =
      projected &&
      !d.ents.cls &&
      (forecast ||
        ((hypothetical || future) &&
          /\b(\d+ ?(more |extra )?(h|hours?|heures?|hrs?|shifts?|quarts?)|overtime|temps (sup\w*|double|et demi)|net(te)?|take home|gross|brut(e)?|more hours|paycheck|paycheque|ma pa[yi]e|be paid|get paid)\b/.test(
            q,
          )));
    if (future && !d.ents.cls && /\b(hourly rate|pay rate|taux horaire|taux de paie)\b/.test(q))
      return decline(
        'Je peux vérifier le taux imprimé sur ce talon. Pour un taux futur, consultez votre échelle salariale ou le service de la paie.',
        'I can check the rate printed on this payslip. For a future rate, check your wage scale or ask payroll.',
      );
    if (nextPay || futureAmount) {
      if (!futureAmount && /\b(when|what (day|date|time)|pay ?day|date|quand|quel jour|quelle journee)\b/.test(q))
        return decline(
          'Le talon indique seulement la date de cette paie. Consultez le calendrier de paie de votre employeur pour confirmer le prochain dépôt.',
          'This payslip only gives the date of that payment. Check your employer’s pay calendar for the next deposit.',
        );
      return decline(
        'Je ne peux pas prévoir une paie future à partir de ce talon. Je peux expliquer les heures et les retenues de cette paie.',
        'I cannot predict a future payment from this payslip. I can explain the hours and deductions on this payment.',
      );
    }

    if (d.intent === 'codes' || d.ents.box || d.ents.code || d.ents.cls || /\b(t ?4|rl ?1|releve 1)\b/.test(q)) return d;
    const gross = /\b(gross|brut(e)?)\b/.test(q);
    const net = /\b(net(te)?|take home)\b/.test(q);
    const annual =
      /\b(ytd|year to date|since january|cumul|depuis janvier|depuis le debut de l annee|(this|last) year|cette annee|l an passe|l annee (passee|derniere)|(in|en|pour|for) 20\d\d)\b/.test(
        q,
      );
    const prior = /\b(previous|last (week|pay\w*)|semaine passee|precedent\w*|derniere pa[yi]e)\b/.test(q);
    if (line && gross && (question.includes('%') || /\b(percent(age)?|pourcent(age)?|proportion|part du brut)\b/.test(q)))
      return route('line_amount', { proportion: true, annual });
    if (/\b(compare|comparez|comparer|comparons)\b/.test(q) && !/\b(t4|rl1)\b/.test(q)) return route('compare');
    if (gross && net && !line && !prior && !/\b(two|deux|20\d\d)\b/.test(q)) return route(annual ? 'ytd' : 'breakdown');
    if (
      /\b(compare\w*|changed?|difference|different\w*|higher|lower|less than|more than|augment\w*|baisse\w*|diminu\w*|plus bas\w*|plus haut\w*)\b/.test(
        q,
      )
    )
      return d;
    if (/\b(what does|meaning|mean|definition|signifie|veut dire|ca sert|expliqu\w*|explain)\b/.test(q) && d.intent === 'explain') return d;
    if (
      /\b(rrq2?|qpp2?|ae|ei|rqap|qpip|assurance emploi|employment insurance)\b/.test(q) &&
      /\b(max(ed)?|maximums?|plafond|stop paying|done paying|arrete\w* de (payer|cotiser))\b/.test(q)
    )
      return route('maximums');
    if (d.intent === 'maximums' && /\b(max|maximums?|limits?|plafond)\b/.test(q)) return d;
    if (!line && /\b(feuillets? d impots?|tax slips?)\b/.test(q) && d.intent !== 'explain') return route('slips');
    if (/\b(brackets|parenthes[ei]s)\b/.test(q) && /\b(numbers|codes|chiffres)\b/.test(q)) return route('codes');
    if (line === 'sick' && /\b(reviennent|renouvel\w*|reinitiali\w*|reset|renew\w*)\b/.test(q)) return route('sick_rule');

    const before = /\b(before (any |all )?(income )?(tax(es)?|deductions)|avant (les )?(impots?|retenues))\b/.test(q);
    const after = /\b(after (any |all )?(income )?(tax(es)?|deductions)|apres (les )?(impots?|retenues))\b/.test(q);
    if (
      !line &&
      before !== after &&
      !/\b(hour\w*|heure\w*|horaire|percentage|percent|pourcent\w*|why|pourquoi|rate|taux|mean|signifie)\b/.test(q) &&
      (net || gross || /\b(earn\w*|make|made|paid|pay|get|take home|gagn\w*|pa[yi]e|salaire|recu)\b/.test(q))
    ) {
      const measure = net || after ? 'net' : 'gross';
      return route(annual ? 'ytd' : measure, { measure });
    }
    if (
      !line &&
      !gross &&
      !net &&
      !before &&
      !after &&
      annual &&
      /\b(deductions|retenues|withheld)\b/.test(q) &&
      !/\b(percent(age)?|pourcent\w*|per hour|par heure|l heure)\b/.test(q)
    )
      return route('ytd', { measure: 'withheld' });
    if (
      !line &&
      !gross &&
      !net &&
      /\b(income tax(es)?|impots?( sur le revenu)?)\b/.test(q) &&
      /\b(how much|combien|montant|total|what (is|was) my)\b/.test(q) &&
      !/\b(rate|taux|percentage|pourcentage|taxable)\b/.test(q)
    )
      return route(annual ? 'ytd' : 'taxes_total', { measure: 'taxes_total' });
    if (
      line &&
      annual &&
      !/\b(when|quand|bank|banque|balance|solde|left|reste|heures?|hours?|limits?|maximum|why|pourquoi)\b/.test(q) &&
      /\b(what (was|is) my|how much|combien|montant|total)\b/.test(q)
    )
      return route('ytd');
    if (!line && /\b((last|previous) (net|deposit)|net pay last time|dernier depot)\b/.test(q)) return route('net');
    if (!line && /\b(pay rate|rate of pay|taux de paie)\b/.test(q)) return route('rate');
    const byHour =
      /\b(par heure|l heure|per (paid |worked )?hour|an hour|hourly|horaire|divided by (my |paid )?hours|divise par (mes )?heures)\b/.test(
        q,
      );
    const balance = /\b(bank(ed)?|banque|left|reste\w*|restant\w*|solde|remaining|balance|entitled|ai droit)\b/.test(q);
    if (
      line === 'overtime' &&
      /\b(rapporte|combien (d argent )?pour|pa[yi]e\w* pour (mes|les) heures|montant|argent|en dollars)\b/.test(q) &&
      !/\b(combien d heures|taux)\b/.test(q)
    )
      return route(annual ? 'ytd' : 'line_amount');
    const hours =
      /\b(how many|number of|total|combien|nombre|heures payees|heures travaillees|hours paid|hours worked|paid hours|worked hours|mes heures|my hours|regular hours|heures regulieres)\b/.test(
        q,
      ) && /\b(heures|hours|hrs)\b/.test(q);
    if (hours && !balance && !byHour && !/\b(how much|combien (d argent|de dollars)|how are|comment|eligible|admissible)\b/.test(q)) {
      const worked = /\b(work(ed|ing)?|travaille\w*|fait(es)?|j ai fait)\b/.test(q) && !/\b(paid hours|hours paid|heures payees)\b/.test(q);
      return route(annual ? 'ytd' : 'hours', { hours: worked ? 'worked' : 'paid' });
    }
    if (!line && /\b(combien (ai je|j ai) travaille|how long did i work)\b/.test(q))
      return route(annual ? 'ytd' : 'hours', { hours: 'worked' });
    if (
      line &&
      /\b(what (is|was) my|what s my|quel(le)? (est|etait) (mon|ma)|c est quoi (mon|ma)|combien (ai je|j ai) (paye|verse|cotise|donne)|quel montant pour|how much (did i pay|have i paid) (in|for|towards))\b/.test(
        q,
      ) &&
      !balance &&
      !byHour &&
      !/\b(maximum|plafond|limite?|rate|taux|meaning|mean|bank|solde)\b/.test(q)
    )
      return route(annual ? 'ytd' : 'line_amount');
    if (line === 'retro' && !annual && !hours && !/\b(meaning|mean|definition|que veut dire|signifie)\b/.test(q)) return route('retro');
    if (['night', 'evening'].includes(line) && !hours && !byHour) {
      const premiumPaid =
        /\b(montant|argent|donne|rapporte|recu|extra did|did i (get|make)|earn(ed)?|get paid|was my|on my|this pay|this week|sur mon|cette (pa[yi]e|semaine)|mes primes)\b/.test(
          q,
        );
      if (premiumPaid) return route(annual ? 'ytd' : 'line_amount');
    }
    if (line && d.intent === 'net' && /\b(amount|montant|deducted|retenu)\b/.test(q)) return route(annual ? 'ytd' : 'line_amount');
    if (!line && byHour && !/\b(percentage|percent|pourcent\w*|tax rate|taux d impot)\b/.test(q)) {
      const effective =
        net ||
        /\b(moyen\w*|average|per (paid|worked) hour|per hour worked|heure (payee|travaillee)|divided by|divise par|real|really|effective|after|apres|une fois|including|inclu\w*|premiums?|primes?|retenues|deductions)\b/.test(
          q,
        );
      return route(effective ? 'per_hour' : 'rate');
    }
    if (!line && !byHour && /\b(annual salary|yearly salary|salaire annuel)\b/.test(q) && !annual)
      return decline(
        'Le talon montre le cumul à la date de paie. Je peux vous donner ce cumul, mais je ne peux pas confirmer votre salaire annuel.',
        'This payslip shows earnings through its payment date. I can show that total but cannot confirm your annual salary.',
      );
    if (
      !line &&
      !byHour &&
      !/\b(percentage|percent|pourcent\w*|share|tax(es)?|impots?|how is|pourquoi|why|comment|definition|meaning|mean|what does|veut dire|signifie)\b/.test(
        q,
      ) &&
      !question.includes('%')
    ) {
      if (annual && (gross || net)) return route('ytd', { measure: gross ? 'gross' : 'net' });
      if (annual && /\b(earn(ed)?|make|made|gagne\w*|revenu\w*|income|salary|salaire|deposited|recu|receive\w*)\b/.test(q))
        return route('ytd');
      if (gross && /\b(mon|ma|my|combien|how much|montant|total|gagne\w*)\b/.test(q)) return route(annual ? 'ytd' : 'gross');
      if (net && /\b(mon|ma|my|combien|how much|montant|total)\b/.test(q) && d.intent !== 'breakdown') return route(annual ? 'ytd' : 'net');
      if (
        prior &&
        /\b(what (was|s|is)|how much|combien|quel(le)? (est|etait))\b/.test(q) &&
        /\b(pay(cheque|check)?|pa[yi]e|recu|receive\w*|deposited)\b/.test(q)
      )
        return route('net');
      if (/\b(coming to me|rentre a la banque|rentre dans mon compte)\b/.test(q)) return route('net');
      if (
        /\b(total|toutes|sum|somme)\b/.test(q) &&
        /\b(deductions|retenues|withheld)\b/.test(q) &&
        !/\b(before|avant|apres|after)\b/.test(q)
      )
        return route(annual ? 'ytd' : 'withheld');
    }
    return d;
  }

  /* Resolve the requested payment before reading any amounts. Date matches stay within the selected employee's records. */
  const payMonths = [
    'jan january janv janvier',
    'feb february fev fevr fevrier',
    'mar march mars',
    'apr april avr avril',
    'may mai',
    'jun june juin',
    'jul july juil juill juillet',
    'aug august aout',
    'sep sept september septembre',
    'oct october octobre',
    'nov november novembre',
    'dec december decembre',
  ].flatMap((names, i) => names.split(' ').map((name) => [name, i + 1]));
  const monthNumbers = new Map(payMonths);
  const monthPattern = '(?:' + payMonths.map(([name]) => name).join('|') + ')';
  const dayPattern = '(\\d{1,2})(?:st|nd|rd|th|er)?';
  function requestedPeriods(question) {
    const periods = [];
    let ambiguous = false;
    const add = (y, m, d) => {
      periods.push({ year: Number(y) || null, month: m == null ? null : Number(m), day: d == null ? null : Number(d) });
      return ' ';
    };
    // Numeric dates must be ISO or unambiguous. Never silently choose day/month order.
    const withoutDates = question
      .replace(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g, (_, y, m, d) => add(y, m, d))
      .replace(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/g, (_, a, b, y) => {
        if (+a <= 12 && +b <= 12 && +a !== +b) ambiguous = true;
        return +a > 12 ? add(y, b, a) : add(y, a, b);
      });
    if (/\b(?:20\d{2}[-/]\d{1,2}|\d{1,2}[-/]20\d{2}|\d{1,2}\/\d{1,2})\b/.test(withoutDates)) ambiguous = true;
    // French and English names, including “5 nov. 2026” and “Nov 5th, 2026”.
    const natural = new RegExp(
      '\\b(?:' + dayPattern + ' (' + monthPattern + ')|(' + monthPattern + ') ' + dayPattern + ')(?: (20\\d{2}))?\\b',
      'g',
    );
    const rest = normalize(withoutDates)
      .replace(/\b(?:since january(?: 1(?:st)?)?|depuis (?:le 1(?:er)? )?janvier)\b/g, ' ')
      .replace(
        new RegExp('\\b(' + monthPattern + ') ' + dayPattern + ' (?:and|to|vs) ' + dayPattern + '(?: (20\\d{2}))?\\b', 'g'),
        (_, m, a, b, y) => add(y, monthNumbers.get(m), a) + add(y, monthNumbers.get(m), b),
      )
      .replace(
        new RegExp('\\b' + dayPattern + ' (?:et|au|vs) (?:du |le )?' + dayPattern + ' (' + monthPattern + ')(?: (20\\d{2}))?\\b', 'g'),
        (_, a, b, m, y) => add(y, monthNumbers.get(m), a) + add(y, monthNumbers.get(m), b),
      )
      .replace(natural, (_, d1, m1, m2, d2, y) => add(y, monthNumbers.get(m1 || m2), d1 || d2))
      .replace(new RegExp('\\b(' + monthPattern + ') (20\\d{2})\\b', 'g'), (_, m, y) => add(y, monthNumbers.get(m)))
      .replace(/\b20\d{2}\b/g, (y) => add(y));
    // A month of payments isn't the same thing as the selected weekly payment.
    if (new RegExp('\\b(in|for|during|en|de|pour|mois de) (?:the month of )?' + monthPattern + '\\b').test(rest)) ambiguous = true;
    return { periods, ambiguous };
  }

  function resolveScope(question, ctx, d, lang) {
    const { recs, cur } = ctx;
    const selected = recs[cur];
    const date = (r) => r.A.meta.payDate;
    const ref = date(selected);
    const q = normalize(question);
    const compare = d.intent === 'compare';
    const msg = (en, fr, open = false) => ({ cur, message: lang === 'fr' ? fr : en, open });
    const needDate = () =>
      msg(
        'Which payment do you mean? Include the exact pay date with its month written out, or use YYYY-MM-DD.',
        'De quelle paie s’agit-il? Précisez la date de paie en écrivant le mois en lettres ou en utilisant le format AAAA-MM-JJ.',
      );
    const first =
      /\b(first|oldest|premier|premiere|plus ancien)\b/.test(q) && /\b(pa[yi]es?|talons?|pay(?:slips?|checks?|cheques?|ments?)?)\b/.test(q);
    const last = /\b(last|latest|newest|dernier|derniere|plus recent)\b/.test(q);
    const previous =
      /\b(last (time|deposit|net|gross)|la derniere fois|dernier depot)\b/.test(q) ||
      /\b(?:last|previous|prior|preceding) (?:net |gross |weekly )?(?:pay|payslip|paycheck|paycheque|cheque|check|pay stub|period|one|payment|salary)\b|\b(?:derniere|precedente) pa[yi]e\b|\b(?:dernier|precedent) talon\b|\b(?:pa[yi]e|talon|periode) (?:precedente?|passee?|d avant|derniere?)\b/.test(
        q,
      );
    const lastWeek =
      /\b(last week|previous week|a week ago|the week before|semaine (passee|derniere|precedente|d avant)|il y a une semaine)\b/.test(q);
    const lastYear = /\b(last year|previous year|annee (derniere|passee|precedente)|an (dernier|passe))\b/.test(q);
    const currentYear =
      /\b(this year|cette annee|year to date|ytd|since january|cumul annuel|depuis janvier|depuis le debut de l annee)\b/.test(q);
    const { periods, ambiguous } = requestedPeriods(question);
    if (d.dates && periods.length === 1 && d.dates.length === 2) {
      const i = d.pendingIndex;
      const extra = periods[0],
        expected = d.dates[i];
      if (extra.year && expected.year && extra.year !== expected.year) return needDate();
      periods.splice(0, 1, ...d.dates);
      periods[i] = { year: extra.year || expected.year, month: extra.month || expected.month, day: extra.day };
    }
    const range =
      /\b((?:last|past|previous|this) (?:\w+ )?(?:days|weeks|months|month)|(?:\d+|two|three|four) (?:weeks|days|months) ago|(?:derniers?|dernieres?|prochaines?) (?:jours|semaines|mois)|il y a (?:\d+|deux|trois|quatre) (?:jours|semaines|mois)|depuis (?:le )?mois|(?:since|depuis) (?!jan(?:uary|vier))\w+ 20\d\d)\b/.test(
        q,
      ) || new RegExp('\\b(since|depuis) (?!january|janvier)' + monthPattern + '\\b').test(q);
    if (
      range ||
      /\b(last month|previous month|this month|month to date|le mois dernier|mois passe|ce mois ci|cette periode de l annee derniere)\b/.test(
        q,
      )
    )
      return msg(
        'I can show one payment or the year to date. Which pay date should I use?',
        'Je peux afficher une paie ou le cumul annuel. Quelle date de paie dois-je utiliser?',
      );
    if (ambiguous || periods.length > 2 || (periods.length > 1 && !compare)) return needDate();
    const noDates = () =>
      msg('Confirm the pay dates before using these payments.', 'Confirmez les dates de paie avant d’utiliser ces talons.');
    const noWorker = () =>
      msg(
        'To compare two payslips, both must show the same name, employee ID and employer.',
        'Pour comparer deux talons, il faut le même nom, le même numéro d’employé et le même employeur sur les deux.',
        true,
      );
    const needsEarlier = () =>
      msg(
        'No earlier payment is available for this employee. Open an earlier payslip or select a later payment.',
        'Aucune paie antérieure n’est disponible pour cette personne. Ouvrez un talon plus ancien ou sélectionnez une paie plus récente.',
        compare,
      );
    const same = (r) => r === selected || sameWorker(r.A, selected.A);
    const byDate = (a, b) =>
      (date(a) || '').localeCompare(date(b) || '') ||
      (a.A.meta.periodEnd || '').localeCompare(b.A.meta.periodEnd || '') ||
      recs.indexOf(a) - recs.indexOf(b);
    // Only the two records bound to this import may answer a pending comparison.
    let pool = recs.filter(same);
    if (compare && ctx.pair) {
      if (
        !Array.isArray(ctx.pair) ||
        ctx.pair.length !== 2 ||
        ctx.pair[0] === ctx.pair[1] ||
        !ctx.pair.includes(selected) ||
        !ctx.pair.every((r) => recs.includes(r) && same(r))
      )
        return noWorker();
      pool = ctx.pair.slice();
    }
    if (compare && pool.length === 1) {
      if (recs.length > 1) return noWorker();
      return { cur, message: ctx.makeL(lang).s.ask.compareNeedTwo, open: true };
    }
    if ((compare || lastWeek || previous || lastYear || first) && (!ref || !Number.isFinite(Date.parse(ref)))) return noDates();
    if (lastYear && periods.length) return needDate();
    if (lastYear && !periods.length) periods.push({ year: Number(ref.slice(0, 4)) - 1 });
    const annual =
      d.intent === 'ytd' ||
      (!compare &&
        !first &&
        !previous &&
        !lastWeek &&
        !periods.some((p) => p.month) &&
        (currentYear || periods.length > 0) &&
        ['net', 'gross', 'hours', 'line_amount', 'taxes_total', 'tax_rate', 'per_hour', 'withheld'].includes(d.intent) &&
        !/\b(on (?:my|the) .*pay(?:slip|cheque|check)|sur (?:mon|le) talon|this pay|cette paie)\b/.test(q));
    if (!compare && !periods.length && !previous && !lastWeek && !first) return { cur, annual };
    const dated = pool.filter((r) => date(r)).sort(byDate);
    const target = [];
    const choose = (list) => {
      const latest = list.at(-1);
      if (list.length === 1 || (annual && latest && date(latest) !== date(list.at(-2)))) {
        target.push(latest);
        return;
      }
      if (!list.length)
        return msg(
          'Open a payslip for this employee in the requested year or period.',
          'Ouvrez un talon de cette personne pour l’année ou la période demandée.',
          compare,
        );
      const dates = [...new Set(list.map(date))];
      if (dates.length < list.length)
        return msg(
          'More than one payment has that date. Select the payment by its number first.',
          'Plusieurs paies portent cette date. Sélectionnez d’abord la paie par son numéro.',
        );
      const options = dates.slice(-4).join(lang === 'fr' ? ', le ' : ', ');
      return msg(
        'Which pay date do you mean? Please give the exact date. Matching dates include ' + options + '.',
        'Quelle date de paie voulez-vous utiliser? Précisez la date exacte. Les dates disponibles comprennent le ' + options + '.',
      );
    };
    if (lastWeek && periods.length) return needDate();
    if (lastWeek) {
      const week = new Date(ref + 'T12:00:00Z');
      week.setUTCDate(week.getUTCDate() - 7);
      const when = week.toISOString().slice(0, 10);
      const match = dated.filter((r) => date(r) === when);
      if (!match.length)
        return msg(
          'No payment for the week before the selected pay date. Open the matching payslip or specify its date.',
          'Aucune paie pour la semaine précédant la date sélectionnée. Ouvrez le talon correspondant ou précisez sa date.',
          compare,
        );
      const issue = choose(match);
      if (issue) return issue;
    }
    for (const [index, { year, month, day }] of periods.entries()) {
      const matches = dated.filter((r) => {
        const m = r.A.meta;
        const period = /\b(period ending|week ending|fin de periode|semaine se terminant|periode se terminant)\b/.test(q)
          ? m.periodEnd
          : /\b(period starting|week starting|debut de periode|semaine commencant)\b/.test(q)
            ? m.periodStart
            : date(r);
        if (!period) return false;
        const [y, mo, da] = period.split('-').map(Number);
        return (!year || y === year) && (month == null || mo === month) && (day == null || da === day);
      });
      if (first && compare && last && periods.length === 1 && matches.length > 1) {
        target.push(matches[0], matches.at(-1));
        break;
      }
      const issue = choose(matches);
      if (issue) {
        if (matches.length > 1 && !ctx.pair) return { ...issue, dates: periods, pendingIndex: index };
        return issue;
      }
    }
    if (target.length > 2 || (target.length > 1 && !compare)) return needDate();
    const pos = dated.indexOf(selected);
    if (!compare) {
      if (first && !target.length) target.push(dated[0]);
      if (previous && !target.length) {
        if (pos < 1) return needsEarlier();
        const issue = choose(dated.filter((r) => date(r) === date(dated[pos - 1])));
        if (issue) return issue;
      }
      return { cur: target.length ? recs.indexOf(target[0]) : cur, annual };
    }
    if (dated.length < 2) return noDates();
    if (!target.length && first) target.push(dated[0], last ? dated.at(-1) : selected);
    if (target.length === 2 && target[0] === target[1]) return needDate();
    if (target.length === 1 && target[0] !== selected) target.push(selected);
    if (target.length < 2) {
      if (target.length && periods.length && !previous && !ctx.pair) return needDate();
      if (previous && pos === 0) return needsEarlier();
      // An explicitly selected pair or a neutral comparison may include the next payment.
      const other = dated[pos > 0 ? pos - 1 : 1];
      if (dated.length > 2 && dated.some((r) => r !== other && r !== selected && date(r) === date(other))) return needDate();
      return { cur, pair: [selected, other].sort(byDate) };
    }
    return { cur, pair: target.sort(byDate) };
  }

  // Session-only identities are invalidated by re-analysis. Context contains
  // no document text, employee identifiers, pay figures or prior questions.
  const snapshots = new WeakMap();
  let nextSnapshot = 0;
  function snapshot(A) {
    if (!snapshots.has(A)) snapshots.set(A, ++nextSnapshot);
    return snapshots.get(A);
  }
  const newTurn = (d, intent, fields = {}) => ({ ...d, intent, conf: 1, ...fields });
  const lineQuestions = ['line_amount', 'explain', 'ytd', 'hours', 'maximums', 'compare'];
  const subjectChoice = (fr) => (fr ? 'De quelle ligne du talon parlez-vous ?' : 'Which payslip item do you mean?');
  const itemLabel = (L, id) => L.kind(id === 'other' ? 'otherDed' : id);
  function chooseLine(d, L, ids) {
    return newTurn(d, 'unsure', {
      message: subjectChoice(L.lang === 'fr'),
      choices: ids.slice(0, 4).map((id) => L.s.ask.chipAmount(itemLabel(L, id))),
    });
  }

  // Resolve exclusions before ordering by phrase length. Do not interpret a negated
  // question about one deduction ("Why am I not paying EI?") as an exclusion.
  function requestedLines(question, d, L) {
    const q = normalize(question),
      spans = d.ents.spans;
    if (!spans?.length || d.ents.box || d.message) return d;
    const ids = [...new Set(spans.map((x) => x.id))];
    if (ids.length < 2) return d;
    let omit = false,
      offset = 0;
    const keep = [];
    for (const m of spans) {
      const gap = q.slice(offset, m.start).trim();
      if (/\b(but|rather|mais|plutot|instead|i meant|je voulais dire|seulement|only|just|juste|how much|combien)\b/.test(gap)) omit = false;
      if (
        /\b(not(?! just| only)|except|exclude|excluding|without|instead of|rather than|pas(?! seulement)|et non|sauf|sans|exclure|au lieu de|plutot que)\b/.test(
          gap,
        )
      )
        omit = true;
      if (!omit && !keep.includes(m.id)) keep.push(m.id);
      offset = m.end;
    }
    if (!keep.length) return chooseLine(d, L, ids);
    if (keep.length === ids.length && !/\b(et|and|vs|versus|both|each|chacun\w*|separ\w*|plus|ou|or)\b/.test(q) && !/[,/&+]/.test(question))
      return d;
    const e = { ...d.ents, line: keep[0], lines: keep };
    if (
      keep.length > 1 &&
      (/\b(or|ou)\b/.test(q) || (d.intent === 'compare' && /\b(previous|last|dernier\w*|precedent\w*|20\d\d)\b/.test(q)))
    )
      return chooseLine(d, L, keep);
    if (d.intent === 'compare' && keep.length === 1 && /\b(compare\w*)\b/.test(q)) return newTurn(d, 'compare', { ents: e });
    const yearly = /\b(year to date|ytd|this year|since january|depuis janvier|cette annee|cumul|en 20\d\d|in 20\d\d)\b/.test(q);
    const meaning = /\b(explain|difference|mean|what are|signifie\w*|explique\w*|sert|veut dire)\b/.test(q);
    return newTurn(d, yearly ? 'ytd' : meaning ? 'explain' : 'line_amount', { ents: e });
  }

  // Resolve only recognisable follow-ups. A new, complete question must stand
  // on its own, even when the last answer was about a different deduction.
  function followUp(question, ctx, d, L) {
    const q = normalize(question),
      prev = ctx.previous,
      fr = L.lang === 'fr',
      e = d.ents;
    const { recs, cur } = ctx;
    const active = recs[cur].A;
    const prior =
      prev?.anchor === snapshot(active)
        ? recs.findIndex((r) => snapshot(r.A) === prev.source && (r.A === active || sameWorker(active, r.A)))
        : -1;
    const annual =
      /\b(ytd|since january|year to date|this year|depuis janvier|cumul( annuel)?|cette annee|depuis le debut de l annee)\b/.test(q);
    const namedDate = requestedPeriods(question).periods.length > 0;
    const dateOnly =
      namedDate &&
      q
        .split(' ')
        .every(
          (w) =>
            monthNumbers.has(w) ||
            /^(?:\d+(?:th|st|nd|rd|er)?|and|the|one|et|le|du|on|from|what|about|how|for|in|en|pour|celle|celui|de|la|au|vs)$/.test(w),
        );
    const current = /\b(this (pay\w*|week|year)|cette (pa[yi]e|semaine|annee)|sur ce talon|current (pay\w*|week)|latest payslip)\b/.test(q);
    const period =
      namedDate ||
      current ||
      /\b(the week before|semaine d avant|last (week|year|pay\w*)|previous|this (pay\w*|week)|semaine (passee|derniere)|dernier\w*|precedent\w*|cette (pa[yi]e|semaine)|20\d\d)\b/.test(
        q,
      );
    const about =
      /^(and|what about|how about|and what about|and how about|et|puis|pis|qu en est il|for|pour|plutot|no i meant|non je voulais dire)\b/.test(
        q,
      );
    const pronoun =
      /\b(it|its|that|those|did i get any|did i pay any|this deduction|this item|that line|that amount|them|ca|cela|ce montant|cette retenue|cette ligne|pourquoi autant|la dessus|celui la|celle la)\b/.test(
        q,
      );
    const pct = question.includes('%') || /\b(percent(age)?|pct|pourcent(age)?|proportion|part du brut)\b/.test(q);
    const meaning = /\b(what (is|does)|what s|mean|what for|explain|why|sert|quoi|signifie|explique\w*|pourquoi)\b/.test(q);
    const max = /\b(stop paying|done paying|maximum|max|limit|plafond|arrete\w* de (payer|cotiser)|finir\w* de payer)\b/.test(q);
    const remaining =
      /^(quel est le (maximum|plafond)|what (is|s) the (maximum|limit)|how much (is )?left|how much (more|remaining)|combien (il )?(en )?reste\w*|quand (est ce que )?(ca )?(arrete\w*|finit)|when (will|does) (it|that) stop)\b/.test(
        q,
      );
    const unit = /\b(hours?|heures?|hrs?)\b/.test(q);
    const amount = /\b(how much|combien|cost|amount|montant|dollars?|take off|deducted)\b/.test(q);
    const shortTime =
      (annual || period) &&
      q.split(' ').length <= 8 &&
      !/\b(earned|make|made|take home|gagne\w*|recu|total|net\w*|brut\w*|gross|impots?|tax(es)?|taux|rate|overtime|hours|heures|how much did i earn)\b/.test(
        q,
      );
    const onItsOwn =
      !remaining &&
      !about &&
      !pronoun &&
      !shortTime &&
      !/^(how much|combien|why|pourquoi|et en heures|en heures|in hours|in dollars|en argent|quel pourcentage|how many hours|what percentage|what percent|depuis janvier|since january|ytd)$/.test(
        q,
      );
    const chained =
      about && e.line && !/\b(what is|meaning|combien|how much|how many|c est quoi|comment|expliqu\w*|pourquoi|why|when|quand)\b/.test(q);
    const hasSubject =
      e.line ||
      (e.term && !['t:ytd'].includes(e.term) && !(pct && e.term === 't:gross')) ||
      /\b(taxes|impots?|vacances|time off|leave|paie nette|base rate|pay dates?|quelles dates|quelle periode|fiches?|taux horaire|deductions|retenues|talon correct|overtime|pay period|heures travaillees|hours worked|ai je travaille|how long did i work)\b/.test(
        q,
      );
    const multipleLines = e.lines?.length > 1;
    if (!d.message && dateOnly) {
      if (prior < 0)
        return {
          ctx,
          d: newTurn(d, 'unsure', {
            message: fr ? 'Quel montant voulez-vous vérifier pour cette date ?' : 'Which amount would you like to check for that date?',
          }),
        };
      if (prev.pending) {
        const { intent, measure, annual, hours, line, lines, dbl, half, proportion, pending } = prev;
        return {
          ctx: { ...ctx, cur: prior },
          d: newTurn(d, intent, { measure, annual, hours, proportion, ...pending, ents: { ...e, line, lines, dbl, half } }),
        };
      }
    }
    if (prior >= 0 && !d.message && e.line === 'overtime' && prev.hours && /\b(how many were|combien (en|de ces heures))\b/.test(q))
      return { ctx: { ...ctx, cur: prior }, d: newTurn(d, prev.annual ? 'ytd' : 'hours', { hours: prev.hours }) };
    if (
      !d.message &&
      !e.line &&
      prior >= 0 &&
      !hasSubject &&
      /^(can you explain|could you explain|explain|peux tu m expliquer|explique moi|explique)$/.test(q)
    )
      return !prev.line || prev.lines?.length > 1
        ? { ctx, d: chooseLine(d, L, prev.lines || []) }
        : { ctx: { ...ctx, cur: prior }, d: newTurn(d, 'explain', { ents: { ...e, line: prev.line } }) };
    if (!d.message && prior >= 0 && !e.line && pronoun && /\b(per (paid |worked )?hour|par heure|de l heure)\b/.test(q)) {
      if (prev.line || !['gross', 'net', 'breakdown', 'deposit', 'per_hour'].includes(prev.measure || prev.intent))
        return { ctx, d: chooseLine(d, L, prev.lines || []) };
      return { ctx: { ...ctx, cur: prior }, d: newTurn(d, 'per_hour', { annual: prev.annual }) };
    }
    if (
      remaining &&
      !e.line &&
      !hasSubject &&
      !d.message &&
      prior >= 0 &&
      (['qpp', 'qpp2', 'qpip', 'ei'].includes(prev.line) || prev.lines?.length > 1)
    )
      return prev.lines?.length > 1
        ? { ctx, d: chooseLine(d, L, prev.lines) }
        : { ctx: { ...ctx, cur: prior }, d: newTurn(d, 'maximums', { ents: { ...e, line: prev.line } }) };

    if (
      prior >= 0 &&
      !d.message &&
      !e.box &&
      about &&
      !period &&
      !annual &&
      !multipleLines &&
      !/\b(why|pourquoi|comment|when|quand|meaning|mean|sinon|how much|combien)\b/.test(q)
    ) {
      if (prev.pair && !e.line && /\b(brut\w*|net\w*|gross|rate|taux|hours|heures)\b/.test(q)) {
        const pair = prev.pair.map((k) => recs.find((x) => snapshot(x.A) === k && sameWorker(active, x.A)));
        if (pair.every(Boolean)) return { ctx: { ...ctx, cur: prior, pair }, d: newTurn(d, 'compare') };
      }
      if (!prev.pair && !e.line && /\b(gross|brut\w*|net\w*|hourly rate|taux horaire)\b/.test(q)) {
        const intent = /\b(gross|brut\w*)\b/.test(q) ? 'gross' : /\b(net\w*)\b/.test(q) ? 'net' : 'rate';
        return { ctx: { ...ctx, cur: prior }, d: newTurn(d, intent, { annual: prev.annual && intent !== 'rate', measure: intent }) };
      }
    }
    const standalone =
      d.message ||
      e.box ||
      e.cls ||
      multipleLines ||
      onItsOwn ||
      (hasSubject && !chained) ||
      (!chained && !shortTime && !pct && !max && !meaning && !unit && !amount && !/en argent/.test(q));
    if (standalone) return { ctx, d };
    if (prior < 0) {
      if (chained) return { ctx, d: newTurn(d, 'line_amount') };
      if (pronoun || (about && (period || annual)) || /^(why|pourquoi|combien|how much|what percentage|quel pourcentage)$/.test(q))
        return { ctx, d: chooseLine(d, L, []) };
      return { ctx, d };
    }
    if (!chained && prev.lines?.length > 1) return { ctx, d: chooseLine(d, L, prev.lines) };
    const line = chained ? e.line : prev.line;
    const same = !chained || line === prev.line;
    const ents = { ...e, line, lines: line ? [line] : [], dbl: chained ? e.dbl : prev.dbl, half: chained ? e.half : prev.half };
    const nextCtx = { ...ctx, cur: current ? cur : prior };
    const answerAs = (intent, more = {}) => ({ ctx: nextCtx, d: newTurn(d, intent, { ents, ...more }) });
    if (prev.pair && !period && !annual && (chained || pronoun) && !pct && !max) {
      const pair = prev.pair.map((k) => recs.find((x) => snapshot(x.A) === k && sameWorker(active, x.A)));
      if (pair.every(Boolean)) return { ctx: { ...nextCtx, pair }, d: newTurn(d, 'compare', { ents }) };
    }
    if (max || (chained && prev.intent === 'maximums')) return line ? answerAs('maximums') : { ctx, d: chooseLine(d, L, []) };
    if (pct) {
      if (!line) return { ctx, d: chooseLine(d, L, []) };
      return answerAs('line_amount', { proportion: true, annual: annual || (!period && prev.annual) });
    }
    if (meaning && !amount && !shortTime && !chained && !unit) {
      if (line) return answerAs('explain');
      if (prev.intent === 'net' || prev.intent === 'breakdown') return answerAs('breakdown');
      return { ctx, d: chooseLine(d, L, []) };
    }
    if (
      !line &&
      ![
        'net',
        'gross',
        'hours',
        'taxes_total',
        'withheld',
        'deposit',
        'rate',
        'per_hour',
        'breakdown',
        'period',
        'compare',
        'ytd',
      ].includes(prev.intent)
    )
      return { ctx, d: chooseLine(d, L, []) };
    const hours = unit
      ? d.hours || 'worked'
      : !amount && (same || ['regular', 'overtime', 'sick', 'vacation', 'night', 'evening', 'holiday'].includes(line))
        ? prev.hours
        : null;
    const yearly = annual || (!period && prev.annual);
    const measure = prev.measure || prev.intent;
    if (!line && yearly && measure === 'rate') {
      if (current || namedDate) return answerAs('rate');
      return {
        ctx,
        d: newTurn(d, 'unsure', {
          message: fr
            ? 'Un taux horaire ne se cumule pas. Pour quelle date de paie voulez-vous connaître le taux ?'
            : 'An hourly rate has no year-to-date total. Which payment date should I use?',
        }),
      };
    }
    if (yearly && measure === 'per_hour' && !line) return answerAs('per_hour', { annual: true });
    if (yearly) return answerAs('ytd', { hours, annual: true, measure });
    if (line && hours) return answerAs('hours', { hours });
    if (line) return answerAs('line_amount', { hours });
    if (unit || hours) return answerAs('hours', { hours: hours || 'worked' });
    return answerAs(measure === 'ytd' ? 'breakdown' : measure);
  }

  function remember(ctx, source, d, scope) {
    if (
      !lineQuestions.includes(d.intent) &&
      !['net', 'gross', 'withheld', 'rate', 'taxes_total', 'deposit', 'per_hour', 'breakdown', 'period'].includes(d.intent)
    )
      return;
    const e = d.ents;
    if (['line_amount', 'explain'].includes(d.intent) && !e.line) return;
    return {
      anchor: snapshot(ctx.recs[ctx.cur].A),
      source: snapshot((scope.pair?.[1] || source).A),
      pair: scope.pair?.map((x) => snapshot(x.A)),
      intent: d.intent,
      line: e.line,
      lines: e.lines,
      dbl: e.dbl,
      half: e.half,
      annual: d.intent === 'ytd' || d.annual,
      hours: d.hours,
      measure: d.measure,
      proportion: d.proportion,
      pending: scope.dates ? { dates: scope.dates, pendingIndex: scope.pendingIndex } : undefined,
    };
  }

  function answer(question, original) {
    const { recs } = original;
    const active = recs[original.cur].A;
    const lang = langOf(question, original.lang);
    const fr = lang === 'fr';
    const baseL = original.makeL(lang, active.agreement, active.meta.year);
    const decision = refine(question, decide(question, active.agreement), active.agreement, lang);
    const { ctx, d } = followUp(question, original, requestedLines(question, decision, baseL), baseL);
    const out = { intent: d.intent, conf: d.conf, lang, paras: [], links: [], chips: [] };
    if (d.message) return { ...out, paras: [d.message], chips: d.choices || [] };
    if (d.conf < 0.35 && !['greeting', 'thanks'].includes(d.intent)) d.intent = 'unsure';
    const scope = resolveScope(question, ctx, d, lang);
    if (scope.message)
      return {
        ...out,
        context: scope.dates ? remember(original, recs[ctx.cur], d, scope) : undefined,
        paras: [scope.message],
        open: !!scope.open,
        chips: scope.open ? [baseL.s.ask.starters[2]] : [],
      };
    const rec = recs[scope.cur],
      A = rec.A,
      ag = A.agreement;
    if (rec !== recs[original.cur]) out.record = rec;
    const L = ctx.makeL(lang, ag, A.meta.year),
      s = L.s,
      k = s.ask,
      S = A.summary;
    const e = d.ents;
    const starters = ctx.starters?.(lang) || k.starters;
    if (d.intent === 'ytd' && !e.line && !d.measure) {
      const q = normalize(question);
      const net = /\b(net(te)?|take home)\b/.test(q),
        gross = /\b(brut(e)?|gross)\b/.test(q);
      d.measure = d.hours
        ? 'hours'
        : /\b(before (any )?deductions|avant (les )?retenues)\b/.test(q)
          ? 'gross'
          : /\b(after (all )?deductions|apres (les )?retenues)\b/.test(q)
            ? 'net'
            : /\b(impots?|tax(es)?)\b/.test(q)
              ? 'taxes_total'
              : /\b(deductions|retenues|withheld)\b/.test(q)
                ? 'withheld'
                : net !== gross
                  ? net
                    ? 'net'
                    : 'gross'
                  : 'ytd';
    }
    if (
      (scope.annual || d.annual) &&
      !d.proportion &&
      ['gross', 'net', 'withheld', 'line_amount', 'hours', 'taxes_total', 'tax_rate', 'ytd', 'deposit'].includes(d.intent)
    ) {
      d.measure ??= d.intent;
      d.intent = 'ytd';
    }
    if (d.proportion && scope.annual) d.annual = true;
    const intent = (out.intent = d.intent);
    out.context = remember(original, rec, d, scope);
    const P = (t) => {
      if (t) out.paras.push(t);
    };
    const Li = (t) => {
      if (t) out.paras.push({ li: t });
    };
    const link = (label, go) => {
      if (!out.links.some(([l, g]) => l === label && g === go)) out.links.push([label, go]);
    };
    if (out.record && A.meta.payDate && !['ytd', 'compare', 'deposit', 'net', 'period'].includes(intent))
      P((fr ? 'Paie du ' : 'Payment dated ') + L.date(A.meta.payDate) + '.');

    const unavailable = fr ? 'montant indisponible' : 'amount unavailable';
    const money = (v) => (Number.isFinite(v) ? L.money(v) : unavailable);
    const scoped = (id, yearly) => lines(A, id, yearly).filter((l) => id !== 'overtime' || overtimeMatches(e, l));
    const labelFor = (id) => lineName(id, e, L);
    const lineText = (id, allOvertime = false) => {
      const entries = (yearly) => (allOvertime ? lines(A, id, yearly) : scoped(id, yearly));
      const ls = entries(false);
      if (!ls.length) return null;
      const amt = total(ls, 'amount'),
        ytd = total(entries(true), 'ytd');
      const l0 = ls[0];
      if (l0.type === 'earning') {
        const h = total(ls, 'hours');
        // one rate when every line has the same one (a shift premium split by department is still one rate)
        const rates = [...new Set(ls.filter((l) => l.amount).map((l) => l.rate))];
        return k.earnLine(
          allOvertime ? L.kind(id) : labelFor(id),
          money(amt),
          h != null ? L.h(h) : '',
          rates.length === 1 && rates[0] ? L.money(rates[0]) : '',
          money(ytd),
        );
      }
      if (l0.type === 'tax')
        return k.taxLine(
          L.kind(id),
          money(amt),
          amt != null && l0.pct != null && S.gross ? L.pct((amt / S.gross) * 100) : '',
          money(ytd),
          l0.max && A.province === 'QC' && ytd != null ? L.money(l0.max) : '',
          !!l0.reached,
        );
      return k.dedLine(L.kind(id), money(amt), money(ytd));
    };
    const shiftRate = (id) => (ag && ag.shiftPremium && ag.shiftPremium[id] ? k.shiftRate(L.kind(id), L.money(ag.shiftPremium[id])) : '');
    const missingNet = fr
      ? 'La paie nette est illisible sur ce talon. Vérifiez le montant dans le PDF original.'
      : 'Net pay could not be read. Check the amount in the original PDF.';
    const missingGross = fr
      ? 'La paie brute est illisible sur ce talon. Vérifiez le montant dans le PDF original.'
      : 'Gross pay could not be read. Check the amount in the original PDF.';
    const noteAdjustment = () => {
      const prior = A.earnings.filter((x) => x.current && x.retro);
      if (!prior.length) return false;
      const amount = money(total(prior, 'amount'));
      const hours = A.retroHours && prior.every((x) => x.hours != null) ? ' (' + L.h(A.retroHours) + ')' : '';
      P(
        fr
          ? 'Ajustement pour une période antérieure' + hours + ' — ' + amount + '.'
          : 'Prior-period adjustment' + hours + ' — ' + amount + '.',
      );
      return true;
    };
    const paymentText = () => {
      const payments = A.payments;
      const date = A.meta.payDate && L.dateW(A.meta.payDate);
      if (S.net == null) P(missingNet);
      else if (payments.length === 1 && payments[0].amount === S.net && date) {
        const { bank } = payments[0];
        P(intent === 'net' ? k.net(L.money(S.net), date, bank) : k.deposit(date, bank, L.money(S.net)));
        return;
      } else P((fr ? 'Paie nette' : 'Net pay') + (date ? ' (' + date + ')' : '') + ' — ' + L.money(S.net) + '.');
      if (!payments.length) {
        if (intent === 'deposit') P(fr ? 'Aucun dépôt lisible sur le talon.' : 'No deposit could be read from the payslip.');
        return;
      }
      if (payments.length > 1) P(payments.length + (fr ? ' dépôts' : ' deposits'));
      payments.forEach((p, i) => Li((fr ? 'Dépôt ' : 'Deposit ') + (i + 1) + (p.bank ? ' · ' + p.bank : '') + ' — ' + money(p.amount)));
      if (S.net != null && total(payments, 'amount') !== S.net)
        P(fr ? 'Vérifiez les dépôts dans le PDF original.' : 'Check the deposits in the original PDF.');
    };
    // Premium hours overlap regular or overtime hours. Adjustments belong to
    // other periods. Never add cumulative columns from two different slips.
    const hourText = (h) => (h == null ? (fr ? 'heures indisponibles' : 'hours unavailable') : L.h(h));
    const timeRows = (yearly) =>
      A.earnings.filter(
        (x) => (yearly || x.current) && !x.retro && ['regular', 'overtime', 'vacation', 'holiday', 'sick', 'bereavement'].includes(x.cat),
      );
    const workRows = (paid) => paid.filter((x) => ['regular', 'overtime'].includes(x.cat));
    const describeHours = (yearly) => {
      const field = yearly ? 'ytdHours' : 'hours';
      if (e.line) {
        for (const id of e.lines || [e.line]) {
          const entries = scoped(id, yearly);
          if (!entries.length) P(k.notOnSlip(labelFor(id)));
          else if (entries[0].type !== 'earning') P(fr ? 'Cette ligne ne donne pas un nombre d’heures.' : 'This item doesn’t list hours.');
          else P(`${labelFor(id)} — ${hourText(total(entries, field))} (${money(total(entries, yearly ? 'ytd' : 'amount'))}).`);
        }
        return;
      }
      const categories = ['regular', 'overtime', 'vacation', 'holiday', 'sick', 'bereavement'];
      const paid = timeRows(yearly);
      const worked = workRows(paid);
      if (!paid.length) {
        P(k.noHours);
        return;
      }
      const primary = d.hours === 'worked';
      const paidText = (fr ? 'Heures payées' : 'Paid hours') + ' — ' + hourText(total(paid, field)) + '.';
      const workText = (fr ? 'Heures travaillées' : 'Hours worked') + ' — ' + hourText(total(worked, field)) + '.';
      P(primary ? workText : paidText);
      if (worked.length !== paid.length) P(primary ? paidText : workText);
      const parts = categories
        .filter((id) => paid.some((x) => x.cat === id))
        .map(
          (id) =>
            (s.cat[id] || L.kind(id)) +
            ' ' +
            hourText(
              total(
                paid.filter((x) => x.cat === id),
                field,
              ),
            ),
        );
      if (parts.length > 1) P(parts.join(' · ') + '.');
      if (!yearly && A.premiumHours && total(worked, field) != null) P(k.premHours(L.num(A.premiumHours), L.num(A.hoursWorked)));
    };
    const asOf = () => P((fr ? 'Cumul au ' : 'Year to date through ') + L.date(A.meta.payDate) + '.');

    switch (intent) {
      case 'net': {
        paymentText();
        if (S.gross != null && S.net != null) P(k.netEq(L.money(S.gross), L.money(r2(S.gross - S.net)), L.money(S.net)));
        link(s.tabs.pay, 'pay');
        break;
      }
      case 'gross': {
        if (S.gross == null) {
          P(missingGross);
          link(s.seeChecks, 'checks');
          break;
        }
        const active = A.earnings.filter((x) => x.current && !x.retro);
        const hoursKnown = active.every(
          (x) => x.hours != null || !['regular', 'overtime', 'vacation', 'holiday', 'sick', 'bereavement'].includes(x.cat),
        );
        P(k.gross(L.money(S.gross), hoursKnown && A.hoursPaid ? L.h(A.hoursPaid) : ''));
        if (active.some((x) => x.amount == null && x.cat !== 'unpaid')) {
          P(
            fr
              ? 'Le détail des gains est incomplet. Vérifiez le PDF original.'
              : 'The earnings breakdown is incomplete. Check the original PDF.',
          );
          link(s.seeChecks, 'checks');
        } else {
          const cats = {};
          active.forEach((x) => {
            if (x.amount != null) cats[x.cat] = (cats[x.cat] || 0) + x.amount;
          });
          const top = Object.entries(cats)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([c, v]) => `${L.kind(c)} ${L.money(v)}`);
          if (top.length > 1) P(k.grossParts(top.join(', ')));
        }
        noteAdjustment();
        link(s.payNav ? s.payNav.earnings : s.tabs.pay, 'pay:c-earnings');
        break;
      }
      case 'withheld':
      case 'breakdown': {
        if (S.net == null || S.gross == null) {
          P(S.net == null ? missingNet : missingGross);
          link(s.seeChecks, 'checks');
          break;
        }
        const w = r2(S.gross - S.net);
        P(
          intent === 'withheld' && S.gross
            ? k.withheld(L.money(w), L.pct((w / S.gross) * 100, 0))
            : k.breakdown(L.money(S.gross), L.money(S.net), L.money(w)),
        );
        const rows = [...A.taxes, ...A.deductions];
        const readable = rows.filter((x) => Number.isFinite(x.amount));
        const known = total(readable, 'amount');
        const partial = rows.length !== readable.length || (known ?? 0) !== w;
        const parts = A.split.filter((x) => x.id !== 'net' && x.amount !== 0);
        if (parts.length) P(k.partsHead);
        for (const x of parts) {
          const pct = x.amount != null && S.gross ? ' (' + L.pct((x.amount / S.gross) * 100, 0) + ')' : '';
          Li(s.split[x.id] + ' ' + money(x.amount) + pct);
        }
        if (partial) {
          const diff = known != null && known !== w ? L.money(Math.abs(r2(w - known))) : '';
          P(
            fr
              ? 'Répartition incomplète. Vérifiez les retenues dans le PDF original.'
              : 'Incomplete breakdown. Check the deductions in the original PDF.',
          );
          if (diff)
            P(
              fr
                ? `Les lignes lisibles totalisent ${L.money(known)}. L’écart avec le total retenu est de ${diff}.`
                : `Readable lines total ${L.money(known)}. They differ from the total withheld by ${diff}.`,
            );
          link(s.seeChecks, 'checks');
        }
        if (intent === 'breakdown') {
          const big = readable
            .filter((x) => x.amount > 0)
            .sort((a, b) => b.amount - a.amount)
            .slice(0, 3)
            .map((x) => `${L.kind(x.kind === 'other' ? 'otherDed' : x.kind)} ${L.money(x.amount)}`);
          if (!partial && big.length) P(k.biggest(big.join(', ')));
          const ins = [];
          const cur2 = A.earnings.filter((x) => x.current);
          if (cur2.some((x) => x.retro)) ins.push(k.noteRetro);
          const ot = total(
            cur2.filter((x) => x.cat === 'overtime' && !x.retro),
            'hours',
          );
          if (ot) ins.push(k.noteOt(L.h(ot)));
          if (A.checkStats.warn) ins.push(k.noteWarn(A.checkStats.warn));
          if (ins.length) P(ins.join(' '));
        }
        link(s.payNav ? s.payNav.ledger : s.tabs.pay, 'pay:p-where');
        break;
      }
      case 'deposit':
      case 'period': {
        const freq = !A.meta.frequencyUncertain && { 52: s.weekly, 26: s.biweekly, 24: s.semimonthly, 12: s.monthly }[A.meta.P];
        if (intent === 'deposit') paymentText();
        if (A.meta.periodStart && A.meta.periodEnd) P(k.period(L.range(A.meta.periodStart, A.meta.periodEnd), freq || ''));
        else P(fr ? 'La période de paie est à confirmer.' : 'The pay period needs to be confirmed.');
        if (A.meta.frequencyUncertain) P(fr ? 'La fréquence de paie est à confirmer.' : 'The pay frequency needs to be confirmed.');
        break;
      }
      case 'line_amount':
      case 'explain': {
        const id = e.line || e.term;
        if (!id) {
          P(k.whichLine);
          out.chips = [...A.taxes.slice(0, 2), ...A.deductions.slice(0, 2)].map((x) =>
            k.chipAmount(L.kind(x.kind === 'other' ? 'otherDed' : x.kind)),
          );
          break;
        }
        if (id.startsWith('t:')) {
          const t = k.term[id.slice(2)];
          P(t[0] + (lang === 'fr' ? ' : ' : ': ') + t[1]);
          if (id === 't:codes') link(s.guideNav.codes, 'guide:codes');
          break;
        }
        const items = e.lines || [id];
        if (d.proportion && d.annual) asOf();
        for (const id of items) {
          if (d.proportion) {
            const amt = total(scoped(id, d.annual), d.annual ? 'ytd' : 'amount');
            const gross = d.annual ? S.grossYtd : S.gross;
            if (amt == null || !gross)
              P(
                fr
                  ? 'Pourcentage indisponible. Vérifiez le montant et le brut sur le talon.'
                  : 'Percentage unavailable. Check the item and gross pay on the slip.',
              );
            else P(`${labelFor(id)} — ${L.pct((100 * amt) / gross)} ${fr ? 'du brut' : 'of gross pay'} (${money(amt)} / ${money(gross)}).`);
            link(k.see(L.kind(id)), goFor(A, id));
            continue;
          }
          // double time: the overtime lines at twice the rate, or say there are none and give the rest of the overtime
          if (id === 'overtime' && e.dbl && intent === 'line_amount') {
            const dbl = lineText(id);
            P(dbl || k.noDouble);
            if (!dbl) P(lineText(id, true));
            link(k.see(L.kind(id)), goFor(A, id));
            continue;
          }
          const text = lineText(id);
          const past = text ? [] : scoped(id, true);
          if (intent === 'explain' || (!text && !past.length)) P(`${L.kind(id)}${lang === 'fr' ? ' : ' : ': '}${L.expl(id) || k.noExpl}`);
          if (past.length) {
            P(fr ? 'Aucune ligne active pour cette paie.' : 'No current payment for this item.');
            P(k.ytdLine(labelFor(id), money(total(past, 'ytd'))));
          } else P(text || k.notOnSlip(labelFor(id)));
          if (['evening', 'night'].includes(id)) P(shiftRate(id));
          if (text) link(k.see(L.kind(id)), goFor(A, id));
        }
        if (!d.proportion && items.some((id) => ['regular', 'overtime'].includes(id))) noteAdjustment();
        break;
      }
      case 'taxes_total':
      case 'tax_rate': {
        const inc = A.taxes.filter((t) => ['fedTax', 'qcTax', 'provTax'].includes(t.kind));
        const it = total(inc, 'amount');
        if (it == null) {
          P(fr ? 'Le total des impôts est indisponible sur ce talon.' : 'Total income tax is unavailable on this payslip.');
          link(s.seeChecks, 'checks');
          break;
        }
        P(
          k.incomeTax(
            inc.map((t) => `${L.kind(t.kind)} ${L.money(t.amount)}`).join(', '),
            L.money(it),
            S.gross ? L.pct((it / S.gross) * 100) : '',
          ),
        );
        const gov = A.taxes.filter((t) => !['fedTax', 'qcTax', 'provTax'].includes(t.kind) && t.amount !== 0);
        if (gov.length) P(k.govPlans(gov.map((t) => `${L.kind(t.kind)} ${money(t.amount)}`).join(', ')));
        if (intent === 'tax_rate' && S.gross && S.net != null && A.province === 'QC')
          P(k.rateNote(L.pct(((S.gross - S.net) / S.gross) * 100, 0)));
        link(s.payNav ? s.payNav.taxes : s.tabs.pay, 'pay:c-taxes');
        break;
      }
      case 'hours': {
        describeHours(false);
        noteAdjustment();
        link(s.payNav ? s.payNav.earnings : s.tabs.pay, 'pay:c-earnings');
        break;
      }
      case 'rate': {
        const main = (A.rateMatches || []).find((r) => r.hit && r.rate === A.mainRate);
        P(A.mainRate ? k.rate(L.money(A.mainRate)) : k.noRate);
        if (main) P(k.rateClass(main.hit.cls, main.hit.level));
        const others = [
          ...new Set(
            A.earnings
              .filter((x) => x.current && !x.retro && x.rate && x.cat === 'regular' && Math.abs(x.rate - A.mainRate) > 0.004)
              .map((x) => x.rate),
          ),
        ];
        if (others.length) P(k.otherRates(others.map((r) => L.money(r)).join(', ')));
        if (ag) link(s.guideNav.agreement, 'guide:agreement');
        break;
      }
      case 'per_hour': {
        const yearly = scope.annual || d.annual;
        const worked = /\b(per worked hour|per hour worked|heure travaillee)\b/.test(normalize(question));
        const paid = timeRows(yearly);
        const hours = total(worked ? workRows(paid) : paid, yearly ? 'ytdHours' : 'hours');
        const gross = yearly ? S.grossYtd : S.gross;
        const net = yearly ? S.netYtd : S.net;
        if (yearly) asOf();
        if (!hours || gross == null || net == null) {
          P(
            fr
              ? 'Moyenne indisponible. Vérifiez les heures et les montants sur le talon.'
              : 'Average unavailable. Check the hours and pay totals on the payslip.',
          );
          break;
        }
        if (!yearly && noteAdjustment()) {
          if (A.retroAmount != null && !A.earnings.some((x) => x.current && x.retro && x.amount == null)) {
            const rate = L.money((gross - A.retroAmount) / hours);
            P(
              fr
                ? 'Moyenne brute hors ajustement par heure ' + (worked ? 'travaillée' : 'payée') + ' — ' + rate + '.'
                : 'Gross average excluding the adjustment per ' + (worked ? 'worked' : 'paid') + ' hour — ' + rate + '.',
            );
          }
          P(fr ? 'Le net par heure de cette période est indisponible.' : 'Net pay per hour for this period is unavailable.');
          break;
        }
        P(
          k.perHour(
            L.money(gross / hours),
            L.money(net / hours),
            L.h(hours) + (fr ? (worked ? ' travaillées' : ' payées') : worked ? ' worked' : ' paid'),
          ),
        );
        break;
      }
      case 'sick_left':
      case 'bank_left':
      case 'vacation_left': {
        const T = A.timeOff;
        if (!T) {
          P(k.noTimeOff);
          break;
        }
        // balances are as of the payslip: say so when it isn't a recent one
        if (A.meta.payDate && A.meta.payDate < isoDaysAgo(14)) P(k.asOfSlip(L.date(A.meta.payDate)));
        if (intent === 'sick_left') {
          if (!T.sick) P(k.noTimeOff);
          else if (T.sick.of) {
            P(k.sickLeft(L.h(T.sick.left), L.num(Math.round((T.sick.left / 8) * 10) / 10), L.num(T.sick.of / 8)));
            if (T.sick.raw < 0) P(k.sickRaw(L.num(T.sick.raw)));
            P(PD.agText(ag, lang, 'sickLeft', { days: L.num(T.sick.of / 8), hours: L.num(T.sick.of) }));
          } else P(k.sickWorkday(L.h(T.sick.left)));
        } else if (intent === 'bank_left') P(T.bank ? k.bankLeft(L.h(T.bank.left)) : k.noTimeOff);
        else if (T.vacation) {
          const v = T.vacation;
          P(
            v.likelyDollars
              ? k.vacLeft(L.money(v.balance), v.hours != null ? L.num(Math.round(v.hours * 10) / 10) : '', v.dollars)
              : k.vacLeftRaw(L.num(v.balance)),
          );
          if (v.accruing != null) P(k.vacAccruing(v.likelyDollars ? L.money(v.accruing) : L.num(v.accruing)));
        } else P(k.noTimeOff);
        link(s.toff.title, 'pay:p-toff');
        break;
      }
      case 'ytd': {
        if (!A.meta.year || !A.meta.payDate) {
          P(
            fr
              ? 'Sélectionnez un talon daté de l’année demandée pour consulter le cumul.'
              : 'Select a payslip dated in the requested year to see its totals.',
          );
          break;
        }
        if (d.hours) {
          asOf();
          describeHours(true);
        } else if (e.line) {
          asOf();
          for (const id of e.lines || [e.line]) {
            const ls = scoped(id, true);
            if (ls.length) P(k.ytdLine(labelFor(id), money(total(ls, 'ytd'))));
            else P(k.notOnSlip(labelFor(id)));
          }
        } else if (d.measure === 'tax_rate' || d.measure === 'taxes_total') {
          asOf();
          const taxable = A.taxes.filter((t) => ['fedTax', 'qcTax', 'provTax'].includes(t.kind));
          const tax = total(taxable, 'ytd');
          P(k.ytdLine(fr ? 'Impôt sur le revenu' : 'Income tax', money(tax)));
          if (d.measure === 'tax_rate')
            P(
              tax == null || !S.grossYtd
                ? fr
                  ? 'Pourcentage indisponible.'
                  : 'Percentage unavailable.'
                : L.pct((100 * tax) / S.grossYtd) + (fr ? ' du brut.' : ' of gross pay.'),
            );
        } else {
          const withheld = S.grossYtd == null || S.netYtd == null ? null : r2(S.grossYtd - S.netYtd);
          const specific = {
            gross: [fr ? 'Paie brute' : 'Gross pay', S.grossYtd],
            net: [fr ? 'Paie nette' : 'Net pay', S.netYtd],
            withheld: [fr ? 'Retenues totales' : 'Total withheld', withheld],
          }[d.measure];
          if (specific) {
            asOf();
            P(k.ytdLine(specific[0], money(specific[1])));
          } else P(k.ytd(money(S.grossYtd), money(S.netYtd), money(withheld), L.date(A.meta.payDate)));
        }
        link(s.tabs.year, 'year');
        break;
      }

      case 'maximums': {
        const mx = A.taxes.filter(
          (t) =>
            A.province === 'QC' &&
            t.annualMax &&
            t.ytd != null &&
            (!e.line || t.kind === e.line || (e.line === 'qpp' && t.kind === 'qpp2')),
        );
        const Pj = A.projections || {};
        if (!mx.length) {
          P(
            fr
              ? 'Ce talon ne permet pas de vérifier le maximum annuel demandé.'
              : 'The requested annual limit cannot be verified from this payslip.',
          );
          break;
        }
        mx.forEach((t) => {
          const p = !A.meta.frequencyUncertain && Pj[t.kind];
          let status = fr ? 'Date prévue indisponible.' : 'Forecast date unavailable.';
          if (t.excess > 0)
            status = fr
              ? 'Le cumul dépasse le maximum de ' + L.money(t.excess) + '. Vérifiez les ajustements.'
              : 'The total exceeds the limit by ' + L.money(t.excess) + '. Check any adjustments.';
          else if (t.maxReached) status = k.maxHit;
          else if (p) status = p.thisYear ? k.maxSoon(L.dateS(p.date), L.money(p.perPay)) : k.maxLater;
          (mx.length > 1 ? Li : P)(k.maxLine(L.kind(t.kind), L.money(t.ytd), L.money(t.annualMax), status));
        });
        link(s.yearNav ? s.yearNav.max : s.tabs.year, 'year:y-max');
        break;
      }
      case 'slips': {
        // Imported annual forms never enter Ask. A box is meaningful only for its requested form.
        const named = ['t4', 'rl1'].filter((form) => e.ids.includes('t:' + form));
        const forms = named.length ? named : ['t4', 'rl1'];
        const key = (id) => id.toLowerCase().replace(/[^a-z0-9]/g, '');
        const supported = e.box && forms.some((f) => A.slipBoxes?.[f]?.some((id) => key(id) === e.box));
        const rows = forms.flatMap((form) =>
          (A.slips?.[form] || [])
            .filter(
              ([id, kind, amount]) =>
                amount != null && (e.box ? key(id) === e.box : ['empIncome', 'fedTax', 'qcTax', 'qpp', 'ei'].includes(kind)),
            )
            .map(
              ([id, kind, amount]) =>
                (form === 't4' ? 'T4' : s.rl1) +
                (fr ? ' case ' : ' box ') +
                id +
                ' (' +
                (s.slipName[kind] || kind) +
                ') ' +
                L.money(amount),
            ),
        );
        if (rows.length) {
          P(
            fr
              ? 'Estimations selon le talon du ' + L.date(A.meta.payDate) + '.'
              : 'Estimates from the payslip dated ' + L.date(A.meta.payDate) + '.',
          );
          rows.forEach(Li);
        } else if (!e.box) P(k.noSlips);
        else if (!supported)
          P(fr ? 'Cette case n’est pas prise en charge pour le feuillet demandé.' : 'This box is unsupported for the requested form.');
        else P(fr ? 'Ce talon ne permet pas d’estimer cette case.' : 'This payslip has no estimate for that box.');
        if (A.meta.year === 2025)
          P(fr ? 'Consultez Année pour voir les montants des feuillets importés.' : 'See Year for amounts from imported forms.');
        link(s.yearNav ? s.yearNav.slips : s.tabs.year, 'year:y-slips');
        break;
      }
      case 'employer': {
        if (!A.employer.length) {
          P(k.noEmployer);
          break;
        }
        const employerTotal = total(A.employer, 'amount');
        const entries = A.employer.map((x) => `${L.kind(x.kind)} ${money(x.amount)}`);
        if (employerTotal == null) {
          P(fr ? 'Total de l’employeur indisponible. Vérifiez le PDF original.' : 'Employer total unavailable. Check the original PDF.');
          entries.forEach(Li);
        } else P(k.employer(entries.join(', '), L.money(employerTotal)));
        link(s.payNav ? s.payNav.employer : s.tabs.pay, 'pay:c-employer');
        break;
      }
      case 'checks': {
        const verdict = PD.checkVerdict(A, L);
        P(verdict.headline);
        P(verdict.summary);
        for (const c of verdict.attention.filter((item, i) => i < 3 || item.outcome === 'different')) {
          const title = typeof c.title === 'function' ? c.title(L) : c.title;
          const detail = typeof c.detail === 'function' ? c.detail(L) : c.detail;
          Li(detail && verdict.attention.length <= 3 ? title + '. ' + detail : title);
        }
        link(s.seeChecks, 'checks');
        break;
      }
      case 'retro': {
        const rr = A.earnings.filter((x) => x.current && x.retro);
        if (!rr.length) {
          P(k.noRetro);
          P(L.expl('retro'));
          break;
        }
        const adjustment = total(rr, 'amount');
        if (adjustment == null)
          P(fr ? 'Montant rétroactif indisponible. Vérifiez le PDF original.' : 'Back pay amount unavailable. Check the original PDF.');
        else P(k.retro(L.money(adjustment), rr[0].dates ? L.range(rr[0].dates.from, rr[0].dates.to) : ''));
        link(s.payNav ? s.payNav.earnings : s.tabs.pay, 'pay:c-earnings');
        break;
      }
      case 'compare':
        compare(out, P, Li, link, { ...ctx, pair: scope.pair }, L, k, e);
        break;
      case 'holidays': {
        if (!ag || !ag.holidays) {
          P(k.noAgreement);
          break;
        }
        const y = new Date().getFullYear(),
          list = ag.holidays[lang] || ag.holidays.en;
        const days = PD.holidayList(y, ag.holidayIds).concat(PD.holidayList(y + 1, ag.holidayIds));
        const dates = days.map((h) => h.date);
        const n = list.length,
          today = todayIso(); // the local date, not UTC (evenings in Québec are already tomorrow in UTC)
        // the weekend rule can move a holiday onto another one, even across New Year: that date is for the plant to set, as in the Guide
        const clash = (i) => days[i].clash;
        if (d.hol >= 0) {
          const i = dates[d.hol] >= today ? d.hol : n + d.hol;
          P(clash(i) ? k.holidayTbc(list[d.hol], y + Math.floor(i / n)) : k.holidayIs(list[d.hol], L.dateW(dates[i])));
        } else {
          const nxt = dates.map((iso, i) => [iso, i % n, i]).filter(([iso, , i]) => iso >= today && !clash(i))[0];
          if (nxt) P(k.nextHoliday(list[nxt[1]], L.dateW(nxt[0])));
          P(k.holidayCount(n, PD.agText(ag, lang, 'holidaysRef')));
        }
        link(s.guideNav.agreement, 'guide:agreement');
        break;
      }
      case 'vacation_rule': {
        if (!ag || !ag.vacation) {
          P(k.noAgreement);
          break;
        }
        const rows = ag.vacation;
        const yrs = e.years != null ? +e.years : null;
        const span = (row) => {
          const t = row.svc.en.toLowerCase(),
            nums = (t.match(/\d+/g) || []).map(Number);
          if (/under|less/.test(t)) return [0, nums[0]];
          if (/more|\+|over/.test(t)) return [nums[0], 99];
          return [nums[0] || 0, nums[1] != null ? nums[1] : 99];
        };
        const fit =
          yrs != null
            ? rows.filter((r) => {
                const [a, b] = span(r);
                return yrs >= a && yrs < b;
              })
            : [];
        const vr = fit.length ? fit : rows;
        vr.forEach((r) =>
          (vr.length > 1 ? Li : P)(
            `${r.svc[lang] || r.svc.en}${lang === 'fr' ? ' : ' : ': '}${r.len[lang] || r.len.en} (${L.pct(r.pct, 1)})`,
          ),
        );
        link(s.guideNav.agreement, 'guide:agreement');
        break;
      }
      case 'sick_rule':
      case 'overtime_rule':
      case 'shift_rule': {
        if (intent === 'shift_rule') {
          for (const id of ['evening', 'night']) {
            if (e.line && e.line !== id) continue;
            const text = lineText(id);
            if (text) {
              P(text);
              link(k.see(L.kind(id)), goFor(A, id));
            }
          }
        }
        if (!ag) {
          P(intent === 'shift_rule' ? k.noAgreement : L.expl(intent === 'sick_rule' ? 'sick' : 'overtime'));
          break;
        }
        const kinds =
          intent === 'sick_rule'
            ? ['sick']
            : intent === 'overtime_rule'
              ? ['overtime']
              : e.line === 'night'
                ? ['night']
                : e.line === 'evening'
                  ? ['evening']
                  : ['evening', 'night'];
        kinds.forEach((kk) => P(`${L.kind(kk)}${lang === 'fr' ? ' : ' : ': '}${L.expl(kk)}`));
        if (intent === 'sick_rule' && A.timeOff && A.timeOff.sick && A.timeOff.sick.of)
          P(k.sickLeft(L.h(A.timeOff.sick.left), L.num(Math.round((A.timeOff.sick.left / 8) * 10) / 10), L.num(A.timeOff.sick.of / 8)));
        link(s.guideNav.agreement, 'guide:agreement');
        break;
      }
      case 'wage_scale': {
        // the scale in effect today, and the payslip's own scale when that was an earlier one
        const slipSc = ag && PD.scaleFor(ag, A.meta.periodStart || A.meta.payDate);
        const sc = (ag && PD.scaleFor(ag, todayIso())) || slipSc;
        if (!sc) {
          P(k.noAgreement);
          break;
        }
        const then = slipSc && slipSc.from !== sc.from ? slipSc : null;
        const lv = (e.level || '').toUpperCase();
        if (e.cls && sc.rates[e.cls]) {
          const r = sc.rates[e.cls];
          P(
            lv && r[lv] != null
              ? k.scaleOne(e.cls, lv, L.money(r[lv]), L.date(sc.from))
              : k.scaleClass(e.cls, ['A', 'B', 'C'].map((x) => `${x} ${L.money(r[x])}`).join(', '), L.date(sc.from)),
          );
          const rt = then && then.rates[e.cls];
          if (rt)
            P(
              k.scaleThen(
                L.date(A.meta.payDate),
                L.date(then.from),
                lv && rt[lv] != null ? L.money(rt[lv]) : ['A', 'B', 'C'].map((x) => `${x} ${L.money(rt[x])}`).join(', '),
              ),
            );
          const jobs = ag.jobs && ag.jobs[e.cls];
          if (jobs && jobs.length) P(k.scaleJobs(jobs.slice(0, 4).join(', ')));
        } else {
          const all = Object.values(sc.rates).flatMap((r) => Object.values(r));
          P(k.scaleRange(L.date(sc.from), L.money(Math.min(...all)), L.money(Math.max(...all)), Object.keys(sc.rates).length));
          if (then) P(k.scaleThen(L.date(A.meta.payDate), L.date(then.from), ''));
          const main = (A.rateMatches || []).find((r) => r.hit && r.rate === A.mainRate);
          if (main) P(k.yourRate(L.money(main.rate), main.hit.cls, main.hit.level));
        }
        link(s.guideNav.agreement, 'guide:agreement');
        break;
      }
      case 'agreement': {
        if (!ag) {
          P(k.noAgreement);
          break;
        }
        P(PD.agText(ag, lang, 'intro', { title: ag.title[lang], union: ag.union[lang] }));
        P(PD.agText(ag, lang, 'expires', { date: L.date(ag.expires) }));
        link(s.guideNav.agreement, 'guide:agreement');
        break;
      }
      case 'fact': {
        const F = ag && ag.facts && (ag.facts[lang] || ag.facts.en);
        if (!F) {
          P(k.noAgreement);
          break;
        }
        const qt = new Set(tokens(question).filter((t) => t.length > 3));
        const scored = F.map((f) => [
          f,
          tokens(f[1] + ' ' + f[0]).filter(
            (t) => t.length > 3 && [...qt].some((q) => q === t || (q.length >= 5 && t.startsWith(q.slice(0, 5)))),
          ).length,
        ]).sort((a, b) => b[1] - a[1]);
        const hits = scored.filter((x) => x[1] > 0).slice(0, 2);
        if (!hits.length) {
          P(k.factNone);
          F.slice(0, 4).forEach((f) => Li(`${f[1]}${lang === 'fr' ? ' : ' : ': '}${f[0]} (${f[2]})`));
        } else hits.forEach(([f]) => P(`${f[1]}${lang === 'fr' ? ' : ' : ': '}${f[0]} (${f[2]})`));
        link(s.guideNav.agreement, 'guide:agreement');
        break;
      }
      case 'codes': {
        const firsts = [...new Set((A.codes || []).filter((c) => c.current).map((c) => c.parts[0]))].join(', ') || '—';
        P(s.codesMeaning(firsts));
        if (A.codeTimeline) {
          const T = A.codeTimeline;
          P(s.codesTimeline(`(${T.from})`, `(${T.to})`, T.nFrom, T.nTo, L.date(T.lastFrom), L.date(T.firstTo)));
        }
        link(s.guideNav.codes, 'guide:codes');
        break;
      }
      case 'greeting':
        P(k.greeting);
        out.chips = starters.slice(0, 3);
        break;
      case 'thanks':
        P(k.thanks);
        break;
      case 'help':
        P(k.help);
        out.chips = starters.slice(0, 4);
        break;
      case 'privacy':
        P(k.privacy);
        break;
      case 'unsure':
        P(k.unsure);
        out.chips = starters.slice(0, 4);
        break;
      default:
        P(k.other);
        out.chips = starters.slice(0, 3);
    }
    out.paras = out.paras.filter(Boolean);
    return out;
  }

  /* ---------- two payslips side by side ---------- */
  // Work and rates give context to the amounts. They must stay visible even when many deductions changed.
  function compareWork(P, before, after, L, k, dt, sgn) {
    const fr = L.lang === 'fr';
    const oldJob = normalize(before.meta.position),
      newJob = normalize(after.meta.position);
    if (oldJob && newJob && oldJob !== newJob)
      P(fr ? 'Les deux talons indiquent des postes différents.' : 'The two payslips list different positions.');

    // Count actual work once. Premium hours overlap it and back pay belongs to an earlier period.
    const hours = (X) => {
      const rows = X.earnings.filter((x) => x.current && !x.retro && ['regular', 'overtime'].includes(x.cat));
      return total(rows, 'hours');
    };
    const h0 = hours(before),
      h1 = hours(after);
    if (h0 != null && h1 != null) {
      if (h0 !== h1)
        P(fr ? `Les heures travaillées sont passées de ${L.h(h0)} à ${L.h(h1)}.` : `Hours worked went from ${L.h(h0)} to ${L.h(h1)}.`);
      else if (before.mainRate !== after.mainRate)
        P(fr ? `Vous avez travaillé ${L.h(h0)} dans les deux périodes.` : `You worked ${L.h(h0)} in both periods.`);
    }

    // Separate a rate change from an hours change only for two fully priced, single-rate periods.
    const regular = (X) => {
      const rows = X.earnings.filter((x) => x.current && !x.retro && x.cat === 'regular');
      const rates = new Map();
      for (const x of rows) {
        if (!(x.rate > 0 && x.hours > 0) || x.amount == null) return null;
        rates.set(x.rate, (rates.get(x.rate) || 0) + x.hours);
      }
      return rates.size ? { rates, hours: sum(rows.map((x) => x.hours)), pay: r2(sum(rows.map((x) => x.amount))) } : null;
    };
    const old = regular(before),
      next = regular(after);
    if (!old || !next) return;
    if (old.rates.size > 1 || next.rates.size > 1) {
      const detail = (r) =>
        [...r.rates]
          .sort(([a], [b]) => a - b)
          .map(([rate, h]) => `${L.h(h)} × ${L.money(rate)}`)
          .join(', ');
      if (detail(old) !== detail(next)) {
        P(fr ? 'Heures régulières par taux horaire' : 'Regular hours at each rate');
        P(`${dt(before)} — ${detail(old)}`);
        P(`${dt(after)} — ${detail(next)}`);
      }
      return;
    }
    const r0 = before.mainRate,
      r1 = after.mainRate;
    if (!r0 || !r1 || Math.abs(r1 - r0) <= 0.004) return;
    P(k.drvRate(L.money(r0), L.money(r1)));
    if (r2(old.hours * r0) !== old.pay || r2(next.hours * r1) !== next.pay) return;
    const atOldRate = r2(next.hours * r0);
    const rateEffect = sgn(r2(next.pay - atOldRate));
    const hoursEffect = sgn(r2(atOldRate - old.pay));
    P(
      fr
        ? `Pour les ${L.h(next.hours)} régulières du deuxième talon, le changement de taux représente ${rateEffect} avant retenues.`
        : `For the ${L.h(next.hours)} of regular work on the second payslip, the rate change accounts for ${rateEffect} before deductions.`,
    );
    if (r2(old.hours) !== r2(next.hours))
      P(
        fr
          ? `Au taux précédent, la différence d’heures régulières représente ${hoursEffect} avant retenues.`
          : `At the earlier rate, the change in regular hours accounts for ${hoursEffect} before deductions.`,
      );
  }

  // Never infer a match from shared dates, similar pay, or positions. A position can legitimately change.
  const sameWorker = (a, b) =>
    ['name', 'company', 'employeeId'].every((field) => {
      const value = PD.key(a?.meta?.[field]);
      return /[\p{L}\p{N}]/u.test(value) && !/[*•]/.test(value) && value === PD.key(b?.meta?.[field]);
    });
  function compare(out, P, Li, link, ctx, L, k, e) {
    const [before, after] = ctx.pair;
    const B = before.A,
      A = after.A,
      recs = ctx.recs,
      bi = recs.indexOf(before),
      ai = recs.indexOf(after);
    const yr = (x) => x.meta.payDate.slice(0, 4);
    const dt = (x) => {
      const date = L.dateSY(x.meta.payDate);
      if (A.meta.payDate !== B.meta.payDate) return date;
      const i = x === A ? ai : bi;
      return date + ' (#' + (recs[i].id ?? i + 1) + ')';
    };
    const fr = L.lang === 'fr';
    const dg = A.summary.gross == null || B.summary.gross == null ? null : r2(A.summary.gross - B.summary.gross);
    const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±') + L.money(Math.abs(v)).replace(/^-/, '');
    if (A.summary.net == null || B.summary.net == null)
      P(
        L.lang === 'fr'
          ? 'La différence de paie nette est indisponible. Vérifiez les deux talons.'
          : 'The net pay difference is unavailable. Check both payslips.',
      );
    else P(k.compareHead(dt(B), L.money(B.summary.net), dt(A), L.money(A.summary.net), sgn(r2(A.summary.net - B.summary.net))));
    if (dg == null)
      P(
        fr
          ? 'La différence de paie brute est indisponible. Vérifiez les deux talons.'
          : 'The gross pay difference is unavailable. Check both payslips.',
      );
    else P(k.compareGross(L.money(B.summary.gross), L.money(A.summary.gross), sgn(dg)));
    compareWork(P, B, A, L, k, dt, sgn);
    if (!e.line && [A, B].some((x) => x.earnings.some((row) => row.current && row.amount == null && row.cat !== 'unpaid'))) {
      P(
        L.lang === 'fr'
          ? 'Une ligne de gains est incomplète. Vérifiez les montants avant de comparer les variations par catégorie.'
          : 'An earnings line is incomplete. Check the amounts before comparing changes by category.',
      );
      link(L.s.seeChecks, 'checks');
      return;
    }
    // Compare only printed values. An absent row is different from a row with an unreadable amount or a printed zero.
    const drivers = [],
      missingAmounts = [],
      missingHours = [];
    const difference = (id, rowsA, rowsB) => {
      const a = total(rowsA, 'amount'),
        b = total(rowsB, 'amount'),
        name = lineName(id, e, L);
      if ((rowsA.length && a == null) || (rowsB.length && b == null)) {
        missingAmounts.push(name);
        return null;
      }
      if (a == null || b == null) {
        const amount = a ?? b;
        if (Math.abs(amount) >= 0.5 || id === e.line) {
          const date = dt(a == null ? B : A);
          const text = fr
            ? `${name} — ${L.money(amount)} sur le talon du ${date} seulement.`
            : `${name} — ${L.money(amount)} listed only on ${date}.`;
          drivers.push({ id, net: amount, text });
        }
        return null;
      }
      return r2(a - b);
    };
    const byCat = (X) => {
      const m = new Map();
      for (const x of X.earnings) {
        if (!x.current) continue;
        const c = x.retro ? 'retro' : x.cat;
        if (e.line && (e.line !== c || (c === 'overtime' && !overtimeMatches(e, x)))) continue;
        if (!m.has(c)) m.set(c, []);
        m.get(c).push(x);
      }
      return m;
    };
    const ca = byCat(A),
      cb = byCat(B);
    for (const c of new Set([...ca.keys(), ...cb.keys()])) {
      const a = ca.get(c) || [],
        b = cb.get(c) || [],
        da = difference(c, a, b);
      if (da == null) continue;
      const name = lineName(c, e, L),
        ha = total(a, 'hours'),
        hb = total(b, 'hours'),
        dh = ha == null || hb == null ? null : r2(ha - hb);
      if (
        dh == null &&
        (ha != null || hb != null || ['regular', 'overtime', 'night', 'evening', 'vacation', 'holiday', 'sick', 'bereavement'].includes(c))
      )
        missingHours.push(name);
      if (Math.abs(da) >= 0.5 || (c === e.line && (da || dh)))
        drivers.push({ id: c, net: da, text: k.drvEarn(name, sgn(da), dh ? (dh > 0 ? '+' : '−') + L.h(Math.abs(dh)) : '') });
    }
    const kinds = new Set(
      [...A.taxes, ...A.deductions, ...B.taxes, ...B.deductions].map((x) => (x.kind === 'other' ? 'otherDed' : x.kind)),
    );
    // Employer contributions do not reduce take-home pay. Include them only if specifically requested.
    if (e.line === 'erPension' && [A, B].some((x) => lines(x, e.line).length)) kinds.add(e.line);
    for (const kd of kinds) {
      if (e.line && e.line !== kd) continue;
      const a = lines(A, kd),
        b = lines(B, kd),
        dd = difference(kd, a, b);
      if (!dd || (kd !== e.line && Math.abs(dd) < 0.5)) continue;
      const t = A.taxes.find((x) => x.kind === kd);
      const why =
        t && t.maxReached && total(a, 'amount') === 0
          ? k.drvMax
          : dg != null && yr(A) === yr(B) && TAXK.includes(kd) && Math.sign(dd) === Math.sign(dg)
            ? k.drvFollows
            : '';
      const text = kd === 'erPension' ? k.drvEarn(L.kind(kd), sgn(dd), '') : k.drvDed(L.kind(kd), sgn(dd), why);
      drivers.push({ id: kd, net: -dd, text });
    }
    drivers.sort((x, y) => Math.abs(y.net) - Math.abs(x.net));
    const list = drivers.slice(0, 5);
    if (missingAmounts.length)
      P(
        fr
          ? `Montant indisponible pour la comparaison — ${missingAmounts.join(', ')}.`
          : `Amount unavailable for comparison — ${missingAmounts.join(', ')}.`,
      );
    if (missingHours.length)
      P(
        fr
          ? `Heures indisponibles pour la comparaison — ${missingHours.join(', ')}.`
          : `Hours unavailable for comparison — ${missingHours.join(', ')}.`,
      );
    const incomplete = missingAmounts.length || missingHours.length;
    if (incomplete) link(L.s.seeChecks, 'checks');
    if (list.length) {
      P(k.compareWhy);
      list.forEach((x) => Li(x.text));
    } else if (!incomplete && e.line) {
      const name = lineName(e.line, e, L);
      const present = ca.has(e.line) || cb.has(e.line) || kinds.has(e.line);
      P(
        present
          ? k.compareSame(name)
          : L.lang === 'fr'
            ? `Aucun des deux talons n’indique ce poste de paie (${name}).`
            : `Neither payslip lists ${name}.`,
      );
    } else if (!incomplete && dg != null && A.summary.net != null && B.summary.net != null) P(k.compareNone);
    if (drivers.length > list.length && !e.line) P(k.compareMore(drivers.length - list.length));
    link(L.s.yearNav ? L.s.yearNav.hist : L.s.tabs.year, 'year:y-hist');
  }

  /* the answer as plain text (tests, copying) */
  const text = (out) => out.paras.map((p) => (p.li ? '- ' + p.li : p)).join('\n');
  PD.Ask = { normalize, featureIds, classify, entities, decide, answer, langOf, sameWorker, deductionTarget, text };
})();
