import assert from 'node:assert/strict';
import test from 'node:test';
import { feedSmoke, main } from './federated-feed-smoke.mjs';

const node = (id, text, top = 20, bottom = top + 30, enabled = true) => ({
  id, text, enabled, rect: { left: 5, top, right: 110, bottom },
});
const list = node('threads-public-list', '', 0, 600);
list.rect = { left: 0, top: 0, right: 200, bottom: 600 };
const badge = mode => node('federated-source-mode', mode === 'relay' ? '开发中转（仅调试）' : '设备直连 mastodon.social');
const top = mode => [list, badge(mode), node('federated-subscribed-threads', '@threads', 100),
  node('federated-subscribed-mosseri', '@mosseri', 150), node('federated-open-feed', '打开订阅时间线', 200)];
const row = (id, author, y) => [node(`federated-author-${id}`, `@${author}`, y - 35),
  node(`federated-body-${id}`, 'Private test fixture text', y)];
const page = [list, ...row('10', 'mosseri', 160), node('threads-public-more', '加载更多', 500)];
const append = [list, ...row('10', 'mosseri', 160), ...row('9', 'mosseri', 280)];
const mixed = [list, node('federated-feed-title', '本机订阅时间线'), ...row('10', 'mosseri', 160),
  ...row('8', 'threads', 280)];

function run(frames, source = 'direct') {
  const calls = [], logs = [];
  return { calls, logs, done: feedSmoke(async (label, ...args) => { calls.push(args); return ''; },
    line => logs.push(line), { source, snapshot: async () => frames.shift() ?? [list], pause: async () => {} }) };
}

test('on either explicit source verifies second author, append order, and fresh mixed native results', async () => {
  for (const source of ['direct', 'relay']) {
    const { done, calls, logs } = run([top(source), page, append, top(source), top(source), mixed], source);
    await done;
    assert.deepEqual(calls.filter(call => call[3] === 'click'), [
      ['shell', 'uitest', 'uiInput', 'click', '57', '165'],
      ['shell', 'uitest', 'uiInput', 'click', '57', '515'],
      ['shell', 'uitest', 'uiInput', 'click', '57', '215'],
    ]);
    assert.equal(logs.length, 2);
    assert.match(logs[1], source === 'relay' ? /Development relay control only/ : /Direct native timeline/);
    assert.doesNotMatch(logs.join('\n'), /fixture/);
  }
});

test('rejects wrong source, absent subscriptions and clipped selection before an action', async () => {
  for (const initial of [top('relay'), top('direct').filter(x => x.id !== 'federated-subscribed-threads'),
    top('direct').map(x => x.id === 'federated-subscribed-mosseri' ? { ...x, rect: { ...x.rect, bottom: 610 } } : x)]) {
    const { done, calls } = run([initial]);
    await assert.rejects(done, /source|subscriptions|no tap/);
    assert.deepEqual(calls, []);
  }
});

test('requires a genuinely appended matching row below the previous-page anchor', async () => {
  for (const invalid of [[list, ...row('9', 'mosseri', 100), ...row('10', 'mosseri', 260)],
    [list, ...row('9', 'threads', 280), ...row('10', 'mosseri', 160)], [list, ...row('9', 'mosseri', 280)]]) {
    const { done, logs } = run([top('direct'), page, ...Array(10).fill(invalid)]);
    await assert.rejects(done, /previous-page anchor/);
    assert.equal(logs.length, 0);
  }
});

test('does not give mixed-feed credit after a source change or partial author failure', async () => {
  for (const invalid of [[...mixed, badge('relay')], [...mixed, node('federated-partial', 'Fixture')]]) {
    const { done, logs } = run([top('direct'), page, append, top('direct'), top('direct'), invalid]);
    await assert.rejects(done, /source|partial/);
    assert.equal(logs.length, 1);
  }
});

test('CLI refuses a device action without an explicit source and target', async () => {
  const args = ['--hdc', process.platform === 'win32' ? 'C:/sdk/hdc.exe' : '/sdk/hdc', '--serial', 'all', '--ui'];
  assert.equal(await main(args, { execute: assert.fail, error: () => {} }), 2);
  assert.equal(await main([...args, '--source', 'direct'], { execute: assert.fail, error: () => {} }), 2);
});
