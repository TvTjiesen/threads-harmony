import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import { createOfficialBrowserClient } from './official-browser-client.mjs';

const profileInput = { scope: 'profile', username: 'threads' };
const postInput = { scope: 'post', username: 'threads', code: 'DgX0n4kJSaS' };
const secret = 'secret-cookie-token-private-payload';
const publicPage = {
  source: 'threads-public-web', scope: 'profile', posts: [{ id: '123', username: 'threads',
    text: '中文正文 😀 更多回复', permalink: 'https://www.threads.com/@threads/post/code',
    timestamp: '', mediaType: 'text', source: 'threads-public-web' }],
  nextCursor: '', pagination: 'unverified', error: ''
};
const toolText = text => ({ content: [{ type: 'text', text }] });
const evaluation = value => toolText('```json\n' + JSON.stringify(value) + '\n```');
const fixedError = code => error => error instanceof Error && error.message === code && error.code === code &&
  !String(error.stack).includes(secret);

function fixture(t, { handler, splitBytes = 0, timeoutMs = 2000, headless = true, spawnError } = {}) {
  const messages = [];
  const spawns = [];
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.kills = 0;
  function exit(code = 0) {
    if (child.exitCode !== null) return;
    child.exitCode = code;
    child.emit('exit', code, null);
  }
  function emitRaw(value) {
    const bytes = Buffer.from(value);
    if (!splitBytes) { child.stdout.emit('data', bytes); return; }
    for (let index = 0; index < bytes.length; index += splitBytes) {
      child.stdout.emit('data', bytes.subarray(index, index + splitBytes));
    }
  }
  function respond(request, result) {
    emitRaw(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n');
  }
  let pageId = 6;
  function defaultResult(request) {
    if (request.method === 'initialize') return { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake', version: '1' } };
    if (request.method !== 'tools/call') return undefined;
    const { name, arguments: args } = request.params;
    if (name === 'new_page') return toolText(`## Pages\n1: blank (about:blank)\n${++pageId}: Threads (${args.url}) [selected]`);
    if (name === 'evaluate_script') return evaluation({ ok: true, page: publicPage });
    if (name === 'close_page') return toolText('closed');
    throw new Error('unexpected fake method');
  }
  let pendingText = '';
  child.stdin = new Writable({
    write(chunk, _encoding, callback) {
      pendingText += chunk.toString('utf8');
      const complete = pendingText.split('\n');
      pendingText = complete.pop();
      for (const line of complete) {
        const request = JSON.parse(line);
        messages.push(request);
        queueMicrotask(() => {
          if (!Object.hasOwn(request, 'id')) return;
          const result = handler ? handler(request, { child, respond, emitRaw, defaultResult }) : defaultResult(request);
          if (result !== undefined) respond(request, result);
        });
      }
      callback();
    },
    final(callback) { callback(); queueMicrotask(() => exit()); }
  });
  child.kill = () => { child.kills++; queueMicrotask(() => exit(1)); return true; };
  const client = createOfficialBrowserClient({ entry: '/fake/browser-mcp.mjs', executablePath: '/fake/chrome',
    profileDir: '/fake/public-profile', timeoutMs, headless,
    spawnImpl(...args) { spawns.push(args); if (spawnError) throw spawnError; return child; }
  });
  t.after(() => client.close());
  return { client, child, messages, spawns, emitRaw, respond };
}
const calls = fixture => fixture.messages.filter(message => message.method === 'tools/call');

test('decodes byte-split UTF-8 Chinese and emoji through MCP without corruption and closes its page', async t => {
  const fake = fixture(t, { splitBytes: 1 });
  const result = await fake.client.load(profileInput);
  assert.deepEqual(result, publicPage);
  assert.equal(result.posts[0].text, '中文正文 😀 更多回复');
  assert.deepEqual(calls(fake).map(request => request.params.name), ['new_page', 'evaluate_script', 'close_page']);
  assert.equal(calls(fake)[0].params.arguments.url, 'https://www.threads.com/@threads');
  assert.equal(calls(fake)[0].params.arguments.background, true);
  assert.equal(calls(fake)[1].params.arguments.pageId, 7);
  assert.equal(calls(fake)[1].params.arguments.waitForStableDom, false);
  assert.equal(calls(fake)[2].params.arguments.pageId, 7);
  assert.equal(fake.messages[0].method, 'initialize');
  assert.equal(fake.messages[1].method, 'notifications/initialized');
  assert.equal(fake.spawns.length, 1);
  assert.deepEqual(fake.spawns[0][1], ['/fake/browser-mcp.mjs', '--executablePath=/fake/chrome',
    '--userDataDir=/fake/public-profile', '--headless', '--no-usage-statistics', '--no-performance-crux', '--redactNetworkHeaders']);
  assert.deepEqual(fake.spawns[0][2].stdio, ['pipe', 'pipe', 'pipe']);
  assert.ok(Object.keys(fake.spawns[0][2].env).every(key =>
    /^(PATH|PATHEXT|SystemRoot|WINDIR|COMSPEC|TEMP|TMP|LOCALAPPDATA|APPDATA|USERPROFILE|HOME|LANG|LC_ALL)$/i.test(key)));
});

test('prefers structured pages with exact URL and selected state over conflicting display text', async t => {
  const fake = fixture(t, { handler(request, api) {
    if (request.params?.name !== 'new_page') return api.defaultResult(request);
    const url = request.params.arguments.url;
    return { ...toolText(`99: old title (${url}) [selected]`), structuredContent: { pages: [
      { id: 11, url, selected: false }, { id: 12, url: 'https://www.threads.com/@other', selected: true },
      { id: 14, url, selected: true }
    ] } };
  } });
  assert.deepEqual(await fake.client.load(profileInput), publicPage);
  assert.equal(calls(fake)[1].params.arguments.pageId, 14);
  assert.equal(calls(fake)[2].params.arguments.pageId, 14);
});

test('accepts an untitled new page response and closes the same selected page', async t => {
  const fake = fixture(t, { handler(request, api) {
    if (request.params?.name !== 'new_page') return api.defaultResult(request);
    return toolText(`## Pages\n1: about:blank\n18: ${request.params.arguments.url} [selected]`);
  } });
  assert.deepEqual(await fake.client.load(profileInput), publicPage);
  assert.equal(calls(fake)[1].params.arguments.pageId, 18);
  assert.equal(calls(fake)[2].params.arguments.pageId, 18);
});

test('serializes concurrent loads until extraction and close complete, with one initialization', async t => {
  let releaseFirst;
  let entered;
  const firstEvaluation = new Promise(resolve => { entered = resolve; });
  let evaluations = 0;
  const fake = fixture(t, { handler(request, api) {
    if (request.params?.name === 'evaluate_script' && ++evaluations === 1) {
      releaseFirst = () => api.respond(request, evaluation({ ok: true, page: publicPage }));
      entered();
      return undefined;
    }
    return api.defaultResult(request);
  } });
  const first = fake.client.load(profileInput);
  const second = fake.client.load(postInput);
  await firstEvaluation;
  assert.deepEqual(calls(fake).map(request => request.params.name), ['new_page', 'evaluate_script']);
  releaseFirst();
  assert.deepEqual(await Promise.all([first, second]), [publicPage, publicPage]);
  assert.deepEqual(calls(fake).map(request => request.params.name),
    ['new_page', 'evaluate_script', 'close_page', 'new_page', 'evaluate_script', 'close_page']);
  assert.equal(fake.messages.filter(request => request.method === 'initialize').length, 1);
  const newPage = calls(fake)[3].params.arguments;
  assert.equal(newPage.url, 'https://www.threads.com/@threads/post/DgX0n4kJSaS');
  const script = calls(fake)[4].params.arguments.function;
  assert.ok(script.includes('extractOfficialPublicPage'));
  assert.ok(script.includes(JSON.stringify(postInput)));
  assert.equal(calls(fake)[5].params.arguments.pageId, 8);
});

test('AbortSignal cancellation notifies only the pending request and closes its opened page', async t => {
  const controller = new AbortController();
  let entered;
  const evaluating = new Promise(resolve => { entered = resolve; });
  let pending;
  const fake = fixture(t, { handler(request, api) {
    if (request.params?.name === 'evaluate_script') { pending = request; entered(); return undefined; }
    return api.defaultResult(request);
  } });
  const result = fake.client.load(profileInput, { signal: controller.signal });
  const rejected = assert.rejects(result, fixedError('timeout'));
  await evaluating;
  controller.abort(new Error(secret));
  await rejected;
  const cancelled = fake.messages.find(request => request.method === 'notifications/cancelled');
  assert.deepEqual(cancelled.params, { requestId: pending.id, reason: 'Request cancelled' });
  assert.equal(calls(fake).at(-1).params.name, 'close_page');
  fake.respond(pending, evaluation({ ok: true, page: { secret } }));
});

test('request timeout emits fixed cancellation and closes the page', async t => {
  const fake = fixture(t, { timeoutMs: 25, handler(request, api) {
    return request.params?.name === 'evaluate_script' ? undefined : api.defaultResult(request);
  } });
  await assert.rejects(fake.client.load(profileInput), fixedError('timeout'));
  assert.equal(fake.messages.filter(request => request.method === 'notifications/cancelled').length, 1);
  assert.equal(calls(fake).at(-1).params.name, 'close_page');
});

test('public extractor fixed errors survive transport while unexpected codes never leak', async t => {
  for (const [code, expected] of [['invalid_input', 'invalid_input'], ['unavailable', 'unavailable'],
    ['login_required', 'login_required'], ['upstream', 'upstream'], [secret, 'upstream']]) {
    await t.test(code === secret ? 'unknown code' : code, async t => {
      const fake = fixture(t, { handler(request, api) {
        return request.params?.name === 'evaluate_script' ? evaluation({ ok: false, code, payload: secret }) : api.defaultResult(request);
      } });
      await assert.rejects(fake.client.load(profileInput), fixedError(expected));
      assert.equal(calls(fake).at(-1).params.name, 'close_page');
    });
  }
});

test('MCP RPC errors, tool failures, bad JSON and missing result produce fixed upstream errors', async t => {
  const cases = [
    ['rpc error', (request, api) => { api.emitRaw(JSON.stringify({ jsonrpc: '2.0', id: request.id,
      error: { code: -32603, message: secret, data: secret } }) + '\n'); }],
    ['tool error', () => ({ isError: true, content: [{ type: 'text', text: secret }] })],
    ['bad JSON', () => toolText('```json\n{"secret":\n```')],
    ['missing result', () => toolText(secret)],
    ['oversized JSON', () => toolText('```json\n' + JSON.stringify({ ok: true, secret: secret.repeat(10000) }) + '\n```')]
  ];
  for (const [name, response] of cases) {
    await t.test(name, async t => {
      const fake = fixture(t, { handler(request, api) {
        return request.params?.name === 'evaluate_script' ? response(request, api) : api.defaultResult(request);
      } });
      await assert.rejects(fake.client.load(profileInput), fixedError('upstream'));
      assert.equal(calls(fake).at(-1).params.name, 'close_page');
    });
  }
});

test('malformed or oversized stdio response fails safely and terminates the child', async t => {
  for (const [name, line] of [['malformed', secret + '\n'], ['oversized', 'x'.repeat(2 * 1024 * 1024 + 1)]]) {
    await t.test(name, async t => {
      const fake = fixture(t, { handler(request, api) {
        if (request.params?.name !== 'evaluate_script') return api.defaultResult(request);
        api.emitRaw(line);
      } });
      await assert.rejects(fake.client.load(profileInput), fixedError('upstream'));
      assert.equal(fake.child.kills, 1);
    });
  }
});

test('child error and unexpected exit map to fixed errors without stderr leakage', async t => {
  for (const [event, expected] of [['error', 'network'], ['exit', 'unavailable']]) {
    await t.test(event, async t => {
      const fake = fixture(t, { handler(request, api) {
        if (request.params?.name !== 'evaluate_script') return api.defaultResult(request);
        api.child.stderr.emit('data', Buffer.from(secret));
        api.child.emit(event, new Error(secret));
      } });
      await assert.rejects(fake.client.load(profileInput), fixedError(expected));
    });
  }
});

test('close ends stdio once and rejects an in-flight call without exposing payloads', async t => {
  let entered;
  const evaluating = new Promise(resolve => { entered = resolve; });
  const fake = fixture(t, { handler(request, api) {
    if (request.params?.name === 'evaluate_script') { entered(); return undefined; }
    return api.defaultResult(request);
  } });
  const loaded = fake.client.load(profileInput);
  const rejected = assert.rejects(loaded, fixedError('unavailable'));
  await evaluating;
  await fake.client.close();
  await rejected;
  assert.equal(fake.child.stdin.writableEnded, true);
  assert.equal(fake.child.exitCode, 0);
  await fake.client.close();
  await assert.rejects(fake.client.load(profileInput), fixedError('unavailable'));
  assert.equal(fake.spawns.length, 1);
});

test('invalid configuration and invalid load inputs never spawn a browser', async t => {
  let spawned = 0;
  for (const options of [{}, { entry: 'a', executablePath: 'b', profileDir: 'c\nsecret' },
    { entry: '', executablePath: 'b', profileDir: 'c' }]) {
    assert.throws(() => createOfficialBrowserClient({ ...options, spawnImpl() { spawned++; } }), fixedError('invalid_input'));
  }
  assert.equal(spawned, 0);
  const fake = fixture(t);
  for (const input of [null, {}, { ...profileInput, scope: 'feed' },
    { ...profileInput, username: '../secret' }, { ...profileInput, username: 'a'.repeat(31) },
    { ...profileInput, username: 123 }, { ...profileInput, username: ['threads'] },
    { ...profileInput, username: 'threads\n' }, { ...profileInput, username: 'threads\r' },
    { ...postInput, code: undefined }, { ...postInput, code: '../secret' },
    { ...postInput, code: 'a'.repeat(101) }, { ...postInput, code: 123 }, { ...postInput, code: 'abc\n' }]) {
    await assert.rejects(fake.client.load(input), fixedError('invalid_input'));
  }
  assert.equal(fake.spawns.length, 0);
});

test('visible mode keeps the dedicated browser profile and disables headless explicitly', async t => {
  const fake = fixture(t, { headless: false });
  await fake.client.load(profileInput);
  assert.ok(fake.spawns[0][1].includes('--headless=false'));
  assert.ok(fake.spawns[0][1].includes('--userDataDir=/fake/public-profile'));
  assert.throws(() => createOfficialBrowserClient({ entry: 'a', executablePath: 'b', profileDir: 'c', headless: 'false' }), fixedError('invalid_input'));
});

test('manual login opens a visible official home page without evaluating or closing it', async t => {
  const fake = fixture(t, { headless: false });
  await fake.client.openLoginPage();
  assert.deepEqual(calls(fake).map(item => item.params), [{ name: 'new_page', arguments: {
    url: 'https://www.threads.com/', background: false, timeout: 40000
  } }]);
  const hidden = fixture(t);
  await assert.rejects(hidden.client.openLoginPage(), fixedError('invalid_input'));
  assert.equal(hidden.spawns.length, 0);
});

test('synchronous spawn errors are mapped to fixed network errors', async t => {
  const fake = fixture(t, { spawnError: new Error(secret) });
  await assert.rejects(fake.client.load(profileInput), fixedError('network'));
  assert.equal(fake.spawns.length, 1);
});
