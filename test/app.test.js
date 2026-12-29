import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.NOTIFY_EMAIL = 'owner@x.co';
const { connect, disconnect, one, clearSamples } = await import('../src/db.js');
const { seed } = await import('./samples.js');
const { createApp } = await import('../src/app.js');
const { render } = await import('../src/markdown.js');
const { num } = await import('../src/blocks.js');

let server, base;
before(async () => {
  await connect({ memory: true });
  await seed();
  await new Promise((r) => { server = createApp().listen(0, r); });
  base = `http://localhost:${server.address().port}`;
});
after(async () => { server.close(); await disconnect(); });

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
  assert.match(post.text, /<progress [^>]*value="26" max="30"/);
  assert.match(post.text, /Published by Team Makueni/);
  assert.doesNotMatch((await visitor.req('/?topic=Health')).text.split('id="posts"')[1], /Who gets the money/);
  assert.equal((await visitor.req('/posts/why-do-boreholes-stop-working')).status, 404);
  for (const p of ['/about', '/privacy', '/healthz', '/robots.txt', '/sitemap.xml']) assert.equal((await visitor.req(p)).status, 200, p);
});

test('every topic can be opened, even with no posts in it', async () => {
  for (const t of ['Polls', 'Track record', 'Biography', 'News']) {
    const page = await visitor.req(`/?${new URLSearchParams({ topic: t })}`);
    assert.match(page.text, new RegExp(`aria-current="true">${t}<`));
    assert.match(page.text, new RegExp(`Nothing under ${t} yet`));
  }
});

test('unsafe content is cleaned', () => {
  const out = render('<script>x</script><img src=x onerror=alert(1)> [a](javascript:alert(1)) <a href="JaVaScRiPt:1">b</a>');
  assert.doesNotMatch(out, /<script|onerror|href="javascript/i);
  assert.match(render('```chart\nT<b>\nA<i>: 5/10\n```'), /T&lt;b&gt;[\s\S]*A&lt;i&gt;/);
  for (const k of ['table', 'chart bar', 'chart column', 'chart line', 'chart pie']) {
    const made = render('```' + k + '\nT"<b>\n| <img src=x onerror=1> | N"<b> |\n| <script>"x | 5 |\n| b | 6 |\n```');
    assert.doesNotMatch(made, /<script|<img|<b>|""|undefined|NaN/, k);
    assert.match(made, /&lt;script&gt;&quot;x/, k);
  }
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
  assert.equal((await one('SELECT count(*)::int AS n FROM subscribers')).n, 1);
  assert.equal((await one("SELECT value FROM settings WHERE key = 'notify_email'")).value, 'owner@x.co');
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

test('tables and charts say what they mean', () => {
  const values = { '1,200': 1200, 'KSh 1.5M': 1500000, '45%': 45, '26/30': 26, '(300)': -300, '-4': -4, '−2': -2, 'Ward 5': null, '12-15': null, '': null };
  for (const [text, want] of Object.entries(values)) assert.equal(num(text)?.value ?? null, want, text);
  const make = (kind, rows) => render('```chart ' + kind + '\nT\n' + rows.map((r) => `| ${r.join(' | ')} |`).join('\n') + '\n```', { preview: true });
  assert.match(make('pie', [['A', 'B'], ['x', '40%'], ['y', '30%']]), /add up to 70%[\s\S]*/);
  assert.match(make('pie', [['A', 'B'], ['x', '1'], ['y', '3']]), /<strong>75%/);
  assert.match(make('bar', [['A', 'B'], ['x', '-1'], ['y', '3']]), /below zero/);
  assert.match(make('column', [['A', '2022', '2023'], ['x', '1', '4'], ['y', '3', '2']]), /class="key"[\s\S]*2022[\s\S]*<svg/);
  assert.match(make('line', [['A', 'B'], ['x', 'words'], ['y', 'more']]), /needs names/);
  assert.match(render('```table\n| A | B |\n| a \\| b | 1 |\n```'), /a \| b/);
});

test('a shared link shows the first photo, and readers can download only what is published', async () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const body = `Words\n\n![The dam](/media/${id})\n\n![Second](/media/x)\n\n\`\`\`table\nPumps\n| Ward | Working | Phone |\n| Nguu | 1,200 | 0712 |\nDownload: yes\n\`\`\`\n\n\`\`\`table\n| Ward |\n| Private |\n\`\`\``;
  const made = (await boss.post('/admin/posts/new', { ...fields, title: 'With photo', body })).to.match(/posts\/(\d+)/)[1];
  assert.equal((await visitor.req('/posts/with-photo/sheet/1.xlsx')).status, 404, 'nothing before it is published');
  await boss.post(`/admin/posts/${made}`, { ...fields, title: 'With photo', body, rev: 1, action: 'publish' });
  const page = (await visitor.req('/posts/with-photo')).text;
  assert.match(page, new RegExp(`property="og:image" content="http[^"]+/media/${id}"`));
  assert.match(page, /og:image:alt" content="The dam"/);
  assert.match(page, /href="\/posts\/with-photo\/sheet\/1\.xlsx"/);
  const file = await visitor.req('/posts/with-photo/sheet/1.xlsx');
  assert.equal(file.status, 200);
  assert.match(file.text, /^PK[\s\S]*<v>1200<\/v>[\s\S]*0712/);
  assert.equal((await visitor.req('/posts/with-photo/sheet/2.xlsx')).status, 404, 'only when the writer allows it');
  assert.match((await visitor.req('/')).text, /og:image" content="http[^"]+share\.png/);
  assert.equal((await visitor.req('/admin/look', { a: 1 })).to, '/admin/login');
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
