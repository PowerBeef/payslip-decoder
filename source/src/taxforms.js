/* Workday's 2025 Québec letter-size tax slips. Only the filled-in text is selectable.
   Read a complete cell at each known position. Only form type and supported amounts survive. */
(function (PD) {
  'use strict';

  const t4 = [
    ['14', 442, 86, 'empIncome'],
    ['22', 575, 86, 'fedTax'],
    ['17', 575, 119, 'qpp'],
    ['17A', 575, 154, 'qpp2'],
    ['24', 442, 190, 'eiInsurable'],
    ['26', 575, 190, 'qppPensionable'],
    ['18', 442, 222, 'ei'],
    ['44', 575, 222, 'union'],
    ['20', 442, 253, 'rpp'],
    ['46', 575, 253, 'donations'],
    ['52', 442, 286, 'pa'],
    ['55', 442, 319, 'qpip'],
    ['56', 575, 319, 'qpipInsurable'],
  ];
  const rl1 = [
    ['A', 110, 89, 'empIncome'],
    ['B.A', 205, 89, 'qpp'],
    ['B.B', 300, 89, 'qpp2'],
    ['C', 395, 89, 'ei'],
    ['D', 490, 89, 'rpp'],
    ['E', 585, 89, 'qcTax'],
    ['F', 110, 113, 'union'],
    ['G', 205, 113, 'qppPensionable'],
    ['H', 300, 113, 'qpip'],
    ['I', 395, 113, 'qpipInsurable'],
    ['J', 490, 113, 'employerHealth'],
    ['N', 300, 137, 'donations'],
  ];
  const labels = new Map([...t4, ...rl1].map(([box, , , kind]) => [box, kind]));
  labels.set('85', 'healthPremiums');
  labels.set('235', 'healthPremiums');
  const words = (s) => PD.key(s).match(/[\p{L}\p{N}]+/gu) || [];
  const name = (s) => words(s).sort().join(' ');
  const zip = (s) =>
    words(s)
      .join('')
      .match(/[a-z]\d[a-z]\d[a-z]\d/)?.[0];
  const suffixes = [
    ['ltee', 'ltd', 'limitee', 'limited'],
    ['inc', 'incorporee', 'incorporated'],
    ['corp', 'corporation'],
  ];
  function employerMatch(company, postal, meta) {
    const a = words(company),
      b = words(meta.company);
    if (!a.length || a.length !== b.length) return false;
    if (a.join(' ') === b.join(' ')) return 'same';
    // Postal codes are only supporting evidence for a known legal suffix equivalence.
    if (a.length < 2 || a.slice(0, -1).join(' ') !== b.slice(0, -1).join(' ') || !zip(postal) || zip(postal) !== zip(meta.employeeAddress))
      return false;
    if (suffixes.some((aliases) => aliases.includes(a.at(-1)) && aliases.includes(b.at(-1)))) return 'same';
    // A short unrecognized ending is never an automatic match. Exclude common branch names.
    if (
      a.length < 3 ||
      !suffixes.some((aliases) => aliases.includes(b.at(-1))) ||
      !/^[a-z]{2,4}$/.test(a.at(-1)) ||
      /^(west|east|nord|sud|est)$/.test(a.at(-1))
    )
      return false;
    return 'confirm';
  }
  PD.readTaxForm = function (pages, meta, { confirmedSuffix = false } = {}) {
    const page = pages[0];
    if (!page || Math.abs(page.width - 612) > 1 || Math.abs(page.height - 792) > 1 || pages.slice(1).some((p) => p.items.length))
      return { error: 'layout' };
    const at = (x, y) => page.items.filter((i) => Math.abs(i.x1 - x) <= 3 && Math.abs(i.y - y) <= 3);
    const line = (y, lo, hi) =>
      page.items
        .filter((i) => Math.abs(i.y - y) <= 3 && i.x0 >= lo && i.x0 < hi)
        .sort((a, b) => a.x0 - b.x0)
        .map((i) => i.str)
        .join(' ');
    const field = (x, y) => {
      const items = at(x, y);
      return items.length === 1 ? PD.norm(items[0].str) : '';
    };
    const federal = /^20\d\d$/.test(field(336, 48)),
      provincial = /^20\d\d$/.test(field(353, 55));
    if (federal === provincial) return { error: 'layout' };
    const year = Number(federal ? field(336, 48) : field(353, 55));
    if (year !== meta.year) return { error: 'year' };
    if (year !== 2025) return { error: 'layout' };
    if (federal && (field(310, 134) !== 'QC' || field(336, 436) !== String(year) || field(310, 522) !== 'QC')) return { error: 'layout' };
    const worker = federal ? line(216, 35, 330) : line(670, 35, 330);
    const company = federal ? line(38, 35, 285) : line(651, 340, 590);
    const postal = federal ? line(263, 35, 285) : line(692, 35, 330);
    const employer = employerMatch(company, postal, meta);
    if (!name(worker) || name(worker) !== name(meta.name) || !employer) return { error: 'identity' };
    if (federal && (name(line(604, 35, 330)) !== name(worker) || words(line(426, 35, 285)).join(' ') !== words(company).join(' ')))
      return { error: 'identity' };
    const type = federal ? 't4' : 'rl1';
    if (employer === 'confirm' && confirmedSuffix !== true) return { type, needsConfirmation: true };
    const boxes = {};
    const cells = federal ? t4 : rl1;
    // An empty cell, a printed zero and an ambiguous field are distinct. Coordinates are PDF
    // points. Adjacent cells end one column pitch to the left, with 3 pt of alignment tolerance.
    function amount(x, y, pitch) {
      const left = x - pitch + 3;
      const items = page.items.filter((i) => Math.abs(i.y - y) <= 3 && i.x1 > left && i.x0 < x + 3).sort((a, b) => a.x0 - b.x0);
      if (!items.length) return null;
      if (items[0].x0 < left || Math.abs(items.at(-1).x1 - x) > 3) return NaN;
      let raw = '';
      for (const [index, item] of items.entries()) {
        const part = PD.norm(item.str);
        if (index) {
          const gap = item.x0 - items[index - 1].x1;
          if (gap < -0.5 || gap > 9) return NaN;
          if (gap > 2 && /\d$/.test(raw) && /^\d/.test(part)) raw += ' ';
        }
        raw += part;
      }
      // Accept one sign or accounting parentheses, and exactly two decimal places.
      const unsigned = raw.replace(/^\((.*)\)$|^[+\-−–](.*)$|^(.*)[\-−–]$/, '$1$2$3').trim();
      if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$|^(?:\d+|\d{1,3}(?: \d{3})+),\d{2}$/.test(unsigned)) return NaN;
      const value = PD.parseNum(raw);
      return Number.isSafeInteger(Math.round(value * 100)) ? value : NaN;
    }
    function store(box, v, copy) {
      if (Number.isNaN(v) || Number.isNaN(copy)) return 'amount';
      if (federal && v !== copy) return 'conflict';
      if (v != null) boxes[box] = v;
    }
    for (const [box, x, y] of cells) {
      const error = store(box, amount(x, y, federal ? 133 : 95), federal ? amount(x, y + 388, 133) : null);
      if (error) return { error };
    }
    // The supplemental code and its right-aligned amount move together between slots.
    // Never infer the code from the amount alone, or pick one of two duplicate codes.
    const code = federal ? '85' : '235';
    function extra(dy) {
      const matches = page.items.filter(
        (i) => PD.norm(i.str) === code && (federal ? i.y >= 348 + dy && i.y <= 381 + dy : i.y >= 175 && i.y <= 214),
      );
      if (!matches.length) return null;
      const pitch = federal ? 115 : 58;
      const [item] = matches;
      if (matches.length !== 1 || item.x1 < 35 || item.x1 + pitch > 600) return NaN;
      return amount(item.x1 + pitch, item.y, pitch) ?? NaN;
    }
    const error = store(code, extra(0), federal ? extra(388) : null);
    if (error) return { error };
    if (boxes[federal ? '14' : 'A'] == null || Object.keys(boxes).length < 3) return { error: 'layout' };
    return { type, boxes };
  };
  // Join both sources. Round to cents only when both amounts are known.
  PD.taxRows = (estimates, boxes) => {
    const entries = new Map(estimates.map(([box, kind, estimate]) => [box, { kind, estimate }]));
    for (const box of Object.keys(boxes)) {
      if (!entries.has(box) && labels.has(box)) entries.set(box, { kind: labels.get(box), estimate: null });
    }
    return Array.from(entries, ([box, { kind, estimate }]) => {
      const actual = boxes[box] ?? null;
      const difference = actual == null || estimate == null ? null : (Math.round(actual * 100) - Math.round(estimate * 100)) / 100;
      return { box, kind, estimate, actual, difference, supported: labels.has(box) };
    });
  };
})(globalThis.PD);
