import assert from 'node:assert/strict';
import test from 'node:test';
import { checkWideNavigation, main } from './wide-navigation-check.mjs';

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

test('CLI defaults to no device without explicit path and target, and never discloses raw snapshot errors', async () => {
  const messages = [];
  const opts = { log: message => messages.push(message), error: message => messages.push(message) };
  const args = ['--hdc', process.platform === 'win32' ? 'C:/Studio/hdc.exe' : '/opt/hdc', '--serial', 'PRIVATE-TARGET'];
  assert.equal(await main([], { ...opts, snapshot() { assert.fail(); } }), 2);
  assert.equal(await main(['--help'], { ...opts, snapshot() { assert.fail(); } }), 0);
  assert.equal(await main([...args, '--ui'], { ...opts, snapshot() { assert.fail(); } }), 2);
  assert.equal(await main(args, { ...opts, async snapshot() { throw new Error('PRIVATE CONTENT'); } }), 1);
  assert.equal(await main(args, { ...opts, async snapshot() { return wide(); } }), 0);
  assert.doesNotMatch(messages.join('\n'), /PRIVATE/);
});
