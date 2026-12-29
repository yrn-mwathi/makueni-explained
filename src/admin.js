import express, { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { rows, one, getSettings, setSetting, freeSlug } from './db.js';
import { html, raw, date } from './html.js';
import { article } from './public.js';
import { minutes, render } from './markdown.js';
import { limit, token, sha, same, hashPassword, checkPassword, startSession, endSession, requireUser, requireApprover, MIN_PASSWORD } from './auth.js';

export const admin = Router();
admin.use((req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); next(); });

const STATUS = { idea: 'Idea', draft: 'Draft', review: 'In review', approved: 'Approved', published: 'Published' };
const FIELDS = { title: 160, topic: 40, figure: 12, caption: 140, summary: 240, body: 200000, source: 400 };
const NOTES = {
  saved: 'Saved.', sent: 'Sent for review.', approved: 'Approved. It is ready to publish.', back: 'Sent back to draft.',
  published: 'Published. It is live on the blog.', unpublished: 'Taken off the blog.', deleted: 'Deleted.', letin: 'They can sign in now.', removed: 'Removed.'
};
const csrf = (user) => html`<input type="hidden" name="_csrf" value="${user.csrf}">`;
const note = (req) => NOTES[req.query.done] && html`<p class="flash" role="status">${NOTES[req.query.done]}</p>`;

const head = (title) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${title} | ${config.name} admin</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/site.css?v=${config.version}"><link rel="stylesheet" href="/admin.css?v=${config.version}"></head>`;

function shell(req, title, current, body) {
  const items = [['Posts', '/admin'], ['Questions', '/admin/questions'], ['Subscribers', '/admin/subscribers'], ...(req.user.role === 'approver' ? [['Settings', '/admin/settings']] : [])];
  return String(html`${head(title)}
<body class="admin">
<div class="side"><div class="side-name">${config.name}</div>
<nav aria-label="Admin">${items.map(([n, h]) => html`<a href="${h}"${n === current && raw(' aria-current="page"')}>${n}${n === 'Settings' && req.user.waiting > 0 && ` (${req.user.waiting})`}</a>`)}</nav>
<div class="side-foot"><a href="/">View the blog</a><form method="post" action="/admin/logout">${csrf(req.user)}<button class="plain">Sign out</button></form><div class="who">${req.user.name}</div></div></div>
<main>${body}</main>
<script src="/sheets.js?v=${config.version}" defer></script><script src="/admin.js?v=${config.version}" defer></script>
</body></html>`);
}
const gate = (title, body) => String(html`${head(title)}<body class="gate"><main><div class="gate-name">${config.name}</div><h1>${title}</h1>${body}</main></body></html>`);
const err = (m) => m && html`<p class="error" role="alert">${m}</p>`;

/* ---------- first account, sign in, invitations ---------- */
const hasUsers = async () => !!(await one('SELECT 1 FROM users LIMIT 1'));
const cleanEmail = (v) => String(v || '').trim().toLowerCase().slice(0, 200);
const validEmail = (e) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e);
const badPassword = (b) => String(b.password || '').length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters for the password.`
  : String(b.password).length > 200 ? 'That password is too long.' : b.password !== b.again ? 'The two passwords are different.' : '';
const passwordFields = html`<label for="pw">Choose a password</label><input id="pw" name="password" type="password" minlength="${MIN_PASSWORD}" required autocomplete="new-password">
<label for="pw2">Type it again</label><input id="pw2" name="again" type="password" required autocomplete="new-password">`;

const registerPage = (first, b = {}, e) => gate(first ? 'Create the admin account' : 'Register', html`${err(e)}<p>${first ? 'You are the first to register, so this account will run the blog.' : 'An approver has to let you in before you can sign in.'}</p>
<form method="post" action="/admin/register"><label for="name">Your name</label><input id="name" name="name" value="${b.name}" required maxlength="80" autocomplete="name">
<label for="em">Email</label><input id="em" name="email" type="email" value="${b.email}" required autocomplete="username">${passwordFields}<button class="btn">Register</button></form>
${!first && html`<p><a href="/admin/login">Already registered? Sign in</a></p>`}`);
admin.get('/register', async (req, res) => res.send(registerPage(!(await hasUsers()))));
admin.get('/setup', (req, res) => res.redirect(303, '/admin/register'));
admin.post('/register', limit('register', 5, 60), async (req, res) => {
  const b = req.body || {}, email = cleanEmail(b.email), name = String(b.name || '').trim().slice(0, 80);
  const e = !name || !validEmail(email) ? 'Please give your name and a valid email.' : badPassword(b);
  if (e) return res.status(400).send(registerPage(!(await hasUsers()), { name, email }, e));
  const password = await hashPassword(b.password);
  // Only one request can ever add the "owner" row, so only one person can become the first admin.
  const first = !(await hasUsers()) && !!(await one(`INSERT INTO settings (key, value) VALUES ('owner', $1) ON CONFLICT (key) DO NOTHING RETURNING key`, email));
  const user = await one(`INSERT INTO users (name, email, role, password, approved) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING RETURNING id`,
    name, email, first ? 'approver' : 'writer', password, first);
  if (first && user) { await startSession(res, user.id); return res.redirect(303, '/admin'); }
  // Same answer whether or not the email was already registered.
  res.send(gate('Thank you', html`<p>If this is a new account, an approver has to let you in. After that you can sign in with your email and password.</p><p><a href="/admin/login">Go to sign in</a></p>`));
});

const loginPage = (email, e) => gate('Sign in', html`${err(e)}<form method="post"><label for="em">Email</label><input id="em" name="email" type="email" value="${email}" required autocomplete="username">
<label for="pw">Password</label><input id="pw" name="password" type="password" required autocomplete="current-password"><button class="btn">Sign in</button></form><p><a href="/admin/register">New here? Register</a></p>`);
admin.get('/login', async (req, res) => (await hasUsers()) ? res.send(loginPage()) : res.redirect(303, '/admin/register'));
admin.post('/login', limit('login', 10, 15), async (req, res) => {
  const email = cleanEmail(req.body?.email);
  const user = await one('SELECT id, password, approved FROM users WHERE email = $1', email);
  if (!(await checkPassword(String(req.body?.password || '').slice(0, 200), user?.password))) return res.status(401).send(loginPage(email, 'That email and password don’t match.'));
  if (!user.approved) return res.status(403).send(loginPage(email, 'An approver has not let you in yet.'));
  await startSession(res, user.id);
  res.redirect(303, '/admin');
});

const invited = (t) => one('SELECT id, name, email FROM users WHERE invite_hash = $1 AND invite_expires > now()', sha(t));
const invitePage = (u, e) => gate('Set your password', html`${err(e)}<p>Hello ${u.name}. You will sign in as ${u.email}.</p><form method="post">${passwordFields}<button class="btn">Save and sign in</button></form>`);
const expired = (res) => res.status(410).send(gate('This link has expired', html`<p>Ask an approver for a new one.</p>`));
admin.get('/invite/:token', async (req, res) => { const u = await invited(req.params.token); return u ? res.send(invitePage(u)) : expired(res); });
admin.post('/invite/:token', limit('invite', 10, 15), async (req, res) => {
  const u = await invited(req.params.token);
  if (!u) return expired(res);
  const e = badPassword(req.body || {});
  if (e) return res.status(400).send(invitePage(u, e));
  await rows('UPDATE users SET password = $2, invite_hash = NULL, invite_expires = NULL WHERE id = $1', u.id, await hashPassword(req.body.password));
  await rows('DELETE FROM sessions WHERE user_id = $1', u.id);
  await startSession(res, u.id);
  res.redirect(303, '/admin');
});

admin.use(requireUser);
admin.post('/logout', async (req, res) => { await endSession(req, res); res.redirect(303, '/admin/login'); });

/* ---------- posts ---------- */
const badge = (s) => html`<span class="badge ${s}">${STATUS[s]}</span>`;
const tabs = (label, list, current, url) => html`<nav class="tabs" aria-label="${label}">${list.map(([k, n]) => html`<a href="${url(k)}"${k === current && raw(' aria-current="true"')}>${n}</a>`)}</nav>`;

admin.get('/', async (req, res) => {
  const tab = STATUS[req.query.status] ? req.query.status : '';
  const posts = await rows(`SELECT id, title, topic, status, source <> '' AS sourced, live IS NOT NULL AS live, updated_at FROM posts
    WHERE $1 = '' OR status = $1 OR ($1 = 'published' AND live IS NOT NULL) ORDER BY updated_at DESC, id DESC`, tab);
  res.send(shell(req, 'Posts', 'Posts', html`<div class="top"><h1>Posts</h1><a class="btn" href="/admin/posts/new">New post</a></div>${note(req)}
${tabs('Filter posts by status', [['', 'All'], ...Object.entries(STATUS)], tab, (k) => k ? `/admin?status=${k}` : '/admin')}
${posts.length ? html`<div class="scroll"><table><thead><tr><th scope="col">Title</th><th scope="col">Topic</th><th scope="col">Status</th><th scope="col">Source named</th></tr></thead>
<tbody>${posts.map((p) => html`<tr><th scope="row"><a href="/admin/posts/${p.id}">${p.title}</a></th><td>${p.topic}</td><td>${badge(p.status)}${p.live && p.status !== 'published' && html`<div class="fine">Older version is live</div>`}</td><td>${p.sourced ? 'Yes' : 'Not yet'}</td></tr>`)}</tbody></table></div>`
    : html`<p class="none">${tab === 'published' ? 'Nothing is published yet.' : 'No posts here.'}</p>`}`));
});

const missing = (p) => [!p.title && 'a title', !p.body && 'the post itself', !p.source && 'the source of the figures'].filter(Boolean);
const clean = (b) => {
  const p = Object.fromEntries(Object.entries(FIELDS).map(([k, max]) => [k, String(b?.[k] ?? '').replace(/\r\n/g, '\n').trim().slice(0, max)]));
  if (!config.topics.includes(p.topic)) p.topic = config.topics[0];
  return p;
};

// One window for tables, charts and Excel sheets: the same rows can be shown either way.
const dataWindow = html`<dialog id="data" aria-labelledby="data-h"><form method="dialog" id="data-form">
<div class="top"><h2 id="data-h">Table or chart</h2><button type="button" class="btn line" data-close>Cancel</button></div>
<fieldset class="kinds"><legend>Show as</legend>${[['table', 'Table'], ['bar', 'Bars'], ['column', 'Columns'], ['line', 'Line'], ['pie', 'Pie']].map(([v, n]) => html`<label><input type="radio" name="kind" value="${v}"><span>${n}</span></label>`)}</fieldset>
<div class="from"><button type="button" class="btn line" id="sheet-open">Open an Excel or CSV file</button><input type="file" id="sheet-file" accept=".xlsx,.csv,.tsv,.xls,.xlsm" hidden>
<div id="sheet-pick" hidden><label for="sheet-name">Sheet</label><select id="sheet-name"></select></div></div>
<p class="fine" id="data-status" role="status"></p>
<div><label for="data-title">Title</label><input id="data-title" maxlength="140" autocomplete="off"></div>
<div><div class="as-label" id="grid-h">Rows</div><p class="fine">The top row is the headings. You can also copy cells in Excel and paste them here.</p><div class="cells" id="cells" role="group" aria-labelledby="grid-h"></div>
<div class="row"><button type="button" class="btn line" id="add-row">Add a row</button><button type="button" class="btn line" id="add-col">Add a column</button></div></div>
<label class="tick"><input type="checkbox" id="data-get"> Let readers download these rows as Excel</label>
<div class="hint"><strong>Everyone can see these rows once the post is published</strong><p>Take out phone numbers, ID numbers and private people’s names first.</p></div>
<div><div class="as-label">How it will look</div><div class="prose" id="data-look" aria-live="polite"></div></div>
<div class="row"><button class="btn" id="data-put">Put it in the post</button></div>
</form></dialog>`;

function editor(req, p, settings, error) {
  const approver = req.user.role === 'approver', second = settings.second_review === 'yes';
  const own = second && p.edited_by === req.user.id;
  const todo = missing(p), act = (name, label, cls = 'btn') => html`<button class="${cls}" name="action" value="${name}">${label}</button>`;
  const canPublish = approver && (p.status === 'approved' || !second);
  const check = (label, ok, yes = 'Done', no = 'Missing') => html`<li><span>${label}</span><strong${ok && raw(' class="ok"')}>${ok ? yes : no}</strong></li>`;
  return shell(req, p.id ? 'Edit post' : 'New post', 'Posts', html`<a class="back" href="/admin">All posts</a>
<div class="top"><h1>${p.id ? 'Edit post' : 'New post'}</h1>${p.id && badge(p.status)}</div>${note(req)}${err(error)}
<form method="post" action="/admin/posts/${p.id || 'new'}" id="editor" class="editor">${csrf(req.user)}<input type="hidden" name="rev" value="${p.rev || 0}">
<button class="hp" name="action" value="save" tabindex="-1" aria-hidden="true">Save</button>
<div class="fields">
<div><label for="title">Title</label><input id="title" name="title" value="${p.title}" maxlength="160" required class="big"></div>
<div class="pair"><div><label for="topic">Topic</label><select id="topic" name="topic">${config.topics.map((t) => html`<option${t === p.topic && raw(' selected')}>${t}</option>`)}</select></div>
<div><label for="figure">Key figure</label><input id="figure" name="figure" value="${p.figure}" maxlength="12"></div></div>
<div class="hint" id="poll-hint"${p.topic !== 'Polls' && raw(' hidden')}><strong>Publishing an election poll</strong>
<p>Kenyan law asks you to say who ran the poll, who paid for it, the dates, how many people were asked, how it was done, the questions as worded, and the margin of error. Election poll results can’t be published on election day or in the five days before it.</p></div>
<div><label for="caption">What the figure means</label><input id="caption" name="caption" value="${p.caption}" maxlength="140"></div>
<div><label for="summary">Summary for the home page</label><textarea id="summary" name="summary" rows="2" maxlength="240">${p.summary}</textarea></div>
<div><label for="body">Post</label><div class="box"><div class="tools" role="group" aria-label="Formatting" hidden>
${['Bold', 'Heading', 'List', 'Link', 'Photo', 'Table', 'Chart', 'Excel'].map((t) => html`<button type="button" data-tool="${t.toLowerCase()}">${t}</button>`)}<input type="file" id="photo" accept="image/*" hidden></div>
<textarea id="body" name="body" rows="18">${raw('\n')}${p.body}</textarea></div><p class="fine" id="tool-status" role="status"></p><p class="fine">The first photo is what people see when the link is shared on WhatsApp. To change a table or chart, click inside it and press Table or Chart.</p></div>
<div><label for="source">Source of the figures</label><input id="source" name="source" value="${p.source}" maxlength="400"><p class="fine">Shown at the end of the post. A post can’t be published without it.</p></div>
</div>
<aside aria-label="Publish">
<h2>Publish</h2>
<ul class="checks">${check('Title', p.title)}${check('Post', p.body)}${check('Source', p.source)}${second && check('Second person’s review', ['approved', 'published'].includes(p.status), 'Approved', 'Waiting')}</ul>
<div class="actions">
${act('save', p.live ? 'Save changes' : 'Save draft', canPublish || p.status === 'review' ? 'btn line' : 'btn')}
${p.id && second && ['idea', 'draft'].includes(p.status) && act('send', 'Send for review', 'btn line')}
${p.id && !second && !approver && ['idea', 'draft'].includes(p.status) && act('send', 'Send for review', 'btn line')}
${p.id && second && approver && p.status === 'review' && (own ? html`<p class="fine">You made the last change, so someone else has to approve it.</p>` : act('approve', 'Approve'))}
${p.id && canPublish && p.status !== 'published' && act('publish', p.live ? 'Publish the changes' : 'Publish now')}
${p.id && ['review', 'approved'].includes(p.status) && act('back', 'Send back to draft', 'btn line')}
${p.id && html`<a class="btn line" href="/admin/posts/${p.id}/preview" target="_blank" rel="noopener">Preview saved version</a>`}
${p.live && html`<a href="/posts/${p.slug}">See it on the blog</a>`}
</div>
${todo.length > 0 && html`<p class="fine">Before publishing, add ${todo.join(' and ')}.</p>`}
${p.approved_name && ['approved', 'published'].includes(p.status) && html`<p class="fine">Approved by ${p.approved_name}.</p>`}
${p.edited_name && html`<p class="fine">Last changed by ${p.edited_name}, ${date(p.updated_at)}.</p>`}
<h2>Card preview</h2>
<div class="tile"><div class="figure" id="pv-figure">${p.figure}</div><div class="caption" id="pv-caption">${p.caption}</div></div>
<div class="topic" id="pv-topic">${p.topic}</div><div class="pv-title" id="pv-title">${p.title}</div>
</aside></form>
${dataWindow}
${p.id && approver && html`<div class="danger">${p.live && html`<form method="post" action="/admin/posts/${p.id}/unpublish" data-confirm="Take this post off the blog?">${csrf(req.user)}<button class="btn line">Take off the blog</button></form>`}
<form method="post" action="/admin/posts/${p.id}/delete" data-confirm="Delete this post for good? This can’t be undone.">${csrf(req.user)}<button class="btn line">Delete post</button></form></div>`}`);
}

admin.get('/posts/new', async (req, res) => res.send(editor(req, clean({}), await getSettings())));
admin.post('/posts/new', async (req, res) => {
  const p = clean(req.body);
  if (!p.title) return res.status(400).send(editor(req, p, await getSettings(), 'Give the post a title first.'));
  const made = await one(`INSERT INTO posts (slug, title, topic, figure, caption, summary, body, source, status, edited_by, edited_name)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, await freeSlug(p.title), p.title, p.topic, p.figure, p.caption, p.summary, p.body, p.source, p.body ? 'draft' : 'idea', req.user.id, req.user.name);
  res.redirect(303, `/admin/posts/${made.id}?done=saved`);
});

admin.param('id', (req, res, next, id) => (/^\d{1,9}$/.test(id) ? next() : res.status(404).send('Not found.')));
const getPost = (id) => one('SELECT * FROM posts WHERE id = $1', id);

admin.get('/posts/:id', async (req, res) => {
  const p = await getPost(req.params.id);
  return p ? res.send(editor(req, p, await getSettings())) : res.status(404).send('Post not found.');
});

admin.get('/posts/:id/preview', async (req, res) => {
  const p = await getPost(req.params.id);
  if (!p) return res.status(404).send('Post not found.');
  res.send(String(html`${head('Preview')}<body><p class="notice">Preview. Readers can’t see this page.</p><main>${article({ ...p, live_at: p.live_at || new Date(), mins: minutes(p.body) }, { live: false })}</main></body></html>`));
});

// One form saves the text and moves the post along, so nobody approves or publishes text they are not looking at.
admin.post('/posts/:id', async (req, res) => {
  const old = await getPost(req.params.id);
  if (!old) return res.status(404).send('Post not found.');
  const settings = await getSettings(), second = settings.second_review === 'yes', approver = req.user.role === 'approver';
  const input = clean(req.body), action = String(req.body.action || 'save');
  const stop = (message, p = { ...old, ...input }, code = 400) => res.status(code).send(editor(req, p, settings, message));
  if (Number(req.body.rev) !== old.rev) {
    return stop('Someone else changed this post while you were working. Copy your text, then reload the page to see their version.', { ...old, ...input, rev: Number(req.body.rev) || 0 }, 409);
  }
  if (!input.title) return stop('A post needs a title.');
  const changed = Object.keys(FIELDS).some((k) => input[k] !== old[k]);
  const next = { ...old, ...input };
  if (changed) {
    Object.assign(next, { edited_by: req.user.id, edited_name: req.user.name });
    if (old.status !== 'idea' || input.body) next.status = 'draft';
  }
  let done = 'saved';
  if (action === 'send') { if (!next.body) return stop('Write the post before sending it for review.'); next.status = 'review'; done = 'sent'; }
  else if (action === 'back') { next.status = 'draft'; done = 'back'; }
  else if (action === 'approve') {
    if (!approver) return stop('Only an approver can approve a post.');
    if (next.status !== 'review') return stop('Your changes need to be sent for review first.');
    if (second && next.edited_by === req.user.id) return stop('You made the last change, so someone else has to approve it.');
    if (missing(next).length) return stop(`Before approving, add ${missing(next).join(' and ')}.`);
    next.status = 'approved'; next.approved_name = req.user.name; done = 'approved';
  } else if (action === 'publish') {
    if (!approver) return stop('Only an approver can publish.');
    if (missing(next).length) return stop(`Before publishing, add ${missing(next).join(' and ')}.`);
    if (second && next.status !== 'approved') return stop('This version needs a second person’s approval before it can be published.');
    if (!second) next.approved_name = req.user.name;
    next.status = 'published'; done = 'published';
  }
  const slug = old.live_at ? old.slug : await freeSlug(next.title, old.id); // the web address is fixed once a post has been live
  const live = action === 'publish' ? JSON.stringify(Object.fromEntries(Object.keys(FIELDS).map((k) => [k, next[k]]))) : null;
  const saved = await one(`UPDATE posts SET slug=$3, title=$4, topic=$5, figure=$6, caption=$7, summary=$8, body=$9, source=$10, status=$11,
      edited_by=$12, edited_name=$13, approved_name=$14, rev=rev+1, updated_at=now(),
      live = COALESCE($15::jsonb, live), live_at = CASE WHEN $15::jsonb IS NULL THEN live_at ELSE COALESCE(live_at, now()) END
    WHERE id=$1 AND rev=$2 RETURNING id`, old.id, old.rev, slug, next.title, next.topic, next.figure, next.caption, next.summary, next.body, next.source, next.status,
  next.edited_by, next.edited_name, next.approved_name, live);
  if (!saved) return stop('Someone else changed this post at the same moment. Copy your text, then reload the page.', undefined, 409);
  res.redirect(303, `/admin/posts/${old.id}?done=${done}`);
});
admin.post('/posts/:id/unpublish', requireApprover, async (req, res) => {
  await rows(`UPDATE posts SET live = NULL, status = CASE WHEN status = 'published' THEN 'draft' ELSE status END, rev = rev + 1, updated_at = now() WHERE id = $1`, req.params.id);
  res.redirect(303, `/admin/posts/${req.params.id}?done=unpublished`);
});
admin.post('/posts/:id/delete', requireApprover, async (req, res) => {
  await rows('DELETE FROM posts WHERE id = $1', req.params.id);
  res.redirect(303, '/admin?done=deleted');
});

admin.post('/look', express.text({ type: 'text/plain', limit: '300kb' }), (req, res) => res.send(render(String(req.body || ''), { preview: true })));

const KIND = (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
  : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : '';
admin.post('/media', express.raw({ type: 'image/*', limit: '4mb' }), async (req, res) => {
  const type = Buffer.isBuffer(req.body) && KIND(req.body);
  if (!type) return res.status(400).json({ error: 'Use a JPEG, PNG or WebP photo.' });
  const id = randomUUID();
  await rows('INSERT INTO media (id, type, data) VALUES ($1, $2, $3)', id, type, req.body);
  res.json({ url: `/media/${id}` });
});

/* ---------- questions and subscribers ---------- */
admin.get('/questions', async (req, res) => {
  const tab = ['answered', 'all'].includes(req.query.show) ? req.query.show : 'new';
  const list = await rows(`SELECT * FROM questions WHERE $1 = 'all' OR answered = ($1 = 'answered') ORDER BY created_at DESC LIMIT 300`, tab);
  res.send(shell(req, 'Questions', 'Questions', html`<h1>Questions</h1><p>Questions sent from the blog. Turn a good one into a post, or mark it answered.</p>${note(req)}
${tabs('Filter questions', [['new', 'New'], ['answered', 'Answered'], ['all', 'All']], tab, (k) => `/admin/questions?show=${k}`)}
${list.length ? html`<ul class="list">${list.map((q) => html`<li><div class="grow"><div class="q">${q.body}</div><div class="fine">${[q.topic, q.ward, date(q.created_at), q.answered ? 'Answered' : 'New'].filter(Boolean).join(' · ')}</div></div>
<div class="row">${!q.answered && html`<form method="post" action="/admin/questions/${q.id}/post">${csrf(req.user)}<button class="btn">Start a post</button></form>`}
<form method="post" action="/admin/questions/${q.id}/toggle">${csrf(req.user)}<button class="btn line">${q.answered ? 'Reopen' : 'Mark answered'}</button></form>
<form method="post" action="/admin/questions/${q.id}/delete" data-confirm="Delete this question?">${csrf(req.user)}<button class="btn line">Delete</button></form></div></li>`)}</ul>` : html`<p class="none">No questions here.</p>`}`));
});
admin.post('/questions/:id/post', async (req, res) => {
  const q = await one('SELECT * FROM questions WHERE id = $1', req.params.id);
  if (!q) return res.status(404).send('Question not found.');
  const title = q.body.slice(0, 160);
  const p = await one(`INSERT INTO posts (slug, title, topic, edited_by, edited_name) VALUES ($1,$2,$3,$4,$5) RETURNING id`, await freeSlug(title), title, q.topic || config.topics[0], req.user.id, req.user.name);
  res.redirect(303, `/admin/posts/${p.id}`);
});
admin.post('/questions/:id/toggle', async (req, res) => { await rows('UPDATE questions SET answered = NOT answered WHERE id = $1', req.params.id); res.redirect(303, '/admin/questions?done=saved'); });
admin.post('/questions/:id/delete', async (req, res) => { await rows('DELETE FROM questions WHERE id = $1', req.params.id); res.redirect(303, '/admin/questions?done=deleted'); });

admin.get('/subscribers', async (req, res) => {
  const list = await rows('SELECT id, email, created_at FROM subscribers ORDER BY created_at DESC LIMIT 1000');
  res.send(shell(req, 'Subscribers', 'Subscribers', html`<div class="top"><h1>Subscribers</h1>${list.length > 0 && req.user.role === 'approver' && html`<a class="btn" href="/admin/subscribers.csv">Download list</a>`}</div>${note(req)}
<p>New sign-ups are listed here. The blog does not send posts to them yet. The download includes each person’s unsubscribe link, which every email must carry.</p>
${list.length ? html`<ul class="list">${list.map((s) => html`<li><div class="grow"><div class="q">${s.email}</div><div class="fine">Joined ${date(s.created_at)}</div></div><form method="post" action="/admin/subscribers/${s.id}/delete" data-confirm="Remove this address?">${csrf(req.user)}<button class="btn line">Remove</button></form></li>`)}</ul>` : html`<p class="none">No one has signed up yet.</p>`}`));
});
admin.get('/subscribers.csv', requireApprover, async (req, res) => {
  const list = await rows('SELECT email, token, created_at FROM subscribers ORDER BY created_at');
  const cell = (v) => `"${String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
  res.type('text/csv').attachment('subscribers.csv').send(`email,joined,unsubscribe\r\n${list.map((s) => [s.email, new Date(s.created_at).toISOString().slice(0, 10), `${config.siteUrl}/unsubscribe/${s.token}`].map(cell).join(',')).join('\r\n')}`);
});
admin.post('/subscribers/:id/delete', async (req, res) => { await rows('DELETE FROM subscribers WHERE id = $1', req.params.id); res.redirect(303, '/admin/subscribers?done=removed'); });

/* ---------- settings and team (approvers only) ---------- */
admin.use('/settings', requireApprover);
admin.use('/team', requireApprover);
async function settingsPage(req, { error, link, values } = {}) {
  const s = { ...(await getSettings()), ...values }, team = await rows('SELECT id, name, email, role, password IS NOT NULL AS active, approved FROM users ORDER BY id');
  return shell(req, 'Settings', 'Settings', html`<h1>Settings</h1>${note(req)}${err(error)}
${link && html`<div class="flash" role="status"><p>Send this link to ${link.name}. It works once, for 7 days, and lets them set their own password.</p><input readonly value="${link.url}" aria-label="Link to send" data-select></div>`}
<form method="post" action="/admin/settings" class="narrow">${csrf(req.user)}
<label for="wa">WhatsApp number</label><input id="wa" name="whatsapp" value="${s.whatsapp}" inputmode="tel" maxlength="20"><p class="fine">With country code, such as 254712345678. Leave empty to hide the WhatsApp button.</p>
<label for="ce">Contact email</label><input id="ce" name="email" type="email" value="${s.email}" maxlength="200"><p class="fine">Shown in the footer.</p>
<label for="ne">Send new questions and sign-ups to</label><input id="ne" name="notify_email" type="email" value="${s.notify_email}" maxlength="200"><p class="fine">Gets an email within a few minutes. Readers never see this address. Leave empty to stop the emails.</p>
<label class="tick"><input type="checkbox" name="second_review" value="yes"${s.second_review === 'yes' && raw(' checked')}> A second person must approve every post</label><p class="fine">Turn this on once at least two people have accounts.</p>
<button class="btn">Save settings</button></form>
${team.some((u) => !u.approved) && html`<h2>Waiting to be let in</h2><p>Only let in people you know. Check with them that they registered.</p><ul class="list">${team.filter((u) => !u.approved).map((u) => html`<li><div class="grow"><div class="q">${u.name}</div><div class="fine">${u.email}</div></div>
<div class="row"><form method="post" action="/admin/team/${u.id}/approve" class="row">${csrf(req.user)}<button class="btn" name="role" value="writer">Let in as writer</button><button class="btn line" name="role" value="approver">Let in as approver</button></form>
<form method="post" action="/admin/team/${u.id}/delete" data-confirm="Turn this person away?">${csrf(req.user)}<button class="btn line">Turn away</button></form></div></li>`)}</ul>`}
<h2>Team</h2><ul class="list">${team.filter((u) => u.approved).map((u) => html`<li><div class="grow"><div class="q">${u.name}</div><div class="fine">${u.email} · ${u.role === 'approver' ? 'Approver' : 'Writer'}${!u.active && ' · Invitation sent'}</div></div>
<div class="row"><form method="post" action="/admin/team/${u.id}/link">${csrf(req.user)}<button class="btn line">New password link</button></form>
${u.id !== req.user.id && html`<form method="post" action="/admin/team/${u.id}/delete" data-confirm="Remove this person? Their posts stay.">${csrf(req.user)}<button class="btn line">Remove</button></form>`}</div></li>`)}</ul>
<h2>Add someone</h2><form method="post" action="/admin/team" class="narrow">${csrf(req.user)}
<label for="n">Name</label><input id="n" name="name" required maxlength="80"><label for="e">Email</label><input id="e" name="email" type="email" required maxlength="200">
<label for="r">Role</label><select id="r" name="role"><option value="writer">Writer: writes and sends for review</option><option value="approver">Approver: also approves, publishes and manages settings</option></select>
<button class="btn">Add and get their link</button></form>`);
}
const inviteLink = async (id) => {
  const t = token();
  const u = await one(`UPDATE users SET invite_hash = $2, invite_expires = now() + interval '7 days' WHERE id = $1 AND approved RETURNING name`, id, sha(t));
  return u && { name: u.name, url: `${config.siteUrl}/admin/invite/${t}` };
};
admin.get('/settings', async (req, res) => res.send(await settingsPage(req)));
admin.post('/settings', async (req, res) => {
  const values = { whatsapp: String(req.body.whatsapp || '').replace(/\D/g, ''), email: cleanEmail(req.body.email), notify_email: cleanEmail(req.body.notify_email), second_review: req.body.second_review === 'yes' ? 'yes' : 'no' };
  const approvers = await one(`SELECT count(*)::int AS n FROM users WHERE password IS NOT NULL AND approved`);
  const error = values.whatsapp && !/^[1-9]\d{8,14}$/.test(values.whatsapp) ? 'Write the WhatsApp number with its country code, such as 254712345678.'
    : (values.email && !validEmail(values.email)) || (values.notify_email && !validEmail(values.notify_email)) ? 'One of the email addresses doesn’t look right.'
      : values.second_review === 'yes' && approvers.n < 2 ? 'Add a second person first, or no post could ever be approved.' : '';
  if (error) return res.status(400).send(await settingsPage(req, { error, values }));
  for (const [k, v] of Object.entries(values)) await setSetting(k, v);
  res.redirect(303, '/admin/settings?done=saved');
});
admin.post('/team', async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80), email = cleanEmail(req.body.email), role = req.body.role === 'approver' ? 'approver' : 'writer';
  if (!name || !validEmail(email)) return res.status(400).send(await settingsPage(req, { error: 'Please give a name and a valid email.' }));
  const u = await one('INSERT INTO users (name, email, role) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING id', name, email, role);
  if (!u) return res.status(400).send(await settingsPage(req, { error: 'Someone with that email is already on the team.' }));
  res.send(await settingsPage(req, { link: await inviteLink(u.id) }));
});
admin.post('/team/:id/link', async (req, res) => res.send(await settingsPage(req, { link: await inviteLink(req.params.id) })));
admin.post('/team/:id/approve', async (req, res) => {
  await rows('UPDATE users SET approved = true, role = $2 WHERE id = $1 AND NOT approved', req.params.id, req.body.role === 'approver' ? 'approver' : 'writer');
  res.redirect(303, '/admin/settings?done=letin');
});
admin.post('/team/:id/delete', async (req, res) => {
  if (Number(req.params.id) !== req.user.id) await rows('DELETE FROM users WHERE id = $1', req.params.id);
  res.redirect(303, '/admin/settings?done=removed');
});
