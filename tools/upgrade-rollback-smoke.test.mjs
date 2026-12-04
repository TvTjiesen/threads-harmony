import test from 'node:test';
import assert from 'node:assert/strict';
import { main, parseUpgradeArgs, upgradeRollbackSmoke } from './upgrade-rollback-smoke.mjs';

const valid = ['--ui', '--hdc', 'C:\\tools\\hdc.exe', '--serial', '127.0.0.1:5555', '--hap', 'C:\\build\\app.hap'];
const node = (id, text = '') => ({ id, text, rect: { left: 0, top: 0, right: 20, bottom: 20 }, enabled: true });
const theme = text => node('settings-theme-accent-desc', text);
const motion = text => node('settings-motion-desc', text);

for (const [label, args] of [
  ['missing --ui', valid.slice(1)],
  ['missing --hap', valid.slice(0, -2)],
  ['wrong suffix', [...valid.slice(0, -1), 'C:\\build\\app.hap.txt']],
  ['relative HAP path', [...valid.slice(0, -1), 'build\\app.hap']],
  ['duplicate option', [...valid, '--hap', 'C:\\other\\app.hap']],
]) {
  test(`parseUpgradeArgs rejects ${label}`, () => assert.throws(() => parseUpgradeArgs(args, 'win32')));
  test(`main rejects ${label} without device access`, async () => {
    let executions = 0;
    const errors = [];
    const code = await main(args, { platform: 'win32', execute: () => { executions++; }, error: value => errors.push(value), log() {} });
    assert.equal(code, 2);
    assert.equal(executions, 0);
    assert.equal(errors.length, 1);
  });
}

test('runs clean install, preference, overwrite, reset and hilog audit in order', async () => {
  const commands = [];
  let phase = 'initial';
  const hdc = async (label, ...args) => {
    commands.push({ label, args });
    if (args[0] === 'install' && args[1] === '-r') phase = 'upgrade';
    if (args[0] === 'uninstall' && commands.filter(c => c.args[0] === 'uninstall').length > 1) phase = 'reset';
    if (args[0] === 'shell' && args[1] === 'hilog') return 'normal harmless log';
    return '';
  };
  const snapshot = async () => {
    if (phase === 'initial') return [node('nav-profile'), node('library-settings'), node('settings-theme-accent-teal'), node('settings-motion-gentle'), theme('松青'), motion('440')];
    if (phase === 'upgrade') return [node('nav-profile'), node('library-settings'), theme('松青'), motion('440')];
    return [node('nav-profile'), node('library-settings'), theme('沉稳克制的暖纸与墨色'), motion('320')];
  };
  const logs = [];
  await upgradeRollbackSmoke(hdc, 'C:\\build\\app.hap', value => logs.push(value), { snapshot, pause: async () => {}, sleepMs: 0 });
  assert.deepEqual(commands.map(c => c.label.startsWith('Tap ') ? `tap:${c.label.slice(4)}` : c.args.slice(0, 3).join(' ')), [
    'uninstall com.tvtjiesen.threadsharmony', 'install C:\\build\\app.hap',
    'shell aa force-stop', 'shell aa start',
    'tap:nav-profile', 'tap:library-settings', 'tap:settings-theme-accent-teal', 'tap:settings-motion-gentle',
    'install -r C:\\build\\app.hap', 'shell aa force-stop', 'shell aa start', 'tap:nav-profile', 'tap:library-settings',
    'uninstall com.tvtjiesen.threadsharmony', 'install C:\\build\\app.hap', 'shell aa force-stop', 'shell aa start', 'tap:nav-profile', 'tap:library-settings',
    'shell hilog -x'
  ]);
  assert.deepEqual(logs, [
    'PASS Clean install and appearance preference configured',
    'PASS Overwrite upgrade preserved theme accent and motion preferences',
    'PASS Clean uninstall and reinstall reset preferences to clean defaults',
    'PASS Device hilog redaction audit passed',
  ]);
});

test('fails with fixed non-leaking error when overwrite loses preferences', async () => {
  let phase = 'initial';
  const hdc = async (_label, ...args) => {
    if (args[0] === 'install' && args[1] === '-r') phase = 'lost';
    return '';
  };
  const snapshot = async () => phase === 'lost'
    ? [node('nav-profile'), node('library-settings'), theme('沉稳克制的暖纸与墨色 private-session-value'), motion('320')]
    : [node('nav-profile'), node('library-settings'), node('settings-theme-accent-teal'), node('settings-motion-gentle'), theme('松青'), motion('440')];
  await assert.rejects(upgradeRollbackSmoke(hdc, 'app.hap', () => {}, { snapshot, pause: async () => {}, sleepMs: 0 }),
    error => error.message === 'Overwrite preferences: expected application settings state was not found.' && !error.message.includes('private-session-value'));
});

test('fails with fixed non-leaking error when hilog contains a sessionid', async () => {
  let uninstalls = 0;
  const hdc = async (_label, ...args) => {
    if (args[0] === 'uninstall') uninstalls++;
    if (args[0] === 'shell' && args[1] === 'hilog') return 'sessionid=top-secret-cookie';
    return '';
  };
  const snapshot = async () => uninstalls > 1
    ? [node('nav-profile'), node('library-settings'), theme('沉稳克制的暖纸与墨色'), motion('320')]
    : [node('nav-profile'), node('library-settings'), node('settings-theme-accent-teal'), node('settings-motion-gentle'), theme('松青'), motion('440')];
  await assert.rejects(upgradeRollbackSmoke(hdc, 'app.hap', () => {}, { snapshot, pause: async () => {}, sleepMs: 0 }),
    error => error.message === 'Device hilog redaction audit failed.' && !error.message.includes('top-secret-cookie'));
});
