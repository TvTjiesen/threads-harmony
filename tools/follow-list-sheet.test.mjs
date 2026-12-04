import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const componentUrl = new URL('../app/entry/src/main/ets/components/FollowListSheet.ets', import.meta.url);
const source = existsSync(componentUrl) ? readFileSync(componentUrl, 'utf8') : '';

// Source-contract checks only; ArkTS compilation and device behavior are separate gates.
test('follow list sheet exists and exports its reusable component', () => {
  assert.ok(existsSync(componentUrl), 'FollowListSheet.ets must exist');
  assert.match(source, /@Component\s+export\s+struct\s+FollowListSheet\b/);
});

const stableIds = [
  'follow-sheet-close',
  'follow-sheet-tab-followers',
  'follow-sheet-tab-following',
  'follow-sheet-login',
  'follow-sheet-retry',
  'follow-sheet-more'
];

for (const id of stableIds) {
  test(`follow list sheet exposes stable control ${id}`, () => {
    assert.ok(source.includes(`'${id}'`), `Missing stable ID: ${id}`);
    if (id.includes('-tab-')) {
      assert.match(source, /\.id\(stableId\)/);
      const tab = id.endsWith('followers') ? 'followers' : 'following';
      const label = tab === 'followers' ? '粉丝' : '关注中';
      assert.ok(source.includes(`this.TabButton('${tab}', '${label}', '${id}')`));
    } else {
      assert.ok(source.includes(`.id('${id}')`), `ID must be bound to a control: ${id}`);
    }
  });
}

test('follow list sheet avoids permissive ArkTS types', () => {
  assert.doesNotMatch(source, /\b(?:any|unknown)\b/);
});

test('follow list sheet contains no sensitive literals', () => {
  const forbidden = [
    // Credentials and recognizable authentication material.
    /\b(?:sessionid|csrftoken|authorization|password|passwd|api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["'][^"'\r\n]+["']/i,
    /\bBearer\s+[A-Za-z0-9._~+\/-]{8,}/i,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
    // Local paths, device identifiers, and personal details must stay out of source.
    /[A-Za-z]:[\\/]/,
    /["'][A-Fa-f0-9]{12,}["']/,
    /["']\d{8,}["']/,
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i
  ];
  for (const pattern of forbidden) {
    assert.doesNotMatch(source, pattern);
  }
  assert.doesNotMatch(source, /\$r\(['"]sys\.symbol\./,
    'This text-based component should not introduce unverified system symbols');
});
