#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHdc, dumpTree, parseArgs } from './device-smoke.mjs';

const HELP = `Usage: node tools/wide-navigation-check.mjs --hdc <absolute executable> --serial <exact HDC target>
Inspect the foreground Home page of a prepared wide window. No taps, launches, settings or data changes.
Checks the app-scoped UITest bounds and names, not painted pixels, key order or screen reader output.
`;
const TABS = [['nav-home', '首页'], ['nav-search', '搜索'], ['nav-activity', '动态'], ['nav-profile', '我的']];
const isTrue = value => value === true || value === 'true';
const isFalse = value => value === false || value === 'false';

export function checkWideNavigation(nodes) {
  function unique(id) {
    const matches = nodes.filter(node => node.id === id);
    if (matches.length !== 1 || !matches[0].rect || isFalse(matches[0].enabled)) {
      throw new Error(`Expected one visible, enabled ${id}.`);
    }
    return matches[0];
  }
  const side = unique('side-navigation').rect;
  const feed = unique('home-feed').rect;
  if (nodes.some(node => node.id === 'bottom-navigation')) throw new Error('Unexpected bottom navigation in the wide window.');
  const tabs = TABS.map(([id, label], index) => {
    const item = unique(id);
    if ((item.text !== label && item.description !== label) || isTrue(item.selected) !== (index === 0)) {
      throw new Error(`Expected the named ${id} and the Home selection.`);
    }
    return item.rect;
  });
  const compose = unique('nav-compose').rect;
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

export async function main(args, { snapshot, log = console.log, error = console.error } = {}) {
  if (args.length === 1 && args[0] === '--help') { log(HELP); return 0; }
  let options;
  try {
    options = parseArgs(args);
    if (options.ui || options.help) throw new Error();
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
    const { widthPx, heightPx } = checkWideNavigation(nodes);
    log(`PASS ${widthPx} × ${heightPx} px app navigation bounds: four named rail tabs, Home selected, independent Compose.`);
    return 0;
  } catch (failure) {
    error(`FAIL ${failure.message}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
