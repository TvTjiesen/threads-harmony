import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { request } from 'node:http';
import { Writable } from 'node:stream';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { projectAccountFeedResponse, projectAccountProfilePage, extractOfficialAccountFeedInBrowser,
  extractOfficialAccountProfilePageInBrowser } from './official-account-feed.mjs';
import { createOfficialBrowserClient } from './official-browser-client.mjs';
import { projectAccountFeedPage, projectAccountProfilePostsPage, startOfficialRelay } from './official-dev-relay.mjs';

const SOURCE = 'threads-account-web';
const IMAGE = 'https://scontent.cdninstagram.com/photo.jpg';
const POSTER = 'https://scontent.fbcdn.net/poster.webp';
const VIDEO = 'https://video.cdninstagram.com/clip.mp4';
const rawPost = (patch = {}) => ({ pk: '900719925474099312345', id: '900719925474099312345_42',
  code: 'Ab_12', user: { username: 'author' }, caption: { text: '首页正文 😀' }, taken_at: 1700000000,
  media_type: 1, ...patch });
const response = (posts = [rawPost()], pageInfo = { has_next_page: true, end_cursor: 'after_1==' }, paginationSource = 'feed_source') => ({
  data: { feedData: {
    edges: posts.map(post => ({ node: { text_post_app_thread: { thread_items: [{ post }] } } })),
    page_info: pageInfo, pagination_source: paginationSource
  } }
});
const profileResponse = (posts = [rawPost()], pageInfo = { has_next_page: true, end_cursor: 'profile_after_1==' }) => ({
  data: { mediaData: { edges: posts.map(post => ({ node: { thread_items: [{ post }] } })), page_info: pageInfo } }
});
const accountPage = (variant = 'for_you', payload = response()) => ({ ...projectAccountFeedResponse(payload), variant });
const errorIs = code => error => error?.name === 'Error' && error.message === code;
const plain = value => JSON.parse(JSON.stringify(value));
const bbox = data => ({ require: [['RelayPrefetchedStreamCache', null, [{ __bbox: { result: { data } } }]]] });

function browser(input = { variant: 'for_you' }, options = {}) {
  const calls = [];
  const scripts = (options.scripts ?? []).map(value => ({ textContent: typeof value === 'string' ? value : JSON.stringify(value) }));
  const document = {
    body: { innerText: options.text ?? 'Log in' },
    querySelectorAll(selector) {
      if (selector === '[role="dialog"], dialog') return options.dialogs ?? [];
      if (selector === 'script[type="application/json"]') return scripts;
      if (selector === 'script:not([src])') return options.inlineScripts ?? scripts;
      throw new Error('unexpected selector');
    }
  };
  Object.defineProperty(document, 'cookie', { get() { throw new Error('forbidden cookie access'); } });
  const context = { input, URL, URLSearchParams, document,
    location: { href: options.url ?? 'https://www.threads.com/' },
    localStorage: new Proxy({}, { get() { throw new Error('forbidden storage access'); } }),
    async fetch(url, init) {
      calls.push({ url, init });
      if (options.fetch) return options.fetch(url, init, { scripts, document, context });
      return { status: 200, ok: true, text: async () => typeof options.payload === 'string' ? options.payload : JSON.stringify(options.payload ?? response()) };
    }
  };
  if (options.require) context.require = options.require;
  return { calls, scripts, context, result: runInNewContext(`(${extractOfficialAccountFeedInBrowser.toString()})(input)`, context, { timeout: 5000 }) };
}

test('BarcelonaFeedDirectQuery uses the HAR first-page contract for for_you and following', async () => {
  for (const variant of ['for_you', 'following']) {
    const fixture = browser({ variant });
    const page = plain(await fixture.result);
    assert.deepEqual(page, accountPage(variant));
    assert.equal(page.posts[0].id, '900719925474099312345');
    assert.equal(page.posts[0].timestamp, '2023-11-14T22:13:20.000Z');
    const [{ url, init }] = fixture.calls;
    assert.equal(url, '/api/graphql');
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
    assert.equal(init.body.get('fb_api_req_friendly_name'), 'BarcelonaFeedDirectQuery');
    assert.equal(init.headers['X-FB-Friendly-Name'], 'BarcelonaFeedDirectQuery');
    assert.equal(init.body.get('doc_id'), '29508963772104601');
    assert.deepEqual(JSON.parse(init.body.get('variables')), { data: { reason: 'cold_start_fetch' }, variant });
    assert.equal(page.nextCursor, 'after_1==');
    assert.equal(page.pagination, 'has_more');
  }
});

test('BarcelonaFeedPaginationDirectQuery forwards after and pagination_source and ends on has_next_page false', async () => {
  for (const variant of ['for_you', 'following']) {
    for (const paginationSource of [undefined, 'from_first_page']) {
      const payload = response([rawPost({ pk: '222' })], { has_next_page: false, end_cursor: 'unused' });
      const fixture = browser({ variant, cursor: 'after_1==', paginationSource }, { payload });
      const page = plain(await fixture.result);
      const { body, headers: initHeaders } = fixture.calls[0].init;
      assert.equal(body.get('fb_api_req_friendly_name'), 'BarcelonaFeedPaginationDirectQuery');
      assert.equal(initHeaders['X-FB-Friendly-Name'], 'BarcelonaFeedPaginationDirectQuery');
      assert.equal(body.get('doc_id'), '29904524279152900');
      assert.deepEqual(JSON.parse(body.get('variables')), { after: 'after_1==', before: null,
        data: { feed_view_info: '', pagination_source: paginationSource || '', reason: 'pagination', session_id: null },
        first: 10, last: null, variant });
      assert.deepEqual(page, accountPage(variant, payload));
      assert.equal(page.pagination, 'end');
      assert.equal(page.nextCursor, '');
    }
  }
});

test('projection accepts the anti-JSON prefix and NDJSON feed fragments, preserving IDs and deduplicating only feed posts', async () => {
  const first = response([rawPost(), rawPost()]);
  first.data.recommended_posts = { data: response([rawPost({ pk: '998' })]).data };
  const last = response([rawPost(), rawPost({ pk: undefined, id: '1234567890123456789012345678901234567890_42' })],
    { has_next_page: false, end_cursor: 'discard' }, 'last_source');
  const payload = 'for (;;);\n' + [JSON.stringify({ data: { unrelated: [] } }), JSON.stringify(first),
    'for (;;);' + JSON.stringify(last), JSON.stringify({ extensions: { is_final: true } })].join('\n');
  const projected = projectAccountFeedResponse(payload);
  assert.deepEqual(projected.posts.map(post => post.id), ['900719925474099312345', '1234567890123456789012345678901234567890']);
  assert.equal(projected.pagination, 'end');
  assert.equal(projected.paginationSource, 'last_source');
  assert.equal(projectAccountFeedResponse('for (;;);' + JSON.stringify(first)).posts.length, 1);
  assert.deepEqual(plain(await browser({ variant: 'following' }, { payload }).result), { ...projected, variant: 'following' });
});

test('projection caps posts, text and pagination metadata and rejects unsafe identities without rounding numeric IDs', async () => {
  const invalid = [rawPost({ pk: 9007199254740992, id: 9007199254740992 }), rawPost({ pk: '1\n', id: '1_2\n' }),
    rawPost({ code: '../bad' }), rawPost({ user: { username: 'author\n' } }), rawPost({ pk: '1'.repeat(41), id: null })];
  const posts = Array.from({ length: 30 }, (_, index) => rawPost({ pk: String(index + 1), caption: { text: '字'.repeat(4500) },
    taken_at: index === 0 ? 253402300799 : -1 }));
  const payload = response([...invalid, ...posts]);
  const projected = projectAccountFeedResponse(payload);
  assert.equal(projected.posts.length, 25);
  assert.equal(projected.posts[0].text.length, 4000);
  assert.equal(projected.posts[0].timestamp, '9999-12-31T23:59:59.000Z');
  assert.equal(projected.posts[1].timestamp, '');
  assert.equal(projectAccountFeedResponse(payload, { maxPosts: 2 }).posts.length, 2);
  assert.equal(projectAccountFeedResponse(payload, { maxPosts: 100 }).posts.length, 25);
  assert.throws(() => projectAccountFeedResponse(payload, { maxPosts: 1.5 }), errorIs('invalid_input'));
  assert.deepEqual(plain(await browser({ variant: 'following' }, { payload }).result), { ...projected, variant: 'following' });
});

test('nextCursor requires literal true and a nonempty string no longer than 512', async () => {
  const cases = [undefined, {}, { has_next_page: false, end_cursor: 'cursor' }, { has_next_page: 1, end_cursor: 'cursor' },
    { has_next_page: true, end_cursor: '' }, { has_next_page: true, end_cursor: 123 },
    { has_next_page: true, end_cursor: 'x'.repeat(513) }, { has_next_page: true, end_cursor: 'x'.repeat(512) }];
  for (const pageInfo of cases) {
    const payload = response([], pageInfo);
    payload.data.feedData.page_info = pageInfo;
    const projected = projectAccountFeedResponse(payload);
    assert.equal(projected.nextCursor, pageInfo?.end_cursor?.length === 512 ? pageInfo.end_cursor : '');
    assert.equal(projected.pagination, projected.nextCursor ? 'has_more' : 'end');
    assert.deepEqual(plain(await browser({ variant: 'following' }, { payload }).result), { ...projected, variant: 'following' });
  }
  assert.equal(projectAccountFeedResponse(response([], {}, 'x'.repeat(129))).paginationSource, '');
  assert.equal(projectAccountFeedResponse(response([], {}, 123)).paginationSource, '');
});

test('media projection permits only official HTTPS CDN media, four items and whitelisted fields', async () => {
  const badUrls = ['https://evil.example/a.jpg', 'http://scontent.cdninstagram.com/a.jpg',
    'https://fbcdn.net.evil.example/a.jpg', 'https://user:pass@scontent.fbcdn.net/a.jpg',
    'https://scontent.fbcdn.net:444/a.jpg', 'https://scontent.fbcdn.net/a.jpg\n'];
  const payload = response([
    rawPost({ pk: '1', user: { username: 'author', email: 'unrelated-email' },
      caption: { text: 'image', unrelated: 'unrelated-caption' },
      image_versions2: { candidates: [...badUrls.map(url => ({ url })), { url: IMAGE }] },
      accessibility_caption: '图'.repeat(400), unrelated: 'unrelated-post' }),
    rawPost({ pk: '2', video_versions: [{ url: VIDEO }], image_versions2: { candidates: [{ url: POSTER }] } }),
    rawPost({ pk: '3', carousel_media: Array.from({ length: 6 }, () => ({ image_versions2: { candidates: [{ url: IMAGE }] } })) }),
    rawPost({ pk: '4', image_versions2: { candidates: badUrls.map(url => ({ url })) } }), rawPost({ pk: '5' })
  ]);
  const projected = projectAccountFeedResponse(payload);
  assert.deepEqual(projected.posts.map(post => post.mediaType), ['image', 'video', 'carousel', 'image', 'text']);
  assert.deepEqual(projected.posts[0].media, [{ kind: 'image', url: IMAGE, preview: '', description: '图'.repeat(320) }]);
  assert.deepEqual(projected.posts[1].media, [{ kind: 'video', url: VIDEO, preview: POSTER, description: '' }]);
  assert.equal(projected.posts[2].media.length, 4);
  assert.equal('media' in projected.posts[3], false);
  assert.equal('media' in projected.posts[4], false);
  assert.doesNotMatch(JSON.stringify(projected), /unrelated|evil\.example|user:pass/);
  assert.deepEqual(plain(await browser({ variant: 'following' }, { payload }).result), { ...projected, variant: 'following' });
});

test('reposts unwrap an empty shell, retain a main caption or valid media, and ignore empty repost objects', async () => {
  const repost = rawPost({ pk: '101', user: { username: 'original' } });
  const shell = patch => rawPost({ caption: null, user: { username: 'r'.repeat(30) },
    text_post_app_info: { share_info: { reposted_post: repost } }, ...patch });
  const payload = response([shell(), shell({ pk: '2', caption: { text: '我的正文' } }),
    shell({ pk: '3', image_versions2: { candidates: [{ url: IMAGE }] } }),
    shell({ pk: '4', text_post_app_info: { share_info: { reposted_post: {} } } }),
    shell({ pk: '5', caption: { text: ' '.repeat(4000) + '主帖正文' } })]);
  const projected = projectAccountFeedResponse(payload);
  assert.deepEqual(projected.posts.map(post => post.id), ['101', '2', '3', '4', '5']);
  assert.equal(projected.posts[0].username, 'original');
  assert.equal(projected.posts[0].repostedBy, 'r'.repeat(30));
  assert.equal(projected.posts[1].text, '我的正文');
  assert.ok(projected.posts.slice(1).every(post => !('repostedBy' in post)));
  assert.deepEqual(plain(await browser({ variant: 'following' }, { payload }).result), { ...projected, variant: 'following' });
});

test('explicit GraphQL authentication errors throw login_required even after a valid feed fragment', async () => {
  for (const errors of [[{ message: 'Please log in' }], [{ message: 'login_required' }], [{ extensions: { code: 'UNAUTHENTICATED' } }],
    [{ code: 'not_logged_in' }], [{ summary: 'Login required' }]]) {
    const payload = 'for (;;);' + JSON.stringify(response()) + '\n' + JSON.stringify({ errors });
    assert.throws(() => projectAccountFeedResponse(payload), errorIs('login_required'));
    await assert.rejects(browser({ variant: 'following' }, { payload }).result, errorIs('login_required'));
  }
  for (const payload of [null, [], '{invalid', { data: { feedData: null } }, { data: { feedData: {} } }]) {
    assert.throws(() => projectAccountFeedResponse(payload), errorIs('upstream'));
  }
  assert.throws(() => projectAccountFeedResponse({ data: { recommended_posts: response().data } }), errorIs('unavailable'));
});

test('profile posts projection follows only mediaData edges and enforces cursor, cap, deduplication and authentication', () => {
  const payload = 'for (;;);' + JSON.stringify({ data: { unrelated: profileResponse([rawPost({ pk: '8' })]).data } }) + '\n' +
    JSON.stringify(profileResponse([rawPost(), rawPost(), rawPost({ pk: '222' })]));
  const page = projectAccountProfilePage(payload);
  assert.deepEqual(page.posts.map(post => post.id), ['900719925474099312345', '222']);
  assert.equal(page.source, SOURCE);
  assert.equal(page.scope, 'profile_posts');
  assert.equal(page.nextCursor, 'profile_after_1==');
  assert.equal(page.pagination, 'has_more');
  assert.equal(projectAccountProfilePage(profileResponse(Array.from({ length: 30 }, (_, index) => rawPost({ pk: String(index + 1) })))).posts.length, 25);
  assert.equal(projectAccountProfilePage(profileResponse(), { maxPosts: 2 }).posts.length, 1);
  assert.equal(projectAccountProfilePage(profileResponse([], { has_next_page: true, end_cursor: 'bad cursor' })).pagination, 'end');
  assert.throws(() => projectAccountProfilePage(profileResponse(), { maxPosts: 0 }), errorIs('invalid_input'));
  assert.throws(() => projectAccountProfilePage({ errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] }), errorIs('login_required'));
  assert.throws(() => projectAccountProfilePage({ data: { mediaData: null } }), errorIs('upstream'));
});

function profileBrowser(input = { userID: '123456789' }, options = {}) {
  const calls = [];
  const document = {
    body: { innerText: options.text ?? '' },
    querySelectorAll(selector) {
      if (selector === '[role="dialog"], dialog') return options.dialogs ?? [];
      throw new Error('unexpected selector');
    }
  };
  Object.defineProperty(document, 'cookie', { get() { throw new Error('forbidden cookie access'); } });
  const context = { input, URL, URLSearchParams, document,
    location: { href: options.url ?? 'https://www.threads.com/' },
    localStorage: new Proxy({}, { get() { throw new Error('forbidden storage access'); } }),
    async fetch(url, init) {
      calls.push({ url, init });
      if (options.fetch) return options.fetch(url, init);
      return { status: 200, ok: true, text: async () => JSON.stringify(options.payload ?? profileResponse()) };
    }
  };
  return { calls, context, result: runInNewContext(`(${extractOfficialAccountProfilePageInBrowser.toString()})(input)`, context, { timeout: 5000 }) };
}

test('profile browser extractor sends the exact same-origin HAR request without returning credentials', async () => {
  for (const cursor of ['', 'next+/=']) {
    const input = { userID: '1234567890123456789012345678901234567890', cursor };
    const fixture = profileBrowser(input);
    const page = plain(await fixture.result);
    const { url, init } = fixture.calls[0];
    assert.equal(url, '/api/graphql');
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['X-FB-Friendly-Name'], 'BarcelonaProfileThreadsTabRefetchableDirectQuery');
    assert.equal(init.body.get('fb_api_req_friendly_name'), 'BarcelonaProfileThreadsTabRefetchableDirectQuery');
    assert.equal(init.body.get('doc_id'), '29091664617122586');
    assert.deepEqual(JSON.parse(init.body.get('variables')), { after: cursor, before: null, first: 10, last: null, userID: input.userID });
    assert.deepEqual(page, projectAccountProfilePage(profileResponse()));
    assert.doesNotMatch(JSON.stringify(page), /cookie|token|fb_dtsg|lsd/);
  }
  for (const input of [null, {}, { userID: 'alice' }, { userID: '1'.repeat(41) }, { userID: '1\n' },
    { userID: '123', cursor: 'x'.repeat(513) }, { userID: '123', cursor: 'x y' }, { userID: '123', cursor: '\u0085' }]) {
    await assert.rejects(runInNewContext(`(${extractOfficialAccountProfilePageInBrowser.toString()})(input)`, { input }), errorIs('invalid_input'));
  }
});

test('profile browser extractor maps login walls, HTTP auth/rate limits and transport failures', async () => {
  await assert.rejects(profileBrowser({ userID: '123' }, { text: 'Log in to view profile posts' }).result, errorIs('login_required'));
  for (const [status, code] of [[401, 'login_required'], [403, 'login_required'], [429, 'rate_limited'], [500, 'upstream']]) {
    await assert.rejects(profileBrowser({ userID: '123' }, { fetch: async () => ({ status, ok: false }) }).result, errorIs(code));
  }
  await assert.rejects(profileBrowser({ userID: '123' }, { fetch: () => { throw new Error('private-network-detail'); } }).result, errorIs('network'));
  await assert.rejects(profileBrowser({ userID: '123' }, { fetch: async () => ({ status: 200, ok: true,
    text: async () => { throw new Error('private-response-detail'); } }) }).result, errorIs('network'));
  const foreign = profileBrowser({ userID: '123' }, { url: 'https://evil.example/' });
  await assert.rejects(foreign.result, errorIs('unavailable'));
  assert.equal(foreign.calls.length, 0);
});

test('serialized browser function validates input before needing a browser and has no module dependencies', async () => {
  assert.equal(typeof new Function(`return (${extractOfficialAccountFeedInBrowser.toString()});`)(), 'function');
  for (const input of [null, {}, { variant: 'popular' }, { variant: ['for_you'] }, { variant: 'for_you', cursor: null },
    { variant: 'for_you', cursor: 123 }, { variant: 'for_you', cursor: 'x'.repeat(513) },
    { variant: 'for_you', cursor: 'x\n' }, { variant: 'following', cursor: '\u007f' },
    { variant: 'following', paginationSource: false }, { variant: 'following', paginationSource: 'x'.repeat(129) }]) {
    await assert.rejects(runInNewContext(`(${extractOfficialAccountFeedInBrowser.toString()})(input)`, { input }), errorIs('invalid_input'));
  }
  await assert.rejects(runInNewContext(`(${extractOfficialAccountFeedInBrowser.toString()})(input)`, { input: { variant: 'for_you' } }), errorIs('unavailable'));
  assert.equal((await browser({ variant: 'following', cursor: 'x'.repeat(512), paginationSource: 'x'.repeat(128) }).result).scope, 'feed');
});

test('browser rejects foreign locations and login paths/dialogs before fetching or reading SSR', async () => {
  for (const url of ['http://www.threads.com/', 'https://threads.com/', 'https://www.threads.net/',
    'https://www.threads.com.evil.example/', 'https://user:pass@www.threads.com/', 'https://www.threads.com:444/']) {
    const fixture = browser({ variant: 'for_you' }, { url });
    await assert.rejects(fixture.result, errorIs('unavailable'));
    assert.equal(fixture.calls.length, 0);
  }
  for (const url of ['https://www.threads.com/login', 'https://www.threads.com/login/?next=%2F', 'https://www.threads.com/%6cogin']) {
    const fixture = browser({ variant: 'for_you' }, { url, scripts: [response()] });
    await assert.rejects(fixture.result, errorIs('login_required'));
    assert.equal(fixture.calls.length, 0);
  }
  const dialog = { innerText: '登录 Threads / Log in to Threads', getAttribute: () => null };
  await assert.rejects(browser({ variant: 'for_you' }, { dialogs: [dialog], scripts: [response()] }).result, errorIs('login_required'));
  assert.equal((await browser({ variant: 'for_you' }, { dialogs: [{ ...dialog, hidden: true }] }).result).posts.length, 1);
});

test('SSR only reads feedData through Relay envelopes for a for_you first page', async () => {
  const unrelated = { recommended_posts: { data: response([rawPost({ pk: '999' })]).data },
    unrelated: { data: response([rawPost({ pk: '998' })]).data } };
  const fixture = browser({ variant: 'for_you' }, { scripts: [unrelated, bbox(response().data)] });
  assert.deepEqual(plain(await fixture.result), accountPage());
  assert.equal(fixture.calls.length, 0);
  const following = browser({ variant: 'following' }, { scripts: [bbox(response([rawPost({ pk: '999' })]).data)] });
  assert.equal((await following.result).posts[0].id, rawPost().pk);
  assert.equal(following.calls.length, 1);
  const paginated = browser({ variant: 'for_you', cursor: 'after' }, { scripts: [response([rawPost({ pk: '999' })])] });
  assert.equal((await paginated.result).posts[0].id, rawPost().pk);
  assert.equal(paginated.calls.length, 1);
  const notFeed = browser({ variant: 'for_you' }, { scripts: [unrelated] });
  assert.equal((await notFeed.result).posts[0].id, rawPost().pk);
  assert.equal(notFeed.calls.length, 1);
});

test('SSR may appear after a missed first fetch, while a login wall without feedData fails', async () => {
  const fixture = browser({ variant: 'for_you' }, { fetch(_url, _init, { scripts }) {
    scripts.push({ textContent: JSON.stringify(bbox(response().data)) });
    throw new Error('synthetic transport failure');
  } });
  assert.deepEqual(plain(await fixture.result), accountPage());
  const wall = browser({ variant: 'for_you' }, { text: 'Log in to see your feed', payload: { data: {} } });
  await assert.rejects(wall.result, errorIs('login_required'));
  const emptySsrWall = browser({ variant: 'for_you' }, { text: 'Log in to see your posts',
    scripts: [response([], { has_next_page: false, end_cursor: '' })] });
  await assert.rejects(emptySsrWall.result, errorIs('login_required'));
  assert.equal(emptySsrWall.calls.length, 0);
  const emptyFallbackWall = browser({ variant: 'for_you' }, { text: 'Log in to see your posts', fetch(_url, _init, { scripts }) {
    scripts.push({ textContent: JSON.stringify(bbox(response([], { has_next_page: false, end_cursor: '' }).data)) });
    throw new Error('synthetic transport failure');
  } });
  await assert.rejects(emptyFallbackWall.result, errorIs('login_required'));
});

test('browser keeps form anti-forgery fields inside same-origin fetch and never returns them', async () => {
  const fixture = browser({ variant: 'following' }, { require(name) {
    return { token: name === 'DTSGInitialData' ? 'synthetic-form-field' : 'synthetic-lsd-field' };
  } });
  const page = plain(await fixture.result);
  const { body, headers } = fixture.calls[0].init;
  assert.equal(body.get('fb_dtsg'), 'synthetic-form-field');
  assert.equal(body.get('lsd'), 'synthetic-lsd-field');
  assert.equal(headers['X-FB-LSD'], 'synthetic-lsd-field');
  assert.doesNotMatch(JSON.stringify(page), /synthetic-|token|cookie|fb_dtsg|lsd/);
  const inline = browser({ variant: 'following' }, { inlineScripts: [
    { textContent: '{"__csrf":"synthetic-inline-form","lsd":"synthetic-inline-lsd"}' }
  ] });
  assert.deepEqual(plain(await inline.result), accountPage('following'));
  assert.equal(inline.calls[0].init.body.get('fb_dtsg'), 'synthetic-inline-form');
  assert.equal(inline.calls[0].init.headers['X-FB-LSD'], 'synthetic-inline-lsd');
});

test('HTTP authentication/rate limiting, network and malformed response errors stay fixed and sanitized', async () => {
  for (const [status, code] of [[401, 'login_required'], [403, 'login_required'], [429, 'rate_limited'], [500, 'upstream']]) {
    const fixture = browser({ variant: 'following' }, { scripts: [response()], fetch: async () => ({ status, ok: false }) });
    await assert.rejects(fixture.result, errorIs(code));
  }
  await assert.rejects(browser({ variant: 'following' }, { fetch: () => { throw new Error('synthetic-private-payload'); } }).result, errorIs('network'));
  await assert.rejects(browser({ variant: 'following' }, { payload: '{synthetic-private-payload' }).result, errorIs('upstream'));
  await assert.rejects(browser({ variant: 'following' }, { payload: { data: {} } }).result, errorIs('unavailable'));
  await assert.rejects(browser({ variant: 'following' }, { payload: { data: { feedData: null } } }).result, errorIs('login_required'));
  await assert.rejects(browser({ variant: 'following' }, { fetch: async () => ({ ok: true, status: 200,
    text: async () => { throw new Error('synthetic-private-payload'); } }) }).result, errorIs('network'));
});

const publicPage = { source: 'threads-public-web', scope: 'profile', posts: [], nextCursor: '', pagination: 'end', error: '' };
const route = '/v1/official/account/feed';
const profilePostsRoute = '/v1/official/account/profile-posts';
async function serverFor(t, client = { load: async () => publicPage }, options = {}) {
  const server = await startOfficialRelay({ client, port: 0, ...options });
  t.after(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; });
  return server;
}
function send(server, path = route + '?variant=for_you', options = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, agent: false, ...options }, res => {
      let raw = '';
      res.setEncoding('utf8'); res.on('data', chunk => { raw += chunk; }); res.on('error', reject);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(raw) }); } catch (error) { reject(error); }
      });
    });
    req.on('error', reject); req.end();
  });
}

test('account route rejects invalid, duplicate and unknown query fields and writes before either client method', async t => {
  let calls = 0;
  const server = await serverFor(t, { load: async () => { calls++; return publicPage; }, loadFeed: async () => { calls++; return accountPage(); } });
  for (const query of ['', '?variant=', '?variant=popular', '?variant=for_you&variant=following', '?variant=for_you&%76ariant=for_you',
    '?variant=for_you&cursor=' + 'a'.repeat(513), '?variant=for_you&cursor=a%20b', '?variant=for_you&cursor=a+b',
    '?variant=for_you&cursor=a%0Ab', '?variant=for_you&cursor=a%00b', '?variant=for_you&cursor=%7F', '?variant=for_you&cursor=%C2%85',
    '?variant=for_you&cursor=a&cursor=b', '?variant=for_you&paginationSource=' + 's'.repeat(129),
    '?variant=for_you&paginationSource=a&paginationSource=b', '?variant=for_you&cookie=value', '?variant=for_you&token=value',
    '?variant=for_you&cursor=%', '?variant=for_you?cursor=a', '?cursor=a']) {
    assert.equal((await send(server, route + query)).status, 400, query);
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const result = await send(server, route + '?variant=for_you', { method });
    assert.equal(result.status, 405);
    assert.equal(result.headers.allow, 'GET');
  }
  assert.equal(calls, 0);
});

test('clients implementing only load keep public routes working and get account feed 503', async t => {
  let calls = 0;
  const server = await serverFor(t, { load: async () => { calls++; return publicPage; } });
  const feed = await send(server);
  assert.equal(feed.status, 503);
  assert.deepEqual(feed.body, { error: 'unavailable' });
  assert.equal(calls, 0);
  const profilePosts = await send(server, profilePostsRoute + '?userID=123456789');
  assert.equal(profilePosts.status, 503);
  assert.deepEqual(profilePosts.body, { error: 'unavailable' });
  assert.equal(calls, 0);
  const profile = await send(server, '/v1/official/profile?username=threads');
  assert.equal(profile.status, 200);
  assert.deepEqual(profile.body, publicPage);
  assert.equal(calls, 1);
});

test('profile posts route strictly validates query parameters before calling the browser client', async t => {
  let calls = 0;
  const server = await serverFor(t, { load: async () => publicPage, loadProfilePage: async () => { calls++; return projectAccountProfilePage(profileResponse()); } });
  for (const query of ['', '?cursor=x', '?userID=', '?userID=alice', '?userID=' + '1'.repeat(41), '?userID=1%0A',
    '?userID=123&cursor=' + 'c'.repeat(513), '?userID=123&cursor=has%20space', '?userID=123&cursor=a%00b',
    '?userID=123&cursor=%C2%85', '?userID=123&cursor=a&cursor=b', '?userID=123&token=value',
    '?userID=123&%75serID=123', '?userID=123?cursor=x', '?userID=123&cursor=%']) {
    assert.equal((await send(server, profilePostsRoute + query)).status, 400, query);
  }
  assert.equal(calls, 0);
});

test('profile posts route forwards cursor and AbortSignal, validates the page projection and strips extra fields', async t => {
  const calls = [];
  const server = await serverFor(t, { load: async () => publicPage, loadProfilePage: async (input, { signal }) => {
    assert.ok(signal instanceof AbortSignal);
    calls.push(input);
    const page = projectAccountProfilePage(profileResponse([rawPost({ pk: input.cursor ? '222' : '111' })],
      input.cursor ? { has_next_page: false, end_cursor: '' } : { has_next_page: true, end_cursor: 'next+/=' }));
    return { ...page, private_field: 'synthetic-private-page', posts: page.posts.map(post => ({ ...post, private_field: 'synthetic-private-post' })) };
  } });
  const first = await send(server, profilePostsRoute + '?userID=12345678901234567890');
  assert.equal(first.status, 200);
  assert.equal(first.body.scope, 'profile_posts');
  assert.equal(first.body.source, SOURCE);
  assert.equal(first.body.nextCursor, 'next+/=');
  assert.equal(first.body.posts[0].id, '111');
  const next = await send(server, profilePostsRoute + '?userID=12345678901234567890&cursor=next%2B%2F%3D');
  assert.equal(next.status, 200);
  assert.equal(next.body.pagination, 'end');
  assert.equal(next.body.nextCursor, '');
  assert.equal(next.body.posts[0].id, '222');
  assert.doesNotMatch(JSON.stringify([first, next]), /private_field|synthetic-private/);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.deepEqual(calls, [
    { scope: 'profile_posts', userID: '12345678901234567890', cursor: '' },
    { scope: 'profile_posts', userID: '12345678901234567890', cursor: 'next+/=' }
  ]);
});

test('profile posts relay projection rejects malformed provenance, cursors, duplicate IDs and unsafe rows', () => {
  const page = projectAccountProfilePage(profileResponse());
  const input = { scope: 'profile_posts', userID: '123', cursor: '' };
  for (const patch of [{ source: 'threads-public-web' }, { scope: 'profile' }, { error: 'private' }, { pagination: 'unverified' },
    { nextCursor: 'x'.repeat(513) }, { nextCursor: 'a b' }, { pagination: 'end' }, { posts: Array(26).fill(page.posts[0]) },
    { posts: [page.posts[0], page.posts[0]] }, { posts: null }]) {
    assert.throws(() => projectAccountProfilePostsPage({ ...page, ...patch }, input), errorIs('upstream'));
  }
  assert.throws(() => projectAccountProfilePostsPage(page, { ...input, userID: 'bad' }), errorIs('upstream'));
  assert.throws(() => projectAccountProfilePostsPage({ ...page, posts: [{ ...page.posts[0], source: 'threads-public-web' }] }, input), errorIs('upstream'));
  const safe = projectAccountProfilePostsPage({ ...page, posts: [{ ...page.posts[0], unrelated: 'private',
    media: [{ kind: 'image', url: IMAGE, unrelated: 'private' }, { kind: 'image', url: 'https://evil.example/a.jpg' }] }] }, input);
  assert.equal(safe.posts[0].media.length, 1);
  assert.doesNotMatch(JSON.stringify(safe), /unrelated|private|evil\.example/);
});

test('account route forwards both variants, cursor, paginationSource and AbortSignal and strips extra response fields', async t => {
  const calls = [];
  const server = await serverFor(t, { load: async () => { throw new Error('wrong client method'); },
    loadFeed: async (input, { signal }) => {
      assert.ok(signal instanceof AbortSignal);
      calls.push(input);
      const payload = response([rawPost()], { has_next_page: !input.cursor, end_cursor: input.cursor ? 'unused' : 'after_1==' });
      const page = accountPage(input.variant, payload);
      return { ...page, private_field: 'synthetic-private-page', posts: page.posts.map(post => ({ ...post, private_field: 'synthetic-private-post' })) };
    } });
  for (const variant of ['for_you', 'following']) {
    const first = await send(server, route + '?variant=' + variant);
    assert.equal(first.status, 200);
    assert.equal(first.body.variant, variant);
    assert.equal(first.body.nextCursor, 'after_1==');
    assert.equal(first.body.pagination, 'has_more');
    const next = await send(server, route + '?variant=' + variant + '&cursor=' + encodeURIComponent(first.body.nextCursor) + '&paginationSource=' + first.body.paginationSource);
    assert.equal(next.status, 200);
    assert.equal(next.body.pagination, 'end');
    assert.equal(next.body.nextCursor, '');
    assert.doesNotMatch(JSON.stringify([first, next]), /private_field|synthetic-private/);
    assert.equal(first.headers['cache-control'], 'no-store');
  }
  assert.deepEqual(calls, ['for_you', 'following'].flatMap(variant => [
    { scope: 'feed', variant, cursor: '', paginationSource: '' },
    { scope: 'feed', variant, cursor: 'after_1==', paginationSource: 'feed_source' }
  ]));
  assert.equal((await send(server, route + '?variant=for_you&cursor=' + 'c'.repeat(512) + '&paginationSource=' + 's'.repeat(128))).status, 200);
});

test('relay account projection validates provenance, variant, pagination, bounds and unique IDs', () => {
  const page = accountPage();
  const input = { scope: 'feed', variant: 'for_you' };
  for (const patch of [{ source: 'threads-public-web' }, { scope: 'profile' }, { variant: 'following' }, { variant: undefined },
    { pagination: 'unverified' }, { error: 'raw-error' }, { nextCursor: 'x'.repeat(513) }, { nextCursor: 'a b' },
    { nextCursor: '' }, { pagination: 'end' }, { paginationSource: 'x'.repeat(129) }, { paginationSource: 123 },
    { posts: [...page.posts, ...page.posts] }, { posts: Array(26).fill(page.posts[0]) }, { posts: null }]) {
    assert.throws(() => projectAccountFeedPage({ ...page, ...patch }, input), errorIs('upstream'));
  }
  for (const patch of [{ source: 'threads-public-web' }, { id: 123 }, { id: '1\n' }, { mediaType: 'html' },
    { text: 'x'.repeat(4001) }, { timestamp: 'yesterday' }, { username: 'author\n' },
    { permalink: page.posts[0].permalink + '?extra=x' }, { repostedBy: 'r'.repeat(31) }]) {
    assert.throws(() => projectAccountFeedPage({ ...page, posts: [{ ...page.posts[0], ...patch }] }, input), errorIs('upstream'));
  }
  const safe = projectAccountFeedPage({ ...page, posts: [{ ...page.posts[0], repostedBy: 'reposter',
    media: [{ kind: 'image', url: IMAGE, private_field: 'synthetic-private' }, { kind: 'image', url: 'https://evil.example/a.jpg' }] }] }, input);
  assert.equal(safe.posts[0].repostedBy, 'reposter');
  assert.equal(safe.posts[0].media.length, 1);
  assert.doesNotMatch(JSON.stringify(safe), /private_field|synthetic-private|evil\.example/);
  assert.equal(projectAccountFeedPage({ ...page, nextCursor: '', pagination: 'login_required' }, input).pagination, 'login_required');
});

test('account route forwards fixed 401 and 429 errors and sanitizes unexpected failures', async t => {
  for (const [code, status] of [['login_required', 401], ['rate_limited', 429], ['network', 502], ['synthetic-private-error', 502]]) {
    for (const withCode of [false, true]) {
      const server = await serverFor(t, { load: async () => publicPage, loadFeed: async () => {
        throw withCode ? Object.assign(new Error('synthetic-private-message'), { code }) : new Error(code);
      } });
      const result = await send(server);
      assert.equal(result.status, status);
      assert.deepEqual(result.body, { error: code === 'synthetic-private-error' ? 'upstream' : code });
      assert.doesNotMatch(JSON.stringify(result), /synthetic-private/);
    }
  }
});

test('feed requests share relay concurrency limits with public loads and receive timeout cancellation', async t => {
  let entered;
  let release;
  let signal;
  const started = new Promise(resolve => { entered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  const server = await serverFor(t, { load: async () => publicPage, loadFeed: async (_input, options) => {
    signal = options.signal; entered(); await pending; return accountPage();
  } }, { maxConcurrent: 1, timeoutMs: 200 });
  const result = send(server);
  await started;
  assert.equal((await send(server, '/v1/official/profile?username=threads')).status, 429);
  assert.equal((await result).status, 504);
  assert.equal(signal.aborted, true);
  release();
});

const toolText = text => ({ content: [{ type: 'text', text }] });
const evaluation = value => toolText('```json\n' + JSON.stringify(value) + '\n```');
function clientFor(t, { handle, pageId = 8 } = {}) {
  const messages = [];
  let spawns = 0;
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.exitCode = null;
  const respond = (message, result) => child.stdout.emit('data', Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\n'));
  const defaultResult = message => {
    if (message.method === 'initialize') return { protocolVersion: '2024-11-05', capabilities: {} };
    const { name, arguments: args } = message.params;
    if (name === 'new_page') return { structuredContent: { pages: [{ id: pageId, url: args.url, selected: true }] } };
    if (name === 'evaluate_script') return evaluation({ ok: true, page: accountPage() });
    if (name === 'close_page') return toolText('closed');
    throw new Error('unexpected fake method');
  };
  let buffer = '';
  child.stdin = new Writable({
    write(chunk, _encoding, callback) {
      buffer += chunk.toString();
      const lines = buffer.split('\n'); buffer = lines.pop();
      for (const line of lines) {
        const message = JSON.parse(line); messages.push(message);
        if (!Object.hasOwn(message, 'id')) continue;
        queueMicrotask(async () => {
          try { respond(message, await (handle ? handle(message, defaultResult) : defaultResult(message))); }
          catch { respond(message, { isError: true }); }
        });
      }
      callback();
    },
    final(callback) { callback(); queueMicrotask(() => { child.exitCode = 0; child.emit('exit', 0); }); }
  });
  child.kill = () => { child.exitCode = 1; child.emit('exit', 1); };
  const client = createOfficialBrowserClient({ entry: '/fake/mcp.mjs', executablePath: '/fake/chrome', profileDir: '/fake/profile', timeoutMs: 2000,
    spawnImpl() { spawns++; return child; } });
  t.after(() => client.close());
  return { client, messages, get spawns() { return spawns; } };
}
const tools = fixture => fixture.messages.filter(message => message.method === 'tools/call').map(message => message.params);

test('loadFeed executes its serialized async browser script and closes its temporary background page', async t => {
  const fixture = clientFor(t, { handle: async (message, defaultResult) => {
    if (message.params?.name !== 'evaluate_script') return defaultResult(message);
    const page = browser({ variant: 'following' });
    await page.result;
    return evaluation(plain(await runInNewContext(`(${message.params.arguments.function})()`, page.context)));
  } });
  const result = await fixture.client.loadFeed({ variant: 'following', unrelated: 'synthetic-private-input' });
  assert.deepEqual(result, accountPage('following'));
  assert.deepEqual(tools(fixture).map(tool => tool.name), ['new_page', 'evaluate_script', 'close_page']);
  assert.equal(tools(fixture)[0].arguments.url, 'https://www.threads.com/following');
  assert.equal(tools(fixture)[0].arguments.background, true);
  assert.equal(tools(fixture)[1].arguments.waitForStableDom, false);
  assert.equal(tools(fixture)[2].arguments.pageId, 8);
  assert.doesNotMatch(tools(fixture)[1].arguments.function, /synthetic-private-input/);
});

test('loadFeed shares the load queue through extraction and close without reopening the browser', async t => {
  let entered;
  let release;
  let evaluations = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  const fixture = clientFor(t, { handle: async (message, defaultResult) => {
    if (message.params?.name === 'evaluate_script' && ++evaluations === 1) { entered(); await pending; }
    return defaultResult(message);
  } });
  const feed = fixture.client.loadFeed({ variant: 'for_you', cursor: 'after', paginationSource: 'source' });
  const profile = fixture.client.load({ scope: 'profile', username: 'threads' });
  await started;
  assert.deepEqual(tools(fixture).map(tool => tool.name), ['new_page', 'evaluate_script']);
  release();
  await Promise.all([feed, profile]);
  assert.deepEqual(tools(fixture).map(tool => tool.name), ['new_page', 'evaluate_script', 'close_page', 'new_page', 'evaluate_script', 'close_page']);
  assert.equal(tools(fixture)[0].arguments.url, 'https://www.threads.com/');
  assert.ok(tools(fixture)[1].arguments.function.includes(JSON.stringify({ variant: 'for_you', cursor: 'after', paginationSource: 'source' })));
  assert.equal(fixture.spawns, 1);
});

test('loadFeed validates inputs before spawning and preserves the main page guard and fixed error codes', async t => {
  const fixture = clientFor(t);
  for (const input of [null, {}, { variant: 'popular' }, { variant: 'for_you', cursor: null }, { variant: 'for_you', cursor: 'x'.repeat(513) },
    { variant: 'for_you', cursor: 'x\n' }, { variant: 'for_you', paginationSource: 123 }, { variant: 'following', paginationSource: 'x'.repeat(129) }]) {
    await assert.rejects(fixture.client.loadFeed(input), errorIs('invalid_input'));
  }
  assert.equal(fixture.spawns, 0);
  for (const code of ['login_required', 'rate_limited', 'network', 'synthetic-private-code']) {
    const failed = clientFor(t, { handle: (message, defaultResult) => message.params?.name === 'evaluate_script' ?
      evaluation({ ok: false, code }) : defaultResult(message) });
    await assert.rejects(failed.client.loadFeed({ variant: 'for_you' }), error => errorIs(code === 'synthetic-private-code' ? 'upstream' : code)(error) && error.code === error.message);
    assert.equal(tools(failed).at(-1).name, 'close_page');
  }
  const mainPage = clientFor(t, { pageId: 1 });
  await mainPage.client.loadFeed({ variant: 'for_you' });
  assert.deepEqual(tools(mainPage).map(tool => tool.name), ['new_page', 'evaluate_script']);
});

test('loadFeed aborts its pending evaluation and closes the temporary page', async t => {
  let entered;
  let release;
  const started = new Promise(resolve => { entered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  const fixture = clientFor(t, { handle: async (message, defaultResult) => {
    if (message.params?.name === 'evaluate_script') { entered(); await pending; }
    return defaultResult(message);
  } });
  const controller = new AbortController();
  const result = fixture.client.loadFeed({ variant: 'for_you' }, { signal: controller.signal });
  const rejected = assert.rejects(result, errorIs('timeout'));
  await started;
  controller.abort();
  await rejected;
  assert.equal(tools(fixture).at(-1).name, 'close_page');
  assert.equal(fixture.messages.some(message => message.method === 'notifications/cancelled'), true);
  release();
});

test('loadProfilePage serializes profile-page extraction through the shared queue and closes temporary tabs', async t => {
  const userID = '12345678901234567890';
  const fixture = clientFor(t, { handle: async (message, defaultResult) => {
    if (message.params?.name !== 'evaluate_script') return defaultResult(message);
    const page = profileBrowser({ userID, cursor: 'profile_after' });
    const result = await runInNewContext(`(${message.params.arguments.function})()`, page.context);
    return evaluation(plain(await result));
  } });
  const result = await fixture.client.loadProfilePage({ userID, cursor: 'profile_after', private_field: 'never serialized' });
  assert.deepEqual(result, projectAccountProfilePage(profileResponse()));
  assert.deepEqual(tools(fixture).map(tool => tool.name), ['new_page', 'evaluate_script', 'close_page']);
  assert.equal(tools(fixture)[0].arguments.url, 'https://www.threads.com/');
  assert.equal(tools(fixture)[0].arguments.background, true);
  assert.equal(tools(fixture)[2].arguments.pageId, 8);
  assert.match(tools(fixture)[1].arguments.function, /BarcelonaProfileThreadsTabRefetchableDirectQuery/);
  assert.doesNotMatch(tools(fixture)[1].arguments.function, /never serialized/);
});

test('loadProfilePage validates before spawning and preserves main-page cleanup guard and queue order', async t => {
  const invalid = clientFor(t);
  for (const input of [null, {}, { userID: 'author' }, { userID: '1'.repeat(41) }, { userID: '1\n' },
    { userID: '123', cursor: null }, { userID: '123', cursor: 'x'.repeat(513) }, { userID: '123', cursor: 'x y' }]) {
    await assert.rejects(invalid.client.loadProfilePage(input), errorIs('invalid_input'));
  }
  assert.equal(invalid.spawns, 0);
  const mainPage = clientFor(t, { pageId: 1 });
  await mainPage.client.loadProfilePage({ userID: '123' });
  assert.deepEqual(tools(mainPage).map(tool => tool.name), ['new_page', 'evaluate_script']);
  const queued = clientFor(t, { handle: async (message, defaultResult) => {
    if (message.params?.name === 'evaluate_script' && message.params.arguments.function.includes('userID')) {
      return evaluation({ ok: false, code: 'login_required' });
    }
    return defaultResult(message);
  } });
  await assert.rejects(queued.client.loadProfilePage({ userID: '123' }), error => errorIs('login_required')(error) && error.code === 'login_required');
  assert.equal(tools(queued).at(-1).name, 'close_page');
});
