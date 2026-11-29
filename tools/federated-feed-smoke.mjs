#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createHdc, dumpTree, parseArgs } from './device-smoke.mjs';

const HELP = `Usage: node tools/federated-feed-smoke.mjs --hdc <absolute executable> --serial <exact target> --ui --source <direct|relay>
Prepare the native reader at the top with @threads and @mosseri already in local subscriptions and the desired source visible. Checks @mosseri's first list, one explicit next page, and a fresh mixed timeline. Does not write subscriptions, switch sources, change networking, or log post text. Relay is a development control only.`;
const SOURCES = new Map([['direct', '设备直连 mastodon.social'], ['relay', '开发中转（仅调试）']]);
const BODY = /^federated-body-([1-9]\d{0,19})$/;
const FAILURE = /^(?:\[fail\]|error\b|failed\b|fail:)/mi;
const emptyBody = '此帖没有可显示的正文。';
const unique = (nodes, id) => {
  const matched = nodes.filter(node => node.id === id);
  return matched.length === 1 ? matched[0] : undefined;
};
const label = (node, value) => node?.text === value || node?.description === value;
const valid = rect => rect && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isSafeInteger) &&
  rect.left >= 0 && rect.top >= 0 && rect.right > rect.left && rect.bottom > rect.top;
const inside = (r, list) => valid(r) && r.left >= list.left && r.right <= list.right &&
  r.top >= list.top && r.bottom <= list.bottom;
const visible = (node, list) => valid(node?.rect) && node.rect.left < list.right && node.rect.right > list.left &&
  node.rect.top < list.bottom && node.rect.bottom > list.top;
const enabled = node => ![false, 'false'].includes(node?.enabled);

export async function feedSmoke(hdc, log, { source, snapshot = () => dumpTree(hdc), pause = delay }) {
  if (!SOURCES.has(source)) throw new Error('Choose an explicit reader source.');
  async function frame(requireSource = false) {
    const nodes = await snapshot();
    const list = unique(nodes, 'threads-public-list')?.rect;
    const badges = nodes.filter(node => node.id === 'federated-source-mode');
    if (!valid(list) || ((requireSource || badges.length > 0) &&
        (badges.length !== 1 || !visible(badges[0], list) || !label(badges[0], SOURCES.get(source))))) {
      throw new Error('Cannot confirm the expected native reader or source.');
    }
    if (nodes.some(node => ['threads-public-error', 'threads-public-page-error', 'federated-partial'].includes(node.id))) {
      throw new Error('The reader reported a load, pagination or partial-source error.');
    }
    const posts = [];
    for (const node of nodes) {
      const id = BODY.exec(node.id)?.[1];
      const author = id && unique(nodes, `federated-author-${id}`);
      if (id && unique(nodes, node.id) === node && visible(node, list) && visible(author, list) &&
          typeof node.text === 'string' && node.text.trim() && node.text.trim() !== emptyBody) {
        posts.push({ id, author: author.text || author.description, top: node.rect.top });
      }
    }
    return { nodes, list, posts };
  }
  async function tap(state, id, name) {
    const node = unique(state.nodes, id);
    if (!label(node, name) || !enabled(node) || !inside(node.rect, state.list)) {
      throw new Error('The expected action was not uniquely visible and enabled; no tap performed.');
    }
    const r = node.rect;
    const result = await hdc('Tap the verified native reader action', 'shell', 'uitest', 'uiInput', 'click',
      String(Math.floor((r.left + r.right) / 2)), String(Math.floor((r.top + r.bottom) / 2)));
    if (FAILURE.test(result)) throw new Error('UITest did not confirm the native action.');
  }
  async function move(state, down, fast = false) {
    const r = state.list;
    const x = String(Math.floor((r.left + r.right) / 2));
    const y = ratio => String(r.top + Math.floor((r.bottom - r.top) * ratio));
    const high = y(fast ? 0.13 : 0.24), low = y(0.83);
    const result = await hdc('Scroll within the native public list', 'shell', 'uitest', 'uiInput', 'swipe',
      x, down ? low : high, x, down ? high : low, '1000');
    if (FAILURE.test(result)) throw new Error('UITest did not confirm the list scroll.');
    await pause(350);
    return frame();
  }
  let state = await frame(true);
  for (const author of ['threads', 'mosseri']) {
    if (!label(unique(state.nodes, `federated-subscribed-${author}`), `@${author}`)) {
      throw new Error('Prepare both existing local subscriptions first; no subscription is written.');
    }
  }
  await tap(state, 'federated-subscribed-mosseri', '@mosseri');
  const first = new Set();
  for (let i = 0; i < 8; i++) {
    await pause(1000);
    state = await frame();
    if (!unique(state.nodes, 'federated-feed-title') && state.posts.some(post => post.author === '@mosseri')) break;
  }
  if (unique(state.nodes, 'federated-feed-title') || !state.posts.some(post => post.author === '@mosseri')) {
    throw new Error('The second author did not render matching native body text.');
  }
  let boundary = [];
  for (let i = 0; i < 38; i++) {
    for (const post of state.posts) if (post.author === '@mosseri') first.add(post.id);
    const more = unique(state.nodes, 'threads-public-more');
    if (label(more, '加载更多') && enabled(more) && inside(more.rect, state.list)) {
      boundary = state.posts.filter(post => post.author === '@mosseri').map(post => post.id);
      if (!boundary.length) throw new Error('A visible previous-page anchor is required before pagination.');
      await tap(state, 'threads-public-more', '加载更多');
      break;
    }
    if (i < 37) state = await move(state, true);
  }
  if (!boundary.length) throw new Error('Could not verify the first page’s load-more action.');
  let appended = false;
  for (let i = 0; i < 10; i++) {
    await pause(850);
    state = await frame();
    const sameAuthor = state.posts.filter(post => post.author === '@mosseri');
    const lastAnchor = sameAuthor.filter(post => boundary.includes(post.id)).sort((a, b) => b.top - a.top)[0];
    if (lastAnchor && sameAuthor.some(post => !first.has(post.id) && post.top > lastAnchor.top)) {
      appended = true;
      break;
    }
  }
  if (!appended) throw new Error('No new matching row appeared alongside a previous-page anchor.');
  log(source === 'direct' ? 'PASS Direct native second-author page appended new rows.' :
    'PASS Development relay control only: second-author page appended new native rows.');
  for (let i = 0; i < 42 && !unique(state.nodes, 'federated-source-mode'); i++) state = await move(state, false, true);
  state = await frame(true);
  await tap(state, 'federated-open-feed', '打开订阅时间线');
  let combined = false;
  for (let i = 0; i < 8; i++) {
    await pause(1000);
    state = await frame();
    if (label(unique(state.nodes, 'federated-feed-title'), '本机订阅时间线') && state.posts.length) {
      combined = true;
      break;
    }
  }
  if (!combined) throw new Error('The mixed subscription timeline did not render.');
  const authors = new Set();
  for (let i = 0; i < 35; i++) {
    for (const post of state.posts) authors.add(post.author);
    if (authors.has('@threads') && authors.has('@mosseri')) {
      log(source === 'direct' ? 'PASS Direct native timeline rendered both subscribed authors.' :
        'PASS Development relay control only: native timeline rendered both subscribed authors.');
      return;
    }
    if (i < 34) state = await move(state, true);
  }
  throw new Error('The mixed timeline did not expose native body text from both requested authors.');
}

export async function main(args, { log = console.log, error = console.error, execute, snapshot, pause } = {}) {
  if (!args.length || (args.length === 1 && ['-h', '--help'].includes(args[0]))) { log(HELP); return 0; }
  let options, source;
  try {
    const common = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--source' && source === undefined) source = args[++i];
      else common.push(args[i]);
    }
    options = parseArgs(common);
    if (!options.ui || !SOURCES.has(source) || /^(?:any|all|default)$/i.test(options.serial)) throw new Error();
  } catch { error('Usage error: provide --ui, an exact HDC target and --source. See --help.'); return 2; }
  try {
    const hdc = createHdc(options, execute);
    await feedSmoke(hdc, log, { source, pause, snapshot: async () => {
      try { return await (snapshot ? snapshot(options) : dumpTree(hdc)); }
      catch { throw new Error('Could not read or clean up the app-scoped device snapshot.'); }
    } });
    return 0;
  } catch (failure) { error(`FAIL ${failure.message}`); return 1; }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
