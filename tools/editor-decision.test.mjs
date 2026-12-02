import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const component = readFileSync(new URL('../app/entry/src/main/ets/components/EditorDecision.ets', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('../app/entry/src/main/ets/pages/Timeline.ets', import.meta.url), 'utf8');
const postEditor = timeline.match(/^  PostEditorContent\(\) \{([\s\S]*?)^  \}/m)?.[1];
const detailDestination = timeline.match(/^  DetailDestination\(name: string, post\?: MockPost\) \{([\s\S]*?)^  \}/m)?.[1];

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

test('Timeline imports the shared decision component and routes both editor leave confirmations', () => {
  assert.match(timeline, /^import \{ EditorDecision \} from '\.\.\/components\/EditorDecision';$/m);
  assert.doesNotMatch(timeline, /@Builder\s+EditorDecision\s*\(/);
  assert.doesNotMatch(timeline, /^  EditorDecision\s*\(/m);
  assert.doesNotMatch(timeline, /^\s*(?:export\s+)?struct\s+EditorDecision\b/m);
  assert.doesNotMatch(timeline, /\bthis\.EditorDecision\s*\(/);

  assert.ok(postEditor, 'PostEditorContent method is present');
  assert.match(postEditor, /if \(this\.editConfirmLeave\) \{\s*EditorDecision\(\{[\s\S]*?onContinue:\s*\(\)\s*=>\s*\{\s*this\.editConfirmLeave\s*=\s*false;\s*\}[\s\S]*?onDiscard:\s*\(\)\s*=>\s*this\.leaveComposer\(\)/);

  assert.ok(detailDestination, 'DetailDestination method is present');
  assert.match(detailDestination, /if \(this\.identityConfirmLeave\) \{\s*EditorDecision\(\{[\s\S]*?onContinue:\s*\(\)\s*=>\s*\{\s*this\.identityConfirmLeave\s*=\s*false;\s*\}[\s\S]*?onDiscard:\s*\(\)\s*=>\s*this\.closePost\(\)/);
});
