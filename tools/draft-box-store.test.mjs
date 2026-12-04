import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = readFileSync(new URL('../app/entry/src/main/ets/model/DraftBoxStore.ets', import.meta.url), 'utf8');
const store = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`);
const { DRAFT_BOX_LIMIT, normalizeDraftParts, draftTitleFromParts, encodeDraftBox,
  decodeDraftBox, upsertDraftItem, removeDraftItem } = store;
const item = (id, parts, updatedAt) => ({ id, title: draftTitleFromParts(parts), parts, updatedAt });

test('draft parts normalize whitespace and empty segments without mutating input', () => {
  const parts = ['  第一段\n正文  ', '', ' \n\t ', ' 第二段 '];
  assert.deepEqual(normalizeDraftParts(parts), ['第一段\n正文', '第二段']);
  assert.deepEqual(parts, ['  第一段\n正文  ', '', ' \n\t ', ' 第二段 ']);
  assert.deepEqual(normalizeDraftParts([]), []);
  assert.equal(draftTitleFromParts(['', ' 第一行\n 第二行 ']), '第一行 第二行');
  assert.equal(draftTitleFromParts(['x'.repeat(60)]), 'x'.repeat(40));
  assert.equal(draftTitleFromParts(['  ']), '');
});

test('encode/decode round trip preserves strict draft fields, unicode and escaped content', () => {
  const drafts = [item('new', ['正文 😀', '引号 " 与换行\n\\'], 20), item('old', ['旧草稿'], 10)];
  const before = structuredClone(drafts);
  const encoded = encodeDraftBox(drafts);
  assert.equal(typeof encoded, 'string');
  assert.deepEqual(JSON.parse(encoded), drafts);
  assert.deepEqual(decodeDraftBox(encoded), drafts);
  assert.deepEqual(drafts, before);
  assert.equal(encodeDraftBox([]), '[]');
  assert.deepEqual(decodeDraftBox('[]'), []);
});

test('upsert adds, updates, deduplicates and sorts by timestamp without mutating inputs', () => {
  const parts = [' 更新 ', '', '第二段'];
  const drafts = [item('a', ['旧'], 10), item('b', ['其他'], 30), item('a', ['重复'], 5)];
  const before = structuredClone(drafts);
  const updated = upsertDraftItem(drafts, 'a', parts, 40);
  assert.deepEqual(updated, [item('a', ['更新', '第二段'], 40), item('b', ['其他'], 30)]);
  assert.deepEqual(drafts, before);
  assert.deepEqual(parts, [' 更新 ', '', '第二段']);
  parts[0] = '外部修改';
  assert.equal(updated[0].parts[0], '更新');
  assert.deepEqual(upsertDraftItem([], 'first', [' 首稿 '], 1), [item('first', ['首稿'], 1)]);
  const added = upsertDraftItem(updated, 'c', ['中间'], 35);
  assert.deepEqual(added.map(draft => draft.id), ['a', 'c', 'b']);
  assert.deepEqual(upsertDraftItem(added, 'a', ['回拨'], 1).map(draft => draft.id), ['c', 'b', 'a']);
});

test('draft box has a descending 20-item limit on upsert, encode and decode', () => {
  assert.equal(DRAFT_BOX_LIMIT, 20);
  const drafts = Array.from({ length: 25 }, (_, index) => item(`d${index}`, [`正文${index}`], index));
  const expected = [...drafts].reverse().slice(0, 20);
  assert.deepEqual(decodeDraftBox(JSON.stringify(drafts)), expected);
  assert.deepEqual(JSON.parse(encodeDraftBox(drafts)), expected);
  const added = upsertDraftItem(drafts, 'latest', ['最新'], 100);
  assert.equal(added.length, 20);
  assert.equal(added[0].id, 'latest');
  assert.equal(added.at(-1).id, 'd6');
  assert.deepEqual(upsertDraftItem(expected, 'too-old', ['太旧'], -1), expected);
});

test('empty drafts are filtered, and empty updates remove an existing draft', () => {
  const valid = item('valid', ['保留'], 1);
  const drafts = [item('empty', [' ', '\n'], 5), item('none', [], 4), valid];
  assert.deepEqual(upsertDraftItem(drafts, 'new-empty', ['  '], 10), [valid]);
  assert.deepEqual(upsertDraftItem(drafts, 'valid', ['', ' \t'], 10), []);
  assert.deepEqual(decodeDraftBox(JSON.stringify(drafts)), [valid]);
  assert.deepEqual(JSON.parse(encodeDraftBox(drafts)), [valid]);
  assert.deepEqual(upsertDraftItem([valid], '', ['正文'], 2), [valid]);
  assert.deepEqual(upsertDraftItem([valid], ' \t', ['正文'], 2), [valid]);
  assert.deepEqual(upsertDraftItem([valid], 'bad-time', ['正文'], NaN), [valid]);
  assert.deepEqual(upsertDraftItem([valid], 'bad-time', ['正文'], Infinity), [valid]);
});

test('remove deletes all matching ids, tolerates missing ids and copies retained parts', () => {
  const drafts = [item('a', ['一'], 1), item('b', ['二'], 2), item('a', ['重复'], 3)];
  const before = structuredClone(drafts);
  const remaining = removeDraftItem(drafts, 'a');
  assert.deepEqual(remaining, [item('b', ['二'], 2)]);
  assert.deepEqual(drafts, before);
  remaining[0].parts[0] = '外部修改';
  assert.equal(drafts[1].parts[0], '二');
  assert.deepEqual(removeDraftItem([], 'missing'), []);
  assert.deepEqual(removeDraftItem([drafts[1]], 'missing'), [drafts[1]]);
  assert.deepEqual(removeDraftItem([drafts[1]], 'b'), []);
});

test('broken JSON and wrong top-level shapes degrade to an empty box', () => {
  for (const raw of ['', ' ', '{', '[', '[{"id":', 'not-json', 'null', '{}', '"text"', '42', 'true']) {
    assert.deepEqual(decodeDraftBox(raw), [], raw);
  }
});

test('decode sanitizes malformed entries, recomputes titles and keeps newest duplicate', () => {
  const malformed = [null, false, 1, 'draft', {}, { id: 1, parts: ['x'], updatedAt: 1 },
    { id: ' ', parts: ['x'], updatedAt: 1 }, { id: 'a', parts: 'x', updatedAt: 1 },
    { id: 'a', parts: ['x'], updatedAt: '1' }, { id: 'a', parts: ['x'] },
    { id: 'a', parts: ['x'], updatedAt: null }, { id: 'empty', parts: [], updatedAt: 1 }];
  assert.deepEqual(decodeDraftBox(JSON.stringify(malformed)), []);
  assert.deepEqual(decodeDraftBox('[{"id":"infinite","parts":["x"],"updatedAt":1e999}]'), []);
  const raw = JSON.stringify([...malformed,
    { id: 'a', title: '不可信标题', parts: [' 新正文 ', null, 2, {}, [], ''], updatedAt: 10, extra: true },
    item('a', ['旧版本'], 2), item('b', ['其他'], 5), item('a', ['同时间后出现'], 10)]);
  assert.deepEqual(decodeDraftBox(raw), [item('a', ['新正文'], 10), item('b', ['其他'], 5)]);
});

test('ArkTS model uses declared types and has no platform dependency', () => {
  assert.doesNotMatch(source, /\b(?:any|unknown)\b/);
  assert.doesNotMatch(source, /^import\b/m);
  assert.doesNotMatch(source, /JSON\.stringify\(\s*\{/);
  assert.match(source, /export interface SavedDraftItem\s*\{/);
});
