import type { PublicPost, PublicPostPage } from './ThreadsReader';
import { federatedCursorHasMore, federatedPostKey } from './ThreadsFederation';

export const MAX_FEDERATED_AUTHORS = 6;
export interface AuthorCursor {
  author: string;
  cursor: string;
  finished: boolean;
}
export interface AuthorPage {
  author: string;
  page: PublicPostPage;
}
export interface FederatedBatch {
  posts: PublicPost[];
  cursors: AuthorCursor[];
  failedAuthors: string[];
  partialAuthors: string[];
}

export function normalizeFederatedAuthor(input: string): string {
  const value = input.trim().replace(/^@/, '').toLowerCase();
  return /^[a-z0-9_.]{1,30}(?![\s\S])/.test(value) ? value : '';
}

export function decodeFederatedAuthors(raw: string): string[] {
  if (raw.length > 1024) { return []; }
  try {
    const items = JSON.parse(raw) as string[];
    if (!Array.isArray(items)) { return []; }
    const result: string[] = [];
    for (const item of items) {
      if (typeof item !== 'string') { continue; }
      const author = normalizeFederatedAuthor(item);
      if (author && !result.includes(author)) { result.push(author); }
      if (result.length >= MAX_FEDERATED_AUTHORS) { break; }
    }
    return result;
  } catch (_error) { return []; }
}

export function mergeFederatedBatch(prior: PublicPost[], previous: AuthorCursor[], pages: AuthorPage[],
  refresh: boolean = false): FederatedBatch {
  const byPost = new Map<string, PublicPost>();
  const cursors = new Map<string, AuthorCursor>();
  const failedAuthors: string[] = [];
  const partialAuthors: string[] = [];
  const refreshed = new Set<string>();
  if (refresh) {
    for (const entry of pages) {
      if (!entry.page.error) { refreshed.add(entry.author); }
    }
  }
  for (const item of prior) {
    const key = federatedPostKey(item);
    if (!refreshed.has(item.username.toLowerCase())) { byPost.set(key, item); }
  }
  for (const state of previous) { cursors.set(state.author, state); }
  for (const entry of pages) {
    const old = cursors.get(entry.author);
    if (entry.page.error && entry.page.posts.length === 0) {
      failedAuthors.push(entry.author);
      if (!old) { cursors.set(entry.author, { author: entry.author, cursor: '', finished: false }); }
      continue;
    }
    if (entry.page.error) { partialAuthors.push(entry.author); }
    for (const item of entry.page.posts) {
      if (item.username.toLowerCase() === entry.author) {
        byPost.set(federatedPostKey(item), item);
      }
    }
      const next = entry.page.nextCursor;
    cursors.set(entry.author, { author: entry.author, cursor: next,
      finished: !federatedCursorHasMore(next) || (!refresh && next === old?.cursor) });
  }
  const posts = Array.from(byPost.values());
  posts.sort((left: PublicPost, right: PublicPost): number =>
    right.timestamp.localeCompare(left.timestamp) || right.id.length - left.id.length || right.id.localeCompare(left.id));
  return { posts: posts.slice(0, 120), cursors: Array.from(cursors.values()), failedAuthors: failedAuthors,
    partialAuthors: partialAuthors };
}
