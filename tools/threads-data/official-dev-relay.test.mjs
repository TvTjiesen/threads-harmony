import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { startOfficialRelay, projectOfficialPage } from './official-dev-relay.mjs';

const post = { id: '900719925474099312345', username: 'threads', text: '公开正文', permalink: 'https://www.threads.com/@threads/post/Ab_12', timestamp: '', mediaType: 'text', source: 'threads-public-web' };
const page = { source: 'threads-public-web', scope: 'profile', posts: [post], nextCursor: '', pagination: 'unverified', error: '' };
const target = '/v1/official/profile?username=threads';
async function serverFor(t, options = {}) {
  const server = await startOfficialRelay({ client: { load: async () => page }, port: 0, ...options });
  t.after(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; });
  return server;
}
function send(server, path = target, { method = 'GET', headers, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method, headers, agent: false }, res => {
      let raw = ''; res.setEncoding('utf8'); res.on('data', chunk => { raw += chunk; }); res.on('error', reject);
      res.on('end', () => { try { resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(raw) }); } catch (error) { reject(error); } });
    });
    req.on('error', reject); req.end(body);
  });
}

test('official relay preserves provenance and long IDs and strips all unrecognized fields', async t => {
  const calls = [];
  const server = await serverFor(t, { client: { load: async (input, { signal }) => {
    assert.ok(signal instanceof AbortSignal); calls.push(input);
    return { ...page, cookie: 'private-cookie', posts: [{ ...post, access_token: 'private-token' }] };
  } } });
  assert.equal(server.address().address, '127.0.0.1');
  const result = await send(server);
  assert.equal(result.status, 200); assert.deepEqual(result.body, page);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal(result.headers['access-control-allow-origin'], undefined);
  assert.deepEqual(calls, [{ scope: 'profile', username: 'threads' }]);
  assert.doesNotMatch(JSON.stringify(result), /private-|cookie|access_token/);
});

test('post and reply contracts cannot cross authors, codes, sources or duplicate the main post', async t => {
  const detail = { ...page, scope: 'post', post, replies: [{ ...post, id: '12345', username: 'reader', permalink: 'https://www.threads.com/@reader/post/Reply' }], posts: undefined, pagination: 'login_required' };
  const server = await serverFor(t, { client: { load: async () => detail } });
  const result = await send(server, '/v1/official/post?username=threads&code=Ab_12');
  assert.equal(result.status, 200); assert.equal(result.body.replies.length, 1); assert.equal(result.body.pagination, 'login_required');
  assert.equal('posts' in result.body, false);
  for (const value of [
    { ...detail, source: 'federated' }, { ...detail, post: { ...post, username: 'other' } },
    { ...detail, replies: [post] }, { ...detail, nextCursor: 'sensitive-cursor' },
    { ...detail, post: { ...post, permalink: post.permalink + '?secret=token' } },
  ]) assert.throws(() => projectOfficialPage(value, { scope: 'post', username: 'threads', code: 'Ab_12' }), /upstream/);
});

test('rejects browser origins, spoofed hosts, account routes, query injection and writes before upstream', async t => {
  let calls = 0;
  const server = await serverFor(t, { client: { load: async () => { calls++; return page; } } });
  for (const headers of [{ Host: 'foreign.test' }, { Origin: '' }, { Origin: 'null' }, { Referer: 'https://www.threads.com/' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    assert.equal((await send(server, target, { headers })).status, 403);
  }
  for (const path of [target + '&username=other', target + '&cookie=secret', target + '&cursor=abc', '/v1/official/profile?username=..%2Fevil', target + '?code=x', '/v1/official/post?username=threads&code=..%2Fbad', '/v1/official/profile?username=%', '/v1/official/profile?username=']) {
    assert.equal((await send(server, path)).status, 400, path);
  }
  assert.equal((await send(server, '/v1/account')).status, 404);
  assert.equal((await send(server, target, { method: 'POST' })).status, 405);
  assert.equal((await send(server, target, { headers: { 'Content-Length': '1' }, body: 'x' })).status, 400);
  assert.equal(calls, 0);
});

test('known failures are fixed messages and raw protocol errors cannot leak', async t => {
  for (const [code, status] of [['login_required', 401], ['unavailable', 404], ['rate_limited', 429], ['network', 502], ['timeout', 504], ['secret-from-browser', 502]]) {
    const server = await serverFor(t, { client: { load: async () => { throw Object.assign(new Error('private-secret'), { code }); } } });
    const result = await send(server);
    assert.equal(result.status, status); assert.deepEqual(result.body, { error: status === 502 && code === 'secret-from-browser' ? 'upstream' : code });
    assert.doesNotMatch(JSON.stringify(result), /private-secret|secret-from-browser/);
  }
});

test('time limits abort upstream and concurrency counts work until it actually settles', async t => {
  let entered;
  let release;
  let receivedSignal;
  const started = new Promise(resolve => { entered = resolve; });
  const work = new Promise(resolve => { release = resolve; });
  const server = await serverFor(t, { timeoutMs: 100, maxConcurrent: 1, client: { load: async (_input, { signal }) => { receivedSignal = signal; entered(); await work; return page; } } });
  const first = send(server); await started;
  assert.equal((await send(server)).status, 429);
  assert.equal((await first).status, 504); assert.equal(receivedSignal.aborted, true);
  assert.equal((await send(server)).status, 429);
  release();
});
