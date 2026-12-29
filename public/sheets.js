/* Reads .xlsx and .csv files in the writer's own browser. The file itself is never uploaded. */
(() => {
  const XML = (t) => new DOMParser().parseFromString(t, 'application/xml');
  const all = (n, name) => [...n.getElementsByTagNameNS('*', name)];
  const fail = (m) => { throw Object.assign(new Error(m), { shown: true }); };

  async function unzip(buf) {
    const v = new DataView(buf), u = new Uint8Array(buf), files = {};
    let e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) fail('That file couldn’t be read. It may be damaged or protected with a password.');
    let at = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0; i--) {
      const nameLen = v.getUint16(at + 28, true), name = new TextDecoder().decode(u.subarray(at + 46, at + 46 + nameLen));
      files[name.replace(/^\//, '')] = { method: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), full: v.getUint32(at + 24, true), from: v.getUint32(at + 42, true) };
      at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return async (name) => {
      const f = files[name];
      if (!f) return '';
      if (f.full > 8e7) fail('That file is too big. Copy the part you need into a new file.');
      const start = f.from + 30 + v.getUint16(f.from + 26, true) + v.getUint16(f.from + 28, true), data = u.subarray(start, start + f.size);
      if (f.method === 0) return new TextDecoder().decode(data);
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
  }

  const BUILT_IN = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'd/m/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm', 19: 'h:mm:ss', 20: 'h:mm', 21: 'h:mm:ss', 22: 'd/m/yyyy h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 44: '#,##0.00' };
  function show(raw, format, y1904) {
    const n = Number(raw), f = (format || '').split(';')[0], bare = f.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
    if (!Number.isFinite(n)) return raw;
    if (/[dy]|mmm|h/i.test(bare)) {
      const d = new Date(Math.round((n + (y1904 ? 1462 : 0) - 25569) * 86400000)), opt = { timeZone: 'UTC' };
      const time = /h/i.test(bare) ? d.toLocaleTimeString('en-GB', { ...opt, hour: '2-digit', minute: '2-digit' }) : '';
      const day = /[dy]|mmm/i.test(bare) ? d.toLocaleDateString('en-GB', { ...opt, ...(/d/i.test(bare) && { day: 'numeric' }), ...(/m/i.test(bare.replace(/h+:m+/gi, '')) && { month: 'short' }), ...(/y/i.test(bare) && { year: 'numeric' }) }) : '';
      return `${day} ${time}`.trim();
    }
    if (!/[0#]/.test(bare)) return String(Number(n.toPrecision(12)));
    const digits = (bare.match(/\.(0+)/) || ['', ''])[1].length, pct = bare.includes('%');
    const money = (f.match(/\[\$([^\]-]+)/) || f.match(/"([^"\d]+)"\s*[#0]/) || f.match(/^([$€£])/) || [])[1];
    const text = Math.abs(pct ? n * 100 : n).toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: bare.includes(',') });
    return `${n < 0 && /[1-9]/.test(text) ? '-' : ''}${money ? `${money.trim()} ` : ''}${text}${pct ? '%' : ''}`;
  }

  async function readXlsx(buf) {
    const file = await unzip(buf), bookText = await file('xl/workbook.xml');
    if (!bookText) fail('That doesn’t look like an Excel file.');
    const book = XML(bookText), y1904 = /^(1|true)$/.test(all(book, 'workbookPr')[0]?.getAttribute('date1904') || '');
    const rels = Object.fromEntries(all(XML(await file('xl/_rels/workbook.xml.rels')), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
    const stringsText = await file('xl/sharedStrings.xml'), stylesText = await file('xl/styles.xml');
    const text = (n) => all(n, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');
    const strings = stringsText ? all(XML(stringsText), 'si').map(text) : [];
    const styles = stylesText ? XML(stylesText) : null, custom = {};
    if (styles) for (const f of all(styles, 'numFmt')) custom[f.getAttribute('numFmtId')] = f.getAttribute('formatCode');
    const xfs = styles ? all(all(styles, 'cellXfs')[0] || styles, 'xf').map((x) => { const id = x.getAttribute('numFmtId'); return custom[id] || BUILT_IN[id] || ''; }) : [];
    // Hidden sheets, rows and columns stay out: the writer can't see them in Excel, so they shouldn't slip onto the blog.
    return all(book, 'sheet').filter((s) => !/hidden/i.test(s.getAttribute('state') || '')).map((s) => ({
      name: s.getAttribute('name'),
      async rows() {
        const id = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttributeNS('http://purl.oclc.org/ooxml/officeDocument/relationships', 'id');
        const target = rels[id] || '', sheet = XML(await file(target.startsWith('/') ? target.slice(1) : `xl/${target}`)), off = new Set();
        for (const c of all(sheet, 'col')) if (/^(1|true)$/.test(c.getAttribute('hidden') || '')) for (let i = +c.getAttribute('min'); i <= Math.min(+c.getAttribute('max'), 2000); i++) off.add(i - 1);
        return all(sheet, 'row').filter((r) => !/^(1|true)$/.test(r.getAttribute('hidden') || '')).map((r) => {
          const out = [];
          let next = 0;
          for (const c of all(r, 'c')) {
            const letters = (c.getAttribute('r') || '').replace(/\d/g, ''), i = letters ? [...letters].reduce((a, l) => a * 26 + l.charCodeAt(0) - 64, 0) - 1 : next;
            next = i + 1;
            if (off.has(i) || i > 2000) continue;
            const t = c.getAttribute('t'), v = all(c, 'v')[0]?.textContent ?? '';
            out[i] = t === 's' ? strings[+v] || '' : t === 'inlineStr' ? text(c) : t === 'b' ? (v === '1' ? 'Yes' : 'No') : t === 'e' ? '' : t === 'str' || t === 'd' ? v : v === '' ? '' : show(v, xfs[+c.getAttribute('s')], y1904);
          }
          return Array.from(out, (x) => (x || '').replace(/\s+/g, ' ').trim());
        });
      }
    }));
  }

  // Also used for cells pasted from Excel or Google Sheets, which arrive separated by tabs.
  function split(text, sep) {
    const rows = [[]];
    let cell = '', quoted = false;
    const push = () => { rows.at(-1).push(cell.replace(/\s+/g, ' ').trim()); cell = ''; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) { if (ch !== '"') cell += ch; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (ch === '"' && !cell) quoted = true;
      else if (ch === sep) push();
      else if (ch === '\n') { push(); rows.push([]); }
      else if (ch !== '\r') cell += ch;
    }
    push();
    return rows;
  }
  function readCsv(buf) {
    let t;
    try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { t = new TextDecoder('windows-1252').decode(buf); }
    const first = t.split('\n', 1)[0], sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    return [{ name: 'Sheet', rows: async () => split(t, sep) }];
  }

  function tidy(rows) {
    const width = Math.max(0, ...rows.map((r) => r.length));
    let out = rows.map((r) => Array.from({ length: width }, (_, i) => r[i] || '')).filter((r) => r.some(Boolean));
    const keep = Array.from({ length: width }, (_, i) => i).filter((i) => out.some((r) => r[i]));
    out = out.map((r) => keep.map((i) => r[i]));
    // Lines above the headings, such as the name of the report, fill only one cell.
    const above = [];
    while (keep.length > 1 && out.length > 2 && out[0].filter(Boolean).length === 1 && above.length < 6) above.push(out.shift().find(Boolean));
    return { rows: out, title: above[0] || '', dropped: above.length - 1 };
  }

  window.Sheets = {
    split, tidy,
    async open(file) {
      if (file.size > 15e6) fail('That file is over 15 MB. Copy the part you need into a new file.');
      const buf = await file.arrayBuffer(), head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
      if (head[0] === 0x50 && head[1] === 0x4b) return readXlsx(buf);
      if (head[0] === 0xd0 && head[1] === 0xcf) fail('This is an older Excel file or has a password. In Excel, choose Save As, pick “Excel Workbook (.xlsx)” with no password, then try again.');
      if (/\.(csv|tsv|txt)$/i.test(file.name)) return readCsv(buf);
      return fail('Choose an Excel (.xlsx) or CSV file.');
    }
  };
})();
