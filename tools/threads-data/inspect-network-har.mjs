#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOSTS = new Set(['www.threads.com', 'threads.com', 'www.threads.net', 'threads.net', 'i.instagram.com']);
const PARAMETER_KEYS = new Set(['doc_id', 'operationName', 'fb_api_req_friendly_name', 'variables', 'max_id', 'count', 'after', 'before', 'first', 'last', 'query', 'recent', 'search_surface', 'userID', 'postID', 'mediaID']);
const bytes = value => Buffer.byteLength(value, 'utf8');
const STRUCTURE_KEYS = new Set(('data errors extensions label path items next_max_id more_available page_info end_cursor has_next_page edges node posts post thread threads thread_items user id pk code taken_at like_count caption text text_fragments text_post_app_info direct_replies pinned_replies self_thread media mediaData searchResults users text_post_app_user xdt_api__v1__users__search_connection image_versions2 candidates video_versions carousel_media width height url type media_type count after before first last userID postID mediaID query recent search_surface variables').split(' '));

// Reports contain field names and types only. Headers, payload values and URLs are never copied.
export function shape(value, depth = 0) {
  if (depth >= 8) { return Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value; }
  if (value === null) { return 'null'; }
  if (Array.isArray(value)) { return { array: value.length, item: value.length ? shape(value[0], depth + 1) : null }; }
  if (typeof value !== 'object') { return typeof value; }
  const result = Object.create(null);
  for (const key of Object.keys(value).slice(0, 60)) {
    if (STRUCTURE_KEYS.has(key)) { result[key] = shape(value[key], depth + 1); }
  }
  return result;
}

function decodeJson(text) {
  try { return JSON.parse(text.replace(/^\s*for\s*\(;;\);\s*/, '')); }
  catch { return undefined; }
}

function decodeResponseShape(text) {
  const parsed = decodeJson(text);
  if (parsed !== undefined) { return shape(parsed); }
  const lines = text.replace(/^\s*for\s*\(;;\);\s*/, '').replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.length < 2 || lines.length > 128) { return undefined; }
  const segments = [];
  for (const line of lines) {
    if (!line.trim()) { return undefined; }
    let segment;
    try { segment = JSON.parse(line); } catch { return undefined; }
    if (segment === null || typeof segment !== 'object') { return undefined; }
    segments.push(shape(segment));
  }
  return { segmentCount: segments.length, segments };
}

function pathTemplate(path) {
  const allowed = /^(api|v1|graphql|feed|text_post_app_timeline|text_post_app_following_timeline|text_feed|replies|users|search|fbsearch|topsearch_flat|media|like|unlike|configure_text_only_post|configure_text_post_app_feed|configure_text_post_app_sidecar|accounts|login|web_profile_info)$/;
  return '/' + path.split('/').filter(Boolean).map(segment => allowed.test(segment) ? segment : '{segment}').join('/');
}

function operation(fields, headers) {
  const header = Array.isArray(headers) ? headers.find(item => typeof item?.name === 'string' && item.name.toLowerCase() === 'x-fb-friendly-name') : undefined;
  const name = fields.get('fb_api_req_friendly_name') ?? fields.get('operationName') ?? header?.value;
  // Only known, static operation naming patterns are admitted; arbitrary payload text is omitted.
  return name && /^(Barcelona|Threads)[A-Za-z0-9_]{0,120}(Query|Mutation)$/.test(name) ? name : undefined;
}

export function inspectHar(har) {
  if (!Array.isArray(har?.log?.entries)) { throw new Error('invalid_har'); }
  if (har.log.entries.length > 20000) { throw new Error('too_many_entries'); }
  const requests = [];
  for (const entry of har.log.entries) {
    let url;
    try { url = new URL(entry.request?.url); } catch { continue; }
    if (url.protocol !== 'https:' || !HOSTS.has(url.hostname) || url.port) { continue; }
    const type = entry.request?.postData?.mimeType?.split(';')[0];
    const body = entry.request?.postData?.text;
    let fields = new URLSearchParams();
    if (typeof body === 'string' && bytes(body) <= 1048576) {
      if (type === 'application/x-www-form-urlencoded') { fields = new URLSearchParams(body); }
      if (type === 'application/json') {
        const parsed = decodeJson(body);
        if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
          for (const key of ['doc_id', 'operationName', 'fb_api_req_friendly_name']) {
            if (typeof parsed[key] === 'string') { fields.set(key, parsed[key]); }
          }
          if (parsed.variables && typeof parsed.variables === 'object') { fields.set('variables', JSON.stringify(parsed.variables)); }
        }
      }
    }
    for (const key of ['doc_id', 'operationName', 'fb_api_req_friendly_name', 'variables']) {
      if (!fields.has(key) && url.searchParams.has(key)) { fields.set(key, url.searchParams.get(key)); }
    }
    const doc = fields.get('doc_id');
    const content = entry.response?.content;
    let responseShape;
    if (content?.encoding !== 'base64' && typeof content?.text === 'string' && bytes(content.text) <= 2097152) {
      responseShape = decodeResponseShape(content.text);
    }
    const method = entry.request?.method;
    const status = entry.response?.status;
    requests.push({
      host: url.hostname,
      path: pathTemplate(url.pathname),
      method: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD'].includes(method) ? method : 'OTHER',
      status: Number.isInteger(status) && status >= 0 && status <= 599 ? status : null,
      operation: operation(fields, entry.request?.headers),
      docId: doc && /^\d{8,30}$/.test(doc) ? doc : undefined,
      parameters: [...new Set([...url.searchParams.keys(), ...fields.keys()])].filter(key => PARAMETER_KEYS.has(key)).sort(),
      variables: fields.has('variables') ? shape(decodeJson(fields.get('variables'))) : undefined,
      response: responseShape
    });
  }
  return { schemaVersion: 1, scope: 'Threads protocol metadata; no authentication or payload values', requests };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [input, output] = process.argv.slice(2);
    if (!input || !output || resolve(input) === resolve(output)) { throw new Error('usage'); }
    const raw = readFileSync(input);
    if (raw.length > 67108864) { throw new Error('har_too_large'); }
    const report = inspectHar(JSON.parse(raw.toString('utf8')));
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(`Wrote protocol metadata for ${report.requests.length} matching requests.`);
  } catch {
    console.error('Could not inspect HAR. Supply an input under 64 MiB and a new, separate output path; raw input is never printed.');
    process.exitCode = 1;
  }
}
