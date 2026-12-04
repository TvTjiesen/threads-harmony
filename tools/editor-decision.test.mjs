import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const component = readFileSync(new URL('../app/entry/src/main/ets/components/EditorDecision.ets', import.meta.url), 'utf8');
const postEditorComponent = readFileSync(new URL('../app/entry/src/main/ets/components/PostEditor.ets', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('../app/entry/src/main/ets/pages/Timeline.ets', import.meta.url), 'utf8');

test('EditorDecision exposes its callbacks, confirmation copy, sizing, and color resources', () => {
  assert.match(component, /@Component\s+export\s+struct\s+EditorDecision\s*\{/);
  assert.match(component, /onContinue:\s*\(\)\s*=>\s*void\s*=\s*\(\):\s*void\s*=>\s*\{\s*\};/);
  assert.match(component, /onDiscard:\s*\(\)\s*=>\s*void\s*=\s*\(\):\s*void\s*=>\s*\{\s*\};/);
  assert.ok(component.includes('放弃未保存的修改？'));
  assert.ok(component.includes('继续编辑'));
  assert.ok(component.includes('放弃修改并返回'));
  assert.equal([...component.matchAll(/\.constraintSize\(\{\s*minHeight:\s*48\s*\}\)/g)].length, 2);
  assert.match(component, /\.onClick\(\(\)\s*=>\s*this\.onContinue\(\)\)/);
  assert.match(component, /\.onClick\(\(\)\s*=>\s*this\.onDiscard\(\)\)/);
  for (const token of ['timeline_text_primary', 'timeline_action', 'timeline_on_action', 'timeline_text_body']) {
    assert.ok(component.includes(`$r('app.color.${token}')`), `missing color resource ${token}`);
  }
});

test('PostEditor hosts the leave confirmation and delegates both decision callbacks', () => {
  assert.match(postEditorComponent, /^import \{ EditorDecision \} from '\.\/EditorDecision';$/m);
  assert.match(
    postEditorComponent,
    /if \(this\.confirmLeave\) \{\s*EditorDecision\(\{\s*onContinue:\s*\(\)\s*=>\s*this\.onContinue\(\),\s*onDiscard:\s*\(\)\s*=>\s*this\.onDiscard\(\)\s*\}\)/
  );
});

test('Timeline keeps the IDENTITY_EDITOR leave confirmation and has no inline EditorDecision residue', () => {
  assert.match(timeline, /^import \{ EditorDecision \} from '\.\.\/components\/EditorDecision';$/m);
  assert.doesNotMatch(timeline, /@Builder\s+EditorDecision\s*\(/);
  assert.doesNotMatch(timeline, /^  EditorDecision\s*\(/m);
  assert.doesNotMatch(timeline, /^\s*(?:export\s+)?struct\s+EditorDecision\b/m);
  assert.doesNotMatch(timeline, /\bthis\.EditorDecision\s*\(/);

  const identityBranch = timeline.match(/else if \(name === IDENTITY_EDITOR\) \{([\s\S]*?)\} else if \(name === POST_EDITOR\)/)?.[1];
  assert.ok(identityBranch, 'IDENTITY_EDITOR branch is present');
  assert.match(
    identityBranch,
    /if \(this\.identityConfirmLeave\) \{\s*EditorDecision\(\{[\s\S]*?onContinue:\s*\(\)\s*=>\s*\{\s*this\.identityConfirmLeave\s*=\s*false;\s*\}[\s\S]*?onDiscard:\s*\(\)\s*=>\s*this\.closePost\(\)/
  );
});
