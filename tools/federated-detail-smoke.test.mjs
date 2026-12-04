import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detailSmoke, main } from './federated-detail-smoke.mjs';

const node = (id, text = '', left = 20, top = 70, right = 100, bottom = 110) => ({
  id, text, rect: { left, top, right, bottom },
});
const post = '1234';
const body = 'fixture post content';
const direct = '设备直连 mastodon.social';
const relay = '开发中转（仅调试）';
const list = source => [node('threads-public-list', '', 0, 0, 200, 600), node('federated-source-mode', source),
  node(`federated-open-post-${post}`, '详情与媒体', 20, 220, 100, 270),
  node(`federated-author-${post}`, '@threads'), node(`federated-body-${post}`, body)];
const detail = [node('federated-detail-list', '', 0, 80, 200, 600), node('federated-detail-back', '返回', 10, 0, 70, 60)];
const selected = [...detail, node('author', '@threads'), node('body', body)];
const image = node('federated-image-ready');
const reply = node('federated-reply-9876', 'fixture reply content');

async function run(frames, source = 'direct', options = {}) {
  const calls = [], lines = [];
  await detailSmoke(async (...args) => { calls.push(args.slice(1)); return ''; }, line => lines.push(line), {
    source, post, snapshot: async () => frames.shift() ?? [], pause: async () => {}, ...options,
  });
  return { calls, lines };
}

test('checks source and exact post, then scrolls only the matching detail to a decoded image and reply', async () => {
  const { calls, lines } = await run([list(direct), [...selected, image], [...detail, reply]]);
  assert.deepEqual(calls, [
    ['shell', 'uitest', 'uiInput', 'click', '60', '245'],
    ['shell', 'uitest', 'uiInput', 'swipe', '100', '496', '100', '282'],
  ]);
  assert.match(lines[0], /^PASS Direct/);
  assert.doesNotMatch(lines[0], /fixture|1234|9876/);
  const comparison = await run([list(relay), [...selected, image, reply]], 'relay');
  assert.match(comparison.lines[0], /^PASS Development relay control only/);
  assert.equal(comparison.calls.length, 1);
});

test('refuses an alternate source or ambiguous action without touching the device', async () => {
  for (const initial of [list(relay), [...list(direct), list(direct)[2]], list(direct).filter(row => row.id !== 'federated-source-mode')]) {
    await assert.rejects(detailSmoke(assert.fail, assert.fail, {
      source: 'direct', post, snapshot: async () => initial, pause: async () => {},
    }), /no tap performed/);
  }
});

test('checks source before scrolling, never clicks a clipped row, and stops at a mismatched source', async () => {
  const clipped = list(direct).map(row => row.id === `federated-open-post-${post}` ?
    { ...row, rect: { ...row.rect, bottom: 601 } } : row);
  const visible = list(direct).filter(row => row.id !== 'federated-source-mode');
  const { calls } = await run([clipped, visible, [...selected, image, reply]]);
  assert.equal(calls[0][3], 'swipe');
  assert.equal(calls[1][3], 'click');
  const frames = [clipped, list(relay)];
  await assert.rejects(detailSmoke(async (...args) => { assert.equal(args[4], 'swipe'); return ''; }, assert.fail, {
    source: 'direct', post, snapshot: async () => frames.shift(), pause: async () => {},
  }), /no tap performed/);
});

test('does not accept foreign detail, loaded-control lookalikes, or empty or failed discussion', async () => {
  for (const rows of [
    [...detail, node('author', '@threads'), node('wrong', 'another post'), image, reply],
    [...selected, node('federated-image-loading'), reply],
    [...selected, image, node('federated-reply-9876', '这条回复没有可显示的正文。')],
    [...selected, image, reply, node('federated-discussion-error', 'fixture')],
    [...selected, image, reply, node('federated-discussion-empty', 'fixture')],
  ]) {
    await assert.rejects(run([list(direct), ...Array(12).fill(rows)]), /did not expose|reported an image or discussion failure/);
  }
});

test('requires an explicit native play tap followed by two advancing position samples for the selected author', async () => {
  const videoList = list(relay).map(row => row.text === '@threads' ? { ...row, text: '@zuck' } : row);
  const videoDetail = selected.map(row => row.text === '@threads' ? { ...row, text: '@zuck' } : row);
  const play = node('federated-video-play', '播放视频', 20, 100, 100, 140);
  const player = node('federated-native-video');
  const position = seconds => node('federated-video-position', `${seconds} 秒`);
  const options = { author: 'zuck', video: true };
  const { calls, lines } = await run([videoList, [...videoDetail, play], [...videoDetail, player, position(2)],
    [...videoDetail, player, position(4)]], 'relay', options);
  assert.deepEqual(calls, [
    ['shell', 'uitest', 'uiInput', 'click', '60', '245'],
    ['shell', 'uitest', 'uiInput', 'click', '60', '120'],
  ]);
  assert.match(lines[0], /^PASS Development relay control only: native video advanced/);
  assert.doesNotMatch(lines[0], /fixture|1234|zuck/);
  await assert.rejects(run([videoList, [...videoDetail, play],
    ...Array(11).fill([...videoDetail, player, position(4)])], 'relay', options), /did not show advancing/);
  await assert.rejects(run([videoList, ...Array(12).fill([...videoDetail, player, position(4)])], 'relay', options),
    /did not show advancing/);
  await assert.rejects(run([list(relay), ...Array(8).fill(list(relay))], 'relay', options), /no tap performed/);
});

test('CLI requires explicit opt-in, exact target, source, and post', async () => {
  const hdc = process.platform === 'win32' ? 'C:/DevEco Studio/hdc.exe' : '/opt/DevEco Studio/hdc';
  const noDevice = { log() {}, error() {}, execute: assert.fail, snapshot: assert.fail };
  const base = ['--hdc', hdc, '--serial', 'device', '--ui'];
  assert.equal(await main([], noDevice), 0);
  assert.equal(await main(base, noDevice), 2);
  assert.equal(await main([...base, '--source', 'auto', '--post', post], noDevice), 2);
  assert.equal(await main([...base, '--source', 'direct', '--post', '01'], noDevice), 2);
  assert.equal(await main([...base, '--source', 'direct', '--source', 'relay', '--post', post], noDevice), 2);
});
