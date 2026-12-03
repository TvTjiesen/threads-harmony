import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = (file) => readFileSync(new URL(`../app/entry/src/main/ets/${file}.ets`, import.meta.url), 'utf8');
const discovery = source('components/DiscoveryPane');
const library = source('components/LibraryHub');
const model = source('model/LocalIdentity');
const identity = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(model))}`);

function evaluate(expression, component) {
  return new Function(`return (${expression});`).call(component);
}

function textNode(builder, id) {
  const node = builder.match(new RegExp(`^ *Text\\(([^\\n]*)\\)\\s*\\.id\\('${id}'\\)([^\\n]*(?:\\n +\\.[^\\n]*)*)`, 'm'));
  assert.ok(node, `Missing native Text '${id}'`);
  return { value: node[1], attributes: node[2] };
}

function privateMethods(ets, names) {
  return names.map((name) => {
    const method = ets.match(new RegExp(`^  private ${name}\\([^\\n]*\\{\\n[\\s\\S]*?^  \\}`, 'm'));
    assert.ok(method, `Missing ${name}`);
    return method[0].replace('  private ', '  ');
  }).join('\n');
}

test('an unmatched query cannot consume unlimited lines ahead of the recovery actions', () => {
  const empty = discovery.slice(discovery.indexOf('  EmptyResult()'), discovery.indexOf('  SearchScope()'));
  const echo = empty.match(/^ +Text\(([^\n]*?(?:this\.emptyQueryText\(\)|this\.query\.trim\(\))[^\n]*?)\)([^\n]*(?:\n +\.[^\n]*)*)/m);
  assert.ok(echo, 'the query is echoed in native Text');
  assert.match(echo[2], /\.maxLines\(2\)\.textOverflow\(\{ overflow: TextOverflow\.Ellipsis \}\)/,
    'only the query echo should have a two-line visual budget');
  assert.match(echo[2], /\.width\('100%'\).*\.wordBreak\(WordBreak\.BREAK_WORD\)/);
  const spoken = echo[2].match(/\.accessibilityText\((.*)\)$/m);
  assert.ok(spoken, 'the full query must remain available to accessibility services');
  const hint = empty.match(/^ +Text\((this\.mode === 1[^\n]+)\)([^\n]*(?:\n +\.[^\n]*)*)/m);
  assert.ok(hint, 'mode-specific advice must be a separate Text');
  assert.doesNotMatch(hint[2], /maxLines|textOverflow/);

  const body = privateMethods(discovery, ['emptyQueryText']);
  const Pane = new Function(`${stripTypeScriptTypes(`class Pane {${body}}`)}; return Pane;`)();
  const pane = new Pane();
  for (const [mode, guidance] of [[0, '试试更短的关键词。'], [1, '试试昵称或用户名。']]) {
    for (const query of ['W'.repeat(120), '  W'.repeat(36) + '🙂名字  ']) {
      Object.assign(pane, { query, mode });
      assert.equal(evaluate(echo[1], pane), `没有「${query.trim()}」的结果。`);
      assert.equal(evaluate(spoken[1], pane), `没有「${query.trim()}」的结果。`);
    }
    assert.equal(evaluate(hint[1], pane), guidance);
  }
  assert.match(empty, /Flex\(\{ wrap: FlexWrap\.Wrap/);
  for (const id of ['discovery-clear-query', 'discovery-switch-mode']) {
    const action = empty.match(new RegExp(`\\.id\\('${id}'\\)([^\\n]*(?:\\n +\\.[^\\n]*)*)`));
    assert.ok(action, `${id} remains available`);
    assert.match(action[1], /\.constraintSize\(\{ minHeight: 48, maxWidth: '100%' \}\)/);
    assert.match(action[1], /\.labelStyle\(\{ maxLines: 2 \}\)/);
  }
});

test('saved maximum-length identity reaches the measured profile Text nodes unchanged', () => {
  const profile = library.slice(library.indexOf('  Profile()'), library.indexOf('  ModeButton('));
  const name = textNode(profile, 'library-identity-name');
  const bio = textNode(profile, 'library-identity-bio');
  assert.match(name.attributes, /\.layoutWeight\(1\).*\.fontSize\('30fp'\)/);
  assert.match(profile, /if \(this\.fontScale < 1\.4\) \{\s+Stack\(\)/);
  assert.match(bio.attributes, /\.width\('100%'\).*\.fontSize\('16fp'\)/);
  for (const node of [name, bio]) {
    assert.match(node.attributes, /\.wordBreak\(WordBreak\.BREAK_WORD\)/);
    assert.doesNotMatch(node.attributes, /\.maxLines\(|\.textOverflow\(/);
  }
  const fixture = {
    name: 'W'.repeat(identity.IDENTITY_NAME_LIMIT - 1) + '🙂',
    bio: 'm'.repeat(identity.IDENTITY_BIO_LIMIT - 2) + '\n尾',
  };
  const editor = library.slice(library.indexOf('export struct IdentityEditor'));
  const body = privateMethods(editor, ['fieldCount', 'nameError', 'cleanBio', 'bioError']);
  const Editor = new Function('identity', `const { identityLength, normalizeIdentity, IDENTITY_NAME_LIMIT, IDENTITY_BIO_LIMIT } = identity;
    ${stripTypeScriptTypes(`class Editor {${body}}`)}; return Editor;`)(identity);
  const draft = Object.assign(new Editor(), { name: fixture.name, bio: fixture.bio.replace('\n', '\r\n') });
  assert.equal(draft.nameError(), '');
  assert.equal(draft.bioError(), '');
  assert.equal(draft.fieldCount(draft.name, identity.IDENTITY_NAME_LIMIT), '24 / 24 个字符');
  assert.equal(draft.fieldCount(draft.cleanBio(), identity.IDENTITY_BIO_LIMIT), '160 / 160 个字符');
  const normalized = identity.normalizeIdentity(draft.name, draft.bio);
  assert.deepEqual(normalized, fixture);
  draft.name += '🙂';
  draft.bio += '🙂';
  assert.equal(draft.nameError(), '名称最多 24 个字符。');
  assert.equal(draft.bioError(), '简介最多 160 个字符。');
  const profileState = { identity: identity.decodeIdentity(JSON.stringify(normalized)) };
  assert.equal(evaluate(name.value, profileState), fixture.name);
  assert.equal(evaluate(bio.value, profileState), fixture.bio);
  assert.equal(evaluate(bio.value, { identity: identity.emptyIdentity() }), '添加个人简介，展示你的 Threads 风格');
});
