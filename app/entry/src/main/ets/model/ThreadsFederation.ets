import { http } from '@kit.NetworkKit';
import type { PublicPost, PublicPostPage, PublicDiscussion, PublicMedia } from './ThreadsReader';

const ORIGIN = 'https://mastodon.social';
const MAX_BODY = 262144;
const DEADLINE_MS = 8000;
const PAGE_SIZE = 20;
const DISCUSSION_SIZE = 25;
const MEDIA_LIMIT = 4;
const ID = /^[1-9][0-9]{0,19}(?![\s\S])/;
const HANDLE = /^[A-Za-z0-9_.]{1,30}(?![\s\S])/;
const ACTOR = /^https:\/\/(?:www\.)?threads\.net\/ap\/users\/([A-Za-z0-9_.]{1,30})\/?(?![\s\S])/;
const OFFICIAL = /^https:\/\/(?:www\.)?threads\.(?:com|net)\/@([A-Za-z0-9_.]{1,30})\/post\/[A-Za-z0-9_-]{1,100}\/?(?![\s\S])/;
const CDN = /^https:\/\/files\.mastodon\.social\/(?:cache\/)?media_attachments\/files\/(?:[0-9]{3}\/){1,8}(original|small)\/[A-Za-z0-9_-]{1,100}\.([a-z0-9]{2,5})(?![\s\S])/;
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

async function getJson(path: string, deadline: number): Promise<Reply> {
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
    const response = await Promise.race([request.request(`${ORIGIN}${path}`, {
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

function mediaUrl(value: string, role: string, extensions: RegExp): string {
  if (typeof value !== 'string' || value.length > 260) { return ''; }
  const match = CDN.exec(value);
  return match && match[1] === role && extensions.test(match[2]) ? value : '';
}

function projectMedia(attachments: Attachment[]): PublicMedia[] {
  const media: PublicMedia[] = [];
  if (!Array.isArray(attachments)) { return media; }
  for (const item of attachments.slice(0, MEDIA_LIMIT)) {
    if (!record(item)) { continue; }
    const kind = item.type === 'gifv' ? 'video' : item.type;
    if (kind !== 'image' && kind !== 'video' && kind !== 'audio') { continue; }
    const extensions = kind === 'image' ? IMAGE_EXT : kind === 'video' ? VIDEO_EXT : AUDIO_EXT;
    const url = mediaUrl(item.url, 'original', extensions);
    const preview = mediaUrl(item.preview_url, 'small', IMAGE_EXT);
    if (!url && !preview) { continue; }
    media.push({ kind: kind, url: url, preview: preview,
      description: plainText(item.description).slice(0, 400).replace(/[\uD800-\uDBFF]$/, '') });
  }
  return media;
}

function projectStatus(status: Status, expectedId: string = '', expectedActor: string = ''): PublicPost | undefined {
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
  const media = projectMedia(status.media_attachments);
  const first = media[0]?.kind;
  const mediaType = media.length > 1 ? 'CAROUSEL_ALBUM' : first === 'image' ? 'IMAGE' :
    first === 'video' ? 'VIDEO' : first === 'audio' ? 'AUDIO' : 'TEXT_POST';
  const date = status.created_at;
  const timestamp = typeof date === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z(?![\s\S])/.test(date) && Number.isFinite(Date.parse(date)) ? date : '';
  return { id: status.id, username: handle, text: plainText(status.content), permalink: status.url,
    timestamp: timestamp, mediaType: mediaType, media: media };
}

function older(id: string, cursor: string): boolean {
  return cursor === '' || id.length < cursor.length || (id.length === cursor.length && id < cursor);
}

function nextCursor(link: string, path: string, last: string): string {
  if (link.length > 4096 || !numericId(last)) { return ''; }
  for (const part of link.split(',')) {
    const next = /^\s*<([^<>]+)>\s*;\s*rel="next"\s*(?![\s\S])/.exec(part);
    if (!next || !next[1].startsWith(`${ORIGIN}${path}?`)) { continue; }
    const query = next[1].slice(ORIGIN.length + path.length + 1);
    if (!/^(?:[A-Za-z_]+=[A-Za-z0-9_]+)(?:&[A-Za-z_]+=[A-Za-z0-9_]+)*(?![\s\S])/.test(query)) { continue; }
    const ids = query.split('&').filter((param: string) => param.startsWith('max_id='));
    if (ids.length === 1 && ids[0] === `max_id=${last}`) { return last; }
  }
  return '';
}

export async function requestDirectThreadsPosts(query: string, cursor: string): Promise<PublicPostPage> {
  const handle = query.trim().replace(/^@/, '').toLowerCase();
  if (!HANDLE.test(handle) || (cursor !== '' && !numericId(cursor))) {
    return failedPage('请输入完整的 Threads 用户名，不是昵称。');
  }
  const deadline = Date.now() + DEADLINE_MS;
  const lookup = await getJson(`/api/v1/accounts/lookup?acct=${encodeURIComponent(`${handle}@threads.net`)}`, deadline);
  if (lookup.error !== '') { return failedPage(lookup.error); }
  const account = lookup.result as Account;
  const actor = threadsActor(account, handle);
  if (actor === '') { return failedPage(INVALID); }
  const path = `/api/v1/accounts/${account.id}/statuses`;
  const response = await getJson(`${path}?limit=${PAGE_SIZE}&exclude_reblogs=true${cursor ? `&max_id=${cursor}` : ''}`, deadline);
  if (response.error !== '') { return failedPage(response.error); }
  const statuses = response.result as Status[];
  if (!Array.isArray(statuses) || statuses.length > PAGE_SIZE) { return failedPage(INVALID); }
  const posts: PublicPost[] = [];
  const seen = new Set<string>();
  for (const status of statuses) {
    const post = projectStatus(status, account.id, actor);
    if (!post || post.username !== handle || !older(post.id, cursor) || seen.has(post.id)) { continue; }
    seen.add(post.id);
    posts.push(post);
  }
  const last = statuses[statuses.length - 1]?.id;
  return { posts: posts, nextCursor: seen.has(last) ? nextCursor(response.link, path, last) : '', error: '' };
}

export async function requestDirectThreadsDiscussion(id: string): Promise<PublicDiscussion> {
  if (!numericId(id)) { return failedDiscussion('无法读取此帖子的公开讨论。'); }
  const deadline = Date.now() + DEADLINE_MS;
  const path = `/api/v1/statuses/${id}`;
  const root = await getJson(path, deadline);
  if (root.error !== '') { return failedDiscussion(root.error); }
  const post = projectStatus(root.result as Status);
  if (!post || post.id !== id) { return failedDiscussion('无法验证此公开 Threads 帖子。'); }
  const response = await getJson(`${path}/context`, deadline);
  if (response.error !== '') { return failedDiscussion(response.error); }
  const context = response.result as Context;
  if (!record(context) || !Array.isArray(context.descendants)) { return failedDiscussion(INVALID); }
  const posts: PublicPost[] = [];
  const seen = new Set<string>([id]);
  for (const status of context.descendants.slice(0, DISCUSSION_SIZE)) {
    if (status?.in_reply_to_id !== id) { continue; }
    const reply = projectStatus(status);
    if (!reply || seen.has(reply.id)) { continue; }
    seen.add(reply.id);
    posts.push(reply);
  }
  return { posts: posts, error: '' };
}
