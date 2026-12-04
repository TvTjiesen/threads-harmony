import * as http from 'node:http';
import { pathToFileURL } from 'node:url';
import { startDevRelay } from './dev-relay.mjs';
import { createFederatedClient } from './federated-client.mjs';
import { parseRelayArgs } from './relay-check.mjs';

const HOST = '127.0.0.1';
const PORT = 18950;
const direct = import.meta.main ?? (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url);

export function startFederatedRelay({ client = createFederatedClient(), port = PORT, ...options } = {}) {
  return startDevRelay({ ...options, client, port, federated: true });
}

if (direct) {
  const args = process.argv.slice(2);
  const options = args.length === 2 && args[0] === '--proxy' && parseRelayArgs(args);
  if (!options?.proxy) {
    console.error('Usage: node tools/threads-data/federated-relay.mjs --proxy http://127.0.0.1:7897');
    process.exitCode = 2;
  } else if (typeof http.setGlobalProxyFromEnv !== 'function') {
    console.error('This Node.js runtime lacks built-in fetch proxy support. Use current Node.js 24 LTS.');
    process.exitCode = 2;
  } else {
    try {
      http.setGlobalProxyFromEnv({ HTTPS_PROXY: options.proxy, NO_PROXY: `${HOST},localhost` });
      await startFederatedRelay();
      console.log(`Threads public federation relay listening at http://${HOST}:${PORT}`);
    } catch {
      console.error('Unable to initialize the Threads public federation relay.');
      process.exitCode = 1;
    }
  }
}
