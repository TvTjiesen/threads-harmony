import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { projectFederatedMedia } from './federated-client.mjs';

export const PUBLIC_MEDIA_PATH = '/v1/public-media';
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_IN_FLIGHT = 4;
const START_BURST = 60;
const RATE_WINDOW_MS = 10_000;
const MIME_TYPES = new Map([
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['gif', 'image/gif'],
  ['webp', 'image/webp'], ['avif', 'image/avif'], ['mp4', 'video/mp4'], ['webm', 'video/webm'],
  ['mov', 'video/quicktime'], ['m4v', 'video/x-m4v'], ['mp3', 'audio/mpeg'], ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'], ['ogg', 'audio/ogg'], ['oga', 'audio/ogg'], ['opus', 'audio/ogg'],
  ['wav', 'audio/wav'], ['flac', 'audio/flac'],
]);
const DECIMAL = /^(?:0|[1-9][0-9]{0,15})$/;

function mediaInput(target) {
  const prefix = `${PUBLIC_MEDIA_PATH}?url=`;
  if (!target.startsWith(prefix) || target.length > 1024) return null;
  const encoded = target.slice(prefix.length);
  let url;
  try { url = decodeURIComponent(encoded); } catch { return null; }
  if (encodeURIComponent(url) !== encoded) return null;
  const mime = MIME_TYPES.get(url.slice(url.lastIndexOf('.') + 1));
  const kind = mime?.split('/', 1)[0];
  return kind && projectFederatedMedia([{ kind, url }]).length ? { url, mime } : null;
}

function decimal(value) {
  return DECIMAL.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function parseRange(value) {
  const match = /^bytes=([0-9]{0,16})-([0-9]{0,16})$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? decimal(match[1]) : null;
  const end = match[2] ? decimal(match[2]) : null;
  if ((match[1] && start === null) || (match[2] && end === null) ||
      (start === null && end === 0) || (start !== null && end !== null && end < start)) return null;
  return { start, end, value };
}

function expectedInterval(range, total) {
  if (range.start === null) return [Math.max(0, total - range.end), total - 1];
  return [range.start, Math.min(range.end ?? total - 1, total - 1)];
}

function responseInfo(response, { mime }, range) {
  const declaredLength = response.headers.get('content-length');
  const length = declaredLength === null ? null : decimal(declaredLength);
  const contentRange = response.headers.get('content-range');
  if (declaredLength !== null && length === null) return null;
  if (response.status === 416 && range) {
    const total = decimal(/^bytes \*\/([0-9]{1,16})$/.exec(contentRange)?.[1]);
    return total !== null && (total === 0 || (range.start !== null && range.start >= total))
      ? { status: total > MAX_BYTES ? 413 : 416, contentRange: `bytes */${total}` } : null;
  }
  if (response.headers.get('content-type')?.toLowerCase() !== mime ||
      ![null, 'identity'].includes(response.headers.get('content-encoding')) || !response.body) return null;
  if (response.status === 200 && (!range || range.start === 0 && range.end === null) && !contentRange) {
    if (length === null || length === 0) return null;
    return length <= MAX_BYTES ? { status: 200, length } : { status: 413 };
  }
  if (response.status !== 206 || !range) return null;
  const match = /^bytes ([0-9]{1,16})-([0-9]{1,16})\/([0-9]{1,16})$/.exec(contentRange);
  if (!match) return null;
  const [start, end, total] = match.slice(1).map(decimal);
  if (start === null || end === null || total === null || start > end || end >= total) return null;
  const [expectedStart, expectedEnd] = expectedInterval(range, total);
  const size = end - start + 1;
  if (start !== expectedStart || end !== expectedEnd || (length !== null && length !== size)) return null;
  return total <= MAX_BYTES ? { status: 206, length: size, contentRange } : { status: 413 };
}

function discard(body) {
  if (body) void body.cancel().catch(() => {});
}

async function* exactBody(body, length) {
  let remaining = length;
  for await (const chunk of body) {
    remaining -= chunk.byteLength;
    if (remaining < 0) throw new Error('Invalid media response length.');
    yield chunk;
  }
  if (remaining !== 0) throw new Error('Incomplete media response.');
}

export function createFederatedMediaHandler({ fetchImpl, timeoutMs, json }) {
  if (typeof fetchImpl !== 'function') throw new TypeError('Invalid media fetch option.');
  let inFlight = 0;
  let starts = [];

  return async (req, res, target) => {
    const input = mediaInput(target);
    const ranges = req.headersDistinct.range;
    const range = ranges?.length === 1 ? parseRange(ranges[0]) : null;
    if (!input || (ranges && !range)) return json(res, 400, { error: 'invalid_input' });
    const now = performance.now();
    starts = starts.filter(start => now - start < RATE_WINDOW_MS);
    if (inFlight >= MAX_IN_FLIGHT || starts.length >= START_BURST) {
      return json(res, 429, { error: 'rate_limited' });
    }
    starts.push(now);
    inFlight++;

    const controller = new AbortController();
    const { signal } = controller;
    const abort = () => controller.abort();
    const stop = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    res.once('close', abort);
    const timer = setTimeout(abort, timeoutMs);
    try {
      const task = (async () => {
        const headers = { Accept: input.mime, 'Accept-Encoding': 'identity' };
        if (range) headers.Range = range.value;
        const response = await fetchImpl(input.url, {
          method: 'GET', headers, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
        });
        if (signal.aborted || response.redirected || response.type === 'opaqueredirect' ||
            (response.url && response.url !== input.url)) {
          discard(response.body);
          return json(res, 502, { error: 'upstream' });
        }
        const info = responseInfo(response, input, range);
        if (!info || info.status === 413 || info.status === 416) {
          discard(response.body);
          if (info?.status === 413) return json(res, 413, { error: 'media_too_large' });
          if (info?.status === 416) return json(res, 416, { error: 'range_not_satisfiable' }, { 'Content-Range': info.contentRange });
          if (response.status === 404) return json(res, 404, { error: 'not_found' });
          if (response.status === 429) return json(res, 429, { error: 'rate_limited' });
          return json(res, 502, { error: 'upstream' });
        }
        res.writeHead(info.status, {
          'Content-Type': input.mime, 'Content-Length': info.length, 'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
          Connection: 'close', ...(info.contentRange ? { 'Content-Range': info.contentRange } : {}),
        });
        await pipeline(Readable.from(exactBody(response.body, info.length), { objectMode: false }), res, { signal });
      })().finally(() => { inFlight--; });
      await Promise.race([task, stop]);
      if (signal.aborted && !res.destroyed && !res.headersSent) return json(res, 504, { error: 'timeout' });
    } catch {
      if (res.headersSent) {
        if (!res.writableFinished) res.destroy();
      } else {
        return signal.aborted ? json(res, 504, { error: 'timeout' }) : json(res, 502, { error: 'upstream' });
      }
    } finally {
      clearTimeout(timer);
      res.off('close', abort);
    }
  };
}
