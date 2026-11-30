import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePublicProfileHtml } from './parse-public-profile-html.mjs';

const post = (changes = {}) => ({
  pk: '900719925474099312345', code: 'AbCd_123', user: { username: 'threads' },
  caption: { text: 'A public post' }, taken_at: 1700000000, media_type: 1, ...changes
});
const html = value => `<script type="application/json" data-sjs>${JSON.stringify(value)}</script>`;

test('finds nested SSR posts, preserves long IDs, deduplicates and emits only the public model', () => {
  const payload = post({ cookie: 'secret-cookie', access_token: 'secret-token', user: { username: 'threads', email: 'private@example.com' } });
  const result = parsePublicProfileHtml(html({ require: [['handle', null, [{ __bbox: { result: { data: { thread_items: [{ post: payload }, { post: payload }] } } } }]]] }), 'threads');
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].id, '900719925474099312345');
  assert.equal(result.posts[0].timestamp, '2023-11-14T22:13:20.000Z');
  assert.equal(result.posts[0].permalink, 'https://www.threads.com/@threads/post/AbCd_123');
  assert.equal(result.pagination, 'unverified');
  assert.equal(result.nextCursor, '');
  assert.doesNotMatch(JSON.stringify(result), /secret-|private@example|access_token|cookie/);
});

test('filters other authors, unsafe numeric IDs and invalid post codes', () => {
  const result = parsePublicProfileHtml(html([post({ user: { username: 'other' } }), post({ pk: 9007199254740992 }), post({ code: '../bad' }), post({ user: { username: 'THREADS' } })]), 'threads');
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].username, 'THREADS');
});

test('does not execute scripts or parse unrelated script types', () => {
  const input = `<script>throw new Error('must not execute')</script><script type="text/javascript">${JSON.stringify(post())}</script><script type='application/json'>{invalid}</script>`;
  assert.equal(parsePublicProfileHtml(input, 'threads').error, 'no_public_posts');
  assert.equal(parsePublicProfileHtml('<h1>Log in</h1>', 'threads').posts.length, 0);
});

test('bounds content and validates input before parsing', () => {
  assert.throws(() => parsePublicProfileHtml('x'.repeat(4 * 1024 * 1024 + 1), 'threads'), /invalid_input/);
  assert.throws(() => parsePublicProfileHtml('', '../bad'), /invalid_input/);
  assert.throws(() => parsePublicProfileHtml(html(post()).repeat(257), 'threads'), /structure_limit/);
  const result = parsePublicProfileHtml(html(Array.from({ length: 30 }, (_, i) => post({ pk: String(i), caption: { text: 'a'.repeat(5000) }, taken_at: -1 }))), 'threads');
  assert.equal(result.posts.length, 25);
  assert.equal(result.posts[0].text.length, 4000);
  assert.equal(result.posts[0].timestamp, '');
});
