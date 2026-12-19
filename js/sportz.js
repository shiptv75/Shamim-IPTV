/* ============================================================
   SPORTZ ZONE — live match hub + multi-screen player
   Loaded after app.js so it can reuse the shared DASH/ClearKey
   helpers (rememberDashMeta / dashAttach / fsRequest).
   ============================================================ */
(function () {
  "use strict";
  if (window.__shamimSportzBooted) return;
  window.__shamimSportzBooted = true;

  var API_URL = "https://admin.tollymad73.workers.dev/api/matches";
  var CACHE_KEY = "shamim_sportz_cache_v1";
  var FAV_BASE = "shamim_sportz_favorites_v1";
  var MAX_SLOTS = 4;
  /* Live sports DASH mirrors are high bitrate; dash.js defaults only keep a
     few seconds of buffer, which means every network hiccup freezes the
     picture. A deeper cushion and a slightly larger live delay play far
     smoother on phones, at the cost of starting a couple of seconds later. */
  var DASH_SETTINGS = {
    streaming: {
      buffer: {
        fastSwitchEnabled: true,
        bufferTimeDefault: 24,
        bufferTimeAtTopQuality: 36,
        bufferToKeep: 8
      },
      abr: {
        limitBitrateByPortal: true,
        initialBitrate: { video: -1, audio: -1 }
      },
      delay: { liveDelay: 4, liveDelayFragmentCount: 4 }
    }
  };

  /* ------------------------------------------------------------
     DASH ENGINE — shaka first, dash.js as fallback.
     This CDN's live MPD is dynamic with a long minimumUpdatePeriod and
     ClearKey-encrypted CMAF segments. dash.js appends the first segment
     and then freezes about four seconds in, while shaka's
     ignoreMinBufferTime/autoCorrectDrift path keeps the live edge and
     plays continuously. shaka is therefore the primary engine; dash.js
     stays only for browsers/builds where shaka is unavailable.
     ------------------------------------------------------------ */
  var shakaPolyfillsInstalled = false;
  var shakaSupportCache = null;

  function shakaReady() {
    if (shakaSupportCache !== null) return shakaSupportCache;
    shakaSupportCache = false;
    try {
      if (window.shaka && window.shaka.Player && window.shaka.Player.isBrowserSupported) {
        if (!shakaPolyfillsInstalled) {
          window.shaka.polyfill.installAll();
          shakaPolyfillsInstalled = true;
        }
        shakaSupportCache = !!window.shaka.Player.isBrowserSupported();
      }
    } catch (e) { shakaSupportCache = false; }
    return shakaSupportCache;
  }
  function shakaKeyPair(kid, key) {
    var k = String(kid || "").replace(/[^0-9a-f]/gi, "");
    var v = String(key || "").replace(/[^0-9a-f]/gi, "");
    return k && v ? { kid: k, key: v } : null;
  }
  function shakaAttach(video, rawUrl, server, opts) {
    opts = opts || {};
    var stopped = false;
    var player = null;
    var stallTimer = null;
    var controller = {
      engine: "shaka",
      destroy: function () {
        stopped = true;
        clearTimeout(stallTimer);
        stallTimer = null;
        if (player) { try { player.destroy(); } catch (e) {} player = null; }
      },
      getRepresentations: function (kind) {
        if (!player || kind !== "video") return [];
        var variants = [];
        try { variants = player.getVariantTracks() || []; } catch (e) { return []; }
        var out = [];
        var seen = {};
        variants.forEach(function (t) {
          if (!t || !t.height) return;
          var key = t.height + "x" + (t.width || 0) + "@" + (t.bandwidth || 0);
          if (seen[key]) return;
          seen[key] = true;
          out.push({ height: t.height, width: t.width, bitrate: t.bandwidth, id: t.id });
        });
        return out;
      },
      setAutoSwitchQualityFor: function (kind, on) {
        if (!player || kind !== "video") return;
        try { player.configure({ abr: { enabled: !!on } }); } catch (e) {}
      },
      setQualityFor: function (kind, idx) {
        if (!player || kind !== "video") return;
        var rep = this.getRepresentations("video")[idx];
        if (!rep) return;
        try {
          var variants = player.getVariantTracks() || [];
          var track = variants.filter(function (t) {
            return t.height === rep.height && (t.bandwidth || 0) === (rep.bitrate || 0);
          })[0] || variants[idx];
          player.configure({ abr: { enabled: false } });
          if (track) player.selectVariantTrack(track, true);
        } catch (e) {}
      },
      seekToLive: function () {
        if (!player) return;
        try {
          if (typeof player.goToLive === "function") player.goToLive();
          else if (typeof player.seekToLive === "function") player.seekToLive();
        } catch (e) {}
      }
    };
    if (!shakaReady()) {
      if (opts.onError) opts.onError("shaka unavailable");
      return controller;
    }

    function clearStall() {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
    function onPlaying() { clearStall(); }
    function onTimeUpdate() { if (!video.paused) clearStall(); }
    function onWaiting() {
      if (stopped) return;
      clearTimeout(stallTimer);
      /* A live feed that stops buffering is normally behind the live edge.
         Jump back to it instead of letting the stream sit frozen. */
      stallTimer = setTimeout(function () {
        if (stopped || video.readyState >= 3) return;
        controller.seekToLive();
        try {
          var p = video.play();
          if (p && p.catch) p.catch(function () {});
        } catch (e) {}
      }, 5000);
    }
    video.addEventListener("playing", onPlaying);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("waiting", onWaiting);

    var keys = shakaKeyPair(server && server.kid, server && server.key);
    if (!keys) {
      /* Fall back to the #KODIPROP metadata app.js already remembered for
         this URL (hex KID:KEY), so a server without explicit kid/key still
         decrypts. */
      try {
        var meta = typeof dashMetaFor === "function" ? dashMetaFor(rawUrl) : null;
        if (meta && meta.licenseKey) {
          var parts = String(meta.licenseKey).split(":");
          keys = shakaKeyPair(parts[0], parts[1]);
        }
      } catch (e) {}
    }

    player = new window.shaka.Player();
    player.attach(video).then(function () {
      if (stopped) return;
      var cfg = {
        abr: { enabled: true },
        manifest: { dash: { ignoreMinBufferTime: true, autoCorrectDrift: true } },
        streaming: {
          ignoreTextStreamFailures: true,
          alwaysStreamText: false,
          bufferingGoal: 16,
          rebufferingGoal: 3,
          bufferBehind: 30
        },
        drm: { servers: {}, clearKeys: {} }
      };
      if (keys) cfg.drm.clearKeys[keys.kid] = keys.key;
      player.configure(cfg);
      player.addEventListener("error", function (ev) {
        if (stopped || !opts.onError) return;
        var detail = ev && ev.detail;
        var code = detail && detail.code ? " (code " + detail.code +
          (detail.data && detail.data.length ? ": " + detail.data.join(",") : "") + ")" : "";
        opts.onError("DASH stream error" + code);
      });
      return player.load(rawUrl);
    }).then(function () {
      if (stopped) return;
      if (opts.onLevels) opts.onLevels(controller, player);
    }).catch(function (err) {
      if (stopped) return;
      if (opts.onError) opts.onError(String((err && (err.message || err.code)) || "DASH load failed"));
    });
    return controller;
  }
  function attachDashStream(video, url, server, opts) {
    if (shakaReady()) return shakaAttach(video, url, server, opts);
    if (typeof dashAttach === "function") return dashAttach(video, url, opts);
    if (opts && opts.onError) opts.onError("DASH player unavailable");
    return { engine: "none", destroy: function () {} };
  }

  var CAT_ORDER = ["Football", "Cricket", "Basketball", "Hockey", "Boxing", "WWE", "Tennis", "Racing", "Rugby", "Volleyball", "Badminton", "Golf", "Baseball", "American Football", "Other"];
  var CAT_ICONS = {
    All: "fa-layer-group",
    Football: "fa-futbol",
    Cricket: "fa-baseball-bat-ball",
    Basketball: "fa-basketball",
    Hockey: "fa-hockey-puck",
    Boxing: "fa-hand-fist",
    WWE: "fa-trophy",
    Tennis: "fa-table-tennis-paddle-ball",
    Racing: "fa-flag-checkered",
    Rugby: "fa-football",
    Volleyball: "fa-volleyball",
    Badminton: "fa-feather-pointed",
    Golf: "fa-golf-ball-tee",
    Baseball: "fa-baseball",
    "American Football": "fa-football",
    Other: "fa-trophy"
  };
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var S = {
    matches: [],
    byId: new Map(),
    category: "All",
    status: "All",
    query: "",
    loaded: false,
    loading: false,
    lastUpdated: 0,
    online: false,
    loadError: false,
    slots: [],
    activeId: 0,
    nextId: 1,
    aspect: 0,
    qualitySlot: 0,
    favs: {},
    pickerBound: false,
    rotateShown: false,
    openToken: null,
    pendingSlug: ""
  };

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function readJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }
  function szToast(msg) {
    try {
      if (typeof window.toast === "function") { window.toast(msg); return; }
    } catch (e) {}
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(szToast._t);
    szToast._t = setTimeout(function () { el.classList.add("hidden"); }, 2400);
  }

  /* ---------------- data helpers ---------------- */

  function teamName(t) {
    if (!t) return "";
    if (typeof t === "string") return t.trim();
    return String(t.name || t.title || t.team || "").trim();
  }
  function teamLogo(t) {
    if (!t || typeof t !== "object") return "";
    return String(t.logo || t.image || t.crest || t.icon || "").trim();
  }
  function parseStart(raw) {
    if (raw == null || raw === "") return 0;
    if (typeof raw === "number") return raw < 1e12 ? raw * 1000 : raw;
    var str = String(raw).trim();
    if (/^\d{10,13}$/.test(str)) { var n = Number(str); return n < 1e12 ? n * 1000 : n; }
    var m = str.match(/(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i);
    if (m) {
      var h = Number(m[4]);
      var ap = m[7] ? m[7].toLowerCase() : "";
      if (ap === "pm" && h < 12) h += 12;
      if (ap === "am" && h === 12) h = 0;
      /* source times are Bangladesh time (UTC+6) */
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h - 6, Number(m[5]), Number(m[6] || 0));
    }
    var t = Date.parse(str);
    return isNaN(t) ? 0 : t;
  }
  function categoryOf(m) {
    var raw = String((m && (m.sport || m.category || m.cat)) || "").toLowerCase().trim();
    var hay = raw + " " + String((m && (m.league || m.tournament)) || "").toLowerCase();
    if (/cricket|ipl|bpl|psl|t20|odi|test/.test(hay)) return "Cricket";
    if (/football|soccer|premier league|epl|la ?liga|serie a|bundesliga|ligue 1|ucl|champions league/.test(hay)) return "Football";
    if (/american football|nfl/.test(hay)) return "American Football";
    if (/basketball|nba/.test(hay)) return "Basketball";
    if (/hockey/.test(hay)) return "Hockey";
    if (/baseball|mlb/.test(hay)) return "Baseball";
    if (/boxing|mma|ufc/.test(hay)) return "Boxing";
    if (/wwe|wrestling/.test(hay)) return "WWE";
    if (/tennis|atp|wta/.test(hay)) return "Tennis";
    if (/racing|formula|f1|motogp|nascar/.test(hay)) return "Racing";
    if (/rugby/.test(hay)) return "Rugby";
    if (/volleyball/.test(hay)) return "Volleyball";
    if (/badminton/.test(hay)) return "Badminton";
    if (/golf/.test(hay)) return "Golf";
    if (!raw) return "Other";
    return raw.replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
  }
  function serverKind(server) {
    var type = String(server.type || server.kind || "").toLowerCase();
    var url = String(server.url || "");
    if (type === "mpd" || type === "dash" || /\.mpd(?:[?#]|$)/i.test(url) || server.drmType === "clearkey") return "dash";
    if (type === "hls" || type === "m3u8" || /\.m3u8(?:[?#]|$)/i.test(url)) return "hls";
    if (type === "ts" || /\.ts(?:[?#]|$)/i.test(url)) return "ts";
    if (type === "mp4" || /\.mp4(?:[?#]|$)/i.test(url)) return "mp4";
    return "hls";
  }
  function normalizeServer(s, i) {
    if (!s || !s.url) return null;
    var url = String(s.url).trim();
    if (!/^https?:\/\//i.test(url) && !/^\//.test(url)) return null;
    return {
      id: String(s.id || "srv-" + i),
      name: String(s.name || s.label || ("Server " + (i + 1))).trim(),
      url: url,
      type: String(s.type || "").toLowerCase(),
      drmType: String(s.drmType || "").toLowerCase(),
      kid: String(s.kid || "").trim(),
      key: String(s.key || "").trim(),
      referer: String(s.referer || s.referrer || "").trim(),
      userAgent: String(s.userAgent || s.user_agent || "").trim()
    };
  }
  function normalizeMatch(raw) {
    if (!raw || typeof raw !== "object") return null;
    var t1 = teamName(raw.team1);
    var t2 = teamName(raw.team2);
    var title = String(raw.title || raw.match_name || "").trim();
    if (!title) {
      if (t1 && t2) title = t1 + " vs " + t2;
      else title = t1 || t2 || "Live Match";
    }
    if (!t1 || !t2) {
      var parts = title.split(/\s+vs\.?\s+/i);
      if (!t1) t1 = (parts[0] || title).trim();
      if (!t2) t2 = (parts[1] || "").trim();
    }
    var startTs = parseStart(raw.startTs || raw.start_timestamp_ms || raw.startTime || raw.time || raw.date || "");
    var seen = {};
    var servers = [];
    (Array.isArray(raw.servers) ? raw.servers : []).forEach(function (s, i) {
      var n = normalizeServer(s, i);
      if (!n || seen[n.url]) return;
      seen[n.url] = true;
      servers.push(n);
    });
    var status;
    if (raw.isFinished) status = "recent";
    else if (raw.isLive) status = "live";
    else if (raw.status === "live" || raw.status === "recent" || raw.status === "upcoming") status = raw.status;
    else status = "upcoming";
    if (status === "live" && startTs && Date.now() > startTs + 12 * 3600 * 1000) status = "recent";
    else if (status === "upcoming" && startTs && Date.now() > startTs + 6 * 3600 * 1000) status = "recent";
    var cat = categoryOf(raw);
    var logo1 = teamLogo(raw.team1) || String(raw.t1Logo || "").trim();
    var logo2 = teamLogo(raw.team2) || String(raw.t2Logo || "").trim();
    var id = String(raw.id || raw.slug || title).trim();
    return {
      id: id,
      slug: String(raw.slug || raw.id || title).trim(),
      title: title,
      team1: t1 || "Team A",
      team2: t2 || "Team B",
      logo1: logo1,
      logo2: logo2,
      category: cat,
      league: String(raw.league || raw.tournament || raw.competition || cat).trim(),
      startTs: startTs,
      status: status,
      isHot: !!(raw.isHot || raw.isMarked || raw.featured),
      servers: servers
    };
  }
  function normalizeList(list) {
    var out = [];
    var seen = {};
    (Array.isArray(list) ? list : []).forEach(function (raw) {
      var m = normalizeMatch(raw);
      if (!m) return;
      var key = m.id || m.slug;
      if (seen[key]) {
        var prev = seen[key];
        m.servers.forEach(function (s) {
          if (!prev.servers.some(function (p) { return p.url === s.url; })) prev.servers.push(s);
        });
        if (m.status === "live") prev.status = "live";
        if (m.isHot) prev.isHot = true;
        return;
      }
      seen[key] = m;
      out.push(m);
    });
    return sortMatches(out);
  }
  function sortMatches(list) {
    var rank = { live: 0, upcoming: 1, recent: 2 };
    return list.slice().sort(function (a, b) {
      var ra = rank[a.status] == null ? 1 : rank[a.status];
      var rb = rank[b.status] == null ? 1 : rank[b.status];
      if (ra !== rb) return ra - rb;
      if (a.isHot !== b.isHot) return a.isHot ? -1 : 1;
      if (a.status === "recent") return (b.startTs || 0) - (a.startTs || 0);
      if (a.startTs && b.startTs) return a.startTs - b.startTs;
      if (a.startTs) return -1;
      if (b.startTs) return 1;
      return a.title.localeCompare(b.title);
    });
  }
  function elapsedLabel(ts) {
    if (!ts) return "LIVE";
    var mins = Math.floor((Date.now() - ts) / 60000);
    if (mins < 1) return "LIVE";
    if (mins < 60) return mins + "m";
    var h = Math.floor(mins / 60);
    return h + "h " + (mins % 60) + "m";
  }
  function hhmm(ts) {
    var d = new Date(ts);
    var h = d.getHours();
    var m = d.getMinutes();
    var ap = h >= 12 ? "PM" : "AM";
    h = h % 12; if (h === 0) h = 12;
    return h + ":" + (m < 10 ? "0" : "") + m + " " + ap;
  }
  function whenLabel(ts) {
    if (!ts) return "Time TBA";
    var d = new Date(ts);
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (day === today) return hhmm(ts);
    if (day === today + 86400000) return "Tomorrow " + hhmm(ts);
    if (day === today - 86400000) return "Yesterday";
    return MONTHS[d.getMonth()] + " " + d.getDate() + " · " + hhmm(ts);
  }

  /* ---------------- monogram fallback logos ---------------- */

  var CREST_COLORS = ["#0f766e", "#1d4ed8", "#7c3aed", "#be123c", "#b45309", "#047857", "#4338ca", "#0369a1"];
  function initialsOf(name) {
    var words = String(name || "")
      .replace(/\b(fc|cf|sc|afc|ac|club|the|team|women|woman|u-?\d{2})\b/gi, " ")
      .replace(/[^a-zA-Z0-9\s]/g, " ")
      .trim().split(/\s+/).filter(Boolean);
    if (!words.length) return "TV";
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  }
  function monogram(name) {
    var code = initialsOf(name);
    var hash = 0;
    for (var i = 0; i < code.length; i++) hash = (hash * 31 + code.charCodeAt(i)) >>> 0;
    var color = CREST_COLORS[hash % CREST_COLORS.length];
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<circle cx="50" cy="50" r="48" fill="' + color + '"/>' +
      '<text x="50" y="58" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="700" fill="#ffffff">' + code + "</text></svg>";
    return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
  }
  function logoSrc(raw, name) {
    var url = String(raw || "").trim();
    if (!url || !/^(https?:|data:|\/)/i.test(url)) return monogram(name);
    if (/team\s*a|team\s*b|placeholder|default/i.test(url)) return monogram(name);
    return url;
  }

  /* ---------------- storage ---------------- */

  function favKey() {
    try { return typeof acctKey === "function" ? acctKey(FAV_BASE) : FAV_BASE; }
    catch (e) { return FAV_BASE; }
  }
  function loadFavs() {
    var v = readJSON(favKey(), {});
    S.favs = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  }
  function saveFavs() { writeJSON(favKey(), S.favs); }
  function isFav(m) { return !!S.favs[m.slug || m.id]; }
  function toggleFav(m) {
    var key = m.slug || m.id;
    if (S.favs[key]) delete S.favs[key];
    else S.favs[key] = Date.now();
    saveFavs();
  }

  /* ---------------- server health + last working server ----------------
     The sports feed lists many mirrors, and the first one is often slow or
     dead. Probing a few in parallel and starting on a proven mirror is what
     keeps the player from sitting on a buffering screen for half a minute. */

  var HEALTH_TTL_MS = 90000;
  var healthCache = {};
  var LAST_SRV_KEY = "shamim_sportz_lastsrv_v1";

  function lastServerMap() {
    var v = readJSON(LAST_SRV_KEY, {});
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  }
  function rememberServer(match, server) {
    if (!match || !server) return;
    var map = lastServerMap();
    map[match.id] = server.url;
    var keys = Object.keys(map);
    if (keys.length > 120) {
      keys.slice(0, keys.length - 120).forEach(function (k) { delete map[k]; });
    }
    writeJSON(LAST_SRV_KEY, map);
  }
  function healthKey(server) {
    return String((server && (server._play || serverPlayUrl(server) || server.url)) || "");
  }
  function getHealth(server) {
    var key = healthKey(server);
    var c = key ? healthCache[key] : null;
    if (c && Date.now() - c.at < HEALTH_TTL_MS) return c.status;
    return "unknown";
  }
  function setHealth(url, status) {
    if (!url) return;
    healthCache[url] = { status: status, at: Date.now() };
  }
  function isTsUrl(url) {
    return /\.ts(?:[?#]|$)/i.test(String(url || ""));
  }
  function readHead(res, limit) {
    if (!res || !res.body || typeof res.body.getReader !== "function") {
      return res.text().then(function (t) { return String(t || "").slice(0, limit); });
    }
    var reader = res.body.getReader();
    var dec = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;
    var out = "";
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) return out;
        if (r.value && dec) out += dec.decode(r.value, { stream: true });
        if (out.length >= limit) {
          try { reader.cancel(); } catch (e) {}
          return out;
        }
        return pump();
      });
    }
    return pump();
  }
  function probeUrl(url) {
    var cached = healthCache[url];
    if (cached && Date.now() - cached.at < HEALTH_TTL_MS) return Promise.resolve(cached.status);
    return new Promise(function (resolve) {
      var done = false;
      var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = setTimeout(function () { finish("unknown"); }, 3600);
      function finish(status) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { if (ctrl) ctrl.abort(); } catch (e) {}
        healthCache[url] = { status: status, at: Date.now() };
        resolve(status);
      }
      fetch(url, { cache: "no-store", mode: "cors", signal: ctrl ? ctrl.signal : undefined })
        .then(function (res) {
          if (!res || !res.ok) { finish("dead"); return; }
          var ct = String((res.headers && res.headers.get("content-type")) || "").toLowerCase();
          if (ct.indexOf("mpegurl") !== -1 || ct.indexOf("dash+xml") !== -1) { finish("running"); return; }
          if (isTsUrl(url) || ct.indexOf("video/mp2t") !== -1) {
            try { if (res.body && res.body.cancel) res.body.cancel(); } catch (e) {}
            finish("running");
            return;
          }
          return readHead(res, 1800).then(function (text) {
            var t = String(text || "").trim();
            if (/^<!doctype|^<html/i.test(t)) { finish("dead"); return; }
            if (/#EXTM3U|#EXT-X-|<MPD\b/i.test(t)) { finish("running"); return; }
            if (/^\{/.test(t) && /error|denied|forbidden|unauthorized|"success"\s*:\s*false/i.test(t)) { finish("dead"); return; }
            finish("unknown");
          });
        })
        .catch(function () { finish("dead"); });
    });
  }
  function probeServer(server) {
    if (!server || !server.url) return Promise.resolve("dead");
    var target = serverPlayUrl(server);
    if (!target) return Promise.resolve("dead");
    return probeUrl(target).then(function (status) {
      if (status === "running") server._play = target;
      return status;
    });
  }
  function prepareServers(match) {
    if (!match || !match.servers || match.servers.length < 2) return Promise.resolve();
    var last = lastServerMap()[match.id] || "";
    var list = match.servers;
    var queue = list.filter(function (s) { return getHealth(s) === "unknown"; });
    if (!queue.length) { sortServersByHealth(match, last); return Promise.resolve(); }
    /* check the mirror that worked last time first, then the rest */
    queue.sort(function (a, b) {
      var la = a.url === last ? 0 : 1;
      var lb = b.url === last ? 0 : 1;
      return la - lb;
    });
    return new Promise(function (resolve) {
      var done = false;
      var waitTimer = setTimeout(finish, 1200);
      function finish() {
        if (done) return;
        done = true;
        clearTimeout(waitTimer);
        sortServersByHealth(match, last);
        resolve();
      }
      var pending = 0;
      function next() {
        if (done) return;
        var server = queue.shift();
        if (!server) { if (!pending) finish(); return; }
        pending++;
        probeServer(server).then(function (status) {
          pending--;
          if (done) return;
          if (status === "running") finish();
          else next();
        });
      }
      for (var i = 0; i < Math.min(6, queue.length); i++) next();
    });
  }
  function sortServersByHealth(match, lastUrl) {
    var rank = { running: 0, unknown: 1, dead: 2 };
    match.servers.sort(function (a, b) {
      var ra = rank[getHealth(a)] == null ? 1 : rank[getHealth(a)];
      var rb = rank[getHealth(b)] == null ? 1 : rank[getHealth(b)];
      if (ra !== rb) return ra - rb;
      var la = lastUrl && a.url === lastUrl ? 0 : 1;
      var lb = lastUrl && b.url === lastUrl ? 0 : 1;
      return la - lb;
    });
  }
  function proxyStreamUrl(url) {
    try {
      return new URL("/api/proxy?url=" + encodeURIComponent(url), location.origin).href;
    } catch (e) { return ""; }
  }
  function serverPlayUrl(server) {
    if (!server) return "";
    var raw = String(server.url || "").trim();
    if (!raw) return "";
    /* A browser refuses to load http media from an https page, so mixed
       content mirrors go through our own same-origin proxy, which also
       fixes the CORS headers those CDNs omit. */
    if (/^http:\/\//i.test(raw) && location.protocol === "https:") {
      return proxyStreamUrl(raw);
    }
    return raw;
  }
  function canProxyServer(server) {
    if (!server) return false;
    var raw = String(server.url || "").trim();
    if (!/^https:\/\//i.test(raw) || /\/api\/proxy\?/i.test(raw)) return false;
    if (location.protocol !== "https:") return false;
    return serverKind(server) !== "dash";
  }

  /* ---------------- rendering ---------------- */

  function liveCount() {
    return S.matches.filter(function (m) { return m.status === "live"; }).length;
  }
  function matchesForCategory() {
    return S.category === "All" ? S.matches : S.matches.filter(function (m) { return m.category === S.category; });
  }
  function matchesForStatus(base) {
    return base.filter(function (m) {
      if (S.status === "All") return true;
      if (S.status === "hot") return m.isHot;
      if (S.status === "live") return m.status === "live";
      if (S.status === "recent") return m.status === "recent";
      if (S.status === "upcoming") return m.status === "upcoming";
      if (S.status === "favorites") return isFav(m);
      return true;
    });
  }
  function filteredMatches() {
    var list = matchesForCategory();
    list = matchesForStatus(list);
    var q = S.query.trim().toLowerCase();
    if (q) {
      list = list.filter(function (m) {
        return (m.title + " " + m.team1 + " " + m.team2 + " " + m.league).toLowerCase().indexOf(q) !== -1;
      });
    }
    return sortMatches(list);
  }
  function buildFilters() {
    var catBox = $("szCats");
    var statBox = $("szStatus");
    if (!catBox || !statBox) return;

    var counts = {};
    S.matches.forEach(function (m) { counts[m.category] = (counts[m.category] || 0) + 1; });
    var cats = [{ id: "All", count: S.matches.length }];
    CAT_ORDER.forEach(function (c) { if (counts[c]) cats.push({ id: c, count: counts[c] }); });
    Object.keys(counts).forEach(function (c) {
      if (!CAT_ORDER.includes(c) && !cats.some(function (x) { return x.id === c; })) cats.push({ id: c, count: counts[c] });
    });
    catBox.innerHTML = cats.map(function (c) {
      return '<button type="button" class="sportz-cat' + (S.category === c.id ? " active" : "") + '" data-sz-cat="' + esc(c.id) + '">' +
        '<i class="fa-solid ' + (CAT_ICONS[c.id] || "fa-trophy") + '"></i>' + esc(c.id) +
        "<b>" + c.count + "</b></button>";
    }).join("");

    var base = matchesForCategory();
    var stats = [
      { id: "All", label: "All", count: base.length },
      { id: "hot", label: "Hot", count: base.filter(function (m) { return m.isHot; }).length },
      { id: "live", label: "Live", count: base.filter(function (m) { return m.status === "live"; }).length },
      { id: "recent", label: "Recent", count: base.filter(function (m) { return m.status === "recent"; }).length },
      { id: "upcoming", label: "Upcoming", count: base.filter(function (m) { return m.status === "upcoming"; }).length }
    ];
    var favN = base.filter(isFav).length;
    if (favN) stats.push({ id: "favorites", label: "Favorites", count: favN });
    statBox.innerHTML = stats.map(function (st) {
      if (!st.count && st.id !== "All" && S.status !== st.id) return "";
      return '<button type="button" class="sportz-stat' + (st.id === "live" ? " live" : "") + (S.status === st.id ? " active" : "") + '" data-sz-stat="' + st.id + '">' +
        esc(st.label) + " (" + st.count + ")</button>";
    }).join("");
  }
  function statusBadge(m) {
    if (m.status === "live") {
      return '<span class="sz-badge live"><i></i>LIVE</span><span class="sz-time live" data-sz-live="' + (m.startTs || 0) + '">' + esc(elapsedLabel(m.startTs)) + "</span>";
    }
    if (m.status === "recent") {
      return '<span class="sz-badge recent">FINISHED</span><span class="sz-time">FT</span>';
    }
    return '<span class="sz-badge upcoming">UPCOMING</span><span class="sz-time">' + esc(whenLabel(m.startTs)) + "</span>";
  }
  function cardHtml(m) {
    var hot = m.isHot ? '<span class="sz-card-tag hot"><i class="fa-solid fa-fire"></i> Hot</span>' : "";
    var fav = isFav(m);
    var srv = m.servers.length;
    return '<article class="sz-card' + (m.status === "live" ? " is-live" : "") + '" tabindex="0" role="button" data-sz-id="' + esc(m.id) + '">' +
      '<button type="button" class="sz-card-fav' + (fav ? " on" : "") + '" data-sz-fav="' + esc(m.id) + '" aria-label="' + (fav ? "Remove from favorites" : "Add to favorites") + '" title="' + (fav ? "Remove from favorites" : "Add to favorites") + '">' +
      '<i class="' + (fav ? "fa-solid" : "fa-regular") + ' fa-star"></i></button>' +
      '<div class="sz-card-top"><span class="sz-cat"><i class="fa-solid ' + (CAT_ICONS[m.category] || "fa-trophy") + '"></i><span>' + esc(m.category) + "</span></span>" + hot + "</div>" +
      '<div class="sz-teams">' +
      '<div class="sz-team"><img data-sz-logo="' + esc(monogram(m.team1)) + '" src="' + esc(logoSrc(m.logo1, m.team1)) + '" alt="' + esc(m.team1) + '" loading="lazy" referrerpolicy="no-referrer"><span>' + esc(m.team1) + "</span></div>" +
      '<div class="sz-mid">' + statusBadge(m) + '<span class="sz-srv">' + (srv ? srv + " server" + (srv === 1 ? "" : "s") : "No server yet") + "</span></div>" +
      '<div class="sz-team"><img data-sz-logo="' + esc(monogram(m.team2)) + '" src="' + esc(logoSrc(m.logo2, m.team2)) + '" alt="' + esc(m.team2) + '" loading="lazy" referrerpolicy="no-referrer"><span>' + esc(m.team2) + "</span></div>" +
      "</div>" +
      '<div class="sz-card-foot"><span class="sz-league" title="' + esc(m.league) + '">' + esc(m.league) + "</span>" +
      '<button type="button" class="sz-multi" data-sz-multi="' + esc(m.id) + '" title="Open multi-screen" aria-label="Open multi-screen"><i class="fa-solid fa-table-cells-large"></i></button>' +
      '<button type="button" class="sz-watch" data-sz-play="' + esc(m.id) + '"><i class="fa-solid fa-play"></i> Watch</button></div>' +
      "</article>";
  }
  function render() {
    var grid = $("szGrid");
    var empty = $("szEmpty");
    var skel = $("szSkeleton");
    if (!grid) return;
    buildFilters();
    var live = liveCount();
    var lc = $("szLiveCount");
    if (lc) lc.textContent = live ? live + " live now" : "No live matches right now";

    var list = filteredMatches();
    skel.classList.remove("show");
    if (!list.length) {
      grid.innerHTML = "";
      empty.classList.remove("hidden");
      var h = empty.querySelector("h3");
      var p = empty.querySelector("p");
      if (!S.matches.length && !S.loaded) {
        if (h) h.textContent = "Matches are loading";
        if (p) p.textContent = "This will only take a moment.";
      } else if (!S.online && S.loadError && !S.matches.length) {
        if (h) h.textContent = "Could not load matches";
        if (p) p.textContent = "Check your connection and tap Refresh.";
      } else if (!S.online && S.matches.length) {
        if (h) h.textContent = "Could not refresh";
        if (p) p.textContent = "Showing the last saved matches.";
      } else {
        if (h) h.textContent = "No matches found";
        if (p) p.textContent = "Try another category or search term.";
      }
    } else {
      empty.classList.add("hidden");
      grid.innerHTML = list.map(cardHtml).join("");
      grid.querySelectorAll("img[data-sz-logo]").forEach(function (img) {
        img.addEventListener("error", function () {
          var fallback = img.getAttribute("data-sz-logo");
          if (fallback && img.src !== fallback) img.src = fallback;
        });
      });
    }
    updateNote();
    maybeOpenPending();
  }
  function updateNote() {
    var el = $("szUpdated");
    if (!el) return;
    if (!S.lastUpdated) { el.textContent = ""; return; }
    var mins = Math.max(0, Math.floor((Date.now() - S.lastUpdated) / 60000));
    var ago = mins < 1 ? "just now" : mins + " min ago";
    el.textContent = (S.online ? "Updated " : "Saved ") + ago + " · " + S.matches.length + " matches · " + liveCount() + " live";
  }
  function applyQuery() {
    var q = $("szSearch");
    S.query = q ? q.value : "";
    var clear = $("szSearchClear");
    if (clear) clear.classList.toggle("hidden", !S.query);
    render();
  }

  /* ---------------- data loading ---------------- */

  function loadCache() {
    var cached = readJSON(CACHE_KEY, null);
    if (!cached || !Array.isArray(cached.matches)) return;
    S.matches = normalizeList(cached.matches);
    S.lastUpdated = Number(cached.at || 0);
    S.loaded = true;
    S.byId = new Map(S.matches.map(function (m) { return [m.id, m]; }));
  }
  function saveCache() {
    var light = S.matches.slice(0, 260).map(function (m) {
      return { id: m.id, slug: m.slug, title: m.title, team1: { name: m.team1, logo: m.logo1 }, team2: { name: m.team2, logo: m.logo2 }, category: m.category, sport: m.category, league: m.league, startTs: m.startTs, status: m.status, isHot: m.isHot, servers: m.servers };
    });
    writeJSON(CACHE_KEY, { at: Date.now(), matches: light });
  }
  window.shamimSportzOpenMatch = function (id) {
    var match = S.byId.get(String(id));
    if (!match) return false;
    if (typeof window.shamimRouter && typeof window.shamimRouter.go === "function") {
      window.shamimRouter.go("sportz");
    } else {
      openPage();
    }
    openMatch(match);
    return true;
  };

  window.shamimSportzLiveMatches = function () {
    var seen = {};
    var out = [];
    S.matches.forEach(function (m) {
      if (!m || m.status !== "live") return;
      var servers = (m.servers || []).filter(function (s) { return s && s.url; });
      if (!servers.length) return;
      var name = m.title || [m.team1, m.team2].filter(Boolean).join(" vs ") || "Live match";
      var dedupeKey = [m.id, name].filter(Boolean).join("|") || m.slug;
      if (seen[dedupeKey]) return;
      seen[dedupeKey] = true;
      out.push({
        id: "sportz-" + (m.id || m.slug || name),
        name: name,
        logo: m.logo1 || m.logo2 || "",
        team1: m.team1 || "",
        team2: m.team2 || "",
        logo1: m.logo1 || "",
        logo2: m.logo2 || "",
        group: m.category || m.league || "Sportz",
        sources: servers.map(function (s) { return s.url; }),
        sportzMatchId: m.id,
        sportzSlug: m.slug
      });
    });
    return out;
  };

  function loadMatches(force) {
    if (S.loading) return;
    S.loading = true;
    var refresh = $("szRefreshBtn");
    if (refresh) refresh.classList.add("busy");
    if (!S.matches.length) $("szSkeleton") && $("szSkeleton").classList.add("show");

    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { try { ctrl && ctrl.abort(); } catch (e) {} }, 22000);
    fetch(API_URL + (force ? "?t=" + Date.now() : ""), {
      cache: "no-store",
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (data) {
      var raw = Array.isArray(data) ? data : (data && (data.matches || data.data)) || [];
      var list = normalizeList(raw);
      if (!list.length) throw new Error("empty");
      S.matches = list;
      S.byId = new Map(list.map(function (m) { return [m.id, m]; }));
      S.lastUpdated = Date.now();
      S.online = true;
      S.loaded = true;
      S.loadError = false;
      saveCache();
      try {
        if (typeof window.shamimSyncSportzLiveRow === "function") window.shamimSyncSportzLiveRow();
      } catch (e) {}
      render();
    }).catch(function () {
      S.online = false;
      S.loadError = true;
      if (!S.matches.length) loadCache();
      if (!S.matches.length) S.loaded = true;
      try {
        if (typeof window.shamimSyncSportzLiveRow === "function") window.shamimSyncSportzLiveRow();
      } catch (e) {}
      render();
    }).finally(function () {
      clearTimeout(timer);
      S.loading = false;
      if (refresh) refresh.classList.remove("busy");
      var skel = $("szSkeleton");
      if (skel) skel.classList.remove("show");
      if (S.pendingSlug) {
        var found = S.matches.some(function (m) { return m.slug === S.pendingSlug || m.id === S.pendingSlug; });
        if (found) maybeOpenPending();
        else if (S.online) { S.pendingSlug = ""; szToast("Match not found or not available yet"); }
      }
    });
  }

  /* ---------------- page toggle ---------------- */

  function pauseSitePlayers() {
    ["main-hybrid-video-node", "splitVideoNode", "adminVideoNode"].forEach(function (id) {
      var v = $(id);
      if (!v) return;
      try { v.pause(); v.muted = true; } catch (e) {}
    });
  }
  function openPage() {
    if (typeof window.closeToolsPage === "function") {
      try { window.closeToolsPage(); } catch (e) {}
    }
    document.body.classList.remove("pg-mode");
    document.body.classList.add("sportz-mode");
    var btn = $("sportzBtn");
    if (btn) { btn.classList.add("active"); btn.setAttribute("aria-pressed", "true"); }
    pauseSitePlayers();
    loadFavs();
    if (!S.loaded) loadCache();
    render();
    if (!S.loaded || Date.now() - S.lastUpdated > 300000) loadMatches(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
    maybeOpenPending();
  }
  function closePage() {
    if (!document.body.classList.contains("sportz-mode")) return;
    document.body.classList.remove("sportz-mode");
    var btn = $("sportzBtn");
    if (btn) { btn.classList.remove("active"); btn.setAttribute("aria-pressed", "false"); }
  }
  function togglePage() {
    if (document.body.classList.contains("sportz-mode")) closePage();
    else openPage();
  }

  /* ---------------- player: slots ---------------- */

  function activeSlot() {
    return S.slots.find(function (s) { return s.id === S.activeId; }) || S.slots[0] || null;
  }
  function activeVideo() {
    var slot = activeSlot();
    return slot ? slot.video : null;
  }
  function slotById(id) {
    return S.slots.find(function (s) { return s.id === Number(id); }) || null;
  }
  function layoutClass() {
    var n = Math.max(1, Math.min(MAX_SLOTS, S.slots.length));
    return "multi-" + n;
  }
  function updateLayout() {
    var screens = $("szScreens");
    if (!screens) return;
    screens.className = "sz-screens " + layoutClass();
    var add = $("szAddScreen");
    if (add) add.disabled = S.slots.length >= MAX_SLOTS;
  }
  function showOverlay() {
    var overlay = $("szOverlay");
    if (!overlay) return;
    overlay.classList.remove("hidden");
    overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("sz-playing");
    requestAnimationFrame(function () {
      overlay.classList.add("open");
      showUi();
    });
  }
  function openMatch(match, serverIndex) {
    if (!match) return;
    if (!match.servers.length) { szToast("No stream server for this match yet"); return; }
    closeMini();
    closeSlots();
    showOverlay();
    S.activeId = 0;
    var token = {};
    S.openToken = token;
    var screens = $("szScreens");
    if (screens) screens.innerHTML = '<div class="sz-cell"><div class="sz-cell-status"><span class="sz-spin"></span><span>Checking servers…</span></div></div>';
    prepareServers(match).then(function () {
      if (S.openToken !== token) return;
      if (!document.body.classList.contains("sz-playing")) return;
      addSlot(match, serverIndex || 0, true);
      maybeRotatePrompt();
    });
  }
  function addSlot(match, serverIndex, makeActive) {
    if (!match || !match.servers.length) { szToast("This match has no servers"); return; }
    if (S.slots.length >= MAX_SLOTS) { szToast("You can watch up to 4 matches at once"); return; }
    var id = S.nextId++;
    var cell = document.createElement("div");
    cell.className = "sz-cell";
    cell.dataset.slot = String(id);
    cell.innerHTML =
      '<video playsinline></video>' +
      '<div class="sz-cell-status"><span class="sz-spin"></span><span>Connecting…</span></div>' +
      '<div class="sz-cell-bar">' +
      '<div class="sz-cell-title"><span class="sz-live-dot"></span><span class="sz-cell-name">' + esc(match.title) + "</span></div>" +
      '<div class="sz-cell-actions">' +
      '<button type="button" data-act="server" title="Next server"><i class="fa-solid fa-shuffle"></i><span class="sz-srv-label">S1</span></button>' +
      '<button type="button" data-act="mute" title="Mute / unmute"><i class="fa-solid fa-volume-high"></i></button>' +
      '<button type="button" data-act="reload" title="Reload"><i class="fa-solid fa-rotate-right"></i></button>' +
      '<button type="button" data-act="close" title="Close screen"><i class="fa-solid fa-xmark"></i></button>' +
      "</div></div>" +
      '<div class="sz-tap-unmute hidden"><i class="fa-solid fa-volume-xmark"></i> Tap for sound</div>';
    var screens = $("szScreens");
    if (!S.slots.length && screens) screens.innerHTML = "";
    screens.appendChild(cell);
    var slot = {
      id: id,
      match: match,
      serverIdx: Math.max(0, Math.min(match.servers.length - 1, serverIndex || 0)),
      cell: cell,
      video: cell.querySelector("video"),
      statusEl: cell.querySelector(".sz-cell-status"),
      labelEl: cell.querySelector(".sz-srv-label"),
      muteIcon: cell.querySelector('[data-act="mute"] i'),
      hls: null,
      dash: null,
      mpeg: null,
      timer: null,
      playing: false,
      attempts: 0,
      closed: false,
      needsUnmute: false
    };
    S.slots.push(slot);
    bindSlotMedia(slot);
    updateLayout();
    setActive(id, true);
    loadSlot(slot, slot.serverIdx);
    if (makeActive !== false) showUi();
    updateAddState();
  }
  function updateAddState() {
    var add = $("szAddScreen");
    if (add) {
      add.disabled = S.slots.length >= MAX_SLOTS;
      add.title = S.slots.length >= MAX_SLOTS ? "Maximum 4 screens" : "Add match screen";
    }
  }
  function bindSlotMedia(slot) {
    var v = slot.video;
    v.addEventListener("playing", function () {
      if (slot.closed) return;
      slot.playing = true;
      slot.attempts = 0;
      clearTimeout(slot.timer);
      clearTimeout(slot.stallTimer);
      rememberServer(slot.match, slot.match.servers[slot.serverIdx]);
      slot.cell.classList.add("playing");
      slot.cell.classList.remove("error");
      var st = slot.statusEl;
      if (st) st.innerHTML = "";
      if (slot.needsUnmute && slot.id === S.activeId) {
        slot.cell.querySelector(".sz-tap-unmute").classList.remove("hidden");
      }
      updateHead();
    });
    v.addEventListener("timeupdate", function () {
      if (slot.closed || slot.playing || v.paused) return;
      slot.playing = true;
      clearTimeout(slot.timer);
      clearTimeout(slot.stallTimer);
      slot.cell.classList.add("playing");
      if (slot.statusEl) slot.statusEl.innerHTML = "";
      updateHead();
    });
    v.addEventListener("waiting", function () {
      if (slot.closed || !slot.playing) return;
      slot.playing = false;
      slot.cell.classList.remove("playing");
      if (slot.statusEl) slot.statusEl.innerHTML = '<span class="sz-spin"></span><span>Buffering…</span>';
      clearTimeout(slot.stallTimer);
      slot.stallTimer = setTimeout(function () {
        if (slot.closed || slot.video.readyState >= 3) return;
        slot.playing = false;
        slotFail(slot, "Stream stalled");
      }, 9000);
    });
    v.addEventListener("error", function () {
      if (slot.closed || slot.hls || slot.dash) return;
      slotFail(slot, "Stream error");
    });
    v.addEventListener("click", function () { setActive(slot.id); showUi(); });
  }
  function playSlotVideo(slot) {
    if (!slot || slot.closed) return;
    var v = slot.video;
    v.muted = slot.id !== S.activeId;
    try { v.volume = Number($("szVolume") ? $("szVolume").value : 100) / 100; } catch (e) {}
    var p = v.play();
    if (p && p.catch) {
      p.catch(function (err) {
        if (slot.closed) return;
        if (err && (err.name === "NotAllowedError" || /autoplay/i.test(String(err.message || "")))) {
          v.muted = true;
          slot.needsUnmute = slot.id === S.activeId;
          try { v.play(); } catch (e) {}
          if (slot.needsUnmute) slot.cell.querySelector(".sz-tap-unmute").classList.remove("hidden");
        }
      });
    }
  }
  function destroySlotPlayer(slot) {
    clearTimeout(slot.timer);
    clearTimeout(slot.stallTimer);
    slot.timer = null;
    slot.stallTimer = null;
    if (slot.hls) { try { slot.hls.destroy(); } catch (e) {} slot.hls = null; }
    if (slot.dash) { try { slot.dash.destroy(); } catch (e) {} slot.dash = null; }
    if (slot.mpeg) { try { slot.mpeg.destroy(); } catch (e) {} slot.mpeg = null; }
    var v = slot.video;
    if (v) {
      try { v.pause(); } catch (e) {}
      try { v.removeAttribute("src"); v.load(); } catch (e) {}
    }
    slot.playing = false;
    slot.needsUnmute = false;
  }
  function loadSlot(slot, index, forceProxy) {
    if (!slot || slot.closed) return;
    var servers = slot.match.servers;
    if (!servers.length) return;
    slot.serverIdx = ((Number(index) || 0) % servers.length + servers.length) % servers.length;
    slot.proxied = !!forceProxy;
    destroySlotPlayer(slot);
    slot.cell.classList.remove("playing", "error");
    if (slot.statusEl) {
      slot.statusEl.className = "sz-cell-status";
      slot.statusEl.innerHTML = '<span class="sz-spin"></span><span>Connecting…</span>';
    }
    var server = servers[slot.serverIdx];
    if (slot.labelEl) slot.labelEl.textContent = "S" + (slot.serverIdx + 1) + (slot.proxied ? "P" : "");
    var url = forceProxy ? proxyStreamUrl(server.url) : serverPlayUrl(server);
    if (!url) { slotFail(slot, "This mirror needs HTTPS"); return; }
    var kind = serverKind(server);
    var token = {};
    slot.token = token;
    function isCurrent() { return !slot.closed && slot.token === token; }

    try {
      if (kind === "dash") {
        var license = server.kid && server.key ? server.kid + ":" + server.key : "";
        if (typeof rememberDashMeta === "function") {
          rememberDashMeta(url, { licenseType: license ? "clearkey" : "none", licenseKey: license, manifestType: "mpd" });
        }
        if (typeof dashAttach !== "function" && typeof shakaAttach !== "function") { slotFail(slot, "DASH player unavailable"); return; }
        slot.dash = attachDashStream(slot.video, url, server, {
          autoPlay: false,
          settings: DASH_SETTINGS,
          onPlaying: function () { if (isCurrent()) { slot.playing = true; slot.cell.classList.add("playing"); clearTimeout(slot.timer); updateHead(); } },
          onError: function () { if (isCurrent()) slotFail(slot, "DASH stream error"); },
          onLevels: function (ctrl) {
            if (!isCurrent()) return;
            if (slot.id === S.activeId) S.dashCtrl = ctrl;
            if (!slot.playing) playSlotVideo(slot);
          }
        });
      } else if (kind === "hls") {
        if (window.Hls && window.Hls.isSupported()) {
          var h = new window.Hls({
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            maxBufferSize: 24 * 1000 * 1000,
            backBufferLength: 15,
            capLevelToPlayerSize: true,
            abrEwmaDefaultEstimate: 600000,
            lowLatencyMode: false,
            enableWorker: true,
            manifestLoadingTimeOut: 15000,
            manifestLoadingMaxRetry: 3,
            levelLoadingTimeOut: 12000,
            levelLoadingMaxRetry: 4,
            fragLoadingTimeOut: 20000,
            fragLoadingMaxRetry: 6
          });
          slot.hls = h;
          var networkRetries = 0;
          h.on(window.Hls.Events.MANIFEST_PARSED, function () {
            if (!isCurrent()) return;
            if (slot.id === S.activeId) S.hls = h;
            playSlotVideo(slot);
          });
          h.on(window.Hls.Events.ERROR, function (evt, data) {
            if (!isCurrent() || !data || !data.fatal) return;
            if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
              try { h.recoverMediaError(); } catch (e) {}
              return;
            }
            if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 1) {
              networkRetries++;
              try { h.startLoad(); } catch (e) {}
              return;
            }
            failOrProxy(slot, "Stream unavailable");
          });
          h.loadSource(url);
          h.attachMedia(slot.video);
        } else if (slot.video.canPlayType("application/vnd.apple.mpegurl") || slot.video.canPlayType("application/x-mpegURL")) {
          slot.video.src = url;
          slot.video.addEventListener("loadedmetadata", function () { if (isCurrent()) playSlotVideo(slot); }, { once: true });
        } else {
          slotFail(slot, "HLS is not supported here");
        }
      } else if (kind === "ts" && window.mpegts && window.mpegts.isSupported()) {
        var mp = window.mpegts.createPlayer({ type: "mse", isLive: true, url: url });
        slot.mpeg = mp;
        mp.attachMediaElement(slot.video);
        mp.load();
        mp.play();
        mp.on(window.mpegts.Events.ERROR, function () { if (isCurrent()) slotFail(slot, "Stream error"); });
      } else {
        slot.video.src = url;
        slot.video.addEventListener("loadedmetadata", function () { if (isCurrent()) playSlotVideo(slot); }, { once: true });
      }
    } catch (e) {
      slotFail(slot, "Stream error");
      return;
    }

    slot.timer = setTimeout(function () {
      if (!isCurrent() || slot.playing) return;
      failOrProxy(slot, "Stream timeout");
    }, 16000);

    if (slot.id === S.activeId) {
      S.hls = slot.hls || null;
      S.dashCtrl = slot.dash || null;
    }
    renderChips();
    updateHead();
  }
  function failOrProxy(slot, message) {
    if (!slot || slot.closed) return;
    var server = slot.match && slot.match.servers[slot.serverIdx];
    if (!slot.proxied && canProxyServer(server)) {
      loadSlot(slot, slot.serverIdx, true);
      return;
    }
    slotFail(slot, message);
  }
  function slotFail(slot, message) {
    if (!slot || slot.closed) return;
    clearTimeout(slot.timer);
    destroySlotPlayer(slot);
    var bad = slot.match.servers[slot.serverIdx];
    if (bad) {
      setHealth(serverPlayUrl(bad) || bad.url, "dead");
      setHealth(bad.url, "dead");
    }
    slot.cell.classList.remove("playing");
    if (slot.attempts < Math.min(5, slot.match.servers.length - 1)) {
      slot.attempts++;
      if (slot.statusEl) slot.statusEl.innerHTML = '<span class="sz-spin"></span><span>Trying another server…</span>';
      setTimeout(function () {
        if (!slot.closed) loadSlot(slot, slot.serverIdx + 1);
      }, 320);
      return;
    }
    slot.cell.classList.add("error");
    if (slot.statusEl) {
      slot.statusEl.className = "sz-cell-status error";
      slot.statusEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>' + esc(message || "Stream unavailable") + '</span><button type="button" data-act="retry">Try next server</button>';
    }
    if (slot.id === S.activeId) {
      S.hls = null;
      S.dashCtrl = null;
      renderChips();
    }
  }
  function closeSlot(id) {
    var slot = slotById(id);
    if (!slot) return;
    slot.closed = true;
    destroySlotPlayer(slot);
    try { slot.cell.remove(); } catch (e) {}
    S.slots = S.slots.filter(function (s) { return s.id !== slot.id; });
    if (!S.slots.length) { closeOverlay(); return; }
    if (S.activeId === slot.id) setActive(S.slots[0].id, true);
    updateLayout();
    updateHead();
    renderChips();
  }
  function closeSlots() {
    S.slots.slice().forEach(function (slot) {
      slot.closed = true;
      destroySlotPlayer(slot);
      try { slot.cell.remove(); } catch (e) {}
    });
    S.slots = [];
    S.activeId = 0;
    S.hls = null;
    S.dashCtrl = null;
    var screens = $("szScreens");
    if (screens) screens.innerHTML = "";
  }
  function closeOverlay() {
    S.openToken = null;
    closeSlots();
    hideMenus();
    var rotate = $("szRotate");
    if (rotate) rotate.classList.add("hidden");
    var overlay = $("szOverlay");
    if (!overlay) return;
    overlay.classList.remove("open", "ui-visible", "ui-hidden");
    overlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("sz-playing");
    setTimeout(function () { overlay.classList.add("hidden"); }, 200);
    try { if (typeof fsElement === "function" && fsElement()) fsExit(); } catch (e) {}
  }

  /* ---------------- mini player (default watch view) ----------------
     A small docked window like the home page's floating player: one stream,
     quick controls, and a button that expands it into the multi-screen view. */

  var M = {
    match: null,
    serverIdx: 0,
    token: null,
    hls: null,
    dash: null,
    mpeg: null,
    timer: null,
    stallTimer: null,
    retryTimer: null,
    ctrlTimer: null,
    playing: false,
    attempts: 0,
    closed: true,
    proxied: false,
    needsUnmute: false
  };

  function miniVideo() { return $("szMiniVideo"); }
  function setMiniStatus(html) {
    var el = $("szMiniStatus");
    if (!el) return;
    el.innerHTML = html;
  }
  function setMiniSpin(text) {
    setMiniStatus('<span class="sz-spin"></span><span>' + esc(text) + "</span>");
  }
  function updateMiniServerLabel() {
    var el = $("szMiniServer");
    if (!el) return;
    if (!M.match) { el.textContent = ""; renderMiniSources(); return; }
    var server = M.match.servers[M.serverIdx];
    el.textContent = "Server " + (M.serverIdx + 1) + "/" + M.match.servers.length + (server && server.name ? " · " + server.name : "");
    el.title = server ? server.name : "";
    renderMiniSources();
  }
  function miniMetaText(match) {
    if (!match) return "";
    return match.league + " · " + match.category + (match.servers.length > 1 ? " · " + match.servers.length + " servers" : "");
  }
  function renderMiniMeta() {
    var title = $("szMiniTitle");
    var meta = $("szMiniMeta");
    var logo = $("szMiniLogo");
    var icon = $("szMiniLogoIcon");
    if (!M.match) {
      if (title) title.textContent = "Live match";
      if (meta) meta.textContent = "Sportz Zone";
      if (logo) { logo.hidden = true; logo.removeAttribute("src"); }
      if (icon) icon.style.display = "";
      return;
    }
    if (title) title.textContent = M.match.title;
    if (meta) meta.textContent = miniMetaText(M.match);
    var src = "";
    try { src = logoSrc(M.match.logo1, M.match.team1); } catch (e) {}
    if (logo && icon && src) {
      logo.onerror = function () { logo.hidden = true; icon.style.display = ""; };
      logo.onload = function () { logo.hidden = false; icon.style.display = "none"; };
      logo.src = src;
    } else if (logo && icon) {
      logo.hidden = true; icon.style.display = "";
    }
  }
  function renderMiniSources() {
    var box = $("szMiniSources");
    if (!box) return;
    if (!M.match || !M.match.servers.length) { box.innerHTML = ""; return; }
    box.innerHTML = M.match.servers.map(function (s, i) {
      return '<button type="button" class="sz-srv-chip' + (i === M.serverIdx ? " active" : "") + '" data-sz-msrc="' + i + '" title="' + esc(s.name) + '">' +
        esc(s.name) + " <small>" + (i + 1) + "</small></button>";
    }).join("");
    var active = box.querySelector(".sz-srv-chip.active");
    if (active) {
      try {
        box.scrollLeft = Math.max(0, active.offsetLeft - (box.clientWidth - active.offsetWidth) / 2);
      } catch (e) {}
    }
  }
  function showMiniControls(autoHide) {
    var stage = $("szMiniStage");
    if (!stage) return;
    stage.classList.add("controls-visible");
    clearTimeout(M.ctrlTimer);
    if (autoHide === false) return;
    M.ctrlTimer = setTimeout(function () {
      if (!M.match) return;
      var v = miniVideo();
      if (v && v.paused) return;
      var st = $("szMiniStage");
      if (st) st.classList.remove("controls-visible");
    }, 3200);
  }
  function openMini(match, serverIndex) {
    if (!match) return;
    if (!match.servers.length) { szToast("No stream server for this match yet"); return; }
    var mini = $("szMini");
    if (!mini) return;
    if (document.body.classList.contains("sz-playing")) closeOverlay();
    var token = {};
    M.token = token;
    M.match = match;
    M.serverIdx = Math.max(0, Math.min(match.servers.length - 1, Number(serverIndex) || 0));
    M.attempts = 0;
    M.closed = false;
    M.proxied = false;
    M.needsUnmute = false;
    mini.classList.remove("playing");
    mini.classList.remove("hidden");
    mini.setAttribute("aria-hidden", "false");
    var stub = $("szStageStub");
    if (stub) stub.classList.add("hidden");
    requestAnimationFrame(function () { mini.classList.add("open"); });
    var stageCard = $("szStageCard");
    if (stageCard) {
      var cr = stageCard.getBoundingClientRect();
      if (cr.top < 40 || cr.bottom <= 40) {
        var topbar = document.querySelector(".topbar");
        var headerH = topbar ? topbar.getBoundingClientRect().height : 70;
        var scroller = document.body;
        var base = scroller.scrollTop || document.documentElement.scrollTop || window.scrollY || 0;
        var target = Math.max(0, cr.top + base - headerH - 12);
        try { scroller.scrollTo({ top: target, behavior: "auto" }); } catch (e) { scroller.scrollTop = target; }
      }
    }
    var title = $("szMiniTitle");
    if (title) title.textContent = match.title;
    renderMiniMeta();
    updateMiniServerLabel();
    showMiniControls();
    setMiniSpin("Checking servers…");
    pauseSitePlayers();
    prepareServers(match).then(function () {
      if (M.token !== token || M.closed) return;
      var idx = Math.max(0, Math.min(match.servers.length - 1, M.serverIdx));
      updateMiniServerLabel();
      loadMiniStream(idx);
    });
  }
  function loadMiniStream(index, forceProxy) {
    if (!M.match || M.closed) return;
    var servers = M.match.servers;
    if (!servers.length) return;
    M.serverIdx = ((Number(index) || 0) % servers.length + servers.length) % servers.length;
    M.proxied = !!forceProxy;
    destroyMiniPlayer();
    var mini = $("szMini");
    if (mini) mini.classList.remove("playing");
    M.playing = false;
    setMiniSpin("Connecting…");
    updateMiniServerLabel();
    showMiniControls();
    var server = servers[M.serverIdx];
    var url = forceProxy ? proxyStreamUrl(server.url) : serverPlayUrl(server);
    if (!url) { setMiniStatus('<i class="fa-solid fa-triangle-exclamation"></i><span>This mirror needs HTTPS</span>'); miniFail("This mirror needs HTTPS", true); return; }
    var kind = serverKind(server);
    var v = miniVideo();
    if (!v) return;
    var token = {};
    M.token = token;
    function current() { return !M.closed && M.token === token && !!M.match; }

    try {
      if (kind === "dash") {
        var license = server.kid && server.key ? server.kid + ":" + server.key : "";
        if (typeof rememberDashMeta === "function") {
          rememberDashMeta(url, { licenseType: license ? "clearkey" : "none", licenseKey: license, manifestType: "mpd" });
        }
        if (typeof dashAttach !== "function" && typeof shakaAttach !== "function") { miniFail("DASH player unavailable"); return; }
        M.dash = attachDashStream(v, url, server, {
          autoPlay: false,
          settings: DASH_SETTINGS,
          onPlaying: function () { if (current()) miniStarted(); },
          onError: function () { if (current()) miniFail("DASH stream error"); },
          onLevels: function () { if (current() && !M.playing) playMiniVideo(); }
        });
      } else if (kind === "hls") {
        if (window.Hls && window.Hls.isSupported()) {
          var h = new window.Hls({
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            maxBufferSize: 30 * 1000 * 1000,
            backBufferLength: 15,
            capLevelToPlayerSize: true,
            abrEwmaDefaultEstimate: 600000,
            lowLatencyMode: false,
            enableWorker: true,
            manifestLoadingTimeOut: 15000,
            manifestLoadingMaxRetry: 3,
            levelLoadingTimeOut: 12000,
            levelLoadingMaxRetry: 4,
            fragLoadingTimeOut: 20000,
            fragLoadingMaxRetry: 6
          });
          M.hls = h;
          var networkRetries = 0;
          h.on(window.Hls.Events.MANIFEST_PARSED, function () { if (current()) playMiniVideo(); });
          h.on(window.Hls.Events.ERROR, function (evt, data) {
            if (!current() || !data || !data.fatal) return;
            if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
              try { h.recoverMediaError(); } catch (e) {}
              return;
            }
            if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 1) {
              networkRetries++;
              try { h.startLoad(); } catch (e) {}
              return;
            }
            failMiniOrProxy("Stream unavailable");
          });
          h.loadSource(url);
          h.attachMedia(v);
        } else if (v.canPlayType("application/vnd.apple.mpegurl") || v.canPlayType("application/x-mpegURL")) {
          v.src = url;
          v.addEventListener("loadedmetadata", function () { if (current()) playMiniVideo(); }, { once: true });
        } else {
          miniFail("HLS is not supported here");
        }
      } else if (kind === "ts" && window.mpegts && window.mpegts.isSupported()) {
        var mp = window.mpegts.createPlayer({ type: "mse", isLive: true, url: url });
        M.mpeg = mp;
        mp.attachMediaElement(v);
        mp.load();
        mp.play();
        mp.on(window.mpegts.Events.ERROR, function () { if (current()) miniFail("Stream error"); });
      } else {
        v.src = url;
        v.addEventListener("loadedmetadata", function () { if (current()) playMiniVideo(); }, { once: true });
      }
    } catch (e) {
      miniFail("Stream error");
      return;
    }

    M.timer = setTimeout(function () {
      if (!current() || M.playing) return;
      failMiniOrProxy("Stream unavailable");
    }, 16000);
  }
  function playMiniVideo() {
    var v = miniVideo();
    if (!v || !M.match) return;
    v.muted = false;
    var p = v.play();
    if (p && p.catch) {
      p.catch(function (err) {
        if (!M.match) return;
        v.muted = true;
        M.needsUnmute = true;
        try { v.play(); } catch (e) {}
        var btn = $("szMiniUnmute");
        if (btn) btn.classList.remove("hidden");
      });
    }
  }
  function miniStarted() {
    if (!M.match) return;
    M.playing = true;
    clearTimeout(M.timer);
    clearTimeout(M.stallTimer);
    M.timer = null;
    M.stallTimer = null;
    var mini = $("szMini");
    if (mini) mini.classList.add("playing");
    setMiniStatus("");
    var play = $("szMiniPlay");
    if (play) play.innerHTML = '<i class="fa-solid fa-pause"></i>';
    showMiniControls();
    var server = M.match.servers[M.serverIdx];
    if (server) rememberServer(M.match, server);
    var unmute = $("szMiniUnmute");
    if (unmute) unmute.classList.toggle("hidden", !(M.needsUnmute && miniVideo() && miniVideo().muted));
    updateMiniServerLabel();
  }
  function failMiniOrProxy(message) {
    if (!M.match || M.closed) return;
    var server = M.match.servers[M.serverIdx];
    if (!M.proxied && canProxyServer(server)) {
      loadMiniStream(M.serverIdx, true);
      return;
    }
    miniFail(message);
  }
  function miniFail(message, noRetry) {
    if (!M.match) return;
    var server = M.match.servers[M.serverIdx];
    if (server) {
      setHealth(serverPlayUrl(server) || server.url, "dead");
      setHealth(server.url, "dead");
    }
    destroyMiniPlayer();
    var mini = $("szMini");
    if (mini) mini.classList.remove("playing");
    if (!noRetry && M.attempts < Math.min(5, M.match.servers.length - 1)) {
      M.attempts++;
      setMiniStatus('<span class="sz-spin"></span><span>Trying another server…</span>');
      updateMiniServerLabel();
      M.retryTimer = setTimeout(function () {
        if (M.match && !M.closed) loadMiniStream(M.serverIdx + 1);
      }, 320);
      return;
    }
    setMiniStatus('<i class="fa-solid fa-triangle-exclamation"></i><span>' + esc(message || "Stream unavailable") + '</span><button type="button" data-mini-retry="1">Try next server</button>');
  }
  function destroyMiniPlayer() {
    clearTimeout(M.timer);
    clearTimeout(M.stallTimer);
    clearTimeout(M.retryTimer);
    M.timer = null;
    M.stallTimer = null;
    M.retryTimer = null;
    if (M.hls) { try { M.hls.destroy(); } catch (e) {} M.hls = null; }
    if (M.dash) { try { M.dash.destroy(); } catch (e) {} M.dash = null; }
    if (M.mpeg) { try { M.mpeg.destroy(); } catch (e) {} M.mpeg = null; }
    var v = miniVideo();
    if (v) {
      try { v.pause(); } catch (e) {}
      try { v.removeAttribute("src"); v.load(); } catch (e) {}
    }
    M.playing = false;
    var unmute = $("szMiniUnmute");
    if (unmute) unmute.classList.add("hidden");
  }
  function closeMini() {
    if ($("szMini") && $("szMini").classList.contains("hidden")) return;    M.closed = true;
    M.token = {};
    clearTimeout(M.ctrlTimer);
    destroyMiniPlayer();
    M.match = null;
    M.attempts = 0;
    M.needsUnmute = false;
    var mini = $("szMini");
    if (!mini) return;
    mini.classList.remove("open", "playing");
    mini.setAttribute("aria-hidden", "true");
    var stub = $("szStageStub");
    if (stub) stub.classList.remove("hidden");
    setTimeout(function () { if (!mini.classList.contains("open")) mini.classList.add("hidden"); }, 180);
    try { if (typeof fsElement === "function" && fsElement() === $("szMiniStage")) fsExit(); } catch (e) {}
  }
  function expandMini() {
    if (!M.match) return;
    var match = M.match;
    var serverIdx = M.serverIdx;
    closeMini();
    openMatch(match, serverIdx);
  }
  function openMultiFromPlayer() {
    if (M.match) { expandMini(); return; }
    if (document.body.classList.contains("sz-playing")) { openPicker(); return; }
    closeMini();
    closeSlots();
    showOverlay();
    var name = $("szMatchName");
    var meta = $("szMatchMeta");
    if (name) name.textContent = "Multi-screen";
    if (meta) meta.textContent = "Pick matches to watch — up to 4 at once";
    openPicker();
  }
  function miniNextServer() {
    if (!M.match) return;
    M.attempts = 0;
    loadMiniStream(M.serverIdx + 1);
  }
  function toggleMiniPlay() {
    var v = miniVideo();
    if (!v || !M.match) return;
    showMiniControls(v.paused ? false : true);
    if (v.paused) {
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
      var btn = $("szMiniPlay");
      if (btn) btn.innerHTML = '<i class="fa-solid fa-pause"></i>';
    } else {
      v.pause();
      var btn2 = $("szMiniPlay");
      if (btn2) btn2.innerHTML = '<i class="fa-solid fa-play"></i>';
    }
  }
  function toggleMiniMute() {
    var v = miniVideo();
    if (!v) return;
    v.muted = !v.muted;
    M.needsUnmute = false;
    var btn = $("szMiniMute");
    if (btn) btn.innerHTML = '<i class="fa-solid ' + (v.muted ? "fa-volume-xmark" : "fa-volume-high") + '"></i>';
    var unmute = $("szMiniUnmute");
    if (unmute) unmute.classList.add("hidden");
  }
  function miniFullscreen() {
    var stage = $("szMiniStage");
    var v = miniVideo();
    if (!stage) return;
    var isFs = false;
    try { isFs = typeof fsElement === "function" && !!fsElement(); } catch (e) {}
    if (isFs) {
      /* Same toggle as the Home player: a second press leaves fullscreen. */
      try {
        if (typeof fsExit === "function") fsExit();
        else if (document.exitFullscreen) document.exitFullscreen();
      } catch (e) {}
      return;
    }
    if (typeof fsRequest === "function") fsRequest(stage, v);
    else if (stage.requestFullscreen) stage.requestFullscreen().catch(function () {});
  }
  function bindMini() {
    var v = miniVideo();
    if (v && !v.__szMiniBound) {
      v.__szMiniBound = true;
      v.addEventListener("playing", miniStarted);
      v.addEventListener("timeupdate", function () {
        if (!M.match || M.playing || v.paused) return;
        miniStarted();
      });
      v.addEventListener("waiting", function () {
        if (!M.match || !M.playing) return;
        M.playing = false;
        var mini = $("szMini");
        if (mini) mini.classList.remove("playing");
        setMiniStatus('<span class="sz-spin"></span><span>Buffering…</span>');
        clearTimeout(M.stallTimer);
        M.stallTimer = setTimeout(function () {
          if (!M.match || v.readyState >= 3) return;
          miniFail("Stream stalled");
        }, 9000);
      });
      v.addEventListener("click", toggleMiniPlay);
    }
    var close = $("szMiniClose");
    if (close) close.addEventListener("click", closeMini);
    var expand = $("szMiniExpand");
    if (expand) expand.addEventListener("click", expandMini);
    var play = $("szMiniPlay");
    if (play) play.addEventListener("click", toggleMiniPlay);
    var mute = $("szMiniMute");
    if (mute) mute.addEventListener("click", toggleMiniMute);
    var next = $("szMiniNext");
    if (next) next.addEventListener("click", miniNextServer);
    var full = $("szMiniFull");
    if (full) full.addEventListener("click", miniFullscreen);
    var multi = $("szMiniMulti");
    if (multi) multi.addEventListener("click", expandMini);
    var stageMulti = $("szStageMulti");
    if (stageMulti) stageMulti.addEventListener("click", openMultiFromPlayer);
    var stage = $("szMiniStage");
    if (stage && !stage.__szCtrlsBound) {
      stage.__szCtrlsBound = true;
      stage.addEventListener("pointermove", function () { showMiniControls(); });
      stage.addEventListener("pointerdown", function () { showMiniControls(); });
      stage.addEventListener("mouseleave", function () {
        var el = miniVideo();
        if (el && !el.paused) { clearTimeout(M.ctrlTimer); M.ctrlTimer = setTimeout(function () { stage.classList.remove("controls-visible"); }, 900); }
      });
    }
    var sources = $("szMiniSources");
    if (sources) sources.addEventListener("click", function (e) {
      var b = e.target.closest("[data-sz-msrc]");
      if (!b || !M.match) return;
      M.attempts = 0;
      loadMiniStream(Number(b.getAttribute("data-sz-msrc")));
      showMiniControls();
    });
    var unmute = $("szMiniUnmute");
    if (unmute) unmute.addEventListener("click", function () {
      var el = miniVideo();
      if (!el) return;
      el.muted = false;
      M.needsUnmute = false;
      unmute.classList.add("hidden");
      try { el.play(); } catch (e) {}
      var mb = $("szMiniMute");
      if (mb) mb.innerHTML = '<i class="fa-solid fa-volume-high"></i>';
    });
    var status = $("szMiniStatus");
    if (status) status.addEventListener("click", function (e) {
      if (!e.target.closest("[data-mini-retry]")) return;
      if (!M.match) return;
      M.attempts = 0;
      loadMiniStream(M.serverIdx + 1);
    });
  }

  /* ---------------- active audio / UI state ---------------- */

  function setActive(id, force) {
    var slot = slotById(id);
    if (!slot) return;
    if (S.activeId === id && !force) return;
    S.activeId = id;
    S.hls = slot.hls || null;
    S.dashCtrl = slot.dash || null;
    S.slots.forEach(function (s) {
      var isActive = s.id === id;
      s.cell.classList.toggle("active-audio", isActive);
      if (isActive) {
        s.video.muted = false;
        var p = s.video.play(); if (p && p.catch) p.catch(function () {});
        s.needsUnmute = false;
        s.cell.querySelector(".sz-tap-unmute").classList.add("hidden");
      } else {
        s.video.muted = true;
      }
      var icon = s.muteIcon;
      if (icon) icon.className = s.video.muted ? "fa-solid fa-volume-xmark" : "fa-solid fa-volume-high";
    });
    var volume = $("szVolume");
    if (volume) volume.value = String(Math.round((slot.video.volume != null ? slot.video.volume : 1) * 100));
    updateMuteIcon();
    updateHead();
    renderChips();
    updateStatusTag();
  }
  function updateMuteIcon() {
    var v = activeVideo();
    var btn = $("szMuteBtn");
    if (!btn) return;
    btn.innerHTML = '<i class="fa-solid ' + (v && !v.muted ? "fa-volume-high" : "fa-volume-xmark") + '"></i>';
    btn.title = v && !v.muted ? "Mute" : "Unmute";
  }
  function toggleMute() {
    var v = activeVideo();
    if (!v) return;
    v.muted = !v.muted;
    var slot = activeSlot();
    if (slot) {
      slot.needsUnmute = false;
      slot.cell.querySelector(".sz-tap-unmute").classList.add("hidden");
      if (slot.muteIcon) slot.muteIcon.className = v.muted ? "fa-solid fa-volume-xmark" : "fa-solid fa-volume-high";
    }
    updateMuteIcon();
    showOsd(v.muted ? "Muted" : String(Math.round(v.volume * 100)) + "%", v.muted ? "fa-volume-xmark" : "fa-volume-high");
  }
  function setVolume(value) {
    var v = activeVideo();
    if (!v) return;
    var n = Math.max(0, Math.min(100, Number(value) || 0));
    v.volume = n / 100;
    v.muted = n === 0;
    var slot = activeSlot();
    if (slot && slot.muteIcon) slot.muteIcon.className = v.muted ? "fa-solid fa-volume-xmark" : "fa-solid fa-volume-high";
    updateMuteIcon();
    showOsd(n + "%", v.muted ? "fa-volume-xmark" : "fa-volume-high");
  }
  function updateHead() {
    var slot = activeSlot();
    if (!slot) return;
    var m = slot.match;
    var name = $("szMatchName");
    var meta = $("szMatchMeta");
    if (name) name.textContent = m.title;
    if (meta) meta.textContent = m.league + " · " + m.category + (m.servers.length > 1 ? " · " + m.servers.length + " servers" : "");
    updateStatusTag();
  }
  function updateStatusTag() {
    var slot = activeSlot();
    var tag = $("szStatusTag");
    if (!tag || !slot) return;
    var m = slot.match;
    if (m.status === "live") tag.innerHTML = "<i></i> LIVE";
    else if (m.status === "recent") tag.innerHTML = "<i></i> FINISHED";
    else tag.innerHTML = "<i></i> UPCOMING";
    tag.className = "sz-status-tag" + (m.status === "live" ? "" : " " + m.status);
  }
  function renderChips() {
    var slot = activeSlot();
    var tag = $("szServerTag");
    if (!slot) return;
    /* The multi-screen view deliberately has no source strip over the video:
       sources live in the docked player card. Only keep the small counter. */
    if (tag) tag.textContent = "Server " + (slot.serverIdx + 1) + "/" + slot.match.servers.length;
    var chips = $("szServerChips");
    if (!chips) return;
    chips.innerHTML = slot.match.servers.map(function (s, i) {
      return '<button type="button" class="sz-srv-chip' + (i === slot.serverIdx ? " active" : "") + '" data-sz-srv="' + i + '" title="' + esc(s.name) + '">' +
        esc(s.name) + " <small>" + (i + 1) + "</small></button>";
    }).join("");
    var active = chips.querySelector(".sz-srv-chip.active");
    if (active) { try { active.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }); } catch (e) {} }
  }
  function showOsd(text, icon) {
    var osd = $("szOsd");
    if (!osd) return;
    var t = $("szOsdText");
    var i = $("szOsdIcon");
    if (t) t.textContent = text;
    if (i) i.className = "fa-solid " + (icon || "fa-volume-high");
    osd.classList.add("show");
    clearTimeout(showOsd._t);
    showOsd._t = setTimeout(function () { osd.classList.remove("show"); }, 1200);
  }

  /* ---------------- menus / controls ---------------- */

  function hideMenus() {
    ["szSettingsMenu", "szQualityMenu"].forEach(function (id) {
      var el = $(id); if (el) el.classList.add("hidden");
    });
  }
  function toggleSettings() {
    var m = $("szSettingsMenu");
    if (!m) return;
    var show = m.classList.contains("hidden");
    hideMenus();
    if (show) m.classList.remove("hidden");
    showUi();
  }
  function buildQualityMenu() {
    var slot = activeSlot();
    var menu = $("szQualityMenu");
    if (!slot || !menu) return;
    var rows = [{ label: "Auto", idx: -1 }];
    if (slot.hls && slot.hls.levels && slot.hls.levels.length) {
      slot.hls.levels.forEach(function (lv, i) {
        if (lv.height) rows.push({ label: lv.height + "p", idx: i });
        else if (lv.bitrate) rows.push({ label: Math.round(lv.bitrate / 1000) + "k", idx: i });
      });
      menu.dataset.mode = "hls";
    } else if (slot.dash && typeof slot.dash.getRepresentations === "function") {
      var reps = slot.dash.getRepresentations("video") || [];
      reps.forEach(function (r, i) {
        rows.push({ label: (r.height ? r.height + "p" : Math.round((r.bitrate || 0) / 1000) + "k"), idx: i });
      });
      menu.dataset.mode = "dash";
    } else {
      rows = [{ label: "Auto", idx: -1 }];
      menu.dataset.mode = "none";
    }
    var current = -1;
    if (menu.dataset.mode === "hls" && slot.hls) current = slot.hls.autoLevelEnabled ? -1 : slot.hls.currentLevel;
    menu.innerHTML = rows.map(function (r) {
      return '<button type="button" class="' + (r.idx === current ? "active" : "") + '" data-sz-q="' + r.idx + '">' +
        '<i class="fa-solid ' + (r.idx === -1 ? "fa-wand-magic-sparkles" : "fa-gauge-high") + '"></i>' + esc(r.label) + "</button>";
    }).join("") || '<button type="button"><i class="fa-solid fa-gauge-high"></i>Auto</button>';
    menu.classList.remove("hidden");
    var val = $("szQualityValue");
    if (val) val.textContent = current === -1 ? "Auto" : (rows.find(function (r) { return r.idx === current; }) || {}).label || "Auto";
  }
  var ASPECTS = [
    { name: "Stretch", cls: "sz-aspect-stretch" },
    { name: "Fit", cls: "sz-aspect-fit" },
    { name: "Zoom", cls: "sz-aspect-zoom" }
  ];
  function cycleAspect() {
    var stage = $("szStage");
    if (!stage) return;
    S.aspect = (S.aspect + 1) % ASPECTS.length;
    ASPECTS.forEach(function (a) { stage.classList.remove(a.cls); });
    stage.classList.add(ASPECTS[S.aspect].cls);
    var val = $("szAspectValue");
    if (val) val.textContent = ASPECTS[S.aspect].name;
    showOsd(ASPECTS[S.aspect].name, "fa-crop-simple");
  }
  function togglePip() {
    var v = activeVideo();
    if (!v || !document.pictureInPictureEnabled || typeof v.requestPictureInPicture !== "function") {
      szToast("Picture in Picture is not available here");
      return;
    }
    if (document.pictureInPictureElement) {
      try { document.exitPictureInPicture(); } catch (e) {}
      return;
    }
    try {
      var p = v.requestPictureInPicture();
      if (p && p.catch) p.catch(function () { szToast("Picture in Picture is not available here"); });
    } catch (e) { szToast("Picture in Picture is not available here"); }
  }
  function toggleFullscreen() {
    var stage = $("szStage");
    var v = activeVideo();
    var isFs = false;
    try { isFs = typeof fsElement === "function" && !!fsElement(); } catch (e) {}
    if (isFs) {
      try { fsExit(); } catch (e) {}
      return;
    }
    if (stage && typeof fsRequest === "function") fsRequest(stage, v);
    else if (stage && stage.requestFullscreen) stage.requestFullscreen().catch(function () {});
    else if (v && v.requestFullscreen) v.requestFullscreen().catch(function () {});
    var rotate = $("szRotate");
    if (rotate) rotate.classList.add("hidden");
  }
  function shareMatch() {
    var slot = activeSlot();
    if (!slot) return;
    var m = slot.match;
    var url = location.origin + location.pathname + "?sportz=" + encodeURIComponent(m.slug || m.id);
    var text = "Watch " + m.title + " live on Shamim IPTV";
    if (navigator.share) {
      navigator.share({ title: m.title, text: text, url: url }).catch(function () {});
      return;
    }
    copyText(url).then(function () { szToast("Match link copied"); }).catch(function () { szToast(url); });
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select(); document.execCommand("copy");
        ta.remove(); resolve();
      } catch (e) { reject(e); }
    });
  }

  /* ---------------- UI visibility ---------------- */

  var uiTimer = null;
  function showUi() {
    var overlay = $("szOverlay");
    if (!overlay) return;
    overlay.classList.add("ui-visible");
    overlay.classList.remove("ui-hidden");
    clearTimeout(uiTimer);
    uiTimer = setTimeout(function () {
      if (!overlay.classList.contains("open")) return;
      var settings = $("szSettingsMenu");
      var quality = $("szQualityMenu");
      if (settings && !settings.classList.contains("hidden")) return;
      if (quality && !quality.classList.contains("hidden")) return;
      if (!$("szPicker") || !$("szPicker").classList.contains("hidden")) return;
      overlay.classList.add("ui-hidden");
      overlay.classList.remove("ui-visible");
    }, 4200);
  }
  function maybeRotatePrompt() {
    if (S.rotateShown) return;
    var touch = (window.matchMedia && window.matchMedia("(hover:none)").matches) || "ontouchstart" in window;
    if (!touch) return;
    if (window.innerWidth > 860 || window.innerHeight <= window.innerWidth) return;
    if (typeof fsElement === "function" && fsElement()) return;
    S.rotateShown = true;
    var el = $("szRotate");
    if (el) el.classList.remove("hidden");
    showUi();
  }

  /* ---------------- picker ---------------- */

  function pickerMatches() {
    var q = ($("szPickerSearch") ? $("szPickerSearch").value : "").trim().toLowerCase();
    var activeIds = S.slots.map(function (s) { return s.match.id; });
    return sortMatches(S.matches.filter(function (m) {
      if (!m.servers.length || activeIds.includes(m.id)) return false;
      if (!q) return true;
      return (m.title + " " + m.team1 + " " + m.team2 + " " + m.league).toLowerCase().indexOf(q) !== -1;
    }));
  }
  function renderPicker() {
    var box = $("szPickerList");
    if (!box) return;
    var list = pickerMatches();
    if (!list.length) {
      box.innerHTML = '<div class="sz-pick-empty">No more matches available right now.</div>';
      return;
    }
    box.innerHTML = list.slice(0, 80).map(function (m) {
      var badge = m.status === "live" ? "LIVE" : (m.status === "upcoming" ? whenLabel(m.startTs) : "FINISHED");
      return '<button type="button" class="sz-pick-item" data-sz-pick="' + esc(m.id) + '">' +
        '<img src="' + esc(logoSrc(m.logo1, m.team1)) + '" alt="" referrerpolicy="no-referrer">' +
        '<span class="sz-pick-copy"><b>' + esc(m.title) + "</b><span>" + esc(m.league) + " · " + esc(badge) + " · " + m.servers.length + " servers</span></span>" +
        '<span class="sz-pick-add"><i class="fa-solid fa-plus"></i></span></button>';
    }).join("");
    box.querySelectorAll("img").forEach(function (img, i) {
      var m = list[i];
      if (!m) return;
      img.addEventListener("error", function () { img.src = monogram(m.team1); });
    });
  }
  function openPicker() {
    if (S.slots.length >= MAX_SLOTS) { szToast("Maximum 4 screens already open"); return; }
    /* The picker lives outside the fullscreen element, so it would sit behind
       the top layer while fullscreen. Leave fullscreen first. */
    try { if (typeof fsElement === "function" && fsElement()) fsExit(); } catch (e) {}
    var picker = $("szPicker");
    if (!picker) return;
    var input = $("szPickerSearch");
    if (input) input.value = "";
    renderPicker();
    picker.classList.remove("hidden");
    picker.setAttribute("aria-hidden", "false");
    setTimeout(function () { try { input && input.focus(); } catch (e) {} }, 40);
  }
  function closePicker() {
    var picker = $("szPicker");
    if (!picker) return;
    picker.classList.add("hidden");
    picker.setAttribute("aria-hidden", "true");
  }

  /* ---------------- events ---------------- */

  function bind() {
    bindMini();
    /* Header tabs (/ , /Sportz , /Tools , /Movies) are wired by the page router
       in app.js — clicking them changes the URL and opens the right section. */

    var refresh = $("szRefreshBtn");
    if (refresh) refresh.addEventListener("click", function () { loadMatches(true); });

    var search = $("szSearch");
    if (search) search.addEventListener("input", applyQuery);
    var clear = $("szSearchClear");
    if (clear) clear.addEventListener("click", function () {
      if (search) search.value = "";
      applyQuery();
      try { search.focus(); } catch (e) {}
    });

    var cats = $("szCats");
    if (cats) cats.addEventListener("click", function (e) {
      var b = e.target.closest("[data-sz-cat]");
      if (!b) return;
      S.category = b.getAttribute("data-sz-cat");
      render();
    });
    var stats = $("szStatus");
    if (stats) stats.addEventListener("click", function (e) {
      var b = e.target.closest("[data-sz-stat]");
      if (!b) return;
      S.status = b.getAttribute("data-sz-stat");
      render();
    });
    var reset = $("szResetFilters");
    if (reset) reset.addEventListener("click", function () {
      S.category = "All"; S.status = "All"; S.query = "";
      if (search) search.value = "";
      var c = $("szSearchClear"); if (c) c.classList.add("hidden");
      render();
    });

    var grid = $("szGrid");
    if (grid) {
      grid.addEventListener("click", function (e) {
        var fav = e.target.closest("[data-sz-fav]");
        if (fav) {
          e.preventDefault(); e.stopPropagation();
          var fm = S.byId.get(fav.getAttribute("data-sz-fav"));
          if (fm) { toggleFav(fm); render(); }
          return;
        }
        var multiBtn = e.target.closest("[data-sz-multi]");
        var card = e.target.closest(".sz-card");
        if (!card) return;
        var id = multiBtn
          ? multiBtn.getAttribute("data-sz-multi")
          : card.getAttribute("data-sz-id");
        var match = S.byId.get(id);
        if (!match) return;
        /* Watch (or the card itself) opens the docked mini player, exactly like
           a channel on the home page. The grid button opens multi-screen. */
        if (multiBtn) openMatch(match, 0);
        else openMini(match, 0);
      });
      grid.addEventListener("keydown", function (e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        var card = e.target.closest(".sz-card");
        if (!card || e.target.closest("button")) return;
        e.preventDefault();
        var match = S.byId.get(card.getAttribute("data-sz-id"));
        if (match) openMini(match, 0);
      });
    }

    var back = $("szBack");
    if (back) back.addEventListener("click", closeOverlay);
    var closeAll = $("szCloseAll");
    if (closeAll) closeAll.addEventListener("click", closeOverlay);
    var reload = $("szReload");
    if (reload) reload.addEventListener("click", function () {
      var slot = activeSlot();
      if (slot) { slot.attempts = 0; loadSlot(slot, slot.serverIdx); showOsd("Reloading", "fa-rotate-right"); }
    });
    var add = $("szAddScreen");
    if (add) add.addEventListener("click", openPicker);
    var fs = $("szFs");
    if (fs) fs.addEventListener("click", toggleFullscreen);
    var settingsBtn = $("szSettingsBtn");
    if (settingsBtn) settingsBtn.addEventListener("click", function (e) { e.stopPropagation(); toggleSettings(); });
    var mute = $("szMuteBtn");
    if (mute) mute.addEventListener("click", toggleMute);
    var volume = $("szVolume");
    if (volume) volume.addEventListener("input", function () { setVolume(volume.value); });

    var screens = $("szScreens");
    if (screens) {
      screens.addEventListener("click", function (e) {
        var cell = e.target.closest(".sz-cell");
        if (!cell) return;
        var slot = slotById(cell.dataset.slot);
        if (!slot) return;
        var btn = e.target.closest("[data-act]");
        var unmute = e.target.closest(".sz-tap-unmute");
        if (unmute) {
          setActive(slot.id, true);
          var v = slot.video;
          v.muted = false;
          slot.needsUnmute = false;
          unmute.classList.add("hidden");
          try { v.play(); } catch (err) {}
          updateMuteIcon();
          return;
        }
        setActive(slot.id);
        showUi();
        if (!btn) return;
        e.stopPropagation();
        var act = btn.getAttribute("data-act");
        if (act === "mute") {
          if (slot.id !== S.activeId) setActive(slot.id, true);
          toggleMute();
        } else if (act === "server") {
          slot.attempts = 0;
          loadSlot(slot, slot.serverIdx + 1);
        } else if (act === "reload") {
          slot.attempts = 0;
          loadSlot(slot, slot.serverIdx);
        } else if (act === "close") {
          closeSlot(slot.id);
        } else if (act === "retry") {
          slot.attempts = 0;
          loadSlot(slot, slot.serverIdx + 1);
        }
      });
    }

    var chips = $("szServerChips");
    if (chips) chips.addEventListener("click", function (e) {
      var b = e.target.closest("[data-sz-srv]");
      if (!b) return;
      var slot = activeSlot();
      if (!slot) return;
      slot.attempts = 0;
      loadSlot(slot, Number(b.getAttribute("data-sz-srv")));
      showOsd("Server " + (Number(b.getAttribute("data-sz-srv")) + 1), "fa-server");
    });

    var settings = $("szSettingsMenu");
    if (settings) settings.addEventListener("click", function (e) {
      var b = e.target.closest("[data-act]");
      if (!b) return;
      var act = b.getAttribute("data-act");
      if (act === "quality") { hideMenus(); buildQualityMenu(); }
      else if (act === "aspect") { cycleAspect(); hideMenus(); }
      else if (act === "pip") { togglePip(); hideMenus(); }
      else if (act === "share") { shareMatch(); hideMenus(); }
    });

    var quality = $("szQualityMenu");
    if (quality) quality.addEventListener("click", function (e) {
      var b = e.target.closest("[data-sz-q]");
      if (!b) return;
      var slot = activeSlot();
      if (!slot) return;
      var idx = Number(b.getAttribute("data-sz-q"));
      var mode = quality.dataset.mode;
      if (mode === "hls" && slot.hls) {
        slot.hls.currentLevel = idx;
        var label = idx === -1 ? "Auto" : (slot.hls.levels[idx] && slot.hls.levels[idx].height ? slot.hls.levels[idx].height + "p" : "Auto");
        var qv = $("szQualityValue"); if (qv) qv.textContent = label;
      } else if (mode === "dash" && slot.dash) {
        if (idx === -1) slot.dash.setAutoSwitchQualityFor("video", true);
        else slot.dash.setQualityFor("video", idx);
        var qv2 = $("szQualityValue"); if (qv2) qv2.textContent = idx === -1 ? "Auto" : b.textContent.trim();
      }
      hideMenus();
      showOsd("Quality: " + b.textContent.trim(), "fa-sliders");
    });

    var overlay = $("szOverlay");
    if (overlay) {
      overlay.addEventListener("mousemove", showUi);
      overlay.addEventListener("touchstart", showUi, { passive: true });
      overlay.addEventListener("click", function (e) {
        if (!e.target.closest(".sz-menu") && !e.target.closest("#szSettingsBtn")) hideMenus();
        if (e.target.closest(".sz-ui button,.sz-menu,.sz-cell-bar,.sz-tap-unmute,.sz-rotate")) return;
        showUi();
      });
    }

    var stage = $("szStage");
    if (stage) stage.addEventListener("click", function (e) {
      if (e.target.closest("video")) return;
      var ui = $("szOverlay");
      if (!ui) return;
      if (ui.classList.contains("ui-visible")) showUi();
    });

    var picker = $("szPicker");
    if (picker) {
      picker.addEventListener("click", function (e) { if (e.target === picker) closePicker(); });
      var pc = $("szPickerClose"); if (pc) pc.addEventListener("click", closePicker);
      var pl = $("szPickerList"); if (pl) pl.addEventListener("click", function (e) {
        var b = e.target.closest("[data-sz-pick]");
        if (!b) return;
        var m = S.byId.get(b.getAttribute("data-sz-pick"));
        if (!m) return;
        addSlot(m, 0, true);
        closePicker();
        showUi();
      });
      var ps = $("szPickerSearch"); if (ps) ps.addEventListener("input", renderPicker);
    }

    var rfs = $("szRotateFs");
    if (rfs) rfs.addEventListener("click", toggleFullscreen);
    var rclose = $("szRotateClose");
    if (rclose) rclose.addEventListener("click", function () { $("szRotate").classList.add("hidden"); });

    document.addEventListener("fullscreenchange", syncFsIcon);
    document.addEventListener("webkitfullscreenchange", syncFsIcon);

    document.addEventListener("keydown", function (e) {
      if (!document.body.classList.contains("sz-playing")) return;
      var tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        var pickerEl = $("szPicker");
        if (pickerEl && !pickerEl.classList.contains("hidden")) { closePicker(); return; }
        var menu = $("szSettingsMenu");
        if (menu && !menu.classList.contains("hidden")) { hideMenus(); return; }
        closeOverlay();
      } else if (e.key === " " || e.key === "k") {
        var v = activeVideo();
        if (v) { e.preventDefault(); if (v.paused) v.play().catch(function () {}); else v.pause(); }
      } else if (e.key === "f") {
        toggleFullscreen();
      } else if (e.key === "m") {
        toggleMute();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        var av = activeVideo();
        if (!av) return;
        var next = Math.max(0, Math.min(100, Math.round(av.volume * 100) + (e.key === "ArrowUp" ? 5 : -5)));
        var slider = $("szVolume");
        if (slider) slider.value = String(next);
        setVolume(next);
      }
    });

    var liveTick = setInterval(function () {
      document.querySelectorAll("[data-sz-live]").forEach(function (el) {
        var ts = Number(el.getAttribute("data-sz-live")) || 0;
        el.textContent = elapsedLabel(ts);
      });
      if (document.body.classList.contains("sportz-mode") && !document.hidden && S.loaded && Date.now() - S.lastUpdated > 120000 && !S.loading) {
        loadMatches(false);
      }
      updateNote();
    }, 30000);
    window.addEventListener("beforeunload", function () { clearInterval(liveTick); });
  }
  function syncFsIcon() {
    var icon = $("szFs");
    var fs = false;
    try { fs = typeof fsElement === "function" && !!fsElement(); } catch (e) {}
    if (icon) icon.innerHTML = '<i class="fa-solid ' + (fs ? "fa-compress" : "fa-expand") + '"></i>';
    var miniIcon = $("szMiniFsIcon");
    if (miniIcon) miniIcon.className = "fa-solid " + (fs ? "fa-compress" : "fa-expand");
    var miniFull = $("szMiniFull");
    if (miniFull) miniFull.title = fs ? "Exit fullscreen" : "Fullscreen";
    if (fs) { var rotate = $("szRotate"); if (rotate) rotate.classList.add("hidden"); }
    setTimeout(showUi, 30);
  }

  /* ---------------- deep link ---------------- */

  function readDeepLink() {
    try {
      var params = new URLSearchParams(location.search);
      return String(params.get("sportz") || params.get("match") || "").trim();
    } catch (e) { return ""; }
  }
  function maybeOpenPending() {
    if (!S.pendingSlug) return;
    var wanted = S.pendingSlug;
    var m = S.matches.find(function (x) { return x.slug === wanted || x.id === wanted; });
    if (!m) return;
    S.pendingSlug = "";
    if (!document.body.classList.contains("sportz-mode")) {
      if (window.shamimRouter && typeof window.shamimRouter.go === "function") window.shamimRouter.go("sportz");
      else openPage();
    }
    setTimeout(function () { openMini(m, 0); }, 260);
  }

  /* ---------------- init ---------------- */

  /* The home page calls this before it starts a channel, so the docked Sportz
     mini player never plays audio underneath the main player. */
  window.shamimSportzPauseMini = function () {
    try { closeMini(); } catch (e) {}
  };
  /* Used by the header router (app.js) when /Sportz is opened or left. */
  window.shamimSportzOpen = function () {
    try { openPage(); } catch (e) {}
  };
  window.shamimSportzClose = function () {
    try {
      if (document.body.classList.contains("sz-playing")) closeOverlay();
      closeMini();
      closePage();
    } catch (e) {}
  };

  function init() {
    if (!$("sportzPage")) return;
    loadFavs();
    loadCache();
    try {
      if (typeof window.shamimSyncSportzLiveRow === "function") window.shamimSyncSportzLiveRow();
    } catch (e) {}
    bind();
    render();
    S.pendingSlug = readDeepLink();
    maybeOpenPending();
    /* The Home page now shows Sportz's live matches in its Live Events row, so
       refresh the feed in the background when there is no fresh cache. A deep
       link still opens the Sportz page and starts the requested match. */
    if (!S.matches.length || Date.now() - S.lastUpdated > 300000) loadMatches(false);
    if (S.pendingSlug) {
      if (window.shamimRouter && typeof window.shamimRouter.go === "function") window.shamimRouter.go("sportz");
      else openPage();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
