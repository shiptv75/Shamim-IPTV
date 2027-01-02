// ============================================================
// SHAMIM IPTV — app.js
// ============================================================

const M3U_URL_SHIPTV = "https://raw.githubusercontent.com/shiptv75/SHIPTV/refs/heads/main/playlist.m3u";
const M3U_URL_KBTV = "https://iptv-kbtvpro.vercel.app/Bangladesh/isp/best/kb.m3u8";
const M3U_URL_NEWISP = "https://iptv-kbtvpro.vercel.app/new/isp/Bangladesh/kb.m3u";
const M3U_URL_XNIPTV = "https://raw.githubusercontent.com/tvbd/m3uplayer/refs/heads/main/m3u/xniptv.m3u";
const M3U_URL_NAFITV = "https://raw.githubusercontent.com/nfiptv24-max/NAFITV/refs/heads/main/Nafitv24.m3u";
const M3U_URL_Skytop = "https://raw.githubusercontent.com/shiptv75/skytop/refs/heads/main/playlist.m3u";
const M3U_URL_JAGOBD = "https://raw.githubusercontent.com/sm-monirulislam/jago_bd_auto_update_playlist-/refs/heads/main/jago_bd.m3u";
const M3U_URL_BDIX = "https://raw.githubusercontent.com/iptvmaxmupro/Iptvmaxm3upro/refs/heads/main/BDIX%20SUPER%20FAST%20.m3u";

// ---- Live Events playlists (rendered in their own auto-scrolling "Live Events" bar) ----
const M3U_URL_TAPMAD = "https://gist.githubusercontent.com/albatr0ssss/3cff7a26be49b1d352c15f615067e7cd/raw/tapmad_bd.m3u";
const M3U_URL_FANCODE = "https://raw.githubusercontent.com/sportlive18/Fancode-New-Auto-Update/refs/heads/main/fancode.m3u";
const M3U_URL_FANCODE_BD = "https://raw.githubusercontent.com/srhady/Fancode-bd/refs/heads/main/main_playlist.json";
const M3U_URL_SONYLIV = "https://raw.githubusercontent.com/srhady/sonyliv_X_prime/refs/heads/main/live.m3u";

const M3U_SOURCES = [
  { url: M3U_URL_SHIPTV, type: "m3u", source: "SHIPTV" },
  { url: M3U_URL_KBTV, type: "m3u", source: "KBTV" },
  { url: M3U_URL_NEWISP, type: "m3u", source: "NEWISP" },
  { url: M3U_URL_XNIPTV, type: "m3u", source: "XNIPTV" },
  { url: M3U_URL_NAFITV, type: "m3u", source: "NafiTV" },
  { url: M3U_URL_Skytop, type: "m3u", source: "SkyTop" },
  { url: M3U_URL_JAGOBD, type: "m3u", source: "JagoBD" },
  { url: M3U_URL_FANCODE, type: "m3u", source: "FanCode" },
  { url: M3U_URL_FANCODE_BD, type: "json", source: "FanCode_BD" },
  { url: M3U_URL_TAPMAD, type: "m3u", source: "TapMad" },
  { url: M3U_URL_SONYLIV, type: "m3u", source: "SonyLiv" },
  { url: M3U_URL_BDIX, type: "m3u", source: "BDIX Super Fast" },
];
const SOURCE_NAMES = M3U_SOURCES.map((s) => s.source);

// ---- Built-in extra channels ----
// Streams hand-added here (because they are not in any remote playlist) are
// appended to the SHIPTV source text so they parse, merge, probe and play like
// normal playlist entries. Duplicate URLs are ignored by mergeAllChannels, so
// adding a channel that later appears in the remote playlist is harmless.
const BUILTIN_EXTRA_CHANNELS_M3U =
  '#EXTINF:-1 tvg-logo="https://raw.githubusercontent.com/AsimDipto/Logo-box/main/Bangladesh/t-sports-bd.png" group-title="Sports",T Sports\n' +
  "https://tvsen5.aynaott.com/Tndtrtnudrnurtmu/index.m3u8\n" +
  // Obiram TV's 720p HLS worker checks Origin/Referer, so serve it through our
  // own proxy. The proxy rewrites master -> variant -> segment URLs itself.
  "https://shamimiptv.pages.dev/api/proxy?url=https%3A%2F%2Fay-obiram.emonsa4.workers.dev%2Ft-sports-hd.m3u8\n";

// Any channel carrying one of these source tags shows up in the "Live Events" bar
const LIVE_EVENTS_SOURCE_TAGS = new Set([
  "TapMad",
  "FanCode",
  "FanCode_BD",
  "SonyLiv",

]);
// Wraps a real stream URL through the site's own proxy (adds CORS headers and
// spoofs Referer/Origin — what Referer-protected CDNs like FanCode need).
// Used ONLY for URLs from PROXY_SOURCES (see playbackUrl below): routing every
// stream through it earlier broke far more channels than it fixed.
const STREAM_PROXY_BASE = "https://shamimiptv.pages.dev/api/proxy?url=";
// Vercel's /api/proxy runs outside Cloudflare, so it can reach plain-HTTP
// stream hosts whose CDN blocks Cloudflare egress (e.g. KBTV's IP host).
const ALT_PROXY_BASE = "https://shiptv.vercel.app/api/proxy?url=";
const PROXY_BASES = [STREAM_PROXY_BASE, ALT_PROXY_BASE];
function proxyWrapStream(url) {
  if (!url) return url;
  return STREAM_PROXY_BASE + encodeURIComponent(url);
}
function isProxyUrl(url) {
  return typeof url === "string" && PROXY_BASES.some((base) => url.startsWith(base));
}

// Per-SOURCE proxying (not blanket). Streams from these sources are played
// through the proxy because their CDN rejects direct browser requests
// (FanCode's signed fancode.com links have no CORS headers and check
// Referer) — this is exactly what the old playlist=fancode proxy route used
// to do for them before the proxy was removed. Override from admin-config.json
// with "proxySources": [...] ; use [] to turn it off completely.
let PROXY_SOURCES = new Set(["FanCode", "FanCode_BD", "TapMad", "SonyLiv", "BDIX Super Fast"]);
const PROXIED_URLS = new Set(); // raw stream URLs that came from a PROXY_SOURCES playlist

// DASH streams carry their ClearKey kid/key in the M3U's #KODIPROP lines. Keep
// that metadata beside the raw URL so the player, checker and probe can all use
// it without changing the shape of a channel card.
const DASH_META = new Map();
const DASH_BLOB_CACHE = new Map();

function rememberDashMeta(url, meta) {
  if (!url || !meta || !Object.keys(meta).length) return;
  DASH_META.set(url, { ...(DASH_META.get(url) || {}), ...meta });
}
function dashMetaFor(url) {
  return DASH_META.get(url) || null;
}
function isDashUrl(url) {
  const meta = dashMetaFor(url);
  return /\.mpd(?:[?#]|$)/i.test(String(url || "")) ||
    (meta && (meta.manifestType === "mpd" || meta.licenseType === "clearkey"));
}

// These hosts publish http:// streams without CORS headers. The Vercel proxy
// rewrites their manifests AND segments through itself, so both probing and
// playback work from an HTTPS page/WebView.
const ALT_PROXY_HOSTS = new Set(["103.151.60.184"]);
function needsAltProxy(url) {
  try {
    const u = new URL(url);
    return ALT_PROXY_HOSTS.has(u.hostname.toLowerCase());
  } catch { return false; }
}

function playbackUrl(url) {
  // DASH CDNs already send CORS headers; our Cloudflare proxy blocks their
  // host, and a proxied manifest would break every relative segment URL.
  if (isDashUrl(url)) return url;
  if (PROXIED_URLS.has(url)) return proxyWrapStream(url);
  if (needsAltProxy(url)) return ALT_PROXY_BASE + encodeURIComponent(url);
  return url;
}
function realUrl(url) {
  for (const base of PROXY_BASES) {
    if (url && url.startsWith(base)) {
      const tail = url.slice(base.length).replace(/&raw=1$/, "");
      try { return decodeURIComponent(tail); } catch {}
    }
  }
  return url;
}

// ---- DASH / ClearKey helpers ----
// Kodi writes ClearKey keys as hex KID:KEY. EME wants unpadded base64url.
function dashHexToB64u(hex) {
  const h = String(hex || "").replace(/[^0-9a-f]/gi, "");
  if (!h || h.length % 2) return "";
  const bytes = new Uint8Array(h.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  let s = "";
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function dashClearKeys(license) {
  const parts = String(license || "").split(":");
  if (parts.length < 2) return null;
  const kid = dashHexToB64u(parts[0]);
  const key = dashHexToB64u(parts[1]);
  return kid && key ? { [kid]: key } : null;
}
function dashXmlEscape(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Some SonyLIV MPDs advertise only Widevine/PlayReady even though the M3U
// supplies a working ClearKey key. dash.js will not pick ClearKey unless the
// manifest mentions it, so add that descriptor and an absolute BaseURL before
// handing the manifest over. Blob URLs are cached: the manifest is tiny and
// this avoids recreating (and forgetting to revoke) one per channel switch.
async function dashResolvedSource(rawUrl) {
  const meta = dashMetaFor(rawUrl) || {};
  if (meta.licenseType !== "clearkey" || !meta.licenseKey) return { url: rawUrl, keys: null };
  const keys = dashClearKeys(meta.licenseKey);
  if (!keys) return { url: rawUrl, keys: null };

  const cacheKey = rawUrl + "|" + meta.licenseKey;
  if (DASH_BLOB_CACHE.has(cacheKey)) return DASH_BLOB_CACHE.get(cacheKey);

  try {
    const res = await fetch(rawUrl, { cache: "no-store" });
    if (!res.ok) throw new Error("mpd http-" + res.status);
    let text = await res.text();
    if (!/<MPD\b/i.test(text)) throw new Error("not an MPD");

    if (!/xmlns:clearkey=/i.test(text)) {
      text = text.replace(/<MPD\b/, '<MPD xmlns:clearkey="http://dashif.org/guidelines/clearKey"');
    }
    const base = dashXmlEscape(new URL(".", rawUrl).href);
    text = text.replace(/(<MPD\b[^>]*>)/, '$1<BaseURL serviceLocation="shamimiptv">' + base + "</BaseURL>");

    const clearKeyTag = '<ContentProtection value="ClearKey1.0" schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e">' +
      '<clearkey:Laurl Lic_type="EME-1.0">https://clearkey.invalid/launch</clearkey:Laurl></ContentProtection>';
    text = text.replace(/(<AdaptationSet\b[^>]*>)/g, "$1" + clearKeyTag);

    const out = { url: URL.createObjectURL(new Blob([text], { type: "application/dash+xml" })), keys };
    DASH_BLOB_CACHE.set(cacheKey, out);
    return out;
  } catch {
    return { url: rawUrl, keys };
  }
}

// Shared dash.js loader for the main player, split view, Tools checker and
// admin preview. Returns a small controller with destroy()/quality methods so
// callers do not need to know how the MPD was prepared.
function dashAttach(video, rawUrl, opts = {}) {
  let stopped = false;
  let player = null;
  const controller = {
    destroy() {
      stopped = true;
      if (player) { try { player.reset(); } catch {} }
      player = null;
    },
    getRepresentations(kind) {
      if (!player || typeof player.getRepresentationsByType !== "function") return [];
      try { return player.getRepresentationsByType(kind) || []; } catch { return []; }
    },
    setAutoSwitchQualityFor(kind, on) {
      if (!player || typeof player.updateSettings !== "function") return;
      try { player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { [kind]: !!on } } } }); } catch {}
    },
    setQualityFor(kind, idx) {
      if (!player || typeof player.setRepresentationForTypeByIndex !== "function") return;
      try {
        this.setAutoSwitchQualityFor(kind, false);
        player.setRepresentationForTypeByIndex(kind, idx);
      } catch {}
    },
    seekToLive() {
      if (!player) return;
      try {
        if (typeof player.seekToPresentationTime === "function") player.seekToPresentationTime();
        else if (typeof player.seekToOriginalLive === "function") player.seekToOriginalLive();
      } catch {}
    },
  };

  if (!(window.dashjs && dashjs.MediaPlayer)) {
    if (opts.onError) opts.onError("dash.js not loaded");
    return controller;
  }

  dashResolvedSource(rawUrl).then((src) => {
    if (stopped || !video) return;
    player = dashjs.MediaPlayer().create();
    if (src.keys) {
      try { player.setProtectionData({ "org.w3.clearkey": { clearkeys: src.keys, priority: 1 } }); } catch {}
    }
    if (opts.settings) {
      try { player.updateSettings(opts.settings); } catch {}
    }
    const E = dashjs.MediaPlayer.events || {};
    const announceLevels = () => { if (!stopped && opts.onLevels) opts.onLevels(controller, player); };
    if (E.STREAM_INITIALIZED) player.on(E.STREAM_INITIALIZED, announceLevels);
    if (E.QUALITY_CHANGE_RENDERED) player.on(E.QUALITY_CHANGE_RENDERED, announceLevels);
    if (E.PLAYBACK_STARTED) player.on(E.PLAYBACK_STARTED, () => { if (!stopped && opts.onPlaying) opts.onPlaying(); });
    if (E.ERROR) player.on(E.ERROR, (e) => {
      if (stopped || !opts.onError) return;
      opts.onError(e && e.error ? e.error.message : "DASH error");
    });
    video.addEventListener("playing", () => { if (!stopped && opts.onPlaying) opts.onPlaying(); }, { once: true });
    try { player.initialize(video, src.url, opts.autoPlay !== false); }
    catch (e) { if (opts.onError) opts.onError(String(e && e.message || e)); }
  }).catch((e) => {
    if (!stopped && opts.onError) opts.onError(String(e && e.message || e));
  });

  return controller;
}

function dashFillQualitySelect(controller, sel) {
  if (!sel || !controller) return;
  const reps = controller.getRepresentations("video");
  if (!reps || !reps.length) return;
  sel.innerHTML = '<option value="-1">Auto</option>';
  reps.forEach((r, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = r.height ? r.height + "p" : (r.bitrate ? Math.round(r.bitrate / 1000) + " kbps" : "Level " + (i + 1));
    sel.appendChild(opt);
  });
  sel.disabled = reps.length <= 1;
}

const CORS_PROXIES = [
  (u) => u, // try direct first
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  // If all public proxies are down, use our own allowlisted proxy. Hosts not
  // in its allowlist simply answer 403 and are ignored by Promise.any.
  (u) => proxyWrapStream(u) + "&raw=1",
];

const LS_FAV = "obiram_favorites";

let CHANNELS = [];      // flat list {id,name,group,logo,sources[]}
let GROUPS = [];        // ordered unique group names
let currentChip = "all"; // 'all' | 'favs' | 'pinned' | category key
let currentSourceFilter = "all"; // 'all' | one of SOURCE_NAMES
let currentChannel = null;
let hls = null;
let mpegtsPlayer = null;
let currentSourceIndex = 0;
let retryTimer = null;

// ---- Player engine state (ported from Shamim IPTV Blogger theme) ----
let activeHlsEngineInstance = null;
let activeMpegtsInstance = null;
let activeDashInstance = null;
let currentStreamUrl = null;
let cvCurrentEngine = "auto"; // 'auto' | 'hls' | 'mpegts' | 'native'
let activeChannelIndex = -1;
let currentServerList = [];
let currentServerIndex = 0;
let cvIsSeeking = false;
let cvControlsTimer = null;
let cvStallTimer = null;
let cvVideoCheckTimer = null;
let mainFloat = null; // auto-float (mini player) controller for the main pane

// The user's OWN volume/mute choice. Only the mute button, the volume slider
// and the keyboard shortcuts may change these — never the autoplay fallback —
// so a channel switch always restores what the user actually chose.
let cvUserVolume = 1;
let cvUserMuted = false;

// ---- Split-view (second channel) player state — a deliberately simpler,
// self-contained engine: no quality selector, no server-switch menu, no
// stall watchdog. Just load + play + mute + close. ----
let splitChannel = null;
let splitHlsInstance = null;
let splitMpegtsInstance = null;
let splitDashInstance = null;
let splitServerIndex = 0;
let splitStallTimer = null;

// ---------- Utility ----------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function toast(msg, ms = 2200) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), ms);
}

function slugify(str) {
  return (str || "chan")
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09FF]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function loadJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v || fallback;
  } catch {
    return fallback;
  }
}
function saveJSON(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

// =====================================================================
// ACCOUNTS (cross-device, server-backed)
// Accounts are stored in Cloudflare D1 via /api/auth (Pages Function).
// Passwords are hashed server-side (PBKDF2). The browser keeps only a
// session token + a local cache of favorites/history for fast UI.
const AUTH_USERS_KEY = "shamim_accounts_v1"; // legacy local accounts (migration only)
const AUTH_SESSION_KEY = "shamim_session_v1"; // local cache of current username
const AUTH_TOKEN_KEY = "shamim_auth_token_v1";
const AUTH_OPEN_FLAG = "shamim_open_account_v1";
const AUTH_RECENT_BASE = "shamim_last_watched_v1";
const MOVIES_FAV_BASE = "shamim_movies_favs_v1"; // Movies favorites (synced in D1 movies_fav_json)
const AUTH_API = "/api/auth";

let _accountWired = false;
let _userCacheReady = false;
let _cachedUser = null;
let _cachedIsAdmin = false;
let _channelOverrides = {};
const OVERRIDES_CACHE_KEY = "shamim_channel_overrides_v1";
// Active admin-mode toggle (only ever true for the signed-in admin account).
let _adminMode = false;

function isAdminUser() {
  if (!_cachedUser) return false;
  try {
    const ses = loadJSON(AUTH_SESSION_KEY, null);
    return !!(ses && ses.isAdmin);
  } catch { return _cachedIsAdmin; }
}
function adminModeOn() { return _adminMode && isAdminUser(); }

async function loadOverrides() {
  try {
    const cached = loadJSON(OVERRIDES_CACHE_KEY, null);
    if (cached && typeof cached === "object") _channelOverrides = cached;
  } catch {}
  applyOverridesToChannels();
  try {
    const r = await fetch(AUTH_API + "?action=overrides", { headers: { "Content-Type": "application/json" } });
    const data = await r.json().catch(() => null);
    if (data && data.ok && data.overrides) {
      _channelOverrides = data.overrides;
      try { saveJSON(OVERRIDES_CACHE_KEY, _channelOverrides); } catch {}
      applyOverridesToChannels();
      // The grid may already have rendered before overrides arrived; refresh it
      // so admin-hidden channels disappear (and NEW tags appear) right away.
      try { if (typeof applyFilters === "function") applyFilters(); } catch {}
    }
  } catch {}
}

function applyOverridesToChannels() {
  try {
    (typeof CHANNELS !== "undefined" && CHANNELS ? CHANNELS : []).forEach((ch) => {
      const ov = _channelOverrides[ch.id];
      ch._adminHidden = !!(ov && ov.hidden);
      if (ov && ov.isNew) ch.isNew = true;
      if (ov && ov.nameOverride) ch.name = ov.nameOverride;
      if (ov && ov.categoryOverride) ch.category = ov.categoryOverride;
      ch._sortOrder = ov ? (Number(ov.sortOrder) || 0) : 0;
    });
  } catch {}
}

async function setChannelOverride(channelId, patch) {
  const token = authToken();
  const r = await fetch(AUTH_API + "?action=admin-set", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ channelId, ...patch }),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data || !data.ok) throw new Error((data && data.error) || ("Request failed (" + r.status + ")"));
  if (data.overrides) {
    _channelOverrides = data.overrides;
    try { saveJSON(OVERRIDES_CACHE_KEY, _channelOverrides); } catch {}
    applyOverridesToChannels();
  }
  return data;
}

function authToken() { try { return String(localStorage.getItem(AUTH_TOKEN_KEY) || ""); } catch { return ""; } }
function setAuthToken(token) { try { if (token) localStorage.setItem(AUTH_TOKEN_KEY, String(token)); else localStorage.removeItem(AUTH_TOKEN_KEY); } catch {} }
function clearAuthSession() { try { localStorage.removeItem(AUTH_SESSION_KEY); } catch {} setAuthToken(""); _userCacheReady = false; _cachedUser = null; _cachedIsAdmin = false; }

async function authApi(action, payload, opts) {
  const options = opts || {};
  const headers = { "Content-Type": "application/json" };
  const token = authToken();
  if (token) headers.Authorization = "Bearer " + token;
  let res;
  try {
    res = await fetch(AUTH_API + "?action=" + encodeURIComponent(action), {
      method: options.method || "POST",
      headers,
      body: options.method === "GET" ? undefined : JSON.stringify(payload || {}),
    });
  } catch (e) {
    const err = new Error("Network error. Please check your internet connection.");
    err.offline = true; throw err;
  }
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!res.ok || !data || data.ok === false) {
    let msg = (data && data.error) || ("Request failed (" + res.status + ")");
    const unavailable = res.status === 404 || res.status === 405 || (res.status === 200 && !data.ok && /<!doctype html/i.test(text));
    if (unavailable) msg = "Account server is not active yet. Please wait for deploy/setup (Cloudflare D1 binding: DB).";
    const err = new Error(msg);
    err.status = res.status; err.data = data; err.unavailable = unavailable;
    // D1 not bound
    if (res.status === 500 && data && /Database is not configured/i.test(String(data.error||''))) { err.unavailable = true; err.needsSetup = true; }
    throw err;
  }
  return data;
}

function authLocalUsers() {
  const list = loadJSON(AUTH_USERS_KEY, []);
  return Array.isArray(list) ? list.filter((u) => u && typeof u.u === "string" && u.u) : [];
}
function authLocalFind(name) {
  const key = String(name||'').trim().toLowerCase();
  return authLocalUsers().find(u => String(u.u).toLowerCase()===key) || null;
}
function authLocalSave(list){ saveJSON(AUTH_USERS_KEY, list); }
function authLegacyHash(password, salt) {
  const text = salt + "::" + password;
  if (window.crypto && crypto.subtle && window.TextEncoder) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
      .then((buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join(""))
      .catch(() => authFallbackHash(text));
  }
  return Promise.resolve(authFallbackHash(text));
}
async function localRegister(name, pass) {
  const salt = authRandomSalt();
  const hash = await authLegacyHash(pass, salt);
  const list = authLocalUsers();
  if (list.find(u => String(u.u).toLowerCase()===name.toLowerCase())) throw new Error('That username is already taken on this device.');
  list.push({ u:name, salt, hash, at: Date.now() });
  authLocalSave(list);
  try {
    const guestFavs = loadJSON(LS_FAV, []);
    if (Array.isArray(guestFavs) && guestFavs.length) saveJSON(authKeyFor(LS_FAV, name), guestFavs);
    const guestHistory = loadJSON(AUTH_RECENT_BASE, []);
    if (Array.isArray(guestHistory) && guestHistory.length) saveJSON(authKeyFor(AUTH_RECENT_BASE, name), guestHistory);
  } catch {}
  saveJSON(AUTH_SESSION_KEY, { u:name, at: Date.now() });
  _userCacheReady = true; _cachedUser = name;
}
async function localLogin(name, pass) {
  const account = authLocalFind(name);
  if (!account) throw new Error('No local account found on this device. When server login is unavailable, only local accounts work.');
  const hash = await authLegacyHash(pass, account.salt);
  if (hash !== account.hash) throw new Error('Wrong password. Try again.');
  saveJSON(AUTH_SESSION_KEY, { u: account.u, at: Date.now() });
  _userCacheReady = true; _cachedUser = account.u;
}

function authUsers() { // legacy local-only (kept for backup import compatibility)
  const list = loadJSON(AUTH_USERS_KEY, []);
  return Array.isArray(list) ? list.filter((u) => u && typeof u.u === "string" && u.u) : [];
}
function authSaveUsers(list) { saveJSON(AUTH_USERS_KEY, list); }
function authFind(name) {
  const key = String(name || "").trim().toLowerCase();
  if (!key) return null;
  return authUsers().find((u) => u.u.toLowerCase() === key) || null;
}
function currentUser() {
  if (_userCacheReady) return _cachedUser;
  _userCacheReady = true;
  const session = loadJSON(AUTH_SESSION_KEY, null);
  const token = authToken();
  _cachedUser = (session && session.u && token) ? String(session.u) : null;
  if (session && session.u && !token) { try { localStorage.removeItem(AUTH_SESSION_KEY); } catch {} }
  return _cachedUser;
}
function authKeyFor(base, username) {
  return base + "::u:" + String(username || "").trim().toLowerCase();
}
function acctKey(base) {
  const user = currentUser();
  return user ? authKeyFor(base, user) : base;
}
function favKey() { return acctKey(LS_FAV); }
function recentKey() { return acctKey(AUTH_RECENT_BASE); }
// app-live-events.js asks for these so the homepage rows always use the
// signed-in account's favorites and history (guest data when logged out).
window.favKey = favKey;
window.recentKey = recentKey;
window.shamimScheduleAuthSync = scheduleAuthSync;
window.shamimCurrentUser = currentUser;
window.moviesFavKey = function () { const u = currentUser(); return u ? authKeyFor(MOVIES_FAV_BASE, u) : null; };

function authRandomSalt() {
  try {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return String(Date.now()) + Math.random().toString(16).slice(2);
  }
}
function authFallbackHash(text) {
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = ((h1 << 5) + h1 + c) >>> 0;
    h2 = ((h2 << 5) + h2 ^ c) >>> 0;
  }
  return "f" + h1.toString(16) + h2.toString(16);
}
function authHash(password, salt) {
  const text = salt + "::" + password;
  if (window.crypto && crypto.subtle && window.TextEncoder) {
    return crypto.subtle
      .digest("SHA-256", new TextEncoder().encode(text))
      .then((buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join(""))
      .catch(() => authFallbackHash(text));
  }
  return Promise.resolve(authFallbackHash(text));
}

function authEsc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function authTimeAgo(ts) {
  if (!ts) return "—";
  const diff = Math.max(0, Date.now() - Number(ts));
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return days + (days === 1 ? " day ago" : " days ago");
  if (hours > 0) return hours + (hours === 1 ? " hour ago" : " hours ago");
  if (mins > 0) return mins + (mins === 1 ? " minute ago" : " minutes ago");
  return "just now";
}

function updateAccountButton() {
  const user = currentUser();
  const btn = document.getElementById("accountBtn");
  const avatar = document.getElementById("accountBtnAvatar");
  const label = document.getElementById("accountBtnLabel");
  if (btn) {
    btn.title = user ? "My account — " + user : "Log in / create account";
    btn.classList.toggle("logged-in", !!user);
  }
  if (avatar) {
    avatar.innerHTML = user
      ? authEsc(user.slice(0, 1).toUpperCase())
      : '<i class="fa-regular fa-user"></i>';
  }
  if (label) label.textContent = user || "Log in";
  const admBtn = document.getElementById("adminModeBtn");
  if (admBtn) {
    admBtn.classList.toggle("hidden", !isAdminUser());
    admBtn.classList.toggle("on", adminModeOn());
    admBtn.setAttribute("aria-pressed", String(adminModeOn()));
  }
}

function openAuthModal(mode) {
  const modal = document.getElementById("authModal");
  if (!modal) return;
  modal.classList.remove("hidden");
  document.body.classList.add("auth-open");
  setAuthTab(mode === "register" ? "register" : "login");
  setTimeout(() => {
    const input = document.getElementById(mode === "register" ? "authRegUser" : "authLoginUser");
    if (input) input.focus();
  }, 60);
}
function closeAuthModal() {
  const modal = document.getElementById("authModal");
  if (modal) modal.classList.add("hidden");
  if (document.getElementById("accountModal")?.classList.contains("hidden")) {
    document.body.classList.remove("auth-open");
  }
}
function setAuthTab(mode) {
  const login = mode !== "register";
  document.getElementById("authTabLogin")?.classList.toggle("active", login);
  document.getElementById("authTabRegister")?.classList.toggle("active", !login);
  document.getElementById("authTabLogin")?.setAttribute("aria-selected", String(login));
  document.getElementById("authTabRegister")?.setAttribute("aria-selected", String(!login));
  document.getElementById("authLoginForm")?.classList.toggle("hidden", !login);
  document.getElementById("authRegisterForm")?.classList.toggle("hidden", login);
  const sub = document.getElementById("authSub");
  if (sub) {
    sub.textContent = login
      ? "Log in to unlock your favorites, watch history and more on any device."
      : "Create a free account - use the same account on phone and PC.";
  }
  const loginErr = document.getElementById("authLoginError");
  const regErr = document.getElementById("authRegError");
  if (loginErr) loginErr.textContent = "";
  if (regErr) regErr.textContent = "";
}

function authComplete(welcome) {
  try { sessionStorage.setItem(AUTH_OPEN_FLAG, "1"); } catch {}
  toast(welcome ? "Logged in - opening your account..." : "Logged out");
  setTimeout(() => location.reload(), 350);
}

async function onLoginSubmit(event) {
  event.preventDefault();
  const errorEl = document.getElementById("authLoginError");
  const nameInput = document.getElementById("authLoginUser");
  const passInput = document.getElementById("authLoginPass");
  const submitBtn = event.submitter || document.querySelector('#authLoginForm button[type="submit"]');
  const name = nameInput ? nameInput.value.trim() : "";
  const pass = passInput ? passInput.value : "";
  if (errorEl) errorEl.textContent = "";
  if (!name || !pass) {
    if (errorEl) errorEl.textContent = "Enter your username and password.";
    return;
  }
  if (submitBtn) submitBtn.disabled = true;
  try {
    const data = await authApi("login", { username: name, password: pass });
    authApplySession(data);
    try { sessionStorage.setItem(AUTH_OPEN_FLAG, "1"); } catch {}
    toast("Logged in - opening your account...");
    setTimeout(() => location.reload(), 350);
  } catch (err) {
    if (err && err.unavailable) {
      try {
        await localLogin(name, pass);
        try { sessionStorage.setItem(AUTH_OPEN_FLAG, "1"); } catch {}
        toast("Logged in (local mode) - opening your account...");
        setTimeout(() => location.reload(), 350);
        return;
      } catch (localErr) {
        if (errorEl) errorEl.textContent = (err.needsSetup ? "Server account DB is not set up yet. " : "Server login unavailable. ") + ((localErr && localErr.message) || "");
        return;
      }
    }
    if (errorEl) errorEl.textContent = (err && err.message) ? err.message : "Could not log in. Please try again.";
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function onRegisterSubmit(event) {
  event.preventDefault();
  const errorEl = document.getElementById("authRegError");
  const nameInput = document.getElementById("authRegUser");
  const passInput = document.getElementById("authRegPass");
  const pass2Input = document.getElementById("authRegPass2");
  const submitBtn = event.submitter || document.querySelector('#authRegisterForm button[type="submit"]');
  const name = nameInput ? nameInput.value.trim() : "";
  const pass = passInput ? passInput.value : "";
  const pass2 = pass2Input ? pass2Input.value : "";
  if (errorEl) errorEl.textContent = "";
  if (!/^[A-Za-z0-9_.-]{3,20}$/.test(name)) {
    if (errorEl) errorEl.textContent = "Username must be 3-20 letters, numbers, dots, dashes or underscores.";
    return;
  }
  if (pass.length < 6) {
    if (errorEl) errorEl.textContent = "Password must be at least 6 characters.";
    return;
  }
  if (pass !== pass2) {
    if (errorEl) errorEl.textContent = "Passwords do not match.";
    return;
  }
  if (submitBtn) submitBtn.disabled = true;
  try {
    const favorites = loadJSON(LS_FAV, []);
    const history = loadJSON(AUTH_RECENT_BASE, []);
    const data = await authApi("register", { username: name, password: pass, favorites, history });
    authApplySession(data);
    try { sessionStorage.setItem(AUTH_OPEN_FLAG, "1"); } catch {}
    toast("Account created - opening your account...");
    setTimeout(() => location.reload(), 350);
  } catch (err) {
    if (err && err.unavailable) {
      try {
        await localRegister(name, pass);
        try { sessionStorage.setItem(AUTH_OPEN_FLAG, "1"); } catch {}
        toast("Account created (local mode) - opening your account...");
        setTimeout(() => location.reload(), 350);
        return;
      } catch (localErr) {
        if (errorEl) errorEl.textContent = (err.needsSetup ? "Server account DB is not set up yet. " : "Server unavailable. ") + ((localErr && localErr.message) || "");
        return;
      }
    }
    if (errorEl) errorEl.textContent = (err && err.message) ? err.message : "Could not create the account. Please try again.";
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

function authApplySession(data) {
  const user = data && data.user && data.user.username ? data.user : null;
  if (data && data.token) setAuthToken(data.token);
  if (user) {
    saveJSON(AUTH_SESSION_KEY, { u: user.username, isAdmin: !!user.isAdmin, at: Date.now() });
    _userCacheReady = true;
    _cachedUser = user.username;
    _cachedIsAdmin = !!user.isAdmin;
    // cache server data locally for fast UI
    if (Array.isArray(data.favorites)) saveJSON(favKey(), data.favorites);
    if (Array.isArray(data.history)) saveJSON(recentKey(), data.history);
    if (Array.isArray(data.moviesFavorites)) saveJSON(authKeyFor(MOVIES_FAV_BASE, user.username), data.moviesFavorites);
  }
}

let _authSyncTimer = null;
function scheduleAuthSync() {
  if (!currentUser() || !authToken()) return;
  clearTimeout(_authSyncTimer);
  _authSyncTimer = setTimeout(async () => {
    try {
      await authApi("sync", { mode: "replace", favorites: accountFavIds(), history: accountHistory(), moviesFavorites: loadJSON(authKeyFor(MOVIES_FAV_BASE, currentUser()), []) });
    } catch (e) {
      // keep local cache; next change/login will retry
      console.warn("Account sync failed:", e);
    }
  }, 600);
}

async function refreshAuthSession() {
  if (!authToken()) return;
  try {
    const data = await authApi("me", null, { method: "GET" });
    if (data && data.user) authApplySession(data);
  } catch (e) {
    if (e && (e.status === 401 || e.status === 403)) {
      clearAuthSession();
    }
  }
}

function accountFavIds() {
  const list = loadJSON(favKey(), []);
  return Array.isArray(list) ? list.filter((id) => typeof id === "string" && id) : [];
}
function accountHistory() {
  const list = loadJSON(recentKey(), []);
  return Array.isArray(list) ? list.filter((item) => item && item.name) : [];
}
function accountResolveFav(id) {
  const found = CHANNELS.find((c) => c.id === id) ||
    (typeof window.shamimFindChannel === "function" ? window.shamimFindChannel(id) : null);
  if (found) return found;
  const name = String(id).replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return { id, name, group: "Unavailable", logo: "", sourceTags: null, _missing: true };
}
function accountChannelFromHistory(item) {
  if (!item) return null;
  return {
    id: item.id || slugify(item.name),
    name: item.name || "Unknown",
    logo: item.logo || "",
    group: item.group || "Others",
    sources: Array.isArray(item.sources) ? item.sources.slice() : [],
    sourceTags: new Set(Array.isArray(item.sourceTags) ? item.sourceTags : []),
    liveStatus: "checking",
    verifiedUrl: null,
    verifiedAt: 0,
  };
}
function accountItemHtml(kind, channel, sub, removeTitle) {
  const initial = authEsc(String(channel.name || "?").slice(0, 2).toUpperCase());
  const logo = channel.logo
    ? '<img src="' + authEsc(channel.logo) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">'
    : "";
  const removeBtn = kind === "fav"
    ? '<button class="acct-item-btn rm" data-act="remove" type="button" title="' + authEsc(removeTitle) + '"><i class="fa-solid fa-heart-crack"></i></button>'
    : '<button class="acct-item-btn rm" data-act="remove" type="button" title="' + authEsc(removeTitle) + '"><i class="fa-solid fa-xmark"></i></button>';
  return (
    '<div class="acct-item" data-kind="' + kind + '" data-id="' + authEsc(channel.id) + '">' +
      '<div class="acct-item-logo"><span>' + initial + '</span>' + logo + '</div>' +
      '<div class="acct-item-main">' +
        '<div class="acct-item-name">' + authEsc(channel.name) + '</div>' +
        '<div class="acct-item-sub">' + authEsc(sub) + '</div>' +
      '</div>' +
      '<button class="acct-item-btn play" data-act="play" type="button" title="Play"><i class="fa-solid fa-play"></i></button>' +
      removeBtn +
    '</div>'
  );
}

function renderAccountLists() {
  const favIds = accountFavIds();
  const history = accountHistory();
  const setText = (sel, value) => { const el = document.querySelector(sel); if (el) el.textContent = value; };
  setText("#acctFavCount", String(favIds.length));
  setText("#acctHistCount", String(history.length));
  setText("#acctFavBadge", favIds.length ? String(favIds.length) : "");
  setText("#acctHistBadge", history.length ? String(history.length) : "");
  setText("#acctLast", history.length ? authTimeAgo(history[0].at) : "-");

  const favBox = document.getElementById("acctFavList");
  if (favBox) {
    if (!favIds.length) {
      favBox.innerHTML = '<div class="acct-empty"><i class="fa-regular fa-heart"></i> No favorites yet. Tap the heart on any channel to save it here.</div>';
    } else {
      favBox.innerHTML = favIds.map((id) => {
        const ch = accountResolveFav(id);
        const source = ch.sourceTags && ch.sourceTags.size ? Array.from(ch.sourceTags)[0] : "Live TV";
        return accountItemHtml("fav", ch, (ch.group || "Others") + " · " + source, "Remove from favorites");
      }).join("");
    }
  }
  const histBox = document.getElementById("acctHistList");
  if (histBox) {
    if (!history.length) {
      histBox.innerHTML = '<div class="acct-empty"><i class="fa-regular fa-clock"></i> No watch history yet. Channels you play will appear here.</div>';
    } else {
      histBox.innerHTML = history.map((item) =>
        accountItemHtml("hist", {
          id: item.id,
          name: item.name,
          logo: item.logo,
          group: item.group,
        }, (item.group || "Others") + " · " + authTimeAgo(item.at), "Remove from history")
      ).join("");
    }
  }
}

function ensureAccountChannels() {
  let tries = 0;
  function wait() {
    if (!currentUser()) return;
    const modal = document.getElementById("accountModal");
    if (!modal || modal.classList.contains("hidden")) return;
    if (!CHANNELS.length && tries < 30) {
      tries++;
      setTimeout(wait, 400);
      return;
    }
    renderAccountLists();
  }
  wait();
}

function openAccountPanel() {
  if (!currentUser()) { openAuthModal("login"); return; }
  const account = authFind(currentUser()) || {};
  const name = account.u || currentUser() || "Account";
  const nameEl = document.getElementById("acctName");
  const avatarEl = document.getElementById("acctAvatar");
  const sinceEl = document.getElementById("acctSince");
  if (nameEl) nameEl.textContent = name;
  if (avatarEl) avatarEl.textContent = name.slice(0, 1).toUpperCase();
  if (sinceEl) {
    sinceEl.textContent = account.at
      ? "Member since " + new Date(account.at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
      : "Member since -";
  }
  renderAccountLists();
  const modal = document.getElementById("accountModal");
  if (modal) modal.classList.remove("hidden");
  document.body.classList.add("auth-open");
  ensureAccountChannels();
}
function closeAccountPanel() {
  const modal = document.getElementById("accountModal");
  if (modal) modal.classList.add("hidden");
  if (document.getElementById("authModal")?.classList.contains("hidden")) {
    document.body.classList.remove("auth-open");
  }
}

function playAccountChannel(kind, id) {
  let channel = CHANNELS.find((c) => c.id === id) ||
    (typeof window.shamimFindChannel === "function" ? window.shamimFindChannel(id) : null);
  if (!channel && kind === "hist") {
    const item = accountHistory().find((entry) => entry.id === id);
    channel = accountChannelFromHistory(item);
  }
  if (!channel || !channel.sources || !channel.sources.length) {
    toast("This channel isn't available right now.");
    return;
  }
  closeAccountPanel();
  if (typeof window.openPlayer === "function") window.openPlayer(channel);
}

function removeAccountItem(kind, id) {
  if (kind === "fav") {
    toggleFav(id);
    updateChipCounts();
    const cardBtn = document.querySelector('.chan-card[data-id="' + String(id).replace(/["\\]/g, "") + '"] .chan-fav');
    if (cardBtn) cardBtn.classList.remove("on");
    if (currentChip === "favs") applyFilters();
  } else {
    saveJSON(recentKey(), accountHistory().filter((item) => item.id !== id));
    scheduleAuthSync();
  }
  renderAccountLists();
  document.dispatchEvent(new CustomEvent("shamim:account-data-changed"));
}

function exportAccountData() {
  const user = currentUser();
  const account = user ? authFind(user) : null;
  const payload = {
    app: "Shamim IPTV",
    type: "account-backup",
    version: 2,
    username: user,
    exportedAt: new Date().toISOString(),
    // Includes the account record so the backup can restore login on another device/browser.
    account: account ? { u: account.u, salt: account.salt, hash: account.hash, at: account.at } : null,
    favorites: accountFavIds(),
    history: accountHistory(),
  };
  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "shamim-iptv-" + (user || "guest") + "-backup.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast("Backup downloaded");
  } catch {
    toast("Could not export your data");
  }
}

function importAccountData(file, opts) {
  if (!file) return;
  const options = opts || {};
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result || "{}"));
      const favs = Array.isArray(data.favorites) ? data.favorites.filter((id) => typeof id === "string" && id) : [];
      const history = Array.isArray(data.history) ? data.history.filter((item) => item && item.name) : [];
      const acct = data.account && typeof data.account === "object" ? data.account : null;
      const hasAccount = !!(acct && typeof acct.u === "string" && acct.u && typeof acct.salt === "string" && typeof acct.hash === "string");

      if (!favs.length && !history.length && !hasAccount) throw new Error("empty");

      // Restore the account record so the same username/password works on this device.
      let restoredUser = null;
      if (hasAccount) {
        const list = authUsers();
        const idx = list.findIndex((u) => u.u.toLowerCase() === acct.u.toLowerCase());
        const record = { u: acct.u, salt: acct.salt, hash: acct.hash, at: acct.at || Date.now() };
        if (idx >= 0) list[idx] = Object.assign({}, list[idx], record);
        else list.push(record);
        authSaveUsers(list);
        restoredUser = acct.u;
      }

      const targetUser = restoredUser || currentUser();
      const targetFavKey = targetUser ? authKeyFor(LS_FAV, targetUser) : favKey();
      const targetRecentKey = targetUser ? authKeyFor(AUTH_RECENT_BASE, targetUser) : recentKey();

      if (favs.length) {
        const existingFavs = loadJSON(targetFavKey, []);
        const mergedFavs = Array.from(new Set((Array.isArray(existingFavs) ? existingFavs : []).concat(favs)));
        saveJSON(targetFavKey, mergedFavs);
      }
      if (history.length) {
        const existing = loadJSON(targetRecentKey, []);
        const merged = new Map();
        (Array.isArray(existing) ? existing : []).forEach((item) => { if (item && item.id) merged.set(item.id, item); });
        history.forEach((item) => { if (item && item.id) merged.set(item.id, item); });
        const list = Array.from(merged.values()).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 40);
        saveJSON(targetRecentKey, list);
      }

      // If restoring from the login screen, sign in to the restored account.
      if (hasAccount && !currentUser()) {
        saveJSON(AUTH_SESSION_KEY, { u: restoredUser, at: Date.now() });
        try { sessionStorage.setItem(AUTH_OPEN_FLAG, "1"); } catch {}
        toast("Account restored — signing you in…");
        setTimeout(() => location.reload(), 450);
        return;
      }

      renderAccountLists();
      updateChipCounts();
      if (currentChip === "favs") applyFilters();
      document.dispatchEvent(new CustomEvent("shamim:account-data-changed"));
      toast(hasAccount ? "Account backup imported" : "Backup imported");
    } catch {
      toast("That file isn't a valid Shamim IPTV backup");
    }
  };
  reader.onerror = () => toast("Could not read that file");
  reader.readAsText(file);
}

function setupAccount() {
  if (_accountWired) return;
  _accountWired = true;
  updateAccountButton();

  const accountBtn = document.getElementById("accountBtn");
  if (accountBtn) {
    accountBtn.addEventListener("click", () => {
      if (currentUser()) openAccountPanel();
      else openAuthModal("login");
    });
  }

  const adminModeBtn = document.getElementById("adminModeBtn");
  if (adminModeBtn) {
    adminModeBtn.addEventListener("click", () => {
      _adminMode = !_adminMode;
      updateAccountButton();
      toast(_adminMode ? "Admin mode ON" : "Admin mode OFF");
      try { applyFilters(); } catch {}
    });
  }

  // Admin overrides (hidden channels / NEW tags) load for everyone.
  loadOverrides().then(() => { try { renderAdminPanel(); } catch {} });

  const admRefresh = document.getElementById("adminPanelRefresh");
  if (admRefresh) admRefresh.addEventListener("click", async () => {
    if (!isAdminUser()) { toast("Admin login required"); return; }
    admRefresh.disabled = true;
    try {
      const token = authToken();
      const r = await fetch(AUTH_API + "?action=overrides", { headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) } });
      const data = await r.json().catch(() => null);
      if (data && data.ok && data.overrides) {
        _channelOverrides = data.overrides;
        try { saveJSON(OVERRIDES_CACHE_KEY, _channelOverrides); } catch {}
        applyOverridesToChannels();
        try { applyFilters(); } catch {}
      }
      // Re-probe edited channels so ON/OFF is fresh.
      const byId = {};
      (typeof CHANNELS !== "undefined" && CHANNELS ? CHANNELS : []).forEach((c) => { byId[c.id] = c; });
      for (const id of Object.keys(_channelOverrides || {})) {
        const ch = byId[id];
        if (ch) { try { await recheckChannelStatus(ch); } catch {} }
      }
      renderAdminPanel();
      toast("Admin panel refreshed");
    } catch (e) { toast("Refresh failed"); }
    admRefresh.disabled = false;
  });

  document.getElementById("authTabLogin")?.addEventListener("click", () => setAuthTab("login"));
  document.getElementById("authTabRegister")?.addEventListener("click", () => setAuthTab("register"));
  document.getElementById("authClose")?.addEventListener("click", closeAuthModal);
  document.getElementById("authImportBtn")?.addEventListener("click", () => {
    document.getElementById("authImportFile")?.click();
  });
  document.getElementById("authImportFile")?.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) importAccountData(file, { fromAuth: true });
    e.target.value = "";
  });
  document.getElementById("acctClose")?.addEventListener("click", closeAccountPanel);
  document.getElementById("authModal")?.addEventListener("click", (e) => {
    if (e.target.id === "authModal") closeAuthModal();
  });
  document.getElementById("accountModal")?.addEventListener("click", (e) => {
    if (e.target.id === "accountModal") closeAccountPanel();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!document.getElementById("authModal")?.classList.contains("hidden")) closeAuthModal();
    if (!document.getElementById("accountModal")?.classList.contains("hidden")) closeAccountPanel();
  });

  document.getElementById("authLoginForm")?.addEventListener("submit", onLoginSubmit);
  document.getElementById("authRegisterForm")?.addEventListener("submit", onRegisterSubmit);

  document.getElementById("acctResume")?.addEventListener("click", () => {
    const history = accountHistory();
    if (!history.length) { toast("No watch history yet."); return; }
    playAccountChannel("hist", history[0].id);
  });
  document.getElementById("acctLogout")?.addEventListener("click", async () => {
    if (!confirm("Log out of this account?")) return;
    try { await authApi("logout", {}); } catch {}
    clearAuthSession();
    try { sessionStorage.setItem(AUTH_OPEN_FLAG, "0"); } catch {}
    toast("Logged out");
    setTimeout(() => location.reload(), 350);
  });
  document.getElementById("acctExport")?.addEventListener("click", exportAccountData);
  document.getElementById("acctImport")?.addEventListener("click", () => {
    document.getElementById("acctImportFile")?.click();
  });
  document.getElementById("acctImportFile")?.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) importAccountData(file);
    e.target.value = "";
  });
  document.getElementById("acctClearHist")?.addEventListener("click", () => {
    if (!accountHistory().length) { toast("Your watch history is already empty."); return; }
    if (!confirm("Clear your entire watch history?")) return;
    saveJSON(recentKey(), []);
    renderAccountLists();
    document.dispatchEvent(new CustomEvent("shamim:account-data-changed"));
    scheduleAuthSync();
    toast("Watch history cleared");
  });

  const favList = document.getElementById("acctFavList");
  const histList = document.getElementById("acctHistList");
  const wireList = (el) => {
    if (!el || el._acctWired) return;
    el._acctWired = true;
    el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      const item = e.target.closest(".acct-item");
      if (!btn || !item) return;
      if (btn.dataset.act === "play") playAccountChannel(item.dataset.kind, item.dataset.id);
      else if (btn.dataset.act === "remove") removeAccountItem(item.dataset.kind, item.dataset.id);
    });
  };
  wireList(favList);
  wireList(histList);

  // Validate server session (cross-device login) and refresh cached data.
  refreshAuthSession().then(() => { updateAccountButton(); renderAccountLists(); });

  // Reopen "My Account" right after a login reload.
  let openFlag = "0";
  try {
    openFlag = sessionStorage.getItem(AUTH_OPEN_FLAG) || "0";
    sessionStorage.removeItem(AUTH_OPEN_FLAG);
  } catch {}
  if (openFlag === "1" && currentUser()) {
    setTimeout(openAccountPanel, 700);
  }
}

// ---------- M3U Parsing ----------
// Handles two real-world patterns from live-updating playlists:
//  1) one #EXTINF followed by several stacked URL lines (fallback servers)
//  2) the same channel repeated as separate #EXTINF blocks, each with one URL
// Both are merged into a single channel with a combined, de-duplicated
// sources[] list so the player's server-fallback UI works either way.
// Also extracts custom tvg-new / tvg-off attributes (added by
// jsonPlaylistToM3U) so "NEW" / "OFF" badges can be shown on the card.
function parseSingleSourceRaw(text) {
  // Some playlists are generated with a bug that writes the literal two
  // characters "\" + "n" instead of a real newline byte — every #EXTINF and
  // its stream URL then end up jammed onto one physical line, which the
  // line-based parser below reads as a single "#"-prefixed line with no
  // URL, silently dropping every entry in the file. Converting those back
  // to real newlines first means a playlist with this bug still loads
  // instead of contributing zero channels.
  const literalNCount = (text.match(/\\n/g) || []).length;
  const realNewlineCount = (text.match(/\n/g) || []).length;
  if (literalNCount > realNewlineCount) {
    text = text.replace(/\\n/g, "\n");
  }
  const lines = text.split(/\r?\n/);
  const raw = [];
  let pending = null;
  let dashMeta = null;

  for (let ln of lines) {
    const line = ln.trim();
    if (!line || line.startsWith("#EXTM3U")) continue;

    if (line.startsWith("#EXTINF")) {
      if (pending && pending.sources.length) raw.push(pending);
      dashMeta = null;

      // The display name follows the LAST attribute's closing quote + comma
      // (e.g. ...group-title="Cricket",Actual Channel Name). Splitting on the
      // FIRST comma instead breaks when an attribute value — like a tvg-logo
      // URL containing "...,1080_.jpeg" — has a comma of its own earlier in
      // the line, which was producing garbled names for some playlists.
      const lastQuoteComma = line.lastIndexOf('",');
      const rawName = lastQuoteComma !== -1
        ? line.slice(lastQuoteComma + 2)
        : (line.match(/,(.*)$/)?.[1] || "Unknown");
      const name = rawName.trim().normalize("NFKC");
      const logoMatch = line.match(/tvg-logo="([^"]*)"/);
      const groupMatch = line.match(/group-title="([^"]*)"/);
      const newMatch = line.match(/tvg-new="1"/);
      const offMatch = line.match(/tvg-off="1"/);

      pending = {
        name: name || "Unknown",
        logo: logoMatch ? logoMatch[1] : "",
        group: (groupMatch && groupMatch[1] ? groupMatch[1] : "Others").normalize("NFKC"),
        isNew: !!newMatch,
        isOff: !!offMatch,
        sources: [],
      };
    } else if (line.startsWith("#")) {
      // DASH streams describe their engine and ClearKey keys here. Remember
      // them against the URL that follows so every player path can decrypt.
      const manifestType = line.match(/^#KODIPROP:inputstream\.adaptive\.manifest_type\s*=\s*(.+)$/i);
      const licenseType = line.match(/^#KODIPROP:inputstream\.adaptive\.license_type\s*=\s*(.+)$/i);
      const licenseKey = line.match(/^#KODIPROP:inputstream\.adaptive\.license_key\s*=\s*(.+)$/i);
      if (manifestType || licenseType || licenseKey) {
        dashMeta = {
          ...(dashMeta || {}),
          ...(manifestType ? { manifestType: manifestType[1].trim() } : {}),
          ...(licenseType ? { licenseType: licenseType[1].trim() } : {}),
          ...(licenseKey ? { licenseKey: licenseKey[1].trim() } : {}),
        };
      }
      continue;
    } else if (/^https?:\/\//i.test(line)) {
      if (!pending) pending = { name: "Unknown", logo: "", group: "Others", isNew: false, isOff: false, sources: [] };
      if (dashMeta) rememberDashMeta(line, dashMeta);
      pending.sources.push(line);
    }
  }
  if (pending && pending.sources.length) raw.push(pending);
  return raw;
}

// Parses + merges every playlist source into one channel list. Channels with
// the same name+group (even across different sources) are combined into a
// single card with a unified sources[] list, a set of contributing
// sourceTags (for the "Servers" filter), a NEW badge if any source flags it,
// and an "off" badge only if every contributing source flags it off.
// Merges by channel NAME only (not name+group) — group labels are
// inconsistent across sources (e.g. "Banglavision" is tagged "Bangla" on
// SHIPTV but "Bangladeshi" on FAST-IPTV), so keying on both would wrongly
// split the same channel into duplicate cards. The most common group among
// contributing sources is kept as the canonical one for categorization.
// A "usable" logo is a real http(s) image URL — this filters out empty
// strings as well as common placeholder/no-image markers some playlists use
// instead of actually omitting the attribute, so a real thumbnail from a
// later-merged source can still win even if an earlier source technically
// supplied a (useless) logo value first.
function hasUsableLogo(url) {
  if (!url || typeof url !== "string") return false;
  const u = url.trim().toLowerCase();
  if (!u) return false;
  if (!/^https?:\/\//.test(u)) return false;
  if (/no[-_]?image|placeholder|default[-_]?logo|blank\.(png|gif|jpg)/.test(u)) return false;
  return true;
}

function mergeAllChannels(sourceResults) {
  PROXIED_URLS.clear();
  const merged = new Map();
  const order = [];

  sourceResults.forEach(({ source, text }) => {
    if (!text) return;
    const rawEntries = parseSingleSourceRaw(text);
    rawEntries.forEach((entry) => {
      // If this raw name is a known alias, merge it under its canonical name
      // instead of its own — this is what lets "Tsports" / "T Sports HD" /
      // etc. from different playlists all land on one single channel card.
      const canonicalName = ADMIN_CHANNEL_ALIASES.get(slugify(entry.name)) || entry.name;
      // Per-playlist visibility from admin-config ("playlistChannels"): skip
      // this entry entirely if its source's rule hides it. Other sources
      // carrying the same channel are unaffected (they merge separately).
      if (!playlistEntryAllowed(source, entry.name, canonicalName)) return;
      const key = slugify(canonicalName);
      if (!merged.has(key)) {
        merged.set(key, {
          id: key,
          name: canonicalName.trim(),
          logo: hasUsableLogo(entry.logo) ? entry.logo : "",
          group: entry.group,
          sources: [],
          sourceTags: new Set(),
          isNew: false,
          _offSources: new Set(),
          _allSources: new Set(),
          _groupVotes: new Map(),
        });
        order.push(key);
      }
      const chan = merged.get(key);
      // Prefer any USABLE thumbnail over a missing/placeholder one — checked
      // across every contributing source, not just the first one seen.
      if (!hasUsableLogo(chan.logo) && hasUsableLogo(entry.logo)) chan.logo = entry.logo;
      entry.sources.forEach((s) => {
        if (!chan.sources.includes(s)) chan.sources.push(s);
        if (PROXY_SOURCES.has(source)) PROXIED_URLS.add(s);
      });
      chan.sourceTags.add(source);
      chan._allSources.add(source);
      if (entry.isNew) chan.isNew = true;
      if (entry.isOff) chan._offSources.add(source);
      chan._groupVotes.set(entry.group, (chan._groupVotes.get(entry.group) || 0) + 1);
    });
  });

  return order.map((k) => {
    const chan = merged.get(k);
    chan.isOff = chan._offSources.size > 0 && chan._offSources.size === chan._allSources.size;
    // pick whichever group label was seen most often across contributing sources
    let bestGroup = chan.group, bestCount = -1;
    chan._groupVotes.forEach((count, group) => { if (count > bestCount) { bestCount = count; bestGroup = group; } });
    chan.group = bestGroup;
    delete chan._offSources;
    delete chan._allSources;
    delete chan._groupVotes;

    // A manually-assigned logo (admin-config.json "channelLogos") always wins
    // over whatever the playlists provided, since it's set for exactly the
    // channels where no source has a usable thumbnail.
    const manualLogo = ADMIN_CHANNEL_LOGO.get(chan.id);
    if (manualLogo) chan.logo = manualLogo;

    return chan;
  });
}

// ---------- Fetch playlist with proxy fallback ----------
// Each individual fetch attempt (per proxy, per source) is capped — without
// this, one slow/hanging CORS proxy could stall the entire splash screen for
// a long time since all sources load in parallel and the splash only hides
// once every source has settled.
const PLAYLIST_FETCH_TIMEOUT_MS = 4000;

async function fetchWithTimeout(url, opts = {}, ms = PLAYLIST_FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(t);
  }
}

// ---------- Playlist cache (stale-while-revalidate) ----------
// Raw playlist text is cached per source in localStorage. On the next visit
// within PLAYLIST_CACHE_TTL, init() paints the grid straight from this cache
// (no network wait at all) while a fresh copy loads quietly in the
// background — this is what makes repeat visits feel instant instead of
// waiting on the splash screen for every source to answer over the network.
const PLAYLIST_CACHE_KEY = "obiram_playlist_cache_v1";
const PLAYLIST_CACHE_TTL = 20 * 60 * 1000; // 20 minutes

function cachePlaylistResult(source, text) {
  const cache = loadJSON(PLAYLIST_CACHE_KEY, {});
  cache[source] = { text, ts: Date.now() };
  saveJSON(PLAYLIST_CACHE_KEY, cache);
}
function getFreshCachedPlaylists() {
  const cache = loadJSON(PLAYLIST_CACHE_KEY, {});
  const now = Date.now();
  const out = [];
  for (const src of SOURCE_NAMES) {
    const entry = cache[src];
    if (entry && now - entry.ts < PLAYLIST_CACHE_TTL) out.push({ source: src, text: entry.text });
  }
  return out;
}

// Races all CORS proxies for this source AT THE SAME TIME (instead of trying
// them one by one) and returns whichever responds first with valid content.
// This means a source is only ever as slow as its single fastest proxy,
// rather than the sum of every failed/timed-out attempt before it.
async function fetchOnePlaylist(sourceDef) {
  const { url, type, source } = sourceDef;

  // Try the proxies in order instead of all at once. Promise.any() leaves every
  // losing fetch running, so five sources x five proxies = 25 simultaneous
  // requests, most of them to public proxies that are slow or already dead.
  // Sequential tries stop as soon as one works and free the connection pool.
  for (const wrap of CORS_PROXIES) {
    try {
      const res = await fetchWithTimeout(wrap(url), { cache: "no-store" });
      if (!res.ok) continue;
      let result;
      if (type === "json") {
        const data = await res.json();
        const m3u = jsonPlaylistToM3U(data);
        if (!m3u) continue;
        result = { source, text: m3u };
      } else {
        const text = await res.text();
        if (!text || !(text.includes("#EXTM3U") || text.includes("#EXTINF"))) continue;
        result = { source, text };
      }
      cachePlaylistResult(result.source, result.text);
      return result;
    } catch (e) {
      // try the next proxy
    }
  }
  return null; // every proxy for this source failed
}

// Converts the HridoyTV-style JSON playlist (customChannels + wantedChannels
// that already have a resolvable stream URL) into plain M3U text so it flows
// through the same parser/merger as the other sources. Channels that are
// disabled or freshly marked "new" carry that through as tvg-off / tvg-new
// attributes so the UI can show "OFF" / "NEW" badges.
function jsonPlaylistToM3U(data) {
  // FanCode-BD publishes a "matches" payload instead of the HridoyTV shape:
  // { matches: [{ title, match_name, src, event_category, stream_url, is_drm }] }
  // Convert it to M3U so it flows through the same parser/merger as everything
  // else. DRM-protected matches are skipped — they can never play here.
  if (Array.isArray(data.matches)) {
    const lines = ["#EXTM3U"];
    let count = 0;
    const seen = new Set();
    data.matches.forEach((m) => {
      if (!m || !m.stream_url || m.is_drm === true) return;
      const name = String(m.match_name || m.title || "Live Event").replace(/"/g, "'").replace(/\s+/g, " ").trim();
      if (!name || seen.has(name)) return;
      seen.add(name);
      const logo = String(m.src || "").replace(/"/g, "%22").trim();
      const group = String(m.event_category || "Live Events").replace(/"/g, "'").trim();
      lines.push(`#EXTINF:-1 tvg-logo="${logo}" group-title="${group}",${name}`);
      lines.push(String(m.stream_url).trim());
      count++;
    });
    return count ? lines.join("\n") : null;
  }

  const all = [...(data.customChannels || []), ...(data.wantedChannels || [])];
  const lines = ["#EXTM3U"];
  let count = 0;
  const now = Date.now();
  all.forEach((ch) => {
    if (!ch.name) return;
    const sources = [];
    (ch.streams || []).forEach((s) => { if (s && !sources.includes(s)) sources.push(s); });
    (ch.backupStreams || []).forEach((s) => { if (s && !sources.includes(s)) sources.push(s); });
    if (ch.url && !sources.includes(ch.url)) sources.push(ch.url);
    if (!sources.length) return; // skip entries that rely on their private matching backend
    const group = ch.category || "Other";
    const logo = ch.logo || "";
    const isNew = !!ch.isNew && (!ch.newUntil || ch.newUntil > now);
    const isOff = ch.enabled === false;
    sources.forEach((src) => {
      lines.push(`#EXTINF:-1 tvg-logo="${logo}" group-title="${group}" tvg-new="${isNew ? 1 : 0}" tvg-off="${isOff ? 1 : 0}",${ch.name}`);
      lines.push(src);
      count++;
    });
  });
  return count ? lines.join("\n") : null;
}

async function fetchPlaylist() {
  // Sources are fetched in parallel, but the page must not wait forever for
  // the slowest mirror/proxy. Collect results as they arrive and hand back
  // whatever succeeded after a short deadline; the remaining requests keep
  // running in the background and warm the cache for the next visit.
  const ok = [];
  const tasks = M3U_SOURCES.map(async (sourceDef) => {
    const result = await fetchOnePlaylist(sourceDef);
    if (result) ok.push(result);
    return result;
  });
  const all = Promise.all(tasks).catch(() => {});
  let timer = null;
  const deadline = new Promise((resolve) => { timer = setTimeout(resolve, 9000); });
  await Promise.race([all, deadline]).finally(() => clearTimeout(timer));
  if (!ok.length) throw new Error("Could not load the playlist");
  return ok.slice();
}

// ---------- Splash ----------
function setSplashProgress(pct, msg) {
  $("#splashFill").style.width = pct + "%";
  // splash-sub text element was removed for a more minimal splash screen;
  // msg is still passed in by callers but simply ignored now.
}
function hideSplash() {
  const splash = $("#splash");
  splash.style.opacity = "0";
  splash.style.transition = "opacity .4s ease";
  setTimeout(() => {
    splash.classList.add("hidden");
    $("#app").classList.remove("hidden");
  }, 400);
}

// ---------- Category mapping + chip bar ----------
// Admin config: a small JSON file in the same GitHub repo (NOT in code) —
// edit it directly on GitHub's website to control which channels are
// pinned or hidden, site-wide, for every visitor. No code changes, no
// redeploy of index.html/app.js/style.css ever needed for this.
// File shape: { "pinned": ["T Sports", "Gazi TV"], "hidden": ["Some Channel"] }
// Matching is by channel name, case-insensitive, spaces/punctuation ignored.
const ADMIN_CONFIG_URL = "https://raw.githubusercontent.com/shiptv75/Shamim-IPTV/main/admin-config.json";
let ADMIN_PINNED_SLUGS = [];
let ADMIN_HIDDEN_SLUGS = [];
let ADMIN_PLAYLIST_CHANNELS = new Map();

const ADMIN_CONFIG_CACHE_KEY = "obiram_admin_config_cache_v2";

// Normalizes one "playlistChannels" rule from admin-config.json:
//   "all" / "none"            -> mode only
//   ["Channel A", "B"]        -> { mode: "only", channels: [...] }
//   { "mode": "only|exclude|all|none", "channels": [...] }
function normalizePlaylistChannelRule(rule) {
  if (Array.isArray(rule)) return { mode: "only", slugs: new Set(rule.map((x) => slugify(String(x)))) };
  if (typeof rule === "string") return { mode: rule.trim().toLowerCase(), slugs: new Set() };
  if (rule && typeof rule === "object") {
    const mode = String(rule.mode || "all").trim().toLowerCase();
    const list = Array.isArray(rule.channels) ? rule.channels : [];
    return { mode, slugs: new Set(list.map((x) => slugify(String(x)))) };
  }
  return { mode: "all", slugs: new Set() };
}

// Should this playlist entry be shown? The rule is per source, and matching
// uses BOTH the raw playlist name and its canonical (alias-resolved) name,
// slugified — same matching style as pinned/hidden.
function playlistEntryAllowed(source, rawName, canonicalName) {
  const rule = ADMIN_PLAYLIST_CHANNELS.get(String(source || "").toLowerCase());
  if (!rule) return true;
  if (rule.mode === "none") return false;
  if (rule.mode === "only") return rule.slugs.has(slugify(rawName)) || rule.slugs.has(slugify(canonicalName));
  if (rule.mode === "exclude") return !(rule.slugs.has(slugify(rawName)) || rule.slugs.has(slugify(canonicalName)));
  return true; // "all" and anything unknown stays visible
}
const ADMIN_CONFIG_CACHE_TTL = 20 * 60 * 1000; // 20 minutes

function applyAdminConfigData(data) {
  ADMIN_PINNED_SLUGS = (data.pinned || []).map(slugify);
  ADMIN_HIDDEN_SLUGS = (data.hidden || []).map(slugify);

  // Optional: fully custom category list, e.g.
  // "categories": [ { "key":"sports", "label":"🏏 Sports", "match":"sport|cricket" } ]
  // "match" is a regex source (case-insensitive) tested against the channel's
  // playlist group; omit "match" for a category that should only ever be
  // filled manually via "channelCategories" below.
  if (Array.isArray(data.categories) && data.categories.length) {
    CATEGORY_DEFS = data.categories.map((c) => ({
      key: c.key,
      label: c.label,
      match: c.match ? new RegExp(c.match, "i") : null,
    }));
  }

  // Optional: force specific channels into a specific category by name,
  // e.g. "channelCategories": { "Bengali Beats": "entertainment" }
  ADMIN_CHANNEL_CATEGORY = new Map(
    Object.entries(data.channelCategories || {}).map(([name, key]) => [slugify(name), key])
  );

  // Optional: force a specific logo URL for a channel by name — used when no
  // playlist source has a usable thumbnail for it, e.g.
  // "channelLogos": { "ATN Bangla": "https://.../atnbangla.png" }
  ADMIN_CHANNEL_LOGO = new Map(
    Object.entries(data.channelLogos || {}).map(([name, url]) => [slugify(name), url])
  );

  // Optional: collapse differently-spelled duplicates from different
  // playlists into a single channel, e.g.
  // "channelAliases": { "Tsports": "T Sports", "T Sports HD": "T Sports" }
  // Every key here is a raw name AS IT APPEARS in some playlist; the value
  // is the one canonical name/channel everything should merge into. This is
  // applied before merging, so all their sources/logos combine into one card.
  ADMIN_CHANNEL_ALIASES = new Map(
    Object.entries(data.channelAliases || {}).map(([variant, canonical]) => [slugify(variant), canonical])
  );

  // Optional: a manually curated "what's on now" ticker shown inline next
  // to the Live Events title, e.g.
  // "updates": [ { "event": "BPL T20 - 5th Match", "channel": "T Sports" } ]
  // Each entry links an event label to an existing channel by name — the
  // ticker shows that channel's logo and opens it on click.
  ADMIN_UPDATES = Array.isArray(data.updates) ? data.updates : [];

  // Optional: which playlist SOURCES must be played through the proxy, e.g.
  // "proxySources": ["FanCode", "FanCode-BD"]   (empty list = none)
  if (Array.isArray(data.proxySources)) PROXY_SOURCES = new Set(data.proxySources);

  // Optional: per-playlist channel visibility, e.g.
  // "playlistChannels": {
  //   "BDIX Super Fast": { "mode": "all", "channels": [] },
  //   "SHIPTV": { "mode": "only", "channels": ["T Sports", "Gazi TV"] },
  //   "KBTV": { "mode": "exclude", "channels": ["Some Channel"] },
  //   "SkyTop": { "mode": "none" }
  // }
  // modes: all (every channel) | none (no channels) | only (just the listed
  // ones) | exclude (everything except the listed ones). Source keys match
  // the names shown in the Servers menu, case-insensitively.
  ADMIN_PLAYLIST_CHANNELS = new Map();
  const pc = (data.playlistChannels && typeof data.playlistChannels === "object") ? data.playlistChannels : {};
  Object.entries(pc).forEach(([src, rule]) => {
    ADMIN_PLAYLIST_CHANNELS.set(String(src).toLowerCase(), normalizePlaylistChannelRule(rule));
  });

  // Optional banner ads, e.g.
  // "banners": {
  //   "home_top": {"enabled":true,"image":"https://.../ad.jpg","link":"https://...","alt":"Sponsor","label":"Ad"},
  //   "home_mid": {"enabled":false}
  // }
  ADMIN_BANNERS = (data.banners && typeof data.banners === 'object') ? data.banners : {};
  try { renderSiteBanners(); } catch (e) { console.warn('Banner render failed:', e); }
}

let ADMIN_BANNERS = {};

function sanitizeBannerUrl(url, allowRelative) {
  const v = String(url || '').trim();
  if (!v) return '';
  if (allowRelative && (v.startsWith('/') || v.startsWith('./') || v.startsWith('../'))) return v;
  try {
    const u = new URL(v, location.href);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
  } catch {}
  return '';
}

function renderSiteBanners() {
  const slots = document.querySelectorAll('[data-banner-slot]');
  slots.forEach((slot) => {
    const key = slot.dataset.bannerSlot;
    const conf = (ADMIN_BANNERS && ADMIN_BANNERS[key] && typeof ADMIN_BANNERS[key] === 'object') ? ADMIN_BANNERS[key] : null;
    const enabled = !!(conf && conf.enabled);
    const image = conf ? sanitizeBannerUrl(conf.image, true) : '';
    const link = conf ? sanitizeBannerUrl(conf.link, false) : '';
    const alt = conf && conf.alt ? String(conf.alt) : 'Advertisement';
    const label = conf && conf.label ? String(conf.label) : 'Ad';
    if (!enabled || !image) {
      slot.innerHTML = '';
      slot.classList.add('hidden');
      slot.removeAttribute('data-ready');
      return;
    }
    const img = '<img class="site-banner-img" src="' + authEsc(image) + '" alt="' + authEsc(alt) + '" loading="lazy" referrerpolicy="no-referrer" onerror="this.closest(\'.site-banner\')?.classList.add(\'hidden\')">';
    const inner = link
      ? '<a class="site-banner-link" href="' + authEsc(link) + '" target="_blank" rel="noopener sponsored">' + img + '</a>'
      : '<div class="site-banner-link">' + img + '</div>';
    slot.innerHTML = '<div class="site-banner-inner"><span class="site-banner-label">' + authEsc(label) + '</span>' + inner + '</div>';
    slot.classList.remove('hidden');
    slot.setAttribute('data-ready', '1');
  });
}

function getFreshCachedAdminConfig() {
  const cached = loadJSON(ADMIN_CONFIG_CACHE_KEY, null);
  if (cached && Date.now() - cached.ts < ADMIN_CONFIG_CACHE_TTL) return cached.data;
  return null;
}

async function fetchAdminConfig() {
  // Sequential instead of Promise.any: avoids firing every public proxy at once.
  let data = null;
  for (const wrap of CORS_PROXIES) {
    try {
      const res = await fetchWithTimeout(wrap(ADMIN_CONFIG_URL), { cache: "no-store" });
      if (!res.ok) continue;
      data = await res.json();
      break;
    } catch {
      // try the next proxy
    }
  }
  if (data) {
    try {
      applyAdminConfigData(data);
      saveJSON(ADMIN_CONFIG_CACHE_KEY, { data, ts: Date.now() });
    } catch {
      // malformed config — keep defaults
    }
  }
}

// Default categories — used as a fallback until/unless admin-config.json
// supplies its own "categories" list (see fetchAdminConfig below), so the
// site keeps working even if that file is missing or briefly unreachable.
let CATEGORY_DEFS = [
  { key: "sports", label: "🏏 Sports", match: /sport|fifa|cricket|golf|racing|f1\b/i },
  { key: "bangla", label: "🇧🇩 Bangla", match: /^bangla$|bangladeshi/i },
  { key: "news", label: "📰 News", match: /news/i },
  { key: "music", label: "🎵 Music", match: /music/i },
  { key: "movies", label: "🍿 Movies", match: /movie/i },
  { key: "entertainment", label: "🎭 Entertainment", match: /entertainment/i },
  { key: "kids", label: "🧸 Kids", match: /kids/i },
  { key: "indian_bangla", label: "Kolkata", match: /indian.?bangla|kolkata/i },
  { key: "religious", label: "🛐 Religious", match: /islamic|religious/i },
];

// Per-channel category overrides from admin-config.json ("channelCategories"),
// keyed by slugified channel name — lets a specific channel be pinned to a
// category regardless of what its playlist group / auto-match would pick.
let ADMIN_CHANNEL_CATEGORY = new Map();
let ADMIN_CHANNEL_LOGO = new Map();
let ADMIN_CHANNEL_ALIASES = new Map();
let ADMIN_UPDATES = [];

function categorize(chan) {
  const override = ADMIN_CHANNEL_CATEGORY.get(slugify(chan.name));
  if (override && CATEGORY_DEFS.some((d) => d.key === override)) return override;
  for (const def of CATEGORY_DEFS) {
    if (def.match && (def.match.test(chan.group) || def.match.test(chan.name))) return def.key;
  }
  return "other";
}

function categoryLabel(chan) {
  const key = (chan && chan.category) || "other";
  const def = CATEGORY_DEFS.find((d) => d.key === key);
  if (def) return def.label.replace(/^[^A-Za-z0-9]+/, "").trim() || def.label;
  return chan && chan.group ? chan.group : "Other";
}

function buildGroups() {
  CHANNELS.forEach((c) => {
    c.category = categorize(c);
    c.isPinned = ADMIN_PINNED_SLUGS.includes(slugify(c.name));
    initLiveStatus(c);
  });
}

// ---------- Live status: verified playability, not just "the server answered" ----------
// Why this was rebuilt: the old probe asked the wrong question. For HLS it
// stopped at MANIFEST_PARSED — i.e. "the playlist file parsed", which proves
// nothing at all about the video behind it — and for everything else it only
// asked "did the server return 200?", which countless dead endpoints do while
// serving an error page. That is exactly how a channel ends up wearing an ON
// badge and then failing the moment it is clicked.
//
// A channel is now called ON only after real, playable media has been proved:
//   1. read the playlist, following master -> variant -> media playlist,
//   2. reject codecs this browser cannot decode (e.g. HEVC in Chrome),
//   3. download the first media segment (a few KB) and check that the bytes are
//      actually media — MPEG-TS sync bytes, MP4/FLV/WebM magic — instead of an
//      HTML/JSON error page.
// The check also remembers WHICH source URL proved it, so the player opens the
// working mirror instead of always trying "Server 1" first, and a channel whose
// proof has gone stale is re-proved before it plays. Anything that fails while
// playing is demoted to OFF, so a badge cannot stay wrong for long.
const LIVE_CACHE_KEY = "obiram_stream_status";
const LIVE_CACHE_TTL = 15 * 60 * 1000; // proven ON stays trusted for 15 minutes
// A failed probe is only a snapshot — live event links come back often. Keep
// OFF short-lived so a channel that recovers is not hidden for a quarter hour.
const LIVE_OFF_CACHE_TTL = 2 * 60 * 1000;
// Bumped when the meaning of a cached result changes. Results written by the
// old manifest-only checker are dropped on load, so no visitor inherits a
// false ON from a previous version of this code.
const LIVE_CACHE_VERSION = 6;
const RECHECK_INTERVAL = 2 * 60 * 1000; // 2 minutes (OFF links recover quickly)
// How many channels are probed at once (each with up to two mirrors racing).
// The probes are small ranged requests now, so this stays gentle while being
// roughly twice as fast as the old 6-at-a-time manifest check.
const MAX_CONCURRENT_PROBES = 10;
// Sources tried per channel during the sweep. The first two mirrors almost
// always cover it, so a dead channel costs two probes instead of five.
const MAX_SOURCES_PER_PROBE = 2;
const RELIST_THROTTLE = 700;
const PROBE_MANIFEST_TIMEOUT = 6000;
// The Vercel proxy fetches a whole live segment before answering, so the old
// 3.5s budget marked healthy streams DEAD when the first request was slow.
const PROBE_SEGMENT_TIMEOUT = 9000;
const PROBE_MAX_PLAYLIST_BYTES = 250000;
const PROBE_SEGMENT_BYTES = 8192;
const PROBE_URL_CACHE_TTL = 2 * 60 * 1000;
// A click only re-verifies when the last proof is older than this; inside the
// window playback starts instantly.
const PLAY_FRESH_MS = 90 * 1000;
const PLAY_CHECK_BUDGET = 7000;
const PROBE_MP4_BOX_TYPES = new Set(["ftyp", "styp", "moof", "moov", "sidx", "emsg", "mdat", "free", "skip"]);

let liveStatusCache = loadJSON(LIVE_CACHE_KEY, {});

// Results are pinned to the checker version that produced them; anything older
// (status only, no proof, no verified source) is discarded here and re-checked.
(function dropStaleStatusCache() {
  let changed = false;
  Object.keys(liveStatusCache).forEach((id) => {
    const entry = liveStatusCache[id];
    if (!entry || entry.v !== LIVE_CACHE_VERSION) {
      delete liveStatusCache[id];
      changed = true;
    }
  });
  if (changed) saveJSON(LIVE_CACHE_KEY, liveStatusCache);
})();

let activeProbes = 0;
const probeQueue = [];
let statusObserver = null;
let statusSaveTimer = null;

// Writing the whole cache after every single channel would stringify a 100 KB
// object well over a thousand times per sweep, so persistence is coalesced.
function persistStatusCacheSoon() {
  if (statusSaveTimer) return;
  statusSaveTimer = setTimeout(() => {
    statusSaveTimer = null;
    pruneStatusCache();
    saveJSON(LIVE_CACHE_KEY, liveStatusCache);
  }, 1200);
}

// Channel names come and go in these playlists, so entries for channels that no
// longer exist would otherwise accumulate in localStorage forever.
function pruneStatusCache() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  Object.keys(liveStatusCache).forEach((id) => {
    const entry = liveStatusCache[id];
    if (!entry || entry.v !== LIVE_CACHE_VERSION || entry.ts < cutoff) delete liveStatusCache[id];
  });
}
window.addEventListener("pagehide", () => {
  if (!statusSaveTimer) return;
  clearTimeout(statusSaveTimer);
  statusSaveTimer = null;
  saveJSON(LIVE_CACHE_KEY, liveStatusCache);
});

// Cached results carry the verified source URL, so a repeat visit can start
// straight on the mirror that worked instead of re-discovering it.
function getCachedStatus(chan) {
  const entry = liveStatusCache[chan.id];
  if (!entry || entry.v !== LIVE_CACHE_VERSION) return null;
  const ttl = entry.status === "off" ? LIVE_OFF_CACHE_TTL : LIVE_CACHE_TTL;
  if (Date.now() - entry.ts < ttl) {
    return { status: entry.status, url: entry.url || null, ts: entry.ts };
  }
  return null;
}
function setCachedStatus(chan, status, url) {
  liveStatusCache[chan.id] = { status, url: url || null, ts: Date.now(), v: LIVE_CACHE_VERSION };
  persistStatusCacheSoon();
}

// Decides each channel's starting badge state before any probing happens.
function initLiveStatus(chan) {
  if (chan.isOff) { chan.liveStatus = "off"; return; } // source explicitly marked it down — authoritative
  const cached = getCachedStatus(chan);
  chan.liveStatus = cached ? cached.status : "checking";
  chan.verifiedUrl = cached ? cached.url : null;
  chan.verifiedAt = cached ? cached.ts : 0;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

// ---- one abortable request ----
function probeTimer(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { controller, clear: () => clearTimeout(timer) };
}

async function probeFetch(url, opts = {}) {
  const t = probeTimer(opts.timeoutMs || PROBE_SEGMENT_TIMEOUT);
  const headers = {};
  if (opts.range) headers.Range = opts.range;
  try {
    return await fetch(url, {
      method: "GET",
      headers,
      mode: "cors",
      cache: "no-store",
      redirect: "follow",
      credentials: "omit",
      signal: t.controller.signal,
    });
  } finally {
    t.clear();
  }
}

// Reads at most maxBytes and cancels the rest — a live TS endpoint would
// happily stream forever if it were allowed to.
async function probeReadBytes(res, maxBytes) {
  try {
    if (!res.body || !res.body.getReader) {
      const buf = await res.arrayBuffer();
      return new Uint8Array(buf.slice(0, maxBytes));
    }
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    while (size < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value || !value.length) break;
      chunks.push(value);
      size += value.length;
    }
    try { reader.cancel(); } catch {}
    const out = new Uint8Array(Math.min(size, maxBytes));
    let off = 0;
    for (const chunk of chunks) {
      const take = Math.min(chunk.length, out.length - off);
      if (take <= 0) break;
      out.set(chunk.subarray(0, take), off);
      off += take;
    }
    return out;
  } catch {
    return new Uint8Array(0);
  }
}

// ---- playlist parsing ----
function probeResolve(base, relative) {
  try { return new URL(relative, base).href; } catch { return relative; }
}

function probeAttrs(line) {
  const out = {};
  const re = /([A-Za-z0-9_-]+)=("[^"]*"|[^,]*)/g;
  let m;
  while ((m = re.exec(line))) {
    let v = m[2].trim();
    if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
    out[m[1].toUpperCase()] = v;
  }
  return out;
}

function probeHasExtM3u(bytes) {
  const needle = "#EXTM3U";
  const limit = Math.min(bytes.length, 4096) - needle.length;
  for (let i = 0; i <= limit; i++) {
    let match = true;
    for (let k = 0; k < needle.length; k++) {
      if (bytes[i + k] !== needle.charCodeAt(k)) { match = false; break; }
    }
    if (match) return true;
  }
  return false;
}

// Rejects playlists whose video codec this browser cannot decode at all.
// Without this, a perfectly reachable HEVC channel counts as ON and then plays
// audio only (or nothing) on Chrome — another "ON but useless" case.
function probeCodecsPlayable(codecs) {
  if (!codecs) return true;
  const list = String(codecs).split(",").map((c) => c.trim()).filter(Boolean);
  if (!list.length) return true;
  const mime = `video/mp4; codecs="${list.join(",")}"`;
  let proven = false;
  let judged = false; // did this browser give a usable answer at all?

  try {
    if (window.MediaSource && typeof MediaSource.isTypeSupported === "function") {
      judged = true;
      if (MediaSource.isTypeSupported(mime)) proven = true;
    }
  } catch {}
  try {
    const video = document.createElement("video");
    if (video.canPlayType) {
      const verdict = video.canPlayType(mime);
      if (typeof verdict === "string") judged = true;
      if (verdict) proven = true; // "maybe" / "probably"
    }
  } catch {}

  if (proven) return true;
  // A browser that cannot answer must never have channels hidden because of it.
  if (!judged) return true;
  // Positively unsupported here: only distrust codecs that really are
  // undecodable in practice (HEVC / AV1 / Dolby Vision). H.264 is left alone
  // even in this branch, so one odd codec string can never hide half the site.
  return !/hvc1|hev1|dvh1|dvhe|av01|vp09/i.test(list.join(","));
}

// ---- byte-level verdicts ----
function probeLooksTextual(bytes) {
  const n = Math.min(bytes.length, 256);
  if (!n) return true;
  let printable = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 9 || b === 10 || b === 13) { printable++; continue; }
    if (b >= 32 && b <= 126) printable++;
  }
  return printable / n > 0.85;
}

// Decides whether a body is real media. This is the step that turns "the
// server said 200" into actual proof of a playable stream.
function classifyMediaBytes(bytes, contentType, encrypted) {
  const len = bytes.length;
  if (!len) return { ok: false, reason: "empty" };
  const ct = contentType || "";
  if (/text\/html|application\/json|text\/xml/i.test(ct)) return { ok: false, reason: "error-page" };
  if (len < 188) return { ok: false, reason: "too-small" };
  if (probeLooksTextual(bytes)) return { ok: false, reason: "error-page" };

  // MPEG-TS: a 0x47 sync byte every 188 bytes.
  let tsSync = 0;
  for (let i = 0; i < len && i < 188 * 10; i += 188) if (bytes[i] === 0x47) tsSync++;
  if (tsSync >= 2) return { ok: true, kind: "ts" };

  // ISO-BMFF / fragmented MP4: 4-byte box size followed by the box type.
  if (len >= 12) {
    const box = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (PROBE_MP4_BOX_TYPES.has(box)) return { ok: true, kind: "mp4" };
  }
  if (bytes[0] === 0x46 && bytes[1] === 0x4c && bytes[2] === 0x56) return { ok: true, kind: "flv" };
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { ok: true, kind: "webm" };
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return { ok: true, kind: "mp3" };
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return { ok: true, kind: "aac" };

  // AES-encrypted HLS segments are ciphertext, so no magic bytes survive — but
  // a real CDN still answers with a large binary body and a media content
  // type, while an error page is textual and was rejected above.
  const binaryish = /^(video\/|audio\/|application\/(octet-stream|mp2t|mpegurl|x-mpegurl|vnd\.apple\.mpegurl))/i.test(ct);
  if (binaryish && len >= 1024) return { ok: true, kind: encrypted ? "encrypted" : "binary" };
  if (encrypted && len >= 1024) return { ok: true, kind: "encrypted" };
  return { ok: false, reason: "not-media" };
}

async function probePlaylistText(url) {
  let res;
  try {
    res = await probeFetch(url, { timeoutMs: PROBE_MANIFEST_TIMEOUT });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const bytes = await probeReadBytes(res, PROBE_MAX_PLAYLIST_BYTES);
  if (!bytes.length) return null;
  let text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.indexOf("#EXTM3U") === -1) return null;
  return text;
}

async function probeSegmentBytes(url, opts = {}) {
  const encrypted = !!opts.encrypted;
  let res;
  try {
    res = await probeFetch(url, { timeoutMs: PROBE_SEGMENT_TIMEOUT, range: `bytes=0-${PROBE_SEGMENT_BYTES - 1}` });
  } catch {
    return { ok: false, reason: "network" };
  }
  // A few CDNs reject Range outright — ask again without it.
  if (res.status === 416) {
    try {
      res = await probeFetch(url, { timeoutMs: PROBE_SEGMENT_TIMEOUT });
    } catch {
      return { ok: false, reason: "network" };
    }
  }
  if (!res.ok) return { ok: false, reason: "http-" + res.status };
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const bytes = await probeReadBytes(res, PROBE_SEGMENT_BYTES);
  return classifyMediaBytes(bytes, contentType, encrypted);
}

function probePickVariant(text, base) {
  const lines = text.split(/\r?\n/);
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("#EXT-X-STREAM-INF")) continue;
    const attrs = probeAttrs(line);
    let j = i + 1;
    while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith("#"))) j++;
    const uri = lines[j] ? lines[j].trim() : "";
    if (!uri) continue;
    variants.push({
      url: probeResolve(base, uri),
      bandwidth: parseInt(attrs.BANDWIDTH || "0", 10) || 0,
      codecs: attrs.CODECS || "",
    });
  }
  // Cheapest variant first: it answers fastest and is still proof that the CDN
  // is serving this exact stream right now.
  variants.sort((a, b) => a.bandwidth - b.bandwidth);
  return variants;
}

async function probeMediaPlaylist(text, base, proxied) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let initUrl = null;
  let keyMethod = null;
  const segmentUrls = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (line.startsWith("#EXT-X-MAP:")) {
      const attrs = probeAttrs(line);
      if (attrs.URI) initUrl = probeResolve(base, attrs.URI);
    } else if (line.startsWith("#EXT-X-KEY:")) {
      const attrs = probeAttrs(line);
      if (attrs.METHOD) keyMethod = attrs.METHOD.toUpperCase();
    } else if (line.startsWith("#EXTINF")) {
      let j = i + 1;
      while (j < lines.length && (!lines[j] || lines[j].startsWith("#"))) j++;
      if (lines[j]) segmentUrls.push(probeResolve(base, lines[j]));
    }
  }

  const encrypted = !!keyMethod && keyMethod !== "NONE";
  const request = (u) => probeRequestUrl(u, proxied);

  // The LAST segment is the live edge and is the one certain to still exist: on
  // a live playlist the FIRST segment is the oldest and may already have aged
  // out of the CDN's window, which used to mark healthy channels as dead.
  const lastSegment = segmentUrls.length ? segmentUrls[segmentUrls.length - 1] : null;
  const firstSegment = segmentUrls.length ? segmentUrls[0] : null;

  if (lastSegment) {
    const verdict = await probeSegmentBytes(request(lastSegment), { encrypted });
    if (verdict.ok) return { ok: true, kind: verdict.kind, url: request(lastSegment) };
    // A URL-specific refusal is worth one look at the other end of the
    // playlist; a network failure means the whole host is unreachable, so it
    // is pointless (and slow) to ask again.
    if (firstSegment && firstSegment !== lastSegment && /^http-(403|404|410|416)$/.test(verdict.reason || "")) {
      const retry = await probeSegmentBytes(request(firstSegment), { encrypted });
      return retry.ok ? { ok: true, kind: retry.kind, url: request(firstSegment) } : retry;
    }
    if (!initUrl) return verdict;
  }

  // fMP4 single-file layouts can put everything behind EXT-X-MAP; when there is
  // no separate segment URI, the init segment is the only proof available.
  if (initUrl) {
    const initVerdict = await probeSegmentBytes(request(initUrl));
    if (initVerdict.ok) return { ok: true, kind: initVerdict.kind, url: request(initUrl) };
    if (!lastSegment) return initVerdict;
  }
  return { ok: false, reason: "no-segment" };
}

// A manifest fetched through our proxy comes back with every URL already
// rewritten to /api/proxy?url=... . Wrapping those a second time would make the
// proxy fetch itself — and the proxy's allowlist rejects that, so the whole
// channel would be marked OFF even though it plays. Leave them untouched.
function probeRequestUrl(url, proxied) {
  if (isProxyUrl(url)) return url;
  return proxied ? proxyWrapStream(url) : url;
}

async function probeHlsChain(requestUrl, proxied) {
  let base = realUrl(requestUrl);
  let text = await probePlaylistText(requestUrl);
  if (!text) return { ok: false, reason: "no-playlist" };

  // master -> variant (repeated for master-of-masters, up to a sane depth)
  for (let depth = 0; depth < 3 && /#EXT-X-STREAM-INF/.test(text); depth++) {
    const variants = probePickVariant(text, base);
    if (!variants.length) return { ok: false, reason: "no-variant" };
    const variant = variants.find((v) => probeCodecsPlayable(v.codecs)) || null;
    if (!variant) return { ok: false, reason: "codec-unsupported" };
    base = variant.url;
    text = await probePlaylistText(probeRequestUrl(base, proxied));
    if (!text) return { ok: false, reason: "variant-unreachable" };
  }
  if (/#EXT-X-STREAM-INF/.test(text)) return { ok: false, reason: "playlist-too-deep" };
  return await probeMediaPlaylist(text, base, proxied);
}

function probeDashAttr(tag, name) {
  const m = String(tag || "").match(new RegExp("\\b" + name + "\\s*=\\s*\"([^\"]+)\"", "i"));
  return m ? m[1] : "";
}
function probeDashExpand(template, rep) {
  return String(template || "")
    .replace(/\$RepresentationID\$/g, rep.id || "")
    .replace(/\$Bandwidth\$/g, rep.bandwidth || "")
    .replace(/\$Number(?::0\d+d)?\$/g, String(rep.number || 0))
    .replace(/\$Time\$/g, String(rep.time || rep.number || 0));
}
function probeDashPlans(text, base) {
  const sets = [...String(text).matchAll(/<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi)];
  const plans = [];
  sets.forEach((set) => {
    const attrs = set[1] || "", inner = set[2] || "";
    const tmplTag = (inner.match(/<SegmentTemplate\b[^>]*>/i) || [])[0] || "";
    if (!tmplTag) return;
    const initTemplate = probeDashAttr(tmplTag, "initialization");
    const mediaTemplate = probeDashAttr(tmplTag, "media");
    if (!initTemplate && !mediaTemplate) return;
    const number = parseInt(probeDashAttr(tmplTag, "startNumber") || "1", 10) || 1;
    const reps = [...inner.matchAll(/<Representation\b([^>]*)>/gi)].map((m) => m[1]);
    reps.slice(0, 2).forEach((repTag) => {
      const rep = {
        id: probeDashAttr(repTag, "id"),
        bandwidth: probeDashAttr(repTag, "bandwidth"),
        number,
      };
      const resolve = (t) => { try { return new URL(probeDashExpand(t, rep), base).href; } catch { return ""; } };
      plans.push({
        video: /mimeType\s*=\s*"video\//i.test(attrs) && !/mimeType\s*=\s*"audio\//i.test(attrs),
        initUrl: initTemplate ? resolve(initTemplate) : "",
        mediaUrl: mediaTemplate ? resolve(mediaTemplate) : "",
      });
    });
  });
  return plans.sort((a, b) => (b.video ? 1 : 0) - (a.video ? 1 : 0));
}

// DASH proof: the manifest must be real and at least one of its fMP4 segments
// must actually answer with media bytes. A 200 XML page alone is not enough.
async function probeDashManifest(requestUrl, proxied, rawUrl) {
  let res;
  try {
    res = await probeFetch(requestUrl, { timeoutMs: PROBE_MANIFEST_TIMEOUT });
  } catch {
    return { ok: false, reason: "network" };
  }
  if (!res.ok) return { ok: false, reason: "http-" + res.status };
  const bytes = await probeReadBytes(res, PROBE_MAX_PLAYLIST_BYTES);
  if (!bytes.length) return { ok: false, reason: "empty" };
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const plans = probeDashPlans(text, new URL(".", realUrl(requestUrl)).href);
  if (!plans.length) return { ok: false, reason: "no-dash-segments" };

  const meta = dashMetaFor(rawUrl);
  if (meta && meta.licenseType === "clearkey" && !dashClearKeys(meta.licenseKey)) {
    return { ok: false, reason: "no-clearkey" };
  }

  for (const plan of plans.slice(0, 4)) {
    for (const u of [plan.mediaUrl, plan.initUrl].filter(Boolean)) {
      const verdict = await probeSegmentBytes(probeRequestUrl(u, proxied), { encrypted: false });
      if (verdict.ok) return { ok: true, kind: "dash", url: u };
    }
  }
  return { ok: false, reason: "dash-segments-unreachable" };
}

// Entry point: decide whether one source URL is playable right now.
async function probeUrlDeep(rawUrl) {
  const requestUrl = playbackUrl(rawUrl);
  const proxied = isProxyUrl(requestUrl);
  const target = realUrl(requestUrl);

  if (isDashUrl(rawUrl) || /\.mpd(?:[?#]|$)/i.test(target)) {
    return await probeDashManifest(requestUrl, proxied, rawUrl);
  }
  if (/\.m3u8/i.test(target)) return await probeHlsChain(requestUrl, proxied);

  // Not an obvious playlist: sniff a small head of the response. This is what
  // catches both "it is really a TS stream" and "it is an m3u8 served from an
  // extension-less URL".
  let res;
  try {
    res = await probeFetch(requestUrl, { timeoutMs: PROBE_SEGMENT_TIMEOUT, range: "bytes=0-65535" });
  } catch {
    return { ok: false, reason: "network" };
  }
  if (res.status === 416) {
    try {
      res = await probeFetch(requestUrl, { timeoutMs: PROBE_SEGMENT_TIMEOUT });
    } catch {
      return { ok: false, reason: "network" };
    }
  }
  if (!res.ok) return { ok: false, reason: "http-" + res.status };

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const bytes = await probeReadBytes(res, 65536);
  if (!bytes.length) return { ok: false, reason: "empty" };
  if (!/text\/html/i.test(contentType) && probeHasExtM3u(bytes)) {
    return await probeHlsChain(requestUrl, proxied);
  }
  // A plain HTTP stream is never an AES-encrypted HLS segment, so opaque
  // bytes here must not be waved through as "probably media".
  const verdict = classifyMediaBytes(bytes, contentType, false);
  return verdict.ok
    ? { ok: true, kind: verdict.kind, url: requestUrl }
    : { ok: false, reason: verdict.reason, url: requestUrl };
}

// Safari (and older iOS) can play HLS natively even when XHR is blocked by
// CORS, which a fetch-based probe simply cannot see. Worth trying only where
// the failure looked like a network/CORS block, only for HLS, and only a
// limited number of times per sweep so it can never slow everyone else down.
const PROBE_NATIVE_HLS_SUPPORTED = (() => {
  try { return !!document.createElement("video").canPlayType("application/vnd.apple.mpegurl"); } catch { return false; }
})();
let probeNativeBudget = 40;

function probeNativePlayable(url) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch {}
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 6000);
    v.muted = true;
    v.preload = "auto";
    v.playsInline = true;
    v.addEventListener("loadedmetadata", () => finish(true), { once: true });
    v.addEventListener("error", () => finish(false), { once: true });
    try { v.src = url; v.load(); } catch { finish(false); }
  });
}

// Results are memoised per source URL: the playlists repeat the same mirrors
// across dozens of channel cards, so one probe answers many channels.
const probeUrlCache = new Map();

function probeUrlCached(rawUrl) {
  const now = Date.now();
  const hit = probeUrlCache.get(rawUrl);
  if (hit && now - hit.ts < PROBE_URL_CACHE_TTL) return hit.promise;

  const promise = (async () => {
    const deep = await probeUrlDeep(rawUrl).catch(() => ({ ok: false, reason: "error" }));
    if (deep.ok) return deep;
    if (PROBE_NATIVE_HLS_SUPPORTED && /\.m3u8/i.test(realUrl(rawUrl)) && deep.reason === "network" && probeNativeBudget > 0) {
      probeNativeBudget--;
      const nativeOk = await probeNativePlayable(playbackUrl(rawUrl));
      if (nativeOk) return { ok: true, kind: "native", url: playbackUrl(rawUrl) };
    }
    return deep;
  })();

  probeUrlCache.set(rawUrl, { ts: now, promise });
  if (probeUrlCache.size > 4000) {
    for (const [key, entry] of probeUrlCache) {
      if (now - entry.ts > PROBE_URL_CACHE_TTL) probeUrlCache.delete(key);
    }
  }
  return promise;
}

// Forget a stale failure and prove the channel again right now. Used when a
// visitor taps an OFF card: a cached OFF is only a snapshot, not a verdict.
// Row-only cards call this when tapped; expose the same priority queue used by
// the main grid so the recheck actually runs instead of silently doing nothing.
window.enqueueProbe = enqueueProbe;

async function recheckChannelStatus(chan) {
  if (!chan) return;
  delete liveStatusCache[chan.id];
  persistStatusCacheSoon();
  (chan.sources || []).forEach((u) => {
    probeUrlCache.delete(u);
    probeUrlCache.delete(playbackUrl(u));
  });
  chan.liveStatus = "checking";
  chan.verifiedUrl = null;
  chan.verifiedAt = 0;
  chan._queued = false;
  updateCardStatusBadge(chan);
  if (typeof window.updateLeBadge === "function") window.updateLeBadge(chan);

  // Do not reuse a memoised failure from the sweep that produced the OFF. This
  // is a user-initiated second opinion: ask the CDN again, right now.
  const urls = (chan.sources || []).slice(0, MAX_SOURCES_PER_PROBE);
  const result = await withTimeout(probeRaceSourcesFresh(urls), 20000);
  if (!result) return;
  chan.liveStatus = result.ok ? "on" : "off";
  chan.verifiedUrl = result.ok ? result.rawUrl : null;
  chan.verifiedAt = result.ok ? Date.now() : 0;
  setCachedStatus(chan, chan.liveStatus, chan.verifiedUrl);
  updateCardStatusBadge(chan);
  if (typeof window.updateLeBadge === "function") window.updateLeBadge(chan);
}
window.recheckChannelStatus = recheckChannelStatus;

// Races every mirror of a channel and resolves on the first one that is proven
// playable — one timeout per channel instead of one per source.
function probeRaceSources(rawUrls) {
  return new Promise((resolve) => {
    const list = (rawUrls || []).filter(Boolean);
    if (!list.length) { resolve({ ok: false, rawUrl: null }); return; }
    let pending = list.length;
    let settled = false;
    list.forEach((rawUrl) => {
      probeUrlCached(rawUrl)
        .then((result) => {
          if (settled) return;
          if (result && result.ok) { settled = true; resolve({ ok: true, rawUrl, kind: result.kind }); return; }
          pending -= 1;
          if (pending === 0) { settled = true; resolve({ ok: false, rawUrl: null }); }
        })
        .catch(() => {
          if (settled) return;
          pending -= 1;
          if (pending === 0) { settled = true; resolve({ ok: false, rawUrl: null }); }
        });
    });
  });
}

// Same race, but every request is new. Used only for an explicit recheck so a
// stale memoised failure cannot confirm the OFF badge it was meant to replace.
function probeRaceSourcesFresh(rawUrls) {
  return new Promise((resolve) => {
    const list = (rawUrls || []).filter(Boolean);
    if (!list.length) { resolve({ ok: false, rawUrl: null }); return; }
    let pending = list.length;
    let settled = false;
    list.forEach((rawUrl) => {
      probeUrlDeep(rawUrl)
        .then((result) => {
          if (settled) return;
          if (result && result.ok) { settled = true; resolve({ ok: true, rawUrl, kind: result.kind }); return; }
          pending -= 1;
          if (pending === 0) { settled = true; resolve({ ok: false, rawUrl: null }); }
        })
        .catch(() => {
          if (settled) return;
          pending -= 1;
          if (pending === 0) { settled = true; resolve({ ok: false, rawUrl: null }); }
        });
    });
  });
}

async function probeChannelStatus(chan) {
  if (chan.isOff) return; // never override an authoritative source-level off
  const urls = (chan.sources || []).slice(0, MAX_SOURCES_PER_PROBE);
  const result = await probeRaceSources(urls);
  chan.liveStatus = result.ok ? "on" : "off";
  chan.verifiedUrl = result.ok ? result.rawUrl : null;
  chan.verifiedAt = result.ok ? Date.now() : 0;
  setCachedStatus(chan, chan.liveStatus, chan.verifiedUrl);
  updateCardStatusBadge(chan);
  onStatusResolved();
}

// Reality disagreed with the badge: the player could not get this channel
// going. Demote it immediately so the next visitor is not sent down the same
// dead end, and let the grid hide it like any other dead channel.
function markChannelDead(chan) {
  if (!chan) return;
  chan.liveStatus = "off";
  chan.verifiedUrl = null;
  chan.verifiedAt = 0;
  setCachedStatus(chan, "off", null);
  updateCardStatusBadge(chan);
  updateChipCounts();
  onStatusResolved();
}

// The video element really produced playback — the strongest proof there is.
function markChannelLive(chan, rawUrl) {
  if (!chan) return;
  chan.liveStatus = "on";
  if (rawUrl) chan.verifiedUrl = rawUrl;
  chan.verifiedAt = Date.now();
  setCachedStatus(chan, "on", chan.verifiedUrl);
  updateCardStatusBadge(chan);
}

// Called just before playback. Returns a raw source URL that is playable right
// now, or null. This is what stops a stale ON badge from opening a dead player.
async function probeChannelNow(chan) {
  if (!chan) return null;
  const urls = (chan.sources || []).slice(0, 3);
  if (!urls.length) return null;
  const result = await withTimeout(probeRaceSources(urls), PLAY_CHECK_BUDGET);
  return result && result.ok ? result.rawUrl : null;
}

function updateCardStatusBadge(chan) {
  const card = document.querySelector(`.chan-card[data-id="${chan.id}"]`);
  if (!card) return;
  const badge = card.querySelector(".chan-status");
  if (!badge) return;
  badge.className = "chan-status " + statusClass(chan.liveStatus);
  badge.textContent = statusText(chan.liveStatus);
  card.classList.toggle("is-off", chan.liveStatus === "off");
}

function statusClass(status) {
  if (status === "on") return "status-on";
  if (status === "off") return "status-off";
  return "status-checking";
}
function statusText(status) {
  if (status === "on") return "ON";
  if (status === "off") return "OFF";
  return "•••";
}

function runProbeQueue() {
  while (activeProbes < MAX_CONCURRENT_PROBES && probeQueue.length) {
    const chan = probeQueue.shift();
    chan._queued = false;
    if (chan.liveStatus !== "checking") continue;
    activeProbes++;
    probeChannelStatus(chan).finally(() => { activeProbes--; runProbeQueue(); });
  }
}

// `priority` pushes a channel to the front — used for cards the visitor can
// actually see right now, so those resolve first even mid-sweep.
function enqueueProbe(chan, priority) {
  if (chan.liveStatus !== "checking") return;
  if (chan._queued) {
    if (priority) {
      const i = probeQueue.indexOf(chan);
      if (i > 0) { probeQueue.splice(i, 1); probeQueue.unshift(chan); }
    }
    return;
  }
  chan._queued = true;
  if (priority) probeQueue.unshift(chan);
  else probeQueue.push(chan);
  runProbeQueue();
}

// ---------- Background sweep: every channel, not just visible ones ----------
// Off channels are hidden from the grid, which breaks a purely lazy model: a
// hidden card never scrolls into view, so it could never be re-checked and
// could never come back once it went OFF. Sweeping the whole list in the
// background fixes that and is also what makes the channel counter honest — it
// can only count channels that have been proven playable.
function startStatusSweep() {
  // The old sweep probed every channel at startup and showed a "checking
  // 202/276" progress bar. That delayed the grid for everyone. Now channels
  // load immediately from cache/source flags; only cards the visitor actually
  // sees (or taps) are proven, through the existing IntersectionObserver.
  return;
}

// Derived from live channel state rather than a running tally, so it can never
// drift out of sync across repeated sweeps.
function scanStats() {
  let done = 0;
  CHANNELS.forEach((c) => { if (c.liveStatus !== "checking") done++; });
  return { done, total: CHANNELS.length };
}

function updateScanProgress() {
  // Progress UI removed — no-op kept so cached HTML cannot throw.
  return;
}

function onStatusResolved() {
  updateScanProgress();
  scheduleRelist();
}

// Every few minutes, hand back to the sweep any channel whose proof has
// expired. A channel that comes back online flips to ON and un-hides itself on
// its own; one that went down disappears. Skipped while the tab is in the
// background so it never burns a visitor's data when nobody is looking.
function startPeriodicRecheck() {
  // Disabled with the startup sweep. A card is re-proved when it becomes
  // visible or when the visitor taps it, so nothing burns time in the background.
  return;
}

function getStatusObserver() {
  if (statusObserver) return statusObserver;
  statusObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const chan = CHANNELS.find((c) => c.id === entry.target.dataset.id);
        if (chan) enqueueProbe(chan, true); // on screen — jump the sweep queue
        statusObserver.unobserve(entry.target);
      });
    },
    { rootMargin: "150px" }
  );
  return statusObserver;
}

// ---------- Off-channel auto-hide (single source of truth) ----------
// Most channels in the merged playlists are dead at any given moment, so the
// site lists only the ones whose stream was actually reachable. Everything that
// shows a channel count or walks the channel list goes through the two helpers
// below, so the grid, the category chips, the source filter, the player's
// channel list and prev/next can never disagree with each other.
const LS_SHOW_OFF = "obiram_show_off_channels";
let SHOW_OFF_CHANNELS = loadJSON(LS_SHOW_OFF, false) === true;

function isChannelVisible(chan) {
  // Admin-hidden channels are hidden for everyone, except the admin while
  // admin mode is on (so they can unhide them). Everything else stays visible,
  // including OFF channels (with their badge), per the preference above.
  try {
    if (chan && chan._adminHidden && !adminModeOn()) return false;
  } catch {}
  return true;
}
function visibleChannels() {
  // Admin-set positions come first (lowest position number first). Channels
  // without a position (0) keep their original playlist order after them.
  return CHANNELS.filter(isChannelVisible)
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const ap = Number(a.c._sortOrder) || 0;
      const bp = Number(b.c._sortOrder) || 0;
      const aPos = ap > 0;
      const bPos = bp > 0;
      if (aPos && bPos && ap !== bp) return ap - bp;
      if (aPos !== bPos) return aPos ? -1 : 1;
      return a.i - b.i;
    })
    .map((x) => x.c);
}

function chipCounts() {
  const visible = visibleChannels();
  const visibleIds = new Set(visible.map((c) => c.id));
  const counts = {
    all: visible.length,
    favs: loadJSON(favKey(), []).filter((id) => visibleIds.has(id)).length,
    pinned: visible.filter((c) => c.isPinned).length,
    other: 0,
  };
  CATEGORY_DEFS.forEach((d) => (counts[d.key] = 0));
  visible.forEach((c) => { counts[c.category] = (counts[c.category] || 0) + 1; });
  return counts;
}

function renderChipBar() {
  const bar = $("#chipBar");
  const counts = chipCounts();
  const chips = [
    { key: "all", label: "🌐 All" },
    { key: "favs", label: "❤️ Favs" },
    { key: "pinned", label: "📌 Pinned" },
    ...CATEGORY_DEFS,
    { key: "other", label: "📂 Other" },
  ];
  bar.innerHTML = chips
    .map(
      (c) =>
        `<button class="chip${c.key === currentChip ? " active" : ""}" data-key="${c.key}">${c.label} <span class="chip-cnt">${counts[c.key] || 0}</span></button>`
    )
    .join("");
  bar.querySelectorAll(".chip").forEach((btn) => {
    btn.addEventListener("click", () => setChip(btn.dataset.key));
  });
  updateChipArrows();
}

// Refreshes just the numbers in the chip bar. Rebuilding the whole bar on every
// resolved probe would reset its horizontal scroll under the visitor's finger.
function updateChipCounts() {
  const counts = chipCounts();
  $$("#chipBar .chip").forEach((btn) => {
    const cnt = btn.querySelector(".chip-cnt");
    if (cnt) cnt.textContent = counts[btn.dataset.key] || 0;
  });
}

// ── left/right arrow navigation for the category chip bar ──
function updateChipArrows() {
  const bar = $("#chipBar");
  const left = $("#chipArrowLeft");
  const right = $("#chipArrowRight");
  if (!bar || !left || !right) return;
  const scrollable = bar.scrollWidth - bar.clientWidth;
  left.classList.toggle("hidden", bar.scrollLeft <= 4);
  right.classList.toggle("hidden", scrollable <= 4 || bar.scrollLeft >= scrollable - 4);
}

function setupChipScrollIndicator() {
  const bar = $("#chipBar");
  const left = $("#chipArrowLeft");
  const right = $("#chipArrowRight");
  if (!bar) return;
  bar.addEventListener("scroll", updateChipArrows, { passive: true });
  window.addEventListener("resize", updateChipArrows);
  window.addEventListener("load", updateChipArrows);
  left?.addEventListener("click", () => bar.scrollBy({ left: -220, behavior: "smooth" }));
  right?.addEventListener("click", () => bar.scrollBy({ left: 220, behavior: "smooth" }));

  // the chip bar's true scrollWidth isn't reliable until fonts/layout fully
  // settle right after first paint — a ResizeObserver plus a couple of
  // deferred checks make sure the arrow shows up correctly on first load,
  // not only after a manual zoom-out/zoom-in forces a reflow.
  if (window.ResizeObserver) {
    new ResizeObserver(() => updateChipArrows()).observe(bar);
  }
  requestAnimationFrame(() => requestAnimationFrame(updateChipArrows));
  setTimeout(updateChipArrows, 300);
  setTimeout(updateChipArrows, 1000);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(updateChipArrows);
  }
}

// ── keep the channel-list sidebar the same height as the player, with its
// own internal scrollbar, instead of stretching the whole page (desktop only) ──
function syncPaneHeights() {
  const playerPane = $("#playerPane");
  const channelPane = document.querySelector(".channel-pane");
  if (!playerPane || !channelPane) return;
  if (playerPane.classList.contains("player-float")) return; // floating size is not the pane size

  if (window.innerWidth <= 860) {
    channelPane.style.maxHeight = "";
    channelPane.style.overflowY = "";
    return;
  }
  channelPane.style.maxHeight = playerPane.offsetHeight + "px";
  channelPane.style.overflowY = "auto";
}

function setupPaneHeightSync() {
  const playerPane = $("#playerPane");
  if (!playerPane) return;
  syncPaneHeights();
  if (window.ResizeObserver) {
    new ResizeObserver(() => syncPaneHeights()).observe(playerPane);
  }
  window.addEventListener("resize", syncPaneHeights);
}

function setChip(key) {
  currentChip = key;
  $$(".chip").forEach((c) => c.classList.toggle("active", c.dataset.key === key));
  const search = $("#searchInput");
  if (search) search.value = "";
  const searchClear = $("#searchClear");
  if (searchClear) searchClear.classList.add("hidden");
  applyFilters();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ---------- Channel card ----------
function channelCard(chan) {
  const card = document.createElement("div");
  card.className = "chan-card" + (chan.liveStatus === "off" ? " is-off" : "");
  card.dataset.id = chan.id;

  const favs = loadJSON(favKey(), []);
  const isFav = favs.includes(chan.id);

  const badgeHtml = chan.liveStatus === "off"
    ? `<span class="chan-badge chan-badge-off">OFF</span>`
    : chan.isNew
    ? `<span class="chan-badge chan-badge-new">NEW</span>`
    : "";

  // One edit button per card; clicking opens a fixed-position popup menu
  // (positioned in viewport space so card/pane overflow can never clip it).
  const adminBar = adminModeOn()
    ? `<button class="chan-admin-edit" data-admin-edit="${chan.id}" title="Edit channel (admin)"><i class="fa-solid fa-pen"></i></button>`
    : "";

  card.innerHTML = `
    ${chan.isPinned ? `<span class="chan-pin-mark" title="Admin Pinned">📌</span>` : ""}
    ${adminBar}
    <button class="chan-fav ${isFav ? "on" : ""}" aria-label="Favorite" data-id="${chan.id}">
      <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-10.2-9.2C.3 8.7 1.8 5 5.4 4.3c2-.4 3.9.5 5 2.2l1.6 2.4 1.6-2.4c1.1-1.7 3-2.6 5-2.2 3.6.7 5.1 4.4 3.6 7.5C19.5 16.4 12 21 12 21z"/></svg>
    </button>
    <button class="chan-split-add" aria-label="Open in second slot" data-id="${chan.id}" title="Play as the second channel">
      <i class="fa-solid fa-plus"></i>
    </button>
    <span class="chan-status ${statusClass(chan.liveStatus)}" title="Stream status">${statusText(chan.liveStatus)}</span>
    <div class="chan-icon-box">
      ${badgeHtml}
      ${
        chan.logo
          ? `<img src="${chan.logo}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML='<div class=&quot;chan-logo-fallback&quot;>${chan.name.slice(0, 2).toUpperCase()}</div>'">`
          : `<div class="chan-logo-fallback">${chan.name.slice(0, 2).toUpperCase()}</div>`
      }
    </div>
    <div class="chan-name">${chan.name}</div>
  `;

  card.addEventListener("click", (e) => {
    if (e.target.closest(".chan-fav") || e.target.closest(".chan-split-add") || e.target.closest(".chan-admin-edit")) return;
    openPlayer(chan);
  });

  // Single edit button toggles the shared fixed-position popup menu.
  const editBtn = card.querySelector(".chan-admin-edit");
  if (editBtn) {
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openAdminMenuFor(chan, editBtn);
    });
  }

  card.querySelector(".chan-fav").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleFav(chan.id);
    e.currentTarget.classList.toggle("on");
    updateChipCounts();
    if (currentChip === "favs") applyFilters();
  });

  card.querySelector(".chan-split-add").addEventListener("click", (e) => {
    e.stopPropagation();
    openSplitChannel(chan);
  });

  // No automatic status observation during grid rendering: playback/checks are
  // user-driven through openPlayer, not an auto-tuning sweep on page load.

  return card;
}

// ---------- Admin edit popup (fixed-position, never clipped) ----------
let _adminMenuEl = null;
let _adminMenuChan = null;

function ensureAdminMenu() {
  if (_adminMenuEl) return _adminMenuEl;
  const m = document.createElement("div");
  m.id = "chanAdminMenu";
  m.className = "chan-admin-menu-fixed hidden";
  m.setAttribute("role", "menu");
  document.body.appendChild(m);
  _adminMenuEl = m;
  return m;
}

function closeAdminMenu() {
  if (_adminMenuEl) _adminMenuEl.classList.add("hidden");
  _adminMenuChan = null;
}

function openAdminMenuFor(chan, anchorBtn) {
  const menu = ensureAdminMenu();
  const same = _adminMenuChan && _adminMenuChan.id === chan.id && !menu.classList.contains("hidden");
  if (same) { closeAdminMenu(); return; }
  _adminMenuChan = chan;
  const ov = _channelOverrides[chan.id] || {};
  menu.innerHTML =
    '<div class="chan-admin-item-head">' + escHtml(chan.name || chan.id) + '</div>' +
    '<button type="button" class="chan-admin-item" data-act="check"><i class="fa-solid fa-rotate"></i> Check now</button>' +
    '<button type="button" class="chan-admin-item' + (chan._adminHidden ? ' on-hide' : '') + '" data-act="hide"><i class="fa-solid fa-eye-slash"></i> ' + (chan._adminHidden ? 'Unhide for everyone' : 'Hide for everyone') + '</button>' +
    '<button type="button" class="chan-admin-item' + (chan.isNew ? ' on-new' : '') + '" data-act="new"><i class="fa-solid fa-tag"></i> ' + (chan.isNew ? 'Remove NEW tag' : 'Add NEW tag') + '</button>' +
    '<button type="button" class="chan-admin-item" data-act="rename"><i class="fa-solid fa-pen"></i> Rename…</button>' +
    '<button type="button" class="chan-admin-item" data-act="category"><i class="fa-solid fa-folder-open"></i> Change category…</button>' +
    '<button type="button" class="chan-admin-item" data-act="position"><i class="fa-solid fa-arrow-down-wide-narrow"></i> Set position…</button>';
  menu.querySelectorAll(".chan-admin-item").forEach((it) => {
    it.addEventListener("click", async (e) => {
      e.stopPropagation();
      const act = it.dataset.act;
      closeAdminMenu();
      try {
        if (act === "check") {
          await recheckChannelStatus(chan);
        } else if (act === "hide") {
          await setChannelOverride(chan.id, { hidden: !chan._adminHidden, isNew: !!chan.isNew, nameOverride: chan._nameOverride || "", categoryOverride: chan._categoryOverride || "" });
          toast(chan._adminHidden ? "Channel hidden for everyone" : "Channel visible again");
          applyFilters();
        } else if (act === "new") {
          await setChannelOverride(chan.id, { hidden: !!chan._adminHidden, isNew: !chan.isNew, nameOverride: chan._nameOverride || "", categoryOverride: chan._categoryOverride || "" });
          toast(chan.isNew ? "NEW tag added" : "NEW tag removed");
          applyFilters();
        } else if (act === "rename") {
          const nextName = prompt("Rename channel for everyone:\n(current: " + chan.name + ")", chan.name);
          if (nextName === null) return;
          const clean = String(nextName).trim().slice(0, 120);
          if (!clean || clean === chan.name) return;
          chan._nameOverride = clean;
          await setChannelOverride(chan.id, { hidden: !!chan._adminHidden, isNew: !!chan.isNew, nameOverride: clean, categoryOverride: chan._categoryOverride || "" });
          chan.name = clean;
          toast("Channel renamed for everyone");
          applyFilters();
        } else if (act === "category") {
          const opts = [...CATEGORY_DEFS.map((d) => d.key), "other"];
          const cur = _channelOverrides[chan.id] && _channelOverrides[chan.id].categoryOverride ? _channelOverrides[chan.id].categoryOverride : (chan.category || "other");
          const pick = prompt("Change category for everyone:\n(" + opts.join(", ") + ")\ncurrent: " + cur, cur);
          if (pick === null) return;
          const key = String(pick).trim().toLowerCase();
          if (!key || opts.indexOf(key) < 0) { toast("Unknown category: " + pick); return; }
          chan._categoryOverride = key;
          const appliedKey = key === "other" ? "" : key;
          await setChannelOverride(chan.id, { hidden: !!chan._adminHidden, isNew: !!chan.isNew, nameOverride: chan._nameOverride || "", categoryOverride: appliedKey });
          chan.category = key;
          toast("Category changed for everyone");
          applyFilters();
          renderAdminPanel();
        } else if (act === "position") {
          const curPos = chan._sortOrder || 0;
          const pick = prompt("Set display position for everyone:\n(lower number = earlier; 0 = default order)\ncurrent: " + (curPos || "default"), curPos ? String(curPos) : "");
          if (pick === null) return;
          const num = parseInt(String(pick).trim(), 10);
          if (isNaN(num) || num < 0 || num > 999999) { toast("Enter a number between 0 and 999999"); return; }
          chan._sortOrder = num;
          await setChannelOverride(chan.id, { hidden: !!chan._adminHidden, isNew: !!chan.isNew, nameOverride: chan._nameOverride || "", categoryOverride: chan._categoryOverride || "", sortOrder: num });
          toast("Position saved for everyone");
          applyFilters();
          renderAdminPanel();
        }
      } catch (err) {
        toast((err && err.message) || "Could not update channel");
      }
      renderAdminPanel();
    });
  });
  // Position in viewport space, clamped to stay fully on screen.
  const r = anchorBtn.getBoundingClientRect();
  menu.classList.remove("hidden");
  const mw = menu.offsetWidth || 220;
  const mh = menu.offsetHeight || 200;
  let left = r.right - mw;
  let top = r.bottom + 6;
  if (left < 8) left = 8;
  if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  menu.style.left = left + "px";
  menu.style.top = top + "px";
}

// ---------- Close admin menu on outside click / scroll / resize ----------
document.addEventListener("click", (e) => {
  if (!_adminMenuEl || _adminMenuEl.classList.contains("hidden")) return;
  if (e.target.closest(".chan-admin-edit") || e.target.closest(".chan-admin-menu-fixed")) return;
  closeAdminMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeAdminMenu();
});
window.addEventListener("resize", closeAdminMenu, { passive: true });
window.addEventListener("scroll", closeAdminMenu, { passive: true, capture: true });

// ---------- Category browser (all sources merged, grouped by category) ----------
// Replaces the old per-source rows (XNIPTV / Nafi TV / ...) with one unified
// list grouped by category (Sports, Bangla, Movies, ...). Rendered below
// Live Events. Respects search text + source filter; the chip bar above the
// sidebar still filters the sidebar grid.
function renderCategoryBrowser() {
  const host = document.getElementById("catBrowser");
  const empty = document.getElementById("catEmptyState");
  if (!host) return;
  const section = document.getElementById("catBrowserSection");
  const searchEl = document.getElementById("searchInput");
  const q = searchEl ? searchEl.value.trim().toLowerCase() : "";
  let pool = visibleChannels();
  if (currentSourceFilter !== "all") {
    pool = pool.filter((c) => c.sourceTags && c.sourceTags.has(currentSourceFilter));
  }
  if (q) {
    pool = pool.filter((c) => c.name.toLowerCase().includes(q) || c.group.toLowerCase().includes(q));
  }
  host.innerHTML = "";
  const byCategory = new Map();
  pool.forEach((c) => {
    const key = c.category || "other";
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key).push(c);
  });
  const orderedKeys = [...CATEGORY_DEFS.map((d) => d.key), "other"];
  let shown = 0;
  orderedKeys.forEach((key) => {
    const items = byCategory.get(key);
    if (!items || !items.length) return;
    shown += items.length;
    const def = CATEGORY_DEFS.find((d) => d.key === key);
    const label = def ? def.label.replace(/^[^A-Za-z0-9]+/, "").trim() || def.label : "Others";
    const sec = document.createElement("div");
    sec.className = "cat-section";
    sec.innerHTML = `<div class="cat-section-title">${escHtml(label)} <span class="cs-count">${items.length}</span></div><div class="grid icon-grid"></div>`;
    const sub = sec.querySelector(".icon-grid");
    items.forEach((c) => sub.appendChild(channelCard(c)));
    host.appendChild(sec);
  });
  if (empty) {
    empty.classList.toggle("hidden", shown > 0);
    const t = document.getElementById("catEmptyText");
    const hint = document.getElementById("catEmptyHint");
    if (t && hint) {
      if (q) { t.textContent = "No channels found"; hint.textContent = "Try another name"; }
      else { t.textContent = "No channels in this view"; hint.textContent = "Try a different source filter"; }
    }
  }
  if (section) section.classList.toggle("hidden", shown === 0);
}

// ---------- Admin Panel: edited channels with live status ----------
function renderAdminPanel() {
  const body = document.getElementById("adminPanelBody");
  if (!body) return;
  if (!isAdminUser()) {
    body.innerHTML = '<div class="chk-empty">Log in as admin (shamimadmin) to see edited channels.</div>';
    return;
  }
  const ids = Object.keys(_channelOverrides || {});
  if (!ids.length) {
    body.innerHTML = '<div class="chk-empty">No edited channels yet. Use the ✏️ button on any channel card (Admin mode ON).</div>';
    return;
  }
  const byId = {};
  (typeof CHANNELS !== "undefined" && CHANNELS ? CHANNELS : []).forEach((c) => { byId[c.id] = c; });
  const rows = ids.map((id) => {
    const ov = _channelOverrides[id] || {};
    const ch = byId[id];
    const name = (ov.nameOverride || (ch && ch.name) || id);
    const cat = ov.categoryOverride || (ch && ch.category) || "other";
    const status = ch ? (ch.liveStatus || "checking") : "unknown";
    const tags = [];
    if (ov.hidden) tags.push('<span class="adm-tag adm-tag-hide">Hidden</span>');
    if (ov.isNew) tags.push('<span class="adm-tag adm-tag-new">NEW</span>');
    if (ov.nameOverride) tags.push('<span class="adm-tag">Renamed</span>');
    if (ov.categoryOverride) tags.push('<span class="adm-tag">Category: ' + escHtml(cat) + '</span>');
    if (ov.sortOrder) tags.push('<span class="adm-tag">Pos ' + ov.sortOrder + '</span>');
    return { id, name, cat, status, tags: tags.join(" "), chan: ch || null, sortOrder: Number(ov.sortOrder) || 0 };
  });
  rows.sort((a, b) => {
    const aPos = a.sortOrder > 0;
    const bPos = b.sortOrder > 0;
    if (aPos && bPos && a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (aPos !== bPos) return aPos ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });
  const counts = { on: 0, off: 0, checking: 0, unknown: 0, hidden: 0, fresh: 0 };
  rows.forEach((r) => {
    if (r.status === "on") counts.on++;
    else if (r.status === "off") counts.off++;
    else if (r.status === "checking") counts.checking++;
    else counts.unknown++;
    const ov = _channelOverrides[r.id] || {};
    if (ov.hidden) counts.hidden++;
    if (ov.isNew) counts.fresh++;
  });
  let html = `<div class="adm-summary">
      <span><b>${rows.length}</b> edited</span>
      <span class="w"><b>${counts.on}</b> ON</span>
      <span class="d"><b>${counts.off}</b> OFF</span>
      <span><b>${counts.checking}</b> checking</span>
      <span><b>${counts.hidden}</b> hidden</span>
      <span><b>${counts.fresh}</b> NEW</span>
    </div>`;
  html += '<div class="adm-list">' + rows.map((r) => {
    const stCls = r.status === "on" ? "working" : r.status === "off" ? "dead" : "checking";
    const stTxt = r.status === "on" ? "ON" : r.status === "off" ? "OFF" : r.status === "checking" ? "Checking…" : "Not in lists";
    return `<div class="adm-row">
      <span class="chk-dot ${stCls}" title="${stTxt}"></span>
      <div class="adm-info">
        <div class="adm-name" title="${escHtml(r.name)}">${escHtml(r.name)}</div>
        <div class="adm-meta">${escHtml(r.cat)} · ${stTxt} · <span class="adm-id">${escHtml(r.id)}</span></div>
      </div>
      <div class="adm-tags">${r.tags}</div>
      <div class="adm-actions">
        <button class="chk-act" data-adm-open="${escHtml(r.id)}" title="Play / open"><i class="fa-solid fa-play"></i></button>
        <button class="chk-act" data-adm-check="${escHtml(r.id)}" title="Check now"><i class="fa-solid fa-rotate"></i></button>
        <button class="chk-act rm" data-adm-clear="${escHtml(r.id)}" title="Remove all edits"><i class="fa-solid fa-trash-can"></i></button>
      </div>
    </div>`;
  }).join("") + "</div>";
  body.innerHTML = html;
  body.querySelectorAll("[data-adm-open]").forEach((b) => {
    b.addEventListener("click", () => {
      const ch = byId[b.dataset.admOpen];
      if (ch) openPlayer(ch);
    });
  });
  body.querySelectorAll("[data-adm-check]").forEach((b) => {
    b.addEventListener("click", async () => {
      const ch = byId[b.dataset.admCheck];
      if (!ch) return;
      b.disabled = true;
      try { await recheckChannelStatus(ch); } catch {}
      b.disabled = false;
      renderAdminPanel();
    });
  });
  body.querySelectorAll("[data-adm-clear]").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = b.dataset.admClear;
      if (!confirm("Remove all admin edits for this channel?")) return;
      try {
        await setChannelOverride(id, { hidden: false, isNew: false, nameOverride: "", categoryOverride: "", sortOrder: 0 });
        toast("Edits removed");
        try { applyFilters(); } catch {}
        renderAdminPanel();
      } catch (err) { toast(err.message || "Could not clear edits"); }
    });
  });
}

// ---------- Server / source filter menu ----------
function sourceCounts() {
  const visible = visibleChannels();
  const counts = { all: visible.length };
  SOURCE_NAMES.forEach((s) => (counts[s] = 0));
  visible.forEach((c) => c.sourceTags.forEach((s) => (counts[s] = (counts[s] || 0) + 1)));
  return counts;
}

function renderServerFilterMenu() {
  const wrap = $("#serverFilterMenu");
  if (!wrap) return;
  const counts = sourceCounts();

  const items = [{ key: "all", label: "🌐 All sources" }, ...allSourceNames().map((s) => ({ key: s, label: `🖥️ ${s}` }))];
  wrap.innerHTML = items
    .map(
      (it) =>
        `<button class="server-filter-item${it.key === currentSourceFilter ? " active" : ""}" data-key="${it.key}">${it.label} <span class="chip-cnt">${counts[it.key] || 0}</span></button>`
    )
    .join("");
  wrap.querySelectorAll(".server-filter-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentSourceFilter = btn.dataset.key;
      renderServerFilterMenu();
      closeServerFilterMenu();
      applyFilters();
    });
  });
}

function updateServerFilterCounts() {
  const counts = sourceCounts();
  $$("#serverFilterMenu .server-filter-item").forEach((btn) => {
    const cnt = btn.querySelector(".chip-cnt");
    if (cnt) cnt.textContent = counts[btn.dataset.key] || 0;
  });
}

function toggleServerFilterMenu() { $("#serverFilterMenu")?.classList.toggle("open"); }
function closeServerFilterMenu() { $("#serverFilterMenu")?.classList.remove("open"); }

function setupServerFilterMenu() {
  const btn = $("#serverFilterBtn");
  if (!btn) return;
  btn.addEventListener("click", (e) => { e.stopPropagation(); toggleServerFilterMenu(); });
  document.addEventListener("click", (e) => {
    const menu = $("#serverFilterMenu");
    if (menu && menu.classList.contains("open") && !menu.contains(e.target) && e.target !== btn) {
      closeServerFilterMenu();
    }
  });
}

// ---------- Grid ----------
function renderGrid(list, grouped) {
  const grid = $("#mainGrid");
  grid.innerHTML = "";
  $("#emptyState").classList.toggle("hidden", list.length > 0);

  if (!grouped) {
    list.forEach((c) => grid.appendChild(channelCard(c)));
    return;
  }

  // Grouped view (sidebar, "All" chip): one sub-section per category.
  const byCategory = new Map();
  list.forEach((c) => {
    if (!byCategory.has(c.category)) byCategory.set(c.category, []);
    byCategory.get(c.category).push(c);
  });

  const orderedKeys = [...CATEGORY_DEFS.map((d) => d.key), "other"];
  orderedKeys.forEach((key) => {
    const items = byCategory.get(key);
    if (!items || !items.length) return;
    const def = CATEGORY_DEFS.find((d) => d.key === key);
    const label = def ? def.label : "Others";

    const section = document.createElement("div");
    section.className = "cat-section";
    section.innerHTML = `
      <div class="cat-section-title">${label} <span class="cs-count">${items.length}</span></div>
      <div class="grid icon-grid"></div>
    `;
    const subGrid = section.querySelector(".icon-grid");
    items.forEach((c) => subGrid.appendChild(channelCard(c)));
    grid.appendChild(section);
  });
}

function applyFilters() {
  const search = $("#searchInput");
  const q = search ? search.value.trim().toLowerCase() : "";
  // Everything downstream starts from the visible set, so off channels are gone
  // from the grid, from the category totals and from search results alike.
  const pool = visibleChannels();
  let list;
  if (currentChip === "all") list = pool;
  else if (currentChip === "favs") {
    const favs = loadJSON(favKey(), []);
    list = favs.map((id) => pool.find((c) => c.id === id)).filter(Boolean);
  } else if (currentChip === "pinned") {
    list = pool.filter((c) => c.isPinned);
  } else {
    list = pool.filter((c) => c.category === currentChip);
  }

  if (currentSourceFilter !== "all") list = list.filter((c) => c.sourceTags.has(currentSourceFilter));

  if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || c.group.toLowerCase().includes(q));

  const { done, total } = scanStats();
  const stillScanning = total > 0 && done < total;
  const emptyText = $("#emptyStateText");
  const emptyHint = $("#emptyStateHint");
  const revealBtn = $("#emptyRevealOff");
  // An empty grid means very different things depending on why it's empty —
  // say which, and when it's because everything is off, offer a way out
  // instead of leaving the visitor staring at a dead page.
  let showReveal = false;
  if (currentChip === "favs") {
    emptyText.textContent = "No favorite channels yet — tap the heart icon to add one";
    if (emptyHint) emptyHint.textContent = "Tap the heart on any channel";
  } else if (currentChip === "pinned") {
    emptyText.textContent = "No pinned channels yet";
    if (emptyHint) emptyHint.textContent = "";
  } else if (stillScanning && !SHOW_OFF_CHANNELS) {
    emptyText.textContent = "Checking channel status…";
    if (emptyHint) emptyHint.textContent = "Working channels will appear in a moment";
  } else if (!q && !SHOW_OFF_CHANNELS && CHANNELS.length) {
    emptyText.textContent = "No channels are ON right now";
    if (emptyHint) emptyHint.textContent = "Every channel is showing as OFF";
    showReveal = true;
  } else {
    emptyText.textContent = "No channels found";
    if (emptyHint) emptyHint.textContent = "Try another name";
  }
  if (revealBtn) revealBtn.classList.toggle("hidden", !showReveal);

  renderGrid(list, currentChip === "all");
  try { renderCategoryBrowser(); } catch {}
}

function toggleFav(id) {
  let favs = loadJSON(favKey(), []);
  if (favs.includes(id)) favs = favs.filter((f) => f !== id);
  else favs.push(id);
  saveJSON(favKey(), favs);
  try { document.dispatchEvent(new CustomEvent("shamim:favorites-changed")); } catch {}
  scheduleAuthSync();
}

// ---------- Re-listing as statuses arrive ----------
// Probes resolve in a steady trickle, so re-listing is throttled instead of
// run per result, and the pane's scroll offset is restored afterwards — the
// grid must never jump under someone who is halfway down it.
let relistTimer = null;
let relistPending = false;

function scheduleRelist() {
  if (relistTimer) { relistPending = true; return; }
  relistTimer = setTimeout(() => {
    relistTimer = null;
    const again = relistPending;
    relistPending = false;
    relistNow();
    if (again) scheduleRelist();
  }, RELIST_THROTTLE);
}

function relistNow() {
  const pane = document.querySelector(".channel-pane");
  const paneScroll = pane ? pane.scrollTop : 0;
  const pageScroll = window.scrollY;

  updateChipCounts();
  updateServerFilterCounts();
  applyFilters();
  renderLiveEventsRow();
  renderUpdatesTicker();

  if (pane) pane.scrollTop = paneScroll;
  if (window.scrollY !== pageScroll) window.scrollTo(0, pageScroll);
}

// ---------- "Show off channels" toggle ----------
function setupOffChannelToggle() {
  const btn = $("#offToggleBtn");
  const revealBtn = $("#emptyRevealOff");

  const sync = () => {
    if (!btn) return;
    btn.classList.toggle("on", SHOW_OFF_CHANNELS);
    btn.setAttribute("aria-pressed", SHOW_OFF_CHANNELS ? "true" : "false");
    btn.title = SHOW_OFF_CHANNELS ? "Hide OFF channels" : "Show OFF channels too";
    const label = btn.querySelector(".off-toggle-label");
    if (label) label.textContent = SHOW_OFF_CHANNELS ? "All channels" : "ON only";
  };

  const setShowOff = (val) => {
    SHOW_OFF_CHANNELS = val;
    saveJSON(LS_SHOW_OFF, SHOW_OFF_CHANNELS);
    sync();
    relistNow();
    toast(SHOW_OFF_CHANNELS ? "Showing OFF channels too" : "Showing ON channels only");
  };

  btn?.addEventListener("click", () => setShowOff(!SHOW_OFF_CHANNELS));
  revealBtn?.addEventListener("click", () => setShowOff(true));
  sync();
}

// ---------- Updates ticker (inline in the Live Events header) ----------
let _tickerResizeBound = false;

function renderUpdatesTicker() {
  const ticker = $("#updatesTicker");
  const track = $("#updatesTickerTrack");
  if (!ticker || !track) return;

  const items = [];
  ADMIN_UPDATES.forEach((u) => {
    if (!u || !u.event || !u.channel) return;
    const chan = CHANNELS.find((c) => c.id === slugify(u.channel));
    if (!chan) return; // referenced channel not currently loaded — skip silently
    items.push({ event: u.event, chan });
  });

  if (!items.length) {
    ticker.classList.add("hidden");
    track.innerHTML = "";
    syncLiveEventsVisibility();
    return;
  }

  ticker.classList.remove("hidden");

  const itemHtml = (it) => {
    const initials = it.chan.name.slice(0, 2).toUpperCase();
    const logoHtml = it.chan.logo
      ? `<img src="${it.chan.logo}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML='<div class=&quot;ut-fallback&quot;>${initials}</div>'">`
      : `<div class="ut-fallback">${initials}</div>`;
    // order: EVENT name · [channel logo] channel name — the logo belongs to the
    // channel, so it sits right next to the channel name, not before the event
    return `<div class="updates-ticker-item" data-chan="${it.chan.id}"><span class="ut-event">${it.event}</span><span class="ut-dot">·</span><span class="ut-chan">${logoHtml}<span class="ut-chan-name">${it.chan.name}</span></span></div>`;
  };

  // Measure one set, then repeat it until a single half is at least as wide
  // as the strip (otherwise a short list would leave an empty gap while it
  // scrolls). The track holds two identical halves and CSS animates it by
  // exactly -50%, so the loop is seamless.
  const setHtml = items.map(itemHtml).join("");
  track.style.animation = "none";
  track.innerHTML = setHtml;
  const setWidth = track.offsetWidth || 400; // 0 if not laid out yet — fall back to a sane guess
  const repeats = Math.min(40, Math.max(1, Math.ceil((ticker.clientWidth || 600) / setWidth)));
  const half = setHtml.repeat(repeats);
  track.innerHTML = half + half;
  track.style.animation = "";
  track.style.animationDuration = `${Math.max(12, (setWidth * repeats) / 45)}s`; // ~45px/s

  track.querySelectorAll(".updates-ticker-item").forEach((el, i) => {
    const chan = items[i % items.length].chan;
    el.addEventListener("click", () => openPlayer(chan));
  });

  if (!_tickerResizeBound) {
    _tickerResizeBound = true;
    let t = null;
    window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(renderUpdatesTicker, 250); });
  }
  syncLiveEventsVisibility();
}

// ---------- Live Events row ----------
// app-live-events.js owns every homepage row, including #liveEventsRow. When
// playlist statuses change, ask that module to refresh the row instead of
// writing into it here (two writers would fight over the same DOM).
function syncLiveEventsVisibility() {
  const section = $("#liveEventsSection");
  const row = $("#liveEventsRow");
  const ticker = $("#updatesTicker");
  if (!section) return;
  const hasCards = !!(row && row.children.length);
  const hasTicker = !!(ticker && !ticker.classList.contains("hidden") && ticker.querySelector(".updates-ticker-item"));
  section.classList.toggle("hidden", !hasCards && !hasTicker);
}

function renderLiveEventsRow() {
  if (typeof window.shamimRefreshLiveEventsSection === "function") {
    try { window.shamimRefreshLiveEventsSection(); } catch {}
  } else {
    syncLiveEventsVisibility();
  }
}

// sportz.js calls this when its live-match feed becomes available.
window.shamimSyncSportzLiveRow = renderLiveEventsRow;

// =====================================================================
// PAGE ROUTER  —  /  ,  /Sportz  ,  /Tools  ,  /Movies
// Cloudflare Pages rewrites these pretty paths to index.html through the
// `_redirects` file, so a direct visit or a refresh opens the same section
// instead of a 404. Tab buttons call shamimRouter.go(...) and the browser
// back/forward buttons are handled through popstate.
// =====================================================================
const ROUTE_PATHS = { home: "/", sportz: "/Sportz", tools: "/Tools", movies: "/Movies" };
let _route = "home";

function routeFromPath(pathname) {
  const p = String(pathname || "/").replace(/\/+$/, "").toLowerCase();
  if (p === "/sportz") return "sportz";
  if (p === "/tools") return "tools";
  if (p === "/movies") return "movies";
  return "home";
}
function applyRoute(page) {
  const next = ROUTE_PATHS[page] ? page : "home";
  _route = next;
  const body = document.body;
  body.dataset.page = next;
  body.classList.toggle("movies-mode", next === "movies");
  try {
    document.title = next === "sportz" ? "Sportz \u2014 Shamim IPTV"
      : next === "tools" ? "Tools \u2014 Shamim IPTV"
      : next === "movies" ? "Movies, Natok, Series & Drama \u2014 Shamim IPTV"
      : "Shamim IPTV \u2014 Live TV Streaming";
  } catch {}

  // Leave the other sections before opening the requested one.
  if (next !== "sportz") {
    if (typeof window.shamimSportzClose === "function") { try { window.shamimSportzClose(); } catch {} }
    else body.classList.remove("sportz-mode");
  }
  if (next !== "tools") { try { closeToolsPage(); } catch {} }

  // Leaving Home must silence the channel player: its <video> would otherwise
  // keep streaming in the background under Movies/Sportz/Tools (two sources
  // playing at once). Videos belonging to the destination section are skipped
  // (Sportz multi-screen lives in #szOverlay, the movie player in #moviesPage).
  if (next !== "home") {
    try {
      document.querySelectorAll("video").forEach((v) => {
        if (v.closest && (v.closest("#moviesPage") || v.closest("#szOverlay"))) return;
        try { v.pause(); } catch {}
      });
    } catch {}
  }

  [["liveTvBtn", "home"], ["sportzBtn", "sportz"], ["toolsBtn", "tools"], ["moviesBtn", "movies"]].forEach(([id, p]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const on = p === next;
    el.classList.toggle("active", on);
    el.setAttribute("aria-pressed", String(on));
    if (on) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current");
  });

  if (next === "sportz") {
    body.classList.add("sportz-mode");
    if (typeof window.shamimSportzOpen === "function") { try { window.shamimSportzOpen(); } catch {} }
    else setTimeout(() => { if (_route === "sportz" && !document.body.classList.contains("sportz-mode")) applyRoute("sportz"); }, 60);
  } else if (next === "tools") {
    try { openToolsPage(); } catch {}
  }
  // Movies has its own browse/search/player surface. Let it know when it
  // becomes active so the movie player is torn down on the way out.
  try {
    if (window.ShamimMovies && typeof window.ShamimMovies[next === "movies" ? "open" : "close"] === "function") {
      window.ShamimMovies[next === "movies" ? "open" : "close"]();
    }
  } catch {}
  try { window.scrollTo({ top: 0, behavior: "auto" }); } catch {}
}

const shamimRouter = {
  current() { return _route; },
  go(page, opts) {
    const next = ROUTE_PATHS[page] ? page : "home";
    const options = opts || {};
    const path = ROUTE_PATHS[next];
    try {
      if (options.replace) history.replaceState({ page: next }, "", path);
      else if (routeFromPath(location.pathname) !== next) history.pushState({ page: next }, "", path);
    } catch {}
    applyRoute(next);
  },
  sync() { applyRoute(routeFromPath(location.pathname)); },
};
window.shamimRouter = shamimRouter;

function setupRouter() {
  const on = (id, page) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1) return;
      e.preventDefault();
      if (page === "home") { try { setChip("all"); } catch {} }
      shamimRouter.go(page);
    });
  };
  on("homeBtn", "home");
  on("liveTvBtn", "home");
  on("sportzBtn", "sportz");
  on("toolsBtn", "tools");
  on("moviesBtn", "movies");
  const mh = document.getElementById("moviesHomeBtn");
  if (mh) mh.addEventListener("click", (e) => { e.preventDefault(); shamimRouter.go("home"); });
  window.addEventListener("popstate", () => shamimRouter.sync());
  shamimRouter.sync();
}

// ---------- Search ----------
function setupHomeButton() {
  // The brand/logo is wired by setupRouter() so it navigates to "/" as well.
}

function setupSearch() {
  // Search/source filtering was removed from the header. Keep this as a no-op
  // so older cached HTML cannot break startup.
  const input = $("#searchInput");
  const clearBtn = $("#searchClear");
  if (!input || !clearBtn) return;
  input.addEventListener("focus", () => {
    if (_route !== "home") shamimRouter.go("home");
  });
  input.addEventListener("input", () => {
    clearBtn.classList.toggle("hidden", !input.value.trim());
    applyFilters();
  });
  clearBtn.addEventListener("click", () => {
    input.value = "";
    clearBtn.classList.add("hidden");
    applyFilters();
    input.focus();
  });
}

// ---------- Help drawer ("Channel not playing?") ----------
function setupHelpDrawer() {
  const fab = $("#helpFab");
  const overlay = $("#helpOverlay");
  const closeBtn = $("#helpClose");
  if (!fab || !overlay || !closeBtn) return;
  fab.addEventListener("click", () => overlay.classList.remove("hidden"));
  closeBtn.addEventListener("click", () => overlay.classList.add("hidden"));
  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.classList.add("hidden"); });
}

// ---------- Clock ----------
// ================= PLAYER (ported 1:1 from Shamim IPTV Blogger theme) =================

// ---- entry point: open a channel ----
function openPlayer(chan) {
  currentChannel = chan;
  activeChannelIndex = CHANNELS.findIndex((c) => c.id === chan.id);

  cvInitVideoEvents();
  playChannel(chan);

  // on mobile the player pane sits above the grid — scroll it into view
  if (window.innerWidth <= 860) {
    $("#playerPane")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function closePlayer() {
  clearTimeout(cvStallTimer);
  clearTimeout(cvVideoCheckTimer);
  playRequestToken++; // cancel a channel check that is still in flight
  destroyExistingPlayers();
  cvShowPoster();
  $("#videoError")?.remove();
  $("#player-channel-title").textContent = "Select a Channel to Stream";
  $("#player-channel-status").textContent = "System Engine: Ready";
  currentChannel = null;
}

// ---------- Split view (second channel slot) ----------
function destroySplitPlayers() {
  if (splitHlsInstance) { try { splitHlsInstance.destroy(); } catch {} splitHlsInstance = null; }
  if (splitMpegtsInstance) { try { splitMpegtsInstance.destroy(); } catch {} splitMpegtsInstance = null; }
  if (splitDashInstance) { try { splitDashInstance.destroy(); } catch {} splitDashInstance = null; }
  const v = $("#splitVideoNode");
  if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch {} }
}

// ---------- Split view (second channel slot) ----------
// Slot B now carries the same chrome as slot A: poster-free video frame, gear
// settings menu, full control bar (progress, play/pause, volume, fullscreen)
// and a metadata strip with the channel logo. It keeps its own small engine
// and state so the two slots never interfere with each other.
let spUserVolume = 1;
let spUserMuted = true;
let spControlsTimer = null;
let spIsSeeking = false;
let spSeekFrac = 0;

function destroySplitPlayers() {
  if (splitHlsInstance) { try { splitHlsInstance.destroy(); } catch {} splitHlsInstance = null; }
  if (splitMpegtsInstance) { try { splitMpegtsInstance.destroy(); } catch {} splitMpegtsInstance = null; }
  if (splitDashInstance) { try { splitDashInstance.destroy(); } catch {} splitDashInstance = null; }
  const v = $("#splitVideoNode");
  if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch {} }
}

function spVideoEl() { return $("#splitVideoNode"); }

function spShowToast(msg) {
  const t = $("#sp-toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(spShowToast._t);
  spShowToast._t = setTimeout(() => t.classList.remove("show"), 1200);
}

function spSyncPlayIcon() {
  const v = spVideoEl();
  const icon = $("#sp-play-icon");
  if (v && icon) icon.className = "fa-solid " + (v.paused ? "fa-play" : "fa-pause");
}

function spSyncMute() {
  const v = spVideoEl();
  if (!v) return;
  const icon = $("#sp-vol-icon");
  const slider = $("#sp-vol-slider");
  if (slider) slider.value = v.muted ? 0 : v.volume;
  if (!icon) return;
  if (v.muted || v.volume === 0) icon.className = "fa-solid fa-volume-xmark";
  else if (v.volume < 0.4) icon.className = "fa-solid fa-volume-off";
  else if (v.volume < 0.7) icon.className = "fa-solid fa-volume-low";
  else icon.className = "fa-solid fa-volume-high";
}

function spRevealControls() {
  const frame = $("#splitFrame");
  if (!frame) return;
  frame.classList.add("controls-visible");
  clearTimeout(spControlsTimer);
  spControlsTimer = setTimeout(() => frame.classList.remove("controls-visible"), 2500);
}

function openSplitChannel(chan) {
  if (!chan || !chan.sources || !chan.sources.length) { toast("This channel has no source"); return; }

  splitChannel = chan;
  splitServerIndex = 0;
  spUserMuted = true; // every new second channel starts muted, as before
  $("#playerSplitWrap")?.classList.add("split-active");
  $("#splitShell")?.classList.remove("hidden");

  const title = $("#splitChannelTitle");
  if (title) title.textContent = chan.name;

  const statusEl = $("#sp-channel-status");
  if (statusEl) {
    const sourceList = chan.sourceTags && chan.sourceTags.size ? [...chan.sourceTags].join(", ") : "—";
    statusEl.innerHTML = "▶ Category: <strong>" + escHtml(categoryLabel(chan)) + "</strong> &nbsp;·&nbsp; Group: <strong>" + escHtml(chan.group || "—") + "</strong>";
  }

  const logo = $("#sp-logo-frame");
  if (logo) {
    logo.innerHTML = chan.logo
      ? `<img src="${chan.logo}" style="max-width:100%;max-height:100%;object-fit:contain;" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none'">`
      : `<i class="fa-solid fa-play" style="font-size:20px;color:var(--cv-primary);"></i>`;
  }

  const video = spVideoEl();
  if (video) {
    video.volume = spUserVolume;
    video.muted = spUserMuted;
    // one set of handlers for the element's whole lifetime — the source
    // switcher below only swaps engines, never re-binds these
    video.onplay = () => spSyncPlayIcon();
    video.onpause = () => spSyncPlayIcon();
    video.onplaying = () => { $("#splitLoader")?.classList.remove("active"); spSyncPlayIcon(); };
    video.onwaiting = () => $("#splitLoader")?.classList.add("active");
    video.oncanplay = () => { $("#splitLoader")?.classList.remove("active"); spUpdateProgress(); };
    video.ontimeupdate = spUpdateProgress;
    video.ondurationchange = spUpdateProgress;
    video.onerror = () => $("#splitLoader")?.classList.remove("active");
  }

  spSyncPlayIcon();
  spSyncMute();
  spUpdateProgress();
  spRevealControls();
  splitLoadServer(0);
}

// Tries chan.sources[index]; if it hasn't actually started playing within 9s,
// automatically moves on to the next source — mirroring the main player's
// stall watchdog.
function splitLoadServer(index) {
  const chan = splitChannel;
  if (!chan || !chan.sources[index]) {
    $("#splitLoader")?.classList.remove("active");
    const statusEl = $("#sp-channel-status");
    if (statusEl) statusEl.textContent = "No server is available";
    toast(`${chan ? chan.name : "Channel"} — none of its servers can play it`);
    return;
  }

  splitServerIndex = index;
  const rawSource = chan.sources[index];
  const url = playbackUrl(rawSource);
  const video = spVideoEl();
  if (!video) return;

  destroySplitPlayers();
  $("#splitLoader")?.classList.add("active");
  const qsel = $("#sp-quality-select");
  if (qsel) { qsel.innerHTML = '<option value="-1">Auto</option>'; qsel.disabled = true; }
  spRenderSplitServers();

  const tryNative = () => {
    video.src = url;
    video.volume = spUserVolume;
    video.muted = spUserMuted;
    video.play().catch(() => {});
  };

  const tryMpegts = () => {
    if (typeof mpegts === "undefined" || !mpegts.isSupported()) { tryNative(); return; }
    splitMpegtsInstance = mpegts.createPlayer({
      type: "mpegts", url, isLive: true, enableWorker: true, cors: true, withCredentials: false, liveBufferLatencyChasing: true,
    });
    splitMpegtsInstance.attachMediaElement(video);
    splitMpegtsInstance.on(mpegts.Events.ERROR, () => { try { splitMpegtsInstance.destroy(); } catch {} splitMpegtsInstance = null; tryNative(); });
    splitMpegtsInstance.load();
    splitMpegtsInstance.play().catch(() => {});
  };

  const tryHls = () => {
    if (!(window.Hls && Hls.isSupported())) { tryNative(); return; }
    splitHlsInstance = new Hls({
      maxBufferLength: 10, maxMaxBufferLength: 30, maxBufferSize: 30 * 1000 * 1000,
      enableWorker: true, lowLatencyMode: true, startLevel: -1,
      manifestLoadingTimeOut: 10000, manifestLoadingMaxRetry: 2,
      levelLoadingTimeOut: 8000, fragLoadingTimeOut: 10000,
      xhrSetup: (xhr) => { xhr.withCredentials = false; },
    });
    splitHlsInstance.loadSource(url);
    splitHlsInstance.attachMedia(video);
    // slot A has a quality picker, so slot B gets one too — same source of truth
    splitHlsInstance.on(Hls.Events.MANIFEST_PARSED, (evt, data) => {
      const sel = $("#sp-quality-select");
      if (!sel) return;
      const levels = (data && data.levels) || [];
      sel.innerHTML = '<option value="-1">Auto</option>';
      levels.forEach((lvl, i) => {
        const opt = document.createElement("option");
        opt.value = String(i);
        opt.textContent = lvl.height ? lvl.height + "p" : "Level " + (i + 1);
        sel.appendChild(opt);
      });
      sel.disabled = levels.length <= 1;
    });
    splitHlsInstance.on(Hls.Events.LEVEL_SWITCHED, (evt, data) => {
      const sel = $("#sp-quality-select");
      if (!sel || sel.value !== "-1" || !splitHlsInstance) return;
      const lvl = splitHlsInstance.levels[data.level];
      const autoOpt = sel.querySelector('option[value="-1"]');
      if (autoOpt && lvl) autoOpt.textContent = "Auto (" + (lvl.height ? lvl.height + "p" : "…") + ")";
    });
    splitHlsInstance.on(Hls.Events.ERROR, (evt, data) => { if (data.fatal) { try { splitHlsInstance.destroy(); } catch {} splitHlsInstance = null; tryNative(); } });
    video.play().catch(() => {});
  };

  if (isDashUrl(realUrl(rawSource))) {
    splitDashInstance = dashAttach(video, rawSource, {
      autoPlay: true,
      onPlaying: () => { $("#splitLoader")?.classList.remove("active"); },
      onLevels: (ctl) => dashFillQualitySelect(ctl, $("#sp-quality-select")),
      onError: () => { $("#splitLoader")?.classList.remove("active"); splitLoadServer(index + 1); },
    });
    return;
  }
  if (isTsStream(url)) tryMpegts();
  else tryHls();

  clearTimeout(splitStallTimer);
  splitStallTimer = setTimeout(() => {
    if (splitChannel !== chan || splitServerIndex !== index) return; // superseded already
    if (video.readyState >= 2 && !video.paused) return; // actually playing, false alarm
    splitLoadServer(index + 1);
  }, 9000);
}

function spRenderSplitServers() {
  const list = $("#sp-server-list");
  if (!list) return;
  if (!splitChannel || !splitChannel.sources.length) { list.innerHTML = ""; return; }
  list.innerHTML = splitChannel.sources
    .map((_, i) => `<button class="cv-server-item${i === splitServerIndex ? " active" : ""}" type="button" data-i="${i}"><span class="cv-server-dot"></span>Server ${i + 1}</button>`)
    .join("");
  list.querySelectorAll(".cv-server-item").forEach((btn) => {
    btn.addEventListener("click", () => splitLoadServer(Number(btn.dataset.i)));
  });
}

function spBuildSettings() {
  spRenderSplitServers();
}

function spToggleSettings(e) {
  if (e) e.stopPropagation();
  const menu = $("#sp-settings-menu");
  if (!menu) return;
  const open = !menu.classList.contains("open");
  if (open) spBuildSettings();
  menu.classList.toggle("open", open);
  $("#sp-settings-btn")?.setAttribute("aria-expanded", String(open));
}
function spCloseSettings() {
  $("#sp-settings-menu")?.classList.remove("open");
  $("#sp-settings-btn")?.setAttribute("aria-expanded", "false");
}

// Slot B's channel list — the same slide-in panel slot A has, rendered inside
// slot B's own frame and opening channels in slot B.
function spOpenChannelList() {
  spCloseSettings();
  const panel = $("#sp-float-chlist");
  if (!panel) return;
  spRenderFloatChList("");
  panel.classList.add("open");
  const inp = $("#sp-float-search");
  if (inp) { inp.value = ""; inp.focus(); }
}
function spCloseFloatChList() { $("#sp-float-chlist")?.classList.remove("open"); }
function spFloatChSearch(val) { spRenderFloatChList(val); }
function spRenderFloatChList(query) {
  const body = $("#sp-float-chlist-body");
  if (!body) return;
  const q = (query || "").toLowerCase().trim();
  const pool = visibleChannels();
  const filtered = q ? pool.filter((c) => c.name.toLowerCase().includes(q)) : pool;
  body.innerHTML = "";
  if (!filtered.length) {
    body.innerHTML = '<div style="padding:20px;text-align:center;color:#555;font-size:12px;">No channels found</div>';
    return;
  }
  const frag = document.createDocumentFragment();
  filtered.forEach((ch, idx) => {
    const item = document.createElement("div");
    item.className = "cv-float-ch-item" + (splitChannel && ch.id === splitChannel.id ? " active" : "");
    const logoHtml = ch.logo
      ? `<img class="cv-float-ch-logo" src="${ch.logo}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextSibling.style.display='block'"><div class="cv-float-ch-logo-ph" style="display:none"></div>`
      : `<div class="cv-float-ch-logo-ph"></div>`;
    item.innerHTML = `
      <span class="cv-float-ch-num">${idx + 1}</span>
      ${logoHtml}
      <div class="cv-float-ch-info">
        <div class="cv-float-ch-name">${ch.name}</div>
        <div class="cv-float-ch-group">${ch.group}</div>
      </div>
      <span class="cv-float-status-dot"></span>`;
    item.onclick = () => { spCloseFloatChList(); openSplitChannel(ch); };
    frag.appendChild(item);
  });
  body.appendChild(frag);
}

function spTogglePlay() {
  const v = spVideoEl();
  if (!v) return;
  if (v.paused) { v.play().catch(() => {}); spShowToast("▶ Play"); }
  else { v.pause(); spShowToast("⏸ Pause"); }
  spSyncPlayIcon();
}

// Same prev/next cycling as slot A, but over slot B's own channel.
function spStepChannel(dir) {
  const list = visibleChannels();
  if (!list.length) return null;
  let idx = splitChannel ? list.findIndex((c) => c.id === splitChannel.id) : -1;
  if (idx === -1) idx = dir > 0 ? -1 : 0;
  return list[(idx + dir + list.length) % list.length] || null;
}
function spPlayNext() {
  const ch = spStepChannel(1);
  if (!ch) return;
  spShowToast("⏭ " + ch.name);
  openSplitChannel(ch);
}
function spPlayPrev() {
  const ch = spStepChannel(-1);
  if (!ch) return;
  spShowToast("⏮ " + ch.name);
  openSplitChannel(ch);
}

function spToggleMute() {
  const v = spVideoEl();
  if (!v) return;
  v.muted = !v.muted;
  spUserMuted = v.muted;
  spSyncMute();
  spShowToast(v.muted ? "🔇 Muted" : "🔊 Unmuted");
}

function spSetVolume(val) {
  const v = spVideoEl();
  if (!v) return;
  const x = parseFloat(val);
  v.volume = x;
  v.muted = x === 0;
  spUserMuted = v.muted;
  if (x > 0) spUserVolume = x;
  spSyncMute();
}

function spToggleFullscreen() {
  const frame = $("#splitFrame");
  const icon = $("#sp-fs-icon");
  if (!frame) return;
  if (fsElement()) {
    fsExit();
    if (icon) icon.className = "fa-solid fa-expand";
    spShowToast("↙ Exit Fullscreen");
    return;
  }
  if (fsRequest(frame, spVideoEl())) {
    if (icon) icon.className = "fa-solid fa-compress";
    spShowToast("⛶ Fullscreen");
  } else {
    spShowToast("Fullscreen isn't available in this browser");
  }
}

function spSetQuality(val) {
  if (splitDashInstance) {
    const v = parseInt(val, 10);
    splitDashInstance.setAutoSwitchQualityFor("video", v < 0);
    if (v >= 0) splitDashInstance.setQualityFor("video", v);
    const sel = $("#sp-quality-select");
    spShowToast("Quality: " + (v < 0 ? "Auto" : (sel && sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : "Level " + (v + 1))));
    return;
  }
  if (!splitHlsInstance) { spShowToast("This stream has no quality options"); return; }
  splitHlsInstance.currentLevel = parseInt(val, 10);
  const sel = $("#sp-quality-select");
  const label = sel && sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : "Auto";
  spShowToast("Quality: " + label);
}

function spGoLive() {
  const v = spVideoEl();
  if (!v) return;
  if (splitDashInstance) {
    splitDashInstance.seekToLive();
    const btn = $("#sp-golive-btn");
    if (btn) btn.style.display = "none";
    spShowToast("● LIVE");
    return;
  }
  try {
    if (v.seekable && v.seekable.length > 0) {
      v.currentTime = v.seekable.end(v.seekable.length - 1) - 1;
      const btn = $("#sp-golive-btn");
      if (btn) btn.style.display = "none";
      spShowToast("● LIVE");
    }
  } catch {}
}

function spTogglePip() {
  const v = spVideoEl();
  if (!v) return;
  if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  else if (document.pictureInPictureEnabled) v.requestPictureInPicture().catch(() => {});
  else spShowToast("This browser doesn't support PiP");
}

function spTakeScreenshot() {
  const v = spVideoEl();
  if (!v) return;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth || 1280;
    canvas.height = v.videoHeight || 720;
    canvas.getContext("2d").drawImage(v, 0, 0, canvas.width, canvas.height);
    const link = document.createElement("a");
    link.download = "screenshot-slot-b-" + Date.now() + ".png";
    link.href = canvas.toDataURL("image/png");
    link.click();
    spShowToast("📸 Screenshot saved!");
  } catch { spShowToast("⚠ Screenshot failed (CORS)"); }
}

function spSeekFraction(e) {
  const bar = $("#sp-progress-wrap");
  if (!bar) return 0;
  const point = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
  const rect = bar.getBoundingClientRect();
  return Math.max(0, Math.min(1, (point.clientX - rect.left) / rect.width));
}
function spApplySeek(frac) {
  const fill = $("#sp-progress-fill");
  const thumb = $("#sp-progress-thumb");
  if (fill) fill.style.width = frac * 100 + "%";
  if (thumb) thumb.style.left = frac * 100 + "%";
}
function spSeekStart(e) {
  const v = spVideoEl();
  if (!v || !v.duration || !isFinite(v.duration)) return;
  spIsSeeking = true;
  spSeekFrac = spSeekFraction(e);
  spApplySeek(spSeekFrac);
}
function spSeekPreview(e) {
  if (!spIsSeeking) return;
  spSeekFrac = spSeekFraction(e);
  spApplySeek(spSeekFrac);
}
function spSeekEnd() {
  const v = spVideoEl();
  if (!spIsSeeking) return;
  spIsSeeking = false;
  if (v && v.duration && isFinite(v.duration)) v.currentTime = spSeekFrac * v.duration;
  spUpdateProgress();
}

function spUpdateProgress() {
  const v = spVideoEl();
  if (!v || spIsSeeking) return;
  const fill = $("#sp-progress-fill"), thumb = $("#sp-progress-thumb"), buf = $("#sp-progress-buffer");
  const elapsed = $("#sp-elapsed"), durText = $("#sp-duration"), liveBar = $("#sp-progress-live"), liveBtn = $("#sp-golive-btn");
  const dur = v.duration;
  const isLive = !isFinite(dur) || dur === Infinity;
  if (elapsed) elapsed.textContent = cvFmtTime(v.currentTime);
  if (isLive) {
    if (liveBar) liveBar.style.display = "block";
    if (fill) fill.style.width = "0%";
    if (thumb) thumb.style.left = "0%";
    if (buf) buf.style.width = "0%";
    if (durText) durText.textContent = "LIVE";
    try {
      if (v.seekable && v.seekable.length > 0) {
        const edge = v.seekable.end(v.seekable.length - 1);
        if (liveBtn) liveBtn.style.display = (edge - v.currentTime) > 8 ? "flex" : "none";
      }
    } catch {}
  } else {
    if (liveBar) liveBar.style.display = "none";
    if (liveBtn) liveBtn.style.display = "none";
    const frac = dur > 0 ? v.currentTime / dur : 0;
    if (fill) fill.style.width = frac * 100 + "%";
    if (thumb) thumb.style.left = frac * 100 + "%";
    if (durText) durText.textContent = cvFmtTime(dur);
    try {
      if (v.buffered && v.buffered.length > 0 && buf) buf.style.width = (v.buffered.end(v.buffered.length - 1) / dur) * 100 + "%";
    } catch {}
  }
}

function closeSplitChannel() {
  clearTimeout(splitStallTimer);
  clearTimeout(spControlsTimer);
  destroySplitPlayers();
  splitChannel = null;
  spIsSeeking = false;
  const qsel = $("#sp-quality-select");
  if (qsel) { qsel.innerHTML = '<option value="-1">Auto</option>'; qsel.disabled = true; }
  spCloseSettings();
  $("#splitShell")?.classList.add("hidden");
  $("#playerSplitWrap")?.classList.remove("split-active");
  $("#splitFrame")?.classList.remove("controls-visible");
}

// ── same channel selected from grid/float-list/prev-next ──
function playChannel(ch) {
  currentChannel = ch;
  activeChannelIndex = CHANNELS.findIndex((c) => c.id === ch.id);

  const titleEl = $("#player-channel-title");
  if (titleEl) titleEl.textContent = ch.name;
  const statusEl = $("#player-channel-status");
  if (statusEl) {
    const sourceList = ch.sourceTags && ch.sourceTags.size ? [...ch.sourceTags].join(", ") : "—";
    statusEl.innerHTML = `▶ Category: <strong>${escHtml(categoryLabel(ch))}</strong> &nbsp;·&nbsp; Group: <strong>${escHtml(ch.group || "—")}</strong>`;
  }
  const logoFrame = $("#player-logo-frame");
  if (logoFrame) {
    logoFrame.innerHTML = ch.logo
      ? `<img src="${ch.logo}" style="max-width:100%;max-height:100%;object-fit:contain;" referrerpolicy="no-referrer" onerror="this.style.display='none'">`
      : `<i class="fa-solid fa-play" style="font-size:20px;color:var(--cv-primary);"></i>`;
  }

  cvBuildServerListFromChannel(ch);
  startChannelPlayback(ch);
}

// ── start playback: instant when the last proof is fresh, otherwise prove a
// mirror works first so a dead stream can never open a broken player ──
let playRequestToken = 0;

async function startChannelPlayback(ch) {
  try {
    if (typeof window.shamimSportzPauseMini === "function") window.shamimSportzPauseMini();
  } catch {}
  if (!currentServerList.length) {
    cvShowLoader(false);
    cvShowVideoError();
    return;
  }
  const token = ++playRequestToken;
  const fresh = ch.verifiedUrl && ch.verifiedAt && Date.now() - ch.verifiedAt < PLAY_FRESH_MS;

  if (fresh) {
    cvPrioritizeSource(ch.verifiedUrl);
    cvLoadStreamSource(currentServerList[0].url);
    return;
  }

  // Never verified, or the proof is old: check the mirrors now, in parallel,
  // with a hard time limit so nobody stares at a spinner. The previous
  // channel is silenced first so a failed check cannot leave its audio
  // playing behind the error message.
  clearTimeout(cvStallTimer);
  clearTimeout(cvVideoCheckTimer);
  destroyExistingPlayers();
  currentStreamUrl = null;
  cvShowLoader(true);

  const rawUrl = await probeChannelNow(ch);
  if (token !== playRequestToken) return; // the visitor picked another channel

  if (!rawUrl) {
    cvShowLoader(false);
    cvShowPoster();
    markChannelDead(ch);
    cvShowVideoError();
    cvShowToast("⚠ This channel isn't playing right now");
    return;
  }

  ch.liveStatus = "on";
  ch.verifiedUrl = rawUrl;
  ch.verifiedAt = Date.now();
  setCachedStatus(ch, "on", rawUrl);
  updateCardStatusBadge(ch);
  cvPrioritizeSource(rawUrl);
  cvLoadStreamSource(currentServerList[0].url);
}

// Move the proven mirror to the front of the server list.
function cvPrioritizeSource(rawUrl) {
  if (!rawUrl) return;
  const idx = currentServerList.findIndex((s) => realUrl(s.url) === realUrl(rawUrl));
  if (idx > 0) {
    const [item] = currentServerList.splice(idx, 1);
    currentServerList.unshift(item);
    currentServerIndex = 0;
    renderServerMenu();
  }
}

// ── server list is the channel's own merged sources[], each routed through
// our own proxy so protected CDNs (Referer/Origin-checked) still work ──
function cvBuildServerListFromChannel(ch) {
  // Start on the mirror that actually proved playable, not blindly on #1:
  // before this, a channel could be verified through its third mirror while
  // the player always opened the first (dead) one — the classic
  // "shows ON but never loads" case.
  const sources = ch.sources.slice();
  if (ch.verifiedUrl) {
    const verifiedIndex = sources.indexOf(ch.verifiedUrl);
    if (verifiedIndex > 0) { sources.splice(verifiedIndex, 1); sources.unshift(ch.verifiedUrl); }
  }
  currentServerList = sources.map((url, i) => ({ name: `Server ${i + 1}`, url: playbackUrl(url) }));
  currentServerIndex = 0;
  renderServerMenu();
}

function renderServerMenu() {
  const list = $("#cv-server-list");
  if (!list) return;
  list.innerHTML = "";
  if (currentServerList.length <= 1) {
    list.innerHTML = `<div style="padding:10px;font-size:11.5px;color:rgba(255,255,255,0.55);text-align:center;">Only 1 source available</div>`;
    return;
  }
  currentServerList.forEach((s, idx) => {
    const item = document.createElement("div");
    item.className = "cv-server-item" + (idx === currentServerIndex ? " active" : "");
    item.innerHTML = `<span class="cv-server-dot"></span>Server ${idx + 1}`;
    item.onclick = (e) => { e.stopPropagation(); cvSwitchServer(idx); };
    list.appendChild(item);
  });
}

function cvSwitchServer(idx) {
  if (!currentServerList[idx]) return;
  currentServerIndex = idx;
  renderServerMenu();
  cvShowToast(`🔁 Server ${idx + 1}`);
  cvLoadStreamSource(currentServerList[idx].url);
  closeServerMenu();
}

// ── settings menu (everything that used to be a separate right-side icon) ──
function cvToggleSettings(e) {
  if (e) e.stopPropagation();
  const menu = $("#cv-settings-menu");
  if (!menu) return;
  const open = !menu.classList.contains("open");
  menu.classList.toggle("open", open);
  $("#cv-settings-btn")?.setAttribute("aria-expanded", String(open));
}
function cvOpenSettings() {
  $("#cv-settings-menu")?.classList.add("open");
  $("#cv-settings-btn")?.setAttribute("aria-expanded", "true");
}
function cvCloseSettings() {
  $("#cv-settings-menu")?.classList.remove("open");
  $("#cv-settings-btn")?.setAttribute("aria-expanded", "false");
}
// Opens the floating channel list from the settings menu (menu closes first so
// the two overlays never sit on top of each other).
function cvOpenChannelListFromSettings() {
  cvCloseSettings();
  cvOpenFloatChList();
}

// Legacy entry points — the old server dropdown is part of the settings menu now.
function toggleServerMenu() { cvToggleSettings(); }
function closeServerMenu() { cvCloseSettings(); }

document.addEventListener("click", (e) => {
  const menu = $("#cv-settings-menu");
  const btn = $("#cv-settings-btn");
  if (menu && menu.classList.contains("open") && !menu.contains(e.target) && !(btn && btn.contains(e.target))) {
    cvCloseSettings();
  }
  const spMenu = $("#sp-settings-menu");
  const spBtn = $("#sp-settings-btn");
  if (spMenu && spMenu.classList.contains("open") && !spMenu.contains(e.target) && !(spBtn && spBtn.contains(e.target))) {
    spCloseSettings();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  cvCloseSettings();
  spCloseSettings();
});

// ── TS vs HLS detection heuristic ──
function isTsStream(url) {
  if (!url) return false;
  // If this is one of our own proxied URLs, test the REAL target URL inside
  // it instead — encodeURIComponent keeps a trailing ".ts" intact, but a
  // querystring on the original (very common for token-protected streams)
  // pushes it away from the string's end, which would break every test
  // below if we matched against the wrapped URL as-is.
  const inner = realUrl(url);
  if (inner && inner !== url) return isTsStream(inner);
  if (/\.m3u8(\?.*)?$/i.test(url)) return false;
  if (/\/mono\.m3u8/i.test(url)) return false;
  if (/\.ts(\?.*)?$/i.test(url)) return true;
  if (/\/mono\.ts(\?.*)?$/i.test(url)) return true;
  if (/tracks-v\d+a\d+/.test(url) && url.indexOf(".m3u8") === -1) return true;
  if (/\.stream\/tracks/.test(url) && url.indexOf(".m3u8") === -1) return true;
  if (/jagobd\.com/.test(url) && url.indexOf(".m3u8") === -1) return true;
  if (/bozztv\.com.+tracks/i.test(url) && url.indexOf(".m3u8") === -1) return true;
  if (/giatv-\d+/i.test(url) && url.indexOf(".m3u8") === -1) return true;
  if (/ncare\.live.+\.stream/i.test(url) && url.indexOf(".m3u8") === -1) return true;
  if (/dvltv\.cc/i.test(url) && url.indexOf(".m3u8") === -1) return true; // BDIX Super Fast TS streams
  return false;
}

function destroyExistingPlayers() {
  const video = $("#main-hybrid-video-node");
  if (activeHlsEngineInstance) { try { activeHlsEngineInstance.destroy(); } catch {} activeHlsEngineInstance = null; }
  if (activeMpegtsInstance) { try { activeMpegtsInstance.destroy(); } catch {} activeMpegtsInstance = null; }
  if (activeDashInstance) { try { activeDashInstance.destroy(); } catch {} activeDashInstance = null; }
  if (video) { video.removeAttribute("src"); video.load(); }
}

// Starts playback without letting a FAILED play() change the user's mute setting.
// Why this exists: when channels are switched quickly, the previous load's
// pending play() promise is rejected with AbortError. The old code answered ANY
// rejection with `video.muted = true` (meant only for the browser's autoplay
// block), so a couple of quick switches silently muted the player — and the
// next load then read that muted state back as if the user had chosen it.
function cvSafePlay(video) {
  const urlAtCall = currentStreamUrl;
  const p = video.play();
  if (!p || typeof p.catch !== "function") return;
  p.catch((err) => {
    if (currentStreamUrl !== urlAtCall) return; // a newer channel already took over
    if (err && err.name === "AbortError") {
      // interrupted by our own reload — just try once more, volume untouched
      setTimeout(() => { if (currentStreamUrl === urlAtCall && video.paused) video.play().catch(() => {}); }, 300);
      return;
    }
    if (err && err.name === "NotAllowedError") {
      // real autoplay block: show the picture muted, but only TEMPORARILY —
      // cvUserMuted stays as the user set it, so the next channel restores it
      video.muted = true;
      cvUpdateVolIcon(video.volume, true);
      const slider = $("#cv-vol-slider"); if (slider) slider.value = 0;
      video.play().catch(() => {});
    }
  });
}

// ── reusable stream loader (channel switch & server switch both use this) ──
function cvLoadStreamSource(rawUrl) {
  const video = $("#main-hybrid-video-node");
  if (!rawUrl || !video) return;

  currentStreamUrl = rawUrl;
  destroyExistingPlayers();
  cvShowLoader(true);
  cvHidePoster();
  $("#videoError")?.remove();
  cvInitVideoEvents();

  const url = rawUrl.trim();
  const qsel = $("#cv-quality-select");
  if (qsel) { qsel.innerHTML = `<option value="-1">Auto</option>`; qsel.disabled = true; }

  // ── stall watchdog: if playback hasn't actually started within ~9s,
  // auto-try the next server (or show a visible error as a last resort)
  // instead of silently hanging with a spinner forever. ──
  clearTimeout(cvStallTimer);
  cvStallTimer = setTimeout(() => cvHandleStall(url), 9000);

  // ── audio-only watchdog: some sources decode audio fine but the video
  // track never renders (videoWidth stays 0) — almost always because the
  // stream is encoded in H.265/HEVC, which most desktop browsers cannot
  // decode at all even though the container demuxes correctly. The stall
  // watchdog above can't catch this since audio genuinely is playing, so
  // this checks specifically for "playing but no picture" a bit later. ──
  clearTimeout(cvVideoCheckTimer);
  cvVideoCheckTimer = setTimeout(() => cvHandleNoVideo(url), 12000);

  function restoreVolume() {
    video.volume = cvUserVolume;
    video.muted = cvUserMuted;
    const slider = $("#cv-vol-slider");
    if (slider) slider.value = cvUserMuted ? 0 : cvUserVolume;
    cvUpdateVolIcon(cvUserVolume, cvUserMuted);
  }

  function tryNative() {
    destroyExistingPlayers();
    video.src = url;
    restoreVolume();
    cvSafePlay(video);
  }

  function tryMpegts(onFail) {
    if (typeof mpegts === "undefined" || !mpegts.isSupported()) { if (onFail) onFail(); return; }
    destroyExistingPlayers();
    activeMpegtsInstance = mpegts.createPlayer({
      type: "mpegts", url, isLive: true, enableWorker: true, cors: true, withCredentials: false, liveBufferLatencyChasing: true,
    });
    activeMpegtsInstance.attachMediaElement(video);
    activeMpegtsInstance.load();
    activeMpegtsInstance.on(mpegts.Events.ERROR, () => { cvShowLoader(false); if (onFail) onFail(); else tryNative(); });
    restoreVolume();
    cvSafePlay(video);
  }

  if (isDashUrl(realUrl(url))) {
    activeDashInstance = dashAttach(video, url, {
      autoPlay: true,
      onPlaying: () => {
        clearTimeout(cvStallTimer);
        clearTimeout(cvVideoCheckTimer);
        cvShowLoader(false);
        restoreVolume();
        if (currentChannel) markChannelLive(currentChannel, url);
      },
      onLevels: (ctl) => dashFillQualitySelect(ctl, qsel),
      onError: () => {
        cvShowLoader(false);
        if (currentServerList.length > 1 && currentServerIndex < currentServerList.length - 1) {
          currentServerIndex++;
          cvShowToast(`⚡ Auto: Server ${currentServerIndex + 1}`);
          renderServerMenu();
          cvLoadStreamSource(currentServerList[currentServerIndex].url);
        } else {
          tryNative();
        }
      },
    });
    return;
  }

  if (cvCurrentEngine === "mpegts") { tryMpegts(tryNative); return; }
  if (cvCurrentEngine === "native") { tryNative(); return; }
  if (cvCurrentEngine === "auto" && isTsStream(url)) { tryMpegts(tryNative); return; }

  if (window.Hls && Hls.isSupported()) {
    activeHlsEngineInstance = new Hls({
      maxBufferLength: 10, maxMaxBufferLength: 30, maxBufferSize: 30 * 1000 * 1000,
      enableWorker: true, lowLatencyMode: true, startLevel: -1,
      manifestLoadingTimeOut: 10000, manifestLoadingMaxRetry: 2,
      levelLoadingTimeOut: 8000, fragLoadingTimeOut: 10000,
      xhrSetup: (xhr) => { xhr.withCredentials = false; },
    });
    activeHlsEngineInstance.loadSource(url);
    activeHlsEngineInstance.attachMedia(video);

    activeHlsEngineInstance.on(Hls.Events.MANIFEST_PARSED, (evt, data) => {
      restoreVolume();
      cvSafePlay(video);
      const levels = data.levels;
      if (levels && levels.length > 1 && qsel) {
        qsel.innerHTML = `<option value="-1">Auto</option>`;
        levels.forEach((l, i) => {
          const opt = document.createElement("option");
          opt.value = i;
          opt.textContent = l.height ? l.height + "p" : "Level " + (i + 1);
          qsel.appendChild(opt);
        });
        qsel.disabled = false;
      }
    });
    activeHlsEngineInstance.on(Hls.Events.LEVEL_SWITCHED, (evt, data) => {
      const lvl = activeHlsEngineInstance.levels[data.level];
      // when in Auto mode, show the resolution HLS actually picked right on
      // the "Auto" option itself instead of a separate badge next to it
      if (qsel && qsel.value === "-1" && lvl) {
        const autoOpt = qsel.querySelector('option[value="-1"]');
        if (autoOpt) autoOpt.textContent = "Auto (" + (lvl.height ? lvl.height + "p" : "…") + ")";
      }
    });
    activeHlsEngineInstance.on(Hls.Events.ERROR, (evt, data) => {
      if (!data.fatal) return;
      cvShowLoader(false);
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (currentServerList.length > 1 && currentServerIndex < currentServerList.length - 1) {
          currentServerIndex++;
          cvShowToast(`⚡ Auto: Server ${currentServerIndex + 1}`);
          renderServerMenu();
          cvLoadStreamSource(currentServerList[currentServerIndex].url);
        } else {
          tryMpegts(tryNative);
        }
      } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        activeHlsEngineInstance.recoverMediaError();
      } else {
        tryNative();
      }
    });
  } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = url;
    restoreVolume();
    video.addEventListener("loadedmetadata", () => cvSafePlay(video), { once: true });
  } else {
    tryNative();
  }
}

// ── called when a stream hasn't started playing within the watchdog window ──
function cvHandleStall(failedUrl) {
  if (currentStreamUrl !== failedUrl) return; // a newer load already superseded this one
  const video = $("#main-hybrid-video-node");
  if (video && video.readyState >= 2 && !video.paused) return; // actually playing, false alarm

  if (currentServerList.length > 1 && currentServerIndex < currentServerList.length - 1) {
    currentServerIndex++;
    cvShowToast(`⏱ No response, trying Server ${currentServerIndex + 1}…`);
    renderServerMenu();
    cvLoadStreamSource(currentServerList[currentServerIndex].url);
  } else {
    cvShowLoader(false);
    cvShowPoster();
    cvShowToast("⚠ Can't play this channel");
    // Every mirror failed to actually play: the badge was wrong, so fix it
    // and stop offering this channel as if it worked.
    markChannelDead(currentChannel);
    cvShowVideoError();
  }
}

function cvShowVideoError() {
  const frame = $("#cv-player-frame");
  if (!frame || $("#videoError")) return;
  const box = document.createElement("div");
  box.id = "videoError";
  box.className = "cv-video-error";
  box.innerHTML = `
    <p>This channel can't be played from this server.</p>
    <div class="cv-video-error-actions">
      <button class="btn-solid" id="videoErrorRetry">Try again</button>
      <button class="btn-outline" id="videoErrorServers">Another server</button>
    </div>
  `;
  frame.appendChild(box);
  $("#videoErrorRetry").addEventListener("click", () => {
    box.remove();
    const ch = currentChannel;
    if (ch) { ch.verifiedAt = 0; playChannel(ch); } // force a fresh check
    else if (currentStreamUrl) cvLoadStreamSource(currentStreamUrl);
  });
  $("#videoErrorServers").addEventListener("click", () => { box.remove(); cvOpenSettings(); });
}

// ── called when audio has been playing for a while but no picture ever
// showed up — almost always an HEVC/H.265 stream, which most desktop
// browsers simply cannot decode (this is a codec limitation, not a bug that
// front-end code can patch around). Tries another server first since a
// different source for the same channel is often encoded in H.264 instead,
// and only falls back to an explanatory message if no alternative exists. ──
function cvHandleNoVideo(failedUrl) {
  if (currentStreamUrl !== failedUrl) return; // a newer load already superseded this one
  const video = $("#main-hybrid-video-node");
  if (!video || video.paused || video.readyState < 2) return; // not actually the audio-only case
  if (video.videoWidth > 0) return; // picture is fine, false alarm

  if (currentServerList.length > 1 && currentServerIndex < currentServerList.length - 1) {
    currentServerIndex++;
    cvShowToast(`🎞 No video yet, trying Server ${currentServerIndex + 1}…`);
    renderServerMenu();
    cvLoadStreamSource(currentServerList[currentServerIndex].url);
  } else {
    cvShowToast("⚠ This stream uses HEVC, which this browser doesn't support — audio only");
  }
}

// ── toast, play/pause, mute, volume, fullscreen, pip ──
function cvShowToast(msg) {
  const t = $("#cv-toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(cvShowToast._t);
  cvShowToast._t = setTimeout(() => t.classList.remove("show"), 1200);
}

function cvTogglePlay() {
  const v = $("#main-hybrid-video-node");
  if (!v) return;
  if (v.paused) { v.play(); cvShowToast("▶ Play"); } else { v.pause(); cvShowToast("⏸ Pause"); }
}

function cvToggleMute() {
  const v = $("#main-hybrid-video-node");
  const slider = $("#cv-vol-slider");
  if (!v) return;
  v.muted = !v.muted;
  cvUserMuted = v.muted; // the user's own choice
  cvUpdateVolIcon(v.volume, v.muted);
  if (slider) slider.value = v.muted ? 0 : v.volume;
  cvShowToast(v.muted ? "🔇 Muted" : "🔊 Unmuted");
}

function cvSetVolume(val) {
  const v = $("#main-hybrid-video-node");
  if (!v) return;
  v.volume = parseFloat(val);
  v.muted = parseFloat(val) === 0;
  cvUserMuted = v.muted;
  if (parseFloat(val) > 0) cvUserVolume = parseFloat(val);
  cvUpdateVolIcon(parseFloat(val), v.muted);
}

// ---- Cross-browser fullscreen helpers -------------------------------
// Desktop browsers support element fullscreen, but some phone browsers
// (notably iOS Safari) only expose the native video fullscreen. The mini
// (floating) player also keeps a fixed width, which can stop a plain element
// fullscreen request from filling the screen — the pane is docked back to its
// normal slot first. Every button goes through these helpers.
function fsElement() {
  return document.fullscreenElement || document.webkitFullscreenElement ||
    document.msFullscreenElement || null;
}
function fsExit() {
  const fn = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
  try { if (fn) fn.call(document); } catch {}
}
function fsVideoFallback(video) {
  if (!video) return false;
  const fn = video.webkitEnterFullscreen || video.webkitRequestFullscreen || video.msRequestFullscreen;
  if (!fn) return false;
  try { fn.call(video); return true; } catch { return false; }
}
function fsRequest(el, video) {
  if (!el) return false;
  const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
  if (!fn) return fsVideoFallback(video);
  try {
    const p = fn.call(el);
    if (p && typeof p.catch === "function") p.catch(() => fsVideoFallback(video));
    return true;
  } catch {
    return fsVideoFallback(video);
  }
}
// Leave the floating mini window before a fullscreen request: its fixed width
// and drop-shadow filter make some phones render fullscreen as a small box.
function dockFloatBeforeFullscreen(ctl) {
  try { if (ctl && typeof ctl.isFloating === "function" && ctl.isFloating()) ctl.leave(); } catch {}
}

function cvToggleFullscreen() {
  const frame = $("#cv-player-frame");
  const icon = $("#cv-fs-icon");
  if (!frame) return;
  if (fsElement()) {
    fsExit();
    if (icon) icon.className = "fa-solid fa-expand";
    cvShowToast("↙ Exit Fullscreen");
    return;
  }
  dockFloatBeforeFullscreen(mainFloat);
  if (fsRequest(frame, $("#main-hybrid-video-node"))) {
    if (icon) icon.className = "fa-solid fa-compress";
    cvShowToast("⛶ Fullscreen");
  } else {
    cvShowToast("Fullscreen isn't available in this browser");
  }
}

// ── rotate / aspect-fit (added for the player toolbar) ──
let cvRotation = 0;
let cvFitIndex = 0;
const CV_FIT_MODES = ["contain", "cover", "fill"];
const CV_FIT_LABELS = ["Fit: Contain", "Fit: Cover", "Fit: Stretch"];

function cvApplyRotation() {
  const v = $("#main-hybrid-video-node");
  const frame = $("#cv-player-frame");
  if (!v) return;
  if (!cvRotation) { v.style.transform = ""; return; }
  let scale = 1;
  if (cvRotation === 90 || cvRotation === 270) {
    const w = (frame && frame.clientWidth) || 0;
    const h = (frame && frame.clientHeight) || 0;
    if (w && h) scale = Math.min(w / h, h / w);
  }
  v.style.transform = "rotate(" + cvRotation + "deg) scale(" + scale + ")";
}

function cvToggleRotation() {
  cvRotation = (cvRotation + 90) % 360;
  cvApplyRotation();
  cvShowToast(cvRotation ? "↻ " + cvRotation + "°" : "↻ 0°");
}

function cvToggleFit() {
  const v = $("#main-hybrid-video-node");
  cvFitIndex = (cvFitIndex + 1) % CV_FIT_MODES.length;
  if (v) v.style.objectFit = CV_FIT_MODES[cvFitIndex];
  cvShowToast(CV_FIT_LABELS[cvFitIndex]);
}

window.addEventListener("resize", () => { try { cvApplyRotation(); } catch {} });

function cvTogglePip() {
  const v = $("#main-hybrid-video-node");
  if (!v) return;
  if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {});
  } else if (document.pictureInPictureEnabled) {
    v.requestPictureInPicture().catch(() => {});
    cvShowToast("⧉ Picture in Picture");
  } else {
    cvShowToast("This browser doesn't support PiP");
  }
}

function cvSetQuality(val) {
  if (activeDashInstance) {
    const v = parseInt(val, 10);
    activeDashInstance.setAutoSwitchQualityFor("video", v < 0);
    if (v >= 0) activeDashInstance.setQualityFor("video", v);
    const sel = $("#cv-quality-select");
    cvShowToast("Quality: " + (v < 0 ? "Auto" : (sel && sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : "Level " + (v + 1))));
    return;
  }
  if (!activeHlsEngineInstance) return;
  activeHlsEngineInstance.currentLevel = parseInt(val, 10);
  const sel = $("#cv-quality-select");
  cvShowToast("Quality: " + (val === "-1" ? "Auto" : sel.options[sel.selectedIndex].text));
}

function cvToggleEnginePanel() {
  const panel = $("#cv-engine-panel");
  if (!panel) return;
  panel.style.display = panel.style.display === "none" ? "block" : "none";
}

function cvSetEngine(engine) {
  cvCurrentEngine = engine;
  const panel = $("#cv-engine-panel");
  if (panel) panel.style.display = "none";
  $$(".cv-engine-btn").forEach((b) => b.classList.toggle("active", b.dataset.engine === engine));
  const label = $("#cv-engine-label");
  if (label) label.textContent = engine === "auto" ? "Auto" : engine === "hls" ? "HLS.js" : engine === "dash" ? "DASH.js" : engine === "mpegts" ? "mpegts" : "Native";
  if (currentStreamUrl) cvLoadStreamSource(currentStreamUrl);
  cvShowToast("Engine: " + (label ? label.textContent : engine));
}

// ── next/previous channel (cycles through the listed channels only) ──
// Walks the visible list rather than the raw CHANNELS array, so pressing next
// can't drop the visitor onto a hidden, dead channel.
function cvStepChannel(dir) {
  const list = visibleChannels();
  if (!list.length) return null;
  let idx = currentChannel ? list.findIndex((c) => c.id === currentChannel.id) : -1;
  if (idx === -1) idx = dir > 0 ? -1 : 0; // current channel got hidden — start from the edge
  const next = list[(idx + dir + list.length) % list.length];
  return next || null;
}
function cvPlayNext() {
  const ch = cvStepChannel(1);
  if (!ch) return;
  playChannel(ch);
  cvShowToast("⏭ " + ch.name);
}
function cvPlayPrev() {
  const ch = cvStepChannel(-1);
  if (!ch) return;
  playChannel(ch);
  cvShowToast("⏮ " + ch.name);
}

// ── seek / progress bar ──
function cvSeekFraction(e) {
  const bar = $("#cv-progress-wrap");
  if (!bar) return 0;
  const rect = bar.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}
function cvSeekStart(e) {
  const v = $("#main-hybrid-video-node");
  if (!v || !v.duration || !isFinite(v.duration)) return;
  cvIsSeeking = true;
  cvApplySeekFraction(cvSeekFraction(e));
}
function cvSeekPreview(e) { if (cvIsSeeking) cvApplySeekFraction(cvSeekFraction(e)); }
function cvSeekEnd(e) {
  if (!cvIsSeeking) return;
  cvIsSeeking = false;
  const v = $("#main-hybrid-video-node");
  if (!v || !v.duration || !isFinite(v.duration)) return;
  v.currentTime = cvSeekFraction(e) * v.duration;
}
function cvApplySeekFraction(frac) {
  const fill = $("#cv-progress-fill");
  const thumb = $("#cv-progress-thumb");
  if (fill) fill.style.width = frac * 100 + "%";
  if (thumb) thumb.style.left = frac * 100 + "%";
}
function cvFmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return "--:--";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return (h > 0 ? h + ":" : "") + (h > 0 ? String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
}
function cvUpdateProgress() {
  const v = $("#main-hybrid-video-node");
  if (!v || cvIsSeeking) return;
  const fill = $("#cv-progress-fill"), thumb = $("#cv-progress-thumb"), bufBar = $("#cv-progress-buffer");
  const elapsed = $("#cv-elapsed"), durText = $("#cv-duration-text");
  const liveProg = $("#cv-progress-live"), liveBtn = $("#cv-golive-btn");
  const dur = v.duration;
  const isLive = !isFinite(dur) || dur === Infinity;
  if (isLive) {
    if (liveProg) liveProg.style.display = "block";
    if (fill) fill.style.width = "0%";
    if (thumb) thumb.style.left = "0%";
    if (bufBar) bufBar.style.width = "0%";
    if (elapsed) elapsed.textContent = cvFmtTime(v.currentTime);
    if (durText) durText.textContent = "LIVE";
    try {
      if (v.seekable && v.seekable.length > 0) {
        const edge = v.seekable.end(v.seekable.length - 1);
        const lag = edge - v.currentTime;
        if (liveBtn) liveBtn.style.display = lag > 8 ? "flex" : "none";
      }
    } catch {}
  } else {
    if (liveProg) liveProg.style.display = "none";
    const frac = dur > 0 ? v.currentTime / dur : 0;
    if (fill) fill.style.width = frac * 100 + "%";
    if (thumb) thumb.style.left = frac * 100 + "%";
    if (elapsed) elapsed.textContent = cvFmtTime(v.currentTime);
    if (durText) durText.textContent = cvFmtTime(dur);
    try {
      if (v.buffered && v.buffered.length > 0 && bufBar) {
        bufBar.style.width = (v.buffered.end(v.buffered.length - 1) / dur) * 100 + "%";
      }
    } catch {}
    if (liveBtn) liveBtn.style.display = "none";
  }
}

// ── rewind / fast-forward / go-live / screenshot ──
function cvRewind() {
  const v = $("#main-hybrid-video-node");
  if (!v) return;
  v.currentTime = Math.max(0, v.currentTime - 10);
  cvShowToast("⏪ -10s");
}
function cvFastForward() {
  const v = $("#main-hybrid-video-node");
  if (!v) return;
  try {
    if (!isFinite(v.duration) && v.seekable && v.seekable.length > 0) {
      const edge = v.seekable.end(v.seekable.length - 1);
      v.currentTime = Math.min(edge, v.currentTime + 10);
      cvShowToast("⚡ +10s");
      return;
    }
  } catch {}
  if (isFinite(v.duration)) {
    v.currentTime = Math.min(v.duration, v.currentTime + 10);
    cvShowToast("⏩ +10s");
  }
}
function cvGoLive() {
  const v = $("#main-hybrid-video-node");
  if (!v) return;
  if (activeDashInstance) {
    activeDashInstance.seekToLive();
    v.play().catch(() => {});
    cvShowToast("🔴 Back to LIVE!");
    const btn = $("#cv-golive-btn");
    if (btn) btn.style.display = "none";
    return;
  }
  try {
    if (v.seekable && v.seekable.length > 0) {
      v.currentTime = v.seekable.end(v.seekable.length - 1) - 0.5;
      v.play();
      cvShowToast("🔴 Back to LIVE!");
      const btn = $("#cv-golive-btn");
      if (btn) btn.style.display = "none";
    }
  } catch { cvShowToast("Could not seek to live edge"); }
}
function cvTakeScreenshot() {
  const v = $("#main-hybrid-video-node");
  if (!v) return;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth || 1280;
    canvas.height = v.videoHeight || 720;
    canvas.getContext("2d").drawImage(v, 0, 0, canvas.width, canvas.height);
    const link = document.createElement("a");
    link.download = "screenshot-" + Date.now() + ".png";
    link.href = canvas.toDataURL("image/png");
    link.click();
    cvShowToast("📸 Screenshot saved!");
  } catch { cvShowToast("⚠ Screenshot failed (CORS)"); }
}

// ── icon/poster/loader helpers ──
function cvUpdateVolIcon(val, muted) {
  const icon = $("#cv-vol-icon");
  if (!icon) return;
  if (muted || val == 0) icon.className = "fa-solid fa-volume-xmark";
  else if (val < 0.4) icon.className = "fa-solid fa-volume-off";
  else if (val < 0.7) icon.className = "fa-solid fa-volume-low";
  else icon.className = "fa-solid fa-volume-high";
}
function cvUpdatePlayIcon() {
  const v = $("#main-hybrid-video-node");
  const icon = $("#cv-play-icon");
  if (!icon || !v) return;
  icon.className = v.paused ? "fa-solid fa-play" : "fa-solid fa-pause";
}
function cvShowLoader(show) {
  const l = $("#cv-loader");
  if (l) l.className = show ? "cv-loading-ring active" : "cv-loading-ring";
}
function cvHidePoster() { $("#cv-poster")?.classList.add("hidden"); }
function cvShowPoster() { $("#cv-poster")?.classList.remove("hidden"); }

function cvInitVideoEvents() {
  const v = $("#main-hybrid-video-node");
  const frame = $("#cv-player-frame");
  if (!v) return;
  v.onplay = () => { cvUpdatePlayIcon(); cvShowLoader(false); cvHidePoster(); clearTimeout(cvStallTimer); };
  v.onplaying = () => { cvShowLoader(false); cvHidePoster(); clearTimeout(cvStallTimer); cvConfirmPlayback(); };
  v.onpause = () => cvUpdatePlayIcon();
  v.onwaiting = () => cvShowLoader(true);
  v.oncanplay = () => { cvShowLoader(false); cvUpdateProgress(); };
  v.onerror = () => { cvShowLoader(false); cvHandleStall(currentStreamUrl); };
  v.ontimeupdate = () => cvUpdateProgress();
  v.ondurationchange = () => cvUpdateProgress();
  // iOS/WebKit native video fullscreen (used as the fallback above) ends with
  // its own event instead of fullscreenchange.
  if (!v._cvNativeFsBound) {
    v._cvNativeFsBound = true;
    v.addEventListener("webkitendfullscreen", () => {
      const icon = $("#cv-fs-icon");
      if (icon) icon.className = "fa-solid fa-expand";
      try { mainFloat && mainFloat.refresh(); } catch {}
    });
  }
  if (frame && !frame._cvLeaveBound) {
    frame._cvLeaveBound = true;
    frame.addEventListener("mouseleave", () => {
      if (!fsElement()) {
        clearTimeout(cvControlsTimer);
        frame.classList.remove("controls-visible");
      }
    });
  }
}

// The video element really produced playback — the strongest proof a stream
// works, so upgrade the badge (and the cached result) on the spot. This keeps
// the ON count honest in the direction the old checker never verified.
function cvConfirmPlayback() {
  const ch = currentChannel;
  const raw = realUrl(currentStreamUrl || "");
  if (!ch || !raw) return;
  if (ch.liveStatus === "on" && ch.verifiedUrl === raw) return;
  markChannelLive(ch, raw);
}

// ── global mouse/touch → show controls, then auto-hide ──
document.addEventListener("mousemove", () => {
  const frame = $("#cv-player-frame");
  if (!frame) return;
  frame.classList.add("controls-visible");
  clearTimeout(cvControlsTimer);
  cvControlsTimer = setTimeout(() => frame.classList.remove("controls-visible"), 2500);
});
document.addEventListener("touchstart", () => {
  const frame = $("#cv-player-frame");
  if (!frame) return;
  frame.classList.add("controls-visible");
  clearTimeout(cvControlsTimer);
  cvControlsTimer = setTimeout(() => frame.classList.remove("controls-visible"), 2500);
});
document.addEventListener("dblclick", (e) => {
  const frame = $("#cv-player-frame");
  if (!frame || !frame.contains(e.target)) return;
  if (e.target.closest(".cv-controls-row") || e.target.closest(".cv-progress-wrap") || e.target.closest(".cv-topright-overlay") || e.target.closest(".cv-settings-menu")) return;
  cvToggleFullscreen();
});

// ── floating channel-list panel inside the player ──
function cvToggleChannelSidebar() {
  const panel = $("#cv-float-chlist");
  if (!panel) return;
  panel.classList.contains("open") ? cvCloseFloatChList() : cvOpenFloatChList();
}
function cvOpenFloatChList() {
  cvCloseSettings();
  const panel = $("#cv-float-chlist");
  const btn = $("#cv-chlist-btn");
  if (!panel) return;
  cvRenderFloatChList("");
  panel.classList.add("open");
  btn?.classList.add("active");
  const inp = $("#cv-float-search");
  if (inp) { inp.value = ""; inp.focus(); }
}
function cvCloseFloatChList() {
  $("#cv-float-chlist")?.classList.remove("open");
  $("#cv-chlist-btn")?.classList.remove("active");
}
function cvRenderFloatChList(query) {
  const body = $("#cv-float-chlist-body");
  if (!body) return;
  const q = (query || "").toLowerCase().trim();
  const pool = visibleChannels();
  const filtered = q ? pool.filter((c) => c.name.toLowerCase().includes(q)) : pool;
  body.innerHTML = "";
  if (!filtered.length) {
    body.innerHTML = `<div style="padding:20px;text-align:center;color:#555;font-size:12px;">No channels found</div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  filtered.forEach((ch, idx) => {
    const item = document.createElement("div");
    item.className = "cv-float-ch-item" + (currentChannel && ch.id === currentChannel.id ? " active" : "");
    const logoHtml = ch.logo
      ? `<img class="cv-float-ch-logo" src="${ch.logo}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextSibling.style.display='block'"><div class="cv-float-ch-logo-ph" style="display:none"></div>`
      : `<div class="cv-float-ch-logo-ph"></div>`;
    item.innerHTML = `
      <span class="cv-float-ch-num">${idx + 1}</span>
      ${logoHtml}
      <div class="cv-float-ch-info">
        <div class="cv-float-ch-name">${ch.name}</div>
        <div class="cv-float-ch-group">${ch.group}</div>
      </div>
      <span class="cv-float-status-dot"></span>`;
    item.onclick = () => { playChannel(ch); cvCloseFloatChList(); };
    frag.appendChild(item);
  });
  body.appendChild(frag);
}
function cvFloatChSearch(val) { cvRenderFloatChList(val); }

function cvSyncFullscreenUi() {
  try { setTimeout(cvApplyRotation, 60); } catch {}
  const frame = $("#cv-player-frame");
  const icon = $("#cv-fs-icon");
  const full = !!fsElement();
  if (full) {
    if (icon) icon.className = "fa-solid fa-compress";
    if (frame) {
      frame.classList.add("controls-visible");
      clearTimeout(cvControlsTimer);
      cvControlsTimer = setTimeout(() => frame.classList.remove("controls-visible"), 2500);
    }
  } else {
    if (icon) icon.className = "fa-solid fa-expand";
    if (frame) { clearTimeout(cvControlsTimer); frame.classList.remove("controls-visible"); }
    // Bring the mini player back straight away after leaving fullscreen.
    try { mainFloat && mainFloat.refresh(); } catch {}
  }
}
["fullscreenchange", "webkitfullscreenchange", "msfullscreenchange"].forEach((evt) => {
  document.addEventListener(evt, cvSyncFullscreenUi);
});

// ── keyboard shortcuts (Space/M/F/P/Arrows/L/S) ──
document.addEventListener("keydown", (e) => {
  const tag = (e.target || e.srcElement).tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
  const v = $("#main-hybrid-video-node");
  if (!v || (!v.src && !activeHlsEngineInstance)) return;
  switch (e.code) {
    case "Space": e.preventDefault(); cvTogglePlay(); break;
    case "KeyM": cvToggleMute(); break;
    case "KeyF": cvToggleFullscreen(); break;
    case "KeyP": cvTogglePip(); break;
    case "ArrowUp": {
      e.preventDefault();
      v.volume = Math.min(1, v.volume + 0.1);
      if (v.volume > 0) cvUserVolume = v.volume;
      const s = $("#cv-vol-slider"); if (s) s.value = v.volume;
      cvShowToast("🔊 " + Math.round(v.volume * 100) + "%");
      break;
    }
    case "ArrowDown": {
      e.preventDefault();
      v.volume = Math.max(0, v.volume - 0.1);
      if (v.volume > 0) cvUserVolume = v.volume;
      const s2 = $("#cv-vol-slider"); if (s2) s2.value = v.volume;
      cvShowToast("🔉 " + Math.round(v.volume * 100) + "%");
      break;
    }
    case "ArrowLeft": e.preventDefault(); cvRewind(); break;
    case "ArrowRight": e.preventDefault(); cvFastForward(); break;
    case "KeyL": cvGoLive(); break;
    case "KeyS": cvTakeScreenshot(); break;
  }
});

// ── live clock (Asia/Dhaka) in the top-right header ──
function startBSTClockEngine() {
  function updateClock() {
    const now = new Date();
    const timeStr = now.toLocaleTimeString("en-US", { timeZone: "Asia/Dhaka", hour12: true, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const el = $("#liveClock");
    if (el) el.textContent = timeStr;
  }
  updateClock();
  setInterval(updateClock, 1000);
}

// ── real-time visitor counter, backed by a Cloudflare Worker + KV ──
// (a static site alone has no shared memory across visitors' browsers, so
// an accurate count needs a small server-side counter — see WORKER-README.md
// for the one-time setup). Fill in the deployed Worker URL below.
const VISITOR_COUNTER_API = "https://shamim-visitor-counter.iamshamimhasan.workers.dev";
const VISITOR_SESSION_FLAG = "shamim_visit_counted_session";

async function initVisitorCounter() {
  const textEl = $("#visitorCountText");
  if (!textEl) return;
  if (!VISITOR_COUNTER_API) { textEl.textContent = "Setup pending"; return; }

  try {
    const alreadyCountedThisSession = sessionStorage.getItem(VISITOR_SESSION_FLAG);
    const endpoint = alreadyCountedThisSession ? `${VISITOR_COUNTER_API}/count` : `${VISITOR_COUNTER_API}/hit`;
    const res = await fetch(endpoint, { cache: "no-store" });
    if (!res.ok) throw new Error("bad status");
    const data = await res.json();
    if (!alreadyCountedThisSession) sessionStorage.setItem(VISITOR_SESSION_FLAG, "1");
    textEl.textContent = Number(data.count || 0).toLocaleString("en-US");
  } catch {
    textEl.textContent = "—";
  }
}

function setupPlayerControls() {
  // Slot A already reveals its controls from the global mouse/touch listeners;
  // slot B lives in a separate frame, so it needs its own.
  const splitFrame = $("#splitFrame");
  if (splitFrame && !splitFrame._spHoverBound) {
    splitFrame._spHoverBound = true;
    splitFrame.addEventListener("mousemove", spRevealControls);
    splitFrame.addEventListener("mousedown", spRevealControls);
    splitFrame.addEventListener("touchstart", spRevealControls, { passive: true });
  }
}

// ============================================================
// TOOLS EXTRAS
//  1. Admin Playlists — playlists defined in JS, each opening in its
//     own player + channel list right inside the Tools page.
//  2. Auto-floating player — the video shrinks into a floating window
//     once you scroll past it and returns when you scroll back.
//  3. Duplicate / Unique checker — compare two M3U playlists.
// ============================================================

// ---- add as many admin playlists as you like here -------------------------
const ADMIN_PLAYLISTS = [
  { name: "XNIPTV", url: "https://raw.githubusercontent.com/tvbd/m3uplayer/refs/heads/main/m3u/xniptv.m3u" },
  { name: "Nafi TV", url: "https://raw.githubusercontent.com/nfiptv24-max/NAFITV/refs/heads/main/Nafitv24.m3u" },
  { name: "Toffee", url: "https://tv9.workerbot-tv9.workers.dev/toffee.m3u" },
  { name: "SkyTop", url: "https://raw.githubusercontent.com/shiptv75/skytop/refs/heads/main/playlist.m3u" },
  { name: "JagoBD", url: "https://raw.githubusercontent.com/sm-monirulislam/jago_bd_auto_update_playlist-/refs/heads/main/jago_bd.m3u" },
  { name: "IPTV Auto Update", url: "https://liljnnprtqwoimmsjuhy.supabase.co/storage/v1/object/public/IPTV-Network/Auto%20Update/auto_update.m3u", category: "IPTV Network" },
  // add more here: { name: "My Playlist", url: "https://example.com/playlist.m3u" },
];

let adminChannels = [];
let adminCurrent = null;
let adminHls = null;
let adminMpegts = null;
let adminDash = null;
let adminVolume = 1;
let adminMuted = false;
let adminFloat = null;

function adminEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function adminDestroyPlayers() {
  if (adminHls) { try { adminHls.destroy(); } catch {} adminHls = null; }
  if (adminMpegts) { try { adminMpegts.destroy(); } catch {} adminMpegts = null; }
  if (adminDash) { try { adminDash.destroy(); } catch {} adminDash = null; }
  const v = $("#adminVideoNode");
  if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch {} }
}

// M3U text -> [{ id, name, logo, group, sources[] }] merged by channel name.
function adminParse(text) {
  const byName = new Map();
  parseSingleSourceRaw(text).forEach((e) => {
    const key = slugify(e.name);
    if (!byName.has(key)) {
      byName.set(key, { id: key, name: e.name, logo: e.logo || "", group: e.group || "", sources: [] });
    }
    const ch = byName.get(key);
    (e.sources || []).forEach((u) => { if (!ch.sources.includes(u)) ch.sources.push(u); });
    if (!ch.logo && e.logo) ch.logo = e.logo;
    if (!ch.group && e.group) ch.group = e.group;
  });
  return [...byName.values()];
}

function renderAdminPlaylists() {
  const box = $("#adminPlaylistList");
  if (!box) return;
  if (!ADMIN_PLAYLISTS.length) {
    box.innerHTML = '<div class="pl-store-empty">No admin playlists configured yet</div>';
    return;
  }
  box.innerHTML = ADMIN_PLAYLISTS.map((p, i) => `
    <div class="pl-store-item">
      <div class="pl-store-info">
        <div class="pl-store-name">${adminEsc(p.name || nameFromUrl(p.url))}</div>
        ${p.category ? `<div class="pl-store-cat">${adminEsc(p.category)}</div>` : ""}
        <div class="pl-store-link" title="${adminEsc(p.url)}">${adminEsc(p.url)}</div>
      </div>
      <button class="pl-store-btn load" data-admin-play="${i}" type="button"><i class="fa-solid fa-play"></i> Open</button>
    </div>`).join("");
  box.querySelectorAll("[data-admin-play]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const def = ADMIN_PLAYLISTS[Number(btn.dataset.adminPlay)];
      if (def) adminOpenPlaylist(def);
    });
  });
}

async function adminOpenPlaylist(def) {
  const section = $("#adminPlayerSection");
  const listEl = $("#adminChList");
  if (!section || !listEl || !def) return;

  stopCheckerPlayer(false);
  section.classList.remove("hidden");
  const nameEl = $("#adminPlaylistName");
  if (nameEl) nameEl.textContent = def.name || "Admin Playlist";
  const countEl = $("#adminChCount");
  if (countEl) countEl.textContent = "";
  const searchEl = $("#adminSearch");
  if (searchEl) searchEl.value = "";
  listEl.innerHTML = '<div class="admin-empty"><span class="scan-spinner"></span> Loading…</div>';
  adminChannels = [];
  adminCurrent = null;

  try {
    const text = await toolsFetchText(def.url);
    adminChannels = adminParse(text);
    if (!adminChannels.length) {
      listEl.innerHTML = '<div class="admin-empty">No channels found in this playlist</div>';
      toast("The playlist has no channels");
      return;
    }
    if (countEl) countEl.textContent = adminChannels.length;
    adminRenderChannels("");
    section.scrollIntoView({ behavior: "smooth", block: "start" });
    requestAnimationFrame(() => { if (adminFloat) adminFloat.refresh(); });
    adminPlayChannel(adminChannels[0]);
  } catch (e) {
    listEl.innerHTML = '<div class="admin-empty">Could not load the playlist</div>';
    toast("Could not load the playlist");
  }
}

function adminRenderChannels(query) {
  const body = $("#adminChList");
  if (!body) return;
  const q = (query || "").toLowerCase().trim();
  const list = q
    ? adminChannels.filter((c) => c.name.toLowerCase().includes(q) || (c.group || "").toLowerCase().includes(q))
    : adminChannels;
  if (!list.length) {
    body.innerHTML = '<div class="admin-empty">No channels found</div>';
    return;
  }
  body.innerHTML = list.map((c) => `
    <button class="admin-ch-item${adminCurrent && adminCurrent.id === c.id ? " active" : ""}" type="button" data-ch="${adminEsc(c.id)}">
      ${c.logo
        ? `<img src="${adminEsc(c.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'">`
        : `<span class="admin-ch-fallback">${adminEsc(c.name.slice(0, 2).toUpperCase())}</span>`}
      <span class="admin-ch-name">${adminEsc(c.name)}</span>
    </button>`).join("");
  body.querySelectorAll(".admin-ch-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ch = adminChannels.find((c) => c.id === btn.dataset.ch);
      if (ch) adminPlayChannel(ch);
    });
  });
}

function adminPlayChannel(ch) {
  if (!ch || !ch.sources || !ch.sources.length) { toast("This channel has no source"); return; }
  const video = $("#adminVideoNode");
  if (!video) return;

  adminCurrent = ch;
  adminRenderChannels($("#adminSearch") ? $("#adminSearch").value : "");
  adminDestroyPlayers();

  const loader = $("#adminLoader");
  if (loader) loader.classList.add("active");
  const titleEl = $("#adminChannelTitle");
  if (titleEl) titleEl.textContent = ch.name;
  const statusEl = $("#adminChannelStatus");
  if (statusEl) statusEl.textContent = "Category: " + (ch.group || "—") + " · Sources: " + ch.sources.length;

  const logoFrame = $("#adminLogoFrame");
  if (logoFrame) {
    logoFrame.innerHTML = ch.logo
      ? `<img src="${adminEsc(ch.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none'">`
      : `<i class="fa-solid fa-play" style="font-size:20px;color:var(--cv-primary);"></i>`;
  }

  video.volume = adminVolume;
  video.muted = adminMuted;
  video.onplaying = () => { if (loader) loader.classList.remove("active"); adminSyncPlayIcon(); };
  video.oncanplay = () => { if (loader) loader.classList.remove("active"); };
  video.onerror = () => { if (loader) loader.classList.remove("active"); };

  const url = playbackUrl(ch.sources[0]);
  const done = () => { if (loader) loader.classList.remove("active"); };

  if (isDashUrl(realUrl(ch.sources[0]))) {
    adminDash = dashAttach(video, ch.sources[0], {
      autoPlay: true,
      onPlaying: () => { done(); adminSyncPlayIcon(); },
      onError: () => done(),
    });
  } else if (isTsStream(url) && typeof mpegts !== "undefined" && mpegts.isSupported()) {
    adminMpegts = mpegts.createPlayer({
      type: "mpegts", url, isLive: true, enableWorker: true, cors: true, withCredentials: false, liveBufferLatencyChasing: true,
    });
    adminMpegts.attachMediaElement(video);
    adminMpegts.load();
    adminMpegts.play().catch(() => {});
  } else if (window.Hls && Hls.isSupported()) {
    adminHls = new Hls({
      enableWorker: true, lowLatencyMode: true,
      manifestLoadingTimeOut: 10000, manifestLoadingMaxRetry: 2,
      levelLoadingTimeOut: 8000, fragLoadingTimeOut: 10000,
    });
    adminHls.loadSource(url);
    adminHls.attachMedia(video);
    adminHls.on(Hls.Events.MANIFEST_PARSED, () => { video.play().catch(() => {}); });
    adminHls.on(Hls.Events.ERROR, (evt, data) => { if (data && data.fatal) done(); });
  } else {
    video.src = url;
    video.play().catch(() => {});
  }

  adminSyncPlayIcon();
  adminSyncMute();
}

function adminSyncPlayIcon() {
  const v = $("#adminVideoNode");
  const icon = $("#adminPlayIcon");
  if (v && icon) icon.className = "fa-solid " + (v.paused ? "fa-play" : "fa-pause");
}
function adminSyncMute() {
  const v = $("#adminVideoNode");
  if (!v) return;
  const icon = $("#adminVolIcon");
  const slider = $("#adminVolSlider");
  if (slider) slider.value = v.muted ? 0 : v.volume;
  if (!icon) return;
  if (v.muted || v.volume === 0) icon.className = "fa-solid fa-volume-xmark";
  else if (v.volume < 0.4) icon.className = "fa-solid fa-volume-off";
  else if (v.volume < 0.7) icon.className = "fa-solid fa-volume-low";
  else icon.className = "fa-solid fa-volume-high";
}
function adminTogglePlay() {
  const v = $("#adminVideoNode");
  if (!v) return;
  if (v.paused) v.play().catch(() => {}); else v.pause();
  adminSyncPlayIcon();
}
function adminToggleMute() {
  const v = $("#adminVideoNode");
  if (!v) return;
  v.muted = !v.muted;
  adminMuted = v.muted;
  adminSyncMute();
}
function adminSetVolume(val) {
  const v = $("#adminVideoNode");
  if (!v) return;
  const n = parseFloat(val);
  v.volume = n;
  v.muted = n === 0;
  adminMuted = v.muted;
  if (n > 0) adminVolume = n;
  adminSyncMute();
}
function adminToggleFullscreen() {
  const frame = $("#adminFrame");
  const icon = $("#adminFsIcon");
  if (!frame) return;
  if (fsElement()) {
    fsExit();
    if (icon) icon.className = "fa-solid fa-expand";
    return;
  }
  dockFloatBeforeFullscreen(adminFloat);
  if (fsRequest(frame, $("#adminVideoNode"))) {
    if (icon) icon.className = "fa-solid fa-compress";
  }
}
function adminClosePlayer() {
  adminDestroyPlayers();
  adminChannels = [];
  adminCurrent = null;
  if (adminFloat) adminFloat.leave();
  const section = $("#adminPlayerSection");
  if (section) section.classList.add("hidden");
}

// ------------------------------------------------------------
// Auto-floating player
//   Once the player's slot is scrolled past, the pane is pinned as a small
//   floating window (a spacer keeps the page layout from jumping). Scrolling
//   back restores it to its normal place and size.
// ------------------------------------------------------------
function setupAutoFloat(pane, opts = {}) {
  if (!pane) return null;
  let floating = false;
  let spacer = null;
  let backBtn = null;
  let ticking = false;
  let lastDocTop = 0;

  function canFloat() { return !opts.canFloat || !!opts.canFloat(); }

  function docTopOf(el) {
    let y = 0;
    let node = el;
    while (node) { y += node.offsetTop || 0; node = node.offsetParent; }
    return y;
  }

  function isAtBottom() {
    const doc = document.documentElement;
    if (!doc || typeof doc.getBoundingClientRect !== "function") return false;
    if (doc.scrollHeight <= window.innerHeight + 120) return false; // nothing to scroll
    const r = doc.getBoundingClientRect();
    return r.bottom <= window.innerHeight + 160;
  }

  function enter() {
    if (floating || !canFloat() || fsElement()) return;
    const rect = pane.getBoundingClientRect();
    if (!rect.height) return;
    lastDocTop = docTopOf(pane);
    floating = true;
    spacer = document.createElement("div");
    spacer.className = "float-spacer";
    spacer.style.width = Math.round(rect.width) + "px";
    spacer.style.height = Math.round(rect.height) + "px";
    spacer.style.flex = "1 1 auto";
    spacer.style.minWidth = "0";
    pane.parentNode.insertBefore(spacer, pane);
    pane.classList.add("player-float");
    backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "float-back-btn";
    backBtn.title = "Back to the original spot";
    backBtn.innerHTML = '<i class="fa-solid fa-compress"></i>';
    backBtn.addEventListener("click", () => {
      window.scrollTo({ top: Math.max(0, lastDocTop - 140), behavior: "smooth" });
    });
    pane.appendChild(backBtn);
  }

  function leave() {
    if (!floating) return;
    floating = false;
    pane.classList.remove("player-float");
    if (spacer && spacer.parentNode) spacer.parentNode.removeChild(spacer);
    spacer = null;
    if (backBtn && backBtn.parentNode) backBtn.parentNode.removeChild(backBtn);
    backBtn = null;
  }

  // IMPORTANT: this page scrolls inside <body> (html,body{height:100%;
  // overflow-x:hidden} makes body a scroll container), so window.scrollY is
  // always 0. Everything below is therefore based on element positions.
  function update() {
    // Never re-float or move the pane while anything is fullscreen.
    if (fsElement()) return;
    if (floating) {
      if (!canFloat()) { leave(); return; }
      if (!pane.getBoundingClientRect().height) { leave(); return; } // really hidden
      if (isAtBottom()) return; // stay floating while the page is at its end
      const slot = spacer && spacer.getBoundingClientRect();
      if (slot && slot.top >= 40) leave(); // the player's own spot is back on screen
      return;
    }

    if (pane.offsetParent === null) return; // hidden (e.g. Tools page open)
    if (!canFloat()) return;
    if (!pane.offsetHeight) return;

    // Only detach once the channel/stream info strip has scrolled past the
    // top of the screen — the viewer keeps seeing the info for as long as the
    // player itself is visible.
    const info = pane.querySelector(".dp-player-meta-info-block");
    const triggerRect = (info || pane).getBoundingClientRect();
    if (triggerRect.bottom < 40 || isAtBottom()) enter();
  }

  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; update(); });
  }

  // capture:true receives scroll events from ANY scrolling element — including
  // <body> — which normal window listeners do not see.
  window.addEventListener("scroll", onScroll, { passive: true, capture: true });
  document.addEventListener("scroll", onScroll, { passive: true, capture: true });
  window.addEventListener("resize", onScroll);
  requestAnimationFrame(update);
  // light safety net for layout changes that do not fire a scroll event
  setInterval(() => { if (!document.hidden) update(); }, 600);

  return { refresh() { update(); }, leave, isFloating: () => floating };
}

// ------------------------------------------------------------
// Duplicate / Unique checker
// ------------------------------------------------------------
let cmpSet = "both";
let cmpData = { both: [], a: [], b: [] };

function cmpNormalize(name) {
  return String(name || "").replace(/\s+/g, " ").trim().toLowerCase();
}
function cmpParse(text) {
  const map = new Map();
  parseSingleSourceRaw(text).forEach((e) => {
    const key = cmpNormalize(e.name);
    if (!key) return;
    if (!map.has(key)) map.set(key, { name: e.name, group: e.group || "", urls: [] });
    const item = map.get(key);
    (e.sources || []).forEach((u) => { if (!item.urls.includes(u)) item.urls.push(u); });
  });
  return [...map.values()];
}
async function cmpGetText(which) {
  const urlEl = $("#cmpUrl" + which);
  const textEl = $("#cmpText" + which);
  const pasted = (textEl && textEl.value || "").trim();
  if (pasted) return pasted;
  const url = (urlEl && urlEl.value || "").trim();
  if (!isHttpUrl(url)) throw new Error("Playlist " + which + ": enter a URL or paste text");
  return await toolsFetchText(url);
}

function setCmpStatus(msg, kind) {
  const el = $("#cmpStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.className = "chk-status" + (kind ? " " + kind : "");
}

async function cmpRun() {
  setCmpStatus("Comparing…");
  try {
    const [aText, bText] = await Promise.all([cmpGetText("A"), cmpGetText("B")]);
    const a = cmpParse(aText);
    const b = cmpParse(bText);
    if (!a.length || !b.length) throw new Error("Both playlists need at least one channel");

    const aMap = new Map(a.map((x) => [cmpNormalize(x.name), x]));
    const bMap = new Map(b.map((x) => [cmpNormalize(x.name), x]));
    const both = [];
    const onlyA = [];
    const onlyB = [];
    aMap.forEach((x, k) => (bMap.has(k) ? both.push(x) : onlyA.push(x)));
    bMap.forEach((x, k) => { if (!aMap.has(k)) onlyB.push(x); });
    const byName = (x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: "base" });
    both.sort(byName); onlyA.sort(byName); onlyB.sort(byName);

    cmpData = { both, a: onlyA, b: onlyB };
    const setN = (id, n) => { const el = $(id); if (el) el.textContent = n; };
    setN("#cmpNBoth", both.length);
    setN("#cmpNA", onlyA.length);
    setN("#cmpNB", onlyB.length);

    const summary = $("#cmpSummary");
    if (summary) {
      summary.innerHTML =
        "A: <b>" + a.length + "</b> · B: <b>" + b.length + "</b> · " +
        "Common: <b class=\"w\">" + both.length + "</b> · " +
        "Only A: <b>" + onlyA.length + "</b> · Only B: <b>" + onlyB.length + "</b>";
    }
    const results = $("#cmpResults");
    if (results) results.classList.remove("hidden");
    setCmpStatus("✓ Comparison complete", "ok");
    cmpRender();
  } catch (e) {
    setCmpStatus("✗ " + (e && e.message ? e.message : "comparison failed"), "err");
  }
}

function cmpRender() {
  const list = $("#cmpList");
  if (!list) return;
  const items = cmpData[cmpSet] || [];
  if (!items.length) {
    list.innerHTML = '<div class="chk-empty">Nothing in this list yet</div>';
    return;
  }
  list.innerHTML = items.map((it) => `
    <div class="chk-row cmp-row">
      <div class="chk-name">${adminEsc(it.name)}</div>
      <div class="chk-url">${adminEsc(it.group || "—")}</div>
      <div class="cmp-n">${it.urls.length}</div>
    </div>`).join("");
}

function setCmpFilter(key) {
  cmpSet = key;
  $$("#cmpTabs .chk-tab").forEach((b) => b.classList.toggle("active", b.dataset.set === key));
  cmpRender();
}

async function cmpCopy() {
  const items = cmpData[cmpSet] || [];
  if (!items.length) { toast("Nothing to copy"); return; }
  try {
    await navigator.clipboard.writeText(items.map((i) => i.name).join("\n"));
    toast(items.length + " channels copied");
  } catch {
    toast("Copy failed");
  }
}

function cmpExport() {
  const items = cmpData[cmpSet] || [];
  if (!items.length) { toast("Nothing to export"); return; }
  const lines = ["#EXTM3U"];
  items.forEach((it) => {
    const urls = it.urls.length ? it.urls : [""];
    urls.forEach((u) => {
      lines.push('#EXTINF:-1 group-title="' + (it.group || "Other").replace(/"/g, "") + '",' + it.name);
      if (u) lines.push(u);
    });
  });
  const blob = new Blob([lines.join("\n")], { type: "audio/x-mpegurl" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "channels-" + cmpSet + ".m3u";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("Downloading M3U");
}

function cmpClear() {
  ["cmpUrlA", "cmpUrlB"].forEach((id) => { const el = $("#" + id); if (el) el.value = ""; });
  ["cmpTextA", "cmpTextB"].forEach((id) => { const el = $("#" + id); if (el) el.value = ""; });
  cmpData = { both: [], a: [], b: [] };
  const results = $("#cmpResults");
  if (results) results.classList.add("hidden");
  setCmpStatus("");
}

// ------------------------------------------------------------
// wiring
// ------------------------------------------------------------
function setupToolsExtras() {
  // Every block is independent on purpose: if one ever fails (missing element,
  // bad config) the rest of the Tools page keeps working instead of going dead.
  try { renderAdminPlaylists(); } catch (e) { console.error("Admin playlists failed:", e); }

  try {
    $("#cmpRunBtn")?.addEventListener("click", cmpRun);
    $("#cmpClearBtn")?.addEventListener("click", cmpClear);
    $("#cmpCopy")?.addEventListener("click", cmpCopy);
    $("#cmpExport")?.addEventListener("click", cmpExport);
    $$("#cmpTabs .chk-tab").forEach((b) => b.addEventListener("click", () => setCmpFilter(b.dataset.set)));
    ["cmpUrlA", "cmpUrlB"].forEach((id) => {
      $("#" + id)?.addEventListener("keydown", (e) => { if (e.key === "Enter") cmpRun(); });
    });
  } catch (e) { console.error("Compare tool failed:", e); }

  try { $("#adminPlayerClose")?.addEventListener("click", adminClosePlayer); } catch (e) { console.error("Admin player failed:", e); }

  try {
    adminFloat = setupAutoFloat($("#adminPlayerCol"), {
      thresholdPad: 140,
      canFloat: () => !!adminCurrent,
    });
  } catch (e) { console.error("Tools float failed:", e); }

  try {
    mainFloat = setupAutoFloat($("#playerPane"), {
      thresholdPad: 120,
      canFloat: () => !!currentChannel,
    });
  } catch (e) { console.error("Player float failed:", e); }
}

// ============================================================
// CODE PLAYGROUND (CodePen-style)
//  - paste HTML / CSS / JS and see it render live
//  - save the rendered design as a PNG image
//  - save code as a project (with a thumbnail) in localStorage
//  - download the whole thing as a single .html file
// ============================================================
const PG_STORE_KEY = "obiram_pg_projects_v1";

const PG_STARTER = {
  html: `<div class="card">
  <h1>Shamim IPTV</h1>
  <p>Write HTML, CSS and JS here — the preview updates live on the right.</p>
  <button id="go">Click me</button>
</div>`,
  css: `body{
  margin:0; min-height:100vh; display:grid; place-items:center;
  background:#0b1220; font-family:system-ui,sans-serif; color:#fff;
}
.card{
  padding:32px 36px; border-radius:18px; text-align:center;
  background:linear-gradient(135deg,#0a5c45,#00c97a);
  box-shadow:0 22px 50px rgba(0,201,122,.35);
}
h1{ margin:0 0 8px; font-size:28px; }
p{ margin:0 0 18px; opacity:.9; }
button{ border:0; padding:10px 22px; border-radius:999px; font-weight:700; cursor:pointer; }`,
  js: `document.getElementById("go").addEventListener("click", () => {
  document.querySelector(".card").animate(
    [{ transform: "scale(1)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }],
    { duration: 380 }
  );
});`,
};

let pgCurrentId = null;
let pgRunTimer = null;

function pgEl(id) { return document.getElementById(id); }

function pgStatus(msg, kind) {
  const el = pgEl("pgStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.className = "chk-status" + (kind ? " " + kind : "");
}

function pgCollect() {
  return {
    html: (pgEl("pgHtml") || {}).value || "",
    css: (pgEl("pgCss") || {}).value || "",
    js: (pgEl("pgJs") || {}).value || "",
  };
}

// Keeps user code from closing the tags we inject it into.
function pgEscapeClose(text, tag) {
  return String(text || "").replace(new RegExp("</" + tag, "gi"), "<\\/" + tag);
}

function pgBuildDoc(code) {
  const css = pgEscapeClose(code.css, "style");
  const js = pgEscapeClose(code.js, "script");
  const html = code.html || "";
  const styleTag = "<style>" + css + "</style>";
  const scriptTag = "<script>" + js + "</script>";

  // The visitor pasted a complete HTML document: inject into it instead of
  // wrapping it in a second <html>.
  if (/<html[\s>]/i.test(html)) {
    let doc = html;
    const headClose = doc.search(/<\/head>/i);
    if (headClose !== -1) {
      doc = doc.slice(0, headClose) + styleTag + doc.slice(headClose);
    } else {
      const htmlOpen = doc.search(/<html[^>]*>/i);
      if (htmlOpen !== -1) {
        const tagEnd = doc.indexOf(">", htmlOpen) + 1;
        doc = doc.slice(0, tagEnd) + "<head>" + styleTag + "</head>" + doc.slice(tagEnd);
      } else {
        doc = styleTag + doc;
      }
    }
    const bodyClose = doc.search(/<\/body>/i);
    if (bodyClose !== -1) doc = doc.slice(0, bodyClose) + scriptTag + doc.slice(bodyClose);
    else doc += scriptTag;
    return doc;
  }

  return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    styleTag + "</head><body>" + html + scriptTag + "</body></html>";
}

function pgRun() {
  const frame = pgEl("pgFrame");
  if (!frame) return;
  try {
    frame.srcdoc = pgBuildDoc(pgCollect());
    pgStatus("✓ Preview updated", "ok");
  } catch (e) {
    pgStatus("✗ Build failed", "err");
  }
}

function pgRunSoon() {
  clearTimeout(pgRunTimer);
  pgRunTimer = setTimeout(pgRun, 600);
}

// ---- html2canvas (lazy, only when an image is actually needed) ----
function pgLoadH2C() {
  return new Promise((resolve, reject) => {
    if (window.html2canvas) { resolve(window.html2canvas); return; }
    const existing = document.getElementById("pgH2C");
    if (existing) {
      existing.addEventListener("load", () => (window.html2canvas ? resolve(window.html2canvas) : reject(new Error("missing"))));
      existing.addEventListener("error", () => reject(new Error("load failed")));
      return;
    }
    const s = document.createElement("script");
    s.id = "pgH2C";
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
    s.onload = () => (window.html2canvas ? resolve(window.html2canvas) : reject(new Error("missing")));
    s.onerror = () => reject(new Error("load failed"));
    document.head.appendChild(s);
  });
}

async function pgCaptureH2C(scale) {
  const h2c = await pgLoadH2C();
  const frame = pgEl("pgFrame");
  const doc = frame && frame.contentDocument;
  if (!doc || !doc.body) throw new Error("preview not ready");
  const width = Math.max(frame.clientWidth || 0, 320);
  const visible = Math.max(frame.clientHeight || 0, 240);
  const contentTop = (doc.body.scrollHeight || visible);
  const height = Math.min(Math.max(visible, contentTop), 4000);
  return h2c(doc.body, {
    backgroundColor: "#ffffff",
    scale: scale || 1,
    useCORS: true,
    allowTaint: false,
    logging: false,
    width: width,
    height: height,
    windowWidth: width,
    windowHeight: visible,
  });
}

// Fallback rasteriser: serialise the live preview into an SVG <foreignObject>.
// Works without any library (plain HTML/CSS); external images may be skipped.
async function pgCaptureSvg(scale) {
  const frame = pgEl("pgFrame");
  const doc = frame && frame.contentDocument;
  if (!doc || !doc.body) throw new Error("preview not ready");
  const w = Math.max(frame.clientWidth || 320, 320);
  const h = Math.min(Math.max(frame.clientHeight || 240, doc.body.scrollHeight || 0), 4000);
  const css = Array.from(doc.querySelectorAll("style")).map((s) => s.textContent || "").join("\n");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' +
    '<foreignObject x="0" y="0" width="100%" height="100%">' +
    '<div xmlns="http://www.w3.org/1999/xhtml" style="width:' + w + "px;min-height:" + h + 'px;background:#fff">' +
    "<style>" + css.replace(/<\/style/gi, "<\\/style") + "</style>" +
    doc.body.innerHTML +
    "</div></foreignObject></svg>";
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("svg render failed"));
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * (scale || 1));
  canvas.height = Math.round(h * (scale || 1));
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Prefer html2canvas (handles images/fonts), fall back to the SVG route.
async function pgCaptureAny(scale) {
  try {
    return await pgCaptureH2C(scale);
  } catch (e) {
    return await pgCaptureSvg(scale);
  }
}

async function pgSavePng() {
  pgStatus("Creating image…");
  try {
    const canvas = await pgCaptureAny(2);
    const base = ((pgEl("pgName") || {}).value || "design").trim().replace(/[^\w\-]+/g, "-") || "design";
    const a = document.createElement("a");
    a.download = base + ".png";
    a.href = canvas.toDataURL("image/png");
    a.click();
    pgStatus("✓ Downloading PNG", "ok");
  } catch (e) {
    pgStatus("✗ Could not create the image", "err");
  }
}

function pgDownloadHtml() {
  try {
    const doc = pgBuildDoc(pgCollect());
    const base = ((pgEl("pgName") || {}).value || "design").trim().replace(/[^\w\-]+/g, "-") || "design";
    const blob = new Blob([doc], { type: "text/html" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = base + ".html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    pgStatus("✓ Downloading HTML", "ok");
  } catch (e) {
    pgStatus("✗ Download failed", "err");
  }
}

// ---- projects ----
function pgLoadStore() {
  try {
    const v = JSON.parse(localStorage.getItem(PG_STORE_KEY) || "[]");
    return Array.isArray(v) ? v.filter((p) => p && p.id) : [];
  } catch { return []; }
}
function pgSaveStore(list) {
  try { localStorage.setItem(PG_STORE_KEY, JSON.stringify(list)); return true; }
  catch { return false; }
}

function pgSaveProject() {
  const code = pgCollect();
  if (!code.html.trim() && !code.css.trim() && !code.js.trim()) { pgStatus("Write something first", "err"); return; }
  const name = (((pgEl("pgName") || {}).value || "").trim()) || ("Project " + new Date().toLocaleString());
  const projects = pgLoadStore();
  const now = Date.now();
  let record;
  if (pgCurrentId) {
    const idx = projects.findIndex((p) => p.id === pgCurrentId);
    if (idx >= 0) {
      projects[idx] = Object.assign({}, projects[idx], code, { name: name, updated: now });
      record = projects[idx];
    }
  }
  if (!record) {
    pgCurrentId = "pg_" + now + "_" + Math.random().toString(36).slice(2, 7);
    record = Object.assign({ id: pgCurrentId, name: name, updated: now }, code);
    projects.unshift(record);
  }
  if (!pgSaveStore(projects)) { pgStatus("✗ Storage is full", "err"); return; }
  pgStatus("✓ Project saved", "ok");
  const count = pgEl("pgProjectCount");
  if (count) count.textContent = projects.length;
  pgRenderProjects(false);
  pgCaptureThumb(record.id); // thumbnail is a bonus — never blocks the save
}

async function pgCaptureThumb(id) {
  try {
    const canvas = await pgCaptureAny(1);
    const scale = Math.min(1, 320 / canvas.width);
    const thumb = document.createElement("canvas");
    thumb.width = Math.max(1, Math.round(canvas.width * scale));
    thumb.height = Math.max(1, Math.round(canvas.height * scale));
    thumb.getContext("2d").drawImage(canvas, 0, 0, thumb.width, thumb.height);
    const data = thumb.toDataURL("image/jpeg", 0.7);
    const projects = pgLoadStore();
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    p.thumb = data;
    if (pgSaveStore(projects)) pgRenderProjects(false);
  } catch (e) { /* optional */ }
}

function pgLoadProject(id) {
  const p = pgLoadStore().find((x) => x.id === id);
  if (!p) return;
  pgCurrentId = p.id;
  if (pgEl("pgName")) pgEl("pgName").value = p.name || "";
  if (pgEl("pgHtml")) pgEl("pgHtml").value = p.html || "";
  if (pgEl("pgCss")) pgEl("pgCss").value = p.css || "";
  if (pgEl("pgJs")) pgEl("pgJs").value = p.js || "";
  pgRun();
  pgStatus("✓ Loaded", "ok");
  const wrap = pgEl("pgProjects");
  if (wrap) wrap.classList.add("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function pgDeleteProject(id) {
  const projects = pgLoadStore().filter((x) => x.id !== id);
  pgSaveStore(projects);
  if (pgCurrentId === id) pgCurrentId = null;
  pgRenderProjects(false);
  const count = pgEl("pgProjectCount");
  if (count) count.textContent = projects.length;
  pgStatus("Project deleted", "ok");
}

function pgNewProject() {
  pgCurrentId = null;
  if (pgEl("pgName")) pgEl("pgName").value = "";
  pgFillStarter();
  pgRun();
  pgStatus("New project", "ok");
}

function pgRenderProjects(show) {
  const grid = pgEl("pgProjectGrid");
  const wrap = pgEl("pgProjects");
  if (!grid || !wrap) return;
  const projects = pgLoadStore();
  const count = pgEl("pgProjectCount");
  if (count) count.textContent = projects.length;
  const empty = pgEl("pgProjectsEmpty");
  if (empty) empty.textContent = projects.length ? "" : "No projects saved yet";
  grid.innerHTML = "";
  projects.forEach((p) => {
    const card = document.createElement("div");
    card.className = "pg-project";
    const thumb = p.thumb
      ? '<img src="' + p.thumb + '" alt="">'
      : '<span class="pg-ph">' + adminEsc(p.name || "Untitled") + "</span>";
    card.innerHTML =
      '<div class="pg-project-thumb">' + thumb + "</div>" +
      '<div class="pg-project-meta">' +
        '<div class="pg-project-name" title="' + adminEsc(p.name) + '">' + adminEsc(p.name) + "</div>" +
        '<div class="pg-project-date">' + new Date(p.updated || Date.now()).toLocaleString() + "</div>" +
      "</div>" +
      '<div class="pg-project-actions">' +
        '<button class="pg-project-btn load" type="button" data-act="load" data-id="' + adminEsc(p.id) + '">Load</button>' +
        '<button class="pg-project-btn del" type="button" data-act="del" data-id="' + adminEsc(p.id) + '">Delete</button>' +
      "</div>";
    grid.appendChild(card);
  });
  grid.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.act === "load") pgLoadProject(btn.dataset.id);
      else pgDeleteProject(btn.dataset.id);
    });
  });
  if (show) wrap.classList.remove("hidden");
}

function pgFillStarter() {
  if (pgEl("pgHtml")) pgEl("pgHtml").value = PG_STARTER.html;
  if (pgEl("pgCss")) pgEl("pgCss").value = PG_STARTER.css;
  if (pgEl("pgJs")) pgEl("pgJs").value = PG_STARTER.js;
}

function pgSelectTab(lang) {
  $$("#pgTabs .pg-tab").forEach((t) => t.classList.toggle("active", t.dataset.lang === lang));
  [["html", "pgHtml"], ["css", "pgCss"], ["js", "pgJs"]].forEach((pair) => {
    const el = pgEl(pair[1]);
    if (el) el.classList.toggle("hidden", pair[0] !== lang);
  });
}

// ---- open / close ----
function openPlayground() {
  try {
    if (document.body.classList.contains("pg-mode")) return; // already open
    const section = pgEl("playgroundPage");
    if (!section) { console.warn("[playground] #playgroundPage is missing from the page"); return; }
    document.body.classList.remove("tools-mode");
    document.body.classList.add("pg-mode");
    const toolsBtn = pgEl("toolsBtn");
    if (toolsBtn) { toolsBtn.classList.remove("active"); toolsBtn.setAttribute("aria-pressed", "false"); }
    if (pgEl("pgHtml") && !pgEl("pgHtml").value.trim()) pgFillStarter();
    pgRun();
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
    console.log("[playground] opened");
  } catch (e) {
    console.error("[playground] open failed:", e);
    toast("Could not open Playground");
  }
}

function closePlayground() {
  document.body.classList.remove("pg-mode");
  openToolsPage();
}

function setupPlayground() {
  if (!pgEl("playgroundPage")) { console.warn("[playground] section missing — old index.html?"); return; }
  console.log("[playground] ready");
  if (pgEl("openPgBtn")) pgEl("openPgBtn").addEventListener("click", openPlayground);
  if (pgEl("pgBackBtn")) pgEl("pgBackBtn").addEventListener("click", closePlayground);
  if (pgEl("pgRunBtn")) pgEl("pgRunBtn").addEventListener("click", pgRun);
  if (pgEl("pgSaveBtn")) pgEl("pgSaveBtn").addEventListener("click", pgSaveProject);
  if (pgEl("pgNewBtn")) pgEl("pgNewBtn").addEventListener("click", pgNewProject);
  if (pgEl("pgPngBtn")) pgEl("pgPngBtn").addEventListener("click", pgSavePng);
  if (pgEl("pgHtmlBtn")) pgEl("pgHtmlBtn").addEventListener("click", pgDownloadHtml);
  if (pgEl("pgProjectsBtn")) {
    pgEl("pgProjectsBtn").addEventListener("click", () => {
      pgRenderProjects(false);
      const wrap = pgEl("pgProjects");
      if (wrap) wrap.classList.toggle("hidden");
    });
  }

  $$("#pgTabs .pg-tab").forEach((tab) => {
    tab.addEventListener("click", () => pgSelectTab(tab.dataset.lang));
  });

  ["pgHtml", "pgCss", "pgJs"].forEach((id) => {
    const el = pgEl(id);
    if (!el) return;
    el.addEventListener("input", pgRunSoon);
    el.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); pgRun(); return; }
      if (e.key === "Tab") {
        e.preventDefault();
        const start = el.selectionStart, end = el.selectionEnd;
        el.value = el.value.slice(0, start) + "  " + el.value.slice(end);
        el.selectionStart = el.selectionEnd = start + 2;
      }
    });
  });

  if (pgEl("pgHtml") && !pgEl("pgHtml").value.trim()) pgFillStarter();
  pgRenderProjects(false);
  const count = pgEl("pgProjectCount");
  if (count) count.textContent = pgLoadStore().length;
  pgRun();
}

// ---------- INIT ----------
async function init() {
  try { setupThemeToggle(); } catch (e) { console.error("Theme toggle failed to start:", e); }
  try { setupAccount(); } catch (e) { console.error("Account setup failed to start:", e); }
  try { setupToolsPage(); } catch (e) { console.error("Tools page failed to start:", e); } // never let Tools block the main site
  try { renderSiteBanners(); } catch (e) { console.warn("Banner render failed:", e); }
  try { setupToolsExtras(); } catch (e) { console.error("Tools extras failed to start:", e); }
  try { setupPlayground(); } catch (e) { console.error("Playground failed to start:", e); }
  try { setupRouter(); } catch (e) { console.error("Router failed to start:", e); }
  setupHomeButton();
  setupSearch();
  setupHelpDrawer();
  setupServerFilterMenu();
  setupOffChannelToggle();
  try { setupChipToggle(); } catch (e) { console.error("Category toggle failed to start:", e); }
  setupChipScrollIndicator();
  setupPaneHeightSync();
  setupPlayerControls();
  startBSTClockEngine();
  initVisitorCounter();

  setSplashProgress(20, "Loading playlist…");

  // Apply the cached admin config before anything is built, even when the
  // playlist cache is cold. It controls pinned channels and categories, and
  // must not depend on the network fetch finishing first.
  const earlyAdminConfig = getFreshCachedAdminConfig();
  if (earlyAdminConfig) {
    try { applyAdminConfigData(earlyAdminConfig); } catch {}
  }

  // Stale-while-revalidate: if every source has a recent cached copy (from a
  // visit within the last 20 minutes), paint the whole grid from that cache
  // immediately — no network wait at all — and hide the splash right away.
  // The real network fetch below still runs (or continues) in the
  // background and quietly refreshes everything once it lands.
  let paintedFromCache = false;
  const cachedPlaylists = getFreshCachedPlaylists();
  if (cachedPlaylists.length === SOURCE_NAMES.length) {
    try {
      const cachedAdminConfig = getFreshCachedAdminConfig();
      if (cachedAdminConfig) applyAdminConfigData(cachedAdminConfig);

      CHANNELS = mergeAllChannels(withCustomSource(cachedPlaylists)).filter((c) => !ADMIN_HIDDEN_SLUGS.includes(slugify(c.name)));
      applyOverridesToChannels();
      if (CHANNELS.length) {
        buildGroups();
        renderServerFilterMenu();
        renderChipBar();
        applyFilters();
        renderLiveEventsRow();
        renderUpdatesTicker();
        setSplashProgress(100, "");
        setTimeout(hideSplash, 120);
        paintedFromCache = true;
      }
    } catch {
      paintedFromCache = false;
    }
  }

  try {
    // Admin config is a nice-to-have (pins/categories), so cap how long the
    // first paint is allowed to wait for it instead of blocking behind every
    // slow CORS proxy. fetchPlaylist already returns partial results on its
    // own deadline.
    const [results] = await Promise.all([
      fetchPlaylist(),
      withTimeout(fetchAdminConfig(), 7000),
    ]);
    setSplashProgress(65, "Organizing channels…");
    CHANNELS = mergeAllChannels(withCustomSource(results)).filter((c) => !ADMIN_HIDDEN_SLUGS.includes(slugify(c.name)));
    applyOverridesToChannels();
    if (!CHANNELS.length) throw new Error("empty");

    buildGroups();
    renderServerFilterMenu();
    renderChipBar();
    applyFilters();
    renderLiveEventsRow();
    renderUpdatesTicker();

    setSplashProgress(100, "");
    if (!paintedFromCache) setTimeout(hideSplash, 350);
  } catch (e) {
    if (!paintedFromCache) {
      setSplashProgress(100, "Loading failed — retrying");
      setTimeout(() => location.reload(), 2500);
    }
    // Already showing a good cached copy of the site — a failed background
    // refresh shouldn't force a reload loop on top of a working page.
  }
}

// ---------- Theme (dark / light) ----------
// The saved choice is applied by a tiny inline script in <head> before first paint;
// this only wires the toggle button and keeps other open tabs in sync.
const LS_THEME = "shamim_theme";
let _themeWired = false;
function currentTheme() { return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark"; }
function applyTheme(theme, persist) {
  const t = theme === "light" ? "light" : "dark";
  if (t === "light") document.documentElement.setAttribute("data-theme", "light");
  else document.documentElement.removeAttribute("data-theme");
  const b = document.getElementById("themeBtn");
  if (b) { b.setAttribute("aria-pressed", String(t === "light")); b.title = t === "light" ? "Switch to dark theme" : "Switch to light theme"; }
  if (persist) { try { localStorage.setItem(LS_THEME, t); } catch {} }
}
function setupThemeToggle() {
  if (_themeWired) return;
  _themeWired = true;
  applyTheme(currentTheme(), false); // sync button state with what the head script applied
  const b = document.getElementById("themeBtn");
  if (b) b.addEventListener("click", () => applyTheme(currentTheme() === "light" ? "dark" : "light", true));
  window.addEventListener("storage", (e) => { if (e.key === LS_THEME) applyTheme(e.newValue === "light" ? "light" : "dark", false); });
}

// =====================================================================
// TOOLS — My Saved Playlists + M3U Checker
// Ported from the old Blogger site's Tools tab. Everything here is
// self-contained: setupToolsPage() is called inside try/catch from init(),
// so an error in this block can never stop the main site from loading.
// =====================================================================
const LS_SAVED_PLAYLISTS = "iptv_saved_playlists";
const LS_CUSTOM_CHANNELS = "shamim_custom_channels_v1";
const CHECK_TIMEOUT_MS = 14000;   // per-channel verdict deadline (proxied segments need longer)
const CHECK_CONCURRENCY = 10;     // channels tested at the same time

let checkerChannels = [];         // [{ id, name, url, logo, group, status, selected }]
let checkerFilter = "all";        // all | working | blocked | dead
let checkerRun = 0;               // bumped on every new load/clear so stale async results are ignored
let checkerSeq = 0;               // unique row ids

// In-Tools preview player state. Kept separate from the main player so a user
// can test a stream without leaving the Tools page.
let chkHlsInstance = null;
let chkMpegtsInstance = null;
let chkDashInstance = null;
let chkStallTimer = null;
let chkMuted = true;
let chkVolume = 0.8;

const escHtml = (v) =>
  String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Custom channels (saved from the checker, merged into the site) ----------
function loadCustomChannels() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_CUSTOM_CHANNELS) || "[]");
    return Array.isArray(v) ? v.filter((c) => c && c.name && c.url) : [];
  } catch { return []; }
}
function hasCustomChannels() { return loadCustomChannels().length > 0; }
function allSourceNames() { return hasCustomChannels() ? ["Custom", ...SOURCE_NAMES] : SOURCE_NAMES; }

const m3uAttr = (v) => String(v == null ? "" : v).replace(/"/g, "'").replace(/[\r\n]+/g, " ").trim();
const m3uText = (v) => String(v == null ? "" : v).replace(/[\r\n]+/g, " ").trim();

// Builds playlist text with REAL newline characters. (The old Blogger tool wrote
// the two characters "\" + "n" between #EXTINF and the URL, which produced
// playlists — like skytop — with every entry jammed onto one line.)
function channelsToM3U(list) {
  const out = ["#EXTM3U"];
  list.forEach((c) => {
    out.push(`#EXTINF:-1 tvg-logo="${m3uAttr(c.logo)}" group-title="${m3uAttr(c.group)}",${m3uText(c.name)}`);
    const meta = dashMetaFor(c.url);
    if (meta && meta.manifestType) out.push(`#KODIPROP:inputstream.adaptive.manifest_type=${meta.manifestType}`);
    if (meta && meta.licenseType) out.push(`#KODIPROP:inputstream.adaptive.license_type=${meta.licenseType}`);
    if (meta && meta.licenseKey) out.push(`#KODIPROP:inputstream.adaptive.license_key=${meta.licenseKey}`);
    out.push(c.url);
  });
  return out.join("\n") + "\n";
}

// Saved Custom channels join the normal merge as one more source, listed
// first so the URLs the user hand-picked as "working" become Server 1.
function withCustomSource(results) {
  const list = loadCustomChannels();
  // Append the built-in extras to the SHIPTV source so they behave like any
  // playlist channel (same badges, probing, pinning and category rules).
  let hasShiptv = false;
  const merged = results.map((r) => {
    if (r.source !== "SHIPTV") return { source: r.source, text: r.text };
    hasShiptv = true;
    return { source: r.source, text: (r.text || "") + "\n" + BUILTIN_EXTRA_CHANNELS_M3U };
  });
  if (!hasShiptv) {
    merged.push({ source: "SHIPTV", text: "#EXTM3U\n" + BUILTIN_EXTRA_CHANNELS_M3U });
  }
  if (!list.length) return merged;
  return [{ source: "Custom", text: channelsToM3U(list) }, ...merged];
}

// ---------- small helpers ----------
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy"); ta.remove();
    return ok;
  } catch { return false; }
}

// Reads a remote text file the same way the playlists are loaded: direct and
// CORS proxies race in parallel. As soon as one wins, every losing request is
// aborted — previously Promise.any left all four slow public proxies running
// in the background, competing for connections with the images and the player.
async function toolsFetchText(url) {
  const controllers = [];
  const attempts = CORS_PROXIES.map((wrap) => {
    const controller = new AbortController();
    controllers.push(controller);
    const timer = setTimeout(() => controller.abort(), 8000);
    return fetch(wrap(url), { cache: "no-store", signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error("bad status " + res.status);
        return res.text();
      })
      .finally(() => clearTimeout(timer));
  });
  try {
    const text = await Promise.any(attempts);
    controllers.forEach((c) => { try { c.abort(); } catch {} });
    return text;
  } catch (e) {
    throw e;
  }
}

function nameFromUrl(u) {
  try {
    const x = new URL(u);
    const last = x.pathname.split("/").filter(Boolean).pop() || x.hostname;
    return decodeURIComponent(last).replace(/\.(m3u8?|mpd|ts|mp4)$/i, "") || u;
  } catch { return u; }
}
const isHttpUrl = (u) => /^https?:\/\/\S+$/i.test(u);

// M3U text -> [{ name, url, logo, group }]. Reuses the site's own parser, so
// quirks it already handles (literal "\n" files, commas inside logo URLs…) work here too.
function parseToCheckerChannels(text, defaultGroup) {
  const out = [];
  parseSingleSourceRaw(text).forEach((e) => {
    (e.sources || []).forEach((url) => out.push({ name: e.name, url, logo: e.logo || "", group: e.group || defaultGroup || "" }));
  });
  return out;
}
function urlsToCheckerChannels(urls, group) {
  return urls.map((url) => ({ name: nameFromUrl(url), url, logo: "", group }));
}

// ---------- page open / close ----------
function openToolsPage() {
  document.body.classList.remove("pg-mode");
  document.body.classList.add("tools-mode");
  const b = $("#toolsBtn"); if (b) { b.classList.add("active"); b.setAttribute("aria-pressed", "true"); }
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function closeToolsPage() {
  if (!document.body.classList.contains("tools-mode")) return;
  document.body.classList.remove("tools-mode");
  const adminVideo = $("#adminVideoNode");
  if (adminVideo && !adminVideo.paused) { adminVideo.pause(); try { adminSyncPlayIcon(); } catch {} }
  stopCheckerPlayer(false);
  const b = $("#toolsBtn"); if (b) { b.classList.remove("active"); b.setAttribute("aria-pressed", "false"); }
  requestAnimationFrame(() => { try { syncPaneHeights(); } catch {} }); // player pane was hidden — re-measure
}
function toggleToolsPage() {
  document.body.classList.contains("tools-mode") ? closeToolsPage() : openToolsPage();
}

// ---------- My Saved Playlists ----------
function loadSavedPlaylists() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_SAVED_PLAYLISTS) || "[]");
    return Array.isArray(v) ? v.filter((p) => p && p.url) : [];
  } catch { return []; }
}
function saveSavedPlaylists(list) {
  try { localStorage.setItem(LS_SAVED_PLAYLISTS, JSON.stringify(list)); return true; } catch { return false; }
}
function renderSavedPlaylists() {
  const box = $("#plStoreList"); if (!box) return;
  const list = loadSavedPlaylists();
  if (!list.length) { box.innerHTML = `<div class="pl-store-empty">No playlists saved yet</div>`; return; }
  box.innerHTML = list.map((p, i) => `
    <div class="pl-store-item" data-i="${i}">
      <div class="pl-store-info">
        <div class="pl-store-name">${escHtml(p.name || nameFromUrl(p.url))}</div>
        <div class="pl-store-link" title="${escHtml(p.url)}">${escHtml(p.url)}</div>
      </div>
      <button class="pl-store-btn load" data-act="load" type="button"><i class="fa-solid fa-play"></i> Load</button>
      <button class="pl-store-btn del" data-act="del" type="button"><i class="fa-solid fa-trash-can"></i></button>
    </div>`).join("");
}
function addSavedPlaylist() {
  const nameEl = $("#plStoreName"), urlEl = $("#plStoreUrl");
  const url = (urlEl.value || "").trim();
  const name = (nameEl.value || "").trim() || nameFromUrl(url);
  if (!isHttpUrl(url)) return toast("Enter a valid playlist URL (http/https)");
  const list = loadSavedPlaylists();
  const existing = list.find((p) => p.url === url);
  if (existing) existing.name = name; else list.push({ name, url });
  if (!saveSavedPlaylists(list)) return toast("Could not save (storage full?)");
  nameEl.value = ""; urlEl.value = "";
  renderSavedPlaylists();
  toast(existing ? "Playlist updated" : "Playlist saved");
}

// ---------- Checker: loading channels into the list ----------
function setChkStatus(msg, kind) {
  const el = $("#chkStatus"); if (!el) return;
  el.textContent = msg || "";
  el.className = "chk-status" + (kind ? " " + kind : "");
}

function setCheckerChannels(list, msg) {
  checkerRun++;
  checkerChannels = list.map((c) => ({ id: ++checkerSeq, name: c.name, url: c.url, logo: c.logo || "", group: c.group || "", status: "checking", selected: false }));
  checkerFilter = "all";
  checkerSearch = "";
  renderCheckerResults();
  if (msg) setChkStatus(msg, "ok");
  startCheckerQueue();
}

function clearChecker() {
  checkerRun++;            // stop anything still running
  checkerChannels = [];
  renderCheckerResults();
  setChkStatus("");
}

async function loadPlaylistFromUrl(url, label) {
  setChkStatus("⏳ Loading…");
  try {
    const text = await toolsFetchText(url);
    if (looksLikeDashManifest(text) || /\.mpd(?:[?#]|$)/i.test(url)) {
      return checkerPlayUrl(url, nameFromUrl(url));
    }
    const list = parseToCheckerChannels(text, "");
    if (!list.length) return setChkStatus("⚠ No channels found at this link", "err");
    setCheckerChannels(list, `✓ ${list.length} channels loaded${label ? " — " + label : ""} — Checking status…`);
  } catch {
    setChkStatus("✗ Could not load the link (offline or blocked)", "err");
  }
}

const looksLikeHlsManifest = (t) => /#EXT-X-(TARGETDURATION|STREAM-INF|MEDIA-SEQUENCE|VERSION)/.test(t);
const looksLikeDashManifest = (t) => /<MPD\b[\s\S]*?<Period\b/i.test(t || "");
const looksLikeDirectStream = (u) => isTsStream(u) || /\.(mpd|mp4|mkv|flv|aac|mp3)(\?|#|$)/i.test(u);

function chkVideoEl() { return $("#chkVideo"); }

function chkSetPlayerState(message, playing) {
  const el = $("#chkPlayerStatus");
  if (el) el.textContent = message || "";
  const frame = $("#chkPlayerFrame");
  if (frame) frame.classList.toggle("has-stream", !!playing);
  chkSyncPlayIcon();
}

function chkSyncPlayIcon() {
  const v = chkVideoEl();
  const icon = $("#chkMiniPlayIcon");
  if (!v || !icon) return;
  icon.className = v.paused ? "fa-solid fa-play" : "fa-solid fa-pause";
}

function chkSyncMuteIcon() {
  const v = chkVideoEl();
  const icon = $("#chkMiniMuteIcon");
  if (!v || !icon) return;
  const muted = v.muted || v.volume === 0;
  icon.className = muted ? "fa-solid fa-volume-xmark" : "fa-solid fa-volume-high";
}

function stopCheckerPlayer(resetMeta) {
  clearTimeout(chkStallTimer);
  chkStallTimer = null;
  try { if (chkHlsInstance) chkHlsInstance.destroy(); } catch {}
  try { if (chkMpegtsInstance) chkMpegtsInstance.destroy(); } catch {}
  try { if (chkDashInstance) chkDashInstance.destroy(); } catch {}
  chkHlsInstance = null;
  chkMpegtsInstance = null;
  chkDashInstance = null;
  const v = chkVideoEl();
  if (v) {
    try { v.pause(); v.removeAttribute("src"); v.load(); } catch {}
  }
  $("#chkLoader")?.classList.remove("active");
  if (resetMeta) {
    const title = $("#chkPlayerTitle");
    if (title) title.textContent = "No stream playing";
    chkSetPlayerState("Paste an M3U/M3U8 link and press Play", false);
  }
}

// Plays a single stream in the Tools card itself — no navigation away from the
// checker, so a link can be checked and watched in the same place.
function checkerPlayUrl(rawUrl, label) {
  const url = playbackUrl(rawUrl);
  const v = chkVideoEl();
  if (!v) { setChkStatus("✗ Player unavailable", "err"); return; }
  stopCheckerPlayer(false);
  const title = $("#chkPlayerTitle");
  if (title) title.textContent = label || nameFromUrl(rawUrl);
  chkSetPlayerState("Loading stream…", true);
  $("#chkLoader")?.classList.add("active");
  setChkStatus("⏳ Stream loaded in player — checking playback…", "ok");

  v.volume = chkVolume;
  v.muted = chkMuted;

  const markPlaying = () => {
    clearTimeout(chkStallTimer);
    $("#chkLoader")?.classList.remove("active");
    chkSetPlayerState("Playing", true);
    setChkStatus("✓ Stream is playing", "ok");
  };
  const tryNative = () => {
    try {
      v.src = url;
      v.volume = chkVolume;
      v.muted = chkMuted;
      v.play().catch(() => {});
    } catch { chkSetPlayerState("Could not open this stream", false); }
  };
  const tryMpegts = () => {
    if (typeof mpegts === "undefined" || !mpegts.isSupported()) { tryNative(); return; }
    chkMpegtsInstance = mpegts.createPlayer({
      type: "mpegts", url, isLive: true, enableWorker: true, cors: true,
      withCredentials: false, liveBufferLatencyChasing: true,
    });
    chkMpegtsInstance.attachMediaElement(v);
    chkMpegtsInstance.on(mpegts.Events.MEDIA_INFO, markPlaying);
    chkMpegtsInstance.on(mpegts.Events.ERROR, () => {
      try { chkMpegtsInstance.destroy(); } catch {}
      chkMpegtsInstance = null;
      tryNative();
    });
    chkMpegtsInstance.load();
    chkMpegtsInstance.play().catch(() => {});
  };
  const tryHls = () => {
    if (!(window.Hls && Hls.isSupported())) { tryNative(); return; }
    chkHlsInstance = new Hls({
      maxBufferLength: 10, maxMaxBufferLength: 30, maxBufferSize: 30 * 1000 * 1000,
      enableWorker: true, lowLatencyMode: true, startLevel: -1,
      manifestLoadingTimeOut: 10000, manifestLoadingMaxRetry: 2,
      levelLoadingTimeOut: 8000, fragLoadingTimeOut: 10000,
      xhrSetup: (xhr) => { xhr.withCredentials = false; },
    });
    chkHlsInstance.loadSource(url);
    chkHlsInstance.attachMedia(v);
    chkHlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
      chkSetPlayerState("Playing", true);
      setChkStatus("✓ Stream is playing", "ok");
      v.play().catch(() => {});
    });
    chkHlsInstance.on(Hls.Events.ERROR, (evt, data) => {
      if (!data || !data.fatal) return;
      try { chkHlsInstance.destroy(); } catch {}
      chkHlsInstance = null;
      tryNative();
    });
  };

  const tryDash = () => {
    chkDashInstance = dashAttach(v, rawUrl, {
      autoPlay: true,
      onPlaying: markPlaying,
      onError: () => {
        if (chkDashInstance) { try { chkDashInstance.destroy(); } catch {} chkDashInstance = null; }
        if (v.readyState < 2) tryNative();
      },
    });
  };

  if (isDashUrl(realUrl(rawUrl))) tryDash();
  else if (isTsStream(url)) tryMpegts();
  else tryHls();

  chkStallTimer = setTimeout(() => {
    if (v.readyState >= 2 && !v.paused) return;
    $("#chkLoader")?.classList.remove("active");
    chkSetPlayerState("Stream did not respond — link may be dead or blocked", false);
    setChkStatus("✗ Dead / unreachable stream", "err");
  }, 14000);
}

async function chkPlay() {
  const url = ($("#chkSingleUrl").value || "").trim();
  if (!isHttpUrl(url)) return setChkStatus("✗ Enter a valid URL", "err");
  if (looksLikeDirectStream(url)) return checkerPlayUrl(url, nameFromUrl(url));
  setChkStatus("⏳ Checking…");
  let text = "";
  try { text = await toolsFetchText(url); }
  catch {
    // can't read it (CORS etc.) — a .m3u8 link is most likely a stream, so play it here
    if (/\.(?:m3u8|mpd)(?:\?|#|$)/i.test(url)) return checkerPlayUrl(url, nameFromUrl(url));
    return setChkStatus("✗ Could not load the link (offline or blocked)", "err");
  }
  if (looksLikeHlsManifest(text) || looksLikeDashManifest(text) || /\.mpd(?:[?#]|$)/i.test(url)) {
    return checkerPlayUrl(url, nameFromUrl(url));
  }
  const list = parseToCheckerChannels(text, "");
  if (!list.length) return setChkStatus("⚠ No channels found at this link", "err");
  setCheckerChannels(list, `✓ ${list.length} channels loaded — Checking status…`);
}

async function chkCheck() {
  const url = ($("#chkSingleUrl").value || "").trim();
  if (!isHttpUrl(url)) return setChkStatus("✗ Enter a valid URL", "err");
  if (looksLikeDirectStream(url)) {
    setChkStatus("⏳ Testing stream…");
    return checkStreamStatus(url, (st) => setChkStatus(
      st === "working" ? "✓ Working stream" : st === "blocked" ? "⛔ Blocked (403/451)" : "✗ Dead / unreachable",
      st === "working" ? "ok" : "err"));
  }
  setChkStatus("⏳ Checking…");
  try {
    const text = await toolsFetchText(url);
    if (looksLikeHlsManifest(text)) return setChkStatus("✓ Valid HLS stream", "ok");
    if (looksLikeDashManifest(text) || /\.mpd(?:[?#]|$)/i.test(url)) {
      return setChkStatus("✓ Valid DASH manifest — press Play to verify", "ok");
    }
    const n = (text.match(/#EXTINF/g) || []).length;
    n ? setChkStatus(`✓ Valid M3U — ${n} channels found`, "ok") : setChkStatus("✗ Not a valid playlist", "err");
  } catch { setChkStatus("✗ Invalid or unreachable URL", "err"); }
}

function handleCheckerFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const list = parseToCheckerChannels(String(reader.result || ""), "");
    if (!list.length) return setChkStatus("⚠ No channels found in the file", "err");
    setCheckerChannels(list, `✓ ${list.length} channels loaded — ${file.name} — Checking status…`);
  };
  reader.onerror = () => setChkStatus("✗ Could not read the file", "err");
  reader.readAsText(file);
}

async function chkBulkRun() {
  const raw = ($("#chkBulk").value || "").trim();
  if (!raw) return setChkStatus("⚠ Paste something first", "err");

  // 1) pasted M3U text
  if (/#EXTM3U|#EXTINF/.test(raw)) {
    const list = parseToCheckerChannels(raw, "");
    if (list.length) return setCheckerChannels(list, `✓ ${list.length} channels loaded — Checking status…`);
  }
  // 2) pasted HTML -> pull out stream/playlist links
  if (/<\/?[a-z][\s\S]*>/i.test(raw)) {
    const found = [...new Set(raw.match(/https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|m3u|mpd|ts)(?:\?[^\s"'<>\\]*)?/gi) || [])];
    if (found.length) return setCheckerChannels(urlsToCheckerChannels(found, "HTML"), `✓ ${found.length} links found — Checking status…`);
  }
  // 3) one URL per line
  const urls = [...new Set(raw.split(/\r?\n/).map((l) => l.trim()).filter(isHttpUrl))];
  if (!urls.length) return setChkStatus("⚠ No valid M3U or URL found", "err");
  if (urls.length === 1 && !looksLikeDirectStream(urls[0])) return loadPlaylistFromUrl(urls[0], "");
  setCheckerChannels(urlsToCheckerChannels(urls, "Bulk"), `✓ ${urls.length} URLs loaded — Checking status…`);
}

// ---------- Checker: the actual testing ----------
// Verdicts (same rules as the old tool): working = real data/segment arrived;
// blocked = HTTP 403/451; dead = anything else, including no answer in 10s.
function checkStreamStatus(url, done) {
  let finished = false, hls = null, mp = null, dash = null, timer = null;
  // The checker used to test the raw URL, bypassing playbackUrl() entirely.
  // That made every http:// / CORS-blocked stream look dead even though the
  // player could handle it through a proxy.
  const streamUrl = playbackUrl(url);
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto";
  video.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9px;top:-9px;";
  document.body.appendChild(video);

  const finish = (status) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    try { if (hls) { hls.stopLoad(); hls.destroy(); } } catch {}
    try { if (mp) { mp.pause(); mp.unload(); mp.detachMediaElement(); mp.destroy(); } } catch {}
    try { if (dash) dash.destroy(); } catch {}
    try { video.pause(); video.removeAttribute("src"); video.load(); video.remove(); } catch {}
    done(status);
  };
  timer = setTimeout(() => finish("dead"), CHECK_TIMEOUT_MS);

  try {
    if (isTsStream(streamUrl) && typeof mpegts !== "undefined" && mpegts.isSupported()) {
      mp = mpegts.createPlayer({ type: "mpegts", url: streamUrl, isLive: true, cors: true });
      mp.attachMediaElement(video);
      mp.on(mpegts.Events.ERROR, (type, detail, info) => finish(info && info.code === 403 ? "blocked" : "dead"));
      mp.on(mpegts.Events.MEDIA_INFO, () => finish("working"));
      mp.on(mpegts.Events.STATISTICS_INFO, (st) => { if (st && st.speed > 0) finish("working"); });
      video.addEventListener("canplay", () => finish("working"));
      mp.load();
      return;
    }
    if (isDashUrl(realUrl(url))) {
      // Only real playback counts: a DASH manifest can stay reachable long
      // after its keys or segments have stopped working.
      dash = dashAttach(video, url, {
        autoPlay: true,
        onPlaying: () => finish("working"),
        onError: (msg) => finish(/403|451/.test(String(msg || "")) ? "blocked" : "dead"),
      });
      return;
    }
    // Plain video files are not HLS — asking hls.js to parse them always fails.
    if (/\.(mp4|mkv|flv|aac|mp3)(\?|#|$)/i.test(streamUrl)) {
      video.addEventListener("canplay", () => finish("working"));
      video.addEventListener("playing", () => finish("working"));
      video.addEventListener("error", () => finish("dead"));
      video.src = streamUrl; video.load();
      return;
    }
    if (window.Hls && Hls.isSupported()) {
      hls = new Hls({
        manifestLoadingTimeOut: 11000, manifestLoadingMaxRetry: 0,
        levelLoadingTimeOut: 11000, levelLoadingMaxRetry: 0,
        fragLoadingTimeOut: 11000, fragLoadingMaxRetry: 0, debug: false,
      });
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      // a parsed manifest proves nothing (it can stay valid after a token expires) —
      // only an actual media fragment counts as "working"
      hls.on(Hls.Events.FRAG_LOADED, () => finish("working"));
      video.addEventListener("canplay", () => finish("working"));
      video.addEventListener("playing", () => finish("working"));
      hls.on(Hls.Events.ERROR, (evt, data) => {
        if (!data || !data.fatal) return;
        const code = data.response && data.response.code;
        finish(code === 403 || code === 451 ? "blocked" : "dead");
      });
      return;
    }
    // no hls.js support: let the browser try natively
    video.addEventListener("canplay", () => finish("working"));
    video.addEventListener("playing", () => finish("working"));
    video.addEventListener("error", () => finish("dead"));
    video.src = streamUrl; video.load();
  } catch { finish("dead"); }
}

// Runs up to CHECK_CONCURRENCY checks at once (the old tool fired them all at
// once with a 300ms stagger, which hammered the browser on long lists).
function startCheckerQueue() {
  const run = checkerRun;
  let cursor = 0;
  const next = () => {
    if (run !== checkerRun) return;                         // a newer load/clear replaced this list
    while (cursor < checkerChannels.length && checkerChannels[cursor].status !== "checking") cursor++;
    if (cursor >= checkerChannels.length) return;
    const c = checkerChannels[cursor++];
    checkStreamStatus(c.url, (status) => {
      if (run !== checkerRun) return;
      setRowStatus(c, status);
      next();
    });
  };
  for (let i = 0; i < CHECK_CONCURRENCY; i++) next();
}

// ---------- Checker: rendering ----------
const BADGE_TEXT = { working: "WORKING", blocked: "BLOCKED", dead: "DEAD", checking: "CHECKING…" };

function rowHtml(c) {
  const initials = escHtml((c.name || "?").slice(0, 2).toUpperCase());
  const logo = c.logo
    ? `<img src="${escHtml(c.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-i="${initials}" onerror="this.parentNode.textContent=this.dataset.i">`
    : initials;
  return `<div class="chk-row" id="chk-row-${c.id}" data-id="${c.id}" data-status="${c.status}">
    <input type="checkbox" class="chk-cb"${c.selected ? " checked" : ""}>
    <div class="chk-logo">${logo}</div>
    <div class="chk-info"><div class="chk-name" title="${escHtml(c.name)}">${escHtml(c.name)}</div><div class="chk-url" title="${escHtml(c.url)}">${escHtml(c.url)}</div>${c.group ? `<div class="chk-group" title="Category: ${escHtml(c.group)}">Category: ${escHtml(c.group)}</div>` : ""}</div>
    <span class="chk-badge ${c.status}">${BADGE_TEXT[c.status] || ""}</span>
    <div class="chk-actions">
      <button class="chk-act" data-act="copy" type="button" title="Copy URL"><i class="fa-regular fa-copy"></i></button>
      <button class="chk-act rm" data-act="remove" type="button" title="Remove from list"><i class="fa-solid fa-xmark"></i></button>
      <button class="chk-act" data-act="play" type="button" title="Play"><i class="fa-solid fa-play"></i></button>
    </div>
  </div>`;
}

function setRowStatus(c, status) {
  c.status = status;
  const row = document.getElementById("chk-row-" + c.id);
  if (row) {
    row.dataset.status = status;
    const b = row.querySelector(".chk-badge");
    if (b) { b.className = "chk-badge " + status; b.textContent = BADGE_TEXT[status] || ""; }
  }
  updateCheckerSummary();
}

function checkerCounts() {
  const n = { all: checkerChannels.length, working: 0, blocked: 0, dead: 0, checking: 0 };
  checkerChannels.forEach((c) => { if (n[c.status] !== undefined && c.status !== "checking") n[c.status]++; else n.checking++; });
  return n;
}

function updateCheckerSummary() {
  const n = checkerCounts();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("chkNAll", n.all); set("chkNWorking", n.working); set("chkNBlocked", n.blocked); set("chkNDead", n.dead);
  const s = $("#chkSummary");
  if (s) s.innerHTML = `${n.all} channels — <b class="w">${n.working} working</b> · <b class="d">${n.dead + n.blocked} Dead/Blocked</b> · ${n.checking} Checking`;
}

function renderCheckerResults() {
  const box = $("#chkResults"), listEl = $("#chkList");
  if (!box || !listEl) return;
  const visible = visibleCheckerChannels();
  if (!visible.length) { box.classList.add("hidden"); listEl.innerHTML = ""; updateCheckerSummary(); return; }
  box.classList.remove("hidden");
  listEl.dataset.filter = checkerFilter;
  listEl.innerHTML = visible.map(rowHtml).join("");
  $$("#chkTabs .chk-tab").forEach((t) => t.classList.toggle("active", t.dataset.filter === checkerFilter));
  updateCheckerSummary();
}

function setCheckerFilter(f) {
  checkerFilter = f;
  const listEl = $("#chkList"); if (listEl) listEl.dataset.filter = f;
  $$("#chkTabs .chk-tab").forEach((t) => t.classList.toggle("active", t.dataset.filter === f));
  renderCheckerResults();
}

let checkerSearch = "";
const visibleCheckerChannels = () => {
  const q = (checkerSearch || "").toLowerCase().trim();
  const filtered = checkerChannels.filter((c) => checkerFilter === "all" || c.status === checkerFilter);
  if (!q) return filtered;
  return filtered.filter((c) =>
    (c.name || "").toLowerCase().includes(q) ||
    (c.group || "").toLowerCase().includes(q) ||
    (c.url || "").toLowerCase().includes(q)
  );
};
const checkerChannelById = (id) => checkerChannels.find((c) => c.id === Number(id));

function syncCheckerCheckboxes() {
  $$("#chkList .chk-row").forEach((row) => {
    const c = checkerChannelById(row.dataset.id); const cb = row.querySelector(".chk-cb");
    if (c && cb) cb.checked = !!c.selected;
  });
}

// ---------- Checker: toolbar actions ----------
async function copyChannels(list, label) {
  if (!list.length) return toast(`${label}: no channels`);
  const ok = await copyText(channelsToM3U(list));
  toast(ok ? `${list.length} channels copied (${label})` : "Copy failed");
}

function playCheckerChannel(c) {
  if (!c || !c.url) return;
  checkerPlayUrl(c.url, c.name || nameFromUrl(c.url));
}

function saveSelectedAsCustom() {
  const picked = checkerChannels.filter((c) => c.selected);
  if (!picked.length) return toast("Select the channels you want to save first");
  const byUrl = new Map(loadCustomChannels().map((c) => [c.url, c]));
  let added = 0;
  picked.forEach((c) => {
    if (!byUrl.has(c.url)) added++;
    byUrl.set(c.url, { name: c.name, url: c.url, logo: c.logo, group: c.group });
  });
  try { localStorage.setItem(LS_CUSTOM_CHANNELS, JSON.stringify([...byUrl.values()])); }
  catch { return toast("Could not save (storage full?)"); }
  toast(`${added} new Custom channels saved — reloading…`);
  setTimeout(() => location.reload(), 900);
}

function removeCustomChannels() {
  const n = loadCustomChannels().length;
  if (!n) return toast("No Custom channels are saved");
  if (!confirm(`Delete ${n} saved Custom channels?`)) return;
  try { localStorage.removeItem(LS_CUSTOM_CHANNELS); } catch {}
  toast("Custom channels deleted — reloading…");
  setTimeout(() => location.reload(), 900);
}

// ---------- wiring ----------
let _toolsWired = false;
function setupToolsPage() {
  if (_toolsWired) return;   // safe to call twice — listeners are only attached once
  _toolsWired = true;
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };

  on("toolsBtn", "click", toggleToolsPage);
  // typing in the main search box means "I want to browse channels" — leave Tools
  on("searchInput", "input", () => closeToolsPage());

  // saved playlists
  renderSavedPlaylists();
  on("plStoreAdd", "click", addSavedPlaylist);
  on("plStoreUrl", "keydown", (e) => { if (e.key === "Enter") addSavedPlaylist(); });
  on("plStoreList", "click", (e) => {
    const btn = e.target.closest("[data-act]"); if (!btn) return;
    const item = btn.closest(".pl-store-item"); const list = loadSavedPlaylists(); const p = list[Number(item.dataset.i)];
    if (!p) return;
    if (btn.dataset.act === "load") {
      loadPlaylistFromUrl(p.url, p.name);
      const r = $("#chkResults") || $("#chkStatus"); if (r) r.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (btn.dataset.act === "del") {
      if (!confirm(`Delete "${p.name || p.url}"?`)) return;
      list.splice(Number(item.dataset.i), 1); saveSavedPlaylists(list); renderSavedPlaylists();
    }
  });

  // single URL / file / bulk — preview plays in the left-hand Tools player
  on("chkPlayBtn", "click", chkPlay);
  on("chkSingleUrl", "keydown", (e) => { if (e.key === "Enter") chkPlay(); });
  on("chkBrowseBtn", "click", () => { const f = $("#chkFileInput"); if (f) f.click(); });
  on("chkFileInput", "change", (e) => { handleCheckerFile(e.target.files && e.target.files[0]); e.target.value = ""; });
  on("chkRemoveCustomBtn", "click", removeCustomChannels);
  on("chkCheckAllBtn", "click", chkBulkRun);
  on("chkMiniPlayBtn", "click", () => {
    const v = chkVideoEl();
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    chkSyncPlayIcon();
  });
  on("chkMiniMuteBtn", "click", () => {
    const v = chkVideoEl();
    if (!v) return;
    chkMuted = !chkMuted;
    v.muted = chkMuted;
    chkSyncMuteIcon();
  });
  on("chkMiniVolume", "input", (e) => {
    const v = chkVideoEl();
    chkVolume = Number(e.target.value);
    if (!v) return;
    v.volume = chkVolume;
    if (chkVolume > 0) { chkMuted = false; v.muted = false; }
    chkSyncMuteIcon();
  });
  on("chkMiniFullBtn", "click", () => {
    const frame = $("#chkPlayerFrame");
    if (!frame) return;
    if (fsElement()) fsExit();
    else fsRequest(frame, chkVideoEl());
  });
  const chkPreview = chkVideoEl();
  if (chkPreview) {
    chkPreview.addEventListener("play", chkSyncPlayIcon);
    chkPreview.addEventListener("pause", chkSyncPlayIcon);
    chkPreview.addEventListener("loadeddata", () => {
      $("#chkLoader")?.classList.remove("active");
      chkSetPlayerState("Playing", true);
      setChkStatus("✓ Stream is playing", "ok");
    });
    chkPreview.addEventListener("volumechange", chkSyncMuteIcon);
    chkPreview.addEventListener("error", () => {
      $("#chkLoader")?.classList.remove("active");
      chkSetPlayerState("Stream did not respond — link may be dead or blocked", false);
    });
  }

  // results: filter tabs, tab search, row actions, checkboxes
  const chkSearchInput = $("#chkSearchInput");
  chkSearchInput?.addEventListener("input", (e) => { checkerSearch = e.target.value; renderCheckerResults(); });
  $$("#chkTabs .chk-tab-search").forEach((b) => b.addEventListener("click", () => { setCheckerFilter(b.dataset.filter); const el = $("#chkSearchInput"); if (el) el.focus(); }));
  on("chkTabs", "click", (e) => { const t = e.target.closest(".chk-tab"); if (t) setCheckerFilter(t.dataset.filter); });
  on("chkList", "click", (e) => {
    const btn = e.target.closest(".chk-act"); if (!btn) return;
    const row = btn.closest(".chk-row"); const c = row && checkerChannelById(row.dataset.id); if (!c) return;
    if (btn.dataset.act === "copy") copyText(c.url).then((ok) => toast(ok ? "URL copied" : "Copy failed"));
    else if (btn.dataset.act === "play") playCheckerChannel(c);
    else if (btn.dataset.act === "remove") {
      checkerChannels = checkerChannels.filter((x) => x !== c);
      row.remove();
      checkerChannels.length ? updateCheckerSummary() : renderCheckerResults();
    }
  });
  on("chkList", "change", (e) => {
    if (!e.target.classList.contains("chk-cb")) return;
    const row = e.target.closest(".chk-row"); const c = row && checkerChannelById(row.dataset.id);
    if (c) c.selected = e.target.checked;
  });

  // toolbar
  on("chkSelectAll", "click", () => {
    const vis = visibleCheckerChannels();
    const allSelected = vis.length > 0 && vis.every((c) => c.selected);
    vis.forEach((c) => { c.selected = !allSelected; });
    syncCheckerCheckboxes();
  });
  on("chkCopySelected", "click", () => copyChannels(checkerChannels.filter((c) => c.selected), "Selected"));
  on("chkCopyWorking", "click", () => copyChannels(checkerChannels.filter((c) => c.status === "working"), "Working"));
  on("chkCopyDead", "click", () => copyChannels(checkerChannels.filter((c) => c.status === "dead"), "Dead"));
  on("chkCopyBlocked", "click", () => copyChannels(checkerChannels.filter((c) => c.status === "blocked"), "Blocked"));
  on("chkSaveCustom", "click", saveSelectedAsCustom);

  const n = loadCustomChannels().length;
  if (n) setChkStatus(`${n} Custom channels saved`);
}


// ---------- Category chip bar: hidden by default, one-tap toggle ----------
// Hiding the bar gives the player more room and avoids the sticky bar sitting
// over the video on small/landscape screens. The choice is remembered.
const CHIPS_HIDDEN_KEY = "shamim_chips_hidden_v1";
function chipsHiddenPref() {
  try { return localStorage.getItem(CHIPS_HIDDEN_KEY) !== "0"; } catch { return true; }
}
function applyChipsHidden(hidden) {
  document.body.classList.toggle("chips-hidden", !!hidden);
  const btn = $("#chipToggleBtn");
  if (btn) {
    btn.classList.toggle("active", !hidden);
    btn.title = hidden ? "Show categories" : "Hide categories";
    btn.setAttribute("aria-pressed", String(!hidden));
  }
  // The bar has no width while hidden, so the arrow state must be recalculated
  // one frame after it becomes visible again.
  requestAnimationFrame(() => { try { updateChipArrows(); } catch {} });
}
function setupChipToggle() {
  applyChipsHidden(chipsHiddenPref());
  $("#chipToggleBtn")?.addEventListener("click", () => {
    const next = !document.body.classList.contains("chips-hidden");
    try { localStorage.setItem(CHIPS_HIDDEN_KEY, next ? "1" : "0"); } catch {}
    applyChipsHidden(next);
  });
}
// Apply immediately (the script lives at the end of <body>) so the bar never
// flashes on screen before the preference is read.
applyChipsHidden(chipsHiddenPref());

document.addEventListener("DOMContentLoaded", init);
