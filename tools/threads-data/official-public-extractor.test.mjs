import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { extractOfficialPublicPage } from './official-public-extractor.mjs';

const profileInput = { scope: 'profile', username: 'threads' };
const postInput = { scope: 'post', username: 'threads', code: 'DgX0n4kJSaS' };
const rawPost = (changes = {}) => ({
  id: '123_456', pk: '123', code: 'DgX0n4kJSaS', user: { username: 'threads' },
  caption: { text: '公开正文' }, taken_at: 1700000000, media_type: 1,
  image_versions2: { candidates: [] }, ...changes
});
const connection = (posts, hasNext = false) => ({
  edges: posts.map(post => ({ node: { posts: { edges: [{ node: post }] } } })),
  page_info: { has_next_page: hasNext, end_cursor: 'secret-cursor' }
});
const profileData = (posts, hasNext = false) => ({ mediaData: {
  edges: posts.map(post => ({ node: { thread_items: [{ post }] } })),
  page_info: { has_next_page: hasNext, end_cursor: 'secret-cursor' }
} });
const bbox = data => ({ require: [['handle', null, [{ __bbox: { result: { data } } }]]] });

function extract(input = profileInput, values = [bbox(profileData([rawPost()]))], options = {}) {
  const scripts = values.map(value => ({ textContent: typeof value === 'string' ? value : JSON.stringify(value) }));
  const page = {
    documentElement: { outerHTML: options.html ?? '<html>public page</html>' },
    body: { innerText: options.text ?? '登录' },
    querySelectorAll(selector) {
      if (selector === 'script[type="application/json"]') return scripts;
      if (selector === '[role="dialog"],dialog') return options.dialogs ?? [];
      throw new Error('unexpected-selector');
    }
  };
  Object.defineProperty(page, 'cookie', { get() { throw new Error('secret-cookie-read'); } });
  const context = { document: page, location: { href: options.url ?? (input.scope === 'post' ?
    `https://www.threads.com/@${input.username}/post/${input.code}` : `https://www.threads.com/@${input.username}`) },
    input, URL,
    fetch() { throw new Error('forbidden-fetch'); },
    localStorage: new Proxy({}, { get() { throw new Error('secret-storage-read'); } })
  };
  const result = runInNewContext(`(${extractOfficialPublicPage.toString()})(input)`, context, { timeout: 5000 });
  return JSON.parse(JSON.stringify(result));
}
const dialog = (text, hidden = false) => ({ innerText: text, hidden, getAttribute: () => null });
function rejects(code, action) {
  assert.throws(action, error => error.name === 'Error' && error.message === code);
}

test('self-contained vm function extracts exact author connection, preserves 40-digit ID and whitelists fields', () => {
  const post = rawPost({ pk: '1234567890123456789012345678901234567890',
    cookie: 'secret-cookie', access_token: 'secret-token', user: { username: 'THREADS', email: 'secret-email' } });
  const data = profileData([post, post, rawPost({ user: { username: 'other' } })]);
  data.relatedPosts = { threads: [rawPost({ pk: '987', caption: { text: 'recommended' } })] };
  const result = extract(profileInput, [bbox(data)]);
  assert.deepEqual(result, {
    source: 'threads-public-web', scope: 'profile', posts: [{
      id: post.pk, username: 'THREADS', text: '公开正文',
      permalink: 'https://www.threads.com/@THREADS/post/DgX0n4kJSaS',
      timestamp: '2023-11-14T22:13:20.000Z', mediaType: 'text', source: 'threads-public-web'
    }], nextCursor: '', pagination: 'end', error: ''
  });
  assert.doesNotMatch(JSON.stringify(result), /secret|recommended|email|access_token|cookie/);
});

test('profile never recursively treats related or recommended posts as the author first page', () => {
  const data = profileData([rawPost()]);
  data.relatedPosts = { data: profileData([rawPost({ pk: '991' })]) };
  data.recommended_posts = { data: profileData([rawPost({ pk: '992' })]) };
  data.miscellaneous = { thread_items: [{ post: rawPost({ pk: '993' }) }] };
  const result = extract(profileInput, [bbox(data)]);
  assert.deepEqual(result.posts.map(post => post.id), ['123']);
});

test('post joins independent media patches by exact main id and reads only direct and pinned replies', () => {
  const direct = rawPost({ pk: '201', id: '201_456', code: 'reply_1', user: { username: 'reply.author' } });
  const pinned = rawPost({ pk: '202', id: '202_456', code: 'reply_2' });
  const unrelated = rawPost({ pk: '999', code: 'recommended' });
  const values = [bbox({ media: rawPost(), relatedPosts: { threads: [unrelated] } }), bbox({ media: {
    id: '123_456', text_post_app_info: {
      direct_replies: connection([direct, direct], true), pinned_replies: connection([pinned]),
      containing_thread: { posts: { edges: [{ node: unrelated }] } },
      relatedPosts: { threads: [unrelated] }
    }
  } })];
  const result = extract(postInput, values, { text: '登录即可查看更多回复。' });
  assert.equal(result.post.id, '123');
  assert.deepEqual(result.replies.map(post => post.id), ['201', '202']);
  assert.equal(result.replies[0].username, 'reply.author');
  assert.equal(result.pagination, 'login_required');
  assert.equal(result.nextCursor, '');
  assert.equal(result.error, '');
  assert.doesNotMatch(JSON.stringify(result), /secret-cursor|recommended|999/);
});

test('post excludes wrong-id and missing-id patches, even when pk or code match', () => {
  const reply = rawPost({ pk: '201', code: 'reply_1' });
  const patches = [
    { id: '123_457', pk: '123', code: postInput.code },
    { pk: '123', code: postInput.code },
    { id: 123 },
    { id: '123' }
  ].map(value => bbox({ media: { ...value, text_post_app_info: { direct_replies: connection([reply]) } } }));
  const result = extract(postInput, [bbox({ media: rawPost() }), ...patches]);
  assert.deepEqual(result.replies, []);
  assert.equal(result.pagination, 'unverified');
  const noId = extract(postInput, [bbox({ media: rawPost({ id: undefined }) }),
    bbox({ media: { text_post_app_info: { direct_replies: connection([reply]) } } })]);
  assert.deepEqual(noId.replies, []);
});

test('post selection requires exact code and author and never promotes related media', () => {
  const values = [bbox({ media: rawPost({ code: 'wrong' }) }),
    bbox({ media: rawPost({ user: { username: 123 } }) }),
    bbox({ media: rawPost({ user: { username: 'other' } }) }),
    bbox({ relatedPosts: { data: { media: rawPost() } } })];
  rejects('unavailable', () => extract(postInput, values));
});

test('post reads a connection carried on main media and ignores .post wrappers in replies', () => {
  const reply = rawPost({ pk: '201', code: 'reply_1' });
  const replies = connection([reply]);
  replies.edges.push({ node: { posts: { edges: [{ node: { post: rawPost({ pk: '202' }) } }] } } });
  const result = extract(postInput, [bbox({ media: rawPost({ text_post_app_info: { direct_replies: replies } }) })]);
  assert.deepEqual(result.replies.map(post => post.id), ['201']);
  assert.equal(result.pagination, 'end');
});

test('explicit empty connections succeed and unknown or has-next pagination stays unverified', () => {
  assert.deepEqual(extract(profileInput, [bbox(profileData([]))]).posts, []);
  assert.equal(extract(profileInput, [bbox(profileData([]))]).pagination, 'end');
  assert.equal(extract(profileInput, [bbox(profileData([], true))]).pagination, 'unverified');
  const data = profileData([]);
  delete data.mediaData.page_info;
  assert.equal(extract(profileInput, [bbox(data)]).pagination, 'unverified');
  assert.equal(extract(postInput, [bbox({ media: rawPost({ text_post_app_info: {
    direct_replies: connection([])
  } }) })]).pagination, 'end');
  assert.equal(extract(postInput, [bbox({ media: rawPost({ text_post_app_info: {
    direct_replies: connection([], true)
  } }) })]).pagination, 'unverified');
});

test('header login is not a wall, visible login dialog without public data is a fixed error', () => {
  assert.equal(extract().posts.length, 1);
  rejects('unavailable', () => extract(profileInput, [], { text: 'Log in' }));
  rejects('login_required', () => extract(profileInput, [], { dialogs: [dialog('Log in to Threads')] }));
  rejects('login_required', () => extract(postInput, [], { dialogs: [dialog('登录')] }));
  rejects('unavailable', () => extract(profileInput, [], { dialogs: [dialog('登录', true)] }));
  assert.equal(extract(profileInput, undefined, { dialogs: [dialog('登录')] }).posts.length, 1);
});

test('post login-to-view-more notice marks pagination without discarding known public replies', () => {
  const result = extract(postInput, [bbox({ media: rawPost() })], { text: 'Log in to see more replies' });
  assert.equal(result.pagination, 'login_required');
  assert.equal(result.post.text, '公开正文');
});

test('media classification uses actual nonempty arrays, not media_type', () => {
  const posts = [rawPost(), rawPost({ pk: '2', media_type: 2 }),
    rawPost({ pk: '3', image_versions2: { candidates: [{ url: 'secret-image-url' }] } }),
    rawPost({ pk: '4', video_versions: [{ url: 'secret-video-url' }] }),
    rawPost({ pk: '5', carousel_media: [{}], video_versions: [{}] })];
  const result = extract(profileInput, [bbox(profileData(posts))]);
  assert.deepEqual(result.posts.map(post => post.mediaType), ['text', 'text', 'image', 'video', 'carousel']);
  assert.doesNotMatch(JSON.stringify(result), /secret-/);
});

test('bounds public output to 25 deduplicated posts and 4000 text characters', () => {
  const posts = Array.from({ length: 30 }, (_, i) => rawPost({ pk: String(i + 1), code: `reply_${i}`,
    caption: { text: 'x'.repeat(5000) }, taken_at: i === 0 ? 253402300799 : -1 }));
  const result = extract(profileInput, [bbox(profileData(posts))]);
  assert.equal(result.posts.length, 25);
  assert.equal(result.posts[0].text.length, 4000);
  assert.equal(result.posts[0].timestamp, '9999-12-31T23:59:59.000Z');
  assert.equal(result.posts[1].timestamp, '');
  const replyResult = extract(postInput, [bbox({ media: rawPost({ text_post_app_info: {
    direct_replies: connection(posts)
  } }) })]);
  assert.equal(replyResult.replies.length, 25);
  assert.equal(result.pagination, 'unverified');
  assert.equal(replyResult.pagination, 'unverified');
});

test('rejects trailing line breaks in public identities and input before page access', () => {
  for (const input of [{ ...profileInput, username: 'threads\n' }, { ...postInput, code: 'code\r\n' }]) {
    rejects('invalid_input', () => extract(input, [], { url: 'https://www.threads.com/@threads' }));
  }
  const posts = [rawPost({ pk: '123\n', id: undefined }), rawPost({ pk: undefined, id: '123_456\n' }),
    rawPost({ user: { username: 'threads\n' } }), rawPost({ code: 'code\n' })];
  assert.deepEqual(extract(profileInput, [bbox(profileData(posts))]).posts, []);
});

test('rejects malformed post identities and unsafe dates without reflecting payload fields', () => {
  const posts = [rawPost({ pk: 9007199254740992, id: undefined }), rawPost({ pk: '1'.repeat(41), id: undefined }),
    rawPost({ code: '../secret' }), rawPost({ user: { username: 'invalid/author' } }),
    rawPost({ pk: '9', taken_at: 253402300800 }), rawPost({ pk: '10', taken_at: 1.5 })];
  const result = extract(profileInput, [bbox(profileData(posts))]);
  assert.deepEqual(result.posts.map(post => post.id), ['9', '10']);
  assert.deepEqual(result.posts.map(post => post.timestamp), ['', '']);
});

test('fallback id emits only the validated numeric media component accepted by the relay', () => {
  const longId = '1234567890123456789012345678901234567890';
  const posts = [rawPost({ pk: undefined, id: `${longId}_456` }),
    rawPost({ pk: undefined, id: '789' }), rawPost({ pk: undefined, id: '123_secret' }),
    rawPost({ pk: undefined, id: '123_456_789' }), rawPost({ pk: undefined, id: '1'.repeat(41) + '_456' }),
    rawPost({ pk: undefined, id: '123_' }), rawPost({ pk: undefined, id: 123 })];
  const result = extract(profileInput, [bbox(profileData(posts))]);
  assert.deepEqual(result.posts.map(post => post.id), [longId, '789']);
  assert.ok(result.posts.every(post => /^\d{1,40}$/.test(post.id)));
});

test('validates scope, username and post code before reading page', () => {
  for (const input of [null, {}, { ...profileInput, scope: 'feed' }, { ...profileInput, username: '../secret' },
    { ...profileInput, username: 'a'.repeat(31) }, { ...postInput, code: '../secret' },
    { ...postInput, code: 'a'.repeat(101) }, { ...postInput, code: undefined }]) {
    rejects('invalid_input', () => extract(input, [], { url: 'https://www.threads.com/@threads' }));
  }
});

test('requires exact official HTTPS host and matching profile/post path', () => {
  for (const url of ['https://www.threads.com.evil.invalid/@threads', 'https://evil.invalid/@threads',
    'http://www.threads.com/@threads', 'https://secret@www.threads.com/@threads',
    'https://www.threads.com:444/@threads', 'https://www.threads.com/@other',
    'https://www.threads.com/@threads/post/code', 'https://www.threads.com/@threads/other',
    'https://www.threads.com/%40threads', 'https://www.threads.com/@threads%2fother']) {
    rejects('unavailable', () => extract(profileInput, [], { url }));
  }
  for (const host of ['threads.com', 'www.threads.com', 'threads.net', 'www.threads.net']) {
    assert.equal(extract(profileInput, undefined, { url: `https://${host}/@THREADS/?hl=zh` }).posts.length, 1);
  }
  rejects('unavailable', () => extract(postInput, [], { url: 'https://www.threads.com/@threads/post/other' }));
});

test('ignores malformed JSON and never executes JSON strings or page scripts', () => {
  const result = extract(profileInput, ['{malformed secret-token',
    '{"code":"globalThis.compromised = true; throw new Error(\"secret\")"}',
    bbox(profileData([rawPost({ caption: { text: '<img src=x onerror="fetch(secret)">' } })]))],
  { html: '<html><script>throw new Error("secret-executable-script")</script></html>' });
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].text, '<img src=x onerror="fetch(secret)">');
});

test('enforces HTML and JSON UTF-8 byte limits with fixed upstream errors', () => {
  rejects('upstream', () => extract(profileInput, [], { html: 'x'.repeat(4 * 1024 * 1024 + 1) }));
  rejects('upstream', () => extract(profileInput, [], { html: '中'.repeat(1400000) }));
  rejects('upstream', () => extract(profileInput, [], { html: '😀'.repeat(1100000) }));
  rejects('upstream', () => extract(profileInput, [' '.repeat(4 * 1024 * 1024 + 1)]));
  rejects('upstream', () => extract(profileInput, ['中'.repeat(1400000)]));
});

test('enforces script, traversal node and depth limits without leaking input', () => {
  rejects('upstream', () => extract(profileInput, Array(257).fill('{"secret":"token"}')));
  assert.equal(extract(profileInput, [...Array(255).fill('{}'), bbox(profileData([]))]).posts.length, 0);
  rejects('upstream', () => extract(profileInput, [Array(150000).fill('secret-token')]));
  let nested = { secret: 'secret-token' };
  for (let i = 0; i < 41; i++) nested = { child: nested };
  rejects('upstream', () => extract(profileInput, [nested]));
});

test('unexpected document failures are reduced to fixed upstream error', () => {
  rejects('upstream', () => runInNewContext(`(${extractOfficialPublicPage.toString()})(input)`, {
    input: profileInput, URL, location: { href: 'https://www.threads.com/@threads' },
    document: { get documentElement() { throw new Error('secret-cookie-payload'); } }
  }));
});
