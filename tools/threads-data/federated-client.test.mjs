import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { get } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startDevRelay } from './dev-relay.mjs';
import { createFederatedClient } from './federated-client.mjs';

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

test('plugs into the existing loopback relay without a token', async t => {
  const { client, calls } = fakeClient(() => page([STATUS]));
  const server = await startDevRelay({ client, port: 0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(server.address().address, '127.0.0.1');
  const target = `http://${server.address().address}:${server.address().port}/v1/public-posts`;
  const request = mode => new Promise((resolve, reject) => {
    get(`${target}?mode=${mode}&q=threads`, { agent: false }, async response => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve([response.statusCode, JSON.parse(Buffer.concat(chunks).toString('utf8'))]);
      } catch (error) {
        reject(error);
      }
    }).on('error', reject);
  });
  assert.deepEqual(await request('profile'), [200, { posts: [POST], nextCursor: '' }]);
  assert.deepEqual(await request('search'), [400, { error: 'invalid_input' }]);
  assert.deepEqual(calls, [LOOKUP, STATUSES]);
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
