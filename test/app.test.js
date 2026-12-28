import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.NOTIFY_EMAIL = 'owner@x.co';
process.env.RESEND_API_KEY = 'k';
const { connect, disconnect, one, clearSamples } = await import('../src/db.js');
const { seed } = await import('./samples.js');
const { createApp } = await import('../src/app.js');
const { render, chart } = await import('../src/markdown.js');

import http from 'node:http';
let server, base, mailbox;
const mails = [];
before(async () => {
  await connect({ memory: true });
  await seed();
  await new Promise((r) => { server = createApp().listen(0, r); });
  base = `http://localhost:${server.address().port}`;
  mailbox = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => { mails.push(JSON.parse(b)); r.end('{}'); }); });
  await new Promise((r) => mailbox.listen(0, r));
  process.env.RESEND_URL = `http://localhost:${mailbox.address().port}`;
});
after(async () => { server.close(); mailbox.close(); await disconnect(); });

class Client {
  cookie = '';
  async req(path, form, headers = {}) {
    const res = await fetch(base + path, { redirect: 'manual', method: form ? 'POST' : 'GET', headers: { cookie: this.cookie, ...headers }, body: form && new URLSearchParams(form) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, to: res.headers.get('location'), text: await res.text() };
  }
  async post(path, form, from = '/admin') {
    const csrf = (await this.req(from)).text.match(/name="_csrf" value="([^"]+)"/)[1];
    return this.req(path, { _csrf: csrf, ...form });
  }
}
const boss = new Client(), writer = new Client(), visitor = new Client();
const pw = 'a long test phrase';
const fields = { title: 'New post', topic: 'Health', figure: '9', caption: 'c', summary: 's', body: 'Hello **there**', source: 'A record' };
const state = (id) => one('SELECT * FROM posts WHERE id = $1', id);

test('public pages work and name the publisher', async () => {
  const home = await visitor.req('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /Repair before drilling/);
  assert.match(home.text, /href="\/about">Published by Team Makueni</);
  assert.match((await visitor.req('/about')).text, /Team Makueni, part of the Philip Kaloki Campaign/);
  const post = await visitor.req('/posts/repair-before-drilling-why-water-comes-first');
  assert.match(post.text, /<progress value="26" max="30">/);
  assert.match(post.text, /Published by Team Makueni/);
  assert.doesNotMatch((await visitor.req('/?topic=Health')).text.split('id="posts"')[1], /Who gets the money/);
  assert.equal((await visitor.req('/posts/why-do-boreholes-stop-working')).status, 404);
  for (const p of ['/about', '/privacy', '/healthz', '/robots.txt', '/sitemap.xml']) assert.equal((await visitor.req(p)).status, 200, p);
});

test('unsafe content is cleaned', () => {
  const out = render('<script>x</script><img src=x onerror=alert(1)> [a](javascript:alert(1)) <a href="JaVaScRiPt:1">b</a>');
  assert.doesNotMatch(out, /<script|onerror|href="javascript/i);
  assert.match(chart('T<b>\nA<i>: 5/10'), /A&lt;i&gt;/);
});

test('admin is closed; the first to register runs it and others wait', async () => {
  assert.equal((await visitor.req('/admin')).to, '/admin/login');
  const reg = (who, email, password = pw) => who.req('/admin/register', { name: 'N', email, password, again: password });
  assert.equal((await reg(boss, 'boss@x.co', 'short')).status, 400);
  assert.equal((await reg(boss, 'boss@x.co')).to, '/admin');
  const second = new Client();
  assert.equal((await reg(second, 'b@x.co')).status, 200);
  assert.equal(second.cookie, '');
  assert.equal((await second.req('/admin/login', { email: 'b@x.co', password: pw })).status, 403, 'waits for approval');
  await reg(second, 'boss@x.co', 'another long phrase');
  assert.equal((await second.req('/admin/login', { email: 'boss@x.co', password: 'another long phrase' })).status, 401, 'cannot take over an account');
  const { id } = await one("SELECT id FROM users WHERE email = 'b@x.co'");
  assert.match((await boss.req('/admin/settings')).text, /Waiting to be let in/);
  await boss.post(`/admin/team/${id}/approve`, { role: 'writer' });
  assert.equal((await second.req('/admin/login', { email: 'b@x.co', password: pw })).to, '/admin');
  assert.equal((await second.req('/admin/settings')).status, 403);
  await boss.post(`/admin/team/${id}/delete`, {});
  assert.equal((await second.req('/admin')).to, '/admin/login');
  assert.equal((await visitor.req('/admin/login', { email: 'boss@x.co', password: 'wrong' })).status, 401);
  assert.equal((await boss.req('/admin')).status, 200);
});

test('forms need a token and must come from this site', async () => {
  assert.equal((await boss.req('/admin/posts/new', fields)).status, 403);
  assert.equal((await visitor.req('/subscribe', { email: 'z@x.co' }, { origin: 'https://evil.example' })).status, 403);
});

test('questions and subscribers arrive, bots do not', async () => {
  await visitor.req('/questions', { body: 'Who fixes our borehole <b>pump</b>?', ward: 'W', topic: 'Water' });
  await visitor.req('/questions', { body: 'Buy cheap things here now', website: 'spam' });
  const page = (await boss.req('/admin/questions')).text;
  assert.match(page, /borehole &lt;b&gt;/);
  assert.doesNotMatch(page, /Buy cheap/);
  await visitor.req('/subscribe', { email: 'Reader@x.co' });
  await visitor.req('/subscribe', { email: 'reader@x.co' });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(mails.length, 1, 'one alert per new person');
  assert.deepEqual(mails[0].to, ['owner@x.co']);
  assert.match(mails[0].text, /reader@x\.co/);
  assert.equal((await visitor.req('/subscribe', { email: 'nope' })).status, 400);
  assert.match((await boss.req('/admin/subscribers.csv')).text, /reader@x\.co/);
  const { token } = await one('SELECT token FROM subscribers');
  await visitor.req(`/unsubscribe/${token}`, { ok: 1 });
  assert.equal(await one('SELECT 1 FROM subscribers'), undefined);
});

test('writer and approver workflow', async () => {
  assert.equal((await boss.post('/admin/settings', { second_review: 'yes' })).status, 400, 'needs two people');
  const page = (await boss.post('/admin/team', { name: 'Wri', email: 'w@x.co', role: 'writer' })).text;
  const link = new URL(page.match(/value="([^"]*\/admin\/invite\/[^"]+)"/)[1]).pathname;
  assert.equal((await writer.req(link, { password: pw, again: pw })).to, '/admin');
  assert.equal((await visitor.req(link)).status, 410, 'link works once');
  assert.equal((await writer.req('/admin/settings')).status, 403);
  assert.equal((await boss.post('/admin/settings', { second_review: 'yes' })).status, 303);

  const id = (await writer.post('/admin/posts/new', fields)).to.match(/posts\/(\d+)/)[1], path = `/admin/posts/${id}`;
  const act = async (who, action, extra) => who.post(path, { ...fields, ...extra, rev: (await state(id)).rev, action });
  assert.equal((await act(writer, 'publish')).status, 400, 'writers cannot publish');
  assert.equal((await act(boss, 'publish')).status, 400, 'needs review');
  await act(writer, 'send');
  assert.equal((await act(writer, 'approve')).status, 400);
  assert.equal((await act(boss, 'approve', { body: 'changed by boss' })).status, 400, 'cannot approve own change');
  assert.equal((await act(boss, 'approve', { source: '' })).status, 400);
  await act(boss, 'approve');
  assert.equal((await state(id)).status, 'approved');
  await act(boss, 'publish');
  assert.match((await visitor.req('/posts/new-post')).text, /Hello <strong>there/);

  await act(writer, 'save', { body: 'Second version' });
  assert.equal((await state(id)).status, 'draft');
  assert.doesNotMatch((await visitor.req('/posts/new-post')).text, /Second version/, 'live text waits for approval');
  assert.equal((await writer.post(path, { ...fields, rev: 1, action: 'save' })).status, 409, 'no silent overwrite');
  assert.equal((await writer.post(`${path}/delete`, {})).status, 403);
  await boss.post(`${path}/unpublish`, {});
  assert.equal((await visitor.req('/posts/new-post')).status, 404);
});

test('one person can publish when second review is off', async () => {
  await boss.post('/admin/settings', { whatsapp: '+254 712 345 678', email: '' });
  assert.match((await visitor.req('/')).text, /wa\.me\/254712345678/);
  const id = (await boss.post('/admin/posts/new', { ...fields, title: 'Solo', source: '' })).to.match(/posts\/(\d+)/)[1];
  assert.equal((await boss.post(`/admin/posts/${id}`, { ...fields, title: 'Solo', source: '', rev: 1, action: 'publish' })).status, 400, 'source needed');
  await boss.post(`/admin/posts/${id}`, { ...fields, title: 'Solo', rev: 1, action: 'publish' });
  assert.equal((await visitor.req('/posts/solo')).status, 200);
});

test('only real images are stored', async () => {
  const csrf = (await boss.req('/admin')).text.match(/name="_csrf" value="([^"]+)"/)[1];
  const send = (body) => fetch(`${base}/admin/media`, { method: 'POST', headers: { cookie: boss.cookie, 'x-csrf': csrf, 'content-type': 'image/png' }, body });
  assert.equal((await send('<svg onload=alert(1)>')).status, 400);
  const ok = await send(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]));
  assert.equal(ok.status, 200);
  assert.equal((await fetch(base + (await ok.json()).url)).headers.get('content-type'), 'image/png');
});

test('clearing samples keeps what people wrote', async () => {
  const p = await one("SELECT * FROM posts WHERE slug = 'what-is-a-village-cluster'");
  await boss.post(`/admin/posts/${p.id}`, { ...p, live: '', body: 'Rewritten by us', rev: p.rev, action: 'save' });
  await clearSamples();
  const { n } = await one("SELECT count(*)::int AS n FROM posts WHERE edited_name = 'Sample post'");
  assert.equal(n, 0);
  assert.equal((await one('SELECT body FROM posts WHERE id = $1', p.id)).body, 'Rewritten by us');
  assert.equal((await visitor.req('/')).status, 200);
});

test('signing out ends the session', async () => {
  const old = boss.cookie;
  await boss.post('/admin/logout', {});
  boss.cookie = old;
  assert.equal((await boss.req('/admin')).to, '/admin/login');
});
