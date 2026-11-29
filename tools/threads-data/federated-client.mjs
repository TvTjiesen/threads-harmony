const ORIGIN = 'https://mastodon.social';
const THREADS_DOMAIN = 'threads.net';
const PAGE_SIZE = 20;
const MAX_BODY_BYTES = 256 * 1024;
const TIMEOUT_MS = 8_000;
const HANDLE = /^@?([a-z0-9._]{1,30})$/i;
const ID = /^[1-9][0-9]{0,19}$/;
const ACTOR = /^https:\/\/(?:www\.)?threads\.net\/ap\/users\/([a-zA-Z0-9._]{1,30})\/?$/;
const PERMALINK = /^https:\/\/(?:www\.)?threads\.(?:com|net)\/@([a-zA-Z0-9._]{1,30})\/post\/[a-zA-Z0-9_-]{1,100}\/?$/;
const ENTITIES = new Map(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }));

function error(code) {
  return Object.assign(new Error(`Threads federation: ${code}`), { code });
}

function numericId(value) {
  return typeof value === 'string' && ID.test(value);
}

function authorMatches(author, handle, id) {
  return author?.id === id && typeof author.username === 'string' && author.username.toLowerCase() === handle &&
    typeof author.acct === 'string' && author.acct.endsWith(`@${THREADS_DOMAIN}`) &&
    author.acct.slice(0, -THREADS_DOMAIN.length - 1).toLowerCase() === handle;
}

function actorUri(value, handle) {
  if (typeof value !== 'string') return '';
  const actor = ACTOR.exec(value)?.[1];
  return actor && (actor.toLowerCase() === handle || numericId(actor)) ? value.replace(/\/$/, '') : '';
}

function plainText(html) {
  if (typeof html !== 'string') return '';
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<\/?([a-z][a-z0-9:-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi, (_, tag) =>
      /^(?:br|p|li|div|blockquote|pre|hr)$/i.test(tag) ? '\n' : '')
    .replace(/&(#(?:x[0-9a-f]{1,6}|[0-9]{1,7})|[a-z][a-z0-9]{1,30});/gi, (entity, name) => {
      if (!name.startsWith('#')) return ENTITIES.get(name.toLowerCase()) ?? entity;
      const hex = name[1].toLowerCase() === 'x';
      const scalar = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return scalar > 0 && scalar <= 0x10ffff && !(scalar >= 0xd800 && scalar <= 0xdfff)
        ? String.fromCodePoint(scalar) : '\uFFFD';
    })
    .replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
    .replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim().slice(0, 4000).replace(/[\uD800-\uDBFF]$/, '');
}

function postFrom(status, handle, accountId, actor, cursor) {
  if (!numericId(status?.id) || (cursor && BigInt(status.id) >= BigInt(cursor)) ||
      status.visibility !== 'public' || status.reblog != null || !authorMatches(status.account, handle, accountId) ||
      typeof status.uri !== 'string' || !status.uri.startsWith(`${actor}/post/`) ||
      !numericId(status.uri.slice(actor.length + 6).replace(/\/$/, ''))) return null;
  const url = status.url;
  if (typeof url !== 'string' || PERMALINK.exec(url)?.[1].toLowerCase() !== handle) return null;
  const media = Array.isArray(status.media_attachments) ? status.media_attachments : [];
  return {
    id: status.id, username: handle, text: plainText(status.content), permalink: url,
    timestamp: typeof status.created_at === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(status.created_at) &&
      Number.isFinite(Date.parse(status.created_at)) ? status.created_at : '',
    mediaType: media.length > 1 ? 'CAROUSEL_ALBUM' : media[0]?.type === 'image' ? 'IMAGE' :
      ['video', 'gifv'].includes(media[0]?.type) ? 'VIDEO' : media[0]?.type === 'audio' ? 'AUDIO' : 'TEXT_POST',
  };
}

function discard(stream) {
  if (stream) void stream.cancel().catch(() => {});
}

async function readJson(response, signal) {
  const { body, headers } = response;
  if (Number(headers.get('content-length')) > MAX_BODY_BYTES || !body || signal.aborted) {
    discard(body);
    throw error('upstream');
  }
  const reader = body.getReader();
  const cancel = () => discard(reader);
  signal.addEventListener('abort', cancel, { once: true });
  let done = false;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let text = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BODY_BYTES) throw error('upstream');
      text += decoder.decode(chunk.value, { stream: true });
    }
    done = true;
    return JSON.parse(text + decoder.decode());
  } catch {
    throw error('upstream');
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!done) cancel();
    reader.releaseLock();
  }
}

function nextCursor(link, url, lastId, seen) {
  if (!link || link.length > 4096 || !seen.has(lastId)) return '';
  // Mastodon can include a next link on a short page. Never request the URL from this header.
  for (const [, target] of link.matchAll(/<([^<>]+)>\s*;\s*rel="next"\s*(?:,|$)/g)) {
    try {
      const next = new URL(target);
      const ids = next.searchParams.getAll('max_id');
      if (next.origin === ORIGIN && next.pathname === url.pathname && !next.username && !next.password &&
          !next.hash && ids.length === 1 && ids[0] === lastId) return lastId;
    } catch {
      // An invalid pagination hint cannot change the next request.
    }
  }
  return '';
}

export function createFederatedClient({ fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > TIMEOUT_MS) {
    throw new TypeError('Invalid federation client options.');
  }

  async function get(url, signal, allowMissing = false) {
    signal.throwIfAborted();
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error',
        referrerPolicy: 'no-referrer', signal,
      });
    } catch {
      throw error('network');
    }
    if (signal.aborted || response.redirected || response.type === 'opaqueredirect' ||
        (response.url && response.url !== url.href)) {
      discard(response.body);
      throw error('upstream');
    }
    if (response.status !== 200) {
      discard(response.body);
      if (allowMissing && response.status === 404) return { data: undefined, link: null };
      throw error(response.status === 429 ? 'rate_limited' : 'upstream');
    }
    const data = await readJson(response, signal);
    return { data, link: response.headers.get('link') };
  }

  return {
    async search() {
      throw error('invalid_input');
    },
    async profilePosts(username, cursor = '', options) {
      const handle = typeof username === 'string' ? HANDLE.exec(username)?.[1].toLowerCase() : undefined;
      const external = options?.signal;
      if (!handle || (cursor !== '' && !numericId(cursor)) ||
          (external != null && !(external instanceof AbortSignal))) throw error('invalid_input');
      const deadline = AbortSignal.timeout(timeoutMs);
      const signal = external ? AbortSignal.any([external, deadline]) : deadline;
      const aborted = () => error(deadline.aborted ? 'timeout' : 'network');
      if (signal.aborted) throw aborted();
      let cancel;
      const stop = new Promise((_, reject) => {
        cancel = () => reject(aborted());
        signal.addEventListener('abort', cancel, { once: true });
      });
      async function requestPage() {
        const lookup = new URL('/api/v1/accounts/lookup', ORIGIN);
        lookup.searchParams.set('acct', `${handle}@${THREADS_DOMAIN}`);
        const { data: account } = await get(lookup, signal, true);
        if (account === undefined) return { posts: [], nextCursor: '' };
        if (!numericId(account?.id) || !authorMatches(account, handle, account.id)) throw error('upstream');
        const actor = actorUri(account.uri, handle);
        if (!actor) throw error('upstream');

        const url = new URL(`/api/v1/accounts/${account.id}/statuses`, ORIGIN);
        url.search = `limit=${PAGE_SIZE}&exclude_reblogs=true`;
        if (cursor) url.searchParams.set('max_id', cursor);
        const { data: statuses, link } = await get(url, signal);
        if (!Array.isArray(statuses) || statuses.length > PAGE_SIZE) throw error('upstream');
        const posts = [];
        const seen = new Set();
        for (const status of statuses) {
          const post = postFrom(status, handle, account.id, actor, cursor);
          if (!post || seen.has(post.id)) continue;
          seen.add(post.id);
          posts.push(post);
        }
        return { posts, nextCursor: nextCursor(link, url, statuses.at(-1)?.id, seen) };
      }
      try {
        return await Promise.race([requestPage(), stop]);
      } catch (cause) {
        throw signal.aborted ? aborted() : cause;
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
  };
}
