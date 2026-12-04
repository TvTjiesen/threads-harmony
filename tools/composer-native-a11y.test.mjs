import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../app/entry/src/main/ets/pages/Timeline.ets', import.meta.url), 'utf8');
const composer = source.match(/^  ComposerContent\(\) \{([\s\S]*?)^  \}/m)?.[1];
const photoRow = source.match(/^  DraftPhotoRow\(key: string\) \{([\s\S]*?)^  \}/m)?.[1];

// These source checks do not render ArkUI or run a screen reader.
test('the native draft editor has a persistent visible label and matching accessible name', () => {
  assert.ok(composer);
  const label = composer.match(/Text\('([^']+)'\)[^\n]*\n[^\n]*\.accessibilityLevel\('no'\)\s+ForEach\(\[this\.composerInputVersion\]/);
  assert.ok(label, 'visible label stays outside the version-keyed input and is not read twice');
  const editor = composer.match(/TextArea\(\{ text: this\.postDraft, controller: this\.composerInput,[\s\S]*?\.onChange\([^\n]+/g);
  assert.equal(editor?.length, 1);
  assert.match(editor[0], /\.id\('draft-part-body'\)[^\n]+\.maxLength\(POST_DRAFT_LIMIT\)/);
  assert.ok(editor[0].includes(`.accessibilityText('${label[1]}')`));
  assert.match(editor[0], /\.accessibilityDescription\(`本段最多 \$\{POST_DRAFT_LIMIT\} 个字符`\)/);
  assert.match(editor[0], /\.onChange\(\(value: string\) => this\.updateComposerInput\(version, value\)\)/);
});

test('the current part count exposes both the entered length and shared limit as a readable status', () => {
  assert.ok(composer);
  const count = composer.match(/Text\(`本段字数 [^\n]+(?:\n\s*\.[^\n]+)*/)?.[0];
  assert.ok(count);
  assert.ok(count.includes('本段字数 ${this.postDraft.length} / ${POST_DRAFT_LIMIT}'));
  assert.ok(count.includes('.accessibilityText(`本段已输入 ${this.postDraft.length} 个字符，最多 ${POST_DRAFT_LIMIT} 个字符`)'));
  assert.match(count, /\.accessibilityLevel\('yes'\)/);
});

test('each native photo action identifies the attachment by its current position', () => {
  assert.ok(photoRow);
  const buttons = [...photoRow.matchAll(/Button\('([^']+)'\)([^\n]*(?:\n\s*\.[^\n]+)*)/g)];
  assert.deepEqual(buttons.map(([, label]) => label), ['前移', '后移', '移除']);
  for (const [, label, modifiers] of buttons) {
    const id = { 前移: 'earlier', 后移: 'later', 移除: 'remove' }[label];
    assert.ok(modifiers.includes(`.id('draft-photo-${id}-' + key)`));
    assert.ok(modifiers.includes('.accessibilityText(`' + label + '第 ${this.draftPhotoKeys.indexOf(key) + 1} 张图片`)'));
    assert.match(modifiers, /\.enabled\(this\.canChangeDraftPhotos\(\)/);
  }
});
