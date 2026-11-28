import assert from 'node:assert/strict';
import { stat, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { BUNDLE, parseTree } from './device-smoke.mjs';
import { main, uiSmoke } from './input-device-smoke.mjs';

const EXE = process.platform === 'win32' ? 'C:/DevEco Studio/toolchains/hdc.exe' : '/opt/DevEco Studio/toolchains/hdc';
const SERIAL = 'MOCK-TARGET-1234';
const ARGS = ['--hdc', EXE, '--serial', SERIAL];
const PRIVATE = 'do-not-print-this-existing-draft-or-raw-output';
const LABEL = '写帖草稿正文';
const NO_ATTACHMENTS = '最多四张图片，或一段本机 MP4（60 秒、64 MiB 以内）。';
const PAUSE = async () => {};
const node = (id, x, y, attr = {}) => ({ attributes: {
  id, bounds: `[${x},${y}][${x + 40},${y + 40}]`, enabled: 'true', ...attr,
} });
const textNode = (text, y) => node('', 120, y, { text });
const tree = (...children) => JSON.stringify({ children });
const home = tree(...['home', 'search', 'activity', 'profile', 'compose'].map((key, i) =>
  node(`nav-${key}`, i * 50, 650, { selected: String(i === 0) })), node('home-feed', 0, 100), textNode('Threads', 20));

function composer({ text = '', count = text?.length ?? 0, part = 0, total = 1, decision,
  photos = NO_ATTACHMENTS, body = {}, countAttr = { text: `本段字数 ${count} / 500` },
  secondSelected = part === 1, title = '写帖草稿', extra = [] } = {}) {
  return tree(node('composer-back', 0, 0), textNode(title, 0),
    node('thread-part-0', 0, 90, { selected: String(part === 0) }),
    ...(total === 2 ? [node('thread-part-1', 50, 90, { selected: String(secondSelected) })] : []),
    node('thread-add-part', 100, 90),
    node('draft-part-body', 0, 180, { text, description: LABEL, enabled: String(!decision), ...body }),
    node('', 0, 220, countAttr), node('draft-photo-count', 0, 270, { text: photos }),
    ...(decision ? [node('composer-decision-title', 0, 500, { text: decision.title }),
      textNode(decision.detail, 550), node('composer-keep', 0, 600, { text: '继续编辑' }),
      node('composer-discard', 50, 600, { text: decision.confirm })] : [
      node('composer-save', 0, 600, { enabled: String(!!text) }),
      node('thread-preview', 50, 600, { enabled: String(!!text && total === 1) })]), ...extra);
}

const leave = { title: '放弃未保存的修改？', detail: '之前保存到本机的内容会保留。', confirm: '放弃修改并返回' };
const click = (x, y) => ['shell', 'uitest', 'uiInput', 'click', String(x), String(y)];
const commands = [click(220, 670), ['shell', 'uitest', 'uiInput', 'inputText', '20', '200'],
  click(120, 110), click(20, 110), click(20, 20), click(70, 620), click(220, 670), click(20, 20)];
const deviceBody = { type: 'TextArea', description: '本段最多 500 个字符' };
const stages = marker => [home, composer({ body: deviceBody }), composer({ text: marker, body: deviceBody }),
  composer({ part: 1, total: 2 }), composer({ text: marker, total: 2 }),
  composer({ text: marker, total: 2, decision: leave }), home, composer(), home];

function capture() {
  const messages = [];
  const output = message => messages.push(message);
  return { messages, log: output, error: output };
}

test('requires explicit --ui, absolute hdc path and exact target without echoing input', async () => {
  for (const [args, status, message] of [
    [['--help'], 0, /Usage:/], [[], 2, /both required/], [ARGS, 2, /--ui and an exact HDC target/],
    [['--ui'], 2, /both required/], [[...ARGS, '--ui', '--ui'], 2, /not be repeated/],
    [['--ui', '--hdc', 'hdc', '--serial', SERIAL], 2, /absolute local/],
    [['--ui', '--hdc', EXE, '--serial', `${SERIAL};${PRIVATE}`], 2, /exact HDC/],
    [['--ui', '--hdc', EXE, '--serial', 'any'], 2, /exact HDC/],
    [[...ARGS, '--ui', '--command', PRIVATE], 2, /Unknown argument/],
  ]) {
    let calls = 0;
    const out = capture();
    assert.equal(await main(args, { ...out, execute: () => { calls++; } }), status);
    assert.equal(calls, 0);
    assert.match(out.messages[0], message);
    assert.doesNotMatch(out.messages.join('\n'), new RegExp(`${SERIAL}|${PRIVATE}`));
  }
});

test('the opt-in CLI uses scoped snapshots, temporary cleanup, and only the expected composer actions', async () => {
  const out = capture();
  const remotes = new Set();
  const locals = [];
  let step = 0;
  let phase = 'dump';
  let remote;
  let marker;
  let mockError;
  function execute(file, argv, options, done) {
    async function mock() {
      assert.equal(file, EXE);
      assert.equal(options.shell, false);
      assert.deepEqual(argv.slice(0, 2), ['-t', SERIAL]);
      const cmd = argv.slice(2);
      switch (phase) {
        case 'dump':
          remote = cmd.at(-1);
          assert.deepEqual(cmd, ['shell', 'uitest', 'dumpLayout', '-b', BUNDLE, '-a', '-p', remote]);
          assert.match(remote, /^\/data\/local\/tmp\/threads-smoke-[a-f0-9-]{36}\.json$/);
          assert.ok(!remotes.has(remote));
          remotes.add(remote);
          phase = 'receive';
          return `DumpLayout saved to ${remote}`;
        case 'receive': {
          const local = cmd.at(-1);
          assert.deepEqual(cmd, ['file', 'recv', remote, local]);
          locals.push(local);
          await writeFile(local, stages(marker)[step]);
          phase = 'cleanup';
          return 'FileTransfer finish';
        }
        case 'cleanup':
          assert.deepEqual(cmd, ['shell', 'rm', '-f', remote]);
          phase = step < commands.length ? 'action' : 'finished';
          return '';
        case 'action':
          if (step === 1) {
            marker = cmd.pop();
            assert.match(marker, /^T[a-f0-9]{3}$/);
          }
          assert.deepEqual(cmd, commands[step++]);
          phase = 'dump';
          return PRIVATE;
        default:
          assert.fail('Unexpected device invocation after final snapshot');
      }
    }
    mock().then(stdout => done(null, stdout, PRIVATE), err => {
      mockError = err;
      done(err, PRIVATE, PRIVATE);
    });
  }
  const status = await main([...ARGS, '--ui'], { ...out, execute, pause: PAUSE });
  if (mockError) throw mockError;
  assert.equal(status, 0);
  assert.equal(step, commands.length);
  assert.equal(phase, 'finished');
  assert.equal(remotes.size, commands.length + 1);
  await Promise.all(locals.map(local => assert.rejects(stat(local), { code: 'ENOENT' })));
  assert.equal(out.messages.length, 3);
  assert.ok(out.messages.every(message => message.startsWith('PASS ')));
  assert.doesNotMatch(out.messages.join('\n'), new RegExp(`${SERIAL}|${PRIVATE}|${marker}`));
});

async function expectRefusal(index, replacement, message) {
  const actual = [];
  let marker;
  let captures = 0;
  await assert.rejects(uiSmoke(async (_label, ...cmd) => {
    actual.push(cmd);
    if (cmd[3] === 'inputText') marker = cmd.pop();
    return '';
  }, () => {}, {
    snapshot: async () => {
      captures++;
      return parseTree(actual.length === index ? replacement(marker) : stages(marker)[actual.length]);
    },
    pause: PAUSE,
  }), err => message.test(err.message) && !err.message.includes(PRIVATE) && (!marker || !err.message.includes(marker)));
  assert.deepEqual(actual, commands.slice(0, index));
  assert.equal(captures, index + 5);
}

test('refuses to type unless the composer is provably empty and on the only part', async () => {
  for (const fixture of [
    () => composer({ text: PRIVATE }),
    () => composer({ text: ' ' }),
    () => composer({ total: 2 }),
    () => composer({ photos: '图片 1 / 4' }),
    () => composer({ extra: [node('draft-video-remove', 100, 270)] }),
    () => composer({ extra: [node('composer-clear', 100, 320)] }),
    () => composer({ body: { text: undefined } }),
    () => composer({ body: { description: undefined } }),
    () => composer({ body: { enabled: undefined } }),
    () => composer({ body: { visible: 'false' } }),
    () => composer({ count: 1 }),
    () => composer({ decision: leave }),
    () => composer({ extra: [node('draft-part-body', 200, 180)] }),
    () => composer({ extra: [node('composer-clear', 0, 180, { visible: 'false' }),
      node('draft-photo-pick', 0, 180)] }),
  ]) await expectRefusal(1, fixture, /Require blank single-part composer/);
});

test('stops if an injected change, switch result, or discard ownership is not confirmed', async () => {
  for (const [index, fixture, stage] of [
    [0, () => composer({ text: PRIVATE }), /root Home/],
    [2, () => composer({ text: PRIVATE }), /exact entered text/],
    [2, marker => composer({ text: marker, count: 0 }), /exact entered text/],
    [3, marker => composer({ text: marker, part: 1, total: 2 }), /newly added part is empty/],
    [3, () => composer({ part: 1, total: 2, secondSelected: false }), /newly added part is empty/],
    [4, () => composer({ text: PRIVATE, total: 2 }), /original part retained/],
    [5, marker => composer({ text: marker + PRIVATE, total: 2, decision: leave }), /before discard/],
    [5, marker => composer({ text: marker, total: 2, decision: { ...leave, title: '清空已经保存的草稿？',
      confirm: '确认清空' } }), /before discard/],
    [5, marker => composer({ text: marker, total: 2, decision: { ...leave, title: '删除这一段？' } }), /before discard/],
    [5, marker => composer({ text: marker, total: 2, decision: { ...leave, confirm: '确认清空' } }), /before discard/],
    [5, marker => composer({ text: marker, total: 2, decision: leave }).replace(
      `\"text\":\"${leave.confirm}\"`, `\"text\":\"确认清空\",\"description\":\"${leave.confirm}\"`), /before discard/],
    [5, marker => composer({ text: marker, total: 2, decision: { ...leave, detail: PRIVATE } }), /before discard/],
    [5, marker => composer({ text: marker, total: 2, decision: leave,
      extra: [node('composer-discard', 170, 600, { text: leave.confirm })] }), /before discard/],
    [7, marker => composer({ text: marker, total: 2 }), /blank baseline was restored/],
  ]) await expectRefusal(index, fixture, stage);
});

test('snapshot and HDC exceptions stop the run without leaking raw device output or recovering', async () => {
  const actual = [];
  await assert.rejects(uiSmoke(async (_label, ...cmd) => {
    actual.push(cmd);
    return `[Fail] ${PRIVATE}`;
  }, () => {}, { snapshot: async () => parseTree(home), pause: PAUSE }), {
    message: 'Open composer from root Home: UITest action failed; no further UI actions taken.',
  });
  assert.deepEqual(actual, commands.slice(0, 1));
  await assert.rejects(uiSmoke(() => assert.fail('must not click on snapshot error'), () => {}, {
    snapshot: async () => { throw new Error(PRIVATE); }, pause: PAUSE,
  }), { message: 'Open composer from root Home: app-scoped snapshot or temporary tree cleanup failed.' });
  const out = capture();
  assert.equal(await main([...ARGS, '--ui'], { ...out, pause: PAUSE, execute(_file, _argv, _opts, done) {
    done(new Error(PRIVATE), PRIVATE, PRIVATE);
  } }), 1);
  assert.doesNotMatch(out.messages.join('\n'), new RegExp(`${SERIAL}|${PRIVATE}`));
  assert.match(out.messages.at(-1), /Manually discard only if you can verify/);
});
