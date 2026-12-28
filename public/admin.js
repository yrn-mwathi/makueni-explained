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
    chart() { leaveChart(); const g = gap(), t = '```chart\nChart title\nFirst bar: 26/30\nSecond bar: 45%\n```\n\n'; put(g + t, g.length + 9, g.length + 20); },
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
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
      const res = await fetch('/admin/media', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Csrf': form.elements._csrf.value }, body: blob });
      if (!res.ok) throw new Error();
      leaveChart();
      const { url } = await res.json(), g = gap(), t = 'Describe the photo';
      put(`${g}![${t}](${url})\n\n`, g.length + 2, g.length + 2 + t.length);
      status.textContent = 'Photo added. Type a short description in place of the selected words.';
    } catch { status.textContent = 'That photo couldn’t be added. Try a JPEG or PNG.'; }
  });
}
