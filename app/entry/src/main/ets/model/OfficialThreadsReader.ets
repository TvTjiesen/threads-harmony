import { http } from '@kit.NetworkKit';
import type { PublicMedia, PublicPost } from './ThreadsReader';

const ORIGIN = 'http://127.0.0.1:18951';
const MAX_BODY = 262144;
const TIMEOUT_MS = 60000;
const HANDLE = /^[A-Za-z0-9_.]{1,30}(?![\s\S])/;
const ID = /^[A-Za-z0-9_-]{1,120}(?![\s\S])/;
const OFFICIAL_LINK = /^https:\/\/(?:www\.)?threads\.(?:com|net)\/@([A-Za-z0-9_.]{1,30})\/post\/([A-Za-z0-9_-]{1,100})\/?(?![\s\S])/;
const OFFICIAL_MEDIA_URL = /^https:\/\/([a-z0-9-]+\.)*(?:cdninstagram\.com|fbcdn\.net)\/[^\s\0]{1,1960}$/i;

export function isOfficialMediaUrl(url: string): boolean {
  return typeof url === 'string' && url.length >= 12 && url.length <= 2048 && OFFICIAL_MEDIA_URL.test(url);
}

export function officialMediaSource(url: string): string {
  return isOfficialMediaUrl(url) ? `${ORIGIN}/v1/official/media?url=${encodeURIComponent(url)}` : '';
}

function readOfficialMedia(items?: PublicMedia[]): PublicMedia[] {
  const result: PublicMedia[] = [];
  if (!Array.isArray(items)) { return result; }
  for (const item of items.slice(0, 4)) {
    if (!item || (item.kind !== 'image' && item.kind !== 'video') || !isOfficialMediaUrl(item.url)) { continue; }
    result.push({
      kind: item.kind,
      url: item.url,
      preview: typeof item.preview === 'string' && isOfficialMediaUrl(item.preview) ? item.preview : '',
      description: typeof item.description === 'string' ? item.description.slice(0, 320) : ''
    });
  }
  return result;
}

export type OfficialPagination = 'unverified' | 'login_required' | 'end';

export interface OfficialProfilePage {
  posts: PublicPost[];
  pagination: OfficialPagination;
  error: string;
}

export interface OfficialPostPage {
  post?: PublicPost;
  replies: PublicPost[];
  pagination: OfficialPagination;
  error: string;
}

interface PublicPayload {
  source?: string;
  scope?: string;
  posts?: PublicPost[];
  post?: PublicPost;
  replies?: PublicPost[];
  nextCursor?: string;
  pagination?: string;
  error?: string;
}

interface TransportResponse {
  value?: PublicPayload;
  status: number;
}

function handleOf(value: string): string {
  const handle = value.trim().replace(/^@/, '');
  return HANDLE.test(handle) ? handle : '';
}

function validPost(row: PublicPost, expectedUsername: string): boolean {
  if (row === null || typeof row !== 'object' || row.source !== 'threads-public-web' ||
    typeof row.id !== 'string' || !ID.test(row.id) ||
    typeof row.username !== 'string' || !HANDLE.test(row.username) || row.username.toLowerCase() !== expectedUsername.toLowerCase() ||
    typeof row.text !== 'string' || typeof row.timestamp !== 'string' || typeof row.mediaType !== 'string' ||
    typeof row.permalink !== 'string') { return false; }
  const link = OFFICIAL_LINK.exec(row.permalink);
  return link !== null && link[1].toLowerCase() === row.username.toLowerCase();
}

function projected(row: PublicPost): PublicPost {
  const media = readOfficialMedia(row.media);
  const out: PublicPost = { id: row.id, username: row.username, text: row.text.slice(0, 4000), permalink: row.permalink,
    timestamp: row.timestamp.slice(0, 40), mediaType: row.mediaType.slice(0, 24), source: 'threads-public-web' };
  if (media.length > 0) { out.media = media; }
  return out;
}

function pagination(value: string | undefined): OfficialPagination {
  return value === 'login_required' || value === 'end' ? value : 'unverified';
}

function errorText(code: string | undefined, status: number): string {
  const value = status === 429 ? 'rate_limited' : code;
  if (value === 'login_required' || status === 401) { return '此公开页面需要正常登录后才能继续查看。'; }
  if (status === 403) { return '开发中转拒绝了本次请求。'; }
  if (value === 'rate_limited') { return '请求过于频繁，请稍后再试。'; }
  if (value === 'timeout' || status === 504) { return '官方公开页面请求超时。'; }
  if (value === 'network') { return '无法连接官方公开页面中转。'; }
  if (value === 'unavailable' || status === 503) { return '官方公开页面中转暂不可用。'; }
  if (value === 'invalid_input' || status === 400) { return '用户名或帖子编号无效。'; }
  return '暂未取得官方公开内容，请稍后重试。';
}

async function get(path: string): Promise<TransportResponse> {
  const request = http.createHttp();
  let timer = -1;
  try {
    const expired = new Promise<http.HttpResponse>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
    });
    const response = await Promise.race([request.request(`${ORIGIN}${path}`, {
      method: http.RequestMethod.GET, header: { Accept: 'application/json', 'Cache-Control': 'no-store' },
      usingProxy: false, usingCache: false, expectDataType: http.HttpDataType.STRING,
      maxRedirects: 0, maxLimit: MAX_BODY, connectTimeout: 3000, readTimeout: TIMEOUT_MS
    }), expired]);
    if (typeof response.result !== 'string' || response.result.length > MAX_BODY) { return { status: response.responseCode }; }
    try { return { value: JSON.parse(response.result) as PublicPayload, status: response.responseCode }; }
    catch (_error) { return { status: response.responseCode }; }
  } catch (_error) { return { status: 0 }; }
  finally { clearTimeout(timer); request.destroy(); }
}

export async function requestOfficialProfile(input: string): Promise<OfficialProfilePage> {
  const username = handleOf(input);
  if (!username) { return { posts: [], pagination: 'unverified', error: '请输入完整的 Threads 用户名。' }; }
  const response = await get(`/v1/official/profile?username=${encodeURIComponent(username)}`);
  const value = response.value;
  if (response.status !== 200 || !value || value.source !== 'threads-public-web' || value.scope !== 'profile' ||
    value.error !== '' || value.nextCursor !== '' || !Array.isArray(value.posts)) {
    return { posts: [], pagination: 'unverified', error: errorText(value?.error, response.status) };
  }
  const posts: PublicPost[] = [];
  const seen = new Set<string>();
  for (const item of value.posts.slice(0, 25)) {
    if (validPost(item, username) && !seen.has(item.id)) { seen.add(item.id); posts.push(projected(item)); }
  }
  return { posts, pagination: pagination(value.pagination), error: '' };
}

export async function requestOfficialPost(input: string, code: string): Promise<OfficialPostPage> {
  const username = handleOf(input);
  if (!username || typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,100}(?![\s\S])/.test(code)) {
    return { replies: [], pagination: 'unverified', error: '帖子链接或用户名无效。' };
  }
  const response = await get(`/v1/official/post?username=${encodeURIComponent(username)}&code=${encodeURIComponent(code)}`);
  const value = response.value;
  const rootLink = value?.post && typeof value.post.permalink === 'string' ? OFFICIAL_LINK.exec(value.post.permalink) : null;
  if (response.status !== 200 || !value || value.source !== 'threads-public-web' || value.scope !== 'post' ||
    value.error !== '' || value.nextCursor !== '' || !value.post || !validPost(value.post, username) ||
    !rootLink || rootLink[2] !== code || !Array.isArray(value.replies)) {
    return { replies: [], pagination: 'unverified', error: errorText(value?.error, response.status) };
  }
  const replies: PublicPost[] = [];
  const seen = new Set<string>([value.post.id]);
  for (const item of value.replies.slice(0, 25)) {
    if (validPost(item, item?.username ?? '') && !seen.has(item.id)) { seen.add(item.id); replies.push(projected(item)); }
  }
  return { post: projected(value.post), replies, pagination: pagination(value.pagination), error: '' };
}
