import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import vm from 'node:vm';

const source = readFileSync(new URL('../app/entry/src/main/ets/pages/Index.ets', import.meta.url), 'utf8');
const home = 'https://www.threads.com/';
const post = 'https://threads.net/@reader/post/ABC_123/';
const browser = 'web-failure-browser';
const retry = 'web-failure-retry';

function between(start, end, text = source) {
  const first = text.indexOf(start);
  const last = text.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, `missing Index.ets range: ${start} → ${end}`);
  return text.slice(first + start.length, last);
}

// Run the actual Web modifier chain and notice action branch; only the ArkUI containers are omitted.
const members = between('struct Index {', '  @Builder').replace(/^  (?:@State )?private /gm, '  ');
const build = between('  build() {\n    Column() {', '\n    }\n    .width(');
const notice = between('        Flex({ wrap: FlexWrap.Wrap }) {', '\n        }.width(',
  between('  WebNotice() {', '  build() {'));
const script = stripTypeScriptTypes(`${between("import { common } from '@kit.AbilityKit';", '@Entry')}
class Index {
  ${members}
  WebToolbar() {}
  WebNotice() { ${notice} }
  build() { ${build} }
}
Index`);

function chain(methods = {}, fallback) {
  const proxy = new Proxy(methods, {
    get(target, key) { return target[key] ?? ((...args) => { fallback?.(key, ...args); return proxy; }); },
  });
  return proxy;
}

function fixture(launch = async () => {}) {
  const webEvents = new Map();
  const buttons = new Map();
  const watchdogs = new Map();
  const loads = [];
  const opened = [];
  let stops = 0;
  let nextTimer = 0;
  const Index = vm.runInNewContext(script, {
    url: { URL: { parseURL: value => new URL(value) } },
    webview: { WebviewController: class { loadUrl(value) { loads.push(value); } stop() { stops++; } } },
    preferences: { getPreferencesSync: () => ({ getSync: (_key, fallback) => fallback }) },
    getContext: page => page,
    setTimeout: callback => { watchdogs.set(++nextTimer, callback); return nextTimer; },
    clearTimeout: id => { watchdogs.delete(id); },
    Divider: () => chain(),
    LoadingProgress: () => chain(),
    ButtonStyleMode: { TEXTUAL: 'textual' },
    MixedMode: { None: 'none' },
    $r: value => value,
    Web: () => chain({}, (key, value) => { if (key.startsWith('on')) webEvents.set(key, value); }),
    Button: () => {
      let id;
      const button = chain({
        id(value) { id = value; return button; },
        onClick(handler) { buttons.set(id, handler); return button; },
      });
      return button;
    },
  });
  const page = new Index();
  page.getUIContext = () => ({ getHostContext: () => ({
    openLink(target, options) { opened.push([target, { ...options }]); return launch(target); },
  }) });
  const render = () => { buttons.clear(); page.build(); return buttons; };
  const fire = (name, event) => {
    const callback = webEvents.get(name);
    assert.equal(typeof callback, 'function', `missing ArkWeb callback ${name}`);
    return callback(event);
  };
  render();
  fire('onControllerAttached');
  assert.deepEqual(loads, [home]);
  fire('onPageEnd', { url: home });
  return {
    page, loads, opened, watchdogs, fire, render,
    expireWatchdog() {
      assert.equal(watchdogs.size, 1);
      [...watchdogs.values()][0]();
      assert.equal(stops, 1);
      assert.equal(watchdogs.size, 0);
    },
    visit(target) {
      assert.equal(fire('onLoadIntercept', { data: request(target) }), false);
      fire('onPageBegin', { url: target });
    },
    click(id) {
      const handler = render().get(id);
      assert.equal(typeof handler, 'function', `expected native action ${id}`);
      handler();
    },
  };
}

const request = (target, mainFrame = true) => ({ getRequestUrl: () => target, isMainFrame: () => mainFrame });
const httpError = (target, status, mainFrame) => ({
  request: request(target, mainFrame), response: { getResponseCode: () => status },
});

for (const [event, error, banner] of [
  ['onHttpErrorReceive', (target, mainFrame) => httpError(target, 401, mainFrame), /HTTP 401/],
  ['onErrorReceive', (target, mainFrame) => ({ request: request(target, mainFrame) }), /网页加载失败/],
]) {
  test(`${event}: only a main-frame failure offers the same clean post in the system browser`, () => {
    const env = fixture();
    const raw = 'https://THREADS.NET:443/@reader/post/ABC_123/?tracking=discard#reply';
    env.visit(raw);
    env.fire(event, error(raw, false));
    assert.equal(env.page.busy, true);
    assert.equal(env.render().has(browser), false);
    assert.equal(env.watchdogs.size, 1);

    env.fire(event, error(raw, true));
    assert.equal(env.page.busy, false);
    assert.equal(env.watchdogs.size, 0);
    assert.match(env.page.banner, banner);
    env.fire('onPageEnd', { url: raw });
    env.fire('onPageBegin', { url: `${home}login?next=discard` });
    env.fire('onHttpErrorReceive', httpError(raw, 500));
    assert.match(env.page.banner, banner, 'late Web callbacks must not replace the original failure');
    assert.deepEqual(env.opened, [], 'handoff requires the native tap');
    env.click(browser);
    assert.deepEqual(env.opened, [[post, { appLinkingOnly: false }]]);
  });
}

test('private or blocked navigation without an eligible current public path hands off only to home', () => {
  const privatePage = fixture();
  privatePage.visit(post);
  privatePage.fire('onPageEnd', { url: post });
  const privateTarget = `${home}login?next=discard#private`;
  privatePage.visit(privateTarget);
  privatePage.fire('onHttpErrorReceive', httpError(privateTarget, 403));
  privatePage.click(browser);
  assert.deepEqual(privatePage.opened, [[home, { appLinkingOnly: false }]], 'do not reuse the previous public post');

  const offsite = fixture();
  offsite.visit(post);
  offsite.fire('onPageEnd', { url: post });
  const foreignTarget = 'https://example.org/@reader/post/ABC_123';
  assert.equal(offsite.fire('onLoadIntercept', { data: request(foreignTarget) }), true);
  assert.deepEqual(offsite.opened, []);
  offsite.click(browser);
  assert.deepEqual(offsite.opened, [[home, { appLinkingOnly: false }]], 'do not hand off the previous post');
  offsite.click(retry);
  assert.deepEqual(offsite.loads, [home, home], 'retry also falls back to home');
});

test('a main-frame error after interception does not need a PageBegin to identify the new post', () => {
  const env = fixture();
  const nextPost = `${home}@another/post/NEW`;
  env.visit(post);
  env.fire('onPageEnd', { url: post });
  assert.equal(env.fire('onLoadIntercept', { data: request(`${nextPost}?tracking=discard#reply`) }), false);
  env.fire('onHttpErrorReceive', httpError(`${nextPost}?tracking=discard`, 500));
  env.click(browser);
  assert.deepEqual(env.opened, [[nextPost, { appLinkingOnly: false }]]);
});

test('a newer main-frame navigation keeps its watchdog and ignores callbacks for a different URL', () => {
  const env = fixture();
  const nextPost = `${home}@another/post/NEW`;
  env.visit(post);
  env.visit(`${nextPost}?tracking=current`);
  env.fire('onPageBegin', { url: post });
  env.fire('onPageEnd', { url: post });
  env.fire('onErrorReceive', { request: request(post) });
  env.fire('onHttpErrorReceive', httpError(`${nextPost}?tracking=previous`, 500));
  assert.equal(env.page.busy, true);
  assert.equal(env.watchdogs.size, 1);
  assert.equal(env.render().has(browser), false);

  env.fire('onPageEnd', { url: `${nextPost}?tracking=current` });
  env.fire('onHttpErrorReceive', httpError(`${nextPost}?tracking=current`, 500));
  assert.equal(env.page.busy, false);
  assert.equal(env.watchdogs.size, 0);
  assert.equal(env.render().has(browser), false, 'a completed request no longer owns recovery');
});

test('TLS errors are always cancelled, but only attributable errors or the watchdog offer handoff', () => {
  const env = fixture();
  let cancellations = 0;
  const event = { handler: { handleCancel() { cancellations++; } } };
  env.visit(post);
  env.fire('onSslErrorEventReceive', event);
  assert.match(env.page.banner, /不会忽略证书错误/);
  assert.equal(env.render().has(browser), false);
  assert.equal(env.page.busy, true);
  env.expireWatchdog();
  assert.match(env.page.banner, /加载超时/);
  env.click(browser);
  assert.deepEqual(env.opened, [[post, { appLinkingOnly: false }]]);

  env.click(retry);
  env.fire('onHttpErrorReceive', httpError(post, 500));
  env.fire('onSslErrorEventReceive', event);
  assert.equal(cancellations, 2);
  assert.match(env.page.banner, /HTTP 500/);
  env.click(browser);
  assert.deepEqual(env.opened.at(-1), [post, { appLinkingOnly: false }]);
});

test('a late system-link rejection cannot replace the recovery address after a real retry and a newer failure', async () => {
  const oldLaunch = Promise.withResolvers();
  const nextPost = `${home}@another/post/NEW`;
  const env = fixture(target => target === post ? oldLaunch.promise : Promise.reject(new Error('no browser handler')));
  const fail = target => env.fire('onHttpErrorReceive', httpError(target, 401));
  const firstRequest = `${post}?tracking=discard`;
  env.visit(firstRequest);
  fail(firstRequest);
  env.click(browser);
  env.click(retry);
  assert.deepEqual(env.loads, [home, post]);
  assert.equal(env.render().has(browser), false);

  env.visit(`${nextPost}#reply`);
  fail(nextPost);
  env.click(browser);
  await setImmediate();
  assert.deepEqual(env.opened, [[post, { appLinkingOnly: false }], [nextPost, { appLinkingOnly: false }]]);
  assert.equal(env.page.externalPageFailedUrl, nextPost);
  oldLaunch.reject(new Error('stale browser rejection'));
  await setImmediate();
  assert.equal(env.page.externalPageFailedUrl, nextPost);
});

test('login 302 redirects settle busy state instead of hanging until watchdog timeout', () => {
  const env = fixture();
  const loginStart = `${home}login`;
  const loginRedirected = 'https://www.instagram.com/accounts/login/?next=%2Fthreads';
  const metaCenter = 'https://accountscenter.instagram.com/profiles/';
  assert.equal(env.fire('onLoadIntercept', { data: request(loginStart) }), false);
  assert.equal(env.page.busy, true);
  assert.equal(env.watchdogs.size, 1);
  env.fire('onPageBegin', { url: loginRedirected });
  env.fire('onPageEnd', { url: loginRedirected });
  assert.equal(env.page.busy, false, 'redirected login page must clear the loading spinner');
  assert.equal(env.watchdogs.size, 0, 'redirected login page must cancel the 20s watchdog');
  assert.equal(env.page.banner, '');

  assert.equal(env.fire('onLoadIntercept', { data: request(metaCenter) }), false,
    'Meta Accounts Center host must be allowed during login');
  env.fire('onPageEnd', { url: metaCenter });
  assert.equal(env.page.busy, false);
});

test('onWindowNew loads allowed official login popups in-place and blocks off-site popups', () => {
  const env = fixture();
  const popupControllers = [];
  const popupUrl = 'https://www.instagram.com/accounts/login/?source=threads_header';
  env.fire('onWindowNew', {
    targetUrl: popupUrl,
    handler: { setWebController(value) { popupControllers.push(value); } },
  });
  assert.deepEqual(popupControllers, [null]);
  assert.equal(env.loads.at(-1), popupUrl);
  assert.equal(env.page.busy, true);
  env.fire('onPageEnd', { url: popupUrl });
  assert.equal(env.page.busy, false);

  env.fire('onWindowNew', {
    targetUrl: 'https://evil.example/phish',
    handler: { setWebController(value) { popupControllers.push(value); } },
  });
  assert.deepEqual(popupControllers, [null, null]);
  assert.equal(env.loads.at(-1), popupUrl, 'off-site popup must never navigate');
  assert.match(env.page.banner, /已拦截站外跳转/);
});
