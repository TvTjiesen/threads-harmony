#!/usr/bin/env node
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUNDLE = 'com.tvtjiesen.threadsharmony';
const SDK = '26.0.0';
const SDK_KEYS = ['compileSdkVersion', 'compatibleSdkVersion', 'targetSdkVersion'];
const FORBIDDEN_EXTENSIONS = new Set([
  '.p12', '.pfx', '.p7b', '.cer', '.keystore', '.hap', '.har', '.hsp',
  '.pem', '.key', '.der', '.jks', '.p8', '.pkcs12', '.crt', '.csr', '.mobileprovision'
]);
const PRIVATE_KEY = /\bBEGIN(?:[ \t]+[A-Z0-9]+)*[ \t]+PRIVATE[ \t]+KEY\b/i;
const SOURCE_RULES = [
  ['cookie-value', /\b(?:sessionid|csrftoken|ds_user_id)[ \t]*=/i],
  ['instagram-bearer', /\bBearer[ \t]+IGT:2[^\s"'`<>;,]{20,}/i],
  ['private-key', PRIVATE_KEY]
];
const LOG_RULES = [
  ['cookie-value', /\b(?:sessionid|csrftoken|ds_user_id|rur|mid)[ \t]*=/i],
  ['cookie-header', /\b(?:Set-Cookie|Cookie)["']?[ \t]*:/i],
  ['authorization-bearer', /\bBearer[ \t]+[^\s"'`<>;,]+/i],
  ['browser-profile-path', /--user-?data-?dir\b/i],
  ['signing-key-path', /\.(?:p12|pfx)\b/i],
  ['private-key', PRIVATE_KEY]
];
const DEBUG_KEYS = new Set([
  'debug', 'debuggable', 'debugmode', 'testonly', 'testable', 'allowbackup',
  'allowappbackup', 'usescleartexttraffic', 'cleartexttrafficpermitted',
  'webdebugging', 'webdebuggingaccess', 'enablewebdebugging'
]);

// Reports contain fixed descriptions/categories, never source text or filesystem error messages.
function report(checks) {
  return {
    ok: checks.every(check => check.ok),
    checks,
    errors: checks.filter(check => !check.ok).map(check => `${check.id}: ${check.message}`)
  };
}

function categoriesIn(text, rules) {
  return rules.filter(([, pattern]) => pattern.test(text)).map(([category]) => category);
}

function filesIn(directory) {
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) throw new Error();
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    // Do not follow links into browser profiles or other files outside the audited tree.
    if (entry.isSymbolicLink()) throw new Error();
    if (entry.isDirectory()) files.push(...filesIn(path));
    else if (entry.isFile()) files.push(path);
    else throw new Error();
  }
  return files;
}

function readConfig(path) {
  // The project manifests use JSON syntax; also allow JSON5 comments and trailing commas.
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
      token => token.startsWith('"') ? token : ' ')
    .replace(/"(?:\\.|[^"\\])*"|,(\s*[}\]])/g, (token, closing) => closing ?? token);
  return JSON.parse(text);
}

function hasUnsafeSettings(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, setting]) =>
    (DEBUG_KEYS.has(key.toLowerCase()) && setting !== false) ||
    (key === 'bundleName' && setting !== BUNDLE) ||
    (SDK_KEYS.includes(key) && setting !== SDK) || hasUnsafeSettings(setting));
}

function pageExists(path) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error();
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Return { ok, checks, errors }; failed checks never include file contents or untrusted paths. */
export function auditWorkspaceRelease(rootDir) {
  const root = resolve(rootDir);
  const checks = [];
  const configs = new Map();
  const config = path => {
    if (!configs.has(path)) configs.set(path, readConfig(join(root, path)));
    return configs.get(path);
  };
  function check(id, message, inspect) {
    try {
      const result = inspect();
      checks.push({ id, message, ...(typeof result === 'boolean' ? { ok: result } : result) });
    } catch {
      checks.push({ id, message, ok: false });
    }
  }

  for (const tree of ['app', 'overlay']) {
    check(`artifacts:${tree}`, `No signing, key or package artifacts in ${tree}/; all files must be readable regular files.`, () => {
      const files = filesIn(join(root, tree));
      return { ok: files.every(path => !FORBIDDEN_EXTENSIONS.has(extname(path).toLowerCase())), filesScanned: files.length };
    });
  }
  check('signing-configs', 'app/build-profile.json5 must have empty app.signingConfigs [].', () => {
    const signing = config('app/build-profile.json5').app?.signingConfigs;
    return Array.isArray(signing) && signing.length === 0;
  });
  check('bundle-sdk', `Bundle must remain ${BUNDLE}, all product SDKs ${SDK}, with no debug or signing overrides.`, () => {
    const build = config('app/build-profile.json5');
    const app = config('app/AppScope/app.json5');
    const products = build.app?.products;
    return app.app?.bundleName === BUNDLE && Array.isArray(products) && products.length > 0 &&
      products.every(product => product?.bundleName === BUNDLE && SDK_KEYS.every(key => product[key] === SDK) &&
        !Object.hasOwn(product, 'signingConfig')) && !hasUnsafeSettings(build) && !hasUnsafeSettings(app);
  });
  check('module-permissions', 'Entry module must request only INTERNET, with no debug settings or bundle/SDK overrides.', () => {
    const manifest = config('app/entry/src/main/module.json5');
    const module = manifest.module;
    return module?.name === 'entry' && module.type === 'entry' &&
      Array.isArray(module.requestPermissions) && module.requestPermissions.length === 1 &&
      module.requestPermissions[0]?.name === 'ohos.permission.INTERNET' && !hasUnsafeSettings(manifest);
  });
  for (const [id, tree] of [['app', 'app/entry/src/main/ets'], ['overlay', 'overlay']]) {
    check(`source-credentials:${id}`, `No high-risk credential literals in ${tree}/; all source files must be readable.`, () => {
      const files = filesIn(join(root, tree));
      const categories = [...new Set(files.flatMap(path => categoriesIn(readFileSync(path, 'utf8'), SOURCE_RULES)))];
      return { ok: categories.length === 0, categories, filesScanned: files.length };
    });
  }
  check('arkweb-mirror', 'ArkWeb Index.ets copies must be byte-identical when both exist.', () => {
    const page = 'entry/src/main/ets/pages/Index.ets';
    const app = join(root, 'app', page);
    const overlay = join(root, 'overlay', page);
    const appExists = pageExists(app);
    const overlayExists = pageExists(overlay);
    return { ok: !appExists || !overlayExists || readFileSync(app).equals(readFileSync(overlay)), appExists, overlayExists };
  });
  return report(checks);
}

/** Scan log text and return only fixed risk categories and descriptions. */
export function auditLogRedaction(text) {
  if (typeof text !== 'string') throw new TypeError('Expected log text as a string.');
  const checks = LOG_RULES.map(([id, pattern]) => ({
    id, ok: !pattern.test(text), message: `Log must not contain ${id}.`
  }));
  return { ...report(checks), categories: checks.filter(check => !check.ok).map(check => check.id) };
}

function main(args) {
  if (args.length !== 0 && (args.length !== 2 || args[0] !== '--log-file' || !args[1] || args[1].startsWith('--'))) {
    console.error('Usage: node tools/release-readiness-check.mjs [--log-file <path>]');
    return 2;
  }
  const workspace = auditWorkspaceRelease(process.cwd());
  for (const check of workspace.checks) {
    (check.ok ? console.log : console.error)(`${check.ok ? 'PASS' : 'FAIL'} ${check.id}: ${check.message}`);
  }
  let ok = workspace.ok;
  if (args.length === 2) {
    try {
      const log = auditLogRedaction(readFileSync(args[1], 'utf8'));
      if (log.ok) console.log('PASS log-redaction: no sensitive log patterns.');
      else for (const category of log.categories) console.error(`FAIL log-redaction: ${category}.`);
      ok = ok && log.ok;
    } catch {
      console.error('FAIL log-redaction: could not read the requested log file.');
      ok = false;
    }
  }
  console.log(`${workspace.checks.filter(check => check.ok).length}/${workspace.checks.length} workspace release checks passed.`);
  return ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
