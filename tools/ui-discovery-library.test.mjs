import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = (name) => readFileSync(new URL(`../app/entry/src/main/ets/components/${name}.ets`, import.meta.url), 'utf8');
const discovery = source('DiscoveryPane');
const library = source('LibraryHub');

function methods(sourceText, names) {
  return names.map((name) => {
    const match = sourceText.match(new RegExp(`^  private ${name}\\([^\\n]*\\{\\n[\\s\\S]*?^  \\}`, 'm'));
    assert.ok(match, name);
    return match[0].replace('  private ', '  ');
  }).join('\n');
}

function discoveryLogic(query, mode = 0) {
  const body = methods(discovery,
    ['hasQuery', 'hasResults', 'changeQuery', 'submitQuery', 'selectMode', 'selectTopic', 'clearQuery']);
  const logic = new Function('ScrollAlign', `${stripTypeScriptTypes(`class TestPane {${body}}`)}; return TestPane;`)({ START: 0 });
  const calls = [];
  const component = Object.assign(new logic(), {
    query, mode, authors: [], hasPosts: false,
    onQuery(value) { calls.push(['query', value]); this.query = value; },
    onMode(value) { calls.push(['mode', value]); this.mode = value; },
    onTopic(value) { calls.push(['topic', value]); this.query = value; },
    focusSearch() { calls.push('focus'); },
    searchController: { stopEditing() { calls.push('stop'); } },
    resultScroller: { scrollToIndex() { calls.push('scroll'); } },
  });
  return { component, calls };
}

test('Discovery distinguishes blank searches and looks only at results in the current mode', () => {
  const { component: pane } = discoveryLogic(' 　\t ');
  assert.equal(pane.hasQuery(), false);
  pane.authors = [{}];
  assert.equal(pane.hasResults(), false);
  pane.mode = 1;
  assert.equal(pane.hasResults(), true);
  pane.query = '  小满 ';
  assert.equal(pane.hasQuery(), true);
});

test('Discovery keeps input focus before removing topic/clear UI and exits editing on passive actions', () => {
  const { component: pane, calls } = discoveryLogic('没有结果');
  pane.clearQuery(true);
  assert.deepEqual(calls, ['focus', ['query', ''], 'scroll']);
  calls.length = 0;
  pane.selectTopic('折叠屏');
  assert.deepEqual(calls, ['focus', 'stop', ['topic', '折叠屏'], 'scroll']);
  calls.length = 0;
  pane.clearQuery(false);
  assert.deepEqual(calls, ['focus', 'stop', ['query', ''], 'scroll']);
  calls.length = 0;
  pane.selectMode(1);
  pane.selectMode(1);
  assert.deepEqual(calls, ['stop', ['mode', 1], 'scroll']);
  calls.length = 0;
  pane.submitQuery('  小满 ');
  assert.equal(pane.query, '小满');
  assert.equal(calls[0], 'stop');
  assert.equal(calls.at(-1), 'scroll');
});

test('Discovery keeps native search and recovery targets wired to their stable IDs', () => {
  assert.match(discovery, /Search\(\{ value: this\.query,[\s\S]*?\.id\('discovery-search'\)/);
  assert.match(discovery, /\.id\('discovery-clear-query'\)[\s\S]*?\.onClick\(\(\) => this\.clearQuery\(true\)\)/);
  assert.match(discovery, /\.id\('discovery-clear-results'\)[\s\S]*?\.onClick\(\(\) => this\.clearQuery\(false\)\)/);
  assert.match(discovery, /\.id\('discovery-mode'\)/);
  assert.match(discovery, /\.id\('discovery-public-threads'\)/);
});

test('Library keeps read/busy states distinct from empty and keeps the selected tab focusable', () => {
  assert.match(library, /if \(this\.hasItems\)[\s\S]*?else if \(!this\.busy && this\.onRetryRead === undefined\)\s*\{\s*this\.EmptyLibrary\(\)/);
  assert.match(library, /\.id\('library-retry-read'\)[\s\S]*?this\.focusCurrentMode\(\); this\.onRetryRead\?\.\(\)/);
  assert.match(library, /\.id\('library-empty-all-posts'\)[\s\S]*?this\.focusCurrentMode\(\); this\.onMediaMode\(0\)/);
  assert.match(library, /\.id\(`library-mode-\$\{value\}`\)\.width\(this\.fontScale >= 1\.4 \? '50%' : '25%'\)/);
  assert.match(library, /\.accessibilitySelected\(this\.mode === value\)/);
});

test('Identity editor preserves native Next target, scaled input and multiline validation', () => {
  assert.match(library, /event\.keepEditableState\(\);\s*if \(this\.nameError\(\)\.length > 0\) \{ return; \}[\s\S]*?requestFocus\('identity-bio-input'\)/);
  assert.match(library, /TextArea\(\{ text: this\.bio,[\s\S]*?\.id\('identity-bio-input'\)[\s\S]*?\.fontSize\('16fp'\)/);
  assert.match(library, /\.enabled\(!this\.busy && normalizeIdentity\(this\.name, this\.bio\) !== undefined\)/);
});
