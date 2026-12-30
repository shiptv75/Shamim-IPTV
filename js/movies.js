/* =========================================================
   Shamim IPTV — Movies section
   Browse / search / detail / player for MovieLinkBD + MovieBox.
   All upstream requests go through /api/movies (same origin).
   ========================================================= */
(function () {
  'use strict';

  var API = '/api/movies';
  var state = {
    source: 'all',
    category: 'all',
    year: 'all',
    cards: [],
    mbRows: null,
    tmdbRows: null,
    detail: null,
    episodes: [],
    episodeIndex: 0,
    hls: null,
    initialized: false,
    active: false,
    loading: false,
    skipSeconds: 0,
    muted: false,
    volume: 1,
    genreFor: null,
    currentKey: '',
    currentCard: null,
    pendingResume: null,
    _lastHistPos: -99,
    isSeries: false,
    _introDone: false
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtTime(sec) {
    if (!sec && sec !== 0) return '00:00';
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function wrap() { return $('moviesPage'); }
  function statusEl() { return $('mvStatus'); }
  function browseEl() { return $('mvBrowse'); }
  function detailEl() { return $('mvDetail'); }
  function playerEl() { return $('mvPlayer'); }
  function videoEl() { return $('mvVideo'); }
  function progressEl() { return $('mvProgress'); }
  function volumeEl() { return $('mvVolume'); }

  function setStatus(message, isError) {
    var el = statusEl();
    if (!el) return;
    if (!message) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = message;
    el.classList.remove('hidden');
    el.classList.toggle('is-error', !!isError);
  }

  function posterHtml(item, cls) {
    var p = item && (item.poster || item.backdrop || item.image);
    if (p && /^https?:\/\//i.test(p)) {
      return '<img src="' + esc(p) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\'">';
    }
    return '<span class="mv-no-poster"><i class="fa-solid fa-film"></i></span>';
  }

  function badgeHtml(item) {
    var bits = [];
    if (item.quality) bits.push('<span class="mv-badge q">' + esc(item.quality) + '</span>');
    if (item.language) bits.push('<span class="mv-badge lang">' + esc(item.language) + '</span>');
    if (item.type) bits.push('<span class="mv-badge type">' + esc(item.type) + '</span>');
    if (item.year) bits.push('<span class="mv-badge year">' + esc(item.year) + '</span>');
    if (item.rating) bits.push('<span class="mv-badge rate"><i class="fa-solid fa-star"></i> ' + esc(item.rating) + '</span>');
    var srcLabel = { mlbd: 'MLBD', mb: 'MovieBox', tmdb: 'TMDB' }[item.source];
    if (srcLabel) bits.push('<span class="mv-badge src src-' + esc(item.source) + '">' + srcLabel + '</span>');
    return bits.join('');
  }

  // category label + icon
  function catLabel(cat) {
    var map = { all: 'All', movie: 'Movie', series: 'Series', anime: 'Anime', drama: 'Drama' };
    return map[cat] || cat;
  }

  // ---------------- year filter ----------------
  function cardYear(c) {
    if (c && c.year) return String(c.year).slice(0, 4);
    var m = String((c && c.title) || '').match(/\((\d{4})\)/);
    return m ? m[1] : '';
  }

  function fillYearOptions(list) {
    var sel = $('mvYear');
    if (!sel) return;
    var seen = {};
    (list || []).forEach(function (c) { var y = cardYear(c); if (y) seen[y] = 1; });
    var years = Object.keys(seen).sort().reverse();
    if (years.indexOf(state.year) < 0) state.year = 'all';
    sel.innerHTML = '<option value="all">All Years</option>' + years.map(function (y) {
      return '<option value="' + y + '"' + (y === state.year ? ' selected' : '') + '>' + y + '</option>';
    }).join('');
    sel.value = state.year;
  }

  // Category + year filtering and trending/top/new-release sorting.
  // skipCat=true for server-genre lists (Action/Comedy pages are pre-filtered).
  function applyFilters(list, skipCat) {
    var filtered = (list || []).slice();
    if (state.category !== 'all' && !skipCat) {
      filtered = filtered.filter(function (c) {
        var t = String(c.type || '').toLowerCase();
        var title = String(c.title || '').toLowerCase();
        var lang = String(c.language || '').toLowerCase();
        var views = Number(c.views && c.views.replace ? c.views.replace(/[^0-9.]/g, '') : 0) || 0;
        if (state.category === 'trending') return true; // sorted below by views
        if (state.category === 'top') return true; // sorted below by views
        if (state.category === 'new-release') return true;
        if (state.category === 'bollywood') return /hindi|bollywood/.test(lang) || lang === 'hi' || /bollywood|hind[ai]/i.test(title);
        if (state.category === 'action') return /action/.test(title) || /action/.test(t);
        if (state.category === 'comedy') return /comedy/.test(title) || /comedy/.test(t);
        if (state.category === 'drama') return /drama/.test(t) || /drama/.test(title);
        if (state.category === 'movie') return /movie|film/.test(t) && !/series|tv|show/.test(t);
        if (state.category === 'series') return /series|tv|show/.test(t);
        if (state.category === 'anime') return /anime/.test(t);
        return true;
      });
      if (state.category === 'trending' || state.category === 'top') {
        filtered.sort(function (a, b) {
          var va = Number(a.views && a.views.replace ? a.views.replace(/[^0-9.]/g, '') : 0) || 0;
          var vb = Number(b.views && b.views.replace ? b.views.replace(/[^0-9.]/g, '') : 0) || 0;
          return vb - va;
        });
      } else if (state.category === 'new-release') {
        filtered.sort(function (a, b) {
          var da = new Date(a.updated || '').getTime() || 0;
          var db = new Date(b.updated || '').getTime() || 0;
          return db - da;
        });
      }
    }
    if (state.year && state.year !== 'all') {
      filtered = filtered.filter(function (c) { return cardYear(c) === state.year; });
    }
    return filtered;
  }

  // ---------------- Last Watched history ----------------
  var HIST_KEY = 'shamim_movies_history_v1';

  function loadHistory() {
    try {
      var h = JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
      return Array.isArray(h) ? h : [];
    } catch (e) { return []; }
  }

  function saveHistory(list) {
    try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, 40))); } catch (e) {}
  }

  function latestEntryFor(detailKey) {
    var list = loadHistory().filter(function (h) { return h.detailKey === detailKey && h.position > 5; });
    list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    return list[0] || null;
  }

  function resumePositionFor(epIndex, ep) {
    if (state.pendingResume && state.pendingResume.detailKey === state.currentKey &&
        state.pendingResume.epIndex === epIndex && state.pendingResume.position > 5) {
      return state.pendingResume.position;
    }
    if (!state.currentKey) return 0;
    var list = loadHistory();
    for (var i = 0; i < list.length; i++) {
      var h = list[i];
      if (h.detailKey !== state.currentKey) continue;
      if (h.epIndex === epIndex || (ep && h.epLabel === ep.label)) {
        if (h.position > 5 && (!h.duration || h.position < h.duration - 30)) return h.position;
      }
    }
    return 0;
  }

  function applyResumeSeek(v, ep) {
    var pos = resumePositionFor(state.episodeIndex, ep);
    if (!(pos > 5)) return;
    // Seek only once per episode play: loadeddata + playing both fire, and
    // re-seeking on every "playing" event stalls the stream at the resume point.
    var guardKey = state.currentKey + '|' + state.episodeIndex + '|' + pos;
    if (state._resumeDone === guardKey) return;
    state._resumeDone = guardKey;
    function seekNow() {
      try {
        if (v.duration && pos < v.duration - 30) v.currentTime = pos;
      } catch (e) {}
    }
    if (v.duration) seekNow();
    else {
      var onMeta = function () { seekNow(); v.removeEventListener('loadedmetadata', onMeta); };
      v.addEventListener('loadedmetadata', onMeta);
    }
  }

  function saveProgress() {
    var v = videoEl();
    if (!v || !state.currentKey || !v.duration || v.duration < 60) return;
    if (!v.currentTime || v.currentTime < 5) return;
    var eps = state.episodes || [];
    var ep = eps[state.episodeIndex] || {};
    var entry = {
      key: state.currentKey + '|' + state.episodeIndex + '|' + (ep.label || ''),
      detailKey: state.currentKey,
      source: (state.currentCard && state.currentCard.source) || state.source,
      title: (state.detail && state.detail.title) || (state.currentCard && state.currentCard.title) || 'Untitled',
      poster: (state.detail && state.detail.poster) || (state.currentCard && state.currentCard.poster) || '',
      slug: (state.currentCard && state.currentCard.slug) || '',
      id: (state.currentCard && state.currentCard.id) || '',
      type: (state.currentCard && state.currentCard.type) || '',
      tmdbId: (state.currentCard && state.currentCard.tmdbId) || '',
      epIndex: state.episodeIndex,
      epLabel: ep.label || ('Episode ' + (state.episodeIndex + 1)),
      position: Math.round(v.currentTime),
      duration: Math.round(v.duration),
      pct: v.duration ? Math.min(100, Math.round((v.currentTime / v.duration) * 100)) : 0,
      updatedAt: Date.now()
    };
    var list = loadHistory().filter(function (h) { return h.key !== entry.key; });
    if (v.currentTime < v.duration - 30) list.unshift(entry);
    saveHistory(list);
    state._lastHistPos = v.currentTime;
  }

  function continueEntries() {
    var list = loadHistory();
    var byDetail = {};
    list.forEach(function (h) {
      if (!h.detailKey || !(h.position > 5)) return;
      if (!byDetail[h.detailKey] || (h.updatedAt || 0) > (byDetail[h.detailKey].updatedAt || 0)) byDetail[h.detailKey] = h;
    });
    return Object.keys(byDetail).map(function (k) { return byDetail[k]; })
      .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); }).slice(0, 12);
  }

  function renderContinue() {
    var el = $('mvContinue');
    if (!el) return;
    var d = detailEl();
    if (d && !d.classList.contains('hidden')) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    var entries = continueEntries();
    if (!entries.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    var html = '<div class="mv-continue-head"><h2><i class="fa-solid fa-clock-rotate-left"></i>Continue Watching</h2>' +
      '<button type="button" class="mv-cont-clear" id="mvContClear">Clear all</button></div>' +
      '<div class="mv-continue-scroll">';
    entries.forEach(function (h, i) {
      var meta = esc(h.epLabel || '') +
        (h.duration ? ' &bull; ' + fmtTime(h.position) + ' / ' + fmtTime(h.duration) : '') +
        (h.pct ? ' &bull; ' + h.pct + '%' : '');
      html += '<button type="button" class="mv-cont-card" data-cont="' + i + '">' +
        '<span class="mv-cont-thumb">' +
          (h.poster && /^https?:\/\//i.test(h.poster)
            ? '<img src="' + esc(h.poster) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\'">'
            : '<span class="mv-no-poster"><i class="fa-solid fa-film"></i></span>') +
          '<span class="mv-cont-play"><i class="fa-solid fa-play"></i></span>' +
          '<span class="mv-cont-remove" data-remove="' + i + '" title="Remove" role="button"><i class="fa-solid fa-xmark"></i></span>' +
        '</span>' +
        '<span class="mv-cont-title">' + esc(h.title) + '</span>' +
        '<span class="mv-cont-meta">' + meta + '</span>' +
        '<span class="mv-cont-bar"><i style="width:' + Math.min(100, Math.max(0, h.pct || 0)) + '%"></i></span>' +
        '</button>';
    });
    html += '</div>';
    el.innerHTML = html;
    el.classList.remove('hidden');
    Array.prototype.forEach.call(el.querySelectorAll('.mv-cont-card'), function (btn) {
      btn.addEventListener('click', function () { resumeEntry(entries[+btn.dataset.cont]); });
    });
    Array.prototype.forEach.call(el.querySelectorAll('.mv-cont-remove'), function (rm) {
      rm.addEventListener('click', function (e) {
        e.stopPropagation();
        var h = entries[+rm.dataset.remove];
        if (!h) return;
        saveHistory(loadHistory().filter(function (x) { return x.detailKey !== h.detailKey; }));
        renderContinue();
      });
    });
    var clear = $('mvContClear');
    if (clear) clear.addEventListener('click', function () { saveHistory([]); renderContinue(); });
  }

  async function resumeEntry(h) {
    if (!h) return;
    var card;
    if (h.source === 'tmdb') {
      card = { source: 'tmdb', tmdbId: h.tmdbId || h.id, id: h.tmdbId || h.id, title: h.title, poster: h.poster, type: h.type };
    } else if (h.source === 'mb') {
      card = { source: 'mb', id: h.id, title: h.title, poster: h.poster, type: h.type };
    } else {
      card = { source: 'mlbd', slug: h.slug, id: h.id, title: h.title, poster: h.poster, type: h.type };
    }
    state.pendingResume = h;
    await openDetail(card);
    if (state.currentKey === h.detailKey) playEpisode(h.epIndex || 0);
    state.pendingResume = null;
  }

  // ---------------- browse ----------------
  function renderCards(cards) {
    var el = browseEl();
    if (!el) return;
    detailEl().classList.add('hidden');
    browseEl().classList.remove('hidden');

    fillYearOptions(cards);
    // apply category + year filter + sort (server-genre results are pre-filtered by category)
    var fromGenre = state.genreFor === state.category && (state.category === 'action' || state.category === 'comedy');
    var filtered = applyFilters(cards, fromGenre);

    if (!filtered || !filtered.length) {
      el.innerHTML = '<div class="mv-empty"><i class="fa-solid fa-magnifying-glass"></i><h3>No titles found</h3><p>Try a different category, year or source.</p></div>';
      renderContinue();
      renderFavorites();
      return;
    }
    var html = '<div class="mv-grid">';
    var showFav = !!movieFavKey();
    filtered.forEach(function (c, i) {
      var favEntry = showFav ? favEntryFromCard(c) : null;
      var isFav = favEntry ? isMovieFav(favEntry.fid) : false;
      html += '<button class="mv-card" type="button" data-index="' + i + '">' +
        '<span class="mv-poster">' + posterHtml(c) + '<span class="mv-badges">' + badgeHtml(c) + '</span>' +
        (favEntry ? '<span class="mv-fav-btn' + (isFav ? ' is-fav' : '') + '" data-fid="' + esc(favEntry.fid) + '" data-index="' + i + '" title="Favorites"><i class="fa-' + (isFav ? 'solid' : 'regular') + ' fa-heart"></i></span>' : '') +
        '<span class="mv-play-ico"><i class="fa-solid fa-play"></i></span></span>' +
        '<span class="mv-card-title">' + esc(c.title) + '</span>' +
        (c.updated ? '<span class="mv-card-meta">' + esc(c.updated) + '</span>' : '') +
        '</button>';
    });
    html += '</div>';
    el.innerHTML = html;
    Array.prototype.forEach.call(el.querySelectorAll('.mv-card'), function (btn) {
      btn.addEventListener('click', function () { openDetail(filtered[+btn.dataset.index]); });
    });
    if (showFav) {
      Array.prototype.forEach.call(el.querySelectorAll('.mv-fav-btn[data-index]'), function (favEl) {
        favEl.addEventListener('click', function (ev) {
          ev.stopPropagation();
          toggleMovieFav(favEntryFromCard(filtered[+favEl.dataset.index]));
        });
      });
    }
    renderContinue();
    renderFavorites();
  }

  function renderMbRows(rows) {
    var el = browseEl();
    if (!el) return;
    detailEl().classList.add('hidden');
    browseEl().classList.remove('hidden');
    state.mbRows = rows || [];
    if (state.source === 'tmdb') state.tmdbRows = rows || [];
    var allFlat = [];
    (rows || []).forEach(function (row) { (row.items || []).forEach(function (c) { allFlat.push(c); }); });
    fillYearOptions(allFlat);
    var clickCards = [];
    var html = '';
    (rows || []).forEach(function (row) {
      var items = applyFilters(row.items || [], false);
      if (!items.length) return;
      html += '<section class="mv-row"><div class="mv-row-head"><h2>' + esc(row.title) + '</h2></div><div class="mv-row-scroll">';
      items.forEach(function (c) {
        var idx = clickCards.length;
        clickCards.push(c);
        html += '<button class="mv-card mv-card-row" type="button" data-index="' + idx + '">' +
          '<span class="mv-poster">' + posterHtml(c) + '<span class="mv-badges">' + badgeHtml(c) + '</span>' +
          '<span class="mv-play-ico"><i class="fa-solid fa-play"></i></span></span>' +
          '<span class="mv-card-title">' + esc(c.title) + '</span></button>';
      });
      html += '</div></section>';
    });
    state.cards = clickCards;
    el.innerHTML = html || '<div class="mv-empty"><i class="fa-solid fa-film"></i><h3>No titles found</h3><p>Try a different category, year or source.</p></div>';
    Array.prototype.forEach.call(el.querySelectorAll('.mv-card'), function (btn) {
      btn.addEventListener('click', function () { openDetail(clickCards[+btn.dataset.index]); });
    });
    renderContinue();
  }

  async function api(action, params) {
    var qs = new URLSearchParams();
    qs.set('action', action);
    Object.keys(params || {}).forEach(function (k) {
      if (params[k] != null && params[k] !== '') qs.set(k, params[k]);
    });
    var r = await fetch(API + '?' + qs.toString(), { credentials: 'omit' });
    var text = await r.text();
    var data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Movies service returned an invalid response.'); }
    if (!r.ok || data.ok === false) throw new Error((data && data.error) || ('Request failed (' + r.status + ')'));
    return data;
  }

  // Merge cards from several sources, de-duplicated by source + id/slug.
  function mergeCards(lists) {
    var seen = {};
    var out = [];
    (lists || []).forEach(function (list) {
      (list || []).forEach(function (c) {
        var k = (c.source || '') + '|' + (c.slug || c.id || c.tmdbId || c.title);
        if (seen[k]) return;
        seen[k] = 1;
        out.push(c);
      });
    });
    return out;
  }

  async function safeApi(action, params) {
    try { return await api(action, params); } catch (e) { return null; }
  }

  function flattenRows(rows) {
    var out = [];
    (rows || []).forEach(function (r) { (r.items || []).forEach(function (c) { out.push(c); }); });
    return out;
  }

  // MovieBox genre filtering from its home catalog (genre field / title keywords).
  async function mbGenreCards(cat) {
    var h = await safeApi('mb-home', {});
    if (!h) return [];
    return flattenRows(h.rows).filter(function (c) {
      var hay = ((c.genre || '') + ' ' + String(c.title || '')).toLowerCase();
      return hay.indexOf(cat) >= 0;
    });
  }

  async function loadBrowse(query) {
    if (state.loading) return;
    state.loading = true;
    setStatus(query ? 'Searching…' : 'Loading catalog…');
    var b0 = browseEl();
    if (b0) b0.innerHTML = '';
    try {
      state.genreFor = null;
      state.mbRows = null;
      state.tmdbRows = null;
      if (query) {
        // Search every source in parallel and merge the results.
        var sr = await Promise.all([
          safeApi('mlbd-search', { q: query }),
          safeApi('mb-search', { q: query }),
          safeApi('tmdb-search', { q: query })
        ]);
        state.cards = mergeCards(sr.map(function (r) { return r && r.cards; }));
        renderCards(state.cards);
      } else if (state.category === 'action' || state.category === 'comedy') {
        // Genre lists are server-filtered per source, then merged.
        var gid = state.category === 'action' ? '28' : '35';
        var gr = await Promise.all([
          safeApi('mlbd-genre', { g: state.category }),
          safeApi('tmdb-discover', { g: gid }),
          mbGenreCards(state.category)
        ]);
        state.cards = mergeCards([gr[0] && gr[0].cards, gr[1] && gr[1].cards, gr[2]]);
        state.genreFor = state.category;
        renderCards(state.cards);
      } else {
        // Home: merge MovieLinkBD + MovieBox + TMDB into one grid.
        var hr = await Promise.all([
          safeApi('mlbd-home', {}),
          safeApi('mb-home', {}),
          safeApi('tmdb-home', {})
        ]);
        state.cards = mergeCards([
          hr[0] && hr[0].cards,
          flattenRows(hr[1] && hr[1].rows),
          flattenRows(hr[2] && hr[2].rows)
        ]);
        renderCards(state.cards);
      }
      setStatus(state.cards.length ? '' : 'No titles found. Try a different search.');
    } catch (e) {
      setStatus(e.message || 'Unable to load movies.', true);
    } finally {
      state.loading = false;
    }
  }

  // ---------------- Favorites (logged-in users only) ----------------
  var MOVIES_FAV_BASE = 'shamim_movies_favs_v1';

  function favUsername() {
    try { if (typeof window.shamimCurrentUser === 'function') return window.shamimCurrentUser(); } catch (e) {}
    try {
      var tok = localStorage.getItem('shamim_auth_token_v1');
      var ses = JSON.parse(localStorage.getItem('shamim_session_v1') || 'null');
      return (tok && ses && ses.u) ? String(ses.u) : null;
    } catch (e) { return null; }
  }

  function movieFavKey() {
    try { if (typeof window.moviesFavKey === 'function') return window.moviesFavKey(); } catch (e) {}
    var u = favUsername();
    return u ? MOVIES_FAV_BASE + '::u:' + String(u).trim().toLowerCase() : null;
  }

  function loadMovieFavs() {
    var k = movieFavKey();
    if (!k) return [];
    try { var a = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(a) ? a.filter(function (f) { return f && f.fid; }) : []; } catch (e) { return []; }
  }

  function saveMovieFavs(list) {
    var k = movieFavKey();
    if (!k) return;
    try { localStorage.setItem(k, JSON.stringify(list.slice(0, 500))); } catch (e) {}
  }

  function favIdFor(c) {
    c = c || {};
    var part = c.slug || (c.tmdbId ? String(c.tmdbId) : '') || c.id || '';
    return (c.source || '') + '|' + part;
  }

  function favEntryFromCard(c) {
    c = c || {};
    return {
      fid: favIdFor(c),
      source: c.source || '',
      slug: c.slug || '',
      tmdbId: c.tmdbId ? String(c.tmdbId) : '',
      mediaType: c.mediaType || '',
      id: String(c.id || ''),
      title: c.title || 'Untitled',
      poster: c.poster || c.backdrop || '',
      type: c.type || '',
      year: c.year || cardYear(c)
    };
  }

  function isMovieFav(fid) {
    return loadMovieFavs().some(function (f) { return f.fid === fid; });
  }

  function syncMovieFavs() {
    var tok = '';
    try { tok = localStorage.getItem('shamim_auth_token_v1') || ''; } catch (e) {}
    if (!tok) return;
    fetch('/api/auth?action=sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok },
      body: JSON.stringify({ moviesFavorites: loadMovieFavs() })
    }).catch(function () {});
  }

  function favAsCard(h) {
    if (h.source === 'tmdb') return { source: 'tmdb', tmdbId: h.tmdbId || h.id, id: h.id || h.tmdbId, title: h.title, poster: h.poster, backdrop: h.poster, type: h.type, mediaType: h.mediaType, year: h.year };
    if (h.source === 'mb') return { source: 'mb', id: h.id, title: h.title, poster: h.poster, type: h.type, year: h.year };
    return { source: 'mlbd', slug: h.slug, id: h.id, title: h.title, poster: h.poster, type: h.type, year: h.year };
  }

  function updateDetailFavBtn() {
    var btn = $('mvFavBtn');
    if (!btn) return;
    var on = isMovieFav(btn.dataset.fid);
    btn.classList.toggle('is-fav', on);
    btn.innerHTML = '<i class="fa-' + (on ? 'solid' : 'regular') + ' fa-heart"></i> ' + (on ? 'Favorited' : 'Add to Favorites');
  }

  function refreshFavButtons() {
    Array.prototype.forEach.call(document.querySelectorAll('.mv-fav-btn'), function (el) {
      var on = isMovieFav(el.dataset.fid);
      el.classList.toggle('is-fav', on);
      var ic = el.querySelector('i');
      if (ic) ic.className = 'fa-' + (on ? 'solid' : 'regular') + ' fa-heart';
    });
  }

  function toggleMovieFav(entry) {
    if (!movieFavKey() || !entry || !entry.fid) return;
    var list = loadMovieFavs();
    var idx = -1;
    for (var i = 0; i < list.length; i++) { if (list[i].fid === entry.fid) { idx = i; break; } }
    if (idx >= 0) list.splice(idx, 1); else list.unshift(entry);
    saveMovieFavs(list);
    syncMovieFavs();
    refreshFavButtons();
    updateDetailFavBtn();
    renderFavorites();
  }

  function renderFavorites() {
    var el = $('mvFavorites');
    if (!el) return;
    var d = detailEl();
    if (d && !d.classList.contains('hidden')) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    var favs = loadMovieFavs();
    if (!movieFavKey() || !favs.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    var html = '<div class="mv-continue-head"><h2><i class="fa-solid fa-heart"></i>My Favorites</h2>' +
      '<button type="button" class="mv-cont-clear" id="mvFavClear">Clear all</button></div>' +
      '<div class="mv-row-scroll">';
    favs.forEach(function (f, i) {
      html += '<button class="mv-card mv-card-row" type="button" data-favindex="' + i + '">' +
        '<span class="mv-poster">' + posterHtml(f) + '<span class="mv-badges">' + badgeHtml(f) + '</span>' +
        '<span class="mv-fav-btn is-fav" data-favindex="' + i + '" data-fid="' + esc(f.fid) + '" title="Remove from favorites"><i class="fa-solid fa-heart"></i></span>' +
        '<span class="mv-play-ico"><i class="fa-solid fa-play"></i></span></span>' +
        '<span class="mv-card-title">' + esc(f.title) + '</span></button>';
    });
    html += '</div>';
    el.innerHTML = html;
    el.classList.remove('hidden');
    Array.prototype.forEach.call(el.querySelectorAll('.mv-card[data-favindex]'), function (btn) {
      btn.addEventListener('click', function () { openDetail(favAsCard(favs[+btn.dataset.favindex])); });
    });
    Array.prototype.forEach.call(el.querySelectorAll('.mv-fav-btn'), function (favEl) {
      favEl.addEventListener('click', function (ev) {
        ev.stopPropagation();
        toggleMovieFav(favs[+favEl.dataset.favindex]);
      });
    });
    var clear = $('mvFavClear');
    if (clear) clear.addEventListener('click', function () {
      saveMovieFavs([]);
      syncMovieFavs();
      renderFavorites();
      refreshFavButtons();
      updateDetailFavBtn();
    });
  }

  // ---------------- detail ----------------
  function showDetail(detail, episodes, notice) {
    var b = browseEl();
    var d = detailEl();
    if (!b || !d) return;
    b.classList.add('hidden');
    d.classList.remove('hidden');
    var eps = episodes || [];
    state.episodes = eps;
    state.isSeries = String(detail.type || '').toLowerCase().indexOf('series') >= 0;

    var epHtml = eps.length
      ? '<div class="mv-ep-grid">' + eps.map(function (e, i) {
          return '<button class="mv-ep' + (i === state.episodeIndex ? ' active' : '') + '" type="button" data-ep="' + i + '"><i class="fa-solid fa-play"></i><span>' + esc(e.label || ('Episode ' + (i + 1))) + '</span></button>';
        }).join('') + '</div>'
      : '';

    var resumeEntry = latestEntryFor(state.currentKey);
    var resumeHtml = resumeEntry
      ? '<button class="mv-secondary" type="button" id="mvResumeBtn"><i class="fa-solid fa-clock-rotate-left"></i> Resume ' + esc(resumeEntry.epLabel || '') + ' &bull; ' + fmtTime(resumeEntry.position) + '</button>'
      : '';
    var favEntry = null;
    var favHtml = '';
    if (movieFavKey()) {
      favEntry = favEntryFromCard({
        source: (state.currentCard && state.currentCard.source) || '',
        slug: (state.currentCard && state.currentCard.slug) || '',
        tmdbId: (state.currentCard && state.currentCard.tmdbId) || '',
        mediaType: detail.mediaType || (state.currentCard && state.currentCard.mediaType) || '',
        id: (state.currentCard && state.currentCard.id) || '',
        title: detail.title || '',
        poster: detail.poster || detail.backdrop || '',
        type: detail.type || (state.currentCard && state.currentCard.type) || '',
        year: detail.year || ''
      });
      var favOn = isMovieFav(favEntry.fid);
      favHtml = '<button class="mv-secondary mv-fav-detail' + (favOn ? ' is-fav' : '') + '" type="button" id="mvFavBtn" data-fid="' + esc(favEntry.fid) + '"><i class="fa-' + (favOn ? 'solid' : 'regular') + ' fa-heart"></i> ' + (favOn ? 'Favorited' : 'Add to Favorites') + '</button>';
    }
    var playLabel = eps.length > 1 ? 'Play Episode 1' : (eps.length ? 'Play Now' : 'Stream unavailable');
    d.innerHTML =
      '<div class="mv-detail-top"><button class="mv-back" type="button" id="mvBack"><i class="fa-solid fa-arrow-left"></i> Back to browse</button></div>' +
      '<div class="mv-detail-main">' +
        '<div class="mv-detail-poster">' + posterHtml(detail) + '</div>' +
        '<div class="mv-detail-info">' +
          '<h1>' + esc(detail.title || 'Untitled') + '</h1>' +
          '<div class="mv-detail-badges">' + badgeHtml(detail) + '</div>' +
          (detail.description ? '<p class="mv-desc">' + esc(detail.description) + '</p>' : '') +
          (detail.cast && detail.cast.length ? '<p class="mv-cast"><strong>Cast:</strong> ' + esc(detail.cast.join(', ')) + '</p>' : '') +
          (detail.languages ? '<p class="mv-cast"><strong>Subtitles:</strong> ' + esc(detail.languages) + '</p>' : '') +
          '<div class="mv-detail-actions">' +
            '<button class="mv-primary" type="button" id="mvPlayMain"' + (eps.length ? '' : ' disabled') + '><i class="fa-solid fa-play"></i> ' + playLabel + '</button>' +
            resumeHtml +
            favHtml +
            (detail.trailer ? '<button class="mv-secondary" type="button" id="mvTrailer"><i class="fa-brands fa-youtube"></i> Trailer</button>' : '') +
          '</div>' +
          (notice ? '<p class="mv-notice">' + esc(notice) + '</p>' : '') +
        '</div>' +
      '</div>' +
      (epHtml ? '<div class="mv-ep-block"><h2>Episodes <span>' + eps.length + '</span></h2>' + epHtml + '</div>' : '');

    $('mvBack').addEventListener('click', function () {
      d.classList.add('hidden');
      b.classList.remove('hidden');
      renderContinue();
      renderFavorites();
    });
    $('mvPlayMain').addEventListener('click', function () { playEpisode(0); });
    var rb = $('mvResumeBtn');
    if (rb) rb.addEventListener('click', function () { playEpisode(resumeEntry.epIndex || 0); });
    var fb = $('mvFavBtn');
    if (fb && favEntry) fb.addEventListener('click', function () { toggleMovieFav(favEntry); });
    var tr = $('mvTrailer');
    if (tr) tr.addEventListener('click', function () {
      window.open('https://www.youtube.com/watch?v=' + encodeURIComponent(detail.trailer), '_blank', 'noopener');
    });
    Array.prototype.forEach.call(d.querySelectorAll('.mv-ep'), function (btn) {
      btn.addEventListener('click', function () { playEpisode(+btn.dataset.ep); });
    });
    renderContinue();
    renderFavorites();
  }

  async function openDetail(card) {
    if (!card) return;
    setStatus('Opening…');
    try {
      if (card.source === 'mlbd' || state.source === 'mlbd') {
        var slug = card.slug || ('/' + (card.type || 'movie').toLowerCase() + '/' + card.id);
        var det = await api('mlbd-detail', { slug: slug });
        state.detail = det;
        setStatus('Loading streams…');
        var st = await api('mlbd-stream', { token: det.playerToken });
        var eps = st.episodes && st.episodes.length ? st.episodes : (st.master ? [{ label: st.title || 'Movie', number: 0, master: st.master, mp4: st.mp4 }] : []);
        state.currentKey = 'mlbd|' + slug;
        state.currentCard = { source: 'mlbd', slug: slug, id: card.id || slug.split('/').pop(), title: card.title || '', poster: card.poster || det.poster || '', type: card.type || '' };
        showDetail({
          title: det.title || st.title || card.title,
          poster: det.poster || st.poster || card.poster,
          quality: card.quality,
          language: card.language,
          type: card.type,
          trailer: det.trailer,
          description: ''
        }, eps, st.notready ? 'This stream is still being prepared. Try again shortly.' : '');
      } else if (card.source === 'tmdb' || state.source === 'tmdb') {
        var mediaType = card.mediaType || (String(card.type || '').toLowerCase().indexOf('series') >= 0 ? 'tv' : 'movie');
        var td = await api('tmdb-detail', { type: mediaType, id: card.tmdbId || String(card.id || '').replace(/^tmdb-/, '') });
        state.detail = td.detail;
        var det2 = td.detail;
        det2.languages = det2.language;
        state.currentKey = 'tmdb|' + det2.tmdbId;
        state.currentCard = { source: 'tmdb', tmdbId: det2.tmdbId, id: String(det2.tmdbId), title: det2.title || card.title || '', poster: det2.poster || card.poster || '', type: det2.type || card.type || '' };
        var eps2 = [];
        var notice2 = '';
        if (!det2.imdbId) {
          notice2 = 'No IMDb ID found for this title, so addon streams are unavailable.';
        } else if (mediaType === 'tv') {
          // Series episodes stream lazily per episode (Stremio id tt...:season:episode).
          (det2.seasons || []).forEach(function (sn) {
            for (var ei = 1; ei <= Math.min(sn.episodes || 0, 100); ei++) {
              eps2.push({ label: 'S' + sn.season + ' E' + ei, stremioId: det2.imdbId + ':' + sn.season + ':' + ei, master: '', mp4: '' });
              if (eps2.length >= 250) break;
            }
          });
          if (!eps2.length) notice2 = 'No episodes listed for this series.';
        } else {
          setStatus('Checking streams…');
          var sst = await api('stremio-stream', { type: 'movie', id: det2.imdbId });
          eps2 = (sst.streams || []).map(function (s) {
            return { label: (s.quality || s.name || 'Stream'), master: s.type === 'hls' ? s.url : '', mp4: s.type === 'mp4' ? s.url : '' };
          });
          notice2 = sst.notice || '';
        }
        showDetail(det2, eps2, notice2);
      } else {
        var md = await api('mb-detail', { id: card.id });
        state.detail = md.detail;
        setStatus('Checking streams…');
        var ms = await api('mb-stream', { id: card.id });
        var items = (ms.streams || []).map(function (s) {
          return { label: (s.resolution ? s.resolution + 'p' : (s.name || 'Stream')), master: s.url, mp4: s.type === 'mp4' ? s.url : '' };
        });
        state.currentKey = 'mb|' + card.id;
        state.currentCard = { source: 'mb', id: card.id, title: (md.detail && md.detail.title) || card.title || '', poster: (md.detail && (md.detail.poster || md.detail.backdrop)) || card.poster || '', type: (md.detail && md.detail.type) || card.type || '' };
        showDetail(md.detail, items, ms.notice || '');
      }
      setStatus('');
    } catch (e) {
      setStatus(e.message || 'Unable to open this title.', true);
    }
  }

  // ---------------- player ----------------
  function destroyHls() {
    try { if (state.hls) { state.hls.destroy(); state.hls = null; } } catch (e) {}
  }

  function openPlayer() {
    var ov = $('mvPlayer');
    if (!ov) return;
    ov.classList.remove('hidden');
    document.body.classList.add('mv-player-open');
  }

  function closePlayer() {
    saveProgress();
    if (state._uiTimer) { clearTimeout(state._uiTimer); state._uiTimer = null; }
    var box0 = playerBox();
    if (box0) box0.classList.remove('ui-hidden');
    var ov = $('mvPlayer');
    if (!ov) return;
    destroyHls();
    closeQualityMenu();
    var v = $('mvVideo');
    if (v) { try { v.pause(); } catch (e) {} v.removeAttribute('src'); try { v.load(); } catch (e) {} }
    ov.classList.add('hidden');
    document.body.classList.remove('mv-player-open');
  }

  function updateProgress() {
    var v = videoEl();
    var p = progressEl();
    var cur = $('mvTimeCurrent');
    var dur = $('mvTimeDuration');
    if (!v) return;
    rememberFurthest();
    if (cur) cur.textContent = fmtTime(v.currentTime);
    if (dur) dur.textContent = fmtTime(v.duration);
    if (p && v.duration) {
      var pct = (v.currentTime / v.duration) * 100;
      p.value = isNaN(pct) ? 0 : pct;
    }
    updateSkipButton();
  }

  // ---------- Auto-hide player UI ----------
  var UI_HIDE_DELAY = 2500;

  function playerBox() {
    var ov = $('mvPlayer');
    return ov ? ov.querySelector('.mv-player-box') : null;
  }

  function showPlayerUi() {
    var box = playerBox();
    if (box) box.classList.remove('ui-hidden');
    scheduleUiHide();
  }

  function scheduleUiHide() {
    if (state._uiTimer) { clearTimeout(state._uiTimer); state._uiTimer = null; }
    var v = videoEl();
    // While paused (or quality menu open) keep controls visible.
    if (!v || v.paused) return;
    var qm = $('mvQualityMenu');
    if (qm && !qm.classList.contains('hidden')) return;
    state._uiTimer = setTimeout(function () {
      var box = playerBox();
      var vv = videoEl();
      var menu = $('mvQualityMenu');
      if (box && vv && !vv.paused && !(menu && !menu.classList.contains('hidden'))) {
        box.classList.add('ui-hidden');
      }
    }, UI_HIDE_DELAY);
  }

  function seekTo(pct) {
    var v = videoEl();
    var p = progressEl();
    if (!v || !p || !v.duration) return;
    var sec = (pct / 100) * v.duration;
    v.currentTime = sec;
  }

  function setVolume(val) {
    var v = videoEl();
    if (!v) return;
    v.volume = val;
    state.volume = val;
    var el = volumeEl();
    if (el) el.value = Math.round(val * 100);
    state.muted = val === 0;
    var tag = $('mvMuteTag');
    if (tag) tag.classList.toggle('hidden', !state.muted);
  }

  function toggleMute() {
    var v = videoEl();
    if (!v) return;
    state.muted = !state.muted;
    v.muted = state.muted;
    var el = volumeEl();
    if (el) el.value = state.muted ? 0 : Math.round(state.volume * 100);
    var tag = $('mvMuteTag');
    if (tag) tag.classList.toggle('hidden', !state.muted);
  }

  // Skip Intro (series only): standard opening window, CineNova-style.
  // Sources carry no intro markers, so the button shows from 5s to 85s into
  // an episode and seeks to the end of the intro when clicked.
  var INTRO_START = 5;
  var INTRO_END = 85;

  function updateSkipButton() {
    var btn = $('mvSkipIntro');
    if (!btn) return;
    var v = videoEl();
    var show = !!(v && state.isSeries && !state._introDone && v.duration > 180 &&
      v.currentTime >= INTRO_START && v.currentTime < INTRO_END);
    btn.classList.toggle('hidden', !show);
    if (show) btn.textContent = 'Skip Intro +' + Math.ceil(INTRO_END - v.currentTime) + 's';
  }

  // ---------- Quality + subtitles ----------
  function currentLevels() {
    try {
      if (state.hls && state.hls.levels && state.hls.levels.length) return state.hls.levels;
    } catch (e) {}
    return [];
  }

  function buildQualityMenu() {
    var menu = $('mvQualityMenu');
    var btn = $('mvBtnQuality');
    if (!menu || !btn) return;
    var levels = currentLevels();
    var ep = ((state.episodes || [])[state.episodeIndex]) || {};
    var hasMaster = !!ep.master;
    // Always visible during playback (menu explains single-level streams).
    btn.classList.remove('hidden');
    if (!levels.length) {
      var note = (state.hls || hasMaster)
        ? 'This stream has a single quality level (no alternatives to switch to).'
        : 'Quality switching is only available for HLS streams.';
      menu.innerHTML = '<div class="mv-q-note">' + esc(note) + '</div>';
      btn.textContent = 'Quality';
      return;
    }
    var cur = -1;
    try { cur = state.hls.currentLevel; } catch (e) {}
    var html = '<button type="button" class="mv-q-item' + (cur === -1 ? ' active' : '') + '" data-level="-1"><span>Auto</span><span>' + (levels[cur] ? esc(levels[cur].height + 'p') : '') + '</span></button>';
    levels.forEach(function (lv, i) {
      var label = (lv.height ? lv.height + 'p' : 'Level ' + (i + 1)) + (lv.bitrate ? ' · ' + Math.round(lv.bitrate / 1000) + ' kbps' : '');
      html += '<button type="button" class="mv-q-item' + (i === cur ? ' active' : '') + '" data-level="' + i + '"><span>' + esc(label) + '</span>' + (i === cur ? '<i class="fa-solid fa-check"></i>' : '') + '</button>';
    });
    menu.innerHTML = html;
    btn.textContent = 'Quality' + (cur >= 0 && levels[cur] && levels[cur].height ? ' ' + levels[cur].height + 'p' : '');
    Array.prototype.forEach.call(menu.querySelectorAll('.mv-q-item'), function (it) {
      it.addEventListener('click', function () {
        var lvl = parseInt(it.dataset.level, 10);
        try { state.hls.currentLevel = lvl; } catch (e) {}
        menu.classList.add('hidden');
        buildQualityMenu();
      });
    });
  }

  function refreshHlsUi() {
    buildQualityMenu();
    updateCcButton();
  }

  // Loading overlay: show briefly, but never stay stuck on screen.
  // Manifest/playing events usually hide it; this timer is the safety net
  // (and also hides it once playback is clearly underway).
  function showLoading(ms) {
    var load = $('mvPlayerLoading');
    if (!load) return;
    load.classList.remove('hidden');
    if (state._loadTimer) clearTimeout(state._loadTimer);
    state._loadTimer = setTimeout(function () {
      load.classList.add('hidden');
    }, ms || 5000);
  }

  function hideLoading() {
    var load = $('mvPlayerLoading');
    if (load) load.classList.add('hidden');
    if (state._loadTimer) { clearTimeout(state._loadTimer); state._loadTimer = null; }
  }

  function closeQualityMenu() {
    var menu = $('mvQualityMenu');
    if (menu) menu.classList.add('hidden');
  }

  function updateCcButton() {
    var btn = $('mvBtnCC');
    if (!btn) return;
    var v = videoEl();
    var hasSubs = true;
    try {
      var ep0 = ((state.episodes || [])[state.episodeIndex]) || {};
      if (state.hls && state.hls.subtitleTracks && state.hls.subtitleTracks.length) hasSubs = true;
      else if (v && v.textTracks && v.textTracks.length) hasSubs = true;
      else if (ep0.subs && ep0.subs.length) hasSubs = true;
      else if (state.hls) hasSubs = false;
      else if (state.currentCard) hasSubs = false;
    } catch (e) {}
    btn.classList.toggle('hidden', !hasSubs);
    var showing = false;
    try {
      if (v && v.textTracks) {
        for (var i = 0; i < v.textTracks.length; i++) {
          if (v.textTracks[i].mode === 'showing') { showing = true; break; }
        }
      }
    } catch (e) {}
    btn.textContent = showing ? 'CC On' : 'CC Off';
    btn.classList.toggle('active', showing);
  }

  function skipIntro() {
    var v = videoEl();
    if (!v) return;
    state._introDone = true;
    try { v.currentTime = Math.min(INTRO_END, (v.duration || INTRO_END) - 1); } catch (e) {}
    var btn = $('mvSkipIntro');
    if (btn) btn.classList.add('hidden');
  }

  // Remember the furthest played position; after any error-recovery seek the
  // player to this point so buffering/media errors never rewind playback.
  function rememberFurthest() {
    var v = videoEl();
    if (!v) return;
    if (!state._furthest || v.currentTime > state._furthest) state._furthest = v.currentTime;
  }

  function restoreFurthest(v) {
    var pos = state._furthest || 0;
    if (!(pos > 5) || !v.duration) return;
    try {
      if (v.currentTime < pos - 1) v.currentTime = pos;
    } catch (e) {}
  }

  function showStreamError() {
    hideLoading();
    var foot = $('mvPlayerFoot');
    if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. Try another title or check back later.</span>';
  }

  async function playEpisode(index) {
    saveProgress();
    state._furthest = 0;
    state._resumeDone = '';
    state._introDone = false;
    var eps = state.episodes || [];
    if (!eps.length) return;
    index = (index + eps.length) % eps.length;
    state.episodeIndex = index;
    var ep = eps[index];
    // TMDB series episodes resolve their Stremio stream on demand.
    if (ep.stremioId && !ep.mp4 && !ep.master) {
      setStatus('Loading stream…');
      var st2 = null;
      try { st2 = await api('stremio-stream', { type: 'series', id: ep.stremioId }); } catch (e2) {}
      var first = st2 && st2.streams && st2.streams[0];
      if (!first) { setStatus('No stream available for this episode.', true); return; }
      if (first.type === 'hls') ep.master = first.url; else ep.mp4 = first.url;
      setStatus('');
    }
    // Prefer HLS when available (enables Quality/CC); fall back to direct MP4.
    var hlsUrl = ep.master;
    var mp4Url = ep.mp4;
    if (hlsUrl) {
      playEpisodeHls(index);
      return;
    }
    if (mp4Url) {
      openPlayer();
      var v = videoEl();
      var load = $('mvPlayerLoading');
      var title = $('mvPlayerTitle');
      var sub = $('mvPlayerSub');
      var skipBtn = $('mvSkipIntro');
      if (!v) return;
      if (title) title.textContent = (state.detail && state.detail.title ? state.detail.title + ' — ' : '') + (ep.label || ('Episode ' + (index + 1)));
      if (sub) sub.textContent = (eps.length > 1 ? (index + 1) + ' / ' + eps.length + ' — ' : '') + (ep.label || 'Episode');
      if (skipBtn) skipBtn.classList.add('hidden');
      if (load) load.classList.remove('hidden');
      showLoading(5000);
      destroyHls();
      v.muted = state.muted;
      v.volume = state.volume;
      var mp4FellBack = false;
      function mp4Ready() { applyResumeSeek(v, ep); restoreFurthest(v); hideLoading(); }
      v.onloadeddata = mp4Ready;
      v.onplaying = mp4Ready;
      v.onerror = function () {
        // MP4 failed: try the HLS master once if this episode has one.
        if (!mp4FellBack && ep.master) {
          mp4FellBack = true;
          rememberFurthest();
          playEpisodeHls(index, true);
        } else {
          restoreFurthest(v);
          showStreamError();
        }
      };
      v.src = mp4Url;
      v.load();
      v.play().catch(function (e) {
        if (!mp4FellBack && ep.master) {
          mp4FellBack = true;
          rememberFurthest();
          playEpisodeHls(index, true);
        } else {
          restoreFurthest(v);
          showStreamError();
        }
      }).then(function () { restoreFurthest(v); });
      return;
    }
    // No MP4 URL, play via HLS
    playEpisodeHls(index);
  }

  function playEpisodeHls(index, keepPos) {
    if (!keepPos) state._furthest = 0;
    state._resumeDone = '';
    var eps = state.episodes || [];
    if (!eps.length) return;
    index = (index + eps.length) % eps.length;
    state.episodeIndex = index;
    var ep = eps[index];
    var url = ep.master;
    if (!url) { setStatus('This episode has no playable source.', true); return; }

    openPlayer();
    var v = videoEl();
    var load = $('mvPlayerLoading');
    var title = $('mvPlayerTitle');
    var sub = $('mvPlayerSub');
    var skipBtn = $('mvSkipIntro');
    if (!v) return;
    if (title) title.textContent = (state.detail && state.detail.title ? state.detail.title + ' — ' : '') + (ep.label || ('Episode ' + (index + 1)));
    if (sub) sub.textContent = (eps.length > 1 ? (index + 1) + ' / ' + eps.length + ' — ' : '') + (ep.label || 'Episode');
    if (skipBtn) skipBtn.classList.add('hidden');
    showLoading(5000);
    destroyHls();
    v.muted = state.muted;
    v.volume = state.volume;
    v.onerror = null;
    v.onloadeddata = null;
    v.onplaying = null;
    // Safety net: if manifest events never fire but frames are playing, hide.
    var hlsWatchdog = setInterval(function () {
      if (v.readyState >= 2 && v.currentTime > 0) hideLoading();
      if (!state.hls) { clearInterval(hlsWatchdog); }
    }, 1000);
    setTimeout(function () { try { clearInterval(hlsWatchdog); } catch (e) {} }, 30000);

    var isM3u8 = /\.m3u8(?:[?#]|$)/i.test(url);
    var retryCount = 0;
    var maxRetries = 3;
    function tryPlay() {
      if (retryCount >= maxRetries) {
        hideLoading();
        var foot = $('mvPlayerFoot');
        if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. Try another title or check back later.</span>';
        return;
      }
      retryCount++;
      if (isM3u8 && window.Hls && window.Hls.isSupported()) {
        try { if (state.hls) { state.hls.destroy(); state.hls = null; } } catch (e) {}
        state.hls = new window.Hls({
          enableWorker: true,
          lowLatencyMode: false,
          // Bigger buffers = less rebuffering on long VOD streams through the proxy.
          maxBufferLength: 60,
          maxMaxBufferLength: 180,
          backBufferLength: 30,
          fragLoadingMaxRetry: 6,
          levelLoadingMaxRetry: 6,
          manifestLoadingMaxRetry: 4,
          startLevel: -1
        });
        // Register listeners BEFORE loadSource so MANIFEST_PARSED can't be missed.
        state.hls.on(window.Hls.Events.MANIFEST_PARSED, function (evt, data) {
          retryCount = 0;
          hideLoading();
          applyResumeSeek(v, ep);
          refreshHlsUi();
          v.play().catch(function (e) { if (retryCount < maxRetries) setTimeout(tryPlay, 2000); });
        });
        state.hls.on(window.Hls.Events.LEVEL_SWITCHED, function () { buildQualityMenu(); });
        state.hls.on(window.Hls.Events.SUBTITLE_TRACKS_UPDATED, function () { updateCcButton(); });
        // MovieLinkBD's HLS worker returns "forbidden" to browser-origin
        // requests, so fetch the playlist through our same-origin proxy.
        state.hls.attachMedia(v);
        state.hls.loadSource('/api/proxy?url=' + encodeURIComponent(url));
        state.hls.on(window.Hls.Events.ERROR, function (_, data) {
          // Non-fatal segment stalls just wait for more data; never rewind.
          if (!data || !data.fatal) return;
          rememberFurthest();
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
            state.hls.startLoad();
          } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
            // Recover in place and restore position instead of re-seeking back.
            try { state.hls.recoverMediaError(); } catch (e) {}
            restoreFurthest(v);
            v.play().catch(function () {});
          } else {
            destroyHls();
            showStreamError();
          }
        });
      } else {
        v.src = '/api/proxy?url=' + encodeURIComponent(url);
        v.play().catch(function (e) {
          if (retryCount < maxRetries) { setTimeout(tryPlay, 2000); }
          else {
            hideLoading();
            var foot = $('mvPlayerFoot');
            if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. Try another title or check back later.</span>';
          }
        });
      }
    }
    tryPlay();
  }

  // ---------------- setup ----------------
  function setCategory(cat) {
    var valid = ['all','trending','new-release','top','bollywood','action','comedy','drama','movie','series','anime'];
    if (valid.indexOf(cat) < 0) return;
    state.category = cat;
    Array.prototype.forEach.call(document.querySelectorAll('.mv-cat'), function (t) {
      var on = t.dataset.cat === cat;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    if (cat === 'action' || cat === 'comedy' || cat === 'all') {
      loadBrowse('');
    } else {
      renderCards(state.cards);
    }
  }

  function setYear(y) {
    state.year = y || 'all';
    renderCards(state.cards);
  }

  function bind() {
    // category tabs
    Array.prototype.forEach.call(document.querySelectorAll('.mv-cat'), function (t) {
      t.addEventListener('click', function () { setCategory(t.dataset.cat); });
    });
    // year filter
    var yearSel = $('mvYear');
    if (yearSel) yearSel.addEventListener('change', function () { setYear(yearSel.value); });
    var btn = $('mvSearchBtn');
    if (btn) btn.addEventListener('click', function () { loadBrowse(($('mvSearch').value || '').trim()); });
    var input = $('mvSearch');
    if (input) input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); loadBrowse((input.value || '').trim()); }
    });
    var home = $('mvHomeBtn');
    if (home) home.addEventListener('click', function () {
      var i = $('mvSearch'); if (i) i.value = '';
      var d = detailEl(); if (d) d.classList.add('hidden');
      var b = browseEl(); if (b) b.classList.remove('hidden');
      loadBrowse('');
    });

    // ---------- player controls ----------
    var close = $('mvPlayerClose');
    if (close) close.addEventListener('click', closePlayer);
    var back = $('mvPlayerBack');
    if (back) back.addEventListener('click', closePlayer);
    var ov = $('mvPlayer');
    if (ov) ov.addEventListener('click', function (e) { if (e.target === ov) closePlayer(); });

    // prev/next episode
    var prev = $('mvBtnPrev');
    if (prev) prev.addEventListener('click', function () { playEpisode(state.episodeIndex - 1); });
    var next = $('mvBtnNext');
    if (next) next.addEventListener('click', function () { playEpisode(state.episodeIndex + 1); });
    var nextEp = $('mvPlayerNextEp');
    if (nextEp) nextEp.addEventListener('click', function () { playEpisode(state.episodeIndex + 1); });

    // download (opens stream in new tab)
    var dl = $('mvPlayerDownload');
    if (dl) dl.addEventListener('click', function () {
      var eps = state.episodes || [];
      var ep = eps[state.episodeIndex] || {};
      var url = ep.mp4 || ep.master;
      if (url) window.open(url, '_blank', 'noopener');
    });

    // play/pause
    var pp = $('mvBtnPlayPause');
    if (pp) pp.addEventListener('click', function () {
      var v = videoEl();
      if (!v) return;
      if (v.paused) v.play().catch(function () {}); else v.pause();
      updatePlayPauseIcon();
    });
    function updatePlayPauseIcon() {
      var v = videoEl();
      var pp = $('mvBtnPlayPause');
      if (!v || !pp) return;
      var icon = pp.querySelector('i');
      if (v.paused) {
        if (icon) icon.className = 'fa-solid fa-play';
      } else {
        if (icon) icon.className = 'fa-solid fa-pause';
      }
    }

    // skip -10s / +10s
    var b10 = $('mvBtnBack10');
    if (b10) b10.addEventListener('click', function () {
      var v = videoEl();
      if (v) v.currentTime = Math.max(0, v.currentTime - 10);
    });
    var f10 = $('mvBtnFwd10');
    if (f10) f10.addEventListener('click', function () {
      var v = videoEl();
      if (v) v.currentTime = Math.min(v.duration || 0, v.currentTime + 10);
    });

    // volume
    var vol = volumeEl();
    if (vol) vol.addEventListener('input', function () { setVolume(parseFloat(vol.value) / 100); });

    // progress bar seek
    var prog = progressEl();
    if (prog) {
      prog.addEventListener('input', function () { seekTo(parseFloat(prog.value)); });
      prog.addEventListener('change', function () { seekTo(parseFloat(prog.value)); });
    }

    // skip intro
    var si = $('mvSkipIntro');
    if (si) si.addEventListener('click', skipIntro);

    // quality menu
    var qb = $('mvBtnQuality');
    if (qb) qb.addEventListener('click', function (e) {
      e.stopPropagation();
      var menu = $('mvQualityMenu');
      if (!menu) return;
      buildQualityMenu();
      menu.classList.toggle('hidden');
    });
    var qm = $('mvQualityMenu');
    if (qm) qm.addEventListener('click', function (e) { e.stopPropagation(); });

    // click outside closes quality menu
    document.addEventListener('click', function (e) {
      var menu = $('mvQualityMenu');
      if (!menu || menu.classList.contains('hidden')) return;
      if (menu.contains(e.target)) return;
      var qb2 = $('mvBtnQuality');
      if (qb2 && qb2.contains(e.target)) return;
      menu.classList.add('hidden');
    });

    // closed captions toggle
    var ccb = $('mvBtnCC');
    if (ccb) ccb.addEventListener('click', function () {
      var v = videoEl();
      if (!v || !v.textTracks || !v.textTracks.length) return;
      var anyShowing = false;
      for (var i = 0; i < v.textTracks.length; i++) {
        if (v.textTracks[i].mode === 'showing') { anyShowing = true; break; }
      }
      for (var j = 0; j < v.textTracks.length; j++) {
        try { v.textTracks[j].mode = anyShowing ? 'hidden' : 'showing'; } catch (e2) {}
      }
      updateCcButton();
    });

    // fullscreen — request on the whole player box so the custom control
    // bar (play/pause, skip, volume, quality, CC, close) stays visible.
    var fs = $('mvBtnFullscreen');
    if (fs) fs.addEventListener('click', function () {
      var box = $('mvPlayer') && $('mvPlayer').querySelector('.mv-player-box');
      var target = box || $('mvPlayer') || videoEl();
      if (!target) return;
      try {
        if (document.fullscreenElement) {
          document.exitFullscreen();
        } else if (target.requestFullscreen) {
          target.requestFullscreen();
        } else if (target.webkitRequestFullscreen) {
          target.webkitRequestFullscreen();
        } else if (videoEl() && videoEl().webkitEnterFullscreen) {
          videoEl().webkitEnterFullscreen();
        }
      } catch (e) {}
    });
    document.addEventListener('fullscreenchange', function () {
      var fsBtn = $('mvBtnFullscreen');
      if (!fsBtn) return;
      var icon = fsBtn.querySelector('i');
      if (icon) icon.className = document.fullscreenElement ? 'fa-solid fa-compress' : 'fa-solid fa-expand';
    });

    // keyboard
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && playerEl() && !playerEl().classList.contains('hidden')) closePlayer();
      if (e.key === ' ' && playerEl() && !playerEl().classList.contains('hidden')) {
        e.preventDefault();
        var v = videoEl();
        if (v) { if (v.paused) v.play().catch(function () {}); else v.pause(); updatePlayPauseIcon(); }
      }
      if (e.key === 'ArrowLeft' && playerEl() && !playerEl().classList.contains('hidden')) {
        var v = videoEl();
        if (v) v.currentTime = Math.max(0, v.currentTime - 10);
      }
      if (e.key === 'ArrowRight' && playerEl() && !playerEl().classList.contains('hidden')) {
        var v = videoEl();
        if (v) v.currentTime = Math.min(v.duration || 0, v.currentTime + 10);
      }
    });

    // video events: progress + play/pause icon + history saving + auto-hide UI
    var v = videoEl();
    if (v) {
      v.addEventListener('timeupdate', function () {
        updateProgress();
        if (Math.abs(v.currentTime - state._lastHistPos) >= 5) saveProgress();
      });
      v.addEventListener('loadedmetadata', updateProgress);
      v.addEventListener('play', function () { updatePlayPauseIcon(); showPlayerUi(); });
      v.addEventListener('pause', function () {
        updatePlayPauseIcon();
        saveProgress();
        // Paused: keep controls visible.
        if (state._uiTimer) { clearTimeout(state._uiTimer); state._uiTimer = null; }
        var box = playerBox();
        if (box) box.classList.remove('ui-hidden');
      });
      v.addEventListener('ended', function () {
        var eps = state.episodes || [];
        if (state.episodeIndex < eps.length - 1) {
          playEpisode(state.episodeIndex + 1);
        }
      });
    }

    // Auto-hide: any movement/touch inside the player brings UI back.
    var ovAuto = $('mvPlayer');
    if (ovAuto) {
      ovAuto.addEventListener('mousemove', function () { showPlayerUi(); });
      ovAuto.addEventListener('touchstart', function () { showPlayerUi(); }, { passive: true });
    }
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    bind();
    renderContinue();
    loadBrowse('');
  }

  window.ShamimMovies = {
    init: init,
    open: function () {
      state.active = true;
      init();
      renderContinue();
      renderFavorites();
      if (!state.cards.length && !state.loading) loadBrowse('');
    },
    close: function () { state.active = false; closePlayer(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();