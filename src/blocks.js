import { esc } from './html.js';

/* Tables and charts are kept in a post as readable text. The editor's window writes them; they can also be typed.

   ```table                      ```chart line
   Boreholes by ward             Boreholes working
   | Ward | Working |            | Year | Working |
   | Nguu | 12 |                 | 2024 | 12 |
   Download: yes                 ```
   ```
   The first | row | is the headings. Chart kinds: bar (the default), column, line, pie.
   The older form, "Label: 26/30" or "Label: 45%" on each line, still works for bars. */

export const cellsOf = (line) => line.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export function parseBlock(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const b = { title: '', download: false, rows: [] };
  if (lines.some((l) => l.startsWith('|'))) {
    for (const l of lines) {
      if (l.startsWith('|')) b.rows.push(cellsOf(l));
      else if (/^download:\s*yes$/i.test(l)) b.download = true;
      else if (!b.title) b.title = l;
    }
  } else {
    b.rows.push(['', '']);
    for (const l of lines) {
      const m = l.match(/^(.+?):\s*([^:]*\d[^:]*)$/);
      if (m && num(m[2])) b.rows.push([m[1], m[2]]);
      else if (b.rows.length === 1 && !b.title) b.title = l;
    }
  }
  const width = Math.max(0, ...b.rows.map((r) => r.length));
  b.rows = b.rows.map((r) => [...r, ...Array(width - r.length).fill('')]);
  return b;
}

const SCALE = { k: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
/* Reads "1,200", "KSh 1.2M", "45%", "26/30" and "(300)". Anything else is not a number. */
export function num(cell) {
  const m = String(cell).trim().match(/^(\()?(-|−)?\s*(ksh\.?|kes|\$|usd|€|£)?\s*(-|−)?(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(%|k|m|million|bn|b|billion)?(?:\/\s*(\d+(?:\.\d+)?))?\)?$/i);
  if (!m) return null;
  const unit = (m[6] || '').toLowerCase();
  const value = Number(m[5].replace(/,/g, '')) * (SCALE[unit] || 1) * (m[1] || m[2] || m[4] ? -1 : 1);
  return { value, percent: unit === '%', of: Number(m[7]) || 0, money: m[3] || '' };
}

const isNumeric = (cells) => { const filled = cells.filter((c) => c && !/^[-–—]$/.test(c)); return filled.length > 0 && filled.every(num); };

export function table({ title, rows }, cls = '') {
  if (!rows.length) return '';
  const [head, ...body] = rows, right = head.map((_, i) => i > 0 && isNumeric(body.map((r) => r[i])));
  const short = head.map((_, i) => body.every((r) => r[i].length <= 12));
  const cell = (tag, c, i, extra = '') => `<${tag}${extra}${right[i] ? ' class="n"' : short[i] ? ' class="short"' : ''}>${esc(c)}</${tag}>`;
  return `<div class="sheet ${cls}" tabindex="0" role="region" aria-label="${esc(title || 'Table')}"><table>${head.some(Boolean) ? `<thead><tr>${head.map((c, i) => cell('th', c, i, ' scope="col"')).join('')}</tr></thead>` : ''}<tbody>${
    body.map((r) => `<tr>${r.map((c, i) => (i ? cell('td', c, i) : cell('th', c, i, ' scope="row"'))).join('')}</tr>`).join('')}</tbody></table></div>`;
}

const MAX_SERIES = 4, MAX_SLICES = 6, MAX_COLUMNS = 12;
const compact = (v) => {
  const a = Math.abs(v), f = (n, s) => `${Number((v / n).toFixed(1))}${s}`;
  return a >= 1e9 ? f(1e9, 'B') : a >= 1e6 ? f(1e6, 'M') : a >= 1e4 ? f(1e3, 'K') : Number(v.toFixed(2)).toLocaleString('en-GB');
};
function ticks(min, max) {
  const span = max - min || 1, rough = span / 4, p = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * p).find((s) => s >= rough);
  const out = [];
  for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}
const R = (n) => Math.round(n * 10) / 10;

/* What a chart can honestly show decides its kind; the note tells the writer when that differs from what they chose. */
function plan(b, wanted) {
  const [head = [], ...body] = b.rows, notes = [];
  const cols = head.map((name, i) => ({ name: name || (i > 1 ? `Column ${i + 1}` : ''), i })).slice(1).filter((c) => isNumeric(body.map((r) => r[c.i])));
  if (!cols.length) return { notes: ['A chart needs names in the first column and numbers in the next one.'] };
  if (cols.length < head.length - 1) notes.push('Columns that aren’t all numbers are left out of the chart.');
  if (cols.length > MAX_SERIES) notes.push(`Only the first ${MAX_SERIES} columns of numbers are drawn.`);
  const points = body.filter((r) => r.some(Boolean)).map((r) => ({ label: r[0], cells: cols.slice(0, MAX_SERIES).map((c) => ({ shown: r[c.i], n: num(r[c.i]) })) }));
  const all = points.flatMap((p) => p.cells).filter((c) => c.n), values = all.map((c) => c.n.value);
  const percent = all.every((c) => c.n.percent), money = all.every((c) => c.n.money) ? `${all[0].n.money} ` : '';
  const sum = values.reduce((a, v) => a + v, 0);
  let kind = ['bar', 'column', 'line', 'pie'].includes(wanted) ? wanted : 'bar';
  const instead = (k, why) => { kind = k; notes.push(why); };
  if (kind === 'pie') {
    if (cols.length > 1) instead('bar', 'A pie shows one column of numbers, so this is drawn as bars.');
    else if (points.length > MAX_SLICES) instead('bar', `A pie is hard to read with more than ${MAX_SLICES} parts, so this is drawn as bars.`);
    else if (values.some((v) => v < 0) || sum <= 0) instead('bar', 'A pie can’t show these numbers, so this is drawn as bars.');
    else if (percent && Math.abs(sum - 100) > 1.5) instead('bar', `These percentages add up to ${Number(sum.toFixed(1))}%, not 100%, so this is drawn as bars.`);
  }
  if (kind === 'line' && points.length < 2) instead('bar', 'A line needs at least two rows, so this is drawn as bars.');
  if (kind === 'column' && points.length > MAX_COLUMNS) instead('bar', `More than ${MAX_COLUMNS} columns won’t fit, so this is drawn as bars.`);
  if (kind === 'bar' && values.some((v) => v < 0)) instead('column', 'Bars can’t go below zero, so this is drawn as columns.');
  return { kind, notes, points, percent, money, sum, names: cols.slice(0, MAX_SERIES).map((c) => c.name), lo: Math.min(0, ...values), hi: Math.max(...values, 0) };
}

const cls = (s, many) => (many ? `s${s + 1}` : 's0');
const legend = (names) => names.length > 1 ? `<ul class="key">${names.map((n, i) => `<li><i class="s${i + 1}"></i>${esc(n)}</li>`).join('')}</ul>` : '';

function bars({ points, percent, hi, names }) {
  const many = names.length > 1, top = percent ? Math.max(100, hi) : hi || 1;
  const one = (c, s, label) => `<progress class="${cls(s, many)}" value="${c.n ? c.n.value : 0}" max="${(c.n && c.n.of) || top}" aria-label="${esc(many ? `${label}, ${names[s]}` : label)}"></progress>`;
  const shown = (c) => esc(c.n?.of ? c.shown.split('/')[0].trim() : c.shown || 'No figure');
  return points.map((p) => many
    ? `<div class="bar"><span>${esc(p.label)}</span>${p.cells.map((c, s) => `<div class="multi">${one(c, s, p.label)}<strong>${shown(c)}</strong></div>`).join('')}</div>`
    : `<div class="bar"><span>${esc(p.label)}</span><strong>${shown(p.cells[0])}</strong>${one(p.cells[0], 0, p.label)}</div>`).join('');
}

const wrapWords = (text, chars) => {
  const out = [''];
  for (const w of String(text).split(/\s+/)) {
    const last = out.length - 1;
    if (!out[last] || (out[last] + ' ' + w).length <= chars) out[last] = `${out[last]} ${w}`.trim(); else out.push(w);
  }
  const cut = out.slice(0, 3).map((l) => (l.length > chars ? `${l.slice(0, Math.max(1, chars - 1))}…` : l));
  if (out.length > 3) cut[2] = `${cut[2].slice(0, Math.max(1, chars - 1))}…`;
  return cut;
};

// Drawn twice, for wide and narrow screens, so the lettering stays readable on a phone.
function plot(d, W, H, title) {
  const { kind, points, names, percent, money, lo, hi } = d, many = names.length > 1;
  const t = ticks(lo, hi), min = t[0], max = t.at(-1);
  const tick = (v) => (percent ? `${compact(v)}%` : compact(v));
  const left = Math.max(...t.map((v) => tick(v).length)) * 8 + 12, right = 14, top = 26;
  const inner = W - left - right, band = inner / points.length;
  const chars = Math.max(3, Math.floor(band / 7.6));
  const step = kind === 'line' ? Math.ceil((Math.max(...points.map((p) => p.label.length), 3) * 8 + 10) / band) : 1;
  const names2 = points.map((p, i) => (kind === 'line' ? ((points.length - 1 - i) % step ? [] : [p.label.slice(0, 18)]) : wrapWords(p.label, chars)));
  const bottom = 14 + 18 * Math.max(1, ...names2.map((n) => n.length)), h = H - top - bottom;
  const y = (v) => R(top + h - ((v - min) / (max - min)) * h), x = (i) => left + band * (i + 0.5);
  let out = t.map((v) => `<line class="${v === 0 ? 'zero' : 'gl'}" x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${left - 8}" y="${y(v) + 5}" text-anchor="end">${tick(v)}</text>`).join('');
  const tip = (p, c, s) => `<title>${esc(`${p.label}${many ? `, ${names[s]}` : ''}: ${c.shown}`)}</title>`;
  if (kind === 'column') {
    const n = names.length, w = Math.min(24, (band * 0.8 - 2 * (n - 1)) / n), label = n === 1 || (band / n > 40);
    points.forEach((p, i) => p.cells.forEach((c, s) => {
      if (!c.n) return;
      const v = c.n.value, x0 = R(x(i) - (n * w + 2 * (n - 1)) / 2 + s * (w + 2)), a = y(0), b = y(v), r = Math.min(4, Math.abs(a - b), w / 2), up = v >= 0 ? 1 : -1;
      out += `<path class="${cls(s, many)}" d="M${x0} ${a}V${R(b + r * up)}Q${x0} ${b} ${R(x0 + r)} ${b}H${R(x0 + w - r)}Q${R(x0 + w)} ${b} ${R(x0 + w)} ${R(b + r * up)}V${a}Z">${tip(p, c, s)}</path>`;
      if (label && c.shown.length * 8 <= band / n + 4) out += `<text class="val" x="${R(x0 + w / 2)}" y="${v >= 0 ? b - 7 : b + 17}" text-anchor="middle">${esc(c.shown)}</text>`;
    }));
  } else {
    names.forEach((_, s) => {
      let d2 = '', pen = false;
      points.forEach((p, i) => { const c = p.cells[s]; if (c.n) { d2 += `${pen ? 'L' : 'M'}${R(x(i))} ${y(c.n.value)}`; pen = true; } else pen = false; });
      out += `<path class="ln ${cls(s, many)}" d="${d2}"/>`;
      const last = points.findLastIndex((p) => p.cells[s].n);
      points.forEach((p, i) => {
        const c = p.cells[s];
        if (!c.n) return;
        out += `<g><circle class="hit" cx="${R(x(i))}" cy="${y(c.n.value)}" r="13"/>${points.length <= 16 || i === last ? `<circle class="dot ${cls(s, many)}" cx="${R(x(i))}" cy="${y(c.n.value)}" r="4.5"/>` : ''}${tip(p, c, s)}</g>`;
        if (!many && i === last) out += `<text class="val" x="${R(Math.min(x(i), W - right - c.shown.length * 4))}" y="${y(c.n.value) - 12}" text-anchor="middle">${esc(c.shown)}</text>`;
      });
    });
  }
  names2.forEach((ls, i) => ls.forEach((l, k) => { out += `<text x="${R(x(i))}" y="${top + h + 20 + k * 18}" text-anchor="middle">${esc(l)}</text>`; }));
  return `<svg class="${W > 400 ? 'wide' : 'slim'}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title || 'Chart')}${money ? ` (${esc(money.trim())})` : ''}">${out}</svg>`;
}

function pie({ points, sum, percent }, title) {
  let at = 0;
  const pt = (f, r = 100) => `${R(100 + r * Math.sin(f * 2 * Math.PI))} ${R(100 - r * Math.cos(f * 2 * Math.PI))}`;
  const parts = points.map((p, i) => ({ ...p, i, share: (p.cells[0].n?.value || 0) / sum, shown: p.cells[0].shown })).filter((p) => p.share > 0);
  const pct = (p) => (percent ? p.shown : `${Number((p.share * 100).toFixed(1))}%`);
  const arcs = parts.map((p) => {
    const a = at, b = (at += p.share), tip = `<title>${esc(`${p.label}: ${p.shown}`)}</title>`;
    return p.share > 0.9999 ? `<circle class="s${p.i + 1}" cx="100" cy="100" r="100">${tip}</circle>`
      : `<path class="slice s${p.i + 1}" d="M100 100L${pt(a)}A100 100 0 ${p.share > 0.5 ? 1 : 0} 1 ${pt(b)}Z">${tip}</path>`;
  }).join('');
  return `<div class="pie"><svg viewBox="-2 -2 204 204" role="img" aria-label="${esc(title || 'Chart')}">${arcs}</svg><ul>${parts.map((p) =>
    `<li><i class="s${p.i + 1}"></i><span>${esc(p.label)}</span><strong>${esc(pct(p))}</strong></li>`).join('')}</ul></div>`;
}

export function chart(b, wanted) {
  const d = plan(b, wanted);
  if (!d.kind) return { html: table(b), notes: d.notes };
  const many = d.names.length > 1, slim = d.lo < 0 || d.kind === 'line';
  const drawn = d.kind === 'pie' ? pie(d, b.title) : d.kind === 'bar' ? bars(d)
    : `${plot(d, 640, 340, b.title)}${slim ? plot(d, 320, 270, b.title) : `<div class="slim">${bars(d)}</div>`}`;
  const numbers = d.kind === 'bar' && !many ? '' : `<details><summary>See the numbers</summary>${table(b)}</details>`;
  return { html: `${d.kind === 'pie' ? '' : legend(d.names)}${drawn}${numbers}`, notes: d.notes };
}

/* One finished table or chart. `sheets` is the address its Excel copy is served from; without it (in the admin) the link is only described. */
export function block({ lang, text, index }, { sheets, preview } = {}) {
  const b = parseBlock(text), [kind, type] = lang.split(/\s+/), made = kind === 'chart' ? chart(b, type) : { html: table(b), notes: [] };
  const link = b.download && b.rows.length > 0 && (sheets ? `<p class="get"><a href="${esc(sheets)}/${index}.xlsx">Download as Excel</a></p>` : '<p class="get">Readers will see “Download as Excel” here.</p>');
  return `<figure class="${kind === 'chart' ? 'chart' : 'grid-table'}">${b.title ? `<figcaption>${esc(b.title)}</figcaption>` : ''}${made.html}${link || ''}${
    preview ? made.notes.map((n) => `<p class="note">${esc(n)}</p>`).join('') : ''}</figure>`;
}
