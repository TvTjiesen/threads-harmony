import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCompactNavigation, checkWideNavigation, main } from './wide-navigation-check.mjs';

const rect = (left, top, right, bottom) => ({ left, top, right, bottom });
const node = (id, bounds, props = {}) => ({ id, rect: bounds, enabled: 'true', ...props });
const wide = () => [
  node('side-navigation', rect(0, 60, 2000, 800)),
  node('home-feed', rect(176, 150, 1980, 780)),
  ...['首页', '搜索', '动态', '我的'].map((text, i) =>
    node(`nav-${['home', 'search', 'activity', 'profile'][i]}`, rect(0, 110 + i * 60, 160, 171 + i * 60),
      { text, selected: String(i === 0) })),
  node('nav-compose', rect(35, 710, 121, 795)),
];

test('wide navigation accepts four distinct names, Home and independent compose with rounded edges', () => {
  assert.deepEqual(checkWideNavigation(wide()), { widthPx: 2000, heightPx: 740 });
});

test('wide check rejects compact mode, a missing or duplicate action and wrong selection', () => {
  assert.throws(() => checkWideNavigation([...wide(), node('bottom-navigation', rect(0, 0, 1, 1))]), /bottom navigation/);
  assert.throws(() => checkWideNavigation(wide().slice(0, -1)), /nav-compose/);
  assert.throws(() => checkWideNavigation([...wide(), wide()[3]]), /nav-search/);
  const inactive = wide(); inactive[2].selected = false;
  assert.throws(() => checkWideNavigation(inactive), /Home selection/);
});

test('wide check rejects controls outside the rail and actionable overlap', () => {
  const outside = wide(); outside[3].rect.right = 220;
  assert.throws(() => checkWideNavigation(outside), /outside/);
  const clipped = wide(); clipped[6].rect.bottom = 805;
  assert.throws(() => checkWideNavigation(clipped), /outside/);
  const overlap = wide(); overlap[6].rect.top = 300;
  assert.throws(() => checkWideNavigation(overlap), /compose overlaps/);
});

const compact = () => [
  node('bottom-navigation', rect(2025, 321, 2822, 1659)),
  node('home-feed', rect(2025, 459, 2822, 1546)),
  ...['首页', '搜索', '动态', '我的'].map((description, i) =>
    node(`nav-${['home', 'search', 'activity', 'profile'][i]}`, rect(2208 + i * 107, 1565, 2316 + i * 107, 1640),
      { description, selected: String(i === 0) })),
  node('nav-compose', rect(2714, 1565, 2790, 1640)),
];

test('compact navigation accepts an offset floating window with a separate compose action', () => {
  assert.deepEqual(checkCompactNavigation(compact()), { widthPx: 797, heightPx: 1338 });
  assert.throws(() => checkCompactNavigation(wide()), /bottom-navigation/);
  assert.throws(() => checkWideNavigation(compact()), /side-navigation/);
});

test('compact navigation rejects a row above the feed, invalid or duplicated nodes, and overlapping compose', () => {
  const mutations = [
    [nodes => { for (const node of nodes.slice(2)) { node.rect.top -= 200; node.rect.bottom -= 200; } }, /below the feed/],
    [nodes => { nodes[3].rect.right = nodes[3].rect.left; }, /nav-search/],
    [nodes => { nodes.push(nodes[6]); }, /nav-compose/],
    [nodes => { nodes[6].rect.left = 2600; }, /overlap/],
    [nodes => { nodes[6].rect.right = 2823; }, /below the feed/],
    [nodes => { nodes[2].selected = false; }, /Home selection/],
  ];
  for (const [mutate, error] of mutations) {
    const nodes = compact();
    mutate(nodes);
    assert.throws(() => checkCompactNavigation(nodes), error);
  }
});

test('CLI defaults to no device without explicit path and target, and never discloses raw snapshot errors', async () => {
  const messages = [];
  const opts = { log: message => messages.push(message), error: message => messages.push(message) };
  const args = ['--hdc', process.platform === 'win32' ? 'C:/Studio/hdc.exe' : '/opt/hdc', '--serial', 'PRIVATE-TARGET'];
  assert.equal(await main([], { ...opts, snapshot() { assert.fail(); } }), 2);
  assert.equal(await main(['--help'], { ...opts, snapshot() { assert.fail(); } }), 0);
  assert.equal(await main([...args, '--ui'], { ...opts, snapshot() { assert.fail(); } }), 2);
  assert.equal(await main(args, { ...opts, async snapshot() { throw new Error('PRIVATE CONTENT'); } }), 1);
  assert.equal(await main(args, { ...opts, async snapshot() { return wide(); } }), 0);
  assert.equal(await main([...args, '--compact'], { ...opts, async snapshot() { return compact(); } }), 0);
  assert.match(messages.at(-1), /797 × 1338 px.*bottom tabs/);
  assert.equal(await main([...args, '--compact'], { ...opts, async snapshot() { return wide(); } }), 1);
  assert.equal(await main([...args, '--compact', '--compact'], { ...opts, snapshot() { assert.fail(); } }), 2);
  assert.doesNotMatch(messages.join('\n'), /PRIVATE/);
});
