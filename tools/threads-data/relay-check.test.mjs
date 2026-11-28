import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkThreadsAccess, checkThreadsNetwork, parseRelayArgs } from './relay-check.mjs';

test('CLI only accepts explicit loopback HTTP proxies and one check mode', () => {
  assert.deepEqual(parseRelayArgs([]), { port: 18948, proxy: '', mode: 'serve' });
  assert.deepEqual(parseRelayArgs(['--proxy', 'http://127.0.0.1:7897/', '--check-network']),
    { port: 18948, proxy: 'http://127.0.0.1:7897', mode: 'check-network' });
  assert.equal(parseRelayArgs(['--port', '12345']).port, 12345);
  for (const value of ['http://localhost:7897', 'http://127.0.0.1:65536', 'http://user@127.0.0.1:7897',
    'https://127.0.0.1:7897', 'http://127.0.0.1:7897/?extra', 'http://example.com:7897']) {
    assert.equal(parseRelayArgs(['--proxy', value]), null);
  }
  assert.equal(parseRelayArgs(['--check-network', '--check-access']), null);
  assert.equal(parseRelayArgs(['--check-access', '--port', '12345']), null);
  assert.equal(parseRelayArgs(['--port', '12345', '--port', '12345']), null);
});

test('network probe recognizes the live OAuth challenge, without sending a Bearer token', async () => {
  const oauth = { error: { type: 'OAuthException', code: 190, message: 'never reported' } };
  const result = await checkThreadsNetwork(async (url, options) => {
    assert.equal(url, 'https://graph.threads.com/me?fields=id,username');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(options.headers, { Accept: 'application/json' });
    return Response.json(oauth, { status: 400 });
  });
  assert.deepEqual(result, { reachable: true, http: 400, code: 'authorization_required' });
  assert.deepEqual(await checkThreadsNetwork(async () => Response.json({}, { status: 400 })),
    { reachable: false, http: 400, code: 'unexpected_response' });
  assert.deepEqual(await checkThreadsNetwork(async () => { throw Error('private'); }),
    { reachable: false, code: 'network_or_invalid_response' });
});

test('access check stops without an account and reports operation results with no returned data', async () => {
  let queries = 0;
  const client = {
    account() { throw { code: 'unconfigured', message: 'private' }; },
    search() { queries++; throw { code: 'permission', message: 'private' }; },
    profilePosts() { queries++; return { posts: [{ id: 'private', text: 'private' }] }; },
  };
  assert.deepEqual(await checkThreadsAccess(client), [{ name: 'account', ok: false, code: 'unconfigured' }]);
  assert.equal(queries, 0);
  client.account = () => ({ id: 'private', username: 'private' });
  assert.deepEqual(await checkThreadsAccess(client), [
    { name: 'account', ok: true }, { name: 'keyword', ok: false, code: 'permission' },
    { name: 'profile', ok: true, count: 1 },
  ]);
  assert.equal(queries, 2);
});
