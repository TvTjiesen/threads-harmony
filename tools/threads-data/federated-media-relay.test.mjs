import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';
import { startDevRelay } from './dev-relay.mjs';
import { startFederatedRelay } from './federated-relay.mjs';

const URL = 'https://files.mastodon.social/cache/media_attachments/files/117/672/309/298/591/954/small/61472ea7818694e1.jpg';
const urlPath = url => `/v1/public-media?url=${encodeURIComponent(url)}`;
const PATH = urlPath(URL);

async function start(t, options, startRelay = startFederatedRelay) {
  const server = await startRelay({ port: 0, ...options });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return server;
}

function send(server, path = PATH, { method = 'GET', headers } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method, headers, agent: false }, async res => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) });
      } catch (error) { reject(error); }
    });
    req.on('error', reject).end();
  });
}

function fixture(body = 'abcdef', status = 200, extra = {}) {
  return new Response(body, { status, headers: { 'Content-Type': 'image/jpeg', 'Content-Length': body.length, ...extra } });
}

test('isolates the route and rejects noncanonical URLs, browser requests, body and malformed ranges', async t => {
  let reached = 0;
  const mediaFetchImpl = async () => { reached++; return fixture(); };
  const legacy = await start(t, { mediaFetchImpl }, startDevRelay);
  const server = await start(t, { mediaFetchImpl });
  assert.equal((await send(legacy)).status, 404);
  for (const [path, options, status] of [
    [PATH, { method: 'HEAD' }, 405], [PATH, { headers: { Origin: 'https://outside.example' } }, 403],
    [PATH, { headers: { Host: 'localhost' } }, 403], [PATH, { headers: { 'Sec-Fetch-Mode': 'cors' } }, 403],
    [PATH, { headers: { 'Transfer-Encoding': 'chunked' } }, 400],
    [PATH, { headers: { Range: ['bytes=0-1', 'bytes=4-5'] } }, 400],
    ...['bytes=0-1,4-5', 'bytes=04-5', 'bytes=8-2', 'bytes=-0', 'bytes=9007199254740992-', 'bytes=-', 'items=0-1']
      .map(Range => [PATH, { headers: { Range } }, 400]),
    ...[URL.replace('https:', 'http:'), URL.replace('.social', '.social.evil.example'), URL.replace('.social', '.social:443'),
      URL.replace('files.', 'user@files.'), URL.replace('/cache/', '/'), URL.replace('.jpg', '.svg'), `${URL}#fragment`, `${URL}?q=x`]
      .map(url => [urlPath(url), {}, 400]),
    [`${PATH}&url=unused`, {}, 400], [PATH.replace('%3A', '%3a'), {}, 400], ['/v1/public-media?url=%C0%AF', {}, 400],
  ]) assert.equal((await send(server, path, options)).status, status, path);
  assert.equal(reached, 0);
});

test('streams only sanitized public bytes, forwards one range, and drops local credentials', async t => {
  const server = await start(t, { mediaFetchImpl: async (url, options) => {
    assert.equal(url, URL);
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.ok(options.signal instanceof AbortSignal);
    const range = options.headers.Range;
    assert.deepEqual(options.headers, { Accept: 'image/jpeg', 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) });
    if (range === 'bytes=2-4') return fixture('cde', 206, { 'Content-Range': 'bytes 2-4/6' });
    if (range === 'bytes=-2') return fixture('ef', 206, { 'Content-Range': 'bytes 4-5/6' });
    if (range === 'bytes=500-') return fixture('upstream message', 416, { 'Content-Range': 'bytes */6' });
    return fixture('abcdef', 200, { 'Set-Cookie': 'do-not-forward=x', 'Access-Control-Allow-Origin': '*' });
  } });
  for (const [range, status, expected, contentRange] of [
    ['', 200, 'abcdef'], ['bytes=0-', 200, 'abcdef'], ['bytes=2-4', 206, 'cde', 'bytes 2-4/6'],
    ['bytes=-2', 206, 'ef', 'bytes 4-5/6'], ['bytes=500-', 416, '{"error":"range_not_satisfiable"}', 'bytes */6'],
  ]) {
    const result = await send(server, PATH, { headers: { ...(range ? { Range: range } : {}),
      Authorization: 'Bearer local-only', Cookie: 'local-only=true', 'User-Agent': 'local-only' } });
    assert.equal(result.status, status);
    assert.equal(result.bytes.toString(), expected);
    assert.equal(result.headers['content-range'], contentRange);
    assert.equal(result.headers['content-length'], String(result.bytes.length));
    assert.equal(result.headers['content-type'], status === 416 ? 'application/json; charset=utf-8' : 'image/jpeg');
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.equal(result.headers['x-content-type-options'], 'nosniff');
    assert.equal(result.headers['set-cookie'], undefined);
    assert.equal(result.headers['access-control-allow-origin'], undefined);
  }
});

test('rejects redirects, unexpected types and range metadata, oversized objects, and body-size lies', async t => {
  let response;
  const server = await start(t, { mediaFetchImpl: async () => response });
  for (const [r, range, status] of [
    [Response.redirect('https://outside.example/'), '', 502], [fixture('abc', 200, { 'Content-Type': 'text/html' }), '', 502],
    [fixture('abc', 200, { 'Content-Encoding': 'gzip' }), '', 502],
    [fixture('abc', 200, { 'Content-Length': 33 * 1024 * 1024 }), '', 413],
    [fixture('abc', 206, { 'Content-Range': 'bytes 0-2/34500000' }), 'bytes=0-2', 413],
    [fixture('abc', 206, { 'Content-Range': 'bytes 0-2/6' }), 'bytes=1-3', 502],
    [fixture('abc', 206, { 'Content-Range': 'bytes 0-2/6' }), '', 502],
    [fixture('abc', 206, { 'Content-Range': 'bytes 0-2/2' }), 'bytes=0-2', 502],
    [fixture('abc', 206, { 'Content-Range': 'bytes 0-2/6', 'Content-Length': '2' }), 'bytes=0-2', 502],
    [new Response('abc', { headers: { 'Content-Type': 'image/jpeg' } }), '', 502],
    [fixture('abc', 429), '', 429], [fixture('abc', 404), '', 404],
  ]) {
    response = r;
    assert.equal((await send(server, PATH, { headers: range ? { Range: range } : {} })).status, status);
  }
  response = fixture('abcdef', 200, { 'Content-Length': '4' });
  await assert.rejects(send(server));
  response = fixture('abc', 200, { 'Content-Length': '4' });
  await assert.rejects(send(server));
});

test('times out abort-ignoring requests that never return headers without releasing their slots', async t => {
  const signals = [];
  const server = await start(t, { upstreamTimeoutMs: 40, mediaFetchImpl: async (_url, { signal }) => {
    signals.push(signal);
    return new Promise(() => {});
  } });
  const results = await Promise.all(Array.from({ length: 5 }, () => send(server)));
  assert.deepEqual(results.map(r => r.status).sort(), [429, 504, 504, 504, 504]);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal((await send(server)).status, 429);
});
