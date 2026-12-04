import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startDevRelay } from './dev-relay.mjs';
import { createFederatedClient } from './federated-client.mjs';
import { startFederatedRelay } from './federated-relay.mjs';

const ORIGIN = 'https://mastodon.social';
const ACCOUNT = { id: '112674614981069153', username: 'threads', acct: 'threads@threads.net',
  uri: 'https://threads.net/ap/users/17841459227751075/' };
const LOOKUP = `${ORIGIN}/api/v1/accounts/lookup?acct=threads%40threads.net`;
const STATUSES = `${ORIGIN}/api/v1/accounts/${ACCOUNT.id}/statuses?limit=20&exclude_reblogs=true`;
const ID = '117679513617812577';
const OLDER = '117678796303962427';
const STATUS = {
  id: ID, account: ACCOUNT, reblog: null, visibility: 'public',
  uri: `${ACCOUNT.uri}post/18107925476367871/`, url: 'https://www.threads.com/@threads/post/DgLnG0QpfcU',
  content: '<p class="x">Hello &amp; 你好<br/>world&nbsp;&#x1f44b; <a title="x > y" href="https://example.net">link</a></p>' +
    '<!-- hidden --><script>hidden</script><p>Next &lt;3 &#10;line</p>',
  created_at: '2026-11-29T08:30:00.000Z', media_attachments: [{ type: 'image', url: 'https://example.net/image' }],
};
const POST = { id: ID, username: 'threads', text: 'Hello & 你好\nworld 👋 link\n\nNext <3\nline',
  permalink: STATUS.url, timestamp: STATUS.created_at, mediaType: 'IMAGE' };
const CDN = 'https://files.mastodon.social/cache/media_attachments/files/117/672/309/298/591/954';
const MEDIA = { kind: 'image', url: `${CDN}/original/61472ea7818694e1.jpg`,
  preview: `${CDN}/small/61472ea7818694e1.jpg`, description: 'A photo' };
const ROOT_PATH = `/api/v1/statuses/${ID}`;
const DISCUSSION = `/v1/public-discussion?id=${ID}`;
const REPLY_ACCOUNT = { id: '112674614981069155', username: 'Aiman.eth', acct: 'Aiman.eth@threads.net',
  uri: 'https://threads.net/ap/users/17841402329556363/' };
const REPLY = { ...STATUS, id: '117672493860156706', in_reply_to_id: ID, account: REPLY_ACCOUNT,
  uri: `${REPLY_ACCOUNT.uri}post/17977792953172066/`, url: 'https://www.threads.com/@aiman.eth/post/DgIazOzI6UN',
  media_attachments: [], content: '<p>Actual &amp; public reply</p>' };
const REPLY_POST = { id: REPLY.id, username: 'aiman.eth', text: 'Actual & public reply', permalink: REPLY.url,
  timestamp: STATUS.created_at, mediaType: 'TEXT_POST' };

function fakeClient(getStatuses, getLookup = () => Response.json(ACCOUNT)) {
  const calls = [];
  const client = createFederatedClient({ fetchImpl: async (url, options) => {
    assert.equal(url.origin, ORIGIN);
    assert.equal(options.method, 'GET');
    assert.deepEqual(options.headers, { Accept: 'application/json' });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.ok(options.signal instanceof AbortSignal);
    calls.push(url.href);
    return url.href === LOOKUP ? getLookup() : getStatuses(url);
  } });
  return { client, calls };
}

function page(statuses, link) {
  return Response.json(statuses, link ? { headers: { Link: link } } : undefined);
}

function next(id) {
  return `<${STATUSES}&max_id=${id}>; rel="next", <${STATUSES}&min_id=${id}>; rel="prev"`;
}

test('makes only fixed, credential-free Mastodon requests and returns ArkUI fields as text', async () => {
  const { client, calls } = fakeClient(() => page([STATUS], next(ID)));
  assert.deepEqual(await client.profilePosts('@THREADS'), { posts: [POST], nextCursor: ID });
  assert.deepEqual(calls, [LOOKUP, STATUSES]);
});

test('uses max_id only for the supplied numeric cursor, and never follows pagination URLs', async () => {
  const prior = { ...STATUS, id: OLDER };
  const { client, calls } = fakeClient(url => url.searchParams.has('max_id')
    ? page([STATUS, prior], next(OLDER).replace(ORIGIN, 'https://example.net'))
    : page([STATUS], next(ID)));
  assert.equal((await client.profilePosts('threads')).nextCursor, ID);
  assert.deepEqual(await client.profilePosts('threads', ID), { posts: [{ ...POST, id: OLDER }], nextCursor: '' });
  assert.deepEqual(calls, [LOOKUP, STATUSES, LOOKUP, `${STATUSES}&max_id=${ID}`]);
  for (const link of [next('9'), next(ID).replace('/statuses?', '/other?'),
    `<${STATUSES}&max_id=${ID}&max_id=${ID}>; rel="next"`]) {
    const { client: malformed } = fakeClient(() => page([STATUS], link));
    assert.equal((await malformed.profilePosts('threads')).nextCursor, '');
  }
});

test('rejects keyword search and invalid profile or cursor input without transport', async () => {
  const { client, calls } = fakeClient(() => page([]));
  await assert.rejects(client.search('public words'), { code: 'invalid_input' });
  for (const handle of ['threads@threads.net', 'threads/', '@@threads', 'threads\n']) {
    await assert.rejects(client.profilePosts(handle), { code: 'invalid_input' });
  }
  for (const cursor of [10, '999999999999999999999', '10&limit=100', '/10', '0', '01']) {
    await assert.rejects(client.profilePosts('threads', cursor), { code: 'invalid_input' });
  }
  assert.deepEqual(calls, []);
});

test('only a lookup 404 maps to no visible account or posts', async () => {
  const missing = fakeClient(() => assert.fail('must not request statuses'), () => new Response('{}', { status: 404 }));
  assert.deepEqual(await missing.client.profilePosts('threads'), { posts: [], nextCursor: '' });
  assert.deepEqual(missing.calls, [LOOKUP]);
  const vanished = fakeClient(() => new Response('{}', { status: 404 }));
  await assert.rejects(vanished.client.profilePosts('threads'), { code: 'upstream' });
});

test('rejects mismatched account data before requesting statuses', async () => {
  for (const account of [
    { ...ACCOUNT, id: 123 }, { ...ACCOUNT, id: '1/statuses' }, { ...ACCOUNT, username: 'other' },
    { ...ACCOUNT, acct: 'threads@threads.net.example.net' }, { ...ACCOUNT, acct: 'other@threads.net' },
    { ...ACCOUNT, uri: 'https://threads.net.example.net/ap/users/threads/' },
    { ...ACCOUNT, uri: 'https://threads.net/ap/users/other/' },
  ]) {
    const { client, calls } = fakeClient(() => page([]), () => Response.json(account));
    await assert.rejects(client.profilePosts('threads'), { code: 'upstream' });
    assert.deepEqual(calls, [LOOKUP]);
  }
});

test('drops nonpublic, boosted, mismatched, nonofficial and duplicate statuses', async () => {
  const invalid = [
    { visibility: 'unlisted' }, { visibility: 'private' }, { visibility: 'direct' }, { reblog: {} },
    { account: { ...ACCOUNT, id: '123' } }, { account: { ...ACCOUNT, acct: 'threads@mastodon.social' } },
    { uri: STATUS.uri.replace('threads.net', 'mastodon.social') },
    { uri: STATUS.uri.replace('17841459227751075', '17841459227751076') },
    { url: STATUS.url.replace('/@threads/', '/@someone/') },
    { url: STATUS.url.replace('www.threads.com', 'www.threads.com.example.net') },
    { url: STATUS.url.replace('www.threads.com', 'www.threads.com:443') },
    { url: STATUS.url.replace('www.threads.com', 'user@www.threads.com') },
    { url: STATUS.url.replace('/@threads/', '/ignored/../@threads/') },
    { url: STATUS.url.replace('/@threads/', '/%40threads/') },
    { url: `${STATUS.url}?next=https://example.net` }, { url: `${STATUS.url}\n` }, { id: 'invalid' },
  ];
  const { client } = fakeClient(() => page([...invalid.map(fields => ({ ...STATUS, ...fields })), STATUS, STATUS]));
  assert.deepEqual(await client.profilePosts('threads'), { posts: [POST], nextCursor: '' });
});

test('rejects redirects, oversized or malformed bodies, and maps upstream 429', async () => {
  let streamCancelled = false;
  const cases = [
    [() => Response.redirect('https://example.net/'), 'upstream'],
    [() => new Response('{}', { headers: { 'Content-Length': '262145' } }), 'upstream'],
    [() => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(262145)); },
      cancel() { streamCancelled = true; },
    })), 'upstream'],
    [() => Response.json(Array(21).fill(STATUS)), 'upstream'],
    [() => new Response('not JSON'), 'upstream'],
    [() => new Response('{}', { status: 429 }), 'rate_limited'],
  ];
  for (const [getStatuses, code] of cases) {
    const { client } = fakeClient(getStatuses);
    await assert.rejects(client.profilePosts('threads'), { code });
  }
  assert.ok(streamCancelled);
});

test('bounds an abort-ignoring transport and honors caller cancellation', async () => {
  let signal;
  const client = createFederatedClient({ timeoutMs: 20, fetchImpl(_url, options) {
    signal = options.signal;
    return new Promise(() => {});
  } });
  const watchdog = setTimeout(() => {}, 200);
  try {
    await assert.rejects(client.profilePosts('threads'), { code: 'timeout' });
    assert.equal(signal.aborted, true);
    const external = new AbortController();
    const pending = client.profilePosts('threads', '', { signal: external.signal });
    external.abort();
    await assert.rejects(pending, { code: 'network' });
    assert.equal(signal.aborted, true);
  } finally {
    clearTimeout(watchdog);
  }
});

function attachment(item = MEDIA) {
  return { type: item.kind, url: item.url, preview_url: item.preview, description: item.description,
    remote_url: 'https://scontent.example/original' };
}

function send(server, path, { method, headers } = {}) {
  return new Promise((resolve, reject) => {
    request({ hostname: '127.0.0.1', port: server.address().port, path, method, headers, agent: false }, async response => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve([response.statusCode, JSON.parse(Buffer.concat(chunks).toString('utf8')), response.headers]);
      } catch (error) {
        reject(error);
      }
    }).on('error', reject).end();
  });
}

function contextTransport(root, descendants) {
  return url => {
    if (url.pathname === ROOT_PATH) return Response.json(root);
    assert.equal(url.pathname, `${ROOT_PATH}/context`);
    return Response.json({ ancestors: [REPLY], descendants });
  };
}

const profileQuery = '/v1/public-posts?mode=profile&q=threads';

test('legacy relay does not expose discussion or media even when the attached client implements both', async t => {
  const { client, calls } = fakeClient(() => page([{ ...STATUS, media_attachments: [attachment()] }]));
  const server = await startDevRelay({ client, port: 0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(server.address().address, '127.0.0.1');
  assert.deepEqual((await send(server, profileQuery)).slice(0, 2), [200, { posts: [POST], nextCursor: '' }]);
  assert.deepEqual((await send(server, '/v1/public-posts?mode=search&q=threads')).slice(0, 2),
    [400, { error: 'invalid_input' }]);
  assert.deepEqual((await send(server, DISCUSSION)).slice(0, 2), [404, { error: 'not_found' }]);
  assert.deepEqual(calls, [LOOKUP, STATUSES]);
});

test('media projection allows only specific HTTPS CDN media paths and appropriate file types', async () => {
  const video = { kind: 'video', url: `${CDN}/original/abcdef.mp4`, preview: '', description: '' };
  const badUrls = [MEDIA.url.replace('https:', 'http:'), MEDIA.url.replace('.social', '.social.evil.example'),
    MEDIA.url.replace('.social', '.social:443'), MEDIA.url.replace('files.', 'user@files.'), `${MEDIA.url}?a=1`,
    `${MEDIA.url}#x`, `${MEDIA.url}\n`, MEDIA.url.replace('/cache/', '/foo/'),
    MEDIA.url.replace('/original/', '/%2e%2e/original/'), MEDIA.url.replace('.jpg', '.svg')];
  const attachments = [
    ...badUrls.slice(0, 7).map(url => attachment({ ...MEDIA, url })),
    attachment({ ...MEDIA, description: ' A \u0000photo ' }),
    attachment({ ...video, preview: 'https://somewhere.example/poster.jpg' }),
    attachment(MEDIA),
    attachment({ ...MEDIA, url: `${CDN}/original/outside-cap.jpg` }),
  ];
  const { client } = fakeClient(() => page([
    { ...STATUS, media_attachments: attachments },
    ...badUrls.slice(7).map((url, i) => ({ ...STATUS, id: String(9 + i), media_attachments: [attachment({ ...MEDIA, url })] })),
    { ...STATUS, id: '99', media_attachments: [attachment({ ...MEDIA, kind: 'html' }), attachment({ ...video, url: MEDIA.url })] },
  ]));
  const { posts } = await client.profilePosts('threads');
  assert.deepEqual(posts[0].media, [MEDIA, video]);
  assert.ok(posts.slice(1).every(post => !Object.hasOwn(post, 'media')));
});

test('discussion validates the parent status first and retains only unique direct public Threads replies', async () => {
  const bad = [
    { ...REPLY, id: ID, in_reply_to_id: ID }, { ...REPLY, id: '2', visibility: 'unlisted' },
    { ...REPLY, id: '3', visibility: 'private' }, { ...REPLY, id: '4', visibility: 'direct' },
    { ...REPLY, id: '5', reblog: {} }, { ...REPLY, id: '6', in_reply_to_id: REPLY.id },
    { ...REPLY, id: '7', in_reply_to_id: Number(ID) }, { ...REPLY, id: '8', url: REPLY.url.replace('/@aiman.eth/', '/@other/') },
    { ...REPLY, id: '9', uri: REPLY.uri.replace('threads.net', 'mastodon.social') },
    { ...REPLY, id: '10', account: { ...REPLY_ACCOUNT, acct: 'aiman.eth@mastodon.social' } },
    { ...REPLY, id: '11', account: { ...REPLY_ACCOUNT, uri: REPLY_ACCOUNT.uri.replace('threads.net', 'threads.net.test') } },
    { ...REPLY, id: '12', url: `${REPLY.url}?next=https://example.org` },
  ];
  const { client, calls } = fakeClient(contextTransport(STATUS, [...bad, REPLY, REPLY]));
  assert.deepEqual(await client.publicDiscussion(ID), { posts: [REPLY_POST], error: '' });
  assert.deepEqual(calls, [`${ORIGIN}${ROOT_PATH}`, `${ORIGIN}${ROOT_PATH}/context`]);

  for (const root of [null, { ...STATUS, id: OLDER }, { ...STATUS, visibility: 'unlisted' },
    { ...STATUS, visibility: 'private' }, { ...STATUS, reblog: {} },
    { ...STATUS, uri: STATUS.uri.replace('threads.net', 'mastodon.social') },
    { ...STATUS, url: STATUS.url.replace('www.threads.com', 'www.threads.com.test') }]) {
    const fixture = fakeClient(contextTransport(root, [REPLY]));
    await assert.rejects(fixture.client.publicDiscussion(ID), { code: 'not_found' });
    assert.deepEqual(fixture.calls, [`${ORIGIN}${ROOT_PATH}`]);
  }
});

test('discussion handles unfound, empty, rate-limited and invalid contexts and caps output', async () => {
  const unrequested = fakeClient(() => assert.fail('must not contact upstream'));
  for (const id of ['', 1, '01', '0', '1/2', `${ID}?a=1`, '123456789012345678901']) {
    await assert.rejects(unrequested.client.publicDiscussion(id), { code: 'invalid_input' });
  }
  const absent = fakeClient(() => new Response('{}', { status: 404 }));
  await assert.rejects(absent.client.publicDiscussion(ID), { code: 'not_found' });
  assert.deepEqual(absent.calls, [`${ORIGIN}${ROOT_PATH}`]);
  for (const [response, code] of [[new Response('{}', { status: 429 }), 'rate_limited'],
    [new Response('{}', { status: 404 }), 'not_found'], [Response.json({ ancestors: [REPLY] }), 'upstream']]) {
    const { client } = fakeClient(url => url.pathname === ROOT_PATH ? Response.json(STATUS) : response);
    await assert.rejects(client.publicDiscussion(ID), { code });
  }
  const empty = fakeClient(contextTransport(STATUS, []));
  assert.deepEqual(await empty.client.publicDiscussion(ID), { posts: [], error: '' });
  const oversize = fakeClient(contextTransport(STATUS, Array.from({ length: 30 }, (_, i) => ({ ...REPLY, id: String(100 + i) }))));
  assert.equal((await oversize.client.publicDiscussion(ID)).posts.length, 20);
});

test('same discussion deadline cancels a stalled second fetch', async () => {
  let contextSignal;
  const client = createFederatedClient({ timeoutMs: 50, fetchImpl(url, options) {
    if (url.pathname === ROOT_PATH) return Promise.resolve(Response.json(STATUS));
    assert.equal(url.pathname, `${ROOT_PATH}/context`);
    contextSignal = options.signal;
    return new Promise(() => {});
  } });
  const watchdog = setTimeout(() => {}, 200);
  try {
    await assert.rejects(client.publicDiscussion(ID), { code: 'timeout' });
    assert.equal(contextSignal?.aborted, true);
  } finally {
    clearTimeout(watchdog);
  }
});

test('isolated federation relay reprojects media and carries closed discussion route guards', async t => {
  const { client, calls } = fakeClient(url => {
    if (url.pathname.startsWith('/api/v1/accounts/')) return page([{ ...STATUS, media_attachments: [attachment()] }]);
    return contextTransport(STATUS, [REPLY])(url);
  });
  const wrapped = {
    ...client,
    async publicDiscussion(id, options) {
      const result = await client.publicDiscussion(id, options);
      return { ...result, raw: 'not exposed', posts: result.posts.map(post => ({ ...post, hidden: true })) };
    },
  };
  const server = await startFederatedRelay({ client: wrapped, port: 0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(server.address().address, '127.0.0.1');
  for (const [path, options, status, error] of [
    [DISCUSSION, { headers: { Origin: 'https://example.org' } }, 403, 'permission'],
    [DISCUSSION, { headers: { Host: 'example.org' } }, 403, 'permission'],
    [DISCUSSION, { headers: { 'Sec-Fetch-Site': 'same-origin' } }, 403, 'permission'],
    [DISCUSSION, { method: 'POST' }, 405, 'method_not_allowed'],
    [DISCUSSION, { headers: { 'Transfer-Encoding': 'chunked' } }, 400, 'invalid_input'],
    [`${DISCUSSION}&id=${ID}`, {}, 400, 'invalid_input'],
    [`${DISCUSSION}&token=secret`, {}, 400, 'invalid_input'],
    [`${DISCUSSION}#foo`, {}, 400, 'invalid_input'],
    [DISCUSSION.replace('id=', 'id=%31'), {}, 400, 'invalid_input'],
    ['/v1/public-discussion', {}, 400, 'invalid_input'],
    [DISCUSSION.replace('/v1/', '/v1//'), {}, 404, 'not_found'],
  ]) {
    const result = await send(server, path, options);
    assert.deepEqual(result.slice(0, 2), [status, { error }]);
    assert.equal(result[2]['access-control-allow-origin'], undefined);
    if (status === 405) assert.equal(result[2].allow, 'GET');
  }
  assert.deepEqual(calls, []);
  assert.deepEqual((await send(server, profileQuery)).slice(0, 2),
    [200, { posts: [{ ...POST, media: [MEDIA] }], nextCursor: '' }]);
  const [status, body, headers] = await send(server, DISCUSSION);
  assert.equal(status, 200);
  assert.deepEqual(body, { posts: [REPLY_POST], error: '' });
  assert.equal(headers['cache-control'], 'no-store');
  assert.deepEqual(calls, [LOOKUP, STATUSES, `${ORIGIN}${ROOT_PATH}`, `${ORIGIN}${ROOT_PATH}/context`]);
});

test('CLI requires exactly one explicit loopback proxy and refuses listener overrides', () => {
  const cli = fileURLToPath(new URL('./federated-relay.mjs', import.meta.url));
  for (const args of [[], ['--proxy', 'http://example.net:7897'], ['--proxy', 'http://127.0.0.1:65536'],
    ['--proxy', 'http://127.0.0.1:7897', '--port', '18948']]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 3000 });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /Usage:/);
  }
});
