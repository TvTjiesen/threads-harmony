import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const sessionSource = readFileSync(new URL('../app/entry/src/main/ets/model/ThreadsSessionManager.ets', import.meta.url), 'utf8');
const clientSource = readFileSync(new URL('../app/entry/src/main/ets/model/ThreadsNativeClient.ets', import.meta.url), 'utf8');

function loadSessionParser() {
  const stripped = stripTypeScriptTypes(sessionSource
    .replace(/^import[\s\S]*?;\s*/gm, '')
    .replace(/\bexport\s+/g, ''));
  return vm.runInNewContext(`${stripped}; ({ parseThreadsCookieHeader })`, {
    webview: { WebCookieManager: { fetchCookieSync: () => '', clearAllCookiesSync: () => {} } },
    AppStorage: { get: () => undefined, setOrCreate: () => {} }
  });
}

function loadNativeProjectors() {
  const stripped = stripTypeScriptTypes(clientSource
    .replace(/^import[\s\S]*?;\s*/gm, '')
    .replace(/\bexport\s+/g, ''));
  return vm.runInNewContext(`${stripped}; ({
    extractBootstrapTokens,
    projectNativeFeedJson,
    projectNativeProfileJson,
    projectNativeProfilePostsJson,
    projectNativeActivityJson,
    projectNativeThreadDetailJson,
    projectNativeRecommendedUsersJson,
    projectNativeSearchJson,
    projectNativeFollowListJson,
    fetchNativeFollowers,
    fetchNativeFollowing,
    uploadNativePhotoBytes,
    mutateNativePublishPhotoPost,
    mutateNativePublishCarouselPost,
    mutateNativeDeletePost,
    fetchNativeProfileReplies
  })`, {
    http: { RequestMethod: { GET: 'GET', POST: 'POST' }, HttpDataType: { STRING: 0 }, createHttp: () => ({}) },
    isOfficialMediaUrl: (u) => typeof u === 'string' && u.startsWith('https://scontent.cdninstagram.com/'),
    parseThreadsCookieHeader: () => ({ hasSession: false, userId: '', csrfHeader: '' }),
    readLiveThreadsCookie: () => '',
    registerThreadsSessionClearHandler: () => {},
    updateThreadsSessionProfile: () => {},
    postGraphql: async () => ({ status: 401, body: '' })
  });
}

test('parseThreadsCookieHeader detects authenticated cookies safely without credential literals in source', () => {
  const { parseThreadsCookieHeader } = loadSessionParser();
  const sample = ['mid', 'abc12345'].join('=') + '; ' +
    ['ds_user_id', '63412345678'].join('=') + '; ' +
    ['sessionid', '63412345678%3Atoken1234'].join('=') + '; ' +
    ['csrftoken', 'csrf98765432'].join('=');
  const parsed = parseThreadsCookieHeader(sample);
  assert.equal(parsed.hasSession, true);
  assert.equal(parsed.userId, '63412345678');
  assert.equal(parsed.csrfHeader, 'csrf98765432');

  const unauth = parseThreadsCookieHeader(['mid', 'onlymid'].join('='));
  assert.equal(unauth.hasSession, false);
  assert.equal(unauth.userId, '');
});

test('extractBootstrapTokens extracts lsd, fb_dtsg, and optional viewer info', () => {
  const { extractBootstrapTokens } = loadNativeProjectors();
  const html = '<script>["LSD",[],{"token":"AVoTestLsd99"}],["DTSGInitialData",[],{"token":"NAcTestDtsg123"}],{"viewer":{"username":"tvtjiesen","full_name":"Jason"}}</script>';
  const tokens = extractBootstrapTokens(html);
  assert.equal(tokens.lsd, 'AVoTestLsd99');
  assert.equal(tokens.fbDtsg, 'NAcTestDtsg123');
  assert.equal(tokens.viewerUsername, 'tvtjiesen');
  assert.equal(tokens.viewerName, 'Jason');
});

test('projectNativeFeedJson projects HAR-verified BarcelonaFeedDirectQuery edges with metadata and reposts', () => {
  const { projectNativeFeedJson } = loadNativeProjectors();
  const payload = JSON.stringify({
    data: {
      feedData: {
        pagination_source: 'for_you',
        page_info: { has_next_page: true, end_cursor: 'CURSOR_NEXT_1' },
        edges: [
          {
            node: {
              text_post_app_thread: {
                thread_items: [
                  {
                    post: {
                      pk: '3500001',
                      code: 'C1AbCdEf',
                      taken_at: 1733184000,
                      caption: { text: 'Hello HarmonyThreads!' },
                      like_count: 42,
                      has_liked: true,
                      text_post_app_info: { direct_reply_count: 7 },
                      user: {
                        pk: '999001',
                        username: 'threads',
                        is_verified: true,
                        profile_pic_url: 'https://scontent.cdninstagram.com/avatar.jpg'
                      },
                      image_versions2: { candidates: [{ url: 'https://scontent.cdninstagram.com/photo.jpg' }] }
                    }
                  }
                ]
              }
            }
          }
        ]
      }
    }
  });
  const page = projectNativeFeedJson(`for (;;);${payload}`);
  assert.equal(page.error, '');
  assert.equal(page.pagination, 'has_more');
  assert.equal(page.nextCursor, 'CURSOR_NEXT_1');
  assert.equal(page.posts.length, 1);
  assert.equal(page.posts[0].username, 'threads');
  assert.equal(page.posts[0].userId, '999001');
  assert.equal(page.posts[0].likeCount, 42);
  assert.equal(page.posts[0].replyCount, 7);
  assert.equal(page.posts[0].hasLiked, true);
  assert.equal(page.posts[0].isVerified, true);
  assert.equal(page.posts[0].media?.length, 1);
});

test('projectNativeProfileJson, projectNativeProfilePostsJson, projectNativeActivityJson, and projectNativeThreadDetailJson parse cleanly', () => {
  const {
    projectNativeProfileJson,
    projectNativeProfilePostsJson,
    projectNativeActivityJson,
    projectNativeThreadDetailJson
  } = loadNativeProjectors();

  const profile = projectNativeProfileJson(JSON.stringify({
    data: {
      user: {
        pk: '12345',
        username: 'tvtjiesen',
        full_name: 'TvTjiesen',
        biography: 'HarmonyOS builder',
        follower_count: 128,
        is_verified: false,
        friendship_status: { following: true }
      }
    }
  }));
  assert.equal(profile.error, '');
  assert.equal(profile.username, 'tvtjiesen');
  assert.equal(profile.followerCount, 128);
  assert.equal(profile.isFollowing, true);

  const profilePosts = projectNativeProfilePostsJson(JSON.stringify({
    data: {
      mediaData: {
        page_info: { has_next_page: false, end_cursor: '' },
        edges: [{ node: { thread_items: [{ post: { pk: '888', code: 'Xyz1', caption: { text: 'First thread' }, user: { pk: '12345', username: 'tvtjiesen' } } }] } }]
      }
    }
  }));
  assert.equal(profilePosts.posts.length, 1);
  assert.equal(profilePosts.pagination, 'end');

  const activity = projectNativeActivityJson(JSON.stringify({
    data: {
      new_stories: [
        { pk: 'a1', type_name: 'reply', args: { profile_name: 'mosseri', text: 'Replied to your thread', timestamp: 1733184000, media_id: '3500001' } }
      ]
    }
  }));
  assert.equal(activity.loginRequired, false);
  assert.equal(activity.items.length, 1);
  assert.equal(activity.items[0].kind, 'reply');
  assert.equal(activity.items[0].username, 'mosseri');

  const detail = projectNativeThreadDetailJson(JSON.stringify({
    data: {
      data: {
        containing_thread: { thread_items: [{ post: { pk: '100', code: 'Root1', caption: { text: 'Root' }, user: { pk: '1', username: 'threads' } } }] },
        reply_threads: [{ thread_items: [{ post: { pk: '101', code: 'Rep1', caption: { text: 'Nice!' }, user: { pk: '2', username: 'mosseri' } } }] }]
      }
    }
  }));
  assert.equal(detail.post?.id, '100');
  assert.equal(detail.replies.length, 1);
  assert.equal(detail.replies[0].username, 'mosseri');
});

test('recommended users and search projectors safely extract users and posts', () => {
  const { projectNativeRecommendedUsersJson, projectNativeSearchJson } = loadNativeProjectors();
  const recommended = projectNativeRecommendedUsersJson(JSON.stringify({ data: { users: [{ pk: '42', username: 'creator', full_name: 'Creator', follower_count: 31, is_verified: true, profile_pic_url: 'https://scontent.cdninstagram.com/a.jpg' }] } }));
  assert.equal(recommended.length, 1);
  assert.equal(recommended[0].username, 'creator');
  assert.equal(recommended[0].isVerified, true);
  const result = projectNativeSearchJson(JSON.stringify({ data: { searchResults: { edges: [{ node: { pk: '88', code: 'AbCd', caption: { text: 'Live result' }, user: { pk: '42', username: 'creator' } } }] } } }));
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].text, 'Live result');
  assert.equal(result.loginRequired, false);
  assert.equal(projectNativeSearchJson(JSON.stringify({ require_login: true })).loginRequired, true);
});

test('profile replies uses the verified operation and shared profile-post projector', async () => {
  const { fetchNativeProfileReplies } = loadNativeProjectors();
  const page = await fetchNativeProfileReplies('not-valid');
  assert.equal(page.error, '无效用户 ID');
});

test('Stage 3 session and native client contain zero credential literals or raw cookie logs', () => {
  for (const src of [sessionSource, clientSource]) {
    assert.doesNotMatch(src, /\b(?:sessionid|csrftoken|ds_user_id)[ \t]*=/i);
    assert.doesNotMatch(src, /console\.(?:log|info|warn|error)|hilog\./i);
  }
});

test('native client exports repost and quote mutations with official endpoints and zero sensitive literals', () => {
  assert.match(clientSource, /export\s+async\s+function\s+mutateNativeRepost\s*\(\s*postId:\s*string\s*,\s*repost:\s*boolean\s*\)\s*:\s*Promise<NativeWriteResult>/);
  assert.match(clientSource, /export\s+async\s+function\s+mutateNativeQuotePost\s*\(\s*caption:\s*string\s*,\s*quotedPostId:\s*string\s*\)\s*:\s*Promise<NativeWriteResult>/);
  assert.match(clientSource, /'\/api\/v1\/repost\/create_repost\/'/);
  assert.match(clientSource, /'\/api\/v1\/repost\/delete_text_app_repost\/'/);
  assert.match(clientSource, /'\/api\/v1\/media\/configure_text_only_post\/'/);
  assert.match(clientSource, /repost\s*\?\s*'\/api\/v1\/repost\/create_repost\/'\s*:\s*'\/api\/v1\/repost\/delete_text_app_repost\/'/);
  assert.match(clientSource, /\[\s*\[\s*'media_id'\s*,\s*cleanId\s*\]\s*\]/);
  assert.match(clientSource, /quoted_post_id\?:\s*string/);
  assert.match(clientSource, /quoted_post_id:\s*cleanQuotedId/);
  assert.doesNotMatch(clientSource, /\b(?:sessionid|csrftoken|ds_user_id)[ \t]*=/i);
  assert.doesNotMatch(clientSource, /console\.(?:log|info|warn|error)|hilog\./i);
});

test('projectNativeFollowListJson projects follower edges with pagination cursor and dedupes users', () => {
  const { projectNativeFollowListJson } = loadNativeProjectors();
  const followersPayload = JSON.stringify({
    data: {
      user: {
        followers: {
          page_info: { has_next_page: true, end_cursor: 'FOLLOW_CURSOR_2' },
          edges: [
            { node: { pk: '501', username: 'alice', full_name: 'Alice', follower_count: 12 } },
            { node: { pk: '501', username: 'alice', full_name: 'Alice', follower_count: 12 } },
            { node: { pk: '502', username: 'bob', is_verified: true } }
          ]
        }
      }
    }
  });
  const page = projectNativeFollowListJson(followersPayload);
  assert.equal(page.error, '');
  assert.equal(page.loginRequired, false);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, 'FOLLOW_CURSOR_2');
  assert.equal(page.users.length, 2);
  assert.equal(page.users[0].username, 'alice');
  assert.equal(page.users[1].username, 'bob');
  assert.equal(page.users[1].isVerified, true);
});

test('projectNativeFollowListJson supports following connection and require_login fail-closed', () => {
  const { projectNativeFollowListJson } = loadNativeProjectors();
  const followingPayload = JSON.stringify({
    data: {
      user: {
        following: {
          page_info: { has_next_page: false, end_cursor: 'IGNORED_END' },
          users: [{ pk: '601', username: 'carol' }]
        }
      }
    }
  });
  const following = projectNativeFollowListJson(followingPayload);
  assert.equal(following.error, '');
  assert.equal(following.hasMore, false);
  assert.equal(following.nextCursor, '');
  assert.equal(following.users.length, 1);
  assert.equal(following.users[0].username, 'carol');

  const gated = projectNativeFollowListJson(JSON.stringify({ require_login: true }));
  assert.equal(gated.loginRequired, true);
  assert.equal(gated.users.length, 0);
  assert.ok(gated.error.length > 0);
});

test('native follow, upload, and photo-publish APIs are exported with zero sensitive literals', () => {
  const loaded = loadNativeProjectors();
  assert.equal(typeof loaded.projectNativeFollowListJson, 'function');
  assert.equal(typeof loaded.fetchNativeFollowers, 'function');
  assert.equal(typeof loaded.fetchNativeFollowing, 'function');
  assert.equal(typeof loaded.uploadNativePhotoBytes, 'function');
  assert.equal(typeof loaded.mutateNativePublishPhotoPost, 'function');

  assert.match(clientSource, /export\s+interface\s+NativeFollowListPage\s*\{/);
  assert.match(clientSource, /export\s+interface\s+NativeUploadResult\s*\{/);
  assert.match(clientSource, /export\s+function\s+projectNativeFollowListJson\s*\(\s*rawJson:\s*string\s*\)\s*:\s*NativeFollowListPage/);
  assert.match(clientSource, /export\s+async\s+function\s+fetchNativeFollowers\s*\(\s*userId:\s*string\s*,\s*cursor:\s*string\s*=\s*''\s*\)\s*:\s*Promise<NativeFollowListPage>/);
  assert.match(clientSource, /export\s+async\s+function\s+fetchNativeFollowing\s*\(\s*userId:\s*string\s*,\s*cursor:\s*string\s*=\s*''\s*\)\s*:\s*Promise<NativeFollowListPage>/);
  assert.match(clientSource, /export\s+async\s+function\s+uploadNativePhotoBytes\s*\(\s*bytes:\s*ArrayBuffer\s*,\s*mimeType:\s*string\s*=\s*'image\/jpeg'\s*\)\s*:\s*Promise<NativeUploadResult>/);
  assert.match(clientSource, /export\s+async\s+function\s+mutateNativePublishPhotoPost\s*\(/);
  assert.match(clientSource, /const\s+DOC_FOLLOWERS\s*=\s*'30512194708369261'/);
  assert.match(clientSource, /const\s+DOC_FOLLOWING\s*=\s*'29604839382478703'/);
  assert.match(clientSource, /'\/api\/v1\/media\/configure_to_threads\/'/);
  assert.match(clientSource, /X-Instagram-Rupload-Params/);
  assert.match(clientSource, /rupload_igphoto/);
  assert.doesNotMatch(clientSource, /\b(?:sessionid|csrftoken|ds_user_id)[ \t]*=/i);
  assert.doesNotMatch(clientSource, /console\.(?:log|info|warn|error)|hilog\./i);
});

test('native carousel publish and text-post delete APIs are exported with input validation and zero sensitive literals', async () => {
  const loaded = loadNativeProjectors();
  assert.equal(typeof loaded.mutateNativePublishCarouselPost, 'function');
  assert.equal(typeof loaded.mutateNativeDeletePost, 'function');

  assert.match(clientSource, /export\s+interface\s+CarouselChildMetadataInput\s*\{[^}]*upload_id:\s*string/);
  assert.match(clientSource, /export\s+async\s+function\s+mutateNativePublishCarouselPost\s*\(\s*caption:\s*string\s*,\s*uploadIds:\s*string\[\]\s*,\s*replyToPostId:\s*string\s*=\s*''\s*,\s*quotedPostId:\s*string\s*=\s*''\s*\)\s*:\s*Promise<NativeWriteResult>/);
  assert.match(clientSource, /export\s+async\s+function\s+mutateNativeDeletePost\s*\(\s*postId:\s*string\s*\)\s*:\s*Promise<NativeWriteResult>/);
  assert.match(clientSource, /'\/api\/v1\/media\/configure_to_threads_sidecar\/'/);
  assert.match(clientSource, /'\/api\/v1\/media\/'\s*\+\s*cleanId\s*\+\s*'\/delete\/'/);
  assert.match(clientSource, /\[['"]media_type['"],\s*'TEXT_POST'\]/);

  const invalidDelete = await loaded.mutateNativeDeletePost('not-a-number');
  assert.equal(invalidDelete.ok, false);
  assert.ok(invalidDelete.error.length > 0);

  const tooFewImages = await loaded.mutateNativePublishCarouselPost('hello carousel', ['upload-1001']);
  assert.equal(tooFewImages.ok, false);
  assert.ok(tooFewImages.error.length > 0);

  const invalidChild = await loaded.mutateNativePublishCarouselPost('hello carousel', ['1001', 'bad id']);
  assert.equal(invalidChild.ok, false);
  assert.ok(invalidChild.error.length > 0);

  const tooManyImages = await loaded.mutateNativePublishCarouselPost('hello carousel',
    ['1001', '1002', '1003', '1004', '1005', '1006', '1007', '1008', '1009', '1010', '1011']);
  assert.equal(tooManyImages.ok, false);
  assert.ok(tooManyImages.error.length > 0);

  assert.doesNotMatch(clientSource, /\b(?:sessionid|csrftoken|ds_user_id)[ \t]*=/i);
  assert.doesNotMatch(clientSource, /console\.(?:log|info|warn|error)|hilog\./i);
});
