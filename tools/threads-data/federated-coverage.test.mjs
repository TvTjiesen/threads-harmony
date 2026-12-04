import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const src = readFileSync(new URL('../../app/entry/src/main/ets/model/ThreadsFederation.ets', import.meta.url), 'utf8');
const code = stripTypeScriptTypes(src).replace(/^import [^\n]*\n/gm, '').replace(/^export /gm, '') +
  '\n({ FEDERATED_NODES, mergeDirectNodePages, federatedPostKey, requestDirectThreadsPostsAll });';
const vm = (fetcher) => runInNewContext(code, {
  http: { RequestMethod: { GET: 'GET' }, HttpDataType: { STRING: 'STRING' },
    createHttp: () => ({ request: async (url, options) => fetcher(url, options), destroy() {} }) },
  Date: { now: () => 0, parse: Date.parse }, setTimeout, clearTimeout
});
const canonical = 'https://www.threads.com/@threads/post/ABCxyz';
const post = (id, source, permalink = canonical, timestamp = '2026-11-29T10:00:00.000Z') =>
  ({ id, username: 'threads', text: id, permalink, timestamp, mediaType: 'TEXT_POST', source });
test('same official permalink dedupes while retaining the selected node-local ID', () => {
  const m = vm(() => {});
  const result = m.mergeDirectNodePages([
    { source: 'mastodon.social', page: { posts: [post('100', 'mastodon.social')], nextCursor: '99', error: '' } },
    { source: 'fosstodon.org', page: { posts: [post('777', 'fosstodon.org')], nextCursor: '776', error: '' } },
    { source: 'social.vivaldi.net', page: { posts: [post('555', 'social.vivaldi.net', 'https://www.threads.com/@threads/post/Other')], nextCursor: '', error: '' } }
  ], '');
  assert.equal(result.posts.length, 2);
  assert.equal(result.posts[0].id, '100');
  assert.equal(result.posts[0].source, 'mastodon.social');
  assert.match(result.nextCursor, /mastodon\.social=99/);
  assert.match(result.nextCursor, /fosstodon\.org=776/);
  assert.match(result.nextCursor, /social\.vivaldi\.net=-/);
});
test('per-node cursor advances independently and does not issue requests for exhausted nodes', async () => {
  const calls = [];
  const m = vm(async (url) => {
    calls.push(url);
    const host = new URL(url).host;
    const accountId = host === 'mastodon.social' ? '10' : host === 'fosstodon.org' ? '20' : '30';
    if (url.includes('/lookup?')) return { responseCode: 200, header: {}, result: JSON.stringify({
      id: accountId, username: 'threads', acct: 'threads@threads.net', uri: 'https://threads.net/ap/users/17841459227751075/'
    }) };
    const baseId = host === 'mastodon.social' ? '100' : host === 'fosstodon.org' ? '200' : '300';
    const id = new URL(url).searchParams.has('max_id') ? String(Number(baseId) - 10) : baseId;
    const status = { id, account: { id: accountId, username: 'threads', acct: 'threads@threads.net',
      uri: 'https://threads.net/ap/users/17841459227751075/' }, visibility: 'public', reblog: null,
      uri: `https://threads.net/ap/users/17841459227751075/post/${id}`,
      url: `https://www.threads.com/@threads/post/${id}`, content: `<p>${id}</p>`,
      created_at: `2026-11-29T10:0${id === baseId ? '0' : '1'}:00.000Z`, media_attachments: [] };
    const link = `<https://${host}/api/v1/accounts/${accountId}/statuses?max_id=${id}>; rel="next"`;
    return { responseCode: 200, header: { link }, result: JSON.stringify([status]) };
  });
  const first = await m.requestDirectThreadsPostsAll('threads', '');
  assert.equal(first.posts.length, 3);
  assert.equal(new Set(first.posts.map(p => p.id)).size, 3);
  calls.length = 0;
  const second = await m.requestDirectThreadsPostsAll('threads', first.nextCursor);
  assert.equal(second.posts.length, 3);
  assert.equal(new Set(second.posts.map(p => `${p.source}:${p.id}`)).size, 3);
  assert.equal(calls.length, 6);
  assert.ok(calls.some(x => x.includes('mastodon.social') && x.includes('max_id=100')));
});
test('a failed node does not erase its cursor and reports an available partial merge', () => {
  const m = vm(() => {});
  const result = m.mergeDirectNodePages([
    { source: 'mastodon.social', page: { posts: [post('100', 'mastodon.social')], nextCursor: '99', error: '' } },
    { source: 'fosstodon.org', page: { posts: [], nextCursor: '', error: 'offline' } },
    { source: 'social.vivaldi.net', page: { posts: [], nextCursor: '', error: '' } }
  ], 'mastodon.social=90|fosstodon.org=80|social.vivaldi.net=-');
  assert.equal(result.posts.length, 1);
  assert.match(result.nextCursor, /mastodon\.social=99/);
  assert.match(result.nextCursor, /fosstodon\.org=!/);
  assert.match(result.nextCursor, /social\.vivaldi\.net=-/);
});
