import { http } from '@kit.NetworkKit';
import type { PublicPost, PublicPostPage, PublicDiscussion, PublicMedia } from './ThreadsReader';

export const FEDERATED_NODES: string[] = ['mastodon.social', 'fosstodon.org', 'social.vivaldi.net'];

export function federatedCursorHasMore(cursor: string): boolean {
  if (!cursor) { return false; }
  if (cursor.indexOf('=') < 0) { return true; }
  return cursor.split('|').some((part: string) => part.length > 0 && !part.endsWith('=-'));
}
const DEFAULT_ORIGIN = 'mastodon.social';
function nodeOrigin(source: string): string { return FEDERATED_NODES.includes(source) ? `https://${source}` : ''; }
function nodeCdnHost(source: string): string {
  if (source === 'mastodon.social') { return 'files.mastodon.social'; }
  if (source === 'fosstodon.org') { return 'cdn.fosstodon.org'; }
  if (source === 'social.vivaldi.net') { return 'social-cdn.vivaldi.net'; }
  return '';
}
const MAX_BODY = 262144;
const DEADLINE_MS = 8000;
const PAGE_SIZE = 20;
const DISCUSSION_SIZE = 25;
const MEDIA_LIMIT = 4;
const ID = /^[1-9][0-9]{0,19}(?![\s\S])/;
const HANDLE = /^[A-Za-z0-9_.]{1,30}(?![\s\S])/;
const ACTOR = /^https:\/\/(?:www\.)?threads\.net\/ap\/users\/([A-Za-z0-9_.]{1,30})\/?(?![\s\S])/;
const OFFICIAL = /^https:\/\/(?:www\.)?threads\.(?:com|net)\/@([A-Za-z0-9_.]{1,30})\/post\/[A-Za-z0-9_-]{1,100}\/?(?![\s\S])/;
const CDN_PATH = /^(?:\/system)?\/(?:cache\/)?media_attachments\/files\/(?:[0-9]{3}\/){1,8}(original|small)\/[A-Za-z0-9_-]{1,100}\.([a-z0-9]{2,5})(?![\s\S])/;
const IMAGE_EXT = /^(?:jpg|jpeg|png|webp|gif|avif)$/;
const VIDEO_EXT = /^(?:mp4|webm|mov|m4v)$/;
const AUDIO_EXT = /^(?:mp3|ogg|oga|opus|wav|aac|m4a|flac)$/;
const INVALID = '联邦节点返回的数据格式不正确。';
const NETWORK = '无法连接联邦节点 mastodon.social，请检查网络后重试。';
const TIMEOUT = '联邦节点请求超时，请稍后重试。';

interface Account {
  id: string;
  username: string;
  acct: string;
  uri: string;
}

interface Attachment {
  type: string;
  url: string;
  preview_url: string;
  description: string;
}

interface Status {
  id: string;
  account: Account;
  visibility: string;
  reblog?: Object;
  url: string;
  uri: string;
  content: string;
  created_at: string;
  media_attachments: Attachment[];
  in_reply_to_id?: string;
}

interface Context {
  descendants: Status[];
}

interface Links {
  link?: string;
  Link?: string;
}

interface Reply {
  result: Object;
  link: string;
  error: string;
}

const ENTITIES = new Map<string, string>([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', ' '],
  ['hellip', '…'], ['ndash', '–'], ['mdash', '—'], ['rsquo', '’'], ['lsquo', '‘'], ['rdquo', '”'], ['ldquo', '“']
]);

function failedPage(error: string): PublicPostPage {
  return { posts: [], nextCursor: '', error: error };
}

function failedDiscussion(error: string): PublicDiscussion {
  return { posts: [], error: error };
}

function failedReply(error: string): Reply {
  return { result: '', link: '', error: error };
}

function numericId(value: string): boolean {
  return typeof value === 'string' && ID.test(value);
}

function record(value: Object): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function statusError(status: number): string {
  if (status === 404) { return '该联邦节点未找到此公开内容。'; }
  if (status === 429) { return '请求过于频繁，请稍后再试。'; }
  if (status === 401 || status === 403) { return '联邦节点未开放本次请求。'; }
  return '暂未取得联邦数据，请稍后重试。';
}

async function getJson(path: string, deadline: number, origin: string = `https://${DEFAULT_ORIGIN}`): Promise<Reply> {
  if (!FEDERATED_NODES.some((node: string) => origin === `https://${node}`)) { return failedReply(INVALID); }
  const remaining = Math.min(DEADLINE_MS, deadline - Date.now());
  if (remaining <= 0) { return failedReply(TIMEOUT); }
  let request: http.HttpRequest | undefined;
  let timer = -1;
  let timedOut = false;
  try {
    request = http.createHttp();
    const expired = new Promise<http.HttpResponse>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(TIMEOUT));
      }, remaining);
    });
    const response = await Promise.race([request.request(`${origin}${path}`, {
      method: http.RequestMethod.GET, header: { Accept: 'application/json' }, usingProxy: false,
      usingCache: false, expectDataType: http.HttpDataType.STRING, maxRedirects: 0, maxLimit: MAX_BODY,
      connectTimeout: Math.min(3000, remaining), readTimeout: remaining
    }), expired]);
    if (Date.now() >= deadline) { return failedReply(TIMEOUT); }
    if (response.responseCode !== 200) { return failedReply(statusError(response.responseCode)); }
    if (typeof response.result !== 'string' || response.result.length > MAX_BODY) { return failedReply(INVALID); }
    const headers = response.header as Links;
    const link = headers?.link ?? headers?.Link;
    try {
      const result = JSON.parse(response.result) as Object;
      return { result: result, link: typeof link === 'string' ? link : '', error: '' };
    } catch (_error) {
      return failedReply(INVALID);
    }
  } catch (_error) {
    return failedReply(timedOut || Date.now() >= deadline ? TIMEOUT : NETWORK);
  } finally {
    clearTimeout(timer);
    request?.destroy();
  }
}

function threadsActor(account: Account, handle: string): string {
  if (!record(account) || !numericId(account.id) || !HANDLE.test(handle) ||
    typeof account.username !== 'string' || account.username.toLowerCase() !== handle ||
    typeof account.acct !== 'string' || account.acct.toLowerCase() !== `${handle}@threads.net` ||
    typeof account.uri !== 'string') { return ''; }
  const match = ACTOR.exec(account.uri);
  if (!match || (match[1].toLowerCase() !== handle && !numericId(match[1]))) { return ''; }
  return account.uri.replace(/\/$/, '');
}

function plainText(html: string): string {
  if (typeof html !== 'string') { return ''; }
  return html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<\/?([a-z][a-z0-9:-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi, (_tag: string, tag: string) =>
      /^(?:br|p|li|div|blockquote|pre|hr)$/i.test(tag) ? '\n' : '')
    .replace(/&(#(?:x[0-9a-f]{1,6}|[0-9]{1,7})|[a-z][a-z0-9]{1,30});/gi, (entity: string, name: string) => {
      if (!name.startsWith('#')) { return ENTITIES.get(name.toLowerCase()) ?? entity; }
      const hex = name[1].toLowerCase() === 'x';
      const scalar = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return scalar > 0 && scalar <= 0x10ffff && !(scalar >= 0xd800 && scalar <= 0xdfff) ?
        String.fromCodePoint(scalar) : '\uFFFD';
    }).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
    .replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim().slice(0, 4000).replace(/[\uD800-\uDBFF]$/, '');
}

function mediaUrl(value: string, role: string, extensions: RegExp, source: string): string {
  if (typeof value !== 'string' || value.length > 260) { return ''; }
  const host = nodeCdnHost(source);
  const origin = `https://${host}`;
  if (!host || !value.startsWith(`${origin}/`)) { return ''; }
  const match = CDN_PATH.exec(value.slice(origin.length));
  return match && match[1] === role && extensions.test(match[2]) ? value : '';
}

function projectMedia(attachments: Attachment[], source: string): PublicMedia[] {
  const media: PublicMedia[] = [];
  if (!Array.isArray(attachments)) { return media; }
  for (const item of attachments.slice(0, MEDIA_LIMIT)) {
    if (!record(item)) { continue; }
    const kind = item.type === 'gifv' ? 'video' : item.type;
    if (kind !== 'image' && kind !== 'video' && kind !== 'audio') { continue; }
    const extensions = kind === 'image' ? IMAGE_EXT : kind === 'video' ? VIDEO_EXT : AUDIO_EXT;
    const url = mediaUrl(item.url, 'original', extensions, source);
    const preview = mediaUrl(item.preview_url, 'small', IMAGE_EXT, source);
    if (!url && !preview) { continue; }
    media.push({ kind: kind, url: url, preview: preview,
      description: plainText(item.description).slice(0, 400).replace(/[\uD800-\uDBFF]$/, '') });
  }
  return media;
}

function projectStatus(status: Status, expectedId: string = '', expectedActor: string = '', source: string = DEFAULT_ORIGIN): PublicPost | undefined {
  if (!record(status) || !numericId(status.id) || status.visibility !== 'public' || status.reblog != null ||
    !record(status.account) || typeof status.account.username !== 'string' ||
    typeof status.url !== 'string' || typeof status.uri !== 'string') { return undefined; }
  const handle = status.account.username.toLowerCase();
  const actor = threadsActor(status.account, handle);
  const permalink = OFFICIAL.exec(status.url);
  if (!actor || (expectedId !== '' && status.account.id !== expectedId) ||
    (expectedActor !== '' && actor !== expectedActor) || !permalink || permalink[1].toLowerCase() !== handle ||
    !status.uri.startsWith(`${actor}/post/`) || !numericId(status.uri.slice(actor.length + 6).replace(/\/$/, ''))) {
    return undefined;
  }
  const media = projectMedia(status.media_attachments, source);
  const first = media[0]?.kind;
  const mediaType = media.length > 1 ? 'CAROUSEL_ALBUM' : first === 'image' ? 'IMAGE' :
    first === 'video' ? 'VIDEO' : first === 'audio' ? 'AUDIO' : 'TEXT_POST';
  const date = status.created_at;
  const timestamp = typeof date === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z(?![\s\S])/.test(date) && Number.isFinite(Date.parse(date)) ? date : '';
  const post: PublicPost = { id: status.id, username: handle, text: plainText(status.content), permalink: status.url,
    timestamp: timestamp, mediaType: mediaType, media: media };
  if (source !== DEFAULT_ORIGIN) { post.source = source; }
  return post;
}

function older(id: string, cursor: string): boolean {
  return cursor === '' || id.length < cursor.length || (id.length === cursor.length && id < cursor);
}

function nextCursor(link: string, path: string, last: string, origin: string): string {
  if (link.length > 4096 || !numericId(last)) { return ''; }
  for (const part of link.split(',')) {
    const next = /^\s*<([^<>]+)>\s*;\s*rel="next"\s*(?![\s\S])/.exec(part);
    if (!next || !next[1].startsWith(`${origin}${path}?`)) { continue; }
    const query = next[1].slice(origin.length + path.length + 1);
    if (!/^(?:[A-Za-z_]+=[A-Za-z0-9_]+)(?:&[A-Za-z_]+=[A-Za-z0-9_]+)*(?![\s\S])/.test(query)) { continue; }
    const ids = query.split('&').filter((param: string) => param.startsWith('max_id='));
    if (ids.length === 1 && ids[0] === `max_id=${last}`) { return last; }
  }
  return '';
}

export interface NodePostPage {
  source: string;
  page: PublicPostPage;
}

function failedNodePage(source: string): NodePostPage {
  const page: PublicPostPage = { posts: [], nextCursor: '', error: '' };
  return { source: source, page: page };
}

export async function requestDirectThreadsPostsFromNode(query: string, cursor: string, source: string, limit: number = PAGE_SIZE): Promise<PublicPostPage> {
  const origin = nodeOrigin(source);
  if (!origin) { return failedPage(INVALID); }
  const handle = query.trim().replace(/^@/, '').toLowerCase();
  if (!HANDLE.test(handle) || (cursor !== '' && !numericId(cursor)) || !Number.isInteger(limit) || limit < 1 || limit > 20) {
    return failedPage('请输入完整的 Threads 用户名，不是昵称。');
  }
  const deadline = Date.now() + DEADLINE_MS;
  const lookup = await getJson(`/api/v1/accounts/lookup?acct=${encodeURIComponent(`${handle}@threads.net`)}`, deadline, origin);
  if (lookup.error !== '') { return failedPage(lookup.error); }
  const account = lookup.result as Account;
  const actor = threadsActor(account, handle);
  if (actor === '') { return failedPage(INVALID); }
  const path = `/api/v1/accounts/${account.id}/statuses`;
  const response = await getJson(`${path}?limit=${limit}&exclude_reblogs=true${cursor ? `&max_id=${cursor}` : ''}`, deadline, origin);
  if (response.error !== '') { return failedPage(response.error); }
  const statuses = response.result as Status[];
  if (!Array.isArray(statuses) || statuses.length > limit) { return failedPage(INVALID); }
  const posts: PublicPost[] = [];
  const seen = new Set<string>();
  for (const status of statuses) {
    const post = projectStatus(status, account.id, actor, source);
    if (!post || post.username !== handle || !older(post.id, cursor) || seen.has(post.id)) { continue; }
    seen.add(post.id);
    posts.push(post);
  }
  const last = statuses[statuses.length - 1]?.id;
  const page: PublicPostPage = { posts: posts, nextCursor: seen.has(last) ? nextCursor(response.link, path, last, origin) : '', error: '' };
  if (source !== DEFAULT_ORIGIN) { page.source = source; }
  return page;
}

export function federatedPostKey(post: PublicPost): string {
  const match = OFFICIAL.exec(post.permalink);
  if (!match) { return post.source ? `${post.source}:${post.id}` : post.id; }
  const handle = match[1].toLowerCase();
  const shortcode = /\/post\/([A-Za-z0-9_-]{1,100})/.exec(post.permalink)?.[1] ?? post.id;
  return `threads:@${handle}/post/${shortcode}`;
}

function decodeNodeCursor(cursor: string): Map<string, string> | undefined {
  const state = new Map<string, string>();
  if (!cursor) { for (const node of FEDERATED_NODES) { state.set(node, ''); } return state; }
  if (cursor.length > 512) { return undefined; }
  for (const part of cursor.split('|')) {
    const match = /^([a-z0-9.-]{1,80})=(![1-9][0-9]{0,19}|!|-|[1-9][0-9]{0,19})(?![\s\S])/.exec(part);
    if (!match || !FEDERATED_NODES.includes(match[1]) || state.has(match[1])) { return undefined; }
    state.set(match[1], match[2]);
  }
  if (state.size !== FEDERATED_NODES.length) { return undefined; }
  return state;
}

export function mergeDirectNodePages(pages: NodePostPage[], previousCursor: string, count: number = 60): PublicPostPage {
  const previous = decodeNodeCursor(previousCursor);
  if (!previous) { return failedPage(INVALID); }
  const rows = new Map<string, PublicPost>();
  const cursors = new Map<string, string>(previous);
  const failures: string[] = [];
  for (const item of pages) {
    if (!FEDERATED_NODES.includes(item.source)) { continue; }
    if (item.page.error) {
      failures.push(item.source);
      const oldCursor = previous.get(item.source) ?? '';
      cursors.set(item.source, `!${oldCursor.startsWith('!') ? oldCursor.slice(1) : oldCursor}`);
      continue;
    }
    cursors.set(item.source, item.page.nextCursor || '-');
    for (const post of item.page.posts) {
      if (post.source !== undefined && post.source !== item.source) { continue; }
      const key = federatedPostKey(post);
      const prior = rows.get(key);
      if (!prior || FEDERATED_NODES.indexOf(item.source) < FEDERATED_NODES.indexOf(prior.source ?? '')) { rows.set(key, post); }
    }
  }
  const unique = Array.from(rows.values());
  unique.sort((a: PublicPost, b: PublicPost) => {
    const ta = Date.parse(a.timestamp); const tb = Date.parse(b.timestamp);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) { return tb - ta; }
    if (Number.isFinite(ta) !== Number.isFinite(tb)) { return Number.isFinite(ta) ? -1 : 1; }
    return federatedPostKey(a).localeCompare(federatedPostKey(b));
  });
  const state: string[] = [];
  for (const node of FEDERATED_NODES) { state.push(`${node}=${cursors.get(node) ?? '-'}`); }
  return { posts: unique.slice(0, Math.max(1, Math.min(60, count))), nextCursor: state.join('|'),
    error: failures.length === FEDERATED_NODES.length ? '所有公开联邦节点暂不可用。' : failures.length > 0 ? '部分公开联邦节点暂不可用。' : '' };
}

export async function requestDirectThreadsPostsAll(query: string, cursor: string): Promise<PublicPostPage> {
  const handle = query.trim().replace(/^@/, '').toLowerCase();
  const states = decodeNodeCursor(cursor);
  if (!HANDLE.test(handle) || !states) { return failedPage('请输入完整用户名，或重试公开联邦请求。'); }
  const pages = await Promise.all(FEDERATED_NODES.map(async (node: string) => {
    const nodeCursor = states.get(node) ?? '-';
    if (nodeCursor === '-') { return failedNodePage(node); }
    const page = await requestDirectThreadsPostsFromNode(handle, nodeCursor.startsWith('!') ? nodeCursor.slice(1) : nodeCursor, node, 20);
    const nodePage: NodePostPage = { source: node, page: page };
    return nodePage;
  }));
  return mergeDirectNodePages(pages, cursor);
}

export async function requestDirectThreadsPosts(query: string, cursor: string): Promise<PublicPostPage> {
  return requestDirectThreadsPostsFromNode(query, cursor, DEFAULT_ORIGIN);
}

export async function requestDirectThreadsDiscussionFromNode(id: string, source: string): Promise<PublicDiscussion> {
  const origin = nodeOrigin(source);
  if (!numericId(id) || !origin) { return failedDiscussion('无法读取此帖子的公开讨论。'); }
  const deadline = Date.now() + DEADLINE_MS;
  const path = `/api/v1/statuses/${id}`;
  const root = await getJson(path, deadline, origin);
  if (root.error !== '') { return failedDiscussion(root.error); }
  const post = projectStatus(root.result as Status, '', '', source);
  if (!post || post.id !== id) { return failedDiscussion('无法验证此公开 Threads 帖子。'); }
  const response = await getJson(`${path}/context`, deadline, origin);
  if (response.error !== '') { return failedDiscussion(response.error); }
  const context = response.result as Context;
  if (!record(context) || !Array.isArray(context.descendants)) { return failedDiscussion(INVALID); }
  const posts: PublicPost[] = [];
  const seen = new Set<string>([id]);
  for (const status of context.descendants.slice(0, DISCUSSION_SIZE)) {
    if (status?.in_reply_to_id !== id) { continue; }
    const reply = projectStatus(status, '', '', source);
    if (!reply || seen.has(reply.id)) { continue; }
    seen.add(reply.id);
    posts.push(reply);
  }
  const discussion: PublicDiscussion = { posts: posts, error: '' };
  if (source !== DEFAULT_ORIGIN) { discussion.source = source; }
  return discussion;
}

export async function requestDirectThreadsDiscussion(id: string): Promise<PublicDiscussion> {
  return requestDirectThreadsDiscussionFromNode(id, DEFAULT_ORIGIN);
}
