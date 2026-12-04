#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHdc, dumpTree, parseArgs } from './device-smoke.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const HELP = `Usage: node tools/federated-detail-smoke.mjs --hdc <absolute executable> --serial <exact target> --ui --source <direct|relay> --post <public node post ID> [--author <handle>] [--video]
Open the specified author's native public list at the top with its source label visible. The default author is threads. This checks the same post's body, native image and one public reply; --video instead checks actual progress after manually playing the first attachment. It never switches sources and leaves the detail open. Relay is a development comparison, never independent connectivity. No raw tree or post text is logged.`;
const SOURCES = new Map([['direct', '设备直连 mastodon.social'], ['relay', '开发中转（仅调试）']]);
const ID = /^[1-9]\d{0,19}$/;
const REPLY = /^federated-reply-[1-9]\d{0,19}$/;
const FAILURE = /^(?:\[fail\]|error\b|failed\b|fail:)/mi;
const text = node => typeof node?.text === 'string' ? node.text.replace(/\s+/gu, ' ').trim() : '';
const label = (node, value) => text(node) === value || node?.description === value;
function unique(nodes, id) {
  const matches = nodes.filter(node => node.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}
function rect(node) {
  const r = node?.rect;
  return r && [r.left, r.top, r.right, r.bottom].every(Number.isSafeInteger) &&
    r.left >= 0 && r.top >= 0 && r.right > r.left && r.bottom > r.top ? r : undefined;
}
const between = (inside, outside) => inside.left >= outside.left && inside.right <= outside.right &&
  inside.top >= outside.top && inside.bottom <= outside.bottom;
const present = (node, region) => {
  const r = rect(node);
  return Boolean(r && region && r.left < region.right && r.right > region.left &&
    r.top < region.bottom && r.bottom > region.top);
};

export async function detailSmoke(hdc, log, { source, post, author = 'threads', video = false,
  snapshot = () => dumpTree(hdc), pause = delay }) {
  if (!SOURCES.has(source) || !ID.test(post ?? '') || !/^[a-z0-9_.]{1,30}$/.test(author)) {
    throw new Error('Expected a source, exact public post ID, and author handle.');
  }
  const authorLabel = `@${author}`;
  let rows = await snapshot();
  let body = '', r;
  const expected = SOURCES.get(source);
  for (let i = 0; i <= 8; i++) {
    const list = rect(unique(rows, 'threads-public-list'));
    const badges = rows.filter(node => node.id === 'federated-source-mode');
    if (!list || (i === 0 && badges.length !== 1) || (badges.length > 0 &&
        (badges.length !== 1 || !label(badges[0], expected))) ||
        rows.some(node => ['threads-public-error', 'federated-detail-list'].includes(node.id))) { break; }
    const actions = rows.filter(node => node.id === `federated-open-post-${post}`);
    const button = actions[0];
    const bounds = rect(button);
    const author = unique(rows, `federated-author-${post}`);
    const bodyNode = unique(rows, `federated-body-${post}`);
    if (actions.length > 1 || (button && (!label(button, '详情与媒体') || [false, 'false'].includes(button.enabled)))) { break; }
    if (bounds && between(bounds, list) && present(author, list) && label(author, authorLabel) && present(bodyNode, list)) {
      body = text(bodyNode);
      if (body && body !== '此帖没有可显示的正文。') { r = bounds; }
      break;
    }
    if (i < 8) {
      const x = String(Math.floor((list.left + list.right) / 2));
      const height = list.bottom - list.top;
      const swipe = await hdc('Find the selected public post without switching sources', 'shell', 'uitest', 'uiInput', 'swipe',
        x, String(list.top + Math.floor(height * 0.78)), x, String(list.top + Math.floor(height * 0.42)));
      if (FAILURE.test(swipe)) throw new Error('UITest did not confirm the public list scroll.');
      await pause(450);
      rows = await snapshot();
    }
  }
  if (!r) throw new Error('Could not verify the specified public media post in the requested source; no tap performed.');
  const tap = await hdc('Open the selected public media post', 'shell', 'uitest', 'uiInput', 'click',
    String(Math.floor((r.left + r.right) / 2)), String(Math.floor((r.top + r.bottom) / 2)));
  if (FAILURE.test(tap)) throw new Error('UITest did not confirm the detail tap.');
  let matched = false, image = false, reply = false, playTapped = false;
  let firstVideoPosition;
  for (let i = 0; i < 12; i++) {
    const nodes = await snapshot();
    const detail = rect(unique(nodes, 'federated-detail-list'));
    const back = unique(nodes, 'federated-detail-back');
    if (!detail || !rect(back)) {
      if (matched || i >= 3) throw new Error('Could not confirm that the selected native detail remained open.');
      await pause(700);
      continue;
    }
    const samePost = nodes.some(node => present(node, detail) && label(node, authorLabel)) &&
      nodes.some(node => present(node, detail) && text(node) === body);
    matched ||= samePost;
    if (video) {
      if (nodes.some(node => node.id === 'federated-video-error')) throw new Error('Native video reported a playback failure.');
      const player = unique(nodes, 'federated-native-video');
      const position = /^(\d{1,6}) 秒$/u.exec(text(unique(nodes, 'federated-video-position')));
      if (samePost && playTapped && position && present(player, detail) &&
          present(unique(nodes, 'federated-video-position'), detail)) {
        const seconds = Number(position[1]);
        firstVideoPosition ??= seconds;
        if (seconds > firstVideoPosition) {
          log(source === 'direct' ? 'PASS Direct native video advanced after explicit play.' :
            'PASS Development relay control only: native video advanced after explicit play.');
          return;
        }
      }
      if (samePost && !playTapped) {
        const play = unique(nodes, 'federated-video-play');
        const bounds = rect(play);
        if (bounds && between(bounds, detail) && label(play, '播放视频') &&
            ![false, 'false'].includes(play.enabled) && !player && !position) {
          const output = await hdc('Manually start the selected public video', 'shell', 'uitest', 'uiInput', 'click',
            String(Math.floor((bounds.left + bounds.right) / 2)), String(Math.floor((bounds.top + bounds.bottom) / 2)));
          if (FAILURE.test(output)) throw new Error('UITest did not confirm the explicit play tap.');
          playTapped = true;
        }
      }
    } else if (matched) {
      if (nodes.some(node => ['federated-image-error', 'federated-discussion-error', 'federated-discussion-empty'].includes(node.id))) {
        throw new Error('Selected native detail reported an image or discussion failure, or no public replies.');
      }
      image ||= present(unique(nodes, 'federated-image-ready'), detail);
      reply ||= nodes.some(node => REPLY.test(node.id) && unique(nodes, node.id) === node &&
        present(node, detail) && text(node) && text(node) !== '这条回复没有可显示的正文。');
      if (image && reply) {
        log(source === 'direct' ? 'PASS Direct native detail: matched body, decoded image, and visible public reply.' :
          'PASS Development relay control only: matched body, decoded image, and visible public reply.');
        return;
      }
      if (image && i < 11) {
        const x = String(Math.floor((detail.left + detail.right) / 2));
        const height = detail.bottom - detail.top;
        const swipe = await hdc('Inspect public discussion below the image', 'shell', 'uitest', 'uiInput', 'swipe',
          x, String(detail.top + Math.floor(height * 0.8)), x, String(detail.top + Math.floor(height * 0.39)));
        if (FAILURE.test(swipe)) throw new Error('UITest did not confirm the detail scroll.');
      }
    }
    if (i < 11) await pause(700);
  }
  throw new Error(video ? 'The selected native video did not show advancing playback after explicit play.' :
    'The same native detail did not expose all three required signals.');
}

export async function main(args, { log = console.log, error = console.error, execute, snapshot, pause } = {}) {
  if (args.length === 0 || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    log(HELP);
    return 0;
  }
  let options, source, post, author, video = false;
  try {
    const common = [];
    for (let i = 0; i < args.length; i++) {
      const key = args[i];
      if (key === '--source' && source === undefined) source = args[++i];
      else if (key === '--post' && post === undefined) post = args[++i];
      else if (key === '--author' && author === undefined) {
        author = args[++i];
        if (!author || !/^[a-z0-9_.]{1,30}$/.test(author)) throw new Error();
      } else if (key === '--video' && !video) video = true;
      else common.push(key);
    }
    options = parseArgs(common);
    if (!options.ui || !SOURCES.has(source) || !ID.test(post ?? '') || /^(?:any|all|default)$/i.test(options.serial)) throw new Error();
  } catch {
    error('Usage error: give an exact HDC target, --ui, --source and --post. See --help.');
    return 2;
  }
  try {
    const hdc = createHdc(options, execute);
    const scopedSnapshot = async () => {
      try { return await (snapshot ? snapshot(options) : dumpTree(hdc)); }
      catch { throw new Error('Could not read or clean up the app-scoped device snapshot.'); }
    };
    await detailSmoke(hdc, log, { source, post, author, video, snapshot: scopedSnapshot, pause });
    return 0;
  } catch (failure) {
    error(`FAIL ${failure.message}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
