import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new globalThis.URL('../../app/entry/src/main/ets/model/ThreadsFederation.ets', import.meta.url), 'utf8');
const script = stripTypeScriptTypes(source).replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '') +
  '\n({ requestDirectThreadsPosts, requestDirectThreadsDiscussion });';
const ORIGIN = 'https://mastodon.social';
const ID = '117679513617812577';
const OLDER = '117678796303962427';
const AUTHOR = { id: '112674614981069153', username: 'threads', acct: 'threads@threads.net',
  uri: 'https://threads.net/ap/users/17841459227751075/' };
const LOOKUP = `${ORIGIN}/api/v1/accounts/lookup?acct=threads%40threads.net`;
const PATH = `${ORIGIN}/api/v1/accounts/${AUTHOR.id}/statuses`;
const STATUSES = `${PATH}?limit=20&exclude_reblogs=true`;
const ROOT = `${ORIGIN}/api/v1/statuses/${ID}`;
const CDN = 'https://files.mastodon.social/cache/media_attachments/files/117/672/309/298/591/954';
const URL = `${CDN}/original/61472ea7818694e1.jpg`;
const PREVIEW = `${CDN}/small/61472ea7818694e1.jpg`;
const STATUS = { id: ID, account: AUTHOR, visibility: 'public', reblog: null,
  uri: `${AUTHOR.uri}post/18107925476367871/`, url: 'https://www.threads.com/@threads/post/DgLnG0QpfcU',
  created_at: '2026-11-29T08:30:00.000Z', content: '<p class="x">Hello &amp; 你好<br/>there&#x1f44b;<a title="x > y" href="javascript:bad"> link</a></p>' +
    '<!-- hidden --><script>hidden</script><p>Next &lt;3 &#10;line</p>' };
const POST = { id: ID, username: 'threads', text: 'Hello & 你好\nthere👋 link\n\nNext <3\nline',
  permalink: STATUS.url, timestamp: STATUS.created_at, mediaType: 'TEXT_POST', media: [] };
const REPLY_ACCOUNT = { id: '113602085499509374', acct: 'thetyecoopershow@threads.net', username: 'thetyecoopershow',
  uri: 'https://threads.net/ap/users/17841401791622998/' };
const REPLY = { ...STATUS, id: '117681038255341343', account: REPLY_ACCOUNT, in_reply_to_id: ID,
  uri: `${REPLY_ACCOUNT.uri}post/18105465959563194/`, url: 'https://www.threads.com/@thetyecoopershow/post/DgMTexDAIDN' };

function json(value, link = '') {
  return { result: JSON.stringify(value), responseCode: 200, header: { link } };
}

function next(id, path = PATH) {
  return `<${path}?exclude_reblogs=true&limit=20&max_id=${id}>; rel="next", <${STATUSES}&min_id=${ID}>; rel="prev"`;
}

function vm(handler, overrides = {}) {
  const requests = [], closed = [];
  const requestsOptions = [];
  const environment = {
    http: { RequestMethod: { GET: 'GET' }, HttpDataType: { STRING: 'STRING' },
      createHttp: () => ({ async request(url, options) {
        requests.push(url);
        requestsOptions.push({ ...options, header: { ...options.header } });
        this.url = url;
        return handler(url, options);
      }, destroy() { closed.push(this.url); } }) },
    Date: { now: () => 0, parse: Date.parse }, setTimeout, clearTimeout, ...overrides
  };
  return { model: runInNewContext(script, environment), requests, closed, requestsOptions };
}

const copy = value => JSON.parse(JSON.stringify(value));

function profile(responses, account = AUTHOR, overrides) {
  return vm(url => url === LOOKUP ? json(account) : responses(url), overrides);
}

function context(result, root = STATUS) {
  return vm(url => url === ROOT ? json(root) : typeof result === 'function' ? result() : json(result));
}

test('production profile uses only fixed credential-free GET endpoints and projects actual HTML as text', async () => {
  const { model, requests, closed, requestsOptions } = profile(() => json([STATUS], next(ID)));
  const page = copy(await model.requestDirectThreadsPosts(' @Threads ', ''));
  assert.deepEqual(page, { posts: [POST], nextCursor: ID, error: '' });
  assert.deepEqual(requests, [LOOKUP, STATUSES]);
  assert.deepEqual(closed, requests);
  for (const options of requestsOptions) {
    assert.deepEqual(options, { method: 'GET', header: { Accept: 'application/json' }, usingProxy: false,
      usingCache: false, expectDataType: 'STRING', maxRedirects: 0, maxLimit: 262144,
      connectTimeout: 3000, readTimeout: 8000 });
  }
});

test('invalid queries or IDs never issue a request and a mismatched lookup stops before statuses', async () => {
  const rejected = vm(() => assert.fail('invalid input made a request'));
  for (const handle of ['Threads@threads.net', 'Threads/', '@@threads', '中文昵称', '']) {
    assert.match((await rejected.model.requestDirectThreadsPosts(handle, '')).error, /用户名/);
  }
  for (const id of ['0', '01', '123\n', '1/2', '1&limit=100', '1'.repeat(21)]) {
    assert.notEqual((await rejected.model.requestDirectThreadsPosts('threads', id)).error, '');
    assert.notEqual((await rejected.model.requestDirectThreadsDiscussion(id)).error, '');
  }
  assert.deepEqual(rejected.requests, []);
  for (const account of [null, { ...AUTHOR, id: '1/2' }, { ...AUTHOR, username: 'other' },
    { ...AUTHOR, acct: 'threads@mastodon.social' }, { ...AUTHOR, uri: 'https://threads.net.evil.test/ap/users/threads/' },
    { ...AUTHOR, uri: 'https://threads.net/ap/users/other/' }]) {
    const fixture = profile(() => assert.fail('unverified account made a statuses request'), account);
    assert.match((await fixture.model.requestDirectThreadsPosts('threads', '')).error, /格式/);
    assert.deepEqual(fixture.requests, [LOOKUP]);
  }
});

test('profile drops mismatched, boosted, nonpublic and unsafe statuses; follows only bounded numeric cursors', async () => {
  const older = { ...STATUS, id: OLDER };
  const badRows = [null, { ...older, visibility: 'unlisted' }, { ...older, visibility: 'private' },
    { ...older, reblog: {} }, { ...older, account: { ...AUTHOR, id: '123' } },
    { ...older, account: { ...AUTHOR, username: 'someone', acct: 'someone@threads.net' },
      url: older.url.replace('/@threads/', '/@someone/') },
    { ...older, uri: older.uri.replace('17841459227751075', '17841459227751076') },
    { ...older, url: older.url.replace('/@threads/', '/@someone/') },
    { ...older, url: older.url.replace('threads.com', 'threads.com.evil.test') },
    { ...older, url: older.url.replace('threads.com', 'threads.com:443') },
    { ...older, url: `${older.url}\n` }, { ...older, url: `${older.url}?track=1` }];
  const page = profile(() => json([...badRows, STATUS, older, older], next(OLDER)));
  assert.deepEqual(copy(await page.model.requestDirectThreadsPosts('threads', ID)), {
    posts: [{ ...POST, id: OLDER }], nextCursor: OLDER, error: ''
  });
  assert.deepEqual(page.requests, [LOOKUP, `${STATUSES}&max_id=${ID}`]);
  for (const link of [next(OLDER, 'https://example.com/x'), next(OLDER, PATH + '/other'), next(ID),
    `<${PATH}?max_id=${OLDER}&max_id=${OLDER}>; rel="next"`, `<${PATH}?max_id=${OLDER}#fragment>; rel="next"`]) {
    const { model } = profile(() => json([older], link));
    assert.equal((await model.requestDirectThreadsPosts('threads', ID)).nextCursor, '');
  }
});

test('media is a bounded display projection of CDN media only; remote URLs are never requested', async () => {
  const media = [
    { type: 'image', url: URL, preview_url: PREVIEW, remote_url: 'https://scontent.cdninstagram.com/image.jpg', description: 'alt &amp; text' },
    { type: 'gifv', url: URL.replace('.jpg', '.mp4'), preview_url: PREVIEW, description: 'v'.repeat(500) },
    { type: 'image', url: URL.replace('files.mastodon.social', 'files.mastodon.social.evil.test'), preview_url: `${PREVIEW}?next=x` },
    { type: 'image', url: URL.replace('https://', 'https://who@'), preview_url: PREVIEW.replace('/small/', '/original/') },
    { type: 'audio', url: URL.replace('.jpg', '.mp3') },
  ];
  const { model, requests } = profile(() => json([{ ...STATUS, media_attachments: media }]));
  const row = copy((await model.requestDirectThreadsPosts('threads', '')).posts[0]);
  assert.equal(row.mediaType, 'CAROUSEL_ALBUM');
  assert.deepEqual(row.media, [
    { kind: 'image', url: URL, preview: PREVIEW, description: 'alt & text' },
    { kind: 'video', url: URL.replace('.jpg', '.mp4'), preview: PREVIEW, description: 'v'.repeat(400) }
  ]);
  assert.deepEqual(requests, [LOOKUP, STATUSES]);
});

test('discussion verifies the public root and returns only de-duplicated public Threads descendants', async () => {
  const replies = [REPLY, REPLY, STATUS, null, { ...REPLY, id: '35', visibility: 'unlisted' },
    { ...REPLY, id: '36', visibility: 'direct' }, { ...REPLY, id: '37', reblog: {} },
    { ...REPLY, id: '38', uri: REPLY.uri.replace('threads.net', 'mastodon.social') },
    { ...REPLY, id: '39', uri: REPLY.uri.replace(REPLY.account.uri, AUTHOR.uri) },
    { ...REPLY, id: '40', url: REPLY.url.replace('/@thetyecoopershow/', '/@other/') },
    { ...REPLY, id: '41', account: { ...REPLY_ACCOUNT, acct: 'thetyecoopershow@mastodon.social' } }];
  const ancestor = { ...STATUS, id: OLDER };
  const { model, requests, closed } = context({ ancestors: [ancestor], descendants: replies });
  assert.deepEqual(copy(await model.requestDirectThreadsDiscussion(ID)), {
    posts: [{ ...POST, id: REPLY.id, username: REPLY_ACCOUNT.username, permalink: REPLY.url }], error: ''
  });
  assert.deepEqual(requests, [ROOT, `${ROOT}/context`]);
  assert.deepEqual(closed, requests);
  const empty = context({ ancestors: [ancestor], descendants: [] }, { ...STATUS, replies_count: 12 });
  assert.deepEqual(copy(await empty.model.requestDirectThreadsDiscussion(ID)), { posts: [], error: '' });
  for (const status of [{ ...STATUS, id: OLDER }, { ...STATUS, visibility: 'private' }, { ...STATUS, url: 'https://example.com' }]) {
    const fixture = context(() => assert.fail('unverified root made a context request'), status);
    assert.match((await fixture.model.requestDirectThreadsDiscussion(ID)).error, /验证/);
    assert.deepEqual(fixture.requests, [ROOT]);
  }
  const bounded = context({ descendants: Array.from({ length: 26 }, (_, i) => ({ ...REPLY, id: String(i + 1) })) });
  assert.equal((await bounded.model.requestDirectThreadsDiscussion(ID)).posts.length, 25);
});

test('rejects redirects, oversize and malformed payloads; reports actionable upstream failures', async () => {
  for (const [response, message] of [
    [{ responseCode: 302, result: '', header: { location: 'https://example.com' } }, /未取得/],
    [{ responseCode: 404, result: '{}' }, /未找到/], [{ responseCode: 429, result: '{}' }, /频繁/],
    [{ responseCode: 200, result: ' '.repeat(262145) }, /格式/],
    [{ responseCode: 200, result: 'not JSON' }, /格式/],
    [{ responseCode: 200, result: {} }, /格式/], [json(Array(21).fill(STATUS)), /格式/]
  ]) {
    const { model, requests, closed } = profile(() => response);
    const result = await model.requestDirectThreadsPosts('threads', '');
    assert.match(result.error, message);
    assert.deepEqual(requests, [LOOKUP, STATUSES]);
    assert.deepEqual(closed, requests);
  }
  const offline = vm(() => { throw new Error('connection refused'); });
  assert.match((await offline.model.requestDirectThreadsPosts('threads', '')).error, /无法连接/);
  assert.deepEqual(offline.closed, [LOOKUP]);
  const invalid = context({ descendants: {} });
  assert.match((await invalid.model.requestDirectThreadsDiscussion(ID)).error, /格式/);
});

test('uses a single deadline and destroys a stalled transport even if it ignores timeout options', async () => {
  let now = 0, scheduled;
  const { model, requests, closed, requestsOptions } = vm(url => {
    if (url === LOOKUP) { now = 7000; return json(AUTHOR); }
    return new Promise(() => {});
  }, { Date: { now: () => now, parse: Date.parse }, setTimeout(callback) { scheduled = callback; return 1; }, clearTimeout() {} });
  const result = model.requestDirectThreadsPosts('threads', '');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, [LOOKUP, STATUSES]);
  assert.deepEqual(requestsOptions.map(options => [options.connectTimeout, options.readTimeout]), [[3000, 8000], [1000, 1000]]);
  scheduled();
  assert.match((await result).error, /超时/);
  assert.deepEqual(closed, requests);
});
