// Homepage playlist rows: one separate section per playlist, each scrolling
// right-to-left. Sections: Live Events + 5 admin playlists + Recents & Favs.
//
// Badges are the REAL stream status (ON / OFF / checking). For channels the
// main grid already knows, the exact SAME channel object is reused — so the
// homepage badge, the player, the main grid and the status cache can never
// disagree. Channels unique to a homepage row are probed only when they come
// into view, instead of hammering every one of the 600+ cards at page load.
(function () {
  "use strict";

  var RECENT_KEY = "shamim_last_watched_v1";
  var STATUS_KEY = "shamim_playlist_status_v4";
  var STATUS_TTL = 15 * 60 * 1000;
  // A failed live-event link often comes back within a couple of minutes.
  // Keep OFF short-lived so a recovered stream is not hidden for 15 minutes.
  var STATUS_OFF_TTL = 2 * 60 * 1000;
  var RECENT_LIMIT = 40;
  var LIVE_KEY = "__live_events__";
  var RECENT_TAB = "__recent_favs__";
  var MAX_PROBES = 8;

  // These three event links are permanently dead upstream. They are hidden
  // from every homepage row (and from recents/favs) so no one waits on an OFF
  // card that can never play. Kept here as IDs because the source playlists
  // are third-party and regenerate the entries on every update.
  var REMOVED_EVENT_IDS = [
    "pakistan-women-vs-sri-lanka-women-pakistan-women-s-tour-of-sri-lanka-2026-english",
    "day-4-atp-250-mifel-tennis-open-by-telcel-oppo-2026-english",
    "northeast-united-fc-vs-punjab-fc-mg-indian-super-league-2026-27"
  ];

  function isRemovedEvent(ch) {
    var id = ch && ch.id ? ch.id : "";
    return REMOVED_EVENT_IDS.indexOf(id) !== -1;
  }

  var LIVE_DEFS = [
    { name: "TapMad", url: typeof M3U_URL_TAPMAD !== "undefined" ? M3U_URL_TAPMAD : "https://gist.githubusercontent.com/albatr0ssss/3cff7a26be49b1d352c15f615067e7cd/raw/tapmad_bd.m3u", type: "m3u" },
    { name: "FanCode", url: typeof M3U_URL_FANCODE !== "undefined" ? M3U_URL_FANCODE : "https://raw.githubusercontent.com/sportlive18/Fancode-New-Auto-Update/refs/heads/main/fancode.m3u", type: "m3u" },
    { name: "FanCode BD", url: typeof M3U_URL_FANCODE_BD !== "undefined" ? M3U_URL_FANCODE_BD : "https://raw.githubusercontent.com/srhady/Fancode-bd/refs/heads/main/main_playlist.json", type: "json" },
    { name: "SonyLiv", url: typeof M3U_URL_SONYLIV !== "undefined" ? M3U_URL_SONYLIV : "https://srhady-sliv.hf.space/live.m3u", type: "m3u" }
  ];

  // Hosts that reject direct browser requests (CORS / Referer checks). The site
  // proxy supplies the headers and rewrites nested playlist URLs through itself.
  var PROXY_HOSTS = [
    "fancode.com",
    "tapmad.com",
    "akamaized.net",
    "githubusercontent.com",
    "103.151.60.184" // routed through the Vercel proxy, not Cloudflare
  ];

  var loaded = new Map();
  var sections = [];
  var scrollPaused = new WeakMap();
  var cardChannels = new WeakMap();
  var badgeCards = new Map(); // channel id -> cards currently on screen
  var statusCache = readJSON(STATUS_KEY, {});
  var probeQueue = [];
  var activeProbes = 0;
  var cardObserver = null;
  var sectionObserver = null;
  var mainMapSource = null;
  var mainMapCache = null;
  var mainMapLen = -1;
  // Big rows (the auto-update playlist has 1000+ entries) are appended in
  // small chunks so the main thread can paint between batches instead of
  // freezing while thousands of cards are built at once.
  var ROW_RENDER_CHUNK = 60;

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function readJSON(key, fallback) {
    try {
      var value = JSON.parse(localStorage.getItem(key));
      return value == null ? fallback : value;
    } catch (_) { return fallback; }
  }

  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }

  // Matches app.js slugify(), including Bengali names, so a homepage card and
  // the same channel in the main grid resolve to one and the same object.
  function slug(value) {
    return String(value || "chan")
      .toLowerCase()
      .replace(/[^a-z0-9\u0980-\u09FF]+/g, "-")
      .replace(/(^-|-$)/g, "");
  }

  function proxyBase() {
    return typeof STREAM_PROXY_BASE !== "undefined"
      ? STREAM_PROXY_BASE
      : "https://shamimiptv.pages.dev/api/proxy?url=";
  }

  function needsProxy(url) {
    try {
      var host = new URL(url).hostname.toLowerCase();
      return PROXY_HOSTS.some(function (suffix) {
        return host === suffix || host.endsWith("." + suffix);
      });
    } catch (_) { return false; }
  }

  function proxyBaseFor(url) {
    try {
      var host = new URL(url).hostname.toLowerCase();
      // KBTV's plain-HTTP host blocks Cloudflare egress but works through the
      // Vercel proxy, which also rewrites the HLS segments through itself.
      if (host === "103.151.60.184" && typeof ALT_PROXY_BASE !== "undefined") return ALT_PROXY_BASE;
    } catch (_) {}
    return proxyBase();
  }

  function prepareSources(urls) {
    return (urls || []).map(function (url) {
      if (!url || url.indexOf(proxyBase()) === 0 || url.indexOf(proxyBaseFor(url)) === 0) return url; // already proxied
      return needsProxy(url) ? proxyBaseFor(url) + encodeURIComponent(url) : url;
    });
  }

  function mainChannels() {
    return typeof CHANNELS !== "undefined" && Array.isArray(CHANNELS) ? CHANNELS : [];
  }

  function mainMap() {
    var arr = mainChannels();
    if (mainMapSource === arr && mainMapCache && mainMapLen === arr.length) return mainMapCache;
    var map = new Map();
    arr.forEach(function (ch) { if (ch && ch.id) map.set(ch.id, ch); });
    mainMapSource = arr;
    mainMapCache = map;
    mainMapLen = arr.length;
    return map;
  }

  function findMain(ch) {
    if (!ch || !ch.id) return null;
    return mainMap().get(ch.id) || null;
  }

  // Account favorites/history can point at channels that only exist in a
  // homepage row (not the main grid), so expose a lookup that covers both.
  window.shamimFindChannel = function (id) {
    if (!id) return null;
    var fromMain = mainMap().get(id);
    if (fromMain) return fromMain;
    var found = null;
    sections.forEach(function (section) {
      if (found) return;
      (section.channels || []).forEach(function (ch) {
        if (!found && ch && ch.id === id) found = ch;
      });
    });
    return found;
  };

  function tagSection(ch, tags) {
    if (!ch) return;
    if (!ch._sectionTags) ch._sectionTags = new Set();
    (tags || []).forEach(function (tag) { if (tag) ch._sectionTags.add(tag); });
  }

  // If the main grid has since loaded this channel, hand its real object to the
  // homepage card. That object already carries authoritative status, proof and
  // the app's own proxy handling.
  function resolveMain(ch) {
    if (!ch || ch._sharedWithMain) return ch;
    var main = findMain(ch);
    if (!main) return ch;
    tagSection(main, ch._sectionTags ? Array.from(ch._sectionTags) : []);
    main._sharedWithMain = true;
    return main;
  }

  function applyStatus(ch, entry) {
    ch.liveStatus = entry.status === "on" ? "on" : entry.status === "off" ? "off" : "checking";
    ch.verifiedUrl = entry.url || null;
    ch.verifiedAt = entry.ts || 0;
  }

  function enqueueProbe(ch, priority) {
    if (!ch || ch._sharedWithMain || ch.liveStatus !== "checking" || ch._queued) return;
    if (findMain(ch)) return; // main grid owns this channel's probe
    ch._queued = true;
    if (priority) probeQueue.unshift(ch);
    else probeQueue.push(ch);
    pumpProbeQueue();
  }

  function seedStatus(ch) {
    if (ch._sharedWithMain || findMain(ch)) return;
    if (ch.isOff) { ch.liveStatus = "off"; return; }
    var cached = statusCache[ch.id];
    var ttl = cached && cached.status === "off" ? STATUS_OFF_TTL : STATUS_TTL;
    if (cached && Date.now() - cached.ts < ttl) {
      applyStatus(ch, cached);
      return;
    }
    ch.liveStatus = "checking";
  }

  function makeChannel(source, skipStatus) {
    var tags = source.sourceTags;
    if (tags && !Array.isArray(tags) && typeof tags.forEach === "function") tags = Array.from(tags);
    var id = source.id || slug(source.name);
    var main = mainMap().get(id);

    if (main) {
      tagSection(main, tags);
      main._sharedWithMain = true;
      if (!skipStatus && main.liveStatus === "checking" && typeof window.enqueueProbe === "function") {
        window.enqueueProbe(main, true);
      }
      return main;
    }

    var ch = {
      id: id,
      name: source.name || "Unknown",
      logo: source.logo || "",
      group: source.group || "Others",
      sources: prepareSources(source.sources),
      sourceTags: new Set(tags || []),
      liveStatus: "checking",
      verifiedUrl: null,
      verifiedAt: 0,
      isOff: !!source.isOff,
      _sharedWithMain: false,
      _queued: false
    };
    tagSection(ch, tags);
    if (!skipStatus) seedStatus(ch);
    return ch;
  }

  function pumpProbeQueue() {
    while (probeQueue.length && activeProbes < MAX_PROBES) {
      var ch = probeQueue.shift();
      ch._queued = false;
      if (!ch || ch.liveStatus !== "checking") continue;

      // The main grid may have loaded while this card was waiting.
      var main = findMain(ch);
      if (main) {
        tagSection(main, Array.from(ch._sectionTags || []));
        main._sharedWithMain = true;
        updateBadge(main);
        continue;
      }
      if (!ch.sources.length) { ch.liveStatus = "off"; updateBadge(ch); continue; }

      activeProbes++;
      (async function () {
        var status = "off";
        var url = null;
        try {
          if (typeof probeRaceSources === "function") {
            var result = await probeRaceSources(ch.sources.slice(0, 2));
            if (result && result.ok) { status = "on"; url = result.rawUrl; }
          }
        } catch (_) {}
        applyStatus(ch, { status: status, url: url, ts: Date.now() });
        statusCache[ch.id] = { status: ch.liveStatus, url: ch.verifiedUrl, ts: ch.verifiedAt };
        writeJSON(STATUS_KEY, statusCache);
        if (findMain(ch)) {
          // Hand over to the authoritative object if it appeared mid-probe.
          var nowMain = findMain(ch);
          tagSection(nowMain, Array.from(ch._sectionTags || []));
          nowMain._sharedWithMain = true;
          updateBadge(nowMain);
        } else {
          updateBadge(ch);
        }
        activeProbes--;
        pumpProbeQueue();
      })();
    }
  }

  function statusLabel(status) {
    if (status === "on") return "ON";
    if (status === "off") return "OFF";
    return "•••";
  }

  function updateBadge(ch) {
    if (!ch || !ch.id) return;
    var cards = badgeCards.get(ch.id);
    if (!cards || !cards.length) return;
    for (var i = cards.length - 1; i >= 0; i--) {
      var card = cards[i];
      if (!card.isConnected) { cards.splice(i, 1); continue; }
      var badge = card.querySelector(".le-badge");
      if (!badge) continue;
      badge.className = "le-badge status-" + ch.liveStatus;
      badge.textContent = statusLabel(ch.liveStatus);
      badge.title = "Stream status: " + ch.liveStatus;
      card.classList.toggle("is-off", ch.liveStatus === "off");
    }
    if (!cards.length) badgeCards.delete(ch.id);
  }

  function registerCard(card, ch) {
    if (!card || !ch || !ch.id) return;
    var cards = badgeCards.get(ch.id);
    if (!cards) { cards = []; badgeCards.set(ch.id, cards); }
    cards.push(card);
  }

  function unregisterCard(card) {
    var ch = cardChannels.get(card);
    cardChannels.delete(card);
    if (!ch || !ch.id) return;
    var cards = badgeCards.get(ch.id);
    if (!cards) return;
    var i = cards.indexOf(card);
    if (i !== -1) cards.splice(i, 1);
    if (!cards.length) badgeCards.delete(ch.id);
  }

  // Let the main app update a homepage badge immediately after a forced recheck.
  window.updateLeBadge = updateBadge;

  // Main-grid probes call their own badge updater, which does not know about
  // homepage cards. This small mirror keeps both badge sets identical.
  function syncMainStatuses() {
    var needsRender = false;
    sections.forEach(function (section) {
      // Off-screen rows have no cards to update; they resolve their channels
      // fresh when they are scrolled into view. This keeps the 1.5s tick
      // proportional to what is actually on screen, not to every playlist.
      if (!section._visible || !section._rendered) return;
      var swapped = false;
      section.channels = (section.channels || []).map(function (ch) {
        var resolved = resolveMain(ch);
        if (resolved !== ch) { needsRender = true; swapped = true; }
        return resolved;
      });
      section.channels.forEach(function (ch) {
        if (ch._leStatus === ch.liveStatus) return;
        ch._leStatus = ch.liveStatus;
        updateBadge(ch);
      });
      if (swapped) needsRender = true;
    });
    if (needsRender) renderAll();
  }

  function manualParse(text, tag) {
    var byName = new Map();
    String(text || "").replace(/\r\n/g, "\n").split("\n").forEach(function (line) {
      line = line.trim();
      if (line.indexOf("#EXTINF") === 0) {
        var comma = line.lastIndexOf(",");
        var name = (comma === -1 ? "Unknown" : line.slice(comma + 1)).trim() || "Unknown";
        var logo = (line.match(/tvg-logo="([^"]*)"/) || [])[1] || "";
        var group = (line.match(/group-title="([^"]*)"/) || [])[1] || "Others";
        byName.set(name, makeChannel({ name: name, logo: logo, group: group, sources: [], sourceTags: [tag] }));
        return;
      }
      if (!line || line.charAt(0) === "#" || !/^https?:\/\//i.test(line)) return;
      var last = Array.from(byName.values()).pop();
      if (!last) {
        last = makeChannel({ name: "Unknown", sources: [], sourceTags: [tag] });
        byName.set(last.id, last);
      }
      if (last.sources.indexOf(line) === -1) last.sources.push(line);
    });
    return Array.from(byName.values()).filter(function (ch) { return ch.sources.length; });
  }

  async function loadPlaylist(definition) {
    var key = definition.name;
    if (loaded.has(key)) return loaded.get(key);
    var channels = [];
    try {
      var text;
      if (typeof window.toolsFetchText === "function") {
        text = await window.toolsFetchText(definition.url);
      } else {
        var response = await fetch(definition.url, { cache: "no-store" });
        if (!response.ok) throw new Error("HTTP " + response.status);
        text = await response.text();
      }
      if (definition.type === "json") {
        text = typeof window.jsonPlaylistToM3U === "function"
          ? window.jsonPlaylistToM3U(JSON.parse(text))
          : null;
        if (!text) throw new Error("no playable matches");
      }
      channels = typeof window.adminParse === "function"
        ? window.adminParse(text).map(makeChannel)
        : manualParse(text, key);
      channels.forEach(function (ch) { tagSection(ch, [key]); });
    } catch (error) {
      console.warn("Could not load " + key + ": " + error.message);
    }
    loaded.set(key, channels);
    pumpProbeQueue();
    return channels;
  }

  // Live matches from the Sportz feed are first-class Live Events cards. They
  // carry their match id so a click opens the docked Sportz player instead of
  // the ordinary channel player.
  function sportzLiveChannels() {
    if (typeof window.shamimSportzLiveMatches !== "function") return [];
    var out = [];
    try {
      (window.shamimSportzLiveMatches() || []).forEach(function (item) {
        if (!item || !item.name || !item.sources || !item.sources.length) return;
        var ch = makeChannel({
          id: item.id || ("sportz-" + (item.sportzMatchId || item.name)),
          name: item.name,
          logo: item.logo || "",
          group: item.group || "Sportz",
          sources: item.sources,
          sourceTags: ["Sportz"]
        }, true);
        ch.liveStatus = "on";
        ch.sportzMatchId = item.sportzMatchId;
        ch.sportzSlug = item.sportzSlug;
        ch.team1 = item.team1 || "";
        ch.team2 = item.team2 || "";
        ch.logo1 = item.logo1 || "";
        ch.logo2 = item.logo2 || "";
        out.push(ch);
      });
    } catch (error) {}
    return out;
  }

  function liveChannels() {
    var result = sportzLiveChannels();
    LIVE_DEFS.forEach(function (definition) {
      (loaded.get(definition.name) || []).forEach(function (channel) {
        if (!result.some(function (existing) { return existing.id === channel.id; })) result.push(channel);
      });
    });
    return result;
  }

  // The signed-in account keeps its own favorites and watch history; guests
  // keep the original keys. app.js exposes these resolvers.
  function recentStoreKey() {
    return typeof window.recentKey === "function" ? window.recentKey() : RECENT_KEY;
  }
  function favStoreKey() {
    if (typeof window.favKey === "function") return window.favKey();
    return typeof LS_FAV !== "undefined" ? LS_FAV : "obiram_favorites";
  }

  function recentAndFavoriteChannels() {
    var result = readJSON(recentStoreKey(), []).map(function (item) { return makeChannel(item, true); });
    var pool = mainChannels().slice();
    sections.forEach(function (section) {
      if (section.key === RECENT_TAB) return;
      (section.channels || []).forEach(function (ch) { pool.push(ch); });
    });

    readJSON(favStoreKey(), []).forEach(function (id) {
      var found = pool.find(function (ch) { return ch.id === id; });
      if (found && !result.some(function (ch) { return ch.id === found.id; })) {
        result.push(makeChannel(found, true));
      }
    });
    return result;
  }

  function recordRecent(channel) {
    if (!channel || !channel.name) return;
    var snapshot = makeChannel(channel, true);
    var list = readJSON(recentStoreKey(), []).filter(function (item) { return item.id !== snapshot.id; });
    list.unshift({
      id: snapshot.id,
      name: snapshot.name,
      logo: snapshot.logo,
      group: snapshot.group,
      sources: snapshot.sources,
      sourceTags: Array.from(snapshot.sourceTags || []),
      at: Date.now()
    });
    writeJSON(recentStoreKey(), list.slice(0, RECENT_LIMIT));
    var recents = sections.find(function (section) { return section.key === RECENT_TAB; });
    if (recents) renderSection(recents);
  }

  function setupRowScroll(row) {
    if (!row || scrollPaused.has(row)) return;
    scrollPaused.set(row, false);
    row.addEventListener("mouseenter", function () { scrollPaused.set(row, true); });
    row.addEventListener("mouseleave", function () { scrollPaused.set(row, false); });
    row.addEventListener("touchstart", function () { scrollPaused.set(row, true); }, { passive: true });
    row.addEventListener("touchend", function () {
      setTimeout(function () { scrollPaused.set(row, false); }, 2500);
    }, { passive: true });
  }

  function startGlobalScroll() {
    setInterval(function () {
      sections.forEach(function (section) {
        // Live Events stays still; only the playlist rows scroll on their own.
        if (section.key === LIVE_KEY) return;
        var row = section.row;
        if (!row || !row.children.length || scrollPaused.get(row)) return;
        var limit = row.scrollWidth - row.clientWidth;
        if (limit <= 0) return;
        if (row.scrollLeft >= limit - 2) row.scrollLeft = 0;
        else row.scrollBy({ left: 110, behavior: "smooth" });
      });
    }, 2400);
  }

  function leToast(message) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    setTimeout(function () { el.classList.remove("show"); }, 2200);
  }

  function setupCardObserver() {
    if (cardObserver || typeof IntersectionObserver !== "function") return;
    cardObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var ch = cardChannels.get(entry.target);
        cardObserver.unobserve(entry.target);
        if (!ch || ch.liveStatus !== "checking") return;
        if (ch._sharedWithMain) {
          if (typeof window.enqueueProbe === "function") window.enqueueProbe(ch, true);
        } else {
          enqueueProbe(ch, true);
        }
      });
    }, { rootMargin: "200px" });
  }

  function cardFor(channel) {
    var card = document.createElement("div");
    card.className = "le-card" + (channel.liveStatus === "off" ? " is-off" : "");
    card.dataset.leId = channel.id;
    var initials = channel.name.slice(0, 2).toUpperCase();
    function flagCell(logo, team) {
      var ini = String(team || "?").slice(0, 2).toUpperCase();
      return '<div class="le-team"><span class="le-flag"><img src="' + esc(logo) + '" alt="' + esc(team || "") + '" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML=\'<span class=&quot;chan-logo-fallback&quot;>' + esc(ini) + '</span>\'"></span>' +
        '<span class="le-team-name" title="' + esc(team || "") + '">' + esc(team || "") + "</span></div>";
    }
    var logoHtml;
    var dual = !!(channel.logo1 && channel.logo2);
    if (dual) {
      // Sportz matches: both teams side by side with names, Sportz-tab style.
      logoHtml = '<div class="le-flags">' + flagCell(channel.logo1, channel.team1) +
        '<span class="le-vs">VS</span>' + flagCell(channel.logo2, channel.team2) + "</div>";
    } else {
      logoHtml = channel.logo
        ? '<img src="' + esc(channel.logo) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML=\'<div class=&quot;chan-logo-fallback&quot;>' + esc(initials) + '</div>\'">'
        : '<div class="chan-logo-fallback">' + esc(initials) + "</div>";
    }
    card.innerHTML =
      '<div class="le-logo' + (dual ? " le-logo-dual" : " le-logo-single") + '"><span class="le-badge status-' + channel.liveStatus + '" title="Stream status: ' +
      channel.liveStatus + '">' + statusLabel(channel.liveStatus) + "</span>" + logoHtml + "</div>" +
      (dual ? "" : '<div class="le-name">' + esc(channel.name) + "</div>") +
      '<div class="le-group">' + esc(channel.group || "Others") + "</div>";
    card.addEventListener("click", function () {
      if (channel.sportzMatchId && typeof window.shamimSportzOpenMatch === "function") {
        window.shamimSportzOpenMatch(channel.sportzMatchId);
        return;
      }
      if (channel.liveStatus === "off") {
        // A cached OFF is only a snapshot. Tapping the card forces a fresh
        // proof instead of leaving a recovered live event hidden for minutes.
        delete statusCache[channel.id];
        writeJSON(STATUS_KEY, statusCache);
        if (channel._sharedWithMain && typeof window.recheckChannelStatus === "function") {
          window.recheckChannelStatus(channel);
        } else {
          channel.liveStatus = "checking";
          channel.verifiedUrl = null;
          channel.verifiedAt = 0;
          channel._queued = false;
          enqueueProbe(channel, true);
        }
        updateBadge(channel);
        leToast("Re-checking the OFF channel…");
        return;
      }
      // "checking" is not a verdict. Let the player do its own fresh proof so a
      // card is never dead just because the background sweep hasn't reached it.
      if (channel.liveStatus === "checking") {
        if (channel._sharedWithMain && typeof window.enqueueProbe === "function") {
          window.enqueueProbe(channel, true);
        } else {
          enqueueProbe(channel, true);
        }
      }
      if (typeof window.openPlayer === "function") window.openPlayer(channel);
      else leToast("Selected: " + channel.name);
    });
    cardChannels.set(card, channel);
    registerCard(card, channel);
    return card;
  }

  function sectionGroupName(ch) {
    var g = String((ch && ch.group) || "").trim();
    return g || "Other";
  }

  function sectionSourceChannels(section) {
    if (!section) return [];
    var channels;
    if (section.key === LIVE_KEY) channels = liveChannels();
    else if (section.key === RECENT_TAB) channels = recentAndFavoriteChannels();
    else channels = loaded.get(section.key) || [];

    return channels.map(resolveMain).filter(function (ch) {
      return ch && ch.sources && ch.sources.length && !isRemovedEvent(ch);
    });
  }

  function sectionChannels(section) {
    var all = sectionSourceChannels(section);
    if (!section) return all;
    return all.filter(function (ch) { return sectionMatches(section, ch); });
  }

  // Category chip + per-section search combine: search only looks inside the
  // selected group (or the whole playlist while "All" is active).
  function sectionMatches(section, ch) {
    if (!section) return true;
    if (section._group && section._group !== "__all__" && sectionGroupName(ch) !== section._group) return false;
    var q = section._query;
    if (q && String((ch && ch.name) || "").toLowerCase().indexOf(q) === -1) return false;
    return true;
  }

  function renderSectionSearch(section, all) {
    var box = section && section.search;
    if (!box) return;
    var show = !!(section._loaded && all && all.length);
    box.classList.toggle("hidden", !show);
  }

  function setupSectionSearch(section) {
    var input = section && section.searchInput;
    if (!input) return;
    var timer = null;
    input.addEventListener("input", function () {
      section._query = String(input.value || "").trim().toLowerCase();
      // Debounce: the auto-update row can hold 1000+ cards, so filter after the
      // visitor pauses instead of rebuilding the row on every keypress.
      clearTimeout(timer);
      timer = setTimeout(function () { renderSection(section); }, 180);
    });
  }

  // One chip per group-title inside this row (plus "All"). Chips use the same
  // .chip look as the header category bar and deliberately show no counts.
  function renderSectionChips(section, all) {
    var box = section && section.chips;
    if (!box) return;
    if (!section._loaded) {
      box.innerHTML = "";
      box.classList.add("hidden");
      return;
    }

    all = all || sectionSourceChannels(section);
    var seen = new Set();
    var groups = [];
    all.forEach(function (ch) {
      var g = sectionGroupName(ch);
      if (!seen.has(g)) { seen.add(g); groups.push(g); }
    });
    groups.sort(function (a, b) { return a.localeCompare(b, undefined, { sensitivity: "base" }); });

    if (section._group !== "__all__" && groups.indexOf(section._group) === -1) section._group = "__all__";
    if (groups.length < 2) {
      box.innerHTML = "";
      box.classList.add("hidden");
      return;
    }

    box.classList.remove("hidden");
    var chips = [{ key: "__all__", label: "All" }].concat(groups.map(function (g) {
      return { key: g, label: g };
    }));
    box.innerHTML = chips.map(function (c) {
      return '<button class="chip le-chip' + (c.key === section._group ? " active" : "") +
        '" type="button" data-group="' + esc(c.key) + '">' + esc(c.label) + "</button>";
    }).join("");

    box.querySelectorAll(".le-chip").forEach(function (btn) {
      btn.addEventListener("click", function () {
        section._group = btn.dataset.group || "__all__";
        section._dirty = false;
        renderSection(section);
      });
    });
  }

  function updateSectionCount(section) {
    if (!section) return;
    if (!section._loaded) {
      if (section.count) section.count.textContent = "";
      return;
    }
    var channels = sectionChannels(section);
    section.channels = channels;
    if (section.count) section.count.textContent = channels.length ? String(channels.length) : "";
  }

  function renderSection(section) {
    if (!section || !section.row) return;

    // Cancel any chunk loop still appending cards from a previous render.
    section._renderToken = (section._renderToken || 0) + 1;
    var token = section._renderToken;

    Array.from(section.row.children).forEach(function (card) {
      unregisterCard(card);
      if (cardObserver) cardObserver.unobserve(card);
    });
    section.row.innerHTML = "";
    section._rendered = true;
    section._dirty = false;

    if (!section._loaded) {
      section.channels = [];
      if (section.count) section.count.textContent = "";
      renderSectionChips(section, []);
      renderSectionSearch(section, []);
      section.row.innerHTML = '<div class="empty-state"><p>Loading…</p></div>';
      return;
    }

    var all = sectionSourceChannels(section);
    renderSectionChips(section, all);
    renderSectionSearch(section, all);
    var channels = all.filter(function (ch) { return sectionMatches(section, ch); });
    section.channels = channels;
    if (section.count) section.count.textContent = channels.length ? String(channels.length) : "";
    if (section.element) section.element.classList.remove("hidden");

    if (!channels.length) {
      section.row.innerHTML = '<div class="empty-state"><p>No channels found.</p></div>';
      return;
    }
    setupCardObserver();

    var i = 0;
    function appendChunk() {
      if (token !== section._renderToken) return;
      var frag = document.createDocumentFragment();
      var end = Math.min(i + ROW_RENDER_CHUNK, channels.length);
      for (; i < end; i++) {
        var channel = channels[i];
        var card = cardFor(channel);
        frag.appendChild(card);
        if (cardObserver && channel.liveStatus === "checking") cardObserver.observe(card);
      }
      section.row.appendChild(frag);
      setupRowScroll(section.row);
      if (i < channels.length) {
        if (typeof requestIdleCallback === "function") requestIdleCallback(appendChunk, { timeout: 250 });
        else setTimeout(appendChunk, 16);
      }
    }
    appendChunk();
  }

  function setupSectionObserver() {
    if (sectionObserver || typeof IntersectionObserver !== "function") return;
    sectionObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var section = null;
        for (var i = 0; i < sections.length; i++) {
          if (sections[i].element === entry.target) { section = sections[i]; break; }
        }
        if (!section) return;
        section._visible = entry.isIntersecting;
        if (entry.isIntersecting) {
          ensureSectionLoaded(section);
          if (section._dirty || !section._rendered) renderSection(section);
        }
      });
    }, { rootMargin: "600px 0px" });
  }

  // Admin playlists are only fetched when their row is close to the viewport.
  // Otherwise opening the site would fetch and parse every playlist (the
  // auto-update one alone adds 1000+ channels) before the visitor sees row 1.
  function ensureSectionLoaded(section) {
    if (!section || section._loaded || section._loading || !section._definition) return;
    section._loading = true;
    loadPlaylist(section._definition).then(function () {
      section._loading = false;
      section._loaded = true;
      refreshSection(section);
      // Favorites can live in a playlist row that loads later; recompute the
      // recents/favorites row once more data is available.
      var recents = sections.find(function (item) { return item.key === RECENT_TAB; });
      if (recents && recents !== section) refreshSection(recents);
    });
  }

  function observeSections() {
    setupSectionObserver();
    if (!sectionObserver) return;
    sections.forEach(function (section) {
      if (section.element) sectionObserver.observe(section.element);
    });
  }

  // A row below the fold keeps its data but does not build cards until it is
  // scrolled near the viewport. This is the difference between ~1700 cards on
  // first paint and only the handful of rows actually on screen.
  function refreshSection(section) {
    if (!section) return;
    section._dirty = true;
    if (!sectionObserver || section._visible) renderSection(section);
    else updateSectionCount(section);
  }

  function renderAll() {
    sections.forEach(refreshSection);
  }

  function createSection(key, label, afterElement) {
    var element = document.createElement("section");
    element.className = "row live-events-section playlist-row-section";
    element.innerHTML =
      '<div class="live-events-header">' +
        '<h2 class="le-label"><span class="le-dot"></span><span class="le-title">' + esc(label) + '</span>' +
        ' <span class="le-count"></span></h2>' +
        '<div class="le-chips hidden"></div>' +
        '<label class="le-search hidden">' +
          '<i class="fa-solid fa-magnifying-glass"></i>' +
          '<input type="search" placeholder="Search…" aria-label="Search channels">' +
        '</label>' +
      "</div>" +
      '<div class="live-events-body"><div class="row-scroll"></div></div>';
    afterElement.parentNode.insertBefore(element, afterElement.nextSibling);

    var section = {
      key: key,
      label: label,
      element: element,
      row: element.querySelector(".row-scroll"),
      count: element.querySelector(".le-count"),
      chips: element.querySelector(".le-chips"),
      search: element.querySelector(".le-search"),
      searchInput: element.querySelector(".le-search input"),
      channels: [],
      _group: "__all__",
      _query: "",
      _loaded: key === RECENT_TAB,
      _loading: false,
      _definition: null,
      _visible: false,
      _rendered: false,
      _dirty: true,
      _renderToken: 0
    };
    sections.push(section);
    setupRowScroll(section.row);
    setupSectionSearch(section);
    return section;
  }

  function hookSiteFunctions() {
    var baseOpen = window.openPlayer;
    if (typeof baseOpen === "function") {
      window.openPlayer = function (channel) {
        recordRecent(channel);
        return baseOpen.apply(this, arguments);
      };
    }
    var baseAdmin = window.adminPlayChannel;
    if (typeof baseAdmin === "function") {
      window.adminPlayChannel = function (channel) {
        recordRecent(channel);
        return baseAdmin.apply(this, arguments);
      };
    }
    // Central play path used by the grid, prev/next and resume, so the
    // "last played" record stays correct even when a channel is switched
    // without going through openPlayer().
    var basePlay = window.playChannel;
    if (typeof basePlay === "function") {
      window.playChannel = function (channel) {
        recordRecent(channel);
        return basePlay.apply(this, arguments);
      };
    }

    var live = sections.find(function (section) { return section.key === LIVE_KEY; });
    var baseRender = window.renderLiveEventsRow;
    if (typeof baseRender === "function" && live) {
      window.renderLiveEventsRow = function () {
        var result = baseRender.apply(this, arguments);
        if (typeof window.stopLiveEventsAutoScroll === "function") window.stopLiveEventsAutoScroll();
        live.element.classList.remove("hidden");
        renderSection(live);
        return result;
      };
    }
    var baseSync = window.syncLiveEventsVisibility;
    if (typeof baseSync === "function") {
      window.syncLiveEventsVisibility = function () {
        var result = baseSync.apply(this, arguments);
        sections.forEach(function (section) {
          if (section.element) section.element.classList.remove("hidden");
        });
        return result;
      };
    }
  }

  // ---- always auto-play the last watched channel on page load ----
  function lastPlayedSnapshot() {
    var list = readJSON(recentStoreKey(), []);
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (item && item.sources && item.sources.length) return item;
    }
    return null;
  }

  function removeAutoplayUnmute() {
    var btn = document.getElementById("autoplayUnmute");
    if (btn) btn.remove();
  }

  // Browsers usually refuse to start sound without a user gesture. When that
  // happens we still show the picture (muted) and offer one tap to unmute.
  function showAutoplayUnmute() {
    if (typeof cvUserMuted !== "undefined" && cvUserMuted) return; // muted on purpose
    if (document.getElementById("autoplayUnmute")) return;
    var btn = document.createElement("button");
    btn.id = "autoplayUnmute";
    btn.className = "autoplay-unmute";
    btn.type = "button";
    btn.innerHTML = '<i class="fa-solid fa-volume-xmark"></i>Turn on sound';
    btn.addEventListener("click", function () {
      var video = document.getElementById("main-hybrid-video-node");
      var muteBtn = document.getElementById("cv-mute-btn");
      if (video && video.muted && muteBtn) muteBtn.click();
      else if (video) video.muted = false;
      removeAutoplayUnmute();
    });
    document.body.appendChild(btn);
  }

  function watchAutoplaySound() {
    var video = document.getElementById("main-hybrid-video-node");
    if (!video) return;
    function sync() {
      if (video.muted) showAutoplayUnmute();
      else removeAutoplayUnmute();
    }
    video.addEventListener("volumechange", sync);
    setTimeout(function () { video.removeEventListener("volumechange", sync); }, 45000);
    setTimeout(sync, 1200);
  }

  function autoPlayLastChannel() {
    if (typeof window.openPlayer !== "function") return;
    if (typeof currentChannel !== "undefined" && currentChannel) return; // already playing
    var snapshot = lastPlayedSnapshot();
    if (!snapshot) return;

    // Prefer the main-grid object when it has loaded: it carries the freshest
    // verified stream and the app's own probe/proxy handling.
    var channel = findMain(snapshot) || makeChannel(snapshot, true);
    try {
      window.openPlayer(channel);
    } catch (e) {
      return;
    }
    leToast("Resuming your last channel…");
    watchAutoplaySound();
  }

  // Wait briefly for the main playlist so the fresh channel object is used,
  // but never block auto-play on a slow network.
  function scheduleAutoPlayLastChannel() {
    var tries = 0;
    function wait() {
      if (typeof currentChannel !== "undefined" && currentChannel) return;
      if (mainChannels().length || tries >= 24) { autoPlayLastChannel(); return; }
      tries++;
      setTimeout(wait, 250);
    }
    setTimeout(wait, 400);
  }

  function init() {
    var liveElement = document.getElementById("liveEventsSection");
    var liveRow = document.getElementById("liveEventsRow");
    if (!liveElement || !liveRow) return;

    document.querySelectorAll(".live-event-tab-nav").forEach(function (nav) { nav.remove(); });
    liveElement.classList.remove("hidden");
    var liveSection = {
      key: LIVE_KEY,
      label: "Live Events",
      element: liveElement,
      row: liveRow,
      count: document.getElementById("leCount"),
      chips: document.getElementById("leChips"),
      search: liveElement.querySelector(".le-search"),
      searchInput: liveElement.querySelector(".le-search input"),
      channels: [],
      _group: "__all__",
      _query: "",
      _loaded: true,
      _loading: false,
      _definition: null,
      _visible: false,
      _rendered: false,
      _dirty: true,
      _renderToken: 0
    };
    sections = [liveSection];
    setupSectionSearch(liveSection);
    // app.js and sportz.js call this after playlist/status changes so the
    // Live Events row stays in sync without duplicating its renderer.
    window.shamimRefreshLiveEventsSection = function () {
      refreshSection(liveSection);
    };

    var anchor = liveElement;
    if (typeof ADMIN_PLAYLISTS !== "undefined" && Array.isArray(ADMIN_PLAYLISTS)) {
      ADMIN_PLAYLISTS.forEach(function (definition) {
        var section = createSection(definition.name, definition.name, anchor);
        section._definition = definition;
        anchor = section.element;
      });
    }
    var recentSection = createSection(RECENT_TAB, "Last Watched & Favs", anchor);
    setupRowScroll(liveRow);
    startGlobalScroll();
    setupCardObserver();
    hookSiteFunctions();
    // Favorites/history can change from the grid, the account panel or a
    // backup import; keep the "Last Watched & Favs" row in sync immediately.
    ["shamim:favorites-changed", "shamim:account-data-changed"].forEach(function (name) {
      document.addEventListener(name, function () {
        var recents = sections.find(function (section) { return section.key === RECENT_TAB; });
        if (recents) renderSection(recents);
      });
    });
    observeSections();
    // Very old browsers without IntersectionObserver cannot lazy-load safely;
    // fall back to loading every row up front.
    if (!sectionObserver) sections.forEach(ensureSectionLoaded);
    refreshSection(liveSection);
    refreshSection(recentSection);

    // Live Events is above the fold, so it loads immediately. Every admin row
    // loads only when it approaches the viewport (see ensureSectionLoaded).
    var pending = LIVE_DEFS.map(function (definition) {
      return loadPlaylist(definition).then(function () {
        liveSection._loaded = true;
        refreshSection(liveSection);
      });
    });

    Promise.allSettled(pending).then(function () {
      syncMainStatuses();
      renderAll();
    });
    setInterval(syncMainStatuses, 1500);
    scheduleAutoPlayLastChannel();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
