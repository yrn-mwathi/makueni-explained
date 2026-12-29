const $ = (s) => document.querySelector(s);
for (const f of document.querySelectorAll('form[data-confirm]')) f.addEventListener('submit', (e) => { if (!confirm(f.dataset.confirm)) e.preventDefault(); });
for (const i of document.querySelectorAll('[data-select]')) i.addEventListener('focus', () => i.select());

const form = $('#editor');
if (form) {
  for (const k of ['title', 'topic', 'figure', 'caption']) $(`#${k}`).addEventListener('input', (e) => { $(`#pv-${k}`).textContent = e.target.value; });
  $('#topic').addEventListener('change', (e) => { $('#poll-hint').hidden = e.target.value !== 'Polls'; });
  let dirty = false;
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', () => { dirty = false; });
  addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

  const body = $('#body'), status = $('#tool-status'), photo = $('#photo');
  $('.tools').hidden = false;
  const put = (text, from, to) => { // from/to: the part to leave selected, so it can be typed over
    const start = body.selectionStart;
    body.focus();
    body.setRangeText(text, start, body.selectionEnd, 'end');
    if (from != null) body.setSelectionRange(start + from, start + to);
    body.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const picked = () => body.value.slice(body.selectionStart, body.selectionEnd);
  const leaveChart = () => { // new blocks go after a chart, never inside it
    const at = body.selectionStart, fences = [...body.value.matchAll(/^```.*$/gm)], open = fences.filter((f) => f.index <= at).length;
    if (open % 2 && fences[open]) { const end = fences[open].index + fences[open][0].length; body.setSelectionRange(end, end); }
  };
  const gap = () => { const before = body.value.slice(0, body.selectionStart); return !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'; };
  const tools = {
    bold() { const t = picked() || 'bold text'; put(`**${t}**`, 2, 2 + t.length); },
    heading() { leaveChart(); const g = gap(), t = picked() || 'Heading'; put(`${g}## ${t}\n\n`, g.length + 3, g.length + 3 + t.length); },
    list() { leaveChart(); const g = gap(), t = (picked() || 'First point\nSecond point').split('\n').map((l) => `- ${l}`).join('\n'); put(`${g}${t}\n\n`); },
    link() { const t = picked() || 'link text'; put(`[${t}](https://)`, t.length + 3, t.length + 11); },
    table() { openData('table'); },
    chart() { openData('bar'); },
    excel() { openData('table', true); },
    photo() { photo.click(); }
  };
  for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => tools[b.dataset.tool]());

  // Photos are made smaller here first. Redrawing also drops hidden details such as where the photo was taken.
  photo.addEventListener('change', async () => {
    const file = photo.files[0];
    photo.value = '';
    if (!file) return;
    status.textContent = 'Adding the photo…';
    try {
      const img = await createImageBitmap(file);
      let blob;
      for (const [side, quality] of [[1600, 0.82], [1600, 0.7], [1280, 0.7], [1000, 0.65], [800, 0.6]]) { // WhatsApp ignores pictures that are too heavy
        const scale = Math.min(1, side / Math.max(img.width, img.height));
        const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
        const x = c.getContext('2d');
        x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
        x.drawImage(img, 0, 0, c.width, c.height);
        blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
        if (blob.size < 300000) break;
      }
      const res = await fetch('/admin/media', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Csrf': form.elements._csrf.value }, body: blob });
      if (!res.ok) throw new Error();
      leaveChart();
      const { url } = await res.json(), g = gap(), t = 'Describe the photo';
      put(`${g}![${t}](${url})\n\n`, g.length + 2, g.length + 2 + t.length);
      status.textContent = 'Photo added. Type a short description in place of the selected words.';
    } catch { status.textContent = 'That photo couldn’t be added. Try a JPEG or PNG.'; }
  });

  /* ---------- the table, chart and Excel window ---------- */
  const data = $('#data'), look = $('#data-look'), said = $('#data-status'), MAX_ROWS = 300, MAX_COLS = 12;
  let cells = [], range = null, sheets = [], timer, asked = 0;
  const kind = () => data.querySelector('[name=kind]:checked').value;
  const blank = (r, c) => Array.from({ length: r }, () => Array(c).fill(''));
  const square = () => { const w = Math.max(1, ...cells.map((r) => r.length)); cells = cells.map((r) => [...r, ...Array(w - r.length).fill('')]); };

  const write = () => {
    const line = (r) => `| ${r.map((c) => c.replace(/\s+/g, ' ').replace(/`/g, "'").trim().replace(/\|/g, '\\|')).join(' | ')} |`;
    const title = $('#data-title').value.replace(/[`\n]/g, "'").replace(/^\|+/, '').trim();
    const used = cells[0].map((_, i) => cells.some((r) => r[i].trim())), kept = cells.map((r) => r.filter((_, i) => used[i]));
    const [head, ...rest] = kept, filled = rest.filter((r) => r.some((c) => c.trim()));
    if (!filled.length) return '';
    return ['```' + (kind() === 'table' ? 'table' : `chart ${kind()}`), title, line(head), ...filled.map(line), $('#data-get').checked && 'Download: yes', '```'].filter(Boolean).join('\n');
  };
  const read = (text) => { // the same rules as src/blocks.js
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean), piped = lines.some((l) => l.startsWith('|'));
    const out = { title: '', get: false, rows: piped ? [] : [['', '']] };
    for (const l of lines) {
      const old = !piped && l.match(/^(.+?):\s*([^:]*\d[^:]*)$/);
      if (l.startsWith('|')) out.rows.push(l.replace(/^\|/, '').replace(/([^\\]|^)\|$/, '$1').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')));
      else if (old) out.rows.push([old[1], old[2]]);
      else if (/^download:\s*yes$/i.test(l)) out.get = true;
      else if (!out.title) out.title = l;
    }
    return out;
  };

  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const text = write(), turn = ++asked;
      if (!text) { look.innerHTML = '<p class="fine">Fill in the headings and at least one row to see it here.</p>'; return; }
      const res = await fetch('/admin/look', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Csrf': form.elements._csrf.value }, body: text }).catch(() => null);
      if (turn !== asked) return;
      if (res?.ok && !res.redirected) look.innerHTML = await res.text(); // cleaned by the server, the same way as the blog itself
      else look.textContent = 'The preview isn’t available right now. You can still put it in the post.';
    }, 250);
  };
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const draw = (focus) => {
    square();
    const cut = (label, act) => { const b = el('button', { type: 'button', className: 'x', textContent: '×', title: label, onclick: () => { act(); draw(); } }); b.setAttribute('aria-label', label); return b; };
    const top = el('tr', {}, el('td'), ...cells[0].map((_, c) => el('td', {}, ...(cells[0].length > 1 ? [cut(`Remove column ${c + 1}`, () => cells.forEach((r) => r.splice(c, 1)))] : []))));
    const rows = cells.map((r, y) => el('tr', { className: y ? '' : 'heads' }, el('td', {}, ...(cells.length > 2 && y ? [cut(`Remove row ${y}`, () => cells.splice(y, 1))] : [])), ...r.map((v, x) => {
      const i = el('input', { value: v, autocomplete: 'off', placeholder: y ? '' : x ? 'Heading' : 'Such as Ward' });
      i.dataset.at = `${y},${x}`;
      i.setAttribute('aria-label', y ? `Row ${y}, ${cells[0][x] || `column ${x + 1}`}` : `Heading ${x + 1}`);
      return el('td', {}, i);
    })));
    $('#cells').replaceChildren(el('table', {}, el('thead', {}, top), el('tbody', {}, ...rows)));
    if (focus) $(`[data-at="${focus}"]`)?.focus();
    $('#add-row').disabled = cells.length > MAX_ROWS; $('#add-col').disabled = cells[0].length >= MAX_COLS;
    refresh();
  };
  const fit = (rows, left = []) => { // keeps a big sheet readable, and says what was left out
    const wide = Math.max(0, ...rows.map((r) => r.length));
    if (rows.length - 1 > MAX_ROWS) left.push(`Only the first ${MAX_ROWS} of ${rows.length - 1} rows were added.`);
    if (wide > MAX_COLS) left.push(`Only the first ${MAX_COLS} of ${wide} columns were added.`);
    cells = rows.slice(0, MAX_ROWS + 1).map((r) => r.slice(0, MAX_COLS));
    if (cells.length < 2) cells.push(cells[0].map(() => ''));
    said.textContent = left.join(' ');
  };

  $('#cells').addEventListener('input', (e) => { const [y, x] = e.target.dataset.at.split(',').map(Number); cells[y][x] = e.target.value; refresh(); });
  $('#cells').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.dataset.at) return;
    e.preventDefault();
    const [y, x] = e.target.dataset.at.split(',').map(Number);
    if (y + 1 < cells.length) $(`[data-at="${y + 1},${x}"]`).focus();
    else if (cells.length <= MAX_ROWS) { cells.push(cells[0].map(() => '')); draw(`${y + 1},${x}`); }
  });
  $('#cells').addEventListener('paste', (e) => {
    const text = e.clipboardData.getData('text/plain').replace(/\r?\n$/, '');
    if (!/[\t\n]/.test(text) || !e.target.dataset.at) return;
    e.preventDefault();
    const [y, x] = e.target.dataset.at.split(',').map(Number), all = cells.map((r) => [...r]);
    Sheets.split(text, '\t').forEach((r, i) => r.forEach((v, j) => { (all[y + i] ??= [])[x + j] = v; }));
    fit(all.map((r) => Array.from(r, (v) => v ?? '')));
    draw(`${y},${x}`);
  });
  $('#add-row').addEventListener('click', () => { cells.push(cells[0].map(() => '')); draw(`${cells.length - 1},0`); });
  $('#add-col').addEventListener('click', () => { cells.forEach((r) => r.push('')); draw(`0,${cells[0].length - 1}`); });
  data.addEventListener('change', (e) => { if (e.target.name === 'kind' || e.target.id === 'data-get') refresh(); });
  $('#data-title').addEventListener('input', refresh);

  const useSheet = async (i) => {
    try {
      const { rows, title, dropped } = Sheets.tidy(await sheets[i].rows());
      if (!rows.length) { said.textContent = 'That sheet is empty.'; return; }
      $('#data-title').value = title.slice(0, 140);
      fit(rows, dropped > 0 ? ['Some lines above the headings were left out.'] : []);
      said.textContent ||= 'The rows are in. Check them below before adding them.';
      draw();
    } catch (err) { said.textContent = err.shown ? err.message : 'That sheet couldn’t be read.'; }
  };
  $('#sheet-open').addEventListener('click', () => $('#sheet-file').click());
  $('#sheet-name').addEventListener('change', (e) => useSheet(e.target.value));
  $('#sheet-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    said.textContent = 'Opening the file…';
    try {
      const found = await Sheets.open(file);
      if (!found.length) throw Object.assign(new Error('That file has no sheets to show.'), { shown: true });
      sheets = found;
      $('#sheet-name').replaceChildren(...sheets.map((s, i) => el('option', { value: i, textContent: s.name })));
      $('#sheet-pick').hidden = sheets.length < 2;
      await useSheet(0);
    } catch (err) { said.textContent = err.shown ? err.message : 'That file couldn’t be opened. Save it again as .xlsx in Excel, then try again.'; }
  });

  function openData(first, choose) {
    const at = body.selectionStart, inside = [...body.value.matchAll(/^```(table|chart)([^\n]*)\n([\s\S]*?)^```[ \t]*$/gm)].find((m) => at >= m.index && at <= m.index + m[0].length);
    range = inside ? [inside.index, inside.index + inside[0].length] : null;
    const was = inside ? read(inside[3]) : { title: '', get: false, rows: blank(4, 2) };
    // Pressing Chart inside a table shows the same rows as a chart, and the other way round.
    const old = inside && (inside[1] === 'table' ? 'table' : inside[2].trim() || 'bar');
    const show = !old || choose ? old || first : first === 'table' ? 'table' : old === 'table' ? 'bar' : old;
    (data.querySelector(`[name=kind][value="${show}"]`) || data.querySelector('[value=bar]')).checked = true;
    cells = was.rows.length > 1 ? was.rows : [...was.rows, ...blank(2, 2)].slice(0, 3);
    $('#data-title').value = was.title; $('#data-get').checked = was.get;
    said.textContent = ''; look.textContent = ''; sheets = []; $('#sheet-pick').hidden = true;
    $('#data-put').textContent = inside ? 'Update it' : 'Put it in the post';
    draw();
    data.showModal();
    if (choose) $('#sheet-file').click();
  }
  data.querySelector('[data-close]').addEventListener('click', () => data.close());
  $('#data-form').addEventListener('submit', (e) => {
    const text = write();
    if (!text) { e.preventDefault(); said.textContent = 'Fill in at least one row first.'; said.scrollIntoView({ block: 'center' }); return; }
    if (range) { body.setSelectionRange(...range); setTimeout(() => put(text)); }
    else setTimeout(() => { leaveChart(); put(`${gap()}${text}\n\n`); });
    status.textContent = 'Added. Press Preview saved version after saving to see the whole post.';
  });
}
