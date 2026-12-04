import { webview } from '@kit.ArkWeb';

export const SESSION_LOGGED_IN_KEY = 'threadsSessionLoggedIn';
export const SESSION_USER_ID_KEY = 'threadsSessionUserId';
export const SESSION_USERNAME_KEY = 'threadsSessionUsername';
export const SESSION_DISPLAY_NAME_KEY = 'threadsSessionDisplayName';
export const SESSION_BIO_KEY = 'threadsSessionBio';
export const SESSION_FOLLOWER_COUNT_KEY = 'threadsSessionFollowerCount';

export interface ParsedCookieTokens {
  hasSession: boolean;
  userId: string;
  csrfHeader: string;
}

export interface ThreadsSessionSnapshot {
  loggedIn: boolean;
  userId: string;
  username: string;
  displayName: string;
  bio: string;
  followerCount: number;
}

type SessionClearHandler = () => void;

let nativeSessionClearHandler: SessionClearHandler | undefined;

export function registerThreadsSessionClearHandler(handler: SessionClearHandler): void {
  nativeSessionClearHandler = handler;
}

export function parseThreadsCookieHeader(rawCookie: string): ParsedCookieTokens {
  let hasSessionId = false;
  let userId = '';
  let csrfHeader = '';
  for (const part of rawCookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) { continue; }
    const name = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1).trim();
    if (name === 'ds_user_id' && /^[0-9]{1,30}$/.test(val)) { userId = val; }
    if (name === 'sessionid' && val.length >= 8) { hasSessionId = true; }
    if (name === 'csrftoken' && val.length >= 8) { csrfHeader = val; }
  }
  return { hasSession: hasSessionId && userId.length > 0, userId, csrfHeader };
}

export function readLiveThreadsCookie(): string {
  const origins: string[] = ['https://www.threads.com', 'https://threads.com', 'https://www.threads.net'];
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const origin of origins) {
    try {
      const cookie = webview.WebCookieManager.fetchCookieSync(origin);
      if (typeof cookie !== 'string' || cookie.length === 0) { continue; }
      for (const rawPart of cookie.split(';')) {
        const part = rawPart.trim();
        const eq = part.indexOf('=');
        if (eq <= 0) { continue; }
        const name = part.slice(0, eq).trim().toLowerCase();
        if (!name || seen.has(name)) { continue; }
        seen.add(name);
        merged.push(part);
      }
    } catch (_error) {
      // Ignore individual origin lookup failures.
    }
  }
  return merged.join('; ');
}

function currentThreadsSessionSnapshot(): ThreadsSessionSnapshot {
  return {
    loggedIn: AppStorage.get<boolean>(SESSION_LOGGED_IN_KEY) ?? false,
    userId: AppStorage.get<string>(SESSION_USER_ID_KEY) ?? '',
    username: AppStorage.get<string>(SESSION_USERNAME_KEY) ?? '',
    displayName: AppStorage.get<string>(SESSION_DISPLAY_NAME_KEY) ?? '',
    bio: AppStorage.get<string>(SESSION_BIO_KEY) ?? '',
    followerCount: AppStorage.get<number>(SESSION_FOLLOWER_COUNT_KEY) ?? 0
  };
}

export function syncThreadsSessionFromWebView(): ThreadsSessionSnapshot {
  const parsed = parseThreadsCookieHeader(readLiveThreadsCookie());
  AppStorage.setOrCreate(SESSION_LOGGED_IN_KEY, parsed.hasSession);
  AppStorage.setOrCreate(SESSION_USER_ID_KEY, parsed.hasSession ? parsed.userId : '');
  if (!parsed.hasSession) {
    AppStorage.setOrCreate(SESSION_USERNAME_KEY, '');
    AppStorage.setOrCreate(SESSION_DISPLAY_NAME_KEY, '');
    AppStorage.setOrCreate(SESSION_BIO_KEY, '');
    AppStorage.setOrCreate(SESSION_FOLLOWER_COUNT_KEY, 0);
  }
  return currentThreadsSessionSnapshot();
}

export function updateThreadsSessionProfile(username: string, displayName: string, bio: string,
  followerCount: number): void {
  AppStorage.setOrCreate(SESSION_USERNAME_KEY, username);
  AppStorage.setOrCreate(SESSION_DISPLAY_NAME_KEY, displayName);
  AppStorage.setOrCreate(SESSION_BIO_KEY, bio);
  AppStorage.setOrCreate(SESSION_FOLLOWER_COUNT_KEY, followerCount);
}

export function clearThreadsSession(): void {
  try {
    webview.WebCookieManager.clearAllCookiesSync();
  } catch (_error) {
    // Session state is cleared locally even if the WebCookieManager is unavailable.
  }
  nativeSessionClearHandler?.();
  AppStorage.setOrCreate(SESSION_LOGGED_IN_KEY, false);
  AppStorage.setOrCreate(SESSION_USER_ID_KEY, '');
  AppStorage.setOrCreate(SESSION_USERNAME_KEY, '');
  AppStorage.setOrCreate(SESSION_DISPLAY_NAME_KEY, '');
  AppStorage.setOrCreate(SESSION_BIO_KEY, '');
  AppStorage.setOrCreate(SESSION_FOLLOWER_COUNT_KEY, 0);
}
