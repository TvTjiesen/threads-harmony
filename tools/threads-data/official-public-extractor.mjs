export function extractOfficialPublicPage(input) {
  const source = 'threads-public-web';
  const maxBytes = 4 * 1024 * 1024;
  const usernamePattern = /^[A-Za-z0-9_.]{1,30}(?![\s\S])/;
  const codePattern = /^[A-Za-z0-9_-]{1,100}(?![\s\S])/;
  const failure = code => { throw new Error(code); };
  function checkBytes(text) {
    if (typeof text !== 'string' || text.length > maxBytes) failure('upstream');
    let bytes = 0;
    for (let index = 0; index < text.length; index++) {
      const unit = text.charCodeAt(index);
      if (unit < 0x80) bytes++;
      else if (unit < 0x800) bytes += 2;
      else if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length &&
          text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff) {
        bytes += 4;
        index++;
      } else bytes += 3;
      if (bytes > maxBytes) failure('upstream');
    }
  }
  function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  function officialMediaUrl(value) {
    if (typeof value !== 'string' || value.length < 12 || value.length > 2048 || /[\s\0]/.test(value)) return '';
    let parsed;
    try { parsed = new URL(value); } catch { return ''; }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return '';
    const host = parsed.hostname.toLowerCase();
    if (!/^(?:[a-z0-9-]+\.)*(?:cdninstagram\.com|fbcdn\.net)$/.test(host)) return '';
    return parsed.href;
  }
  function firstImageUrl(item) {
    const candidates = isObject(item?.image_versions2) && Array.isArray(item.image_versions2.candidates)
      ? item.image_versions2.candidates : [];
    for (const candidate of candidates) {
      const url = officialMediaUrl(candidate?.url);
      if (url) return url;
    }
    return '';
  }
  function firstVideoUrl(item) {
    const versions = Array.isArray(item?.video_versions) ? item.video_versions : [];
    for (const version of versions) {
      const url = officialMediaUrl(version?.url);
      if (url) return url;
    }
    return '';
  }
  function extractMedia(value) {
    const items = [];
    const caption = typeof value.accessibility_caption === 'string' ? value.accessibility_caption.slice(0, 320) : '';
    const sources = Array.isArray(value.carousel_media) && value.carousel_media.length ? value.carousel_media : [value];
    for (const entry of sources.slice(0, 4)) {
      if (!isObject(entry)) continue;
      const description = typeof entry.accessibility_caption === 'string'
        ? entry.accessibility_caption.slice(0, 320) : caption;
      const videoUrl = firstVideoUrl(entry);
      const imageUrl = firstImageUrl(entry);
      if (videoUrl) {
        items.push({ kind: 'video', url: videoUrl, preview: imageUrl, description });
      } else if (imageUrl) {
        items.push({ kind: 'image', url: imageUrl, preview: '', description });
      }
    }
    return items;
  }
  function publicPost(value) {
    if (!isObject(value) || !isObject(value.user) ||
        typeof value.user.username !== 'string' || !usernamePattern.test(value.user.username) ||
        typeof value.code !== 'string' || !codePattern.test(value.code)) return null;
    const id = typeof value.pk === 'string' && /^\d{1,40}(?![\s\S])/.test(value.pk) ? value.pk :
      typeof value.id === 'string' && /^\d{1,40}(?:_\d{1,40})?(?![\s\S])/.test(value.id) ? value.id.split('_')[0] : '';
    if (!id) return null;
    let timestamp = '';
    if (Number.isSafeInteger(value.taken_at) && value.taken_at > 0 && value.taken_at <= 253402300799) {
      timestamp = new Date(value.taken_at * 1000).toISOString();
    }
    const mediaType = Array.isArray(value.carousel_media) && value.carousel_media.length ? 'carousel' :
      Array.isArray(value.video_versions) && value.video_versions.length ? 'video' :
      isObject(value.image_versions2) && Array.isArray(value.image_versions2.candidates) &&
        value.image_versions2.candidates.length ? 'image' : 'text';
    const media = extractMedia(value);
    const projected = {
      id, username: value.user.username,
      text: isObject(value.caption) && typeof value.caption.text === 'string' ? value.caption.text.slice(0, 4000) : '',
      permalink: `https://www.threads.com/@${value.user.username}/post/${value.code}`,
      timestamp, mediaType, source
    };
    if (media.length) projected.media = media;
    return projected;
  }
  try {
    if (!isObject(input) || !['profile', 'post'].includes(input.scope) ||
        typeof input.username !== 'string' || !usernamePattern.test(input.username) ||
        (input.scope === 'post' && (typeof input.code !== 'string' || !codePattern.test(input.code)))) {
      failure('invalid_input');
    }
    const url = new URL(location.href);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !['threads.com', 'www.threads.com', 'threads.net', 'www.threads.net'].includes(url.hostname)) {
      failure('unavailable');
    }
    const path = url.pathname.match(/^\/@([A-Za-z0-9_.]{1,30})(?:\/post\/([A-Za-z0-9_-]{1,100}))?\/?$/);
    if (!path || path[1].toLowerCase() !== input.username.toLowerCase() ||
        (input.scope === 'profile' ? Boolean(path[2]) : path[2] !== input.code)) failure('unavailable');
    if (!document.documentElement) failure('unavailable');
    checkBytes(document.documentElement.outerHTML);
    const scripts = document.querySelectorAll('script[type="application/json"]');
    if (scripts.length > 256) failure('upstream');
    const dataRoots = [];
    const seenRoots = new Set();
    const excludedKeys = new Set(['relatedPosts', 'related_posts', 'recommendedPosts', 'recommended_posts',
      'suggestedPosts', 'suggested_posts', 'recommendations']);
    let visited = 0;
    for (const script of scripts) {
      const text = script.textContent;
      checkBytes(text);
      let parsed;
      try { parsed = JSON.parse(text); } catch { continue; }
      const stack = [{ value: parsed, depth: 0, excluded: false }];
      while (stack.length) {
        const { value, depth, excluded } = stack.pop();
        if (++visited > 150000 || depth > 40) failure('upstream');
        if (value === null || typeof value !== 'object') continue;
        if (!excluded && isObject(value.data) && !seenRoots.has(value.data)) {
          seenRoots.add(value.data);
          dataRoots.push(value.data);
        }
        const keys = Object.keys(value);
        for (let index = keys.length - 1; index >= 0; index--) {
          const key = keys[index];
          stack.push({ value: value[key], depth: depth + 1, excluded: excluded || excludedKeys.has(key) });
        }
      }
    }
    const loginPattern = /登录|登入|\blog\s*in\b|\bsign\s*in\b/i;
    const loginDialog = Array.from(document.querySelectorAll('[role="dialog"],dialog')).some(dialog =>
      !dialog.hidden && dialog.getAttribute?.('aria-hidden') !== 'true' &&
      loginPattern.test(typeof dialog.innerText === 'string' ? dialog.innerText : ''));
    const bodyText = typeof document.body?.innerText === 'string' ? document.body.innerText : '';
    const moreRepliesLogin = /(?:登录|登入)(?:即可|以|后|後)?(?:查看|看|阅读|閱讀)?更多(?:回[复覆]|回复)|\blog\s*in\s+to\s+(?:see|view|read)\s+(?:more|all)\s+replies\b/i.test(bodyText);
    const paginationFlags = [];
    let outputTruncated = false;
    function recordConnection(connection) {
      if (!isObject(connection) || !Array.isArray(connection.edges)) return false;
      paginationFlags.push(isObject(connection.page_info) && typeof connection.page_info.has_next_page === 'boolean' ?
        connection.page_info.has_next_page : null);
      return true;
    }
    function pagination() {
      if (input.scope === 'post' && moreRepliesLogin) return 'login_required';
      return !outputTruncated && paginationFlags.length && paginationFlags.every(flag => flag === false) ? 'end' : 'unverified';
    }
    if (input.scope === 'profile') {
      const posts = new Map();
      let connectionFound = false;
      for (const data of dataRoots) {
        const connection = data.mediaData;
        if (!recordConnection(connection)) continue;
        connectionFound = true;
        for (const edge of connection.edges) {
          if (!isObject(edge?.node) || !Array.isArray(edge.node.thread_items)) continue;
          for (const item of edge.node.thread_items) {
            const post = publicPost(item?.post);
            if (post && post.username.toLowerCase() === input.username.toLowerCase() && !posts.has(post.id)) {
              if (posts.size < 25) posts.set(post.id, post);
              else outputTruncated = true;
            }
          }
        }
      }
      if (!connectionFound) failure(loginDialog ? 'login_required' : 'unavailable');
      return { source, scope: 'profile', posts: [...posts.values()], nextCursor: '', pagination: pagination(), error: '' };
    }
    const media = dataRoots.map(data => data.media).filter(isObject);
    let main = null;
    let post = null;
    for (const candidate of media) {
      if (candidate.code !== input.code || typeof candidate.user?.username !== 'string' ||
          candidate.user.username.toLowerCase() !== input.username.toLowerCase()) continue;
      const projected = publicPost(candidate);
      if (projected) { main = candidate; post = projected; break; }
    }
    if (!main) failure(loginDialog ? 'login_required' : 'unavailable');
    const replies = new Map();
    for (const candidate of media) {
      if (candidate !== main && (typeof main.id !== 'string' || !main.id || candidate.id !== main.id)) continue;
      const info = candidate.text_post_app_info;
      if (!isObject(info)) continue;
      for (const key of ['direct_replies', 'pinned_replies']) {
        const connection = info[key];
        if (!recordConnection(connection)) continue;
        for (const edge of connection.edges) {
          const nodes = edge?.node?.posts?.edges;
          if (!Array.isArray(nodes)) continue;
          for (const node of nodes) {
            const reply = publicPost(node?.node);
            if (reply && reply.id !== post.id && reply.permalink !== post.permalink && !replies.has(reply.id)) {
              if (replies.size < 25) replies.set(reply.id, reply);
              else outputTruncated = true;
            }
          }
        }
      }
    }
    return { source, scope: 'post', post, replies: [...replies.values()], nextCursor: '', pagination: pagination(), error: '' };
  } catch (error) {
    throw new Error(['invalid_input', 'unavailable', 'login_required', 'upstream'].includes(error?.message) ? error.message : 'upstream');
  }
}
