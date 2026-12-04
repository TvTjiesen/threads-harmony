import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { extractOfficialPublicPage } from './official-public-extractor.mjs';
import { isOfficialMediaUrl, projectOfficialMedia, startOfficialRelay } from './official-dev-relay.mjs';

const IMG_1 = 'https://scontent-hkg1-1.cdninstagram.com/v/t51.2885-15/photo1.jpg?stp=dst-jpg';
const IMG_2 = 'https://scontent.fbcdn.net/v/t51.2885-15/photo2.webp';
const VID_1 = 'https://video-hkg1-1.cdninstagram.com/o1/v/t16/f2/m69/clip.mp4';
const EVIL = 'https://evil.example/payload.jpg';

const bbox = data => ({ require: [['handle', null, [{ __bbox: { result: { data } } }]]] });
const profileData = posts => ({
  mediaData: {
    edges: posts.map(post => ({ node: { thread_items: [{ post }] } })),
    page_info: { has_next_page: false }
  }
});

function runExtract(posts) {
  const scripts = [bbox(profileData(posts))].map(v => ({ textContent: JSON.stringify(v) }));
  const page = {
    documentElement: { outerHTML: '<html>public</html>' },
    body: { innerText: '' },
    querySelectorAll(sel) {
      if (sel === 'script[type="application/json"]') return scripts;
      if (sel === '[role="dialog"],dialog') return [];
      throw new Error('unexpected');
    }
  };
  const ctx = {
    document: page,
    location: { href: 'https://www.threads.com/@threads' },
    input: { scope: 'profile', username: 'threads' },
    URL
  };
  return JSON.parse(JSON.stringify(runInNewContext(`(${extractOfficialPublicPage.toString()})(input)`, ctx, { timeout: 5000 })));
}

test('official extractor captures image, video+poster, and carousel media while dropping non-Meta URLs', () => {
  const result = runExtract([
    {
      pk: '101', code: 'Img1', user: { username: 'threads' }, caption: { text: '单图' }, taken_at: 1700000000,
      accessibility_caption: '咖啡照片',
      image_versions2: { candidates: [{ url: EVIL }, { url: IMG_1 }] }
    },
    {
      pk: '102', code: 'Vid1', user: { username: 'threads' }, caption: { text: '视频' }, taken_at: 1700000001,
      video_versions: [{ url: VID_1 }],
      image_versions2: { candidates: [{ url: IMG_2 }] }
    },
    {
      pk: '103', code: 'Car1', user: { username: 'threads' }, caption: { text: '多图' }, taken_at: 1700000002,
      carousel_media: [
        { image_versions2: { candidates: [{ url: IMG_1 }] }, accessibility_caption: '图一' },
        { video_versions: [{ url: VID_1 }], image_versions2: { candidates: [{ url: IMG_2 }] } }
      ]
    },
    {
      pk: '104', code: 'Txt1', user: { username: 'threads' }, caption: { text: '纯文字' }, taken_at: 1700000003
    }
  ]);

  assert.equal(result.posts.length, 4);
  assert.deepEqual(result.posts[0].media, [{ kind: 'image', url: IMG_1, preview: '', description: '咖啡照片' }]);
  assert.deepEqual(result.posts[1].media, [{ kind: 'video', url: VID_1, preview: IMG_2, description: '' }]);
  assert.equal(result.posts[2].media.length, 2);
  assert.equal(result.posts[2].media[0].kind, 'image');
  assert.equal(result.posts[2].media[1].kind, 'video');
  assert.equal('media' in result.posts[3], false);
});

test('official relay validates Meta CDN URLs and streams /v1/official/media with strict SSRF and size guards', async t => {
  assert.equal(isOfficialMediaUrl(IMG_1), true);
  assert.equal(isOfficialMediaUrl(IMG_2), true);
  assert.equal(isOfficialMediaUrl(EVIL), false);
  assert.equal(isOfficialMediaUrl('http://scontent.cdninstagram.com/a.jpg'), false);
  assert.equal(isOfficialMediaUrl('https://user:pass@scontent.cdninstagram.com/a.jpg'), false);
  assert.equal(projectOfficialMedia([{ kind: 'image', url: IMG_1 }, { kind: 'image', url: EVIL }]).length, 1);

  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const server = await startOfficialRelay({
    client: { load: async () => ({ source: 'threads-public-web', scope: 'profile', posts: [], nextCursor: '', pagination: 'end', error: '' }) },
    port: 0,
    fetchImpl: async (url, init) => {
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      if (url === IMG_1) {
        return new Response(bytes, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(bytes.length) } });
      }
      return new Response('not-an-image', { status: 200, headers: { 'content-type': 'text/html' } });
    }
  });
  t.after(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; });

  const rawGet = (path, headers) => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method: 'GET', headers, agent: false }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });

  const ok = await rawGet(`/v1/official/media?url=${encodeURIComponent(IMG_1)}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['content-type'], 'image/jpeg');
  assert.deepEqual(ok.body, bytes);

  const badType = await rawGet(`/v1/official/media?url=${encodeURIComponent(IMG_2)}`);
  assert.equal(badType.status, 502);

  const ssrf = await rawGet(`/v1/official/media?url=${encodeURIComponent(EVIL)}`);
  assert.equal(ssrf.status, 400);

  const crossOrigin = await rawGet(`/v1/official/media?url=${encodeURIComponent(IMG_1)}`, { Origin: 'https://evil.example' });
  assert.equal(crossOrigin.status, 403);
});

test('OfficialThreadsReader and OfficialMedia wire validated official CDN URLs and background video stop', async () => {
  const modelSrc = readFileSync(new URL('../../app/entry/src/main/ets/model/OfficialThreadsReader.ets', import.meta.url), 'utf8');
  const model = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(modelSrc
    .replace("import { http } from '@kit.NetworkKit';", 'const http = {};')
    .replace(/^import type[^;]+;\r?\n/gm, '')))}`);

  assert.equal(model.isOfficialMediaUrl(IMG_1), true);
  assert.equal(model.isOfficialMediaUrl(EVIL), false);
  assert.equal(model.officialMediaSource(IMG_1), `http://127.0.0.1:18951/v1/official/media?url=${encodeURIComponent(IMG_1)}`);
  assert.equal(model.officialMediaSource(EVIL), '');

  const mediaUi = readFileSync(new URL('../../app/entry/src/main/ets/components/OfficialMedia.ets', import.meta.url), 'utf8');
  const paneUi = readFileSync(new URL('../../app/entry/src/main/ets/components/ThreadsPublicPane.ets', import.meta.url), 'utf8');
  assert.match(mediaUi, /@Component\s+export\s+struct\s+OfficialMedia\s*\{/);
  assert.match(mediaUi, /@StorageProp\('timelineAppForeground'\)\s+@Watch\('foregroundChanged'\)/);
  assert.match(mediaUi, /official-image-ready/);
  assert.match(mediaUi, /official-video-play/);
  assert.match(mediaUi, /official-media-prev/);
  assert.match(mediaUi, /official-media-next/);
  assert.match(paneUi, /import \{ OfficialMedia \} from '\.\/OfficialMedia';/);
  assert.match(paneUi, /OfficialMedia\(\{\s*items:\s*this\.officialPost\.media\s*\?\?\s*\[\]\s*\}\)/);
});
