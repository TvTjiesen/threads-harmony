import { readGraphJson } from './meta-client.mjs';

const LOOPBACK_PROXY = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/?$/;
const ACCESS_ERRORS = new Set(['unconfigured', 'unauthorized', 'permission', 'rate_limited', 'network']);

export function parseRelayArgs(args) {
  const options = { port: 18948, proxy: '', mode: 'serve' };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (seen.has(flag)) return null;
    seen.add(flag);
    if (flag === '--check-network' || flag === '--check-access') {
      if (options.mode !== 'serve') return null;
      options.mode = flag.slice(2);
    } else if (flag === '--port' || flag === '--proxy') {
      const value = args[++i] ?? '';
      if (flag === '--port') {
        if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 65535) return null;
        options.port = Number(value);
      } else {
        const match = LOOPBACK_PROXY.exec(value);
        if (!match || Number(match[1]) > 65535) return null;
        options.proxy = `http://127.0.0.1:${match[1]}`;
      }
    } else {
      return null;
    }
  }
  if (seen.has('--port') && options.mode !== 'serve') return null;
  return options;
}

export async function checkThreadsNetwork(fetchImpl = globalThis.fetch) {
  try {
    const signal = AbortSignal.timeout(8000);
    const response = await fetchImpl('https://graph.threads.com/me?fields=id,username', {
      method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit',
      redirect: 'error', referrerPolicy: 'no-referrer', signal,
    });
    if (response.status !== 400 && response.status !== 401) {
      await response.body?.cancel();
      return { reachable: false, code: 'unexpected_response', http: response.status };
    }
    const payload = await readGraphJson(response, signal);
    return payload?.error?.type === 'OAuthException' && payload.error.code === 190
      ? { reachable: true, http: response.status, code: 'authorization_required' }
      : { reachable: false, code: 'unexpected_response', http: response.status };
  } catch {
    return { reachable: false, code: 'network_or_invalid_response' };
  }
}

export async function checkThreadsAccess(client) {
  const run = async (name, request) => {
    try {
      const page = await request();
      return name === 'account' ? { name, ok: true } : { name, ok: true, count: page.posts.length };
    } catch (error) {
      return { name, ok: false, code: ACCESS_ERRORS.has(error?.code) ? error.code : 'upstream' };
    }
  };
  const account = await run('account', () => client.account());
  if (!account.ok) return [account];
  return [account,
    await run('keyword', () => client.search('Threads')),
    await run('profile', () => client.profilePosts('threads'))];
}
