import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../app/entry/src/main/ets/model/OfficialThreadsReader.ets', import.meta.url), 'utf8');
const model = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source
  .replace("import { http } from '@kit.NetworkKit';", 'const http = new Proxy({}, { get: (_, key) => globalThis.officialReaderHttp[key] });')
  .replace(/^import type[^;]+;\r?\n/gm, '')))}`);
const post = { id: '1234567890123456789012345678901234567890', username: 'alice', text: '公开正文',
  permalink: 'https://www.threads.com/@alice/post/Abc123', timestamp: '', mediaType: 'TEXT_POST', source: 'threads-public-web' };
const page = (patch = {}) => ({ source: 'threads-public-web', scope: 'profile', posts: [post], nextCursor: '', pagination: 'unverified', error: '', ...patch });
let payload;
let status;
let requests;
let destroyed;
const reset = (value, code = 200) => {
  payload = value; status = code; requests = []; destroyed = 0;
  globalThis.officialReaderHttp = {
    RequestMethod: { GET: 'GET' }, HttpDataType: { STRING: 'STRING' },
    createHttp: () => ({ async request(url, options) {
      requests.push({ url, options });
      return { responseCode: status, result: typeof payload === 'string' ? payload : JSON.stringify(payload) };
    }, destroy() { destroyed++; } })
  };
};

test('actual official model uses fixed origin, no cache/proxy/redirect and preserves long IDs as strings', async () => {
  reset(page());
  assert.equal((await model.requestOfficialProfile(' @Alice ')).posts[0].id, post.id);
  assert.equal(requests[0].url, 'http://127.0.0.1:18951/v1/official/profile?username=Alice');
  const options = requests[0].options;
  assert.deepEqual([options.method, options.usingProxy, options.usingCache, options.maxRedirects, options.maxLimit,
    options.connectTimeout, options.readTimeout, options.header['Cache-Control']], ['GET', false, false, 0, 262144, 3000, 60000, 'no-store']);
  assert.equal(destroyed, 1);
  await model.requestOfficialProfile('alice\nnot-valid');
  await model.requestOfficialPost('alice', 'code?query');
  assert.equal(requests.length, 1);
});

test('actual profile decoding validates source/scope/cursor and drops untrusted/mismatched rows and duplicates', async () => {
  for (const patch of [{ source: 'mastodon.social' }, { scope: 'post' }, { nextCursor: 'unverified-page' }, { error: 'upstream' }]) {
    reset(page(patch));
    assert.notEqual((await model.requestOfficialProfile('alice')).error, '');
  }
  reset(page({ posts: [post, post, { ...post, id: 123 }, { ...post, source: 'mastodon.social' },
    { ...post, id: 'other', permalink: post.permalink + '?tracking=x' }, { ...post, username: 'bob' }, null] }));
  const result = await model.requestOfficialProfile('alice');
  assert.deepEqual(result.posts, [post]);
  assert.equal(result.pagination, 'unverified');
});

test('actual official details strictly match shortcode, only accept named replies, remove duplicate/root IDs', async () => {
  const reply = { ...post, id: '76543210987654321098', username: 'bob', permalink: 'https://www.threads.com/@bob/post/Reply' };
  const detail = { source: 'threads-public-web', scope: 'post', post, replies: [post, reply, reply, null], nextCursor: '', pagination: 'login_required', error: '' };
  reset(detail);
  const result = await model.requestOfficialPost('alice', 'Abc123');
  assert.equal(result.post.id, post.id);
  assert.deepEqual(result.replies, [reply]);
  assert.equal(result.pagination, 'login_required');
  assert.equal(requests[0].url, 'http://127.0.0.1:18951/v1/official/post?username=alice&code=Abc123');
  reset(detail);
  assert.notEqual((await model.requestOfficialPost('alice', 'Abc')).error, '');
  reset({ ...detail, recommended: [reply], replies: [] });
  assert.deepEqual((await model.requestOfficialPost('alice', 'Abc123')).replies, []);
});

test('actual model handles login/rate limit/oversize and malformed responses', async () => {
  reset({ error: 'login_required' }, 401);
  assert.match((await model.requestOfficialProfile('alice')).error, /正常登录/);
  reset({ error: 'permission' }, 403);
  assert.match((await model.requestOfficialProfile('alice')).error, /中转拒绝/);
  reset({ error: 'rate_limited' }, 429);
  assert.match((await model.requestOfficialProfile('alice')).error, /频繁/);
  reset('x'.repeat(262145));
  assert.notEqual((await model.requestOfficialProfile('alice')).error, '');
  reset('{');
  assert.notEqual((await model.requestOfficialProfile('alice')).error, '');
  delete globalThis.officialReaderHttp;
});

const paneSource = readFileSync(new URL('../../app/entry/src/main/ets/components/ThreadsPublicPane.ets', import.meta.url), 'utf8');
function makePane(requestOfficialPost) {
  const methods = paneSource.slice(0, paneSource.indexOf('  @Builder'))
    .replace(/^import\s+[^;]+;\r?\n/gm, '').replace(/^@Component\r?\n/m, '')
    .replace('export struct ThreadsPublicPane', 'class ThreadsPublicPane').replace(/@State /g, '');
  return new (runInNewContext(stripTypeScriptTypes(`${methods}\n}\nThreadsPublicPane;`), {
    requestOfficialPost, SearchController: class { stopEditing() {} }
  }))();
}

test('actual native pane drops stale official details after back/source reset and keeps federated callback separate', async () => {
  const pending = [];
  const pane = makePane(() => new Promise(resolve => pending.push(resolve)));
  pane.official = true;
  const first = pane.openOfficialPost(post);
  pane.closeOfficialDetail();
  const second = pane.openOfficialPost({ ...post, id: 'second' });
  pending[0]({ post, replies: [post], pagination: 'login_required', error: '' });
  await first;
  assert.equal(pane.officialBusy, true);
  assert.equal(pane.officialReplies.length, 0);
  pending[1]({ post: { ...post, id: 'second' }, replies: [], pagination: 'end', error: '' });
  await second;
  assert.equal(pane.officialBusy, false);
  assert.equal(pane.officialPost.id, 'second');
  assert.match(paneSource, /if \(this\.official\) \{ this\.openOfficialPost\(post\); \} else \{ this\.onOpen\(post, this\.relay\); \}/);
  assert.match(paneSource, /查看更多回复需要正常登录/);
});
