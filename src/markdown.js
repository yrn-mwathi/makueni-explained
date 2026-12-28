import { Marked } from 'marked';
import sanitize from 'sanitize-html';
import { esc } from './html.js';

/* A bar chart is written as a code block:
   ```chart
   Wards that raised each issue, out of 30
   Water scarcity: 26/30
   Water coverage: 45%
   ``` */
export function chart(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  let title = '';
  const bars = [];
  for (const line of lines) {
    const m = line.match(/^(.+?):\s*(\d+(?:\.\d+)?)\s*(?:%|\/\s*(\d+(?:\.\d+)?))$/);
    if (!m) { if (!bars.length && !title) title = line; continue; }
    const max = m[3] ? Number(m[3]) : 100;
    if (max > 0) bars.push({ label: m[1], value: Number(m[2]), max, shown: m[3] ? m[2] : `${m[2]}%` });
  }
  return `<figure class="chart">${title ? `<figcaption>${esc(title)}</figcaption>` : ''}${bars.map((b) =>
    `<div class="bar"><span>${esc(b.label)}</span><strong>${esc(b.shown)}</strong><progress value="${b.value}" max="${b.max}"></progress></div>`).join('')}</figure>`;
}

const marked = new Marked({
  gfm: true,
  renderer: { code({ text, lang }) { return lang === 'chart' ? chart(text) : `<pre><code>${esc(text)}</code></pre>`; } }
});

export function render(markdown) {
  return sanitize(marked.parse(markdown || ''), {
    allowedTags: ['h2', 'h3', 'h4', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'a', 'img', 'blockquote', 'br', 'hr', 'pre', 'code',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'figure', 'figcaption', 'div', 'span', 'progress'],
    allowedAttributes: { a: ['href', 'rel'], img: ['src', 'alt', 'loading'], progress: ['value', 'max'] },
    allowedClasses: { figure: ['chart'], div: ['bar'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
    transformTags: {
      h1: 'h2',
      a: (tag, a) => ({ tagName: 'a', attribs: { ...a, rel: 'noopener' } }),
      img: (tag, a) => ({ tagName: 'img', attribs: { ...a, loading: 'lazy' } })
    }
  });
}

export const minutes = (markdown) => Math.max(1, Math.round((markdown || '').split(/\s+/).length / 200));

export function firstLine(markdown) {
  const p = sanitize(marked.parse(markdown || '').match(/<p>([\s\S]*?)<\/p>/)?.[1] || '', { allowedTags: [], allowedAttributes: {} })
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return p.length > 180 ? `${p.slice(0, 177).replace(/\s+\S*$/, '')}…` : p;
}
