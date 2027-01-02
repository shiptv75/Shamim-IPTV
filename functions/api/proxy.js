// ===================================================
// Cloudflare Pages Function
// এই ফাইলটি রাখুন: functions/api/proxy.js
// অ্যাক্সেস হবে: https://shamimiptv.pages.dev/api/proxy
// ===================================================

// সিক্রেট আইডি (প্রয়োজনে পরিবর্তন করুন)
const EXPIRE_CODE = "554075";

// ---------------------------------------------------------
// একাধিক প্লেলিস্ট এখানে যোগ করুন — key হবে ?playlist= এ ব্যবহৃত নাম
// লিংক হবে: /api/proxy?playlist=<key>&code=554075
// ---------------------------------------------------------
const PLAYLISTS = {
  shiptv: "https://raw.githubusercontent.com/shiptv75/SHIPTV/main/playlist.m3u",
  fastiptv: "https://raw.githubusercontent.com/ahan443/FAST-IPTV/refs/heads/main/z.m3u",
  tapmad: "https://raw.githubusercontent.com/srhady/tapmad-bd/refs/heads/main/tapmad_bd.m3u",
  fancode: "https://raw.githubusercontent.com/sportlive18/Fancode-New-Auto-Update/refs/heads/main/fancode.m3u",
  xniptv: "https://raw.githubusercontent.com/tvbd/m3uplayer/refs/heads/main/m3u/xniptv.m3u",
  nafitv: "https://raw.githubusercontent.com/nfiptv24-max/NAFITV/refs/heads/main/Nafitv24.m3u"
};

// playlist প্যারামিটার না দিলে কোনটা দেখাবে (ডিফল্ট)
const DEFAULT_PLAYLIST_KEY = "shiptv";

// ---------------------------------------------------------
// নিরাপত্তা: ?url= দিয়ে শুধু এই হোস্টগুলোই ফেচ করা যাবে (সাবডোমেইনসহ)।
// খোলা প্রক্সি হলে যে কেউ আপনার ডোমেইন দিয়ে যেকোনো ট্রাফিক চালাতে পারবে,
// তাই নতুন কোনো সোর্স প্রক্সি করতে চাইলে তার ডোমেইন এখানে যোগ করুন।
// ---------------------------------------------------------
const ALLOWED_HOST_SUFFIXES = [
  "fancode.com",          // FanCode / FanCode-BD স্ট্রিম CDN
  "githubusercontent.com", // raw / gist / objects.githubusercontent.com
  "tapmad.com",           // TapMad live streams (Referer-protected CDN)
  "akamaized.net",        // SonyLiv live streams (CORS-blocked CDN)
  "iptv-kbtvpro.vercel.app", // KBTV playlist host (fallback when public CORS proxies fail)

  // Sportz multi-screen mirrors. Most of these publish plain http:// or omit
  // CORS headers, so the Sportz player routes them through this same-origin
  // endpoint. Playlists are rewritten here, segments are streamed through.
  "pishow.tv",
  "cdntv.online",
  "ftpbdlive.com",
  "telekomsrbije.com",
  "aynaott.com",
  "toffeelive.com",
  "streamhostingcdn.top",
  "aiv-cdn.net",
  "pv-cdn.net",
  "amagi.tv",
  "msnetworks.net",
  "cloudfront.net",
  "hotstar.com",
  "rutube.ru",
  "hzzdkj.cn",
  "zapitv.com",
  "atnicdn.com",
  "dishhome.com.np",
  "jio.com",
  "satlabscloud.com.br",
  "starsportshindiii.pages.dev",
  "sonymtmnew-akamaized.pages.dev",
  "warm-caverns-48629-92fab798385f.herokuapp.com",
  "27.124.71.27",
  "85.237.89.160",
  "92.114.85.87",
  "88.212.15.50",
  "45.184.109.10",
  "103.205.132.29",

  // Obiram TV HLS. Its worker rejects requests that do not carry Obiram's
  // own Origin/Referer, so a dedicated header override is applied below.
  "emonsa4.workers.dev",

  // MovieLinkBD HLS + MP4 CDN (workers.dev). Its HLS worker returns
  // "forbidden" to browser-origin requests, so Movies HLS/MP4 go via this proxy.
  "workers.dev",

  // KBTV (kb.m3u8) HLS CDN. Streams already send CORS *, allowed here in case
  // a channel needs same-origin proxying.
  "gpcdn.net",

  // NEWISP (kb.m3u) HLS CDN, same reasoning as above.
  "amaderftp.com",

  // BDIX Super Fast playlist stream host (plain-HTTP TS streams, no CORS).
  "dvltv.cc"
];

// আপস্ট্রিম খুব ধীর হলে রিকোয়েস্ট আটকে না থাকার জন্য
const UPSTREAM_TIMEOUT_MS = 20000;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*'
};

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

// Some CDNs check the site that embedded the player, not the proxy itself.
// Obiram's worker only answers when Origin/Referer match obiramtvlive.pages.dev;
// try that header shape first for its hosts, then fall back to the generic ones.
const HOST_HEADER_OVERRIDES = {
  'ay-obiram.emonsa4.workers.dev': {
    'User-Agent': USER_AGENT,
    'Referer': 'https://obiramtvlive.pages.dev/',
    'Origin': 'https://obiramtvlive.pages.dev'
  }
};

function isAllowedTarget(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith('.' + suffix));
  } catch (e) {
    return false;
  }
}

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequest(context) {
  const { request } = context;

  // OPTIONS (CORS preflight)
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const host = url.host;
  const protocol = url.protocol.replace(':', '');
  const targetUrlParam = url.searchParams.get('url');
  const playlistParam = url.searchParams.get('playlist');
  const codeParam = url.searchParams.get('code');

  // ---------------------------------------------------------
  // ১. M3U প্লেলিস্ট রিকোয়েস্ট
  //    ফরম্যাট: /api/proxy?playlist=shiptv&code=554075
  // ---------------------------------------------------------
  if (!targetUrlParam && playlistParam) {

    // সিকিউরিটি কোড যাচাইকরণ
    if (EXPIRE_CODE && codeParam !== EXPIRE_CODE) {
      return jsonResponse({ error: 'Access Denied: Invalid or Expired ID' }, 403);
    }

    const playlistKey = playlistParam.toLowerCase();
    const selectedPlaylistUrl = PLAYLISTS[playlistKey] || PLAYLISTS[DEFAULT_PLAYLIST_KEY];

    if (!selectedPlaylistUrl) {
      return jsonResponse({ error: `Unknown playlist: "${playlistKey}"` }, 404);
    }

    try {
      const response = await fetchWithTimeout(selectedPlaylistUrl, {
        headers: { 'User-Agent': USER_AGENT }
      });

      if (!response.ok) {
        return jsonResponse({ error: 'Failed to fetch playlist' }, response.status);
      }

      const content = await response.text();
      const baseUrl = response.url;

      const lines = content.split('\n');
      const rewrittenLines = lines.map(line => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#')) {
          try {
            const absUrl = new URL(trimmed, baseUrl).href;
            return `${protocol}://${host}/api/proxy?url=${encodeURIComponent(absUrl)}`;
          } catch (e) {
            return line;
          }
        }
        return line;
      });

      return new Response(rewrittenLines.join('\n'), {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8'
        }
      });

    } catch (error) {
      return errorResponse(error);
    }
  }

  // ---------------------------------------------------------
  // ২. নির্দিষ্ট চ্যানেল ও ভিডিও স্ট্রিম ফেচিং
  // ---------------------------------------------------------
  const targetUrl = targetUrlParam;
  if (!targetUrl) {
    return jsonResponse({ error: 'No URL provided' }, 400);
  }

  // শুধু অনুমোদিত হোস্ট
  if (!isAllowedTarget(targetUrl)) {
    return jsonResponse({ error: 'Blocked: this host is not allowed by the proxy' }, 403);
  }

  try {
    const target = new URL(targetUrl);
    const targetOrigin = target.origin;

    // Range শুধু মিডিয়া ফাইলের জন্য পাঠানো হয়। প্লেলিস্টে Range পাঠালে
    // আংশিক টেক্সট আসে আর URL রিরাইটিং ভেঙে যায়।
    const isPlaylistUrl = /\.m3u8?(\?|$)/i.test(targetUrl);

    // Some CDNs (notably SonyLiv/Akamai) reject the full browser-style header
    // set when the request comes from Cloudflare. Try a few header shapes and
    // keep the first response that is not a 403.
    const rangeHeader = request.headers.get('Range');
    const headerSets = [];
    const override = HOST_HEADER_OVERRIDES[target.hostname.toLowerCase()];
    if (override) headerSets.push(override);
    headerSets.push(
      { 'User-Agent': USER_AGENT, 'Referer': targetOrigin + '/', 'Origin': targetOrigin },
      { 'User-Agent': USER_AGENT, 'Referer': 'https://www.sonyliv.com/' },
      { 'Referer': targetOrigin + '/' }
    );

    let response = null;
    for (const headers of headerSets) {
      const attemptHeaders = { ...headers };
      // Media segments only: Range is required by some CDNs (416 without),
      // but playlists must NOT get a Range (206 would skip URL rewriting).
      // Playlists are detected by URL suffix OR by the client requesting
      // the master URL — variant playlists have no .m3u8 suffix here, so
      // also skip Range when the target looks like an HLS playlist path.
      const looksLikePlaylist = isPlaylistUrl || /\/(m|hly|vsub|vseg)\//i.test(targetUrl);
      if (!looksLikePlaylist) {
        attemptHeaders['Range'] = rangeHeader || 'bytes=0-';
      }
      response = await fetchWithTimeout(targetUrl, { headers: attemptHeaders });
      if (response.ok || response.status !== 403) break;
    }

    if (!response.ok && response.status === 416 && !isPlaylistUrl) {
      // Some media CDNs require a Range header even for full-segment fetches
      // (MovieLinkBD HLS segments return 416 without one). Retry once with it.
      try {
        const retryHeaders = { ...(headerSets[0] || {}), Range: rangeHeader || 'bytes=0-' };
        response = await fetchWithTimeout(targetUrl, { headers: retryHeaders });
      } catch (e) {}
    }

    if (!response.ok) {
      return jsonResponse({ error: `Stream failed (${response.status})` }, response.status);
    }

    // raw=1 is used when the checker only needs the playlist TEXT. Rewriting
    // every channel through this proxy would break hosts that are not in the
    // media allowlist (and would wrap already-proxied URLs a second time).
    if (url.searchParams.get('raw') === '1') {
      const rawContentType = response.headers.get('content-type') || 'text/plain';
      return new Response(response.body, {
        status: response.status,
        headers: { ...CORS_HEADERS, 'Content-Type': rawContentType }
      });
    }

    const contentType = response.headers.get('content-type') || '';
    const finalUrl = response.url || targetUrl;

    const isPlaylist = isPlaylistUrl ||
                       contentType.includes('mpegurl') ||
                       contentType.includes('application/vnd.apple') ||
                       // Extensionless MovieLinkBD HLS paths: /m/ master, /hly/ variant,
                       // /vsub/ subtitle playlists are rewritten; /s/ segments are not.
                       /\/(m|hly|vsub|vseg)\//i.test(targetUrl);

    if (isPlaylist) {
      // 206 (partial) হলে টেক্সট রিরাইট করা নিরাপদ নয় — যেমন আছে পাঠিয়ে দিই।
      if (response.status === 206) {
        return new Response(response.body, {
          status: 206,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': contentType || 'application/vnd.apple.mpegurl; charset=utf-8'
          }
        });
      }

      const text = await response.text();

      if (text.trim().startsWith('#EXTM3U') || isPlaylistUrl) {
        const lines = text.split('\n');
        const rewrittenLines = lines.map(line => {
          const trimmed = line.trim();
          if (!trimmed) return line;

          if (trimmed.startsWith('#')) {
            if (trimmed.includes('URI=')) {
              return trimmed.replace(/URI=["']([^"']+)["']/g, (match, uri) => {
                try {
                  const abs = new URL(uri, finalUrl).href;
                  return `URI="${protocol}://${host}/api/proxy?url=${encodeURIComponent(abs)}"`;
                } catch (e) {
                  return match;
                }
              });
            }
            return line;
          }

          try {
            const abs = new URL(trimmed, finalUrl).href;
            return `${protocol}://${host}/api/proxy?url=${encodeURIComponent(abs)}`;
          } catch (e) {
            return line;
          }
        });

        return new Response(rewrittenLines.join('\n'), {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8'
          }
        });
      }

      return new Response(text, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': contentType || 'text/plain'
        }
      });
    }

    // ---------------------------------------------------------
    // বাইনারি (HLS সেগমেন্ট / সরাসরি স্ট্রিম)
    // এখানে arrayBuffer() করলে অসীম লাইভ স্ট্রিম কখনো শেষ হয় না —
    // তাই বডি সরাসরিই স্ট্রিম করে পাঠানো হয় (কম মেমরি, কম লেটেন্সি)।
    // 206 / Content-Range-ও পাস-থ্রু করা হয় যাতে VOD-এ seek কাজ করে।
    // ---------------------------------------------------------
    const outHeaders = {
      ...CORS_HEADERS,
      'Content-Type': contentType || 'video/mp2t',
      'Cache-Control': 'public, max-age=3600'
    };

    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges) outHeaders['Accept-Ranges'] = acceptRanges;

    const contentRange = response.headers.get('content-range');
    if (contentRange) outHeaders['Content-Range'] = contentRange;

    const contentLength = response.headers.get('content-length');
    if (contentLength) outHeaders['Content-Length'] = contentLength;

    return new Response(response.body, {
      status: response.status === 206 ? 206 : 200,
      headers: outHeaders
    });

  } catch (error) {
    return errorResponse(error);
  }
}

function errorResponse(error) {
  const message = (error && error.message) || 'Unknown error';
  const aborted = (error && error.name === 'AbortError') || /abort/i.test(message);
  return jsonResponse(
    { error: aborted ? 'Upstream timeout' : message },
    aborted ? 504 : 500
  );
}

function jsonResponse(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json'
    }
  });
}
