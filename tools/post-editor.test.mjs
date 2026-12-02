import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const component = readFileSync(new URL('../app/entry/src/main/ets/components/PostEditor.ets', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('../app/entry/src/main/ets/pages/Timeline.ets', import.meta.url), 'utf8');

test('PostEditor is an exported component declaring the six inputs and five default callbacks', () => {
  assert.match(component, /@Component\s+export\s+struct\s+PostEditor\s*\{/);

  const props = [
    ['body', 'string'],
    ['bodyLimit', 'number'],
    ['busy', 'boolean'],
    ['canSave', 'boolean'],
    ['message', 'string'],
    ['confirmLeave', 'boolean']
  ];
  for (const [name, type] of props) {
    assert.match(component, new RegExp(`@Prop\\s+${name}\\s*:\\s*${type}\\s*=`), `missing @Prop ${name}: ${type}`);
  }
  assert.equal([...component.matchAll(/@Prop\b/g)].length, 6, 'expected exactly six @Prop declarations');

  for (const name of ['onBack', 'onSave', 'onContinue', 'onDiscard']) {
    assert.match(
      component,
      new RegExp(`${name}\\s*:\\s*\\(\\)\\s*=>\\s*void\\s*=\\s*\\(\\):\\s*void\\s*=>\\s*\\{\\s*\\};`),
      `missing default empty callback ${name}`
    );
  }
  assert.match(
    component,
    /onBodyChange\s*:\s*\(value:\s*string\)\s*=>\s*void\s*=\s*\(_value:\s*string\):\s*void\s*=>\s*\{\s*\};/,
    'missing default empty callback onBodyChange'
  );
});

test('PostEditor exposes its input/save ids, two 48-high buttons, and app.color resources', () => {
  assert.ok(component.includes("'post-editor-input'"), 'missing post-editor-input id');
  assert.ok(component.includes("'post-editor-save'"), 'missing post-editor-save id');
  assert.equal(
    [...component.matchAll(/\.constraintSize\(\{\s*minHeight:\s*48\s*\}\)/g)].length,
    2,
    'expected both buttons to declare minHeight: 48'
  );
  for (const token of [
    'timeline_text_primary',
    'timeline_text_body',
    'timeline_text_secondary',
    'timeline_surface_muted',
    'timeline_action',
    'timeline_on_action'
  ]) {
    assert.ok(component.includes(`$r('app.color.${token}')`), `missing color resource ${token}`);
  }
});

test('Timeline imports PostEditor and PostEditorContent wires all six states and five callbacks', () => {
  assert.match(timeline, /^import \{ PostEditor \} from '\.\.\/components\/PostEditor';$/m);

  const method = timeline.match(/^  PostEditorContent\(\) \{([\s\S]*?)^  \}/m)?.[1];
  assert.ok(method, 'PostEditorContent method is present');

  const stateBindings = [
    /body:\s*this\.editBody/,
    /bodyLimit:\s*POST_DRAFT_LIMIT/,
    /busy:\s*this\.libraryBusy/,
    /canSave:\s*this\.canSavePostEdit\(\)/,
    /message:\s*this\.editMessage/,
    /confirmLeave:\s*this\.editConfirmLeave/
  ];
  for (const re of stateBindings) {
    assert.match(method, re, `missing state binding ${re}`);
  }

  const callbackBindings = [
    /onBack:\s*\(\)\s*=>\s*this\.requestPostEditorBack\(\)/,
    /onBodyChange:\s*\(value:\s*string\)\s*=>\s*\{\s*this\.editBody\s*=\s*value;\s*this\.editMessage\s*=\s*'';\s*\}/,
    /onSave:\s*\(\)\s*=>\s*\{\s*this\.savePostEdit\(\);\s*\}/,
    /onContinue:\s*\(\)\s*=>\s*\{\s*this\.editConfirmLeave\s*=\s*false;\s*\}/,
    /onDiscard:\s*\(\)\s*=>\s*this\.leaveComposer\(\)/
  ];
  for (const re of callbackBindings) {
    assert.match(method, re, `missing callback binding ${re}`);
  }
});
