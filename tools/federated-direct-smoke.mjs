#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createHdc, dumpTree, parseArgs } from './device-smoke.mjs';

const HELP = `Usage: node tools/federated-direct-smoke.mjs --hdc <absolute executable> --serial <exact HDC target> --ui
Prepare the unlocked app's native Threads public reader at the top with its default direct source
and no existing results. Taps only “试读 @threads” once. Does not select the development relay,
start apps, change settings, add subscriptions or log account data, post text or raw device output.
A PASS covers the native public list only, not media, replies, or Windows-independent device setup.
`;
const SOURCE = '设备直连 3 个公开联邦节点';
const EMPTY = '这个联邦节点没有找到该作者的公开帖子。';
const NO_BODY = '此帖没有可显示的正文。';
const POST = /^federated-body-(?:(mastodon\.social|fosstodon\.org|social\.vivaldi\.net)-)?([1-9]\d{0,19})$/;
const NEGATIVE = /^(?:\[fail\]|error\b|failed\b|fail:)/mi;
const unique = (nodes, id) => {
  const rows = nodes.filter(node => node?.id === id);
  return rows.length === 1 ? rows[0] : undefined;
};
const label = (node, value) => node?.text === value || node?.description === value;

function direct(nodes) {
  return Boolean(unique(nodes, 'threads-public-list')) && label(unique(nodes, 'federated-source-mode'), SOURCE);
}

export function directOutcome(nodes) {
  if (!direct(nodes)) return 'source';
  if (nodes.some(node => node.id === 'threads-public-error')) return 'error';
  if (nodes.some(node => label(node, EMPTY))) return 'empty';
  const posts = nodes.filter(node => POST.test(node.id));
  return posts.some(node => {
    const [, rawSource, id] = POST.exec(node.id);
    const source = rawSource ?? 'mastodon.social';
    const text = typeof node.text === 'string' ? node.text.trim() : '';
    return unique(nodes, node.id) === node && text !== '' && text !== NO_BODY &&
      label(unique(nodes, `federated-author-${source === 'mastodon.social' ? '' : source + '-'}${id}`), '@threads');
  }) ? 'post' : 'waiting';
}

export async function uiSmoke(hdc, log, { snapshot = () => dumpTree(hdc), pause = delay } = {}) {
  const initial = await snapshot();
  const example = unique(initial, 'threads-public-example');
  const r = example?.rect;
  if (directOutcome(initial) !== 'waiting' || initial.some(node => POST.test(node.id) ||
      node.id === 'federated-feed-title' || label(node, '读取中…')) || !label(example, '试读 @threads') ||
      example.enabled === false || example.enabled === 'false' || !r ||
      ![r.left, r.top, r.right, r.bottom].every(Number.isSafeInteger) ||
      r.left < 0 || r.top < 0 || r.right <= r.left || r.bottom <= r.top) {
    throw new Error('Prepare the empty native public reader at the top in direct mode; no tap performed.');
  }
  const x = String(Math.floor(r.left + (r.right - r.left) / 2));
  const y = String(Math.floor(r.top + (r.bottom - r.top) / 2));
  const output = await hdc('Read the @threads public example', 'shell', 'uitest', 'uiInput', 'click', x, y);
  if (NEGATIVE.test(output)) throw new Error('UITest did not confirm the public-example tap.');
  for (let i = 0; i < 5; i++) {
    const result = directOutcome(await snapshot());
    if (result === 'post') {
      log('PASS Native direct source rendered @threads public content; no development-relay control was used.');
      return;
    }
    if (result === 'source') throw new Error('Could not verify the native direct source or its visible header.');
    if (result === 'error') throw new Error('The native direct request reported an error; no live direct result verified.');
    if (result === 'empty') throw new Error('The node returned no visible public posts; no live direct result verified.');
    if (i < 4) await pause(2000);
  }
  throw new Error('No author-matched native public result appeared within the verification window.');
}

export async function main(args, { log = console.log, error = console.error, execute, snapshot, pause } = {}) {
  if (args.length === 0 || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    log(HELP);
    return 0;
  }
  let options;
  try {
    options = parseArgs(args);
    if (!options.ui || /^(?:any|all|default)$/i.test(options.serial)) throw new Error();
  } catch {
    error('Usage error: provide --ui, an absolute HDC path, and an exact target. See --help.');
    return 2;
  }
  try {
    const hdc = createHdc(options, execute);
    const scopedSnapshot = async () => {
      try { return await (snapshot ? snapshot(options) : dumpTree(hdc)); }
      catch { throw new Error('Could not read or clean up the app-scoped device snapshot.'); }
    };
    await uiSmoke(hdc, log, { snapshot: scopedSnapshot, pause });
    return 0;
  } catch (failure) {
    error(`FAIL ${failure.message}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
