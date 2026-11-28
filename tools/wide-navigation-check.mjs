#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHdc, dumpTree, parseArgs } from './device-smoke.mjs';

const HELP = `Usage: node tools/wide-navigation-check.mjs --hdc <absolute executable> --serial <exact HDC target> [--compact]
Inspect foreground Home in a prepared wide window, or a prepared compact window with --compact.
No taps, launches, settings or data changes.
Checks the app-scoped UITest bounds and names, not painted pixels, key order or screen reader output.
`;
const TABS = [['nav-home', '首页'], ['nav-search', '搜索'], ['nav-activity', '动态'], ['nav-profile', '我的']];
const isTrue = value => value === true || value === 'true';
const isFalse = value => value === false || value === 'false';

function inspectNavigation(nodes, container, unexpected) {
  function unique(id) {
    const matches = nodes.filter(node => node.id === id);
    const r = matches[0]?.rect;
    if (matches.length !== 1 || !r || ![r.left, r.top, r.right, r.bottom].every(Number.isFinite) ||
        r.left >= r.right || r.top >= r.bottom || isFalse(matches[0].enabled)) {
      throw new Error(`Expected one visible, enabled ${id}.`);
    }
    return matches[0];
  }
  const bounds = unique(container).rect;
  const feed = unique('home-feed').rect;
  if (nodes.some(node => node.id === unexpected)) {
    throw new Error(`Unexpected ${unexpected.replace('-', ' ')} in this window.`);
  }
  const tabs = TABS.map(([id, label], index) => {
    const item = unique(id);
    if ((item.text !== label && item.description !== label) || isTrue(item.selected) !== (index === 0)) {
      throw new Error(`Expected the named ${id} and the Home selection.`);
    }
    return item.rect;
  });
  return { bounds, feed, tabs, compose: unique('nav-compose').rect };
}

export function checkWideNavigation(nodes) {
  const { bounds: side, feed, tabs, compose } = inspectNavigation(nodes, 'side-navigation', 'bottom-navigation');
  for (const rect of [...tabs, compose]) {
    if (rect.left < side.left || rect.right > feed.left || rect.top < side.top || rect.bottom > side.bottom) {
      throw new Error('A rail action is outside the sidebar area.');
    }
  }
  for (let i = 1; i < tabs.length; i++) {
    // UITest rounds shared boundaries independently; a single pixel is not an overlap.
    if (tabs[i].top <= tabs[i - 1].top || tabs[i].top < tabs[i - 1].bottom - 1) {
      throw new Error('Rail tabs are out of order or overlap.');
    }
  }
  if (compose.top < tabs.at(-1).bottom) throw new Error('Independent compose overlaps the rail tabs.');
  return { widthPx: side.right - side.left, heightPx: side.bottom - side.top };
}

export function checkCompactNavigation(nodes) {
  const { bounds, feed, tabs, compose } = inspectNavigation(nodes, 'bottom-navigation', 'side-navigation');
  const actions = [...tabs, compose];
  for (const rect of actions) {
    if (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom ||
        rect.top < feed.bottom - 1 || Math.abs(rect.bottom - tabs[0].bottom) > 1) {
      throw new Error('A compact action is outside the row below the feed.');
    }
  }
  for (let i = 1; i < actions.length; i++) {
    if (actions[i].left <= actions[i - 1].left || actions[i].left < actions[i - 1].right - 1) {
      throw new Error('Compact actions are out of order or overlap.');
    }
  }
  return { widthPx: bounds.right - bounds.left, heightPx: bounds.bottom - bounds.top };
}

export async function main(args, { snapshot, log = console.log, error = console.error } = {}) {
  if (args.length === 1 && args[0] === '--help') { log(HELP); return 0; }
  let options;
  const compactFlags = args.filter(arg => arg === '--compact').length;
  const compact = compactFlags === 1;
  try {
    if (compactFlags > 1) throw new Error();
    options = parseArgs(compact ? args.filter(arg => arg !== '--compact') : args);
    if (options.ui || options.help || /^(?:any|all|default)$/i.test(options.serial)) throw new Error();
  } catch {
    error('Expected an absolute HDC path and exact target. See --help.');
    return 2;
  }
  let nodes;
  try {
    nodes = await (snapshot ? snapshot(options) : dumpTree(createHdc(options)));
  } catch {
    error('FAIL could not read or clean up the app-scoped UI snapshot.');
    return 1;
  }
  try {
    const { widthPx, heightPx } = compact ? checkCompactNavigation(nodes) : checkWideNavigation(nodes);
    log(`PASS ${widthPx} × ${heightPx} px app navigation bounds: four named ${compact ? 'bottom' : 'rail'} tabs, Home selected, independent Compose.`);
    return 0;
  } catch (failure) {
    error(`FAIL ${failure.message}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
