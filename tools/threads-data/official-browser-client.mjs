import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { extractOfficialPublicPage } from './official-public-extractor.mjs';

const fault = code => Object.assign(new Error(code), { code });
const text = result => (result?.content ?? []).filter(item => item.type === 'text').map(item => item.text).join('\n');

export function createOfficialBrowserClient({ entry, executablePath, profileDir, command = process.execPath,
  timeoutMs = 55_000, headless = true, spawnImpl = spawn } = {}) {
  if (![entry, executablePath, profileDir, command].every(value => typeof value === 'string' && value.length && !/[\r\n\0]/.test(value))) {
    throw fault('invalid_input');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000 || typeof headless !== 'boolean') throw fault('invalid_input');
  let child;
  let exited;
  let childExited = false;
  let ready;
  let sequence = 0;
  let buffer = '';
  let stopped = false;
  let tail = Promise.resolve();
  const pending = new Map();

  function failPending(code) {
    for (const slot of pending.values()) { slot.reject(fault(code)); slot.cleanup(); }
    pending.clear();
  }
  function notify(method, params = {}) {
    if (child?.stdin.writable) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }
  function request(method, params = {}, signal) {
    if (stopped || !child?.stdin.writable) return Promise.reject(fault('unavailable'));
    if (signal?.aborted) return Promise.reject(fault('timeout'));
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      let timer;
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
      const cancel = () => {
        pending.delete(id);
        cleanup();
        notify('notifications/cancelled', { requestId: id, reason: 'Request cancelled' });
        reject(fault('timeout'));
      };
      timer = setTimeout(cancel, timeoutMs);
      pending.set(id, { resolve, reject, cleanup });
      signal?.addEventListener('abort', cancel, { once: true });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n', error => {
        if (error && pending.delete(id)) { cleanup(); reject(fault('network')); }
      });
    });
  }
  async function start() {
    if (stopped) throw fault('unavailable');
    if (ready) return ready;
    ready = (async () => {
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(PATH|PATHEXT|SystemRoot|WINDIR|COMSPEC|TEMP|TMP|LOCALAPPDATA|APPDATA|USERPROFILE|HOME|LANG|LC_ALL)$/i.test(key)));
      try {
        child = spawnImpl(command, [entry, `--executablePath=${executablePath}`, `--userDataDir=${profileDir}`,
          headless ? '--headless' : '--headless=false', '--no-usage-statistics', '--no-performance-crux', '--redactNetworkHeaders'],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
      } catch { stopped = true; throw fault('network'); }
      exited = new Promise(resolve => {
        const finish = () => { childExited = true; resolve(); };
        child.once('exit', finish);
        child.once('error', finish);
      });
      child.stderr.on('data', () => {});
      child.on('error', () => { stopped = true; failPending('network'); });
      child.on('exit', () => { stopped = true; failPending('unavailable'); });
      child.stdin.on('error', () => failPending('network'));
      const decoder = new StringDecoder('utf8');
      child.stdout.on('data', chunk => {
        buffer += decoder.write(chunk);
        if (Buffer.byteLength(buffer) > 2 * 1024 * 1024) {
          failPending('upstream'); child.kill(); return;
        }
        let index;
        while ((index = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
          let value;
          try { value = JSON.parse(line); } catch { failPending('upstream'); child.kill(); return; }
          const slot = pending.get(value.id);
          if (!slot) continue;
          pending.delete(value.id); slot.cleanup();
          if (value.error) slot.reject(fault('upstream')); else slot.resolve(value.result);
        }
      });
      await request('initialize', { protocolVersion: '2024-11-05', capabilities: {},
        clientInfo: { name: 'threads-official-public-reader', version: '1.0.0' } });
      notify('notifications/initialized');
    })();
    return ready;
  }
  async function call(name, args, signal) {
    const result = await request('tools/call', { name, arguments: args }, signal);
    if (result?.isError) throw fault('upstream');
    return result;
  }
  async function loadPage(input, { signal } = {}, feed = false, profilePosts = false) {
    if (feed) {
      if (!input || !['for_you', 'following'].includes(input.variant) ||
        (input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor.length > 512 || /[\x00-\x1f\x7f-\x9f]/.test(input.cursor))) ||
        (input.paginationSource !== undefined && (typeof input.paginationSource !== 'string' || input.paginationSource.length > 128))) throw fault('invalid_input');
      input = { variant: input.variant, cursor: input.cursor ?? '', paginationSource: input.paginationSource ?? '' };
    } else if (profilePosts) {
      if (!input || typeof input.userID !== 'string' || !/^\d{1,40}(?![\s\S])/.test(input.userID) ||
        (input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor.length > 512 || /[\s\x00-\x1f\x7f-\x9f]/.test(input.cursor)))) {
        throw fault('invalid_input');
      }
      input = { userID: input.userID, cursor: input.cursor ?? '' };
    } else if (!input || !['profile', 'post'].includes(input.scope) || typeof input.username !== 'string' ||
      !/^[A-Za-z0-9_.]{1,30}(?![\s\S])/.test(input.username) ||
      (input.scope === 'post' && (typeof input.code !== 'string' || !/^[A-Za-z0-9_-]{1,100}(?![\s\S])/.test(input.code)))) throw fault('invalid_input');
    await start();
    if (signal?.aborted) throw fault('timeout');
    const url = feed || profilePosts ? 'https://www.threads.com/' + (feed && input.variant === 'following' ? 'following' : '') :
      `https://www.threads.com/@${input.username}` + (input.scope === 'post' ? `/post/${input.code}` : '');
    let pageId;
    try {
      const opened = await call('new_page', { url, background: true, timeout: 40_000 }, signal);
      const pages = opened?.structuredContent?.pages;
      const matches = Array.isArray(pages) ? pages.filter(page => page?.selected === true && page.url === url) : [];
      if (matches.length === 1) pageId = matches[0].id;
      else {
        const selected = text(opened).split('\n').find(line => line.endsWith('[selected]') &&
          (line.includes(`(${url})`) || line.endsWith(`: ${url} [selected]`)));
        pageId = Number(selected?.match(/^(\d+):/)?.[1]);
      }
      if (!Number.isInteger(pageId) || pageId < 1) throw fault('upstream');
      const accountExtractors = feed || profilePosts ? await import('./official-account-feed.mjs') : undefined;
      const extractor = feed ? accountExtractors.extractOfficialAccountFeedInBrowser : profilePosts ?
        accountExtractors.extractOfficialAccountProfilePageInBrowser : extractOfficialPublicPage;
      const script = feed || profilePosts ? `async () => { try { return { ok: true, page: await (${extractor.toString()})(${JSON.stringify(input)}) }; } catch (error) { return { ok: false, code: ['invalid_input','unavailable','login_required','rate_limited','network','upstream'].includes(error?.message) ? error.message : 'upstream' }; } }` :
        `() => { try { return { ok: true, page: (${extractOfficialPublicPage.toString()})(${JSON.stringify(input)}) }; } catch (error) { return { ok: false, code: ['invalid_input','unavailable','login_required','upstream'].includes(error?.message) ? error.message : 'upstream' }; } }`;
      const result = await call('evaluate_script', { pageId, function: script, waitForStableDom: false }, signal);
      const json = text(result).match(/```json\r?\n([\s\S]*?)\r?\n```/)?.[1];
      if (!json || Buffer.byteLength(json) > 256 * 1024) throw fault('upstream');
      let decoded;
      try { decoded = JSON.parse(json); } catch { throw fault('upstream'); }
      if (!decoded?.ok) throw fault((feed ? ['invalid_input', 'unavailable', 'login_required', 'rate_limited', 'network'] :
        ['invalid_input', 'unavailable', 'login_required']).includes(decoded?.code) ? decoded.code : 'upstream');
      return decoded.page;
    } finally {
      if (Number.isInteger(pageId) && pageId > 1 && !stopped) {
        try { await call('close_page', { pageId }); } catch { /* Shutdown also closes browser pages. */ }
      }
    }
  }
  return {
    start,
    openLoginPage() {
      const task = tail.then(async () => {
        if (headless) throw fault('invalid_input');
        await start();
        await call('new_page', { url: 'https://www.threads.com/', background: false, timeout: 40_000 });
      });
      tail = task.catch(() => {});
      return task;
    },
    load(input, options) {
      const task = tail.then(() => loadPage(input, options));
      tail = task.catch(() => {});
      return task;
    },
    loadFeed(input, { signal } = {}) {
      const task = tail.then(() => loadPage(input, { signal }, true));
      tail = task.catch(() => {});
      return task;
    },
    loadProfilePage(input, { signal } = {}) {
      const task = tail.then(() => loadPage(input, { signal }, false, true));
      tail = task.catch(() => {});
      return task;
    },
    async close() {
      stopped = true;
      failPending('unavailable');
      if (!child || childExited || child.exitCode !== null || child.signalCode != null) return;
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 3000);
      timer.unref();
      await exited;
      clearTimeout(timer);
    },
  };
}
