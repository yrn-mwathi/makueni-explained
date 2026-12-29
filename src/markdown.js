import { Marked } from 'marked';
import sanitize from 'sanitize-html';
import { randomUUID } from 'node:crypto';
import { esc } from './html.js';
import { block } from './blocks.js';

// Tables and charts are drawn by our own code, so they are set aside while everything typed is cleaned, then put back.
const SLOT = `slot-${randomUUID()}`;
const ours = (lang) => /^(chart|table)\b/.test(lang || '');
let found = [];
const marked = new Marked({
  gfm: true,
  renderer: { code({ text, lang }) { return ours(lang) ? `<div>${SLOT}-${found.push({ lang, text }) - 1}</div>` : `<pre><code>${esc(text)}</code></pre>`; } }
});
const parse = (markdown) => { found = []; const out = marked.parse(markdown || ''); return [out, found]; };

// The tables and charts in a post, in order.
export const blocksIn = (markdown) => parse(markdown)[1];

export function render(markdown, options) {
  const [dirty, blocks] = parse(markdown);
  const clean = sanitize(dirty, {
    allowedTags: ['h2', 'h3', 'h4', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'a', 'img', 'blockquote', 'br', 'hr', 'pre', 'code',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'span'],
    allowedAttributes: { a: ['href', 'rel'], img: ['src', 'alt', 'loading'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
    transformTags: {
      h1: 'h2',
      a: (tag, a) => ({ tagName: 'a', attribs: { ...a, rel: 'noopener' } }),
      img: (tag, a) => ({ tagName: 'img', attribs: { ...a, loading: 'lazy' } })
    }
  });
  return clean.replace(new RegExp(`<div>${SLOT}-(\\d+)</div>`, 'g'), (all, i) => (blocks[i] ? block({ ...blocks[i], index: Number(i) + 1 }, options) : ''));
}

// The first photo in a post is the picture people see when its link is shared.
export function firstPhoto(markdown) {
  const tag = render(markdown).match(/<img\b[^>]*>/)?.[0];
  const get = (k) => (tag?.match(new RegExp(`\\b${k}="([^"]*)"`))?.[1] || '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return /^(\/media\/|https:\/\/)/.test(get('src')) ? { src: get('src'), alt: get('alt') } : null;
}

export const minutes = (markdown) => Math.max(1, Math.round((markdown || '').replace(/^```[\s\S]*?^```/gm, '').split(/\s+/).length / 200));

export function firstLine(markdown) {
  const p = sanitize(parse(markdown)[0].match(/<p>([\s\S]*?)<\/p>/)?.[1] || '', { allowedTags: [], allowedAttributes: {} })
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return p.length > 180 ? `${p.slice(0, 177).replace(/\s+\S*$/, '')}…` : p;
}
