import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';

const ORIGIN = '127.0.0.1';
const SOURCE = 'threads-public-web';
const ACCOUNT_SOURCE = 'threads-account-web';
const USER = /^[A-Za-z0-9_.]{1,30}(?![\s\S])/;
const CODE = /^[A-Za-z0-9_-]{1,100}(?![\s\S])/;
const FIELDS = ['id', 'username', 'text', 'permalink', 'timestamp', 'mediaType'];
const MAX_MEDIA_BYTES = 24 * 1024 * 1024;
const MEDIA_TYPES = /^(?:image\/(?:jpeg|jpg|png|webp|gif|avif)|video\/(?:mp4|webm|quicktime|x-m4v))$/i;
const STATUS = { invalid_input: 400, login_required: 401, rate_limited: 429, network: 502,
  upstream: 502, timeout: 504, unavailable: 404 };
const fault = code => Object.assign(new Error(code), { code });

export function isOfficialMediaUrl(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 2048 || /[\s\0]/.test(value)) return false;
  let parsed;
  try { parsed = new URL(value); } catch { return false; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return false;
  return /^(?:[a-z0-9-]+\.)*(?:cdninstagram\.com|fbcdn\.net)$/.test(parsed.hostname.toLowerCase());
}

export function projectOfficialMedia(items) {
  if (!Array.isArray(items)) return [];
  const projected = [];
  for (const item of items.slice(0, 4)) {
    if (!item || typeof item !== 'object' || !['image', 'video'].includes(item.kind) || !isOfficialMediaUrl(item.url)) continue;
    projected.push({
      kind: item.kind,
      url: item.url,
      preview: typeof item.preview === 'string' && isOfficialMediaUrl(item.preview) ? item.preview : '',
      description: typeof item.description === 'string' ? item.description.slice(0, 320) : ''
    });
  }
  return projected;
}

function inputFrom(target) {
  if (target.length > 4096 || /[^\x21-\x7e]|#/.test(target)) throw fault('invalid_input');
  const [path, query, extra] = target.split('?');
  const scope = path === '/v1/official/profile' ? 'profile' : path === '/v1/official/post' ? 'post' :
    path === '/v1/official/media' ? 'media' : path === '/v1/official/account/feed' ? 'feed' :
    path === '/v1/official/account/profile-posts' ? 'profile_posts' : '';
  if (!scope) throw fault('unavailable');
  if (extra !== undefined || !query) throw fault('invalid_input');
  try { decodeURIComponent(query); } catch { throw fault('invalid_input'); }
  const params = new URLSearchParams(query);
  const keys = [...params.keys()];
  const allowed = scope === 'profile' ? ['username'] : scope === 'post' ? ['username', 'code'] :
    scope === 'feed' ? ['variant', 'cursor', 'paginationSource'] : scope === 'profile_posts' ? ['userID', 'cursor'] : ['url'];
  if (new Set(keys).size !== keys.length || (scope === 'feed' ? !params.has('variant') :
      scope === 'profile_posts' ? !params.has('userID') : keys.length !== allowed.length) ||
      keys.some(key => !allowed.includes(key))) throw fault('invalid_input');
  if (scope === 'profile_posts') {
    const userID = params.get('userID') ?? '';
    const cursor = params.get('cursor') ?? '';
    if (!/^\d{1,40}(?![\s\S])/.test(userID) || cursor.length > 512 || /[\s\x00-\x1f\x7f-\x9f]/.test(cursor)) {
      throw fault('invalid_input');
    }
    return { scope, userID, cursor };
  }
  if (scope === 'feed') {
    const variant = params.get('variant');
    const cursor = params.get('cursor') ?? '';
    const paginationSource = params.get('paginationSource') ?? '';
    if (!['for_you', 'following'].includes(variant) || cursor.length > 512 || /[\s\x00-\x1f\x7f-\x9f]/.test(cursor) ||
      paginationSource.length > 128) throw fault('invalid_input');
    return { scope, variant, cursor, paginationSource };
  }
  if (scope === 'media') {
    const url = params.get('url') ?? '';
    if (!isOfficialMediaUrl(url)) throw fault('invalid_input');
    return { scope, url };
  }
  const username = params.get('username');
  const code = params.get('code');
  if (!USER.test(username ?? '') || (scope === 'post' && !CODE.test(code ?? ''))) throw fault('invalid_input');
  return scope === 'profile' ? { scope, username } : { scope, username, code };
}

function projectPost(post) {
  if (!post || post.source !== SOURCE || !FIELDS.every(key => typeof post[key] === 'string') ||
    !/^[0-9]{1,40}(?![\s\S])/.test(post.id) || !USER.test(post.username) || post.text.length > 4000 ||
    post.timestamp.length > 40 || post.mediaType.length > 24) throw fault('upstream');
  const match = /^https:\/\/www\.threads\.com\/@([A-Za-z0-9_.]{1,30})\/post\/([A-Za-z0-9_-]{1,100})(?![\s\S])/.exec(post.permalink);
  if (!match || match[1] !== post.username) throw fault('upstream');
  const projected = { ...Object.fromEntries(FIELDS.map(key => [key, post[key]])), source: SOURCE };
  const media = projectOfficialMedia(post.media);
  if (media.length) projected.media = media;
  return projected;
}

export function projectOfficialPage(page, input) {
  if (!page || page.source !== SOURCE || page.scope !== input.scope || page.error !== '' || page.nextCursor !== '' ||
    !['unverified', 'login_required', 'end'].includes(page.pagination)) throw fault('upstream');
  const common = { source: SOURCE, scope: input.scope, nextCursor: '', pagination: page.pagination, error: '' };
  if (input.scope === 'profile') {
    if (!Array.isArray(page.posts) || page.posts.length > 25) throw fault('upstream');
    const posts = page.posts.map(projectPost);
    if (posts.some(post => post.username.toLowerCase() !== input.username.toLowerCase()) || new Set(posts.map(post => post.id)).size !== posts.length) throw fault('upstream');
    return { ...common, posts };
  }
  const post = projectPost(page.post);
  if (post.username.toLowerCase() !== input.username.toLowerCase() || !post.permalink.endsWith(`/post/${input.code}`) ||
    !Array.isArray(page.replies) || page.replies.length > 25) throw fault('upstream');
  const replies = page.replies.map(projectPost);
  if (replies.some(reply => reply.id === post.id) || new Set(replies.map(reply => reply.id)).size !== replies.length) throw fault('upstream');
  return { ...common, post, replies };
}

export function projectAccountFeedPage(page, input) {
  if (!input || !['for_you', 'following'].includes(input.variant) || !page || page.source !== ACCOUNT_SOURCE ||
    page.scope !== 'feed' || page.variant !== input.variant || page.error !== '' ||
    !['has_more', 'end', 'login_required'].includes(page.pagination) || !Array.isArray(page.posts) || page.posts.length > 25 ||
    typeof page.nextCursor !== 'string' || page.nextCursor.length > 512 || /[\s\x00-\x1f\x7f-\x9f]/.test(page.nextCursor) ||
    (page.pagination === 'has_more') !== (page.nextCursor.length > 0) ||
    typeof page.paginationSource !== 'string' || page.paginationSource.length > 128) throw fault('upstream');
  const posts = page.posts.map(post => {
    if (!post || post.source !== ACCOUNT_SOURCE || !['text', 'image', 'video', 'carousel'].includes(post.mediaType) ||
      (post.repostedBy !== undefined && (typeof post.repostedBy !== 'string' || !USER.test(post.repostedBy))) ||
      (post.timestamp !== '' && (typeof post.timestamp !== 'string' || !Number.isFinite(Date.parse(post.timestamp)) ||
        new Date(post.timestamp).toISOString() !== post.timestamp))) throw fault('upstream');
    const projected = { ...projectPost({ ...post, source: SOURCE }), source: ACCOUNT_SOURCE };
    if (post.repostedBy !== undefined) projected.repostedBy = post.repostedBy;
    return projected;
  });
  if (new Set(posts.map(post => post.id)).size !== posts.length) throw fault('upstream');
  return { source: ACCOUNT_SOURCE, scope: 'feed', variant: input.variant, posts, nextCursor: page.nextCursor,
    pagination: page.pagination, paginationSource: page.paginationSource, error: '' };
}

export function projectAccountProfilePostsPage(page, input) {
  if (!input || input.scope !== 'profile_posts' || typeof input.userID !== 'string' ||
    !/^\d{1,40}(?![\s\S])/.test(input.userID) || typeof input.cursor !== 'string' || input.cursor.length > 512 ||
    /[\s\x00-\x1f\x7f-\x9f]/.test(input.cursor) || !page || page.source !== ACCOUNT_SOURCE ||
    page.scope !== 'profile_posts' || page.error !== '' || !['has_more', 'end'].includes(page.pagination) ||
    !Array.isArray(page.posts) || page.posts.length > 25 || typeof page.nextCursor !== 'string' ||
    page.nextCursor.length > 512 || /[\s\x00-\x1f\x7f-\x9f]/.test(page.nextCursor) ||
    (page.pagination === 'has_more') !== (page.nextCursor.length > 0)) throw fault('upstream');
  const posts = page.posts.map(post => {
    if (!post || post.source !== ACCOUNT_SOURCE || !['text', 'image', 'video', 'carousel'].includes(post.mediaType) ||
      (post.repostedBy !== undefined && (typeof post.repostedBy !== 'string' || !USER.test(post.repostedBy))) ||
      (post.timestamp !== '' && (typeof post.timestamp !== 'string' || !Number.isFinite(Date.parse(post.timestamp)) ||
        new Date(post.timestamp).toISOString() !== post.timestamp))) throw fault('upstream');
    const projected = { ...projectPost({ ...post, source: SOURCE }), source: ACCOUNT_SOURCE };
    if (post.repostedBy !== undefined) projected.repostedBy = post.repostedBy;
    return projected;
  });
  if (new Set(posts.map(post => post.id)).size !== posts.length) throw fault('upstream');
  return { source: ACCOUNT_SOURCE, scope: 'profile_posts', posts, nextCursor: page.nextCursor,
    pagination: page.pagination, error: '' };
}

export async function startOfficialRelay({ client, port = 18951, timeoutMs = 50_000, maxConcurrent = 2, fetchImpl = globalThis.fetch } = {}) {
  if (!client || typeof client.load !== 'function' || typeof fetchImpl !== 'function' || !Number.isInteger(port) || port < 0 || port > 65535 ||
    !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000 || !Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 8) throw fault('invalid_input');
  let inFlight = 0;
  let mediaInFlight = 0;
  const json = (res, status, value, extra = {}) => {
    if (res.destroyed) return;
    let body = JSON.stringify(value);
    if (Buffer.byteLength(body) > 256 * 1024) { status = 502; body = '{"error":"upstream"}'; }
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Connection: 'close', ...extra });
    res.end(body);
  };
  async function handleMedia(req, res, url) {
    const rawRange = req.headersDistinct.range;
    if (rawRange && (rawRange.length !== 1 || !/^bytes=[0-9]{0,16}-[0-9]{0,16}$/.test(rawRange[0]))) return json(res, 400, { error: 'invalid_input' });
    if (mediaInFlight >= 4) return json(res, 429, { error: 'rate_limited' });
    mediaInFlight++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, timeoutMs);
    res.once('close', cancel);
    try {
      const headers = { 'Accept-Encoding': 'identity' };
      if (rawRange) headers.Range = rawRange[0];
      const upstream = await fetchImpl(url, { method: 'GET', headers, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
      const contentType = (upstream.headers.get('content-type') ?? '').split(';', 1)[0].trim();
      const lengthHeader = upstream.headers.get('content-length');
      const length = lengthHeader !== null && /^\d{1,12}$/.test(lengthHeader) ? Number(lengthHeader) : null;
      if (![200, 206].includes(upstream.status) || !MEDIA_TYPES.test(contentType) || !upstream.body ||
          (length !== null && length > MAX_MEDIA_BYTES)) {
        if (upstream.body) void upstream.body.cancel().catch(() => {});
        return json(res, length !== null && length > MAX_MEDIA_BYTES ? 413 : 502, { error: 'upstream' });
      }
      const outHeaders = { 'Content-Type': contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer', Connection: 'close' };
      if (length !== null) outHeaders['Content-Length'] = String(length);
      const contentRange = upstream.headers.get('content-range');
      if (upstream.status === 206 && contentRange) outHeaders['Content-Range'] = contentRange;
      res.writeHead(upstream.status, outHeaders);
      let seen = 0;
      async function* bounded(body) {
        for await (const chunk of body) {
          seen += chunk.byteLength;
          if (seen > MAX_MEDIA_BYTES) throw fault('upstream');
          yield chunk;
        }
      }
      await pipeline(Readable.from(bounded(upstream.body)), res);
    } catch (error) {
      if (!res.headersSent) json(res, controller.signal.aborted ? 504 : 502, { error: controller.signal.aborted ? 'timeout' : 'network' });
      else if (!res.destroyed) res.destroy();
    } finally {
      mediaInFlight--; clearTimeout(timer); res.off('close', cancel);
    }
  }
  async function handle(req, res) {
    if (req.headers.host !== `${ORIGIN}:${req.socket.localPort}` || req.headersDistinct.host?.length !== 1 ||
      Object.keys(req.headers).some(key => key === 'origin' || key === 'referer' || key.startsWith('sec-fetch-'))) return json(res, 403, { error: 'permission' });
    if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
    if (req.headers.expect !== undefined || req.headers['transfer-encoding'] !== undefined ||
      (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0')) return json(res, 400, { error: 'invalid_input' });
    let input;
    try { input = inputFrom(req.url ?? ''); } catch (error) { return json(res, STATUS[error.code] ?? 400, { error: error.code ?? 'invalid_input' }); }
    if (input.scope === 'media') return handleMedia(req, res, input.url);
    if (input.scope === 'feed' && typeof client.loadFeed !== 'function') return json(res, 503, { error: 'unavailable' });
    if (input.scope === 'profile_posts' && typeof client.loadProfilePage !== 'function') return json(res, 503, { error: 'unavailable' });
    if (inFlight >= maxConcurrent) return json(res, 429, { error: 'rate_limited' });
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, timeoutMs);
    res.once('close', cancel);
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(fault('timeout'));
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    inFlight++;
    const task = Promise.resolve().then(() => input.scope === 'feed' ? client.loadFeed(input, { signal: controller.signal }) :
      input.scope === 'profile_posts' ? client.loadProfilePage(input, { signal: controller.signal }) :
        client.load(input, { signal: controller.signal })).finally(() => { inFlight--; });
    try {
      const page = await Promise.race([task, aborted]);
      json(res, 200, input.scope === 'feed' ? projectAccountFeedPage(page, input) : input.scope === 'profile_posts' ?
        projectAccountProfilePostsPage(page, input) : projectOfficialPage(page, input));
    } catch (error) {
      const value = error?.code ?? (input.scope === 'feed' || input.scope === 'profile_posts' ? error?.message : undefined);
      const code = Object.hasOwn(STATUS, value) ? value : 'upstream';
      json(res, STATUS[code], { error: code });
    } finally {
      clearTimeout(timer); res.off('close', cancel); controller.signal.removeEventListener('abort', onAbort);
    }
  }
  const server = createServer({ maxHeaderSize: 12 * 1024, headersTimeout: 5000, requestTimeout: 5000, connectionsCheckingInterval: 1000 });
  const respond = (req, res) => { void handle(req, res).catch(() => json(res, 502, { error: 'upstream' })); };
  server.on('request', respond); server.on('checkContinue', respond); server.on('checkExpectation', respond);
  server.maxHeadersCount = 0; server.maxConnections = 32;
  server.setTimeout(timeoutMs + 5000, socket => socket.destroy());
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen({ host: ORIGIN, port }, () => { server.off('error', reject); resolve(); }); });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let client;
  try {
    const params = new Map();
    const argv = process.argv.slice(2);
    const allowed = new Set(['--mcp-entry', '--chrome-path', '--profile-dir', '--port', '--headless']);
    if (argv.length % 2) throw fault('invalid_input');
    for (let i = 0; i < argv.length; i += 2) {
      if (!allowed.has(argv[i]) || params.has(argv[i]) || !argv[i + 1]) throw fault('invalid_input');
      params.set(argv[i], argv[i + 1]);
    }
    if (params.has('--port') && !/^\d{1,5}(?![\s\S])/.test(params.get('--port'))) throw fault('invalid_input');
    if (params.has('--headless') && !['true', 'false'].includes(params.get('--headless'))) throw fault('invalid_input');
    const { createOfficialBrowserClient } = await import('./official-browser-client.mjs');
    client = createOfficialBrowserClient({ entry: params.get('--mcp-entry'), executablePath: params.get('--chrome-path'),
      profileDir: params.get('--profile-dir') ?? mkdtempSync(join(tmpdir(), 'threads-public-reader-')),
      headless: params.get('--headless') !== 'false' });
    await client.start();
    if (params.get('--headless') === 'false') await client.openLoginPage();
    const server = await startOfficialRelay({ client, port: params.has('--port') ? Number(params.get('--port')) : 18951 });
    console.log(`Official public Threads relay ready at http://${ORIGIN}:${server.address().port}; public first pages only.`);
    const shutdown = async () => { server.close(); server.closeAllConnections(); await client.close(); };
    process.once('SIGINT', () => { void shutdown(); });
    process.once('SIGTERM', () => { void shutdown(); });
  } catch {
    if (client) await client.close();
    console.error('Could not start official public relay. Check local MCP and Chrome paths and a free loopback port.');
    process.exitCode = 1;
  }
}
