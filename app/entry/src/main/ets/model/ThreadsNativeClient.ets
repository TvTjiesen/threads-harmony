import { http } from '@kit.NetworkKit';
import type { PublicMedia, PublicPost } from './ThreadsReader';
import { AccountFeedPagination, AccountFeedPost, AccountFeedVariant, OfficialAccountFeedPage,
  OfficialAccountProfilePage, OfficialPostPage, isOfficialMediaUrl } from './OfficialThreadsReader';
import { ParsedCookieTokens, parseThreadsCookieHeader, readLiveThreadsCookie,
  registerThreadsSessionClearHandler, updateThreadsSessionProfile } from './ThreadsSessionManager';

const THREADS_ORIGIN = 'https://www.threads.com';
const IG_APP_ID = '238260118697367';
const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const MAX_BODY = 524288;
const TIMEOUT_MS = 25000;
const TOKEN_TTL_MS = 20 * 60 * 1000;
const DOC_FEED_HOME = '29508963772104601';
const DOC_FEED_PAGINATION = '29904524279152900';
const DOC_PROFILE_PAGE = '41203256789273838';
const DOC_PROFILE_THREADS = '29091664617122586';
const DOC_POST_DOWNWARD = '29107227388904895';
const DOC_ACTIVITY_FEED = '28312166835125938';
const DOC_RECOMMENDED_USERS = '29472718622323157';
const DOC_SEARCH_RESULTS = '28768213336137323';
const DOC_PROFILE_REPLIES = '29152436651093921';
const DOC_FOLLOWERS = '30512194708369261';
const DOC_FOLLOWING = '29604839382478703';

export interface BootstrapTokens {
  lsd: string;
  fbDtsg: string;
  viewerUsername: string;
  viewerName: string;
}

export interface NativeRecommendedUser {
  userId: string;
  username: string;
  fullName: string;
  isVerified: boolean;
  followerCount: number;
  avatarUrl: string;
}

export interface NativeSearchPage {
  posts: AccountFeedPost[];
  users: NativeRecommendedUser[];
  error: string;
  loginRequired: boolean;
}

export interface NativeProfileSummary {
  userId: string;
  username: string;
  fullName: string;
  bio: string;
  followerCount: number;
  isVerified: boolean;
  isFollowing: boolean;
  error: string;
}

export type NativeActivityKind = 'like' | 'reply' | 'mention' | 'follow' | 'repost' | 'quote';

export interface NativeActivityItem {
  id: string;
  kind: NativeActivityKind;
  username: string;
  text: string;
  timestamp: string;
  postId: string;
  permalink: string;
}

export interface NativeActivityPage {
  items: NativeActivityItem[];
  error: string;
  loginRequired: boolean;
}

export interface NativeWriteResult {
  ok: boolean;
  id: string;
  error: string;
  loginRequired: boolean;
}

export interface NativeFollowListPage {
  users: NativeRecommendedUser[];
  nextCursor: string;
  hasMore: boolean;
  error: string;
  loginRequired: boolean;
}

export interface NativeUploadResult {
  ok: boolean;
  uploadId: string;
  error: string;
  loginRequired: boolean;
}

interface RawMediaCandidate {
  url?: string;
}

interface RawImageVersions {
  candidates?: RawMediaCandidate[];
}

interface RawVideoVersion {
  url?: string;
}

interface RawCarouselItem {
  image_versions2?: RawImageVersions;
  video_versions?: RawVideoVersion[];
  accessibility_caption?: string;
}

interface RawFollowEdge {
  node?: RawUser;
}

interface RawFollowConnection {
  edges?: RawFollowEdge[];
  users?: RawUser[];
  page_info?: RawPageInfo;
}

interface RawUser {
  pk?: string | number;
  id?: string | number;
  username?: string;
  full_name?: string;
  biography?: string;
  follower_count?: number;
  is_verified?: boolean;
  profile_pic_url?: string;
  friendship_status?: RawFriendshipStatus;
  followers?: RawFollowConnection;
  following?: RawFollowConnection;
}

interface RawFriendshipStatus {
  following?: boolean;
}

interface RawCaption {
  text?: string;
}

interface RawShareInfo {
  reposted_post?: RawPost;
}

interface RawTextPostInfo {
  direct_reply_count?: number;
  share_info?: RawShareInfo;
}

interface RawPost {
  pk?: string | number;
  id?: string | number;
  code?: string;
  taken_at?: number;
  caption?: RawCaption;
  user?: RawUser;
  like_count?: number;
  has_liked?: boolean;
  text_post_app_info?: RawTextPostInfo;
  image_versions2?: RawImageVersions;
  carousel_media?: RawCarouselItem[];
  video_versions?: RawVideoVersion[];
  accessibility_caption?: string;
}

interface RawThreadItem {
  post?: RawPost;
}

interface RawThreadNode {
  text_post_app_thread?: RawThreadContainer;
  thread_items?: RawThreadItem[];
}

interface RawThreadContainer {
  thread_items?: RawThreadItem[];
}

interface RawEdge {
  node?: RawThreadNode;
}

interface RawPageInfo {
  end_cursor?: string;
  has_next_page?: boolean;
}

interface RawFeedData {
  edges?: RawEdge[];
  page_info?: RawPageInfo;
  pagination_source?: string;
}

interface RawUserData {
  user?: RawUser;
}

interface RawPostDetailData {
  containing_thread?: RawThreadContainer;
  reply_threads?: RawThreadContainer[];
}

interface RawStoryArgs {
  profile_name?: string;
  text?: string;
  rich_text?: string;
  timestamp?: number;
  media_id?: string;
  destination?: string;
}

interface RawStoryNode {
  pk?: string | number;
  id?: string | number;
  story_type?: number;
  type_name?: string;
  args?: RawStoryArgs;
  user?: RawUser;
  text?: string;
  timestamp?: number;
}

interface RawStoryEdge {
  node?: RawStoryNode;
}

interface RawActivityContainer {
  edges?: RawStoryEdge[];
  new_stories?: RawStoryNode[];
  old_stories?: RawStoryNode[];
  stories?: RawStoryNode[];
}

interface RawGraphqlBody {
  data?: RawGraphqlData;
  status?: string;
  message?: string;
  require_login?: boolean;
  media?: RawPost;
  friendship_status?: RawFriendshipStatus;
  upload_id?: string;
}

interface RawGraphqlData {
  feedData?: RawFeedData;
  mediaData?: RawFeedData;
  user?: RawUser;
  userData?: RawUserData;
  data?: RawPostDetailData;
  stories?: RawStoryNode[];
  new_stories?: RawStoryNode[];
  old_stories?: RawStoryNode[];
  activity_feed?: RawActivityContainer;
  viewer?: RawActivityContainer;
}

interface RawHttpReply {
  status: number;
  body: string;
}

let cachedLsd: string = '';
let cachedFbDtsg: string = '';
let cachedUserId: string = '';
let cachedAtMs: number = 0;

export function resetNativeTokenCache(): void {
  cachedLsd = '';
  cachedFbDtsg = '';
  cachedUserId = '';
  cachedAtMs = 0;
}

registerThreadsSessionClearHandler((): void => {
  resetNativeTokenCache();
});

export function extractBootstrapTokens(html: string): BootstrapTokens {
  const lsdMatch = /"LSD",\s*\[\],\s*\{"token":"([^"]{4,120})"\}/.exec(html) ??
    /"lsd"\s*:\s*"([^"]{4,120})"/.exec(html);
  const dtsgMatch = /"DTSGInit(?:ial)?Data",\s*(?:\[\],\s*)?\{"token":"([^"]{6,240})"/.exec(html) ??
    /"dtsg"\s*:\s*\{"token"\s*:\s*"([^"]{6,240})"/.exec(html);
  const userMatch = /"viewer"\s*:\s*\{[^{}]{0,400}"username"\s*:\s*"([A-Za-z0-9_.]{1,30})"/.exec(html);
  const nameMatch = /"viewer"\s*:\s*\{[^{}]{0,400}"full_name"\s*:\s*"([^"\\]{1,80})"/.exec(html);
  return {
    lsd: lsdMatch ? lsdMatch[1] : '',
    fbDtsg: dtsgMatch ? dtsgMatch[1] : '',
    viewerUsername: userMatch ? userMatch[1] : '',
    viewerName: nameMatch ? nameMatch[1] : ''
  };
}

function asId(value: string | number | undefined): string {
  if (typeof value === 'string') { return value.trim(); }
  if (typeof value === 'number' && Number.isFinite(value)) { return String(Math.trunc(value)); }
  return '';
}

function isoFromEpoch(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) { return ''; }
  const millis = seconds > 1e12 ? seconds : seconds * 1000;
  try { return new Date(millis).toISOString(); } catch (_error) { return ''; }
}

function extractPostMedia(raw: RawPost): PublicMedia[] {
  const out: PublicMedia[] = [];
  if (Array.isArray(raw.carousel_media) && raw.carousel_media.length > 0) {
    for (const item of raw.carousel_media.slice(0, 4)) {
      const videoUrl = item.video_versions?.[0]?.url ?? '';
      const imgUrl = item.image_versions2?.candidates?.[0]?.url ?? '';
      if (videoUrl && isOfficialMediaUrl(videoUrl)) {
        out.push({ kind: 'video', url: videoUrl, preview: isOfficialMediaUrl(imgUrl) ? imgUrl : '',
          description: (item.accessibility_caption ?? '').slice(0, 320) });
      } else if (imgUrl && isOfficialMediaUrl(imgUrl)) {
        out.push({ kind: 'image', url: imgUrl, preview: imgUrl,
          description: (item.accessibility_caption ?? '').slice(0, 320) });
      }
    }
    return out;
  }
  const videoUrl = raw.video_versions?.[0]?.url ?? '';
  const imgUrl = raw.image_versions2?.candidates?.[0]?.url ?? '';
  if (videoUrl && isOfficialMediaUrl(videoUrl)) {
    out.push({ kind: 'video', url: videoUrl, preview: isOfficialMediaUrl(imgUrl) ? imgUrl : '',
      description: (raw.accessibility_caption ?? '').slice(0, 320) });
  } else if (imgUrl && isOfficialMediaUrl(imgUrl)) {
    out.push({ kind: 'image', url: imgUrl, preview: imgUrl,
      description: (raw.accessibility_caption ?? '').slice(0, 320) });
  }
  return out;
}

function projectRawPost(raw: RawPost | undefined, repostedBy: string = ''): AccountFeedPost | undefined {
  if (!raw) { return undefined; }
  const reposted = raw.text_post_app_info?.share_info?.reposted_post;
  if (reposted && reposted.user?.username && !repostedBy) {
    return projectRawPost(reposted, raw.user?.username ?? '');
  }
  const username = (raw.user?.username ?? '').trim();
  const id = asId(raw.pk) || asId(raw.id);
  const code = (raw.code ?? '').trim();
  if (!username || !id) { return undefined; }
  const permalink = code ? `${THREADS_ORIGIN}/@${username}/post/${code}` : `${THREADS_ORIGIN}/@${username}/post/${id}`;
  const media = extractPostMedia(raw);
  const post: AccountFeedPost = {
    id: id,
    username: username,
    text: (raw.caption?.text ?? '').slice(0, 4000),
    permalink: permalink,
    timestamp: isoFromEpoch(raw.taken_at),
    mediaType: media.length > 1 ? 'CAROUSEL_ALBUM' : media.length === 1 ? media[0].kind.toUpperCase() : 'TEXT_POST',
    source: 'threads-account-web'
  };
  if (media.length > 0) { post.media = media; }
  if (repostedBy) { post.repostedBy = repostedBy; }
  const userId = asId(raw.user?.pk) || asId(raw.user?.id);
  if (userId) { post.userId = userId; }
  if (typeof raw.like_count === 'number' && Number.isFinite(raw.like_count)) { post.likeCount = Math.max(0, Math.trunc(raw.like_count)); }
  const replyCount = raw.text_post_app_info?.direct_reply_count;
  if (typeof replyCount === 'number' && Number.isFinite(replyCount)) { post.replyCount = Math.max(0, Math.trunc(replyCount)); }
  if (typeof raw.has_liked === 'boolean') { post.hasLiked = raw.has_liked; }
  if (typeof raw.user?.is_verified === 'boolean') { post.isVerified = raw.user.is_verified; }
  if (raw.user?.profile_pic_url && isOfficialMediaUrl(raw.user.profile_pic_url)) { post.avatarUrl = raw.user.profile_pic_url; }
  return post;
}

function parseGraphqlBody(rawJson: string): RawGraphqlBody | undefined {
  const cleaned = rawJson.trim().replace(/^for\s*\(\s*;\s*;\s*\)\s*;/, '');
  const firstLine = cleaned.split(/\r?\n/)[0] ?? cleaned;
  try { return JSON.parse(firstLine) as RawGraphqlBody; }
  catch (_error) {
    try { return JSON.parse(cleaned) as RawGraphqlBody; }
    catch (_inner) { return undefined; }
  }
}

export function projectNativeFeedJson(rawJson: string): OfficialAccountFeedPage {
  const parsed = parseGraphqlBody(rawJson);
  if (!parsed) {
    return { posts: [], nextCursor: '', paginationSource: '', pagination: 'end', error: '响应格式异常，请稍后重试。' };
  }
  if (parsed.require_login) {
    return { posts: [], nextCursor: '', paginationSource: '', pagination: 'login_required', error: '账号会话已过期，请重新登录。' };
  }
  const feed = parsed.data?.feedData;
  const edges = feed?.edges ?? [];
  const posts: AccountFeedPost[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const items = edge.node?.text_post_app_thread?.thread_items ?? edge.node?.thread_items ?? [];
    for (const item of items) {
      const projected = projectRawPost(item.post);
      if (projected && !seen.has(projected.id)) {
        seen.add(projected.id);
        posts.push(projected);
      }
    }
  }
  const hasNext = feed?.page_info?.has_next_page === true;
  const nextCursor = hasNext && typeof feed?.page_info?.end_cursor === 'string' ? feed.page_info.end_cursor : '';
  const pagination: AccountFeedPagination = nextCursor.length > 0 ? 'has_more' : 'end';
  return {
    posts: posts,
    nextCursor: nextCursor,
    paginationSource: typeof feed?.pagination_source === 'string' ? feed.pagination_source : '',
    pagination: pagination,
    error: ''
  };
}

function projectRawRecommendedUser(raw: RawUser | undefined): NativeRecommendedUser | undefined {
  const userId = asId(raw?.pk) || asId(raw?.id);
  const username = (raw?.username ?? '').trim();
  if (!userId || !/^[A-Za-z0-9_.]{1,30}$/.test(username)) { return undefined; }
  const avatar = raw?.profile_pic_url ?? '';
  return { userId, username, fullName: (raw?.full_name ?? '').trim(), isVerified: raw?.is_verified === true,
    followerCount: typeof raw?.follower_count === 'number' && Number.isFinite(raw.follower_count) ? Math.max(0, Math.trunc(raw.follower_count)) : 0,
    avatarUrl: avatar && isOfficialMediaUrl(avatar) ? avatar : '' };
}

export function projectNativeRecommendedUsersJson(rawJson: string): NativeRecommendedUser[] {
  const parsed = parseGraphqlBody(rawJson);
  if (!parsed || parsed.require_login) { return []; }
  const users: NativeRecommendedUser[] = [];
  const seen = new Set<string>();
  const add = (raw: RawUser | undefined): void => {
    const user = projectRawRecommendedUser(raw);
    if (user && !seen.has(user.userId)) { seen.add(user.userId); users.push(user); }
  };
  const visit = (value: Object | undefined | null): void => {
    if (value === null || value === undefined || typeof value !== 'object') { return; }
    if (Array.isArray(value)) {
      const list: Object[] = value as Object[];
      for (const item of list) { visit(item); }
      return;
    }
    const row: Record<string, Object> = value as Record<string, Object>;
    const rawUser: RawUser = value as RawUser;
    if (typeof rawUser.username === 'string') { add(rawUser); }
    for (const key of Object.keys(row)) { visit(row[key]); }
  };
  visit(parsed.data);
  return users.slice(0, 50);
}

function resolveFollowConnection(parsed: RawGraphqlBody): RawFollowConnection | undefined {
  const candidates: Array<RawUser | undefined> = [parsed.data?.user, parsed.data?.userData?.user];
  for (const candidate of candidates) {
    if (!candidate) { continue; }
    if (candidate.followers) { return candidate.followers; }
    if (candidate.following) { return candidate.following; }
  }
  return undefined;
}

function findFirstPageInfo(value: Object | undefined | null): RawPageInfo | undefined {
  if (value === null || value === undefined || typeof value !== 'object') { return undefined; }
  if (Array.isArray(value)) {
    const list: Object[] = value as Object[];
    for (const item of list) {
      const found = findFirstPageInfo(item);
      if (found) { return found; }
    }
    return undefined;
  }
  const row: Record<string, Object> = value as Record<string, Object>;
  const rawPageInfo: RawPageInfo = value as RawPageInfo;
  if (typeof rawPageInfo.end_cursor === 'string' || typeof rawPageInfo.has_next_page === 'boolean') {
    return rawPageInfo;
  }
  for (const key of Object.keys(row)) {
    const found = findFirstPageInfo(row[key]);
    if (found) { return found; }
  }
  return undefined;
}

export function projectNativeFollowListJson(rawJson: string): NativeFollowListPage {
  const parsed = parseGraphqlBody(rawJson);
  if (!parsed) {
    return { users: [], nextCursor: '', hasMore: false, error: '响应格式异常，请稍后重试。', loginRequired: false };
  }
  if (parsed.require_login) {
    return { users: [], nextCursor: '', hasMore: false, error: '请先登录 Threads 账号以查看关注列表。', loginRequired: true };
  }
  const users: NativeRecommendedUser[] = [];
  const seen = new Set<string>();
  const add = (raw: RawUser | undefined): void => {
    const user = projectRawRecommendedUser(raw);
    if (user && !seen.has(user.userId)) { seen.add(user.userId); users.push(user); }
  };
  let endCursor = '';
  let hasMore = false;
  const connection = resolveFollowConnection(parsed);
  if (connection) {
    for (const edge of connection.edges ?? []) { add(edge.node); }
    for (const user of connection.users ?? []) { add(user); }
    if (typeof connection.page_info?.end_cursor === 'string') { endCursor = connection.page_info.end_cursor; }
    if (connection.page_info?.has_next_page === true) { hasMore = true; }
  } else {
    const visit = (value: Object | undefined | null): void => {
      if (value === null || value === undefined || typeof value !== 'object') { return; }
      if (Array.isArray(value)) {
        const list: Object[] = value as Object[];
        for (const item of list) { visit(item); }
        return;
      }
      const row: Record<string, Object> = value as Record<string, Object>;
      const rawUser: RawUser = value as RawUser;
      if (typeof rawUser.username === 'string') { add(rawUser); }
      for (const key of Object.keys(row)) { visit(row[key]); }
    };
    visit(parsed.data);
    const foundPageInfo = findFirstPageInfo(parsed.data);
    if (foundPageInfo) {
      if (typeof foundPageInfo.end_cursor === 'string') { endCursor = foundPageInfo.end_cursor; }
      if (foundPageInfo.has_next_page === true) { hasMore = true; }
    }
  }
  return { users: users.slice(0, 100), nextCursor: hasMore ? endCursor : '', hasMore: hasMore, error: '', loginRequired: false };
}

export function projectNativeSearchJson(rawJson: string): NativeSearchPage {
  const parsed = parseGraphqlBody(rawJson);
  if (!parsed) { return { posts: [], users: [], error: '搜索响应格式异常，请稍后重试。', loginRequired: false }; }
  if (parsed.require_login) { return { posts: [], users: [], error: '请先登录 Threads 账号以查看实时搜索结果。', loginRequired: true }; }
  const posts: AccountFeedPost[] = [];
  const users: NativeRecommendedUser[] = [];
  const seenPosts = new Set<string>();
  const seenUsers = new Set<string>();
  const visit = (value: Object | undefined | null): void => {
    if (value === null || value === undefined || typeof value !== 'object') { return; }
    if (Array.isArray(value)) {
      const list: Object[] = value as Object[];
      for (const item of list) { visit(item); }
      return;
    }
    const row: Record<string, Object> = value as Record<string, Object>;
    const rawPost: RawPost = value as RawPost;
    const rawUser: RawUser = value as RawUser;
    if (rawPost.pk !== undefined && rawPost.user) {
      const post = projectRawPost(rawPost);
      if (post && !seenPosts.has(post.id)) { seenPosts.add(post.id); posts.push(post); }
    } else if (typeof rawUser.username === 'string') {
      const user = projectRawRecommendedUser(rawUser);
      if (user && !seenUsers.has(user.userId)) { seenUsers.add(user.userId); users.push(user); }
    }
    for (const key of Object.keys(row)) { visit(row[key]); }
  };
  visit(parsed.data);
  return { posts: posts.slice(0, 50), users: users.slice(0, 50), error: '', loginRequired: false };
}

export function projectNativeProfileJson(rawJson: string): NativeProfileSummary {
  const parsed = parseGraphqlBody(rawJson);
  const user = parsed?.data?.user ?? parsed?.data?.userData?.user;
  if (!user) {
    return { userId: '', username: '', fullName: '', bio: '', followerCount: 0, isVerified: false, isFollowing: false,
      error: parsed?.require_login ? '请先登录 Threads 账号。' : '暂未获取到用户资料。' };
  }
  return {
    userId: asId(user.pk) || asId(user.id),
    username: (user.username ?? '').trim(),
    fullName: (user.full_name ?? '').trim(),
    bio: (user.biography ?? '').trim(),
    followerCount: typeof user.follower_count === 'number' && Number.isFinite(user.follower_count) ? Math.max(0, Math.trunc(user.follower_count)) : 0,
    isVerified: user.is_verified === true,
    isFollowing: user.friendship_status?.following === true,
    error: ''
  };
}

export function projectNativeProfilePostsJson(rawJson: string): OfficialAccountProfilePage {
  const parsed = parseGraphqlBody(rawJson);
  if (!parsed) {
    return { posts: [], nextCursor: '', pagination: 'end', error: '响应格式异常，请稍后重试。' };
  }
  if (parsed.require_login) {
    return { posts: [], nextCursor: '', pagination: 'login_required', error: '账号会话已过期，请重新登录。' };
  }
  const media = parsed.data?.mediaData;
  const edges = media?.edges ?? [];
  const posts: AccountFeedPost[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const items = edge.node?.thread_items ?? edge.node?.text_post_app_thread?.thread_items ?? [];
    for (const item of items) {
      const projected = projectRawPost(item.post);
      if (projected && !seen.has(projected.id)) {
        seen.add(projected.id);
        posts.push(projected);
      }
    }
  }
  const hasNext = media?.page_info?.has_next_page === true;
  const nextCursor = hasNext && typeof media?.page_info?.end_cursor === 'string' ? media.page_info.end_cursor : '';
  return { posts: posts, nextCursor: nextCursor, pagination: nextCursor.length > 0 ? 'has_more' : 'end', error: '' };
}

function classifyActivityKind(node: RawStoryNode, text: string): NativeActivityKind {
  const typeName = (node.type_name ?? '').toLowerCase();
  const lowered = text.toLowerCase();
  if (typeName.includes('follow') || lowered.includes('followed') || text.includes('关注')) { return 'follow'; }
  if (typeName.includes('mention') || lowered.includes('mentioned') || text.includes('提及')) { return 'mention'; }
  if (typeName.includes('quote') || lowered.includes('quoted') || text.includes('引用')) { return 'quote'; }
  if (typeName.includes('repost') || lowered.includes('reposted') || text.includes('转发')) { return 'repost'; }
  if (typeName.includes('reply') || lowered.includes('replied') || text.includes('回复')) { return 'reply'; }
  return 'like';
}

export function projectNativeActivityJson(rawJson: string): NativeActivityPage {
  const parsed = parseGraphqlBody(rawJson);
  if (!parsed) {
    return { items: [], error: '暂未取得互动通知，请稍后重试。', loginRequired: false };
  }
  if (parsed.require_login) {
    return { items: [], error: '请先登录 Threads 账号以查看互动通知。', loginRequired: true };
  }
  const rawNodes: RawStoryNode[] = [];
  const addNodes = (list: RawStoryNode[] | undefined): void => {
    if (Array.isArray(list)) {
      for (const item of list) { rawNodes.push(item); }
    }
  };
  addNodes(parsed.data?.new_stories);
  addNodes(parsed.data?.old_stories);
  addNodes(parsed.data?.stories);
  addNodes(parsed.data?.activity_feed?.new_stories);
  addNodes(parsed.data?.activity_feed?.old_stories);
  addNodes(parsed.data?.activity_feed?.stories);
  for (const edge of parsed.data?.activity_feed?.edges ?? []) {
    if (edge.node) { rawNodes.push(edge.node); }
  }
  for (const edge of parsed.data?.viewer?.edges ?? []) {
    if (edge.node) { rawNodes.push(edge.node); }
  }
  const items: NativeActivityItem[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < rawNodes.length; index += 1) {
    const node = rawNodes[index];
    const username = (node.args?.profile_name ?? node.user?.username ?? '').trim();
    const text = (node.args?.text ?? node.args?.rich_text ?? node.text ?? '').trim();
    if (!username && !text) { continue; }
    const id = asId(node.pk) || asId(node.id) || `act-${index}`;
    if (seen.has(id)) { continue; }
    seen.add(id);
    const postId = (node.args?.media_id ?? '').trim();
    items.push({
      id: id,
      kind: classifyActivityKind(node, text),
      username: username || 'threads',
      text: text || '与你产生了新的互动',
      timestamp: isoFromEpoch(node.args?.timestamp ?? node.timestamp),
      postId: postId,
      permalink: postId && username ? `${THREADS_ORIGIN}/@${username}/post/${postId}` : ''
    });
  }
  return { items: items.slice(0, 60), error: '', loginRequired: false };
}

export function projectNativeThreadDetailJson(rawJson: string): OfficialPostPage {
  const parsed = parseGraphqlBody(rawJson);
  if (!parsed) {
    return { replies: [], pagination: 'unverified', error: '未能解析串文详情。' };
  }
  if (parsed.require_login) {
    return { replies: [], pagination: 'login_required', error: '请先登录 Threads 账号以查看完整回复。' };
  }
  const detail = parsed.data?.data;
  const rootItems = detail?.containing_thread?.thread_items ?? [];
  const rootPost = rootItems.length > 0 ? projectRawPost(rootItems[0].post) : undefined;
  const replies: PublicPost[] = [];
  const seen = new Set<string>(rootPost ? [rootPost.id] : []);
  for (let i = 1; i < rootItems.length; i += 1) {
    const projected = projectRawPost(rootItems[i].post);
    if (projected && !seen.has(projected.id)) { seen.add(projected.id); replies.push(projected); }
  }
  for (const thread of detail?.reply_threads ?? []) {
    for (const item of thread.thread_items ?? []) {
      const projected = projectRawPost(item.post);
      if (projected && !seen.has(projected.id)) { seen.add(projected.id); replies.push(projected); }
    }
  }
  return { post: rootPost, replies: replies.slice(0, 40), pagination: 'end', error: '' };
}

async function sendHttp(url: string, method: http.RequestMethod, headers: Record<string, string>,
  body: string = ''): Promise<RawHttpReply> {
  if (!url.startsWith(`${THREADS_ORIGIN}/`)) { return { status: 0, body: '' }; }
  const request = http.createHttp();
  let timer = -1;
  try {
    const expired = new Promise<http.HttpResponse>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
    });
    const options: http.HttpRequestOptions = {
      method: method,
      header: headers,
      usingProxy: true,
      usingCache: false,
      expectDataType: http.HttpDataType.STRING,
      maxRedirects: 2,
      maxLimit: MAX_BODY,
      connectTimeout: 8000,
      readTimeout: TIMEOUT_MS
    };
    if (method === http.RequestMethod.POST) { options.extraData = body; }
    const response = await Promise.race([request.request(url, options), expired]);
    const text = typeof response.result === 'string' ? response.result : '';
    return { status: response.responseCode, body: text };
  } catch (_error) {
    return { status: 0, body: '' };
  } finally {
    clearTimeout(timer);
    request.destroy();
  }
}

async function sendBinaryHttp(url: string, headers: Record<string, string>, payload: ArrayBuffer): Promise<RawHttpReply> {
  if (!url.startsWith(`${THREADS_ORIGIN}/`)) { return { status: 0, body: '' }; }
  const request = http.createHttp();
  let timer = -1;
  try {
    const expired = new Promise<http.HttpResponse>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
    });
    const options: http.HttpRequestOptions = {
      method: http.RequestMethod.POST,
      header: headers,
      usingProxy: true,
      usingCache: false,
      expectDataType: http.HttpDataType.STRING,
      maxRedirects: 2,
      maxLimit: MAX_BODY,
      connectTimeout: 8000,
      readTimeout: TIMEOUT_MS,
      extraData: payload
    };
    const response = await Promise.race([request.request(url, options), expired]);
    const text = typeof response.result === 'string' ? response.result : '';
    return { status: response.responseCode, body: text };
  } catch (_error) {
    return { status: 0, body: '' };
  } finally {
    clearTimeout(timer);
    request.destroy();
  }
}

interface RuploadParamsInput {
  media_type: string;
  upload_id: string;
  xsharing_user_ids: string;
  image_compression: string;
  retry_context: string;
}

export async function uploadNativePhotoBytes(bytes: ArrayBuffer, mimeType: string = 'image/jpeg'): Promise<NativeUploadResult> {
  const cookie = readLiveThreadsCookie();
  const parsed = parseThreadsCookieHeader(cookie);
  if (!parsed.hasSession) {
    return { ok: false, uploadId: '', error: '请先登录 Threads 账号后再上传图片。', loginRequired: true };
  }
  const byteLength = bytes.byteLength;
  if (byteLength < 1 || byteLength > 15 * 1024 * 1024) {
    return { ok: false, uploadId: '', error: '图片大小需在 1 字节至 15 MB 之间。', loginRequired: false };
  }
  const uploadId = String(Date.now());
  const params: RuploadParamsInput = {
    media_type: '1',
    upload_id: uploadId,
    xsharing_user_ids: '[]',
    image_compression: '{"lib_name":"moz","lib_version":"3.1.m","quality":"87"}',
    retry_context: '{"num_reupload":0,"num_step_auto_retry":0,"num_step_manual_retry":0}'
  };
  const headers: Record<string, string> = {
    'Cookie': cookie,
    'User-Agent': BROWSER_UA,
    'Content-Type': mimeType,
    'Accept': '*/*',
    'Origin': THREADS_ORIGIN,
    'Referer': `${THREADS_ORIGIN}/`,
    'X-IG-App-ID': IG_APP_ID,
    'X-Entity-Name': `fb_uploader_${uploadId}`,
    'X-Entity-Type': mimeType,
    'X-Entity-Length': String(byteLength),
    'Offset': '0',
    'X-Instagram-Rupload-Params': JSON.stringify(params)
  };
  const reply = await sendBinaryHttp(`${THREADS_ORIGIN}/rupload_igphoto/fb_uploader_${uploadId}`, headers, bytes);
  if (reply.status === 401 || reply.status === 403) {
    return { ok: false, uploadId: '', error: '登录会话已失效，请重新登录后重试。', loginRequired: true };
  }
  if (reply.status !== 200 || !reply.body) {
    return { ok: false, uploadId: '', error: '图片上传未能完成，请检查网络后重试。', loginRequired: false };
  }
  const responseBody = parseGraphqlBody(reply.body);
  const returnedId = typeof responseBody?.upload_id === 'string' ? responseBody.upload_id : '';
  const confirmed = responseBody?.status === 'ok' || returnedId.length > 0;
  if (!confirmed) {
    return { ok: false, uploadId: '', error: responseBody?.message || '图片上传未返回成功状态。', loginRequired: false };
  }
  return { ok: true, uploadId: returnedId.length > 0 ? returnedId : uploadId, error: '', loginRequired: false };
}

function encodeForm(pairs: string[][]): string {
  const parts: string[] = [];
  for (const pair of pairs) {
    parts.push(`${encodeURIComponent(pair[0])}=${encodeURIComponent(pair[1])}`);
  }
  return parts.join('&');
}

async function ensureAuthTokens(cookie: string, parsed: ParsedCookieTokens): Promise<boolean> {
  const now = Date.now();
  if (cachedLsd && cachedFbDtsg && cachedUserId === parsed.userId && (now - cachedAtMs) < TOKEN_TTL_MS) {
    return true;
  }
  const reply = await sendHttp(`${THREADS_ORIGIN}/`, http.RequestMethod.GET, {
    'Cookie': cookie,
    'User-Agent': BROWSER_UA,
    'Accept': 'text/html,application/xhtml+xml',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
  });
  if (reply.status !== 200 || !reply.body) { return false; }
  const tokens = extractBootstrapTokens(reply.body);
  if (!tokens.lsd && !tokens.fbDtsg) { return false; }
  cachedLsd = tokens.lsd;
  cachedFbDtsg = tokens.fbDtsg;
  cachedUserId = parsed.userId;
  cachedAtMs = now;
  if (tokens.viewerUsername) {
    updateThreadsSessionProfile(tokens.viewerUsername, tokens.viewerName || tokens.viewerUsername, '', 0);
  }
  return true;
}

async function postGraphql(path: string, friendlyName: string, docId: string,
  variablesJson: string): Promise<RawHttpReply> {
  const cookie = readLiveThreadsCookie();
  const parsed = parseThreadsCookieHeader(cookie);
  if (!parsed.hasSession) { return { status: 401, body: '' }; }
  await ensureAuthTokens(cookie, parsed);
  const headers: Record<string, string> = {
    'Cookie': cookie,
    'User-Agent': BROWSER_UA,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Accept': '*/*',
    'Origin': THREADS_ORIGIN,
    'Referer': `${THREADS_ORIGIN}/`,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'X-ASBD-ID': '129477',
    'X-IG-App-ID': IG_APP_ID,
    'X-FB-Friendly-Name': friendlyName
  };
  if (parsed.csrfHeader) { headers['X-CSRFToken'] = parsed.csrfHeader; }
  if (cachedLsd) { headers['X-FB-LSD'] = cachedLsd; }
  const pairs: string[][] = [
    ['doc_id', docId],
    ['fb_api_req_friendly_name', friendlyName],
    ['variables', variablesJson]
  ];
  if (cachedLsd) { pairs.push(['lsd', cachedLsd]); }
  if (cachedFbDtsg) { pairs.push(['fb_dtsg', cachedFbDtsg]); }
  return sendHttp(`${THREADS_ORIGIN}${path}`, http.RequestMethod.POST, headers, encodeForm(pairs));
}

export async function ensureNativeSessionProfile(): Promise<NativeProfileSummary> {
  const cookie = readLiveThreadsCookie();
  const parsed = parseThreadsCookieHeader(cookie);
  if (!parsed.hasSession) {
    return { userId: '', username: '', fullName: '', bio: '', followerCount: 0, isVerified: false, isFollowing: false, error: '尚未登录' };
  }
  const summary = await fetchNativeAuthorProfile(parsed.userId);
  if (!summary.error && summary.username) {
    updateThreadsSessionProfile(summary.username, summary.fullName || summary.username, summary.bio, summary.followerCount);
  }
  return summary;
}

interface FeedDataInput {
  variant: AccountFeedVariant;
  reason: string;
  pagination_source?: string;
}

interface FeedVarsInput {
  after?: string;
  first?: number;
  data: FeedDataInput;
}

interface ProfileVarsInput {
  userID: string;
  after?: string;
  first?: number;
}

interface ProfileRepliesVarsInput {
  userID: string;
  after?: string;
  first?: number;
}

interface FollowVarsInput {
  userID: string;
  after?: string;
  first?: number;
}

interface SearchVarsInput {
  query: string;
  count: number;
}

interface ProfileRepliesQueryInput {
  user: ProfileRepliesVarsInput;
}

interface RecommendedVarsInput {
  surface: string;
}

interface PostVarsInput {
  postID: string;
}

interface ActivityVarsInput {
  first: number;
}

export interface CarouselChildMetadataInput {
  upload_id: string;
}

interface TextPostAppInfoInput {
  reply_control: number | string;
  reply_id?: string;
  reply_to_post_id?: string;
  quoted_post_id?: string;
}

export async function fetchNativeAccountFeed(variant: AccountFeedVariant, cursor: string = '',
  paginationSource: string = ''): Promise<OfficialAccountFeedPage> {
  const isNext = cursor.length > 0;
  const friendlyName = isNext ? 'BarcelonaFeedPaginationDirectQuery' : 'BarcelonaFeedDirectQuery';
  const docId = isNext ? DOC_FEED_PAGINATION : DOC_FEED_HOME;
  const nextVars: FeedVarsInput = {
    after: cursor,
    first: 10,
    data: { variant: variant, reason: 'pagination', pagination_source: paginationSource || variant }
  };
  const firstVars: FeedVarsInput = {
    data: { variant: variant, reason: 'cold_start_fetch' }
  };
  const variables = JSON.stringify(isNext ? nextVars : firstVars);
  const reply = await postGraphql('/graphql/query', friendlyName, docId, variables);
  if (reply.status === 401 || reply.status === 403) {
    return { posts: [], nextCursor: '', paginationSource: '', pagination: 'login_required', error: '请先登录 Threads 账号。' };
  }
  if (reply.status !== 200 || !reply.body) {
    return { posts: [], nextCursor: '', paginationSource: '', pagination: 'end', error: '直连 Threads 账号流暂不可用，请检查网络或代理设置。' };
  }
  return projectNativeFeedJson(reply.body);
}

export async function fetchNativeAuthorProfile(userId: string): Promise<NativeProfileSummary> {
  if (!/^[0-9]{1,30}$/.test(userId.trim())) {
    return { userId: '', username: '', fullName: '', bio: '', followerCount: 0, isVerified: false, isFollowing: false, error: '无效用户 ID' };
  }
  const vars: ProfileVarsInput = { userID: userId.trim() };
  const reply = await postGraphql('/graphql/query', 'BarcelonaProfilePageDirectQuery', DOC_PROFILE_PAGE,
    JSON.stringify(vars));
  if (reply.status !== 200 || !reply.body) {
    return { userId: userId, username: '', fullName: '', bio: '', followerCount: 0, isVerified: false, isFollowing: false, error: '无法读取用户资料。' };
  }
  return projectNativeProfileJson(reply.body);
}

export async function fetchNativeRecommendedUsers(): Promise<NativeRecommendedUser[]> {
  const vars: RecommendedVarsInput = { surface: 'discover' };
  const reply = await postGraphql('/graphql/query', 'BarcelonaSearchRecommendedUsersQuery', DOC_RECOMMENDED_USERS, JSON.stringify(vars));
  return reply.status === 200 && reply.body ? projectNativeRecommendedUsersJson(reply.body) : [];
}

async function fetchNativeFollowList(userId: string, cursor: string, followers: boolean): Promise<NativeFollowListPage> {
  const cleanId = userId.trim();
  if (!/^[0-9]{1,30}$/.test(cleanId)) {
    return { users: [], nextCursor: '', hasMore: false, error: '无效用户 ID', loginRequired: false };
  }
  const friendlyName = followers ? 'BarcelonaFriendshipsFollowersTabQuery' : 'BarcelonaFriendshipsFollowingTabQuery';
  const docId = followers ? DOC_FOLLOWERS : DOC_FOLLOWING;
  const vars: FollowVarsInput = cursor ? { userID: cleanId, after: cursor, first: 20 } : { userID: cleanId, first: 20 };
  const reply = await postGraphql('/graphql/query', friendlyName, docId, JSON.stringify(vars));
  if (reply.status === 401 || reply.status === 403) {
    return { users: [], nextCursor: '', hasMore: false, error: '请先登录 Threads 账号。', loginRequired: true };
  }
  if (reply.status !== 200 || !reply.body) {
    return { users: [], nextCursor: '', hasMore: false, error: '无法读取关注列表。', loginRequired: false };
  }
  return projectNativeFollowListJson(reply.body);
}

export async function fetchNativeFollowers(userId: string, cursor: string = ''): Promise<NativeFollowListPage> {
  return fetchNativeFollowList(userId, cursor, true);
}

export async function fetchNativeFollowing(userId: string, cursor: string = ''): Promise<NativeFollowListPage> {
  return fetchNativeFollowList(userId, cursor, false);
}

export async function fetchNativeSearchResults(query: string): Promise<NativeSearchPage> {
  const cleanQuery = query.trim().slice(0, 120);
  if (!cleanQuery) { return { posts: [], users: [], error: '', loginRequired: false }; }
  const parsedCookie = parseThreadsCookieHeader(readLiveThreadsCookie());
  if (!parsedCookie.hasSession) { return { posts: [], users: [], error: '请登录 Threads 账号后搜索实时内容。', loginRequired: true }; }
  const vars: SearchVarsInput = { query: cleanQuery, count: 20 };
  const reply = await postGraphql('/graphql/query', 'BarcelonaSearchResultsQuery', DOC_SEARCH_RESULTS, JSON.stringify(vars));
  if (reply.status === 401 || reply.status === 403) { return { posts: [], users: [], error: '请先登录 Threads 账号以查看实时搜索结果。', loginRequired: true }; }
  if (reply.status !== 200 || !reply.body) { return { posts: [], users: [], error: 'Threads 实时搜索暂不可用。', loginRequired: false }; }
  return projectNativeSearchJson(reply.body);
}

export async function fetchNativeProfileReplies(userId: string, cursor: string = ''): Promise<OfficialAccountProfilePage> {
  const cleanId = userId.trim();
  if (!/^[0-9]{1,30}$/.test(cleanId)) { return { posts: [], nextCursor: '', pagination: 'end', error: '无效用户 ID' }; }
  const vars: ProfileRepliesVarsInput = cursor ? { userID: cleanId, after: cursor, first: 15 } : { userID: cleanId, first: 15 };
  const reply = await postGraphql('/graphql/query', 'BarcelonaProfileRepliesTabDirectQuery', DOC_PROFILE_REPLIES, JSON.stringify(vars));
  if (reply.status === 401 || reply.status === 403) { return { posts: [], nextCursor: '', pagination: 'login_required', error: '请先登录 Threads 账号。' }; }
  if (reply.status !== 200 || !reply.body) { return { posts: [], nextCursor: '', pagination: 'end', error: '无法读取作者回复列表。' }; }
  return projectNativeProfilePostsJson(reply.body);
}

export async function fetchNativeAuthorPosts(userId: string, cursor: string = ''): Promise<OfficialAccountProfilePage> {
  if (!/^[0-9]{1,30}$/.test(userId.trim())) {
    return { posts: [], nextCursor: '', pagination: 'end', error: '无效用户 ID' };
  }
  const vars: ProfileVarsInput = cursor ?
    { userID: userId.trim(), after: cursor, first: 15 } :
    { userID: userId.trim(), first: 15 };
  const reply = await postGraphql('/graphql/query', 'BarcelonaProfileThreadsTabRefetchableDirectQuery',
    DOC_PROFILE_THREADS, JSON.stringify(vars));
  if (reply.status === 401 || reply.status === 403) {
    return { posts: [], nextCursor: '', pagination: 'login_required', error: '请先登录 Threads 账号。' };
  }
  if (reply.status !== 200 || !reply.body) {
    return { posts: [], nextCursor: '', pagination: 'end', error: '无法读取作者帖子列表。' };
  }
  return projectNativeProfilePostsJson(reply.body);
}

export async function fetchNativeThreadDetail(postId: string): Promise<OfficialPostPage> {
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(postId.trim())) {
    return { replies: [], pagination: 'unverified', error: '无效帖子编号。' };
  }
  const vars: PostVarsInput = { postID: postId.trim() };
  const reply = await postGraphql('/api/graphql', 'BarcelonaPostPageDownwardQuery', DOC_POST_DOWNWARD,
    JSON.stringify(vars));
  if (reply.status === 401 || reply.status === 403) {
    return { replies: [], pagination: 'login_required', error: '请先登录 Threads 账号。' };
  }
  if (reply.status !== 200 || !reply.body) {
    return { replies: [], pagination: 'unverified', error: '暂未取得该串文回复。' };
  }
  return projectNativeThreadDetailJson(reply.body);
}

export async function fetchNativeActivityFeed(first: number = 25): Promise<NativeActivityPage> {
  const vars: ActivityVarsInput = { first: first };
  const reply = await postGraphql('/api/graphql', 'BarcelonaActivityFeedV2StoryListContainerQuery',
    DOC_ACTIVITY_FEED, JSON.stringify(vars));
  if (reply.status === 401 || reply.status === 403) {
    return { items: [], error: '请先登录 Threads 账号以查看互动通知。', loginRequired: true };
  }
  if (reply.status !== 200 || !reply.body) {
    return { items: [], error: '互动通知暂不可用，请稍后重试。', loginRequired: false };
  }
  return projectNativeActivityJson(reply.body);
}

async function postRestMutation(path: string, formPairs: string[][]): Promise<NativeWriteResult> {
  const cookie = readLiveThreadsCookie();
  const parsed = parseThreadsCookieHeader(cookie);
  if (!parsed.hasSession) {
    return { ok: false, id: '', error: '请先登录 Threads 账号后再执行此操作。', loginRequired: true };
  }
  const tokensOk = await ensureAuthTokens(cookie, parsed);
  if (!tokensOk && !parsed.csrfHeader) {
    return { ok: false, id: '', error: '账号令牌尚未就绪，请打开官方网页确认登录后重试。', loginRequired: true };
  }
  const headers: Record<string, string> = {
    'Cookie': cookie,
    'User-Agent': BROWSER_UA,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Accept': '*/*',
    'Origin': THREADS_ORIGIN,
    'Referer': `${THREADS_ORIGIN}/`,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'X-ASBD-ID': '129477',
    'X-IG-App-ID': IG_APP_ID,
    'X-Requested-With': 'XMLHttpRequest'
  };
  if (parsed.csrfHeader) { headers['X-CSRFToken'] = parsed.csrfHeader; }
  if (cachedLsd) { headers['X-FB-LSD'] = cachedLsd; }
  const pairs: string[][] = formPairs.slice();
  if (cachedFbDtsg) { pairs.push(['fb_dtsg', cachedFbDtsg]); }
  if (cachedLsd) { pairs.push(['lsd', cachedLsd]); }
  const reply = await sendHttp(`${THREADS_ORIGIN}${path}`, http.RequestMethod.POST, headers, encodeForm(pairs));
  if (reply.status === 401 || reply.status === 403) {
    return { ok: false, id: '', error: '登录会话已失效或被限制，请重新登录后重试。', loginRequired: true };
  }
  if (reply.status !== 200 || !reply.body) {
    return { ok: false, id: '', error: '操作未能同步到 Threads，请检查网络后重试。', loginRequired: false };
  }
  const parsedBody = parseGraphqlBody(reply.body);
  if (parsedBody?.require_login) {
    return { ok: false, id: '', error: '请重新登录 Threads 账号。', loginRequired: true };
  }
  const createdId = asId(parsedBody?.media?.pk) || asId(parsedBody?.media?.id);
  const succeeded = parsedBody?.status === 'ok' || parsedBody?.friendship_status !== undefined || createdId.length > 0;
  if (!succeeded) {
    return { ok: false, id: '', error: parsedBody?.message || 'Threads 未确认本次操作，已自动回滚。', loginRequired: false };
  }
  return { ok: true, id: createdId, error: '', loginRequired: false };
}

export async function mutateNativeLike(postId: string, like: boolean): Promise<NativeWriteResult> {
  const cleanId = postId.trim();
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(cleanId)) {
    return { ok: false, id: '', error: '无效帖子编号。', loginRequired: false };
  }
  const action = like ? 'like' : 'unlike';
  return postRestMutation(`/api/v1/media/${encodeURIComponent(cleanId)}/${action}/`, []);
}

export async function mutateNativeFollow(userId: string, follow: boolean): Promise<NativeWriteResult> {
  const cleanId = userId.trim();
  if (!/^[0-9]{1,30}$/.test(cleanId)) {
    return { ok: false, id: '', error: '无效用户编号。', loginRequired: false };
  }
  const action = follow ? 'create' : 'destroy';
  return postRestMutation(`/api/v1/friendships/${action}/${encodeURIComponent(cleanId)}/`, [['user_id', cleanId]]);
}

export async function mutateNativeRepost(postId: string, repost: boolean): Promise<NativeWriteResult> {
  const cleanId = postId.trim();
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(cleanId)) {
    return { ok: false, id: '', error: '无效帖子编号。', loginRequired: false };
  }
  const path: string = repost ? '/api/v1/repost/create_repost/' : '/api/v1/repost/delete_text_app_repost/';
  return postRestMutation(path, [['media_id', cleanId]]);
}

export async function mutateNativePublishTextPost(caption: string, replyToPostId: string = ''): Promise<NativeWriteResult> {
  const trimmed = caption.trim();
  if (trimmed.length === 0 || trimmed.length > 500) {
    return { ok: false, id: '', error: '正文长度需在 1 至 500 字之间。', loginRequired: false };
  }
  const infoObj: TextPostAppInfoInput = replyToPostId.trim().length > 0 ?
    { reply_control: 0, reply_id: replyToPostId.trim() } :
    { reply_control: 0 };
  const textInfo = JSON.stringify(infoObj);
  return postRestMutation('/api/v1/media/configure_text_only_post/', [
    ['caption', trimmed],
    ['publish_mode', 'text_post'],
    ['text_post_app_info', textInfo]
  ]);
}

export async function mutateNativePublishPhotoPost(caption: string, uploadId: string, replyToPostId: string = '',
  quotedPostId: string = ''): Promise<NativeWriteResult> {
  const trimmed = caption.trim();
  if (trimmed.length > 500) {
    return { ok: false, id: '', error: '正文长度需在 0 至 500 字之间。', loginRequired: false };
  }
  const cleanUploadId = uploadId.trim();
  if (!/^[0-9]{1,30}$/.test(cleanUploadId)) {
    return { ok: false, id: '', error: '无效的图片上传编号。', loginRequired: false };
  }
  const infoObj: TextPostAppInfoInput = { reply_control: 0 };
  if (replyToPostId.trim().length > 0) { infoObj.reply_id = replyToPostId.trim(); }
  if (quotedPostId.trim().length > 0) { infoObj.quoted_post_id = quotedPostId.trim(); }
  return postRestMutation('/api/v1/media/configure_to_threads/', [
    ['upload_id', cleanUploadId],
    ['caption', trimmed],
    ['publish_mode', 'text_post'],
    ['text_post_app_info', JSON.stringify(infoObj)]
  ]);
}

export async function mutateNativePublishCarouselPost(caption: string, uploadIds: string[],
  replyToPostId: string = '', quotedPostId: string = ''): Promise<NativeWriteResult> {
  if (uploadIds.length < 2 || uploadIds.length > 10) {
    return { ok: false, id: '', error: '轮播帖子需包含 2 至 10 张图片。', loginRequired: false };
  }
  const children: CarouselChildMetadataInput[] = [];
  for (const rawUploadId of uploadIds) {
    const cleanUploadId = rawUploadId.trim();
    if (!/^\d+$/.test(cleanUploadId)) {
      return { ok: false, id: '', error: '无效的图片上传编号，请重新上传图片。', loginRequired: false };
    }
    const child: CarouselChildMetadataInput = { upload_id: cleanUploadId };
    children.push(child);
  }
  const trimmed = caption.trim();
  if (trimmed.length > 500) {
    return { ok: false, id: '', error: '正文长度需在 0 至 500 字之间。', loginRequired: false };
  }
  const infoObj: TextPostAppInfoInput = { reply_control: 'everyone' };
  if (replyToPostId.trim().length > 0) { infoObj.reply_to_post_id = replyToPostId.trim(); }
  if (quotedPostId.trim().length > 0) { infoObj.quoted_post_id = quotedPostId.trim(); }
  const formPairs: string[][] = [
    ['client_sidecar_id', String(Date.now())],
    ['children_metadata', JSON.stringify(children)],
    ['caption', trimmed],
    ['publish_mode', 'text_post'],
    ['text_post_app_info', JSON.stringify(infoObj)]
  ];
  return postRestMutation('/api/v1/media/configure_to_threads_sidecar/', formPairs);
}

export async function mutateNativeDeletePost(postId: string): Promise<NativeWriteResult> {
  const cleanId = postId.trim();
  if (!/^\d+$/.test(cleanId)) {
    return { ok: false, id: '', error: '无效帖子编号，仅支持纯数字帖子编号。', loginRequired: false };
  }
  return postRestMutation('/api/v1/media/' + cleanId + '/delete/', [
    ['media_id', cleanId],
    ['media_type', 'TEXT_POST']
  ]);
}

export async function mutateNativeQuotePost(caption: string, quotedPostId: string): Promise<NativeWriteResult> {
  const trimmed = caption.trim();
  if (trimmed.length === 0 || trimmed.length > 500) {
    return { ok: false, id: '', error: '引用正文长度需在 1 至 500 字之间。', loginRequired: false };
  }
  const cleanQuotedId = quotedPostId.trim();
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(cleanQuotedId)) {
    return { ok: false, id: '', error: '无效的引用帖子编号。', loginRequired: false };
  }
  const infoObj: TextPostAppInfoInput = { reply_control: 0, quoted_post_id: cleanQuotedId };
  return postRestMutation('/api/v1/media/configure_text_only_post/', [
    ['caption', trimmed],
    ['publish_mode', 'text_post'],
    ['text_post_app_info', JSON.stringify(infoObj)]
  ]);
}

export async function mutateNativePublishThread(parts: string[]): Promise<NativeWriteResult> {
  const validParts: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.length > 0) { validParts.push(trimmed); }
  }
  if (validParts.length === 0 || validParts.length > 6) {
    return { ok: false, id: '', error: '串文需包含 1 至 6 段有效正文。', loginRequired: false };
  }
  let lastId = '';
  let rootId = '';
  for (let i = 0; i < validParts.length; i += 1) {
    const res = await mutateNativePublishTextPost(validParts[i], lastId);
    if (!res.ok) { return res; }
    lastId = res.id;
    if (i === 0) { rootId = res.id; }
  }
  return { ok: true, id: rootId || lastId, error: '', loginRequired: false };
}
