// ===================================================
// Cloudflare Pages Function — Movies catalog API
// Endpoint: https://shamimiptv.pages.dev/api/movies?action=...
//
// Two sources are supported:
//   mlbd  MovieLinkBD (HTML catalogue, player exposes an HLS master URL)
//   mb    MovieBox    (wefeed-h5api-bff JSON API)
//
// Everything runs server-side so the browser never has to send third-party
// Origin/Referer/Client-Token headers and is never blocked by CORS.
// ===================================================

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MLBD = 'https://movielinkbd.tv';
const MB = 'https://movie-box.co';
const MB_API = MB + '/wefeed-h5api-bff';
const TIMEOUT_MS = 20000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*'
};

const MB_HEADERS = {
  'Accept': 'application/json',
  'Referer': MB + '/',
  'Origin': MB,
  'User-Agent': UA,
  'X-Client-Info': '{"timezone":"Asia/Dhaka"}',
  'X-Vip-Restrict': '0',
  'X-No-High-Risk-Restrict': '1',
  'X-Request-Lang': 'en',
  'X-Forwarded-For': '103.106.238.10',
  'X-Real-IP': '103.106.238.10'
};

// MovieBox mirrors: if the main host rate-limits (HTTP 429), fall through to the next.
const MB_BASES = [
  MB_API,
  'https://themoviebox.xyz/wefeed-h5api-bff',
  'https://moviebox01.com/wefeed-h5api-bff',
  'https://moviebox.ph/wefeed-h5api-bff'
];

async function mbGetJson(path) {
  let lastError = null;
  for (const base of MB_BASES) {
    try {
      const origin = base.replace(/\/wefeed-h5api-bff$/, '');
      const headers = { ...MB_HEADERS, Referer: origin + '/', Origin: origin };
      return await getJson(base + path, headers);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error('MovieBox request failed.');
}

const MLBD_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9'
};

// TMDB key: set Cloudflare env TMDB_API_KEY, or paste your own free TMDB key here.
// (DooFlix-style remote config equivalent; their keys are encrypted server-side and not reusable.)
const TMDB_FALLBACK_KEY = '2031fc6128a95c53452ba031747a1cdf';
// Stremio addon base URLs (without trailing /manifest.json). Set env
// STREMIO_ADDON_URLS (comma-separated) or list your addon(s) here.
const STREMIO_ADDONS_FALLBACK = [
  // 'https://your-stremio-addon.example.com',
];
const TMDB = 'https://api.themoviedb.org/3';
let ENV = {};

function tmdbKey() {
  return String(ENV.TMDB_API_KEY || TMDB_FALLBACK_KEY || '').trim();
}

function stremioAddons() {
  const fromEnv = String(ENV.STREMIO_ADDON_URLS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const list = fromEnv.length ? fromEnv : STREMIO_ADDONS_FALLBACK;
  return list.map((u) => String(u).replace(/\/manifest\.json$/i, '').replace(/\/+$/, '')).filter(Boolean);
}

async function tmdbGet(path) {
  const key = tmdbKey();
  if (!key) throw new Error('TMDB API key is not configured. Add your TMDB key in functions/api/movies.js (TMDB_FALLBACK_KEY) or set TMDB_API_KEY in Cloudflare.');
  const sep = path.includes('?') ? '&' : '?';
  return getJson(TMDB + path + sep + 'api_key=' + encodeURIComponent(key) + '&language=en-US', { 'User-Agent': UA, 'Accept': 'application/json' });
}

function tmdbImg(p, size) {
  return p ? 'https://image.tmdb.org/t/p/' + size + p : '';
}

function tmdbCard(r, hintType) {
  const media = r.media_type || hintType || 'movie';
  const date = r.release_date || r.first_air_date || '';
  return {
    id: 'tmdb-' + r.id,
    tmdbId: r.id,
    source: 'tmdb',
    title: String(r.title || r.name || 'Untitled'),
    poster: tmdbImg(r.poster_path, 'w500'),
    backdrop: tmdbImg(r.backdrop_path, 'w780'),
    year: String(date).slice(0, 4),
    rating: r.vote_average ? Number(r.vote_average).toFixed(1) : '',
    language: String(r.original_language || '').toUpperCase(),
    type: media === 'tv' ? 'Series' : 'Movie',
    mediaType: media,
    pop: r.popularity || 0,
    views: '',
    updated: ''
  };
}

async function tmdbHome() {
  const [trending, popMovies, topMovies, popTv] = await Promise.all([
    tmdbGet('/trending/all/week'),
    tmdbGet('/movie/popular'),
    tmdbGet('/movie/top_rated'),
    tmdbGet('/tv/popular')
  ]);
  const rows = [
    { title: 'Trending Now', items: (trending.results || []).slice(0, 20).map((r) => tmdbCard(r)) },
    { title: 'Popular Movies', items: (popMovies.results || []).slice(0, 20).map((r) => tmdbCard(r, 'movie')) },
    { title: 'Top Rated Movies', items: (topMovies.results || []).slice(0, 20).map((r) => tmdbCard(r, 'movie')) },
    { title: 'Popular Series', items: (popTv.results || []).slice(0, 20).map((r) => tmdbCard(r, 'tv')) }
  ].filter((r) => r.items.length);
  return { ok: true, source: 'tmdb', rows };
}

async function tmdbSearch(q) {
  if (!q) return { ok: true, source: 'tmdb', cards: [] };
  const d = await tmdbGet('/search/multi?query=' + encodeURIComponent(q) + '&include_adult=false');
  const cards = (d.results || []).filter((r) => r.media_type === 'movie' || r.media_type === 'tv').map((r) => tmdbCard(r));
  return { ok: true, source: 'tmdb', cards: cards.slice(0, 60), query: q };
}

async function tmdbDiscover(g) {
  const genre = String(g || '').trim();
  if (!/^\d{1,3}$/.test(genre)) throw new Error('Invalid genre id.');
  const [m, t] = await Promise.all([
    tmdbGet('/discover/movie?with_genres=' + genre + '&sort_by=popularity.desc&include_adult=false'),
    tmdbGet('/discover/tv?with_genres=' + genre + '&sort_by=popularity.desc&include_adult=false')
  ]);
  const cards = [
    ...((m.results || []).map((r) => tmdbCard(r, 'movie'))),
    ...((t.results || []).map((r) => tmdbCard(r, 'tv')))
  ];
  cards.sort((a, b) => (b.pop || 0) - (a.pop || 0));
  return { ok: true, source: 'tmdb', genre: genre, cards: cards.slice(0, 60) };
}

async function tmdbDetail(type, id) {
  const media = type === 'tv' ? 'tv' : 'movie';
  if (!/^\d+$/.test(String(id || ''))) throw new Error('Invalid TMDB id.');
  const [d, ext, credits, videos] = await Promise.all([
    tmdbGet('/' + media + '/' + id),
    tmdbGet('/' + media + '/' + id + '/external_ids').catch(() => ({})),
    tmdbGet('/' + media + '/' + id + '/credits').catch(() => ({})),
    tmdbGet('/' + media + '/' + id + '/videos').catch(() => ({ results: [] }))
  ]);
  const vids = videos.results || [];
  const trailer = vids.find((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser')) || vids.find((v) => v.site === 'YouTube');
  return {
    ok: true,
    source: 'tmdb',
    detail: {
      tmdbId: Number(id),
      mediaType: media,
      imdbId: ext.imdb_id || '',
      title: d.title || d.name || 'Untitled',
      poster: tmdbImg(d.poster_path, 'w500'),
      backdrop: tmdbImg(d.backdrop_path, 'w1280'),
      description: d.overview || '',
      rating: d.vote_average ? Number(d.vote_average).toFixed(1) : '',
      year: String(d.release_date || d.first_air_date || '').slice(0, 4),
      language: String(d.original_language || '').toUpperCase(),
      type: media === 'tv' ? 'Series' : 'Movie',
      genres: (d.genres || []).map((g) => g.name),
      cast: ((credits.cast || []).slice(0, 12)).map((p) => p.name).filter(Boolean),
      trailer: trailer ? trailer.key : '',
      seasons: media === 'tv' ? (d.seasons || []).filter((s) => s.season_number > 0).map((s) => ({ season: s.season_number, episodes: s.episode_count || 0 })) : []
    }
  };
}

async function stremioStream(type, id) {
  const media = type === 'series' ? 'series' : 'movie';
  const sid = String(id || '').trim();
  if (!/^tt\d+(:\d+:\d+)?$/.test(sid)) {
    return { ok: true, source: 'stremio', streams: [], notice: 'This title has no IMDb ID for Stremio lookup.' };
  }
  const addons = stremioAddons();
  if (!addons.length) {
    return { ok: true, source: 'stremio', streams: [], notice: 'No Stremio addon configured. Add an addon URL in functions/api/movies.js (STREMIO_ADDONS_FALLBACK) or set STREMIO_ADDON_URLS in Cloudflare env.' };
  }
  const found = [];
  for (const base of addons) {
    try {
      const data = await getJson(base + '/stream/' + media + '/' + encodeURIComponent(sid) + '.json', { 'User-Agent': UA, 'Accept': 'application/json' });
      (data.streams || []).forEach((s) => {
        const url = String(s.url || '').trim();
        if (!/^https?:\/\//i.test(url)) return; // torrent/magnet streams cannot play in a browser
        const label = [s.name, s.title].filter(Boolean).join(' ');
        const qm = label.match(/(\d{3,4})p/i);
        found.push({
          url: url,
          name: s.name || 'Stream',
          title: s.title || '',
          quality: qm ? qm[1] + 'p' : (s.quality || ''),
          type: /\.m3u8($|\?)/i.test(url) ? 'hls' : 'mp4'
        });
      });
    } catch (e) {}
  }
  return { ok: true, source: 'stremio', streams: found, notice: found.length ? '' : 'No direct stream found from the configured addon(s) right now.' };
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' }
  });
}

function fail(message, status) {
  return json({ ok: false, error: String(message || 'Request failed.') }, status || 500);
}

async function getText(url, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { headers: headers || {}, signal: controller.signal, redirect: 'follow' });
    if (!r.ok) throw new Error('Upstream HTTP ' + r.status);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url, headers) {
  return JSON.parse(await getText(url, headers));
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&ndash;/g, '-')
    .replace(/&mdash;/g, '-')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/\s+/g, ' ')
    .trim();
}

// ------------------------------------------------------------
// MovieLinkBD HTML parsing
// ------------------------------------------------------------
function parseMlbdCards(html) {
  const cards = [];
  const seen = new Set();
  const cardRe = /<div class="movie-card"[\s\S]*?(?=<div class="movie-card"|<\/div>\s*<\/div>\s*<\/div>|$)/g;
  const hrefRe = /href="(\/(?:movie|series|anime|drama)\/[A-Za-z0-9_-]+)"/;
  const titleRe = /class="title"[^>]*>([\s\S]*?)<\/a>/;
  // The real poster lives in data-src; src is only a tiny inline placeholder.
  const imgRe = /<img[^>]*?\bdata-src="([^"]+)"/i;
  const imgFallbackRe = /<img[^>]*?\bsrc="([^"]+)"/i;
  const qualRe = /class="quality"[^>]*>([\s\S]*?)<\/span>/;
  const langRe = /class="language"[^>]*>([\s\S]*?)<\/span>/;
  const typeRe = /class="type[^"]*"[^>]*>([\s\S]*?)<\/span>/;
  const viewsRe = /class="views-badge-top"[^>]*>([\s\S]*?)<\/span>/;
  const timeRe = /class="upload-time"[^>]*>([\s\S]*?)<\/div>/;

  let block;
  while ((block = cardRe.exec(html)) && cards.length < 120) {
    const h = block[0].match(hrefRe);
    if (!h || seen.has(h[1])) continue;
    seen.add(h[1]);
    const t = block[0].match(titleRe);
    const im = block[0].match(imgRe);
    const q = block[0].match(qualRe);
    const l = block[0].match(langRe);
    const ty = block[0].match(typeRe);
    const v = block[0].match(viewsRe);
    const tm = block[0].match(timeRe);
    let poster = im ? im[1] : '';
    if (!poster) {
      const im2 = block[0].match(imgFallbackRe);
      poster = im2 ? im2[1] : '';
    }
    if (poster.startsWith('data:')) poster = '';
    cards.push({
      id: h[1].split('/').pop(),
      slug: h[1],
      source: 'mlbd',
      title: decodeEntities(t ? t[1] : h[1].split('/').pop()),
      poster: poster,
      quality: decodeEntities(q ? q[1] : ''),
      language: decodeEntities(l ? l[1] : ''),
      type: decodeEntities(ty ? ty[1] : ''),
      views: decodeEntities(v ? v[1] : ''),
      updated: decodeEntities(tm ? tm[1].replace(/<[^>]+>/g, ' ') : ''),
      url: MLBD + h[1]
    });
  }

  // Fallback for markup variants: just collect catalogue links in order.
  if (!cards.length) {
    const re = /href="(\/(?:movie|series|anime)\/[A-Za-z0-9_-]+)"/g;
    let m;
    while ((m = re.exec(html)) && cards.length < 120) {
      const slug = m[1];
      if (seen.has(slug)) continue;
      seen.add(slug);
      cards.push({ id: slug.split('/').pop(), slug, source: 'mlbd', title: slug.split('/').pop(), poster: '', url: MLBD + slug });
    }
  }
  return cards;
}

// Brace-balanced extraction of `window.__PD2 = {...}` from a player page.
function extractPd2(html) {
  const at = html.indexOf('window.__PD2');
  if (at < 0) return null;
  const eq = html.indexOf('{', at);
  if (eq < 0) return null;
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let i = eq; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) return null;
  try { return JSON.parse(html.slice(eq, end)); } catch (e) { return null; }
}

// ------------------------------------------------------------
// MovieBox JSON parsing
// ------------------------------------------------------------
function mbSubject(sub) {
  if (!sub) return null;
  const cover = sub.cover || sub.image || {};
  return {
    id: String(sub.subjectId || sub.id || ''),
    source: 'mb',
    title: String(sub.title || sub.name || 'Untitled'),
    poster: String(cover.url || cover.thumbnail || ''),
    backdrop: String(cover.url || ''),
    year: String(sub.releaseDate || sub.year || '').slice(0, 4),
    genre: String(sub.genre || ''),
    type: sub.subjectType === 1 ? 'Movie' : sub.subjectType === 2 ? 'Series' : 'Video',
    rating: sub.imdbRatingValue || '',
    description: String(sub.description || '')
  };
}

function parseMbHome(data) {
  const rows = [];
  const seen = new Set();
  for (const sec of ((data && data.operatingList) || [])) {
    if (sec.type === 'CUSTOM' || sec.type === 'SPORT_LIVE') continue;
    let subjects = sec.subjects || [];
    if (!subjects.length && sec.banner && sec.banner.items && sec.banner.items.length) {
      subjects = sec.banner.items.map((i) => i.subject || i).filter(Boolean);
    }
    const items = subjects.map(mbSubject).filter((x) => x && x.id && !seen.has(x.id));
    items.forEach((x) => seen.add(x.id));
    if (items.length) {
      rows.push({
        title: String(sec.title || 'Featured').replace(/^[^\w\u0980-\u09FF]+/, ''),
        type: sec.type,
        items: items.slice(0, 30)
      });
    }
  }
  return rows;
}

function parseMbDetail(data) {
  const s = data && data.subject;
  if (!s) return null;
  const base = mbSubject(s) || {};
  const res = (data && data.resource) || {};
  const seasons = Array.isArray(res.seasons) ? res.seasons.map((x) => ({
    season: x.se,
    maxEp: x.maxEp,
    resolutions: (x.resolutions || []).map((r) => r.resolution)
  })) : [];
  return {
    ...base,
    description: base.description || (data.metadata && data.metadata.description) || '',
    country: s.countryName || '',
    languages: s.subtitles || '',
    cast: ((data.stars) || []).slice(0, 12).map((p) => p.name).filter(Boolean),
    seasons,
    source: 'mb'
  };
}

// ------------------------------------------------------------
// Actions
// ------------------------------------------------------------
async function mlbdHome() {
  const html = await getText(MLBD + '/', MLBD_HEADERS);
  return { ok: true, source: 'mlbd', cards: parseMlbdCards(html) };
}

async function mlbdSearch(q) {
  if (!q) return { ok: true, source: 'mlbd', cards: [] };
  const html = await getText(MLBD + '/search?q=' + encodeURIComponent(q), MLBD_HEADERS);
  return { ok: true, source: 'mlbd', cards: parseMlbdCards(html), query: q };
}

async function mlbdGenre(g) {
  const genre = String(g || '').toLowerCase().trim();
  if (!/^[a-z][a-z-]{1,20}$/.test(genre)) throw new Error('Invalid genre.');
  const html = await getText(MLBD + '/genre/' + encodeURIComponent(genre), MLBD_HEADERS);
  return { ok: true, source: 'mlbd', genre: genre, cards: parseMlbdCards(html) };
}

async function mlbdDetail(slug) {
  if (!/^\/(?:movie|series|anime|drama)\/[A-Za-z0-9_-]+$/.test(slug)) throw new Error('Invalid movie link.');
  const html = await getText(MLBD + slug, MLBD_HEADERS);
  const titleMatch = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i)
    || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
    || html.match(/<title>([\s\S]*?)<\/title>/i);
  const posterMatch = html.match(/<meta[^>]+property="og:image"[^>]+content="(https:\/\/img\.movielinkapp\.com\/[^"]+)"/i)
    || html.match(/--pz:url\((https:\/\/img\.movielinkapp\.com\/[^)]+)\)/i);
  const iframeMatch = html.match(/<iframe[^>]+src="(\/p\/[A-Za-z0-9_-]+)"/);
  const trailer = html.match(/data-mlbd-trailer="([A-Za-z0-9_-]+)"/);
  const title = decodeEntities(titleMatch ? titleMatch[1] : 'Movie').replace(/\s*\|\s*MovieLinkBD.*$/i, '').replace(/\s*Download\s*$/i, '');
  return {
    ok: true,
    source: 'mlbd',
    title: title,
    poster: posterMatch ? posterMatch[1] : '',
    playerToken: iframeMatch ? iframeMatch[1].slice(3) : '',
    trailer: trailer ? trailer[1] : '',
    url: MLBD + slug
  };
}

async function mlbdStream(token) {
  if (!/^[A-Za-z0-9_-]+$/.test(token || '')) throw new Error('Invalid player token.');
  const html = await getText(MLBD + '/p/' + token, Object.assign({}, MLBD_HEADERS, { Referer: MLBD + '/' }));
  const pd = extractPd2(html);
  if (!pd) throw new Error('This item is not ready to stream yet.');
  const episodes = Array.isArray(pd.episodes) ? pd.episodes.map((e, i) => ({
    label: String(e.label || ('Episode ' + (i + 1))),
    number: e.number != null ? e.number : i,
    master: String(e.master || ''),
    mp4: String(e.mp4 || ''),
    subs: Array.isArray(e.subs) ? e.subs.map((s) => ({ label: String(s.label || ''), lang: String(s.lang || ''), url: String(s.url || '') })).filter((s) => s.url) : []
  })) : [];
  return {
    ok: true,
    source: 'mlbd',
    title: pd.title || '',
    poster: pd.poster || '',
    master: String(pd.master || ''),
    mp4: String(pd.mp4 || ''),
    episodes,
    subtitles: pd.subs || [],
    audio: pd.audio || [],
    notready: !!pd.notready
  };
}

async function mbHome() {
  const data = await mbGetJson('/home');
  return { ok: true, source: 'mb', rows: parseMbHome(data.data || data) };
}

async function mbSearch(q) {
  if (!q) return { ok: true, source: 'mb', cards: [] };
  // The upstream "everyone-search" endpoint returns titles only (no ids), so
  // search the catalog we can actually open: the home rows carry full ids,
  // posters and genres.
  const data = await mbGetJson('/home');
  const rows = parseMbHome(data.data || data);
  const needle = q.toLowerCase();
  const seen = new Set();
  const cards = [];
  rows.forEach((row) => row.items.forEach((item) => {
    const hay = (item.title + ' ' + (item.genre || '')).toLowerCase();
    if (!seen.has(item.id) && hay.indexOf(needle) >= 0) {
      seen.add(item.id);
      cards.push(item);
    }
  }));
  return { ok: true, source: 'mb', cards: cards.slice(0, 60), query: q };
}

async function mbDetail(id) {
  if (!/^\d+$/.test(id || '')) throw new Error('Invalid movie id.');
  const data = await mbGetJson('/detail?subjectId=' + encodeURIComponent(id));
  const d = parseMbDetail(data.data || data);
  if (!d) throw new Error('Movie not found.');
  return { ok: true, source: 'mb', detail: d };
}

async function mbStream(id, seep) {
  if (!/^\d+$/.test(id || '')) throw new Error('Invalid movie id.');
  const safeSeep = /^[A-Za-z0-9_,|\-]{1,24}$/.test(seep || '') ? seep : '';
  const data = await mbGetJson('/subject/play?subjectId=' + encodeURIComponent(id) + (safeSeep ? '&seep=' + encodeURIComponent(safeSeep) : ''));
  const d = data.data || {};
  const streams = [].concat(d.streams || [], d.hls || [], d.dash || []);
  const clean = streams.map((s) => ({
    url: String(s.url || s.playUrl || s.src || ''),
    resolution: s.resolution || s.quality || '',
    type: s.type || (String(s.url || '').includes('.m3u8') ? 'hls' : 'mp4'),
    name: s.name || s.title || ''
  })).filter((s) => s.url);
  return {
    ok: true,
    source: 'mb',
    streams: clean,
    hasResource: !!d.hasResource,
    locked: !!d.vipLocked,
    notice: clean.length ? '' : 'No free stream is available for this item right now.'
  };
}

export async function onRequest(context) {
  const { request } = context;
  ENV = context.env || {};
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const url = new URL(request.url);
  const action = String(url.searchParams.get('action') || '').toLowerCase();
  const q = String(url.searchParams.get('q') || '').trim();
  const id = String(url.searchParams.get('id') || '').trim();
  const slug = String(url.searchParams.get('slug') || '').trim();
  const token = String(url.searchParams.get('token') || '').trim();
  const seep = String(url.searchParams.get('seep') || '').trim();
  const g = String(url.searchParams.get('g') || '').trim();
  const type = String(url.searchParams.get('type') || '').toLowerCase();

  try {
    switch (action) {
      case 'mlbd-home': return json(await mlbdHome());
      case 'mlbd-search': return json(await mlbdSearch(q));
      case 'mlbd-genre': return json(await mlbdGenre(g));
      case 'mlbd-detail': return json(await mlbdDetail(slug));
      case 'mlbd-stream': return json(await mlbdStream(token));
      case 'mb-home': return json(await mbHome());
      case 'mb-search': return json(await mbSearch(q));
      case 'mb-detail': return json(await mbDetail(id));
      case 'mb-stream': return json(await mbStream(id, seep));
      case 'tmdb-home': return json(await tmdbHome());
      case 'tmdb-search': return json(await tmdbSearch(q));
      case 'tmdb-discover': return json(await tmdbDiscover(g));
      case 'tmdb-detail': return json(await tmdbDetail(type, id));
      case 'stremio-stream': return json(await stremioStream(type, id));
      default: return fail('Unknown movies action.', 400);
    }
  } catch (e) {
    return fail((e && e.message) || 'Movies request failed.', 502);
  }
}
