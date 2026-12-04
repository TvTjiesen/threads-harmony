import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// ---------------------------------------------------------------------------
// Real OfficialThreadsReader.ets → requestOfficialAccountFeed (data-URL module)
// ---------------------------------------------------------------------------
const readerSource = readFileSync(
  new URL('../../app/entry/src/main/ets/model/OfficialThreadsReader.ets', import.meta.url), 'utf8');
const model = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(readerSource
  .replace("import { http } from '@kit.NetworkKit';",
    'const http = new Proxy({}, { get: (_, key) => globalThis.officialAccountHttp[key] });')
  .replace(/^import type[^;]+;\r?\n/gm, '')))}`);

const accountPost = (patch = {}) => ({
  id: '1234567890123456789012345678901234567890', username: 'alice', text: '账号首页正文',
  permalink: 'https://www.threads.com/@alice/post/Abc123', timestamp: '', mediaType: 'TEXT_POST',
  source: 'threads-account-web', ...patch
});
const feedPage = (patch = {}) => ({
  source: 'threads-account-web', scope: 'feed', variant: 'for_you', posts: [accountPost()],
  nextCursor: '', pagination: 'end', paginationSource: '', error: '', ...patch
});
const profilePostsPage = (patch = {}) => ({
  source: 'threads-account-web', scope: 'profile_posts', posts: [accountPost()],
  nextCursor: '', pagination: 'end', error: '', ...patch
});

let accountPayload;
let accountStatus;
let accountRequests;
let accountDestroyed;
const resetAccount = (value, code = 200) => {
  accountPayload = value; accountStatus = code; accountRequests = []; accountDestroyed = 0;
  globalThis.officialAccountHttp = {
    RequestMethod: { GET: 'GET' }, HttpDataType: { STRING: 'STRING' },
    createHttp: () => ({
      async request(url, options) {
        accountRequests.push({ url, options });
        return { responseCode: accountStatus, result: typeof accountPayload === 'string' ? accountPayload : JSON.stringify(accountPayload) };
      },
      destroy() { accountDestroyed++; }
    })
  };
};

test('requestOfficialAccountFeed validates parameters and builds the fixed-origin request path', async () => {
  resetAccount(feedPage());
  const ok = await model.requestOfficialAccountFeed('for_you');
  assert.equal(ok.error, '');
  assert.equal(accountRequests[0].url, 'http://127.0.0.1:18951/v1/official/account/feed?variant=for_you');
  const options = accountRequests[0].options;
  assert.deepEqual([options.method, options.usingProxy, options.usingCache, options.maxRedirects,
    options.maxLimit, options.connectTimeout, options.readTimeout], ['GET', false, false, 0, 262144, 3000, 60000]);
  assert.equal(accountDestroyed, 1);

  resetAccount(feedPage());
  assert.equal((await model.requestOfficialAccountFeed('nope')).error, '账号首页参数无效。');
  assert.equal((await model.requestOfficialAccountFeed('for_you', 'a'.repeat(513))).error, '账号首页参数无效。');
  assert.equal((await model.requestOfficialAccountFeed('for_you', 'bad cursor')).error, '账号首页参数无效。');
  assert.equal((await model.requestOfficialAccountFeed('for_you', 'ok', 's'.repeat(129))).error, '账号首页参数无效。');
  assert.equal(accountRequests.length, 0);
});

test('requestOfficialAccountFeed decodes posts with dedup, media, repostedBy and pagination cursor', async () => {
  const media = 'https://scontent.cdninstagram.com/v/t51/photo.jpg';
  resetAccount(feedPage({
    variant: 'following',
    posts: [
      accountPost(),
      accountPost(),
      accountPost({ id: 123 }),
      accountPost({ source: 'threads-public-web' }),
      accountPost({ id: 'other', username: 'bob', permalink: 'https://www.threads.com/@bob/post/Other' }),
      accountPost({ id: 'repost', repostedBy: 'carol', mediaType: 'image', media: [{ kind: 'image', url: media, preview: media, description: '图' }] }),
      null
    ],
    nextCursor: 'next+/=', pagination: 'has_more', paginationSource: 'src-1'
  }));
  const result = await model.requestOfficialAccountFeed('following', 'abc', 'prev-0');
  assert.equal(accountRequests[0].url,
    'http://127.0.0.1:18951/v1/official/account/feed?variant=following&cursor=abc&paginationSource=prev-0');
  assert.deepEqual(result.posts.map((row) => row.id),
    ['1234567890123456789012345678901234567890', 'other', 'repost']);
  assert.equal(result.posts[2].repostedBy, 'carol');
  assert.equal(result.posts[2].media[0].url, media);
  assert.equal(result.nextCursor, 'next+/=');
  assert.equal(result.pagination, 'has_more');
  assert.equal(result.paginationSource, 'src-1');
  assert.equal(result.error, '');
});

test('requestOfficialAccountFeed rejects bad responses and maps login/rate/relay errors', async () => {
  resetAccount(feedPage({ pagination: 'has_more', nextCursor: '' }));
  assert.equal((await model.requestOfficialAccountFeed('for_you')).pagination, 'end');

  resetAccount(feedPage({ pagination: 'login_required', nextCursor: '' }));
  const login = await model.requestOfficialAccountFeed('for_you');
  assert.equal(login.pagination, 'login_required');
  assert.equal(login.nextCursor, '');

  for (const patch of [{ source: 'threads-public-web' }, { scope: 'profile' }, { variant: 'following' }, { error: 'upstream' }]) {
    resetAccount(feedPage(patch));
    assert.notEqual((await model.requestOfficialAccountFeed('for_you')).error, '');
  }

  resetAccount({ error: 'login_required' }, 401);
  assert.match((await model.requestOfficialAccountFeed('for_you')).error, /正常登录/);
  resetAccount({ error: 'rate_limited' }, 429);
  assert.match((await model.requestOfficialAccountFeed('for_you')).error, /频繁/);
  resetAccount({ error: 'permission' }, 403);
  assert.match((await model.requestOfficialAccountFeed('for_you')).error, /中转拒绝/);
});

test('requestOfficialAccountProfilePage validates user IDs and cursors before making requests', async () => {
  resetAccount(profilePostsPage());
  const invalidID = await model.requestOfficialAccountProfilePage('alice');
  assert.equal(invalidID.error, '作者主页参数无效。');
  assert.equal((await model.requestOfficialAccountProfilePage('1'.repeat(41))).error, '作者主页参数无效。');
  assert.equal((await model.requestOfficialAccountProfilePage('1\n')).error, '作者主页参数无效。');
  assert.equal((await model.requestOfficialAccountProfilePage('123', 'x'.repeat(513))).error, '作者主页参数无效。');
  assert.equal((await model.requestOfficialAccountProfilePage('123', 'x y')).error, '作者主页参数无效。');
  assert.equal((await model.requestOfficialAccountProfilePage('123', '\u0085')).error, '作者主页参数无效。');
  assert.equal(accountRequests.length, 0);
});

test('requestOfficialAccountProfilePage builds the route and projects unique bounded posts and media', async () => {
  const media = 'https://scontent.cdninstagram.com/v/t51/photo.jpg';
  resetAccount(profilePostsPage({ posts: [accountPost(), accountPost(), accountPost({ id: 123 }),
    accountPost({ source: 'threads-public-web' }), accountPost({ id: 'second', permalink: 'https://www.threads.com/@alice/post/Second',
      mediaType: 'image', media: [{ kind: 'image', url: media, description: 'portrait' }] }), null],
    nextCursor: 'next+/=', pagination: 'has_more' }));
  const result = await model.requestOfficialAccountProfilePage('12345678901234567890', 'prev+/=');
  assert.equal(accountRequests[0].url,
    'http://127.0.0.1:18951/v1/official/account/profile-posts?userID=12345678901234567890&cursor=prev%2B%2F%3D');
  assert.deepEqual(result.posts.map((post) => post.id), [accountPost().id, 'second']);
  assert.equal(result.posts[1].media[0].url, media);
  assert.equal(result.nextCursor, 'next+/=');
  assert.equal(result.pagination, 'has_more');
  assert.equal(result.error, '');
  assert.equal(accountDestroyed, 1);

  resetAccount(profilePostsPage({ posts: Array.from({ length: 30 }, (_, index) => accountPost({ id: `post-${index}`,
    permalink: `https://www.threads.com/@alice/post/Code${index}` })) }));
  assert.equal((await model.requestOfficialAccountProfilePage('123')).posts.length, 25);
  assert.equal(accountRequests[0].url, 'http://127.0.0.1:18951/v1/official/account/profile-posts?userID=123');
});

test('requestOfficialAccountProfilePage rejects malformed projections and maps auth/rate errors', async () => {
  for (const patch of [{ source: 'threads-public-web' }, { scope: 'profile' }, { pagination: 'login_required' },
    { pagination: 'has_more', nextCursor: '' }, { pagination: 'end', nextCursor: 'cursor' },
    { nextCursor: 'bad cursor', pagination: 'has_more' }, { error: 'upstream' }]) {
    resetAccount(profilePostsPage(patch));
    assert.notEqual((await model.requestOfficialAccountProfilePage('123')).error, '');
  }
  resetAccount({ error: 'login_required' }, 401);
  assert.match((await model.requestOfficialAccountProfilePage('123')).error, /正常登录/);
  resetAccount({ error: 'rate_limited' }, 429);
  assert.match((await model.requestOfficialAccountProfilePage('123')).error, /频繁/);
  resetAccount({ error: 'unavailable' }, 503);
  assert.match((await model.requestOfficialAccountProfilePage('123')).error, /暂不可用/);
});

// ---------------------------------------------------------------------------
// Real AccountFeedPane.ets → state machine (methods-only class in a VM)
// ---------------------------------------------------------------------------
const feedPaneSource = readFileSync(
  new URL('../../app/entry/src/main/ets/components/AccountFeedPane.ets', import.meta.url), 'utf8');
const scrollerCalls = [];
class TestScroller {
  scrollToIndex(...args) { scrollerCalls.push(args); }
}
function makeFeedPane(requestOfficialAccountFeed) {
  const methods = feedPaneSource.slice(0, feedPaneSource.indexOf('  @Builder'))
    .replace(/^import\s+[^;]+;\r?\n/gm, '').replace(/^@Component\r?\n/m, '')
    .replace('export struct AccountFeedPane', 'class AccountFeedPane').replace(/@State /g, '');
  const Pane = runInNewContext(stripTypeScriptTypes(`${methods}\n}\nAccountFeedPane;`),
    { requestOfficialAccountFeed, Scroller: TestScroller, ScrollAlign: { START: 'START' } });
  return new Pane();
}

test('account feed pane loads the first screen and appends deduped pages', async () => {
  const calls = [];
  const page1 = { posts: [accountPost()], nextCursor: 'c1', paginationSource: 's1', pagination: 'has_more', error: '' };
  const page2 = {
    posts: [accountPost(), accountPost({ id: 'new-2', permalink: 'https://www.threads.com/@alice/post/New2' })],
    nextCursor: '', paginationSource: '', pagination: 'end', error: ''
  };
  const pane = makeFeedPane(async (variant, cursor, source) => {
    calls.push([variant, cursor, source]);
    return calls.length === 1 ? page1 : page2;
  });
  await pane.loadFeed(false);
  assert.deepEqual(Array.from(pane.posts, (row) => row.id), ['1234567890123456789012345678901234567890']);
  assert.deepEqual([pane.cursor, pane.paginationSource, pane.pagination, pane.busy, pane.hasResult],
    ['c1', 's1', 'has_more', false, true]);
  await pane.loadFeed(true);
  assert.deepEqual(calls[1], ['for_you', 'c1', 's1']);
  assert.deepEqual(Array.from(pane.posts, (row) => row.id),
    ['1234567890123456789012345678901234567890', 'new-2']);
  assert.deepEqual([pane.cursor, pane.pagination], ['', 'end']);
});

test('account feed pane keeps the list and cursor when page 2 fails, then retries cleanly', async () => {
  const calls = [];
  const pages = [
    { posts: [accountPost()], nextCursor: 'c1', paginationSource: 's1', pagination: 'has_more', error: '' },
    { posts: [], nextCursor: '', paginationSource: '', pagination: 'end', error: '未能读取下一页。' },
    { posts: [accountPost({ id: 'new-2', permalink: 'https://www.threads.com/@alice/post/New2' })],
      nextCursor: '', paginationSource: '', pagination: 'end', error: '' }
  ];
  const pane = makeFeedPane(async (variant, cursor, source) => {
    calls.push([variant, cursor, source]);
    return pages[calls.length - 1];
  });
  await pane.loadFeed(false);
  await pane.loadFeed(true);
  assert.deepEqual(Array.from(pane.posts, (row) => row.id), ['1234567890123456789012345678901234567890']);
  assert.equal(pane.appendNotice, '未能读取下一页。');
  assert.equal(pane.cursor, 'c1');
  await pane.loadFeed(true);
  assert.deepEqual(calls[2], ['for_you', 'c1', 's1']);
  assert.deepEqual(Array.from(pane.posts, (row) => row.id),
    ['1234567890123456789012345678901234567890', 'new-2']);
  assert.equal(pane.appendNotice, '');
});

test('account feed pane drops stale for_you response when switching to following', async () => {
  const pending = [];
  const pane = makeFeedPane((variant) => new Promise((resolve) => pending.push({ variant, resolve })));
  const first = pane.loadFeed(false);
  pane.switchVariant('following');
  assert.equal(pending.length, 2);
  assert.equal(pending[1].variant, 'following');
  pending[0].resolve({ posts: [accountPost({ id: 'stale' })], nextCursor: '', paginationSource: '',
    pagination: 'end', error: '' });
  await first;
  assert.equal(pane.posts.length, 0);
  assert.equal(pane.variant, 'following');
  assert.equal(pane.busy, true);
  pending[1].resolve({ posts: [accountPost({ id: 'fresh', permalink: 'https://www.threads.com/@alice/post/Fresh' })],
    nextCursor: '', paginationSource: '', pagination: 'end', error: '' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(Array.from(pane.posts, (row) => row.id), ['fresh']);
  assert.equal(pane.busy, false);
  assert.ok(scrollerCalls.some((args) => args[0] === 0));
});

test('account feed author callback is callable and list retains scroller for detail return', () => {
  const pane = makeFeedPane(async () => ({ posts: [], nextCursor: '', paginationSource: '', pagination: 'end', error: '' }));
  const opened = [];
  pane.onOpenAuthor = (username) => opened.push(username);
  pane.onOpenAuthor('alice');
  assert.deepEqual(opened, ['alice']);
  assert.match(feedPaneSource, /onOpenAuthor: \(username: string\) => void = \(_username: string\): void => \{\};/);
  assert.match(feedPaneSource, /id\('account-feed-author-' \+ post\.id\)/);
  assert.match(feedPaneSource, /const ACCOUNT_FEED_AUTHOR_MIN_HEIGHT: number = 48;/);
  assert.match(feedPaneSource, /constraintSize\(\{ minHeight: ACCOUNT_FEED_AUTHOR_MIN_HEIGHT \}\)[\s\S]*?onClick\(\(\) => \{ this\.onOpenAuthor\(post\.username\); \}\)/);
  assert.match(feedPaneSource, /private readonly feedScroller: Scroller = new Scroller\(\);/);
  assert.match(feedPaneSource, /List\(\{ space: 12, scroller: this\.feedScroller \}\)/);
  assert.match(feedPaneSource, /\.onScrollIndex\(\(start: number, _end: number\) => \{ this\.visibleIndex = start; \}\)/);
});

test('account feed pane surfaces login-required (401) as a first-screen notice', async () => {
  // The real model maps a 401 login_required into an error string with pagination 'end'.
  const pane = makeFeedPane(async () => ({ posts: [], nextCursor: '', paginationSource: '',
    pagination: 'end', error: '此内容需要正常登录后才能继续查看；若已登录请检查会话是否过期。' }));
  await pane.loadFeed(false);
  assert.match(pane.notice, /正常登录/);
  assert.equal(pane.cursor, '');
  assert.equal(pane.busy, false);
});

// ---------------------------------------------------------------------------
// Real ThreadsPublicPane.ets → source mount validation
// ---------------------------------------------------------------------------
const publicPaneSource = readFileSync(
  new URL('../../app/entry/src/main/ets/components/ThreadsPublicPane.ets', import.meta.url), 'utf8');

test('threads public pane mounts the account-feed entry and pane', () => {
  assert.match(publicPaneSource, /import \{ AccountFeedPane \} from '\.\/AccountFeedPane';/);
  assert.match(publicPaneSource, /@State private accountFeed: boolean = false;/);
  assert.match(publicPaneSource, /id\('threads-source-account'\)/);
  assert.match(publicPaneSource,
    /this\.accountFeed = true; this\.official = true; this\.officialDetailOpen = false; this\.clearResults\(\);/);
  assert.match(publicPaneSource, /if \(this\.accountFeed\) \{\s*AccountFeedPane\(/);
  assert.match(publicPaneSource, /\.visibility\(this\.officialDetailOpen \? Visibility\.None : Visibility\.Visible\)/);
  assert.match(publicPaneSource, /if \(this\.official && this\.officialDetailOpen\) \{\s*this\.OfficialDetail\(\)/);
  assert.match(publicPaneSource, /onClose: \(\) => \{ this\.accountFeed = false; \}/);
  assert.match(publicPaneSource,
    /onOpenPost: \(post: PublicPost\) => \{ this\.official = true; this\.openOfficialPost\(post\); \}/);
  assert.match(publicPaneSource,
    /onOpenAuthor: \(username: string\) => \{\s*this\.accountFeed = false;\s*this\.official = true;\s*this\.officialDetailOpen = false;\s*this\.query = username;\s*this\.clearResults\(\);\s*this\.load\(false\);\s*\}/);
});
