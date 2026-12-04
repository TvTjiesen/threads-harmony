import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { auditLogRedaction, auditWorkspaceRelease } from './release-readiness-check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(new URL('./release-readiness-check.mjs', import.meta.url));
const page = 'entry/src/main/ets/pages/Index.ets';
const buildPath = 'app/build-profile.json5';
const modulePath = 'app/entry/src/main/module.json5';
const checkIds = [
  'artifacts:app', 'artifacts:overlay', 'signing-configs', 'bundle-sdk', 'module-permissions',
  'source-credentials:app', 'source-credentials:overlay', 'arkweb-mirror'
];

function write(rootDir, path, text) {
  const target = join(rootDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'threads-release-check-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  write(directory, buildPath, JSON.stringify({ app: { signingConfigs: [], products: [{
    name: 'default', bundleName: 'com.tvtjiesen.threadsharmony',
    compileSdkVersion: '26.0.0', compatibleSdkVersion: '26.0.0', targetSdkVersion: '26.0.0'
  }], buildModeSet: [{ name: 'debug' }, { name: 'release' }] } }));
  write(directory, 'app/AppScope/app.json5', JSON.stringify({ app: { bundleName: 'com.tvtjiesen.threadsharmony' } }));
  write(directory, modulePath, JSON.stringify({ module: {
    name: 'entry', type: 'entry', requestPermissions: [{ name: 'ohos.permission.INTERNET' }]
  } }));
  for (const tree of ['app', 'overlay']) write(directory, `${tree}/${page}`, '// synthetic ArkWeb page\n');
  return directory;
}

function update(rootDir, path, mutate) {
  const config = JSON.parse(readFileSync(join(rootDir, path), 'utf8'));
  mutate(config);
  write(rootDir, path, JSON.stringify(config));
}

const failures = result => result.checks.filter(check => !check.ok).map(check => check.id);
function assertRedacted(result, values) {
  const output = JSON.stringify(result);
  for (const value of values) assert.equal(output.includes(value), false, 'Report must omit synthetic sensitive values.');
}

test('release audit passes the real repository and returns concrete verification items', () => {
  const result = auditWorkspaceRelease(root);
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.checks.map(check => check.id), checkIds);
  assert.ok(result.checks.every(check => check.ok && check.message.length > 0));
  for (const id of ['artifacts:app', 'artifacts:overlay', 'source-credentials:app', 'source-credentials:overlay']) {
    assert.ok(result.checks.find(check => check.id === id).filesScanned > 0);
  }
  const mirror = result.checks.find(check => check.id === 'arkweb-mirror');
  assert.equal(mirror.appExists, true);
  assert.equal(mirror.overlayExists, true);
});

test('release audit rejects unsafe temporary workspaces without disclosing their contents', async t => {
  const cases = [
    ['signing config', 'signing-configs', directory => update(directory, buildPath, config => {
      config.app.signingConfigs = [{ name: 'SYNTHETIC-SIGNING-SECRET' }];
    })],
    ['p12 artifact', 'artifacts:app', directory => write(directory, 'app/nested/SYNTHETIC-KEY-NAME.p12', 'synthetic')],
    ['source cookie', 'source-credentials:app', directory => write(directory,
      'app/entry/src/main/ets/model/Leak.ets', 'const cookie = "sessionid=SYNTHETIC-SESSION-SECRET";')],
    ['ArkWeb bytes', 'arkweb-mirror', directory => write(directory, `app/${page}`, '// synthetic ArkWeb page\r\n')],
    ['SDK override', 'bundle-sdk', directory => update(directory, buildPath, config => {
      config.app.products[0].targetSdkVersion = '26.0.1';
    })],
    ['bundle override', 'bundle-sdk', directory => update(directory, 'app/AppScope/app.json5', config => {
      config.app.bundleName = 'synthetic.debug.bundle';
    })],
    ['extra permission', 'module-permissions', directory => update(directory, modulePath, config => {
      config.module.requestPermissions.push({ name: 'ohos.permission.READ_PASTEBOARD' });
    })],
    ['debug enabled', 'module-permissions', directory => update(directory, modulePath, config => {
      config.module.debuggable = true;
    })],
    ['module SDK override', 'module-permissions', directory => update(directory, modulePath, config => {
      config.module.compatibleSdkVersion = '25.0.0';
    })],
    ['invalid manifest', 'module-permissions', directory => write(directory, modulePath, '{SYNTHETIC-PARSE-SECRET')]
  ];
  for (const [name, id, mutate] of cases) await t.test(name, sub => {
    const directory = fixture(sub);
    assert.equal(auditWorkspaceRelease(directory).ok, true);
    mutate(directory);
    const result = auditWorkspaceRelease(directory);
    assert.equal(result.ok, false);
    assert.deepEqual(failures(result), [id]);
    assert.equal(result.errors.length, 1);
    assertRedacted(result, ['SYNTHETIC-SIGNING-SECRET', 'SYNTHETIC-KEY-NAME', 'SYNTHETIC-SESSION-SECRET', 'SYNTHETIC-PARSE-SECRET']);
  });
  await t.test('aggregates all four required failures', sub => {
    const directory = fixture(sub);
    for (const [, , mutate] of cases.slice(0, 4)) mutate(directory);
    const result = auditWorkspaceRelease(directory);
    assert.equal(result.ok, false);
    assert.deepEqual(failures(result), ['artifacts:app', 'signing-configs', 'source-credentials:app', 'arkweb-mirror']);
    assert.deepEqual(result.checks.find(check => check.id === 'source-credentials:app').categories, ['cookie-value']);
  });
  await t.test('rejects signing and package suffixes in nested overlay directories, regardless of case', sub => {
    const directory = fixture(sub);
    for (const suffix of ['p12', 'pfx', 'p7b', 'cer', 'keystore', 'hap', 'har', 'hsp', 'pem', 'key']) {
      const path = `overlay/nested/synthetic.${suffix.toUpperCase()}`;
      write(directory, path, 'synthetic');
      assert.deepEqual(failures(auditWorkspaceRelease(directory)), ['artifacts:overlay']);
      rmSync(join(directory, path));
    }
  });
  await t.test('checks source credential categories in overlay even if the Stage copy is absent', sub => {
    const directory = fixture(sub);
    rmSync(join(directory, `app/${page}`));
    const samples = [
      ['csrftoken=SYNTHETIC-CSRF', 'cookie-value'], ['ds_user_id=SYNTHETIC-USER', 'cookie-value'],
      [`Bearer IGT:2:${'SYNTHETIC-TOKEN'.repeat(5)}`, 'instagram-bearer'],
      ['-----BEGIN RSA PRIVATE KEY-----', 'private-key']
    ];
    for (const [text, category] of samples) {
      write(directory, `overlay/${page}`, text);
      const result = auditWorkspaceRelease(directory);
      assert.deepEqual(failures(result), ['source-credentials:overlay']);
      assert.deepEqual(result.checks.find(check => check.id === 'source-credentials:overlay').categories, [category]);
      assertRedacted(result, [text]);
    }
  });
  await t.test('allows comments, trailing commas and disabled debug flags; missing mirrors skip only the comparison', sub => {
    const directory = fixture(sub);
    const build = readFileSync(join(directory, buildPath), 'utf8');
    write(directory, buildPath, `// synthetic manifest\n${build.replace(/}$/, ',}')}\n`);
    update(directory, modulePath, config => { config.module.debuggable = false; });
    assert.equal(auditWorkspaceRelease(directory).ok, true);
    for (const tree of ['app', 'overlay']) {
      rmSync(join(directory, `${tree}/${page}`));
      const result = auditWorkspaceRelease(directory);
      assert.equal(result.ok, true);
      assert.equal(result.checks.find(check => check.id === 'arkweb-mirror')[`${tree}Exists`], false);
    }
  });
});

test('log redaction and CLI reject sensitive logs with category-only diagnostics', async t => {
  const clean = 'INFO build completed\nINFO official-image-ready\n';
  assert.equal(auditLogRedaction(clean).ok, true);
  assert.deepEqual(auditLogRedaction(clean).categories, []);
  assert.deepEqual(auditLogRedaction(clean).errors, []);
  const secret = 'SYNTHETIC-LOG-SECRET';
  const samples = [
    [`Cookie: preference=${secret}`, ['cookie-header']],
    [`Set-Cookie: preference=${secret}`, ['cookie-header']],
    ...['sessionid', 'csrftoken', 'ds_user_id', 'rur', 'mid'].map(key => [`${key}=${secret}`, ['cookie-value']]),
    [`Authorization: Bearer ${secret}`, ['authorization-bearer']],
    [`Bearer ${secret}`, ['authorization-bearer']],
    [`--userDataDir "C:\\private\\${secret}"`, ['browser-profile-path']],
    [`--user-data-dir=/private/${secret}`, ['browser-profile-path']],
    [`C:\\private\\${secret}.p12`, ['signing-key-path']],
    [`/private/${secret}.PFX`, ['signing-key-path']],
    [`-----BEGIN PRIVATE KEY-----\n${secret}`, ['private-key']],
    [`-----BEGIN ENCRYPTED PRIVATE KEY-----\n${secret}`, ['private-key']]
  ];
  for (const [text, categories] of samples) {
    const result = auditLogRedaction(text);
    assert.equal(result.ok, false);
    assert.deepEqual(result.categories, categories);
    assert.equal(result.errors.length, categories.length);
    assertRedacted(result, [secret, text]);
  }
  await t.test('CLI reports workspace/log status and never echoes log contents or a sensitive file path', sub => {
    const directory = fixture(sub);
    const logPath = join(directory, `${secret}.log`);
    const run = args => spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: 'utf8' });
    const normal = run([]);
    assert.equal(normal.status, 0);
    assert.match(normal.stdout, /8\/8 workspace release checks passed/);
    writeFileSync(logPath, clean);
    const safe = run(['--log-file', logPath]);
    assert.equal(safe.status, 0);
    assert.match(safe.stdout, /PASS log-redaction/);
    writeFileSync(logPath, samples.map(([text]) => text).join('\n'));
    const unsafe = run(['--log-file', logPath]);
    assert.equal(unsafe.status, 1);
    assert.match(unsafe.stderr, /FAIL log-redaction: cookie-value/);
    assertRedacted({ stdout: unsafe.stdout, stderr: unsafe.stderr }, [secret, logPath]);
    rmSync(logPath);
    const missing = run(['--log-file', logPath]);
    assert.equal(missing.status, 1);
    assertRedacted({ stdout: missing.stdout, stderr: missing.stderr }, [secret, logPath]);
    assert.equal(run(['--log-file']).status, 2);
    update(directory, buildPath, config => { config.app.signingConfigs = [{ name: secret }]; });
    const workspaceFailure = run([]);
    assert.equal(workspaceFailure.status, 1);
    assert.match(workspaceFailure.stderr, /FAIL signing-configs/);
    assertRedacted({ stdout: workspaceFailure.stdout, stderr: workspaceFailure.stderr }, [secret]);
  });
});
