#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createHdc, dumpTree, parseArgs } from './device-smoke.mjs';

const HELP = `Usage: node tools/input-device-smoke.mjs --hdc <absolute executable> --serial <exact HDC target> --ui
       node tools/input-device-smoke.mjs --help

Use a dedicated test device/emulator with the current app unlocked and foreground at root Home.
The composer must load as one empty part without attachments after opening from Home. If the
app has a draft, leave it intact: this smoke refuses to type in a nonempty or ambiguous composer.
Do not interact or switch apps during the run. Controls, count and attachment status must be visible.

Checks the composer label and character count, enters one synthetic ASCII marker, adds a blank
part, checks isolation on switching back, and discards only a positively identified transient edit.
Reopens to verify the blank baseline and returns to Home. No save, publish, clear, delete, launch,
installation, or app settings actions. This does not validate a particular keyboard or IME.
An app-scoped UI tree is temporary; no raw tree, HDC output, draft text or serial is logged.
If interrupted or refused, the smoke issues no recovery actions. Leave existing drafts alone;
manually discard only after verifying the unsaved changes are exclusively from this smoke.
`;

const NAV_IDS = ['nav-home', 'nav-search', 'nav-activity', 'nav-profile', 'nav-compose'];
const BODY = 'draft-part-body';
const BODY_LABEL = '写帖草稿正文';
const LIMIT = 500;
const NO_ATTACHMENTS = '最多四张图片，或一段本机 MP4（60 秒、64 MiB 以内）。';
const ADD = 'thread-add-part';
const BACK = 'composer-back';
const DISCARD = 'composer-discard';
const DECISION = 'composer-decision-title';
const FORBIDDEN = /^(?:composer-(?:clear|save|preview-confirm)|thread-(?:preview|remove-part|move-.+)|draft-(?:photo-(?:pick|(?:earlier|later|remove)-.+)|video-.+))$/;
const TAP_IDS = new Set(['nav-compose', BODY, ADD, 'thread-part-0', 'thread-part-1', BACK, DISCARD]);
const OTHER_CONTROL = /^(?:nav-(?:home|search|activity|profile)|composer-keep)$/;
const COMMAND_FAILED = /^\s*(?:\[fail\]|error\b|failed\b|fail:)/mi;
const RETRIES = 5;
const SETTLE_MS = 250;

class InputSmokeError extends Error {}

const isTrue = value => value === true || value === 'true';
const isFalse = value => value === false || value === 'false';
const exactText = (node, text) => node?.text === text || node?.description === text;
const exactDecisionText = (node, text) => exactText(node, text) &&
  [node.text, node.description].every(value => value === undefined || value === '' || value === text);
const present = (nodes, text) => nodes.some(node => exactText(node, text));
const has = (nodes, id) => nodes.some(node => node.id === id);

function unique(nodes, id) {
  const matches = nodes.filter(node => node.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}

function pointFor(nodes, id) {
  const node = unique(nodes, id);
  if (!TAP_IDS.has(id) || !node?.rect || !isTrue(node.enabled)) return undefined;
  const { left, top, right, bottom } = node.rect;
  const x = Math.floor(left + (right - left) / 2);
  const y = Math.floor(top + (bottom - top) / 2);
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0) return undefined;
  // A coordinate shared with another known control is not safe to inject into.
  if (nodes.some(other => other !== node && other.rect &&
    (TAP_IDS.has(other.id) || OTHER_CONTROL.test(other.id) || FORBIDDEN.test(other.id)) &&
    x >= other.rect.left && x < other.rect.right && y >= other.rect.top && y < other.rect.bottom)) return undefined;
  return [String(x), String(y)];
}

function home(nodes) {
  return NAV_IDS.every(id => unique(nodes, id)) && isTrue(unique(nodes, 'nav-home')?.selected) &&
    unique(nodes, 'home-feed') && present(nodes, 'Threads') &&
    !nodes.some(node => node.id?.startsWith?.('composer-') || node.id === BODY);
}

function composer(nodes, { part, total, text }) {
  const field = unique(nodes, BODY);
  const parts = nodes.filter(node => /^thread-part-\d+$/.test(node.id));
  const length = text.length;
  return unique(nodes, BACK) && !has(nodes, 'composer-preview-confirm') && present(nodes, '写帖草稿') &&
    field?.text === text &&
    (field.description === BODY_LABEL || nodes.some(node => node !== field && exactText(node, BODY_LABEL)) ||
      (field.type === 'TextArea' && field.description === `本段最多 ${LIMIT} 个字符`)) &&
    (present(nodes, `本段字数 ${length} / ${LIMIT}`) || present(nodes, `本段已输入 ${length} 个字符，最多 ${LIMIT} 个字符`)) &&
    parts.length === total && Array.from({ length: total }, (_, i) => unique(parts, `thread-part-${i}`)).every(Boolean) &&
    parts.filter(node => isTrue(node.selected)).length === 1 && isTrue(unique(parts, `thread-part-${part}`)?.selected);
}

function attachmentFree(nodes) {
  return exactText(unique(nodes, 'draft-photo-count'), NO_ATTACHMENTS) &&
    !nodes.some(node => /^(?:draft-video-remove|draft-photo-(?:earlier|later|remove)-.+|composer-clear)$/.test(node.id));
}

function editing(nodes) {
  return !has(nodes, DECISION) && !has(nodes, DISCARD) && !has(nodes, 'composer-keep') &&
    isTrue(unique(nodes, BODY)?.enabled);
}

function blankBaseline(nodes) {
  return composer(nodes, { part: 0, total: 1, text: '' }) && editing(nodes) && attachmentFree(nodes) &&
    isFalse(unique(nodes, 'composer-save')?.enabled) && isFalse(unique(nodes, 'thread-preview')?.enabled);
}

export async function uiSmoke(hdc, log, { snapshot = () => dumpTree(hdc), pause = delay } = {}) {
  const marker = `T${randomUUID().slice(0, 3)}`;
  const first = { part: 0, total: 1, text: marker };
  const second = { part: 1, total: 2, text: '' };
  const restored = { ...first, total: 2 };
  const ownsVisibleEdit = nodes => composer(nodes, restored) && attachmentFree(nodes);

  async function expect(label, inspect) {
    for (let i = 0; i < RETRIES; i++) {
      if (i) await pause(SETTLE_MS);
      let nodes;
      try {
        nodes = await snapshot();
      } catch {
        throw new InputSmokeError(`${label}: app-scoped snapshot or temporary tree cleanup failed.`);
      }
      const result = inspect(nodes);
      if (result) return result;
    }
    throw new InputSmokeError(`${label}: expected state not confirmed; no further UI actions taken.`);
  }

  async function action(label, id, state, input) {
    const point = await expect(label, nodes => state(nodes) && pointFor(nodes, id));
    try {
      const command = input === undefined ? ['click', ...point] : ['inputText', ...point, input];
      const result = await hdc(label, 'shell', 'uitest', 'uiInput', ...command);
      if (COMMAND_FAILED.test(result)) throw new InputSmokeError();
    } catch {
      throw new InputSmokeError(`${label}: UITest action failed; no further UI actions taken.`);
    }
    await pause(SETTLE_MS);
  }

  await action('Open composer from root Home', 'nav-compose', home);
  await action('Require blank single-part composer with label, zero count, and no attachments', BODY, blankBaseline, marker);
  await action('Check exact entered text and count before adding a part', ADD, nodes => composer(nodes, first) && editing(nodes));
  log('PASS composer label, blank baseline, and exact count after synthetic input');
  await action('Check newly added part is empty before switching back', 'thread-part-0', nodes =>
    composer(nodes, second) && editing(nodes) && attachmentFree(nodes));
  await action('Check original part retained only the synthetic text before requesting Back', BACK, nodes =>
    ownsVisibleEdit(nodes) && editing(nodes));
  log('PASS added part stayed blank and switching back restored the synthetic text and count');

  // Clear and Remove reuse the discard ID. Require the exact Leave prompt and the still-visible run marker.
  await action('Verify ownership and the exact unsaved-changes prompt before discard', DISCARD, nodes =>
    ownsVisibleEdit(nodes) && isFalse(unique(nodes, BODY)?.enabled) &&
    exactDecisionText(unique(nodes, DECISION), '放弃未保存的修改？') &&
    exactDecisionText(unique(nodes, DISCARD), '放弃修改并返回') &&
    exactDecisionText(unique(nodes, 'composer-keep'), '继续编辑') &&
    present(nodes, '之前保存到本机的内容会保留。') && !has(nodes, 'composer-save'));
  await action('Verify return to Home and reopen composer', 'nav-compose', home);
  await action('Verify blank baseline was restored without saving', BACK, blankBaseline);
  await expect('Return to root Home', home);
  log('PASS only transient edits were discarded; reopened blank baseline and returned to Home');
}

export async function main(args, { log = console.log, error = console.error, execute, pause } = {}) {
  let options;
  try {
    options = parseArgs(args);
    if (!options.help && (!options.ui || /^(?:any|all|default)$/i.test(options.serial))) {
      throw new InputSmokeError('--ui and an exact HDC target are required for device access.');
    }
  } catch (err) {
    error(`Usage error: ${err.message} Run with --help.`);
    return 2;
  }
  if (options.help) {
    log(HELP);
    return 0;
  }
  try {
    await uiSmoke(createHdc(options, execute), log, { pause });
    return 0;
  } catch (err) {
    error(`FAIL ${err instanceof InputSmokeError ? err.message : 'Unexpected composer smoke error.'}`);
    error('Leave existing drafts untouched. Manually discard only if you can verify all unsaved changes belong to this smoke.');
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
