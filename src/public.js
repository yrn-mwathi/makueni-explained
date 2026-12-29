import { Router } from 'express';
import { config } from './config.js';
import { rows, one, getSettings, slugify } from './db.js';
import { html, raw, date } from './html.js';
import { render, minutes, firstLine, firstPhoto, blocksIn } from './markdown.js';
import { parseBlock } from './blocks.js';
import { xlsx } from './xlsx.js';
import { limit, token } from './auth.js';

export const site = Router();
const PER_PAGE = 12;
const card = (r) => ({ ...r.live, slug: r.slug, live_at: r.live_at, mins: minutes(r.live.body), summary: r.live.summary || firstLine(r.live.body) });
const meta = (p) => html`${date(p.live_at)} · ${p.mins} min read`;

export function layout({ title, description = config.tagline, path = '/', settings, body, photo }) {
  const full = title ? `${title} | ${config.name}` : config.name;
  return String(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${full}</title>
<meta name="description" content="${description}">
${config.launched ? '' : raw('<meta name="robots" content="noindex">')}
<link rel="canonical" href="${config.siteUrl}${path}">
<meta property="og:title" content="${title || config.name}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${config.siteUrl}${path}">
<meta property="og:site_name" content="${config.name}">
<meta property="og:type" content="${photo === undefined ? 'website' : 'article'}">
<meta property="og:image" content="${new URL(photo?.src || `/share.png?v=2`, config.siteUrl).href}">
<meta property="og:image:alt" content="${photo?.alt || config.name}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#1d5248">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/bricolage.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site.css?v=${config.version}">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${config.launched ? '' : html`<p class="notice">Test version. This blog is not open yet.</p>`}
<header class="wrap masthead">
<div class="mast-row">
<a class="wordmark" href="/">${config.name}</a>
<nav aria-label="Main"><a href="/#ask">Ask a question</a><a href="/#subscribe">Subscribe</a><a href="/about">About</a></nav>
</div>
</header>
<main id="main">${body}</main>
<footer>
<div class="wrap foot">
<div><div class="foot-name">${config.name}</div><p>${config.tagline} <a class="inline" href="/about">Published by ${config.publisher}</a>.</p></div>
<div><div>Makueni County, Kenya</div>${settings.email && html`<a href="mailto:${settings.email}">${settings.email}</a>`}<a href="/privacy">Privacy</a></div>
</div>
</footer>
</body>
</html>`);
}

const askBlock = (settings, sent) => html`<section class="ask">
<div class="wrap two">
<div id="ask">
<h2>What should we explain next?</h2>
${sent === 'question' ? html`<p class="sent" role="status">Thank you. Your question has reached us.</p>` : html`
<p>Send a question from your ward. The most asked ones become posts.</p>
<form method="post" action="/questions">
<label for="q">Your question</label>
<textarea id="q" name="body" rows="3" minlength="10" maxlength="500" required></textarea>
<div class="pair">
<div><label for="ward">Your ward (optional)</label><input id="ward" name="ward" maxlength="60" autocomplete="off"></div>
<div><label for="qt">Topic (optional)</label><select id="qt" name="topic"><option value="">Not sure</option>${config.topics.map((t) => html`<option>${t}</option>`)}</select></div>
</div>
<div class="hp" aria-hidden="true"><label>Leave empty <input name="website" tabindex="-1" autocomplete="off"></label></div>
<div class="row"><button class="btn">Send question</button>
${settings.whatsapp && html`<a class="btn line" href="https://wa.me/${settings.whatsapp}">Ask on WhatsApp</a>`}</div>
</form>`}
</div>
<div id="subscribe">
<h2 class="small">Get new posts by email</h2>
${sent === 'subscribe' ? html`<p class="sent" role="status">Thank you. You are on the list.</p>` : html`
<form method="post" action="/subscribe" class="sub">
<label for="email">Email address</label>
<div class="row"><input id="email" name="email" type="email" maxlength="200" required autocomplete="email"><button class="btn">Subscribe</button></div>
<div class="hp" aria-hidden="true"><label>Leave empty <input name="website" tabindex="-1" autocomplete="off"></label></div>
<p class="fine">Only used to send new posts. Ask us to remove it at any time.</p>
</form>`}
</div>
</div>
</section>`;

const tile = (p) => html`<article class="card">
${p.figure && html`<div class="tile"><div class="figure">${p.figure}</div><div class="caption">${p.caption}</div></div>`}
<div class="topic">${p.topic}</div>
<h3><a href="/posts/${p.slug}">${p.title}</a></h3>
<p>${p.summary}</p>
<div class="meta">${meta(p)}</div>
</article>`;

site.get('/', async (req, res) => {
  const settings = await getSettings();
  const topic = config.topics.includes(req.query.topic) ? req.query.topic : '';
  const page = Math.min(1000, Math.max(1, parseInt(req.query.page, 10) || 1));
  const top = (await rows('SELECT slug, live, live_at FROM posts WHERE live IS NOT NULL ORDER BY live_at DESC, id LIMIT 5')).map(card);
  const [lead, ...latest] = top;
  // The lead story sits above the grid, so the unfiltered grid leaves it out.
  const found = await rows(`SELECT slug, live, live_at FROM posts WHERE live IS NOT NULL AND ($1 = '' OR live->>'topic' = $1) AND ($1 <> '' OR slug <> $2)
    ORDER BY live_at DESC, id LIMIT ${PER_PAGE + 1} OFFSET $3`, topic, lead?.slug || '', (page - 1) * PER_PAGE);
  const grid = found.slice(0, PER_PAGE).map(card);
  const link = (t, p = 1) => `/?${new URLSearchParams({ ...(t && { topic: t }), ...(p > 1 && { page: p }) })}#posts`;
  res.send(layout({ settings, body: html`
${lead ? html`<section class="wrap front">
<a class="lead" href="/posts/${lead.slug}">
<div class="lead-meta">${lead.topic} · ${meta(lead)}</div>
<h1>${lead.title}</h1>
<p>${lead.summary}</p>
</a>
${latest.length > 0 && html`<aside aria-labelledby="latest"><h2 id="latest">Latest</h2><ul>${latest.map((p) => html`<li><div class="topic">${p.topic}</div><a href="/posts/${p.slug}">${p.title}</a><div class="meta">${p.mins} min read</div></li>`)}</ul></aside>`}
</section>` : html`<section class="wrap front"><div class="lead"><h1>The first post is on its way.</h1><p>Ask a question below and it could be the one we answer first.</p></div></section>`}
<section class="wrap posts" id="posts">
<div class="posts-head"><h2>${topic || (lead ? 'More posts' : 'Posts')}</h2>
<nav aria-label="Topics">${['', ...config.topics].map((t) => html`<a href="${link(t)}"${t === topic && raw(' aria-current="true"')}>${t || 'All'}</a>`)}</nav></div>
${grid.length ? html`<div class="grid">${grid.map(tile)}</div>` : html`<p class="none">${topic ? `Nothing under ${topic} yet.` : lead ? 'No more posts yet.' : 'New posts will appear here.'}</p>`}
${(page > 1 || found.length > PER_PAGE) && html`<nav class="pager" aria-label="Pages">${page > 1 && html`<a href="${link(topic, page - 1)}">Newer posts</a>`}${found.length > PER_PAGE && html`<a href="${link(topic, page + 1)}">Older posts</a>`}</nav>`}
</section>
${askBlock(settings, req.query.sent)}` }));
});

export function article(p, { live = true } = {}) {
  const url = encodeURIComponent(`${config.siteUrl}/posts/${p.slug}`);
  return html`<article>
<div class="wrap"><div class="hero"><div class="lead-meta">${p.topic} · ${meta(p)}</div><h1>${p.title}</h1></div></div>
<div class="prose">
${raw(render(p.body, live ? { sheets: `/posts/${p.slug}/sheet` } : { preview: true }))}
${p.source && html`<p class="source">Figures: ${p.source}</p>`}
<div class="row share"><strong>Share this post</strong>
<a class="btn" href="https://wa.me/?text=${encodeURIComponent(p.title + ' ')}${url}">WhatsApp</a>
<a class="btn line" href="https://www.facebook.com/sharer/sharer.php?u=${url}">Facebook</a>
<a class="btn line" href="https://x.com/intent/post?url=${url}">X</a></div>
</div>
</article>`;
}

site.get('/posts/:slug', async (req, res, next) => {
  const row = await one('SELECT slug, live, live_at FROM posts WHERE slug = $1 AND live IS NOT NULL', req.params.slug);
  if (!row) return next();
  const p = card(row);
  const more = (await rows(`SELECT slug, live, live_at FROM posts WHERE live IS NOT NULL AND slug <> $1
    ORDER BY (live->>'topic' = $2) DESC, live_at DESC LIMIT 2`, p.slug, p.topic)).map(card);
  res.send(layout({ title: p.title, description: p.summary, photo: firstPhoto(p.body), path: `/posts/${p.slug}`, settings: await getSettings(), body: html`${article(p)}
${more.length > 0 && html`<section class="wrap next"><h2>Read next</h2><div class="next-grid">${more.map((m) => html`<a href="/posts/${m.slug}">${m.figure && html`<span class="figure">${m.figure}</span>`}<span>${m.title}</span></a>`)}</div></section>`}` }));
});

// Built from the published post each time, so it can only ever hold what readers already see.
site.get('/posts/:slug/sheet/:file', async (req, res, next) => {
  const n = Number(req.params.file.match(/^(\d{1,3})\.xlsx$/)?.[1]);
  const row = n && await one('SELECT live FROM posts WHERE slug = $1 AND live IS NOT NULL', req.params.slug);
  const found = row && blocksIn(row.live.body)[n - 1], b = found && parseBlock(found.text);
  if (!b?.download) return next();
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'X-Robots-Tag': 'noindex' })
    .attachment(`${slugify(b.title || row.live.title)}.xlsx`).send(xlsx(b.rows, b.title));
});

site.post('/questions', limit('question', 5, 15), async (req, res) => {
  const { body = '', ward = '', topic = '', website } = req.body || {};
  const text = String(body).trim().slice(0, 500);
  if (!website && text.length >= 10) {
    await rows('INSERT INTO questions (body, ward, topic) VALUES ($1, $2, $3)', text, String(ward).trim().slice(0, 60), config.topics.includes(topic) ? topic : '');
  } else if (!website) return res.status(400).send('Please write a slightly longer question.');
  res.redirect(303, '/?sent=question#ask');
});

site.post('/subscribe', limit('subscribe', 5, 15), async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!req.body?.website) {
    if (email.length > 200 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) return res.status(400).send('Please check the email address and try again.');
    await rows('INSERT INTO subscribers (email, token) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING', email, token());
  }
  res.redirect(303, '/?sent=subscribe#subscribe');
});

const plain = (title, body) => html`<div class="prose page"><h1>${title}</h1>${body}</div>`;

site.get('/unsubscribe/:token', async (req, res) => {
  res.send(layout({ title: 'Unsubscribe', settings: await getSettings(), body: plain('Unsubscribe', html`<p>Stop getting new posts by email?</p><form method="post"><button class="btn">Unsubscribe</button></form>`) }));
});
site.post('/unsubscribe/:token', async (req, res) => {
  await rows('DELETE FROM subscribers WHERE token = $1', req.params.token);
  res.send(layout({ title: 'Unsubscribed', settings: await getSettings(), body: plain('Unsubscribed', html`<p>Your address has been removed.</p>`) }));
});

site.get('/about', async (req, res) => {
  const settings = await getSettings();
  res.send(layout({ title: 'About', path: '/about', settings, body: plain('About this blog', html`
<p>${config.name} looks at one question at a time: what residents asked for, what the figures show, and what could change.</p>
<h2>Who publishes it</h2>
<p>This blog is published by ${config.publisher}, ${config.publisherIs}. Where a post says “we support”, it is the campaign speaking.</p>
<h2>Where the figures come from</h2>
<p>Every post names its source at the end. If you think a figure is wrong, tell us and we will check it${settings.email && html`: <a href="mailto:${settings.email}">${settings.email}</a>`}.</p>`) }));
});
site.get('/privacy', async (req, res) => {
  const settings = await getSettings();
  res.send(layout({ title: 'Privacy', path: '/privacy', settings, body: plain('Privacy', html`
<p>${config.name} is published by ${config.publisher}, ${config.publisherIs}, which holds the information described here.</p>
<ul><li><strong>Questions:</strong> we keep what you write, plus the ward and topic if you give them. We don’t ask for your name or phone number.</li>
<li><strong>Email sign-up:</strong> we keep your address only to send you new posts, until you unsubscribe or ask us to remove it.</li>
<li><strong>Email alerts:</strong> new questions and sign-ups are also emailed to the person on our team who handles them.</li>
<li><strong>Cookies:</strong> readers get none. Only the people who run the blog get one, when they sign in.</li></ul>
${settings.email && html`<p>To see or remove what we hold about you, write to <a href="mailto:${settings.email}">${settings.email}</a>.</p>`}`) }));
});

site.get('/media/:id', async (req, res, next) => {
  const m = await one('SELECT type, data FROM media WHERE id = $1', req.params.id);
  if (!m) return next();
  res.set({ 'Content-Type': m.type, 'Cache-Control': 'public, max-age=31536000, immutable' }).send(Buffer.from(m.data));
});
site.get('/robots.txt', (req, res) => {
  res.type('text').send(config.launched ? `User-agent: *\nDisallow: /admin\nSitemap: ${config.siteUrl}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n');
});
site.get('/sitemap.xml', async (req, res) => {
  const all = await rows('SELECT slug, live_at FROM posts WHERE live IS NOT NULL ORDER BY live_at DESC LIMIT 5000');
  res.type('xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${config.siteUrl}/</loc></url>${all.map((p) => `<url><loc>${config.siteUrl}/posts/${p.slug}</loc><lastmod>${new Date(p.live_at).toISOString()}</lastmod></url>`).join('')}</urlset>`);
});
