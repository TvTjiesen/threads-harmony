import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = readFileSync(new URL('../../app/entry/src/main/ets/model/FederatedFeed.ets', import.meta.url), 'utf8');
const federation = readFileSync(new URL('../../app/entry/src/main/ets/model/ThreadsFederation.ets', import.meta.url), 'utf8');
const localModule = `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(federation).replace(/^import .*\n/gm, ''))}`;
const { decodeFederatedAuthors, mergeFederatedBatch } = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source).replace("'./ThreadsFederation'", JSON.stringify(localModule)))}`);
const post = (id, username, timestamp) => ({ id, username, timestamp });
const page = (author, posts, nextCursor = '', error = '') => ({ author, page: { posts, nextCursor, error } });

test('saved subscriptions are normalized, deduplicated, validated and limited to six', () => {
  assert.deepEqual(decodeFederatedAuthors(JSON.stringify([' @Threads ', 'threads', ' bad name ', 1, 'mosseri', 'zuck', 'a', 'b', 'c', 'd'])),
    ['threads', 'mosseri', 'zuck', 'a', 'b', 'c']);
  assert.deepEqual(decodeFederatedAuthors('broken'), []);
  assert.deepEqual(decodeFederatedAuthors(' '.repeat(1025)), []);
});

test('merges subscribers chronologically, suppresses duplicates and ignores cross-author rows', () => {
  const a = post('10', 'Threads', '2026-11-25T08:00Z');
  const b = post('20', 'mosseri', '2026-11-26T08:00Z');
  const result = mergeFederatedBatch([a], [], [page('threads', [a, post('90', 'other', '2026')], '123'), page('mosseri', [b])]);
  assert.deepEqual(result.posts, [b, a]);
  assert.deepEqual(result.cursors, [{ author: 'threads', cursor: '123', finished: false }, { author: 'mosseri', cursor: '', finished: true }]);
});

test('append preserves failed author cursors, stops a repeated cursor and bounds retained posts', () => {
  const prior = Array.from({ length: 120 }, (_, i) => post(String(i + 1), 'threads', '2026-11-25T08:00Z'));
  const newer = post('131', 'threads', '2026-11-26T08:00Z');
  const state = [{ author: 'threads', cursor: '123', finished: false }, { author: 'mosseri', cursor: '456', finished: false }];
  const result = mergeFederatedBatch(prior, state, [page('threads', [newer], '123'), page('mosseri', [], '', 'offline')]);
  assert.equal(result.posts.length, 120);
  assert.equal(result.posts[0], newer);
  assert.deepEqual(result.failedAuthors, ['mosseri']);
  assert.deepEqual(result.cursors, [{ ...state[0], finished: true }, state[1]]);
});

test('refresh replaces successful authors, retains failed authors and restarts pagination at the new first page', () => {
  const oldThreads = post('10', 'threads', '2026-11-24T08:00Z');
  const oldMosseri = post('20', 'mosseri', '2026-11-25T08:00Z');
  const freshThreads = post('30', 'threads', '2026-11-26T08:00Z');
  const state = [{ author: 'threads', cursor: '123', finished: true }, { author: 'mosseri', cursor: '456', finished: false }];
  const refreshed = mergeFederatedBatch([oldThreads, oldMosseri], state,
    [page('threads', [freshThreads], '123'), page('mosseri', [], '', 'offline')], true);
  assert.deepEqual(refreshed.posts, [freshThreads, oldMosseri]);
  assert.deepEqual(refreshed.failedAuthors, ['mosseri']);
  assert.deepEqual(refreshed.cursors, [{ ...state[0], finished: false }, state[1]]);

  const empty = mergeFederatedBatch(refreshed.posts, refreshed.cursors, [page('threads', []), page('mosseri', [], '', 'offline')], true);
  assert.deepEqual(empty.posts, [oldMosseri]);
  assert.deepEqual(empty.cursors, [{ author: 'threads', cursor: '', finished: true }, state[1]]);
});
