import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../app/entry/src/main/ets/components/ConversationPane.ets', import.meta.url), 'utf8');

function builder(name) {
  const body = source.match(new RegExp(`^  ${name}\\([^\\n]*\\) \\{([\\s\\S]*?)^  \\}`, 'm'))?.[1];
  assert.ok(body, `missing ${name} builder`);
  return body;
}

// Source contracts for native attributes; Node does not render ArkUI or run a screen reader.
test('the reply editor keeps a visible recipient label, a matching input name, and a meaningful count', () => {
  const editor = builder('Editor');
  const input = builder('ReplyInput');
  assert.match(source, /return this\.recipient \|\| '原帖作者'/);
  assert.match(source, /return '本机回复：' \+ this\.recipientLabel\(\)/);
  assert.match(editor, /Text\(this\.replyInputLabel\(\)\)[\s\S]*?\.accessibilityLevel\('no'\)/);
  assert.match(input, /TextArea\(\{ text: this\.draft, placeholder:/);
  assert.match(input, /\.id\('convo-input'\)[\s\S]*?\.maxLength\(REPLY_LIMIT\)/);
  assert.match(input, /\.accessibilityText\(this\.replyInputLabel\(\)\)[\s\S]*?\.accessibilityDescription\(this\.contextLine \? `最多 \$\{REPLY_LIMIT\} 个字符。上下文：\$\{this\.contextLine\}`/);
  assert.match(editor, /Text\(`\$\{this\.draft\.length\}\/\$\{REPLY_LIMIT\}`\)[\s\S]*?\.accessibilityText\(`已输入 \$\{this\.draft\.length\} 个字符，上限 \$\{REPLY_LIMIT\} 个字符`\)/);
});

test('native reply buttons identify their target or draft state without changing their callback', () => {
  assert.match(builder('DiscussionHeader'), /\.id\('convo-reply-root'\)[\s\S]*?\.accessibilityText\(this\.rootAuthor \? `回复原帖，作者 \$\{this\.rootAuthor\}` : '回复原帖'\)\s*\.onClick\(\(\) => this\.editReply\(''\)\)/);
  assert.match(builder('ReplyRow'), /\.id\('convo-reply-' \+ row\.id\)[\s\S]*?\.accessibilityText\('回复 ' \+ row\.author \+ ' 的这条回复'\)\.onClick\(\(\) => this\.editReply\(row\.id\)\)/);
  assert.match(source, /return \(this\.draft\.length > 0 \? '继续回复 ' : '回复 '\) \+ this\.recipientLabel\(\)/);
  assert.match(builder('CollapsedEntry'), /Text\(this\.replyEntryLabel\(\) \+ '…'\)[\s\S]*?\.id\('convo-compose'\)[\s\S]*?\.accessibilityText\(this\.replyEntryLabel\(\)\)\.onClick\(\(\) => this\.onExpand\(\)\)/);
  const submit = builder('ReplySubmit');
  assert.match(submit, /Button\(this\.busy \? '正在保存…' : '保存本机回复'/);
  assert.match(submit, /\.id\('convo-submit'\)[\s\S]*?\.accessibilityText\(`\$\{this\.busy \? '正在保存' : '保存'\}本机回复：\$\{this\.recipientLabel\(\)\}`\)/);
  assert.match(submit, /\.accessibilityDescription\('不会发送到 Threads'\)\s*\.enabled\(!this\.busy && this\.draft\.trim\(\)\.length > 0 && this\.draft\.length <= REPLY_LIMIT\)\s*\.onClick\(\(\) => this\.onSend\(\)\)/);
});
