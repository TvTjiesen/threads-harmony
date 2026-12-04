import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

const source = readFileSync(new URL('../app/entry/src/main/ets/model/LocalLibrary.ets', import.meta.url), 'utf8');
const modelUrl = `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`;
const { canPublishThread, decodeLibrary, decodePostDraft, emptyLibrary, encodeLibrary, updateLibrary } = await import(modelUrl);

const photo = (hex) => `photo-${hex.repeat(32)}.jpg`;
const video = (hex, durationMs) => ({ key: `video-${hex.repeat(32)}.mp4`, durationMs });

test('a bookmark save after upgrade preserves a mixed version 1 library', () => {
  const text = { id: 'local-post-11', body: '  旧帖正文\r\n第二行\t' };
  const single = { id: 'local-post-22', body: '', photoKey: photo('a') };
  const gallery = { id: 'local-post-33', body: '旧图集', photoKeys: ['e', 'b', 'd'].map(photo) };
  const clip = { id: 'local-post-44', body: '', video: video('c', 4123) };
  const thread = {
    id: 'local-post-55', body: '', photoKeys: ['f', 'c'].map(photo),
    continuation: [{ body: '\n视频续段\t', video: video('e', 9786) }]
  };
  const snapshot = {
    version: 1,
    posts: [thread, clip, gallery, single, text],
    likedIds: [single.id, thread.id],
    followedIds: ['demo-1'],
    savedIds: [clip.id, single.id]
  };
  const expected = {
    posts: [thread, clip, gallery, { id: single.id, body: '', photoKeys: [single.photoKey] }, text],
    likedIds: snapshot.likedIds,
    followedIds: snapshot.followedIds,
    savedIds: snapshot.savedIds,
    replies: [],
    hiddenIds: []
  };
  const demoIds = ['demo-1'];
  const restored = decodeLibrary(JSON.stringify(snapshot), demoIds);
  assert.deepEqual(restored, expected);

  const savedIds = [...snapshot.savedIds, thread.id];
  const encoded = encodeLibrary(updateLibrary(restored, { savedIds }));
  const expectedAfterSave = { ...expected, savedIds };
  assert.deepEqual(JSON.parse(encoded), { version: 1, ...expectedAfterSave });
  assert.deepEqual(decodeLibrary(encoded, demoIds), expectedAfterSave);
});

test('a pre-thread video draft can become a two-part post with an ordered gallery continuation', () => {
  const draft = { body: '', video: video('0', 2579) };
  const continuation = [{ body: ' 续段\n', photoKeys: ['d', 'a', 'c'].map(photo) }];
  const restored = decodePostDraft(JSON.stringify(draft));
  assert.deepEqual(restored, draft);
  assert.equal(canPublishThread(restored, continuation), true);

  const post = { id: 'local-post-1', ...restored, continuation };
  const expectedPost = { id: 'local-post-1', ...draft, continuation };
  const encoded = encodeLibrary(updateLibrary(emptyLibrary(), { posts: [post] }));
  assert.deepEqual(JSON.parse(encoded).posts, [expectedPost]);
  assert.deepEqual(decodeLibrary(encoded, []).posts, [expectedPost]);
});
