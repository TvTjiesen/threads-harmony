import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const componentSource = name => readFileSync(
  new URL(`../app/entry/src/main/ets/components/${name}.ets`, import.meta.url), 'utf8');
const discovery = componentSource('DiscoveryPane');
const follow = componentSource('FollowListSheet');

// Source contracts only: compilation and device keyboard/layout checks are separate gates.
const discoveryIds = [
  "'discovery-search'",
  "'discovery-topic-' + topic",
  "'discovery-author-' + author.id",
  "'discovery-empty'",
  "'discovery-empty-query'",
  "'discovery-clear-query'",
  "'discovery-switch-mode'",
  "'discovery-native-author-' + user.userId",
  "'discovery-live-results'",
  "'discovery-live-post-author-' + post.id",
  "'discovery-live-post-' + post.id",
  "'discovery-official-' + handle",
  "'discovery-live-search'",
  "'discovery-open-official-handle'",
  "'discovery-mode'",
  "'discovery-clear-results'",
  "'discovery-public-threads'",
  "'discovery-results'"
];
const followIds = [
  'follow-sheet-close', 'follow-sheet-login', 'follow-sheet-retry', 'follow-sheet-more'
];

function builder(source, name) {
  const start = source.indexOf(`  ${name}(`);
  assert.ok(start >= 0, `Missing builder: ${name}`);
  const next = source.indexOf('\n  @Builder', start);
  return source.slice(start, next < 0 ? source.length : next);
}

for (const [name, source] of [['DiscoveryPane', discovery], ['FollowListSheet', follow]]) {
  test(`${name} handles Escape keydown at the root with explicit event types`, () => {
    assert.match(source, /import\s*\{ KeyCode \}\s*from '@kit\.InputKit';/);
    const root = source.slice(source.lastIndexOf('\n  build()'));
    assert.match(root, /\.onKeyEvent\(\(event: KeyEvent\): void => \{/);
    assert.match(root, /event\.type === KeyType\.Down && event\.keyCode === KeyCode\.KEYCODE_ESCAPE/);
    assert.match(source, /\.hoverEffect\(HoverEffect\.Highlight\)/);
  });

  test(`${name} uses strict ArkTS types and object-form ellipsis options`, () => {
    assert.doesNotMatch(source, /\b(?:any|unknown)\b/);
    assert.doesNotMatch(source, /\b(?:const|let|var)\s+\w+\s*=\s*\{/);
    for (const match of source.matchAll(/\.textOverflow\(([^)]*)\)/g)) {
      assert.match(match[1], /^\s*\{\s*overflow:\s*TextOverflow\.Ellipsis\s*\}\s*$/);
    }
  });

  test(`${name} contains no sensitive literals`, () => {
    const forbidden = [
      /\b(?:sessionid|csrftoken|authorization|password|passwd|api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["'][^"'\r\n]+["']/i,
      /\bBearer\s+[A-Za-z0-9._~+\/-]{8,}/i,
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
      /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
      /[A-Za-z]:[\\/]/,
      /["'][A-Fa-f0-9]{12,}["']/,
      /["']\d{8,}["']/,
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i
    ];
    for (const pattern of forbidden) {
      assert.doesNotMatch(source, pattern);
    }
  });
}

test('discovery preserves every existing literal and dynamic stable ID used by device-smoke', () => {
  for (const expression of discoveryIds) {
    assert.ok(discovery.includes(`.id(${expression})`), `Missing ID binding: ${expression}`);
  }
  assert.ok(discovery.includes("requestFocus('discovery-search')"));
});

test('follow sheet preserves stable IDs and both segmented tab bindings', () => {
  for (const id of followIds) {
    assert.ok(follow.includes(`.id('${id}')`), `Missing ID binding: ${id}`);
  }
  assert.match(builder(follow, 'TabButton'), /\.id\(stableId\)/);
  assert.ok(follow.includes("this.TabButton('followers', '粉丝', 'follow-sheet-tab-followers')"));
  assert.ok(follow.includes("this.TabButton('following', '关注中', 'follow-sheet-tab-following')"));
});

test('discovery Escape clears only nonempty input through the existing clear-button path', () => {
  const root = discovery.slice(discovery.lastIndexOf('\n  build()'));
  assert.match(root, /if \(event\.type === KeyType\.Down && event\.keyCode === KeyCode\.KEYCODE_ESCAPE && this\.query\.length > 0\) \{\s*this\.clearQuery\(false\);\s*event\.stopPropagation\(\);\s*\}/);
  assert.match(builder(discovery, 'ResultsHeader'), /onClick\(\(\) => this\.clearQuery\(false\)\)/);
  assert.match(discovery, /private clearQuery\(keepEditing: boolean\): void \{[\s\S]*?this\.changeQuery\(''\);\s*\}/);
  assert.match(discovery, /if \(!this\.hasQuery\(\) && this\.mode === 0 && this\.topics\.length > 0\)/);
});

test('discovery retains recommendation and live search flows and highlights actionable results', () => {
  for (const name of ['TopicChooser', 'AuthorRow', 'NativeAuthorRow', 'LiveSearchPostCard', 'OfficialCreatorsStrip']) {
    assert.match(builder(discovery, name), /\.hoverEffect\(HoverEffect\.Highlight\)/);
  }
  assert.equal((builder(discovery, 'LiveSearchPostCard').match(/\.hoverEffect\(HoverEffect\.Highlight\)/g) || []).length, 2);
  for (const call of ['this.RecommendedCreatorsHeader()', 'this.NativeAuthorRow(user)',
    'this.LiveSearchStatus()', 'this.LiveSearchPostCard(post)', 'this.PublicContentLink()',
    'this.ResultsHeader()', 'this.AuthorRow(author)', 'this.posts()', 'this.EmptyResult()']) {
    assert.ok(discovery.includes(call), `Missing discovery flow: ${call}`);
  }
  assert.match(discovery, /fetchNativeRecommendedUsers\(\)/);
  assert.match(discovery, /fetchNativeSearchResults\(cleanQuery\)/);
  assert.match(discovery, /current !== this\.liveSearchRequestVersion/);
});

test('follow Escape closes the sheet and all requested controls highlight on hover', () => {
  const root = follow.slice(follow.lastIndexOf('\n  build()'));
  assert.match(root, /if \(event\.type === KeyType\.Down && event\.keyCode === KeyCode\.KEYCODE_ESCAPE\) \{\s*this\.onClose\(\);\s*event\.stopPropagation\(\);\s*\}/);
  for (const name of ['TabButton', 'UserRow']) {
    assert.match(builder(follow, name), /\.hoverEffect\(HoverEffect\.Highlight\)/);
  }
  assert.match(root, /Button\('关闭'\)\.id\('follow-sheet-close'\)[\s\S]*?\.hoverEffect\(HoverEffect\.Highlight\)[\s\S]*?\.onClick\(\(\): void => \{ this\.onClose\(\); \}\)/);
});

test('both panes center width-limited content while retaining fluid narrow layouts', () => {
  assert.match(discovery, /\.width\('100%'\)\.height\('100%'\)\.constraintSize\(\{ maxWidth: 640 \}\)/);
  assert.match(discovery, /\.width\('100%'\)\.height\('100%'\)\.alignItems\(HorizontalAlign\.Center\)/);
  assert.match(follow, /const FOLLOW_CONTENT_SIZE: ConstraintSizeOptions = \{ maxWidth: 640 \};/);
  assert.equal((follow.match(/\.width\('100%'\)\.constraintSize\(FOLLOW_CONTENT_SIZE\)/g) || []).length, 3);
  assert.match(follow, /\.width\('100%'\)\.height\('100%'\)\.padding\(16\)\.alignItems\(HorizontalAlign\.Center\)/);
});
