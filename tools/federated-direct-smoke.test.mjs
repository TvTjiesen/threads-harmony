import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directOutcome, main, uiSmoke } from './federated-direct-smoke.mjs';

const rect = { left: 20, top: 50, right: 100, bottom: 100 };
const example = { id: 'threads-public-example', text: '试读 @threads', rect };
const direct = [{ id: 'threads-public-list' }, { id: 'federated-source-mode', text: '设备直连 mastodon.social' }];
const privateText = 'raw fixture data must not appear in logs';
const result = [{ id: 'federated-author-123', text: '@threads' }, { id: 'federated-body-123', text: privateText }];

test('requires the direct source, a unique matching author and real body rather than placeholder text', () => {
  assert.equal(directOutcome([...direct, ...result]), 'post');
  assert.equal(directOutcome([...direct.slice(0, 1), { id: 'federated-source-mode', text: '开发中转（仅调试）' }, ...result]), 'source');
  assert.equal(directOutcome([...direct, ...result, result[1]]), 'waiting');
  assert.equal(directOutcome([...direct, ...result, result[0]]), 'waiting');
  assert.equal(directOutcome([...direct, { ...result[0], text: '@mosseri' }, result[1]]), 'waiting');
  assert.equal(directOutcome([...direct, result[0], { ...result[1], text: '此帖没有可显示的正文。' }]), 'waiting');
  assert.equal(directOutcome([...direct, ...result, { id: 'threads-public-error' }]), 'error');
  assert.equal(directOutcome([...direct, { text: '这个联邦节点没有找到该作者的公开帖子。' }]), 'empty');
});

test('taps only the example once, then verifies native results without logging post data', async () => {
  const frames = [[...direct, example], [...direct, { text: '读取中…' }], [...direct, ...result]];
  const calls = [], log = [];
  await uiSmoke(async (...args) => { calls.push(args.slice(1)); return ''; }, message => log.push(message), {
    snapshot: async () => frames.shift(), pause: async () => {},
  });
  assert.deepEqual(calls, [['shell', 'uitest', 'uiInput', 'click', '60', '75']]);
  assert.equal(frames.length, 0);
  assert.match(log[0], /^PASS/);
  assert.ok(!log.join('').includes(privateText));
});

test('refuses populated, busy, ambiguous or wrong-source starting screens; failed live requests are not a pass', async () => {
  for (const frame of [[...direct, example, ...result], [...direct, example, example],
    [...direct, example, { text: '读取中…' }], [...direct, example, { id: 'federated-feed-title' }],
    [...direct, { ...example, enabled: 'false' }], [example]]) {
    await assert.rejects(uiSmoke(async () => assert.fail('unexpected tap'), assert.fail, {
      snapshot: async () => frame,
    }), /no tap performed/);
  }
  for (const [frame, expected] of [
    [[...direct, { id: 'threads-public-error', text: privateText }], /reported an error/],
    [[...direct, { text: '这个联邦节点没有找到该作者的公开帖子。' }], /returned no visible public posts/],
    [[], /Could not verify the native direct source/],
  ]) {
    const frames = [[...direct, example], frame];
    await assert.rejects(uiSmoke(async () => '', assert.fail, { snapshot: async () => frames.shift() }), err =>
      expected.test(err.message) && !err.message.includes(privateText));
  }
});

test('CLI does not touch a device without explicit UI opt-in and an exact connection key', async () => {
  const hdc = process.platform === 'win32' ? 'C:/DevEco Studio/hdc.exe' : '/opt/DevEco Studio/hdc';
  const noDevice = { log() {}, error() {}, execute: assert.fail, snapshot: assert.fail };
  assert.equal(await main([], noDevice), 0);
  assert.equal(await main(['--hdc', hdc, '--serial', 'target'], noDevice), 2);
  assert.equal(await main(['--hdc', hdc, '--serial', 'all', '--ui'], noDevice), 2);
  assert.equal(await main(['--hdc', hdc, '--serial', 'target;foo', '--ui'], noDevice), 2);
});
