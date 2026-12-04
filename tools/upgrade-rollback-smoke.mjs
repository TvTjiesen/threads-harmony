#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { BUNDLE, createHdc, dumpTree } from './device-smoke.mjs';
import { auditLogRedaction } from './release-readiness-check.mjs';

const HELP = `Usage: node tools/upgrade-rollback-smoke.mjs --ui --hdc <absolute executable> --serial <exact HDC target> --hap <absolute .hap path>
       node tools/upgrade-rollback-smoke.mjs --help

Destructively reinstalls ${BUNDLE}, configures appearance preferences, verifies overwrite-upgrade preservation,
then uninstalls/reinstalls to verify clean defaults. Use only a dedicated test device with a trusted
HAP signed with the same identity as the installed app. App data is removed by uninstall. No raw
UI tree, device output, serial, HAP path or hilog content is logged; hilog is audited in memory.
`;
const RETRIES = 8;
const SETTLE_MS = 350;

class SmokeError extends Error {}

function absoluteLocalPath(value, platform) {
  return platform === 'win32' ? /^[a-z]:[\\/]/i.test(value) : path.posix.isAbsolute(value);
}

export function parseUpgradeArgs(args, platform = process.platform) {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { help: true };
  const options = { ui: false };
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--help': case '-h':
        throw new SmokeError('Help cannot be combined with device arguments.');
      case '--ui':
        if (options.ui) throw new SmokeError('--ui must not be repeated.');
        options.ui = true;
        break;
      case '--hdc':
      case '--serial':
      case '--hap': {
        const key = args[i].slice(2);
        if (options[key] !== undefined) throw new SmokeError(`${args[i]} must not be repeated.`);
        const value = args[++i];
        if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
          throw new SmokeError(`${args[i - 1]} requires a non-empty value.`);
        }
        options[key] = value;
        break;
      }
      default:
        throw new SmokeError('Unknown argument.');
    }
  }
  if (!options.ui) throw new SmokeError('--ui is required for device access.');
  if (!options.hdc || !absoluteLocalPath(options.hdc, platform)) throw new SmokeError('--hdc requires an absolute local executable path.');
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:%\[\]-]{0,255}$/.test(options.serial ?? '')) throw new SmokeError('--serial requires an exact HDC connection key.');
  if (!options.hap || !absoluteLocalPath(options.hap, platform) || !/\.hap$/i.test(options.hap)) throw new SmokeError('--hap requires an absolute .hap path.');
  return options;
}

const commandFailed = output => /^\s*(?:\[fail\]|error\b|failed\b|fail:)/mi.test(output);
const unique = (nodes, id) => {
  const matches = nodes.filter(node => node.id === id);
  return matches.length === 1 ? matches[0] : undefined;
};
const has = (nodes, id, text) => (unique(nodes, id)?.text ?? unique(nodes, id)?.description ?? '').includes(text);
const point = node => {
  if (!node?.rect || node.enabled === false || node.enabled === 'false') return undefined;
  const { left, top, right, bottom } = node.rect;
  const x = Math.floor((left + right) / 2), y = Math.floor((top + bottom) / 2);
  return Number.isSafeInteger(x) && Number.isSafeInteger(y) && x >= 0 && y >= 0 ? [String(x), String(y)] : undefined;
};

export async function upgradeRollbackSmoke(hdc, hapPath, log, { snapshot = () => dumpTree(hdc), pause = delay, sleepMs = SETTLE_MS } = {}) {
  async function expect(label, inspect) {
    for (let attempt = 0; attempt < RETRIES; attempt++) {
      if (attempt) await pause(sleepMs);
      let nodes;
      try { nodes = await snapshot(); } catch { throw new SmokeError(`${label}: UI snapshot failed.`); }
      const result = inspect(nodes);
      if (result) return result;
    }
    throw new SmokeError(`${label}: expected application settings state was not found.`);
  }
  async function run(label, ...args) {
    let output;
    try { output = await hdc(label, ...args); } catch { throw new SmokeError(`${label}: device command failed.`); }
    if (commandFailed(output)) throw new SmokeError(`${label}: device command failed.`);
    return output;
  }
  async function start() {
    await run('Force stop app', 'shell', 'aa', 'force-stop', BUNDLE);
    await run('Start app', 'shell', 'aa', 'start', '-a', 'EntryAbility', '-b', BUNDLE);
    await pause(sleepMs);
  }
  async function click(id, predicate = () => true) {
    const coords = await expect(id, nodes => predicate(nodes) && point(unique(nodes, id)));
    await run(`Tap ${id}`, 'shell', 'uitest', 'uiInput', 'click', ...coords);
    await pause(sleepMs);
  }
  async function enterSettings() {
    await click('nav-profile');
    await click('library-settings');
  }
  async function verifyDefaults() {
    await expect('Default appearance', nodes => has(nodes, 'settings-theme-accent-desc', '沉稳克制') && has(nodes, 'settings-theme-accent-desc', '暖纸') && has(nodes, 'settings-motion-desc', '320'));
  }

  try { await run('Remove existing app', 'uninstall', BUNDLE); } catch { /* Uninstall is intentionally tolerant when absent. */ }
  await run('Install app', 'install', hapPath);
  await start();
  await enterSettings();
  await click('settings-theme-accent-teal');
  await expect('Teal accent selected', nodes => has(nodes, 'settings-theme-accent-desc', '松青'));
  await click('settings-motion-gentle');
  await expect('Gentle motion selected', nodes => has(nodes, 'settings-motion-desc', '440'));
  log('PASS Clean install and appearance preference configured');

  await run('Overwrite upgrade', 'install', '-r', hapPath);
  await start();
  await enterSettings();
  await expect('Overwrite preferences', nodes => has(nodes, 'settings-theme-accent-desc', '松青') && has(nodes, 'settings-motion-desc', '440'));
  log('PASS Overwrite upgrade preserved theme accent and motion preferences');

  await run('Uninstall app', 'uninstall', BUNDLE);
  await run('Clean reinstall', 'install', hapPath);
  await start();
  await enterSettings();
  await verifyDefaults();
  log('PASS Clean uninstall and reinstall reset preferences to clean defaults');

  const hilog = await run('Read device hilog', 'shell', 'hilog', '-x');
  const tail = hilog.split(/\r?\n/).slice(-200).join('\n');
  let audit;
  try { audit = auditLogRedaction(tail); } catch { throw new SmokeError('Device hilog redaction audit failed.'); }
  if (!audit.ok) throw new SmokeError('Device hilog redaction audit failed.');
  log('PASS Device hilog redaction audit passed');
}

export async function main(args, deps = {}) {
  const { log = console.log, error = console.error, execute } = deps;
  if (args.length === 0) { log(HELP); return 0; }
  let options;
  try { options = parseUpgradeArgs(args, deps.platform ?? process.platform); }
  catch (err) { error(`Usage error: ${err instanceof SmokeError ? err.message : 'Invalid arguments.'} Run with --help.`); return 2; }
  if (options.help) { log(HELP); return 0; }
  try {
    await upgradeRollbackSmoke(createHdc(options, execute), options.hap, log, deps.smokeOptions);
    return 0;
  } catch (err) {
    error(`FAIL ${err instanceof SmokeError ? err.message : 'Unexpected upgrade smoke error.'}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
