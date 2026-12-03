import { isOfficialMediaUrl, projectOfficialMedia } from './official-dev-relay.mjs';

const failure = code => { throw new Error(code); };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const USER = /^[A-Za-z0-9_.]{1,30}(?![\s\S])/;
const CODE = /^[A-Za-z0-9_-]{1,100}(?![\s\S])/;

function responseParts(payload) {
  if (typeof payload !== 'string') return isObject(payload) ? [payload] : failure('upstream');
  if (payload.length > 4 * 1024 * 1024) failure('upstream');
  const strip = text => text.replace(/^\s*for\s*\(;;\);\s*/, '').trim();
  const text = strip(payload);
  try { return [JSON.parse(text)]; } catch { /* Pagination may use NDJSON. */ }
  try { return text.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(strip(line))); }
  catch { failure('upstream'); }
}

function checkAuthentication(part) {
  if (!Array.isArray(part?.errors)) return;
  const login = /\blog[ _-]?in\b|\blogin_required\b|\bunauthenticated\b|\bnot_logged_in\b/i;
  if (part.errors.some(error => [error?.message, error?.code, error?.summary, error?.description,
    error?.extensions?.code].some(value => typeof value === 'string' && login.test(value)))) failure('login_required');
}

function extractMedia(post) {
  const firstUrl = versions => Array.isArray(versions) ? versions.find(item => isOfficialMediaUrl(item?.url))?.url ?? '' : '';
  const entries = Array.isArray(post.carousel_media) && post.carousel_media.length ? post.carousel_media : [post];
  const media = [];
  for (const entry of entries.slice(0, 4)) {
    if (!isObject(entry)) continue;
    const video = firstUrl(entry.video_versions);
    const image = firstUrl(entry.image_versions2?.candidates);
    if (!video && !image) continue;
    media.push({ kind: video ? 'video' : 'image', url: video || image, preview: video ? image : '',
      description: typeof entry.accessibility_caption === 'string' ? entry.accessibility_caption : post.accessibility_caption });
  }
  return projectOfficialMedia(media);
}

function projectPost(value) {
  if (!isObject(value)) return null;
  let media = extractMedia(value);
  let text = typeof value.caption?.text === 'string' ? value.caption.text.slice(0, 4000) : '';
  let repostedBy;
  const repost = value.text_post_app_info?.share_info?.reposted_post;
  if (!(typeof value.caption?.text === 'string' && value.caption.text.trim()) && !media.length && isObject(repost) && Object.keys(repost).length) {
    if (typeof value.user?.username === 'string' && USER.test(value.user.username)) repostedBy = value.user.username;
    value = repost;
    media = extractMedia(value);
    text = typeof value.caption?.text === 'string' ? value.caption.text.slice(0, 4000) : '';
  }
  if (typeof value.user?.username !== 'string' || !USER.test(value.user.username) ||
      typeof value.code !== 'string' || !CODE.test(value.code)) return null;
  const id = typeof value.pk === 'string' && /^\d{1,40}(?![\s\S])/.test(value.pk) ? value.pk :
    typeof value.id === 'string' && /^\d{1,40}(?:_\d{1,40})?(?![\s\S])/.test(value.id) ? value.id.split('_')[0] : '';
  if (!id) return null;
  const timestamp = Number.isSafeInteger(value.taken_at) && value.taken_at > 0 && value.taken_at <= 253402300799
    ? new Date(value.taken_at * 1000).toISOString() : '';
  const mediaType = Array.isArray(value.carousel_media) && value.carousel_media.length ? 'carousel' :
    Array.isArray(value.video_versions) && value.video_versions.length ? 'video' :
    Array.isArray(value.image_versions2?.candidates) && value.image_versions2.candidates.length ? 'image' : 'text';
  const post = { id, username: value.user.username, text,
    permalink: `https://www.threads.com/@${value.user.username}/post/${value.code}`,
    timestamp, mediaType, source: 'threads-account-web' };
  if (media.length) post.media = media;
  if (repostedBy) post.repostedBy = repostedBy;
  return post;
}

export function projectAccountFeedResponse(payload, { maxPosts = 25 } = {}) {
  if (!Number.isInteger(maxPosts) || maxPosts < 1) failure('invalid_input');
  const posts = new Map();
  let feed;
  for (const part of responseParts(payload)) {
    checkAuthentication(part);
    if (!isObject(part?.data) || !Object.hasOwn(part.data, 'feedData')) continue;
    feed = part.data.feedData;
    if (!isObject(feed) || !Array.isArray(feed.edges)) failure('upstream');
    for (const edge of feed.edges) {
      const items = edge?.node?.text_post_app_thread?.thread_items;
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const post = projectPost(item?.post);
        if (post && !posts.has(post.id) && posts.size < Math.min(maxPosts, 25)) posts.set(post.id, post);
      }
    }
  }
  if (!feed) failure('unavailable');
  const cursor = feed.page_info?.end_cursor;
  const nextCursor = feed.page_info?.has_next_page === true && typeof cursor === 'string' && cursor.length > 0 && cursor.length <= 512 ? cursor : '';
  const paginationSource = typeof feed.pagination_source === 'string' && feed.pagination_source.length <= 128 ? feed.pagination_source : '';
  return { source: 'threads-account-web', scope: 'feed', posts: [...posts.values()], nextCursor,
    pagination: nextCursor ? 'has_more' : 'end', paginationSource, error: '' };
}

export function projectAccountProfilePage(payload, { maxPosts = 25 } = {}) {
  if (!Number.isInteger(maxPosts) || maxPosts < 1) failure('invalid_input');
  const posts = new Map();
  let mediaData;
  for (const part of responseParts(payload)) {
    checkAuthentication(part);
    if (!isObject(part?.data) || !Object.hasOwn(part.data, 'mediaData')) continue;
    mediaData = part.data.mediaData;
    if (!isObject(mediaData) || !Array.isArray(mediaData.edges)) failure('upstream');
    for (const edge of mediaData.edges) {
      const items = edge?.node?.thread_items;
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const post = projectPost(item?.post);
        if (post && !posts.has(post.id) && posts.size < Math.min(maxPosts, 25)) posts.set(post.id, post);
      }
    }
  }
  if (!mediaData) failure('unavailable');
  const cursor = mediaData.page_info?.end_cursor;
  const nextCursor = mediaData.page_info?.has_next_page === true && typeof cursor === 'string' && cursor.length > 0 &&
    cursor.length <= 512 && !/[\s\x00-\x1f\x7f-\x9f]/.test(cursor) ? cursor : '';
  return { source: 'threads-account-web', scope: 'profile_posts', posts: [...posts.values()], nextCursor,
    pagination: nextCursor ? 'has_more' : 'end', error: '' };
}

// Keep the projection below equivalent to projectAccountFeedResponse: this function is
// serialized into a page without its module scope. Tests compare both projections.
export async function extractOfficialAccountFeedInBrowser(input) {
  const failure = code => { throw new Error(code); };
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const USER = /^[A-Za-z0-9_.]{1,30}(?![\s\S])/;
  const CODE = /^[A-Za-z0-9_-]{1,100}(?![\s\S])/;
  function isOfficialMediaUrl(value) {
    if (typeof value !== 'string' || value.length < 12 || value.length > 2048 || /[\s\0]/.test(value)) return false;
    let parsed;
    try { parsed = new URL(value); } catch { return false; }
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port &&
      /^(?:[a-z0-9-]+\.)*(?:cdninstagram\.com|fbcdn\.net)$/.test(parsed.hostname.toLowerCase());
  }
  function extractMedia(post) {
    const firstUrl = versions => Array.isArray(versions) ? versions.find(item => isOfficialMediaUrl(item?.url))?.url ?? '' : '';
    const entries = Array.isArray(post.carousel_media) && post.carousel_media.length ? post.carousel_media : [post];
    const media = [];
    for (const entry of entries.slice(0, 4)) {
      if (!isObject(entry)) continue;
      const video = firstUrl(entry.video_versions);
      const image = firstUrl(entry.image_versions2?.candidates);
      if (!video && !image) continue;
      const description = typeof entry.accessibility_caption === 'string' ? entry.accessibility_caption : post.accessibility_caption;
      media.push({ kind: video ? 'video' : 'image', url: video || image, preview: video ? image : '',
        description: typeof description === 'string' ? description.slice(0, 320) : '' });
    }
    return media;
  }
  function projectPost(value) {
    if (!isObject(value)) return null;
    let media = extractMedia(value);
    let text = typeof value.caption?.text === 'string' ? value.caption.text.slice(0, 4000) : '';
    let repostedBy;
    const repost = value.text_post_app_info?.share_info?.reposted_post;
    if (!(typeof value.caption?.text === 'string' && value.caption.text.trim()) && !media.length && isObject(repost) && Object.keys(repost).length) {
      if (typeof value.user?.username === 'string' && USER.test(value.user.username)) repostedBy = value.user.username;
      value = repost;
      media = extractMedia(value);
      text = typeof value.caption?.text === 'string' ? value.caption.text.slice(0, 4000) : '';
    }
    if (typeof value.user?.username !== 'string' || !USER.test(value.user.username) ||
        typeof value.code !== 'string' || !CODE.test(value.code)) return null;
    const id = typeof value.pk === 'string' && /^\d{1,40}(?![\s\S])/.test(value.pk) ? value.pk :
      typeof value.id === 'string' && /^\d{1,40}(?:_\d{1,40})?(?![\s\S])/.test(value.id) ? value.id.split('_')[0] : '';
    if (!id) return null;
    const timestamp = Number.isSafeInteger(value.taken_at) && value.taken_at > 0 && value.taken_at <= 253402300799
      ? new Date(value.taken_at * 1000).toISOString() : '';
    const mediaType = Array.isArray(value.carousel_media) && value.carousel_media.length ? 'carousel' :
      Array.isArray(value.video_versions) && value.video_versions.length ? 'video' :
      Array.isArray(value.image_versions2?.candidates) && value.image_versions2.candidates.length ? 'image' : 'text';
    const post = { id, username: value.user.username, text,
      permalink: `https://www.threads.com/@${value.user.username}/post/${value.code}`,
      timestamp, mediaType, source: 'threads-account-web' };
    if (media.length) post.media = media;
    if (repostedBy) post.repostedBy = repostedBy;
    return post;
  }
  function responseParts(payload) {
    if (typeof payload !== 'string') return isObject(payload) ? [payload] : failure('upstream');
    if (payload.length > 4 * 1024 * 1024) failure('upstream');
    const strip = text => text.replace(/^\s*for\s*\(;;\);\s*/, '').trim();
    const text = strip(payload);
    try { return [JSON.parse(text)]; } catch { /* Pagination may use NDJSON. */ }
    try { return text.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(strip(line))); }
    catch { failure('upstream'); }
  }
  function projectResponse(payload) {
    const posts = new Map();
    let feed;
    for (const part of responseParts(payload)) {
      if (Array.isArray(part?.errors) && part.errors.some(error => [error?.message, error?.code, error?.summary,
        error?.description, error?.extensions?.code].some(value => typeof value === 'string' &&
          /\blog[ _-]?in\b|\blogin_required\b|\bunauthenticated\b|\bnot_logged_in\b/i.test(value)))) failure('login_required');
      if (!isObject(part?.data) || !Object.hasOwn(part.data, 'feedData')) continue;
      feed = part.data.feedData;
      if (input.variant === 'following' && feed === null) failure('login_required');
      if (!isObject(feed) || !Array.isArray(feed.edges)) failure('upstream');
      for (const edge of feed.edges) {
        const items = edge?.node?.text_post_app_thread?.thread_items;
        if (!Array.isArray(items)) continue;
        for (const item of items) {
          const post = projectPost(item?.post);
          if (post && !posts.has(post.id) && posts.size < 25) posts.set(post.id, post);
        }
      }
    }
    if (!feed) failure('unavailable');
    const cursor = feed.page_info?.end_cursor;
    const nextCursor = feed.page_info?.has_next_page === true && typeof cursor === 'string' && cursor.length > 0 && cursor.length <= 512 ? cursor : '';
    const paginationSource = typeof feed.pagination_source === 'string' && feed.pagination_source.length <= 128 ? feed.pagination_source : '';
    return { source: 'threads-account-web', scope: 'feed', posts: [...posts.values()], nextCursor,
      pagination: nextCursor ? 'has_more' : 'end', paginationSource, error: '' };
  }
  function checkPage() {
    if (typeof location === 'undefined' || typeof document === 'undefined') failure('unavailable');
    const url = new URL(location.href);
    if (url.origin !== 'https://www.threads.com' || url.username || url.password) failure('unavailable');
    if (/^\/login(?:\/|$)/i.test(decodeURIComponent(url.pathname))) failure('login_required');
    const login = /登录|登入|\blog\s*in\b|\bsign\s*in\b/i;
    const dialogs = document.querySelectorAll('[role="dialog"], dialog');
    if (Array.from(dialogs).some(dialog => !dialog.hidden && dialog.getAttribute?.('aria-hidden') !== 'true' &&
      login.test(typeof dialog.innerText === 'string' ? dialog.innerText : dialog.textContent ?? ''))) failure('login_required');
  }
  function loginWall() {
    checkPage();
    const text = typeof document.body?.innerText === 'string' ? document.body.innerText : '';
    return /\b(?:log\s*in|sign\s*in)\s+(?:to|with|or)\b|(?:请先|請先|需要|尚未|未)(?:登录|登入)|(?:登录|登入)(?:以|后|後|即可)/i.test(text);
  }
  function readSSR() {
    const scripts = document.querySelectorAll('script[type="application/json"]');
    if (scripts.length > 256) failure('upstream');
    const parts = [];
    let visited = 0;
    for (const script of scripts) {
      const text = script.textContent;
      if (typeof text !== 'string') continue;
      if (text.length > 4 * 1024 * 1024) failure('upstream');
      let parsed;
      try { parsed = JSON.parse(text); } catch { continue; }
      const stack = [{ value: parsed, depth: 0 }];
      while (stack.length) {
        const { value, depth } = stack.pop();
        if (++visited > 150000 || depth > 40) failure('upstream');
        if (Array.isArray(value)) {
          for (let index = value.length - 1; index >= 0; index--) stack.push({ value: value[index], depth: depth + 1 });
        } else if (isObject(value)) {
          if (isObject(value.data) && Object.hasOwn(value.data, 'feedData')) {
            parts.push({ data: { feedData: value.data.feedData }, errors: value.errors });
            continue;
          }
          // Follow only Relay's JSON envelopes, never recommendations or other connections.
          for (const key of ['require', '__bbox', 'result']) {
            if (Object.hasOwn(value, key)) stack.push({ value: value[key], depth: depth + 1 });
          }
        }
      }
    }
    return parts.length ? projectResponse(parts.map(part => JSON.stringify(part)).join('\n')) : null;
  }
  try {
    if (!isObject(input) || !['for_you', 'following'].includes(input.variant) ||
      (input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor.length > 512 || /[\x00-\x1f\x7f-\x9f]/.test(input.cursor))) ||
      (input.paginationSource !== undefined && (typeof input.paginationSource !== 'string' || input.paginationSource.length > 128))) failure('invalid_input');
    checkPage();
    const cursor = input.cursor ?? '';
    const allowSSR = cursor === '' && input.variant === 'for_you';
    const fallback = () => {
      const page = allowSSR ? readSSR() : null;
      if (page && page.posts.length === 0 && loginWall()) failure('login_required');
      return page;
    };
    const finish = page => { checkPage(); return { ...page, variant: input.variant }; };
    const ssr = fallback();
    if (ssr) return finish(ssr);

    let csrf = '';
    let lsd = '';
    const formField = value => typeof value === 'string' && value.length <= 4096 && !/[\x00-\x1f\x7f]/.test(value) ? value : '';
    if (typeof require === 'function') {
      try { csrf = formField(require('DTSGInitialData')?.token); } catch { /* The page may not expose this module. */ }
      try { lsd = formField(require('LSD')?.token); } catch { /* Fall back to inline form fields. */ }
    }
    if (!csrf || !lsd) {
      const scripts = document.querySelectorAll('script:not([src])');
      if (scripts.length > 256) failure('upstream');
      for (const script of scripts) {
        const text = script.textContent;
        if (typeof text !== 'string' || text.length > 4 * 1024 * 1024) continue;
        const field = key => {
          const match = new RegExp('"' + key + '"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")').exec(text);
          try { return match ? formField(JSON.parse(match[1])) : ''; } catch { return ''; }
        };
        if (!csrf) csrf = field('__csrf');
        if (!lsd) lsd = field('lsd');
        if (csrf && lsd) break;
      }
    }
    const variables = cursor ? { after: cursor, before: null,
      data: { feed_view_info: '', pagination_source: input.paginationSource || '', reason: 'pagination', session_id: null },
      first: 10, last: null, variant: input.variant } : { data: { reason: 'cold_start_fetch' }, variant: input.variant };
    const opName = cursor ? 'BarcelonaFeedPaginationDirectQuery' : 'BarcelonaFeedDirectQuery';
    const body = new URLSearchParams({ fb_api_req_friendly_name: opName,
      doc_id: cursor ? '29904524279152900' : '29508963772104601', variables: JSON.stringify(variables) });
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', 'X-FB-Friendly-Name': opName };
    if (csrf) body.set('fb_dtsg', csrf);
    if (lsd) { body.set('lsd', lsd); headers['X-FB-LSD'] = lsd; }
    let response;
    try { response = await fetch('/api/graphql', { method: 'POST', credentials: 'same-origin', redirect: 'error', headers, body }); }
    catch {
      const ssr = fallback();
      if (ssr) return finish(ssr);
      if (loginWall()) failure('login_required');
      failure('network');
    }
    checkPage();
    if (input.variant === 'following' && loginWall()) failure('login_required');
    if (response.status === 401 || response.status === 403) failure('login_required');
    if (response.status === 429) failure('rate_limited');
    if (!response.ok) {
      const ssr = fallback();
      if (ssr) return finish(ssr);
      if (loginWall()) failure('login_required');
      failure('upstream');
    }
    let payload;
    try { payload = await response.text(); } catch { failure('network'); }
    try { return finish(projectResponse(payload)); }
    catch (error) {
      if (error?.message === 'login_required') throw error;
      const ssr = fallback();
      if (ssr) return finish(ssr);
      if (loginWall()) failure('login_required');
      throw error;
    }
  } catch (error) {
    throw new Error(['invalid_input', 'unavailable', 'login_required', 'rate_limited', 'network', 'upstream'].includes(error?.message) ? error.message : 'upstream');
  }
}

// Serialized into the browser page without module scope or caller credentials.
export async function extractOfficialAccountProfilePageInBrowser(input) {
  const failure = code => { throw new Error(code); };
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const USER_ID = /^\d{1,40}(?![\s\S])/;
  const USER = /^[A-Za-z0-9_.]{1,30}(?![\s\S])/;
  const CODE = /^[A-Za-z0-9_-]{1,100}(?![\s\S])/;
  function checkAuthentication(part) {
    if (!Array.isArray(part?.errors)) return;
    const login = /\blog[ _-]?in\b|\blogin_required\b|\bunauthenticated\b|\bnot_logged_in\b/i;
    if (part.errors.some(error => [error?.message, error?.code, error?.summary, error?.description,
      error?.extensions?.code].some(value => typeof value === 'string' && login.test(value)))) failure('login_required');
  }
  function responseParts(payload) {
    if (typeof payload !== 'string') return isObject(payload) ? [payload] : failure('upstream');
    if (payload.length > 4 * 1024 * 1024) failure('upstream');
    const strip = text => text.replace(/^\s*for\s*\(;;\);\s*/, '').trim();
    const text = strip(payload);
    try { return [JSON.parse(text)]; } catch { /* Pagination may use NDJSON. */ }
    try { return text.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(strip(line))); }
    catch { failure('upstream'); }
  }
  function isOfficialMediaUrl(value) {
    if (typeof value !== 'string' || value.length < 12 || value.length > 2048 || /[\s\0]/.test(value)) return false;
    let parsed;
    try { parsed = new URL(value); } catch { return false; }
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port &&
      /^(?:[a-z0-9-]+\.)*(?:cdninstagram\.com|fbcdn\.net)$/.test(parsed.hostname.toLowerCase());
  }
  function extractMedia(post) {
    const firstUrl = versions => Array.isArray(versions) ? versions.find(item => isOfficialMediaUrl(item?.url))?.url ?? '' : '';
    const entries = Array.isArray(post.carousel_media) && post.carousel_media.length ? post.carousel_media : [post];
    const media = [];
    for (const entry of entries.slice(0, 4)) {
      if (!isObject(entry)) continue;
      const video = firstUrl(entry.video_versions);
      const image = firstUrl(entry.image_versions2?.candidates);
      if (!video && !image) continue;
      const description = typeof entry.accessibility_caption === 'string' ? entry.accessibility_caption : post.accessibility_caption;
      media.push({ kind: video ? 'video' : 'image', url: video || image, preview: video ? image : '',
        description: typeof description === 'string' ? description.slice(0, 320) : '' });
    }
    return media;
  }
  function projectPost(value) {
    if (!isObject(value)) return null;
    let media = extractMedia(value);
    let text = typeof value.caption?.text === 'string' ? value.caption.text.slice(0, 4000) : '';
    let repostedBy;
    const repost = value.text_post_app_info?.share_info?.reposted_post;
    if (!(typeof value.caption?.text === 'string' && value.caption.text.trim()) && !media.length && isObject(repost) && Object.keys(repost).length) {
      if (typeof value.user?.username === 'string' && USER.test(value.user.username)) repostedBy = value.user.username;
      value = repost;
      media = extractMedia(value);
      text = typeof value.caption?.text === 'string' ? value.caption.text.slice(0, 4000) : '';
    }
    if (typeof value.user?.username !== 'string' || !USER.test(value.user.username) ||
        typeof value.code !== 'string' || !CODE.test(value.code)) return null;
    const id = typeof value.pk === 'string' && /^\d{1,40}(?![\s\S])/.test(value.pk) ? value.pk :
      typeof value.id === 'string' && /^\d{1,40}(?:_\d{1,40})?(?![\s\S])/.test(value.id) ? value.id.split('_')[0] : '';
    if (!id) return null;
    const timestamp = Number.isSafeInteger(value.taken_at) && value.taken_at > 0 && value.taken_at <= 253402300799
      ? new Date(value.taken_at * 1000).toISOString() : '';
    const mediaType = Array.isArray(value.carousel_media) && value.carousel_media.length ? 'carousel' :
      Array.isArray(value.video_versions) && value.video_versions.length ? 'video' :
      Array.isArray(value.image_versions2?.candidates) && value.image_versions2.candidates.length ? 'image' : 'text';
    const post = { id, username: value.user.username, text,
      permalink: `https://www.threads.com/@${value.user.username}/post/${value.code}`,
      timestamp, mediaType, source: 'threads-account-web' };
    if (media.length) post.media = media;
    if (repostedBy) post.repostedBy = repostedBy;
    return post;
  }
  function projectResponse(payload) {
    const posts = new Map();
    let mediaData;
    for (const part of responseParts(payload)) {
      checkAuthentication(part);
      if (!isObject(part?.data) || !Object.hasOwn(part.data, 'mediaData')) continue;
      mediaData = part.data.mediaData;
      if (!isObject(mediaData) || !Array.isArray(mediaData.edges)) failure('upstream');
      for (const edge of mediaData.edges) {
        const items = edge?.node?.thread_items;
        if (!Array.isArray(items)) continue;
        for (const item of items) {
          const post = projectPost(item?.post);
          if (post && !posts.has(post.id) && posts.size < 25) posts.set(post.id, post);
        }
      }
    }
    if (!mediaData) failure('unavailable');
    const cursor = mediaData.page_info?.end_cursor;
    const nextCursor = mediaData.page_info?.has_next_page === true && typeof cursor === 'string' && cursor.length > 0 &&
      cursor.length <= 512 && !/[\s\x00-\x1f\x7f-\x9f]/.test(cursor) ? cursor : '';
    return { source: 'threads-account-web', scope: 'profile_posts', posts: [...posts.values()], nextCursor,
      pagination: nextCursor ? 'has_more' : 'end', error: '' };
  }
  function checkPage() {
    if (typeof location === 'undefined' || typeof document === 'undefined') failure('unavailable');
    const url = new URL(location.href);
    if (url.origin !== 'https://www.threads.com' || url.username || url.password) failure('unavailable');
    if (/^\/login(?:\/|$)/i.test(decodeURIComponent(url.pathname))) failure('login_required');
    const login = /登录|登入|\blog\s*in\b|\bsign\s*in\b/i;
    const dialogs = document.querySelectorAll('[role="dialog"], dialog');
    if (Array.from(dialogs).some(dialog => !dialog.hidden && dialog.getAttribute?.('aria-hidden') !== 'true' &&
      login.test(typeof dialog.innerText === 'string' ? dialog.innerText : dialog.textContent ?? ''))) failure('login_required');
  }
  function loginWall() {
    checkPage();
    const text = typeof document.body?.innerText === 'string' ? document.body.innerText : '';
    return /\b(?:log\s*in|sign\s*in)\s+(?:to|with|or)\b|(?:请先|請先|需要|尚未|未)(?:登录|登入)|(?:登录|登入)(?:以|后|後|即可)/i.test(text);
  }
  try {
    if (!isObject(input) || typeof input.userID !== 'string' || !USER_ID.test(input.userID) ||
      (input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor.length > 512 ||
        /[\s\x00-\x1f\x7f-\x9f]/.test(input.cursor)))) failure('invalid_input');
    checkPage();
    const opName = 'BarcelonaProfileThreadsTabRefetchableDirectQuery';
    const cursor = input.cursor ?? '';
    const body = new URLSearchParams({ fb_api_req_friendly_name: opName, doc_id: '29091664617122586',
      variables: JSON.stringify({ after: cursor, before: null, first: 10, last: null, userID: input.userID }) });
    let response;
    try {
      response = await fetch('/api/graphql', { method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-FB-Friendly-Name': opName }, body });
    } catch { if (loginWall()) failure('login_required'); failure('network'); }
    checkPage();
    if (response.status === 401 || response.status === 403) failure('login_required');
    if (response.status === 429) failure('rate_limited');
    if (!response.ok) {
      if (loginWall()) failure('login_required');
      failure('upstream');
    }
    if (loginWall()) failure('login_required');
    let payload;
    try { payload = await response.text(); } catch { failure('network'); }
    return projectResponse(payload);
  } catch (error) {
    throw new Error(['invalid_input', 'unavailable', 'login_required', 'rate_limited', 'network', 'upstream'].includes(error?.message) ? error.message : 'upstream');
  }
}
