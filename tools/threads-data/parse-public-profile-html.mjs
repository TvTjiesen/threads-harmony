#!/usr/bin/env node
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 4 * 1024 * 1024;
const USERNAME = /^[A-Za-z0-9_.]{1,30}$/;
const POST_CODE = /^[A-Za-z0-9_-]{1,100}$/;

// Parses captured application/json only; never executes scripts or extracts session material.
export function parsePublicProfileHtml(html, username) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > MAX_BYTES ||
      typeof username !== 'string' || !USERNAME.test(username)) {
    throw new Error('invalid_input');
  }
  const posts = new Map();
  let visited = 0;
  let scripts = 0;
  function walk(value, depth) {
    if (++visited > 100000 || depth > 40) { throw new Error('structure_limit'); }
    if (value === null || typeof value !== 'object') { return; }
    if (Array.isArray(value)) {
      for (const item of value) { walk(item, depth + 1); }
      return;
    }
    const { pk, code, user, caption, taken_at, media_type } = value;
    if (typeof pk === 'string' && /^[0-9]{1,40}$/.test(pk) &&
        typeof code === 'string' && POST_CODE.test(code) &&
        user && typeof user === 'object' && typeof user.username === 'string' &&
        USERNAME.test(user.username) && user.username.toLowerCase() === username.toLowerCase() &&
        (typeof media_type === 'number' || (caption && typeof caption === 'object'))) {
      let timestamp = '';
      if (Number.isSafeInteger(taken_at) && taken_at > 0 && taken_at <= 253402300799) {
        timestamp = new Date(taken_at * 1000).toISOString();
      }
      if (!posts.has(pk) && posts.size < 25) {
        posts.set(pk, {
          id: pk,
          username: user.username,
          text: typeof caption?.text === 'string' ? caption.text.slice(0, 4000) : '',
          permalink: `https://www.threads.com/@${user.username}/post/${code}`,
          timestamp,
          mediaType: media_type === 1 ? 'image' : media_type === 2 ? 'video' : media_type === 8 ? 'carousel' : 'text',
          source: 'threads-public-ssr'
        });
      }
    }
    for (const child of Object.values(value)) { walk(child, depth + 1); }
  }
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\btype\s*=\s*(["'])application\/json\1/i.test(match[1])) { continue; }
    if (++scripts > 256) { throw new Error('structure_limit'); }
    let value;
    try { value = JSON.parse(match[2]); } catch { continue; }
    walk(value, 0);
  }
  return {
    source: 'threads-public-ssr',
    scope: 'captured public author first page only',
    posts: [...posts.values()],
    nextCursor: '',
    pagination: 'unverified',
    error: posts.size ? '' : 'no_public_posts'
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [input, username, output, extra] = process.argv.slice(2);
    if (!input || !output || extra || resolve(input) === resolve(output) || statSync(input).size > MAX_BYTES) {
      throw new Error('invalid_input');
    }
    const result = parsePublicProfileHtml(readFileSync(input, 'utf8'), username);
    writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    console.log(`Parsed ${result.posts.length} public posts; pagination remains unverified.`);
    if (result.error) { process.exitCode = 2; }
  } catch {
    console.error('Could not parse captured profile. Use an HTML file under 4 MiB, a username, and a new separate output path. Raw content is never printed.');
    process.exitCode = 1;
  }
}
