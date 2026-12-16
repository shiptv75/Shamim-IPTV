/* =========================================================
   Shamim IPTV — Movies section
   Browse / search / detail / player for MovieLinkBD + MovieBox.
   All upstream requests go through /api/movies (same origin).
   ========================================================= */
(function () {
  'use strict';

  var API = '/api/movies';
  var state = {
    source: 'mlbd',
    cards: [],
    detail: null,
    episodes: [],
    episodeIndex: 0,
    hls: null,
    initialized: false,
    active: false,
    loading: false
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function wrap() { return $('moviesPage'); }
  function statusEl() { return $('mvStatus'); }
  function browseEl() { return $('mvBrowse'); }
  function detailEl() { return $('mvDetail'); }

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
    return bits.join('');
  }

  // ---------------- browse ----------------
  function renderCards(cards) {
    var el = browseEl();
    if (!el) return;
    detailEl().classList.add('hidden');
    browseEl().classList.remove('hidden');
    if (!cards || !cards.length) {
      el.innerHTML = '<div class="mv-empty"><i class="fa-solid fa-magnifying-glass"></i><h3>No titles found</h3><p>Try a different search or switch the source.</p></div>';
      return;
    }
    var html = '<div class="mv-grid">';
    cards.forEach(function (c, i) {
      html += '<button class="mv-card" type="button" data-index="' + i + '">' +
        '<span class="mv-poster">' + posterHtml(c) + '<span class="mv-badges">' + badgeHtml(c) + '</span>' +
        '<span class="mv-play-ico"><i class="fa-solid fa-play"></i></span></span>' +
        '<span class="mv-card-title">' + esc(c.title) + '</span>' +
        (c.updated ? '<span class="mv-card-meta">' + esc(c.updated) + '</span>' : '') +
        '</button>';
    });
    html += '</div>';
    el.innerHTML = html;
    Array.prototype.forEach.call(el.querySelectorAll('.mv-card'), function (btn) {
      btn.addEventListener('click', function () { openDetail(state.cards[+btn.dataset.index]); });
    });
  }

  function renderMbRows(rows) {
    var el = browseEl();
    if (!el) return;
    detailEl().classList.add('hidden');
    browseEl().classList.remove('hidden');
    var all = [];
    var html = '';
    (rows || []).forEach(function (row, ri) {
      if (!row.items || !row.items.length) return;
      html += '<section class="mv-row"><div class="mv-row-head"><h2>' + esc(row.title) + '</h2></div><div class="mv-row-scroll">';
      row.items.forEach(function (c) {
        var idx = all.length;
        all.push(c);
        html += '<button class="mv-card mv-card-row" type="button" data-index="' + idx + '">' +
          '<span class="mv-poster">' + posterHtml(c) + '<span class="mv-badges">' + badgeHtml(c) + '</span>' +
          '<span class="mv-play-ico"><i class="fa-solid fa-play"></i></span></span>' +
          '<span class="mv-card-title">' + esc(c.title) + '</span></button>';
      });
      html += '</div></section>';
    });
    state.cards = all;
    el.innerHTML = html || '<div class="mv-empty"><i class="fa-solid fa-film"></i><h3>Nothing available</h3><p>The catalog is empty right now.</p></div>';
    Array.prototype.forEach.call(el.querySelectorAll('.mv-card'), function (btn) {
      btn.addEventListener('click', function () { openDetail(state.cards[+btn.dataset.index]); });
    });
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

  async function loadBrowse(query) {
    if (state.loading) return;
    state.loading = true;
    setStatus(query ? 'Searching…' : 'Loading catalog…');
    try {
      if (state.source === 'mlbd') {
        var ml = await api(query ? 'mlbd-search' : 'mlbd-home', query ? { q: query } : {});
        state.cards = ml.cards || [];
        renderCards(state.cards);
      } else {
        if (query) {
          var ms = await api('mb-search', { q: query });
          state.cards = ms.cards || [];
          renderCards(state.cards);
        } else {
          var mh = await api('mb-home');
          renderMbRows(mh.rows || []);
        }
      }
      setStatus('');
    } catch (e) {
      setStatus(e.message || 'Unable to load movies.', true);
    } finally {
      state.loading = false;
    }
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

    var epHtml = eps.length
      ? '<div class="mv-ep-grid">' + eps.map(function (e, i) {
          return '<button class="mv-ep" type="button" data-ep="' + i + '"><i class="fa-solid fa-play"></i><span>' + esc(e.label || ('Episode ' + (i + 1))) + '</span></button>';
        }).join('') + '</div>'
      : '';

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
            (detail.trailer ? '<button class="mv-secondary" type="button" id="mvTrailer"><i class="fa-brands fa-youtube"></i> Trailer</button>' : '') +
          '</div>' +
          (notice ? '<p class="mv-notice">' + esc(notice) + '</p>' : '') +
        '</div>' +
      '</div>' +
      (epHtml ? '<div class="mv-ep-block"><h2>Episodes <span>' + eps.length + '</span></h2>' + epHtml + '</div>' : '');

    $('mvBack').addEventListener('click', function () {
      d.classList.add('hidden');
      b.classList.remove('hidden');
    });
    $('mvPlayMain').addEventListener('click', function () { playEpisode(0); });
    var tr = $('mvTrailer');
    if (tr) tr.addEventListener('click', function () {
      window.open('https://www.youtube.com/watch?v=' + encodeURIComponent(detail.trailer), '_blank', 'noopener');
    });
    Array.prototype.forEach.call(d.querySelectorAll('.mv-ep'), function (btn) {
      btn.addEventListener('click', function () { playEpisode(+btn.dataset.ep); });
    });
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
        showDetail({
          title: det.title || st.title || card.title,
          poster: det.poster || st.poster || card.poster,
          quality: card.quality,
          language: card.language,
          type: card.type,
          trailer: det.trailer,
          description: ''
        }, eps, st.notready ? 'This stream is still being prepared. Try again shortly.' : '');
      } else {
        var md = await api('mb-detail', { id: card.id });
        state.detail = md.detail;
        setStatus('Checking streams…');
        var ms = await api('mb-stream', { id: card.id });
        var items = (ms.streams || []).map(function (s) {
          return { label: (s.resolution ? s.resolution + 'p' : (s.name || 'Stream')), master: s.url, mp4: s.type === 'mp4' ? s.url : '' };
        });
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
    var ov = $('mvPlayer');
    if (!ov) return;
    destroyHls();
    var v = $('mvVideo');
    if (v) { try { v.pause(); } catch (e) {} v.removeAttribute('src'); try { v.load(); } catch (e) {} }
    ov.classList.add('hidden');
    document.body.classList.remove('mv-player-open');
  }

  function playEpisode(index) {
    var eps = state.episodes || [];
    if (!eps.length) return;
    index = (index + eps.length) % eps.length;
    state.episodeIndex = index;
    var ep = eps[index];
    // Try direct MP4 fallback first (many MovieLinkBD episodes have mp4 URLs)
    var mp4Url = ep.mp4;
    var hlsUrl = ep.master;
    if (mp4Url) {
      // Attempt native HTML5 MP4 playback
      openPlayer();
      var v = $('mvVideo');
      var load = $('mvPlayerLoading');
      var title = $('mvPlayerTitle');
      var foot = $('mvPlayerFoot');
      if (!v) return;
      if (title) title.textContent = (state.detail && state.detail.title ? state.detail.title + ' — ' : '') + (ep.label || ('Episode ' + (index + 1)));
      if (foot) foot.innerHTML = '<span>' + esc(ep.label || ('Episode ' + (index + 1))) + '</span><span>' + (index + 1) + ' / ' + eps.length + '</span>';
      if (load) load.classList.remove('hidden');
      destroyHls();
      var mp4FellBack = false;
      function mp4Ready() { if (load) load.classList.add('hidden'); }
      v.onloadeddata = mp4Ready;
      v.onplaying = mp4Ready;
      v.onerror = function () {
        if (!mp4FellBack) { mp4FellBack = true; playEpisodeHls(index); }
      };
      v.src = mp4Url;
      v.load();
      v.play().catch(function (e) {
        // MP4 playback failed, fall back to HLS
        if (!mp4FellBack) { mp4FellBack = true; playEpisodeHls(index); }
      });
      return;
    }
    // No MP4 URL, play via HLS
    playEpisodeHls(index);
  }

  function playEpisodeHls(index) {
    var eps = state.episodes || [];
    if (!eps.length) return;
    index = (index + eps.length) % eps.length;
    state.episodeIndex = index;
    var ep = eps[index];
    var url = ep.master;
    if (!url) { setStatus('This episode has no playable source.', true); return; }

    openPlayer();
    var v = $('mvVideo');
    var load = $('mvPlayerLoading');
    var title = $('mvPlayerTitle');
    var foot = $('mvPlayerFoot');
    if (!v) return;
    if (title) title.textContent = (state.detail && state.detail.title ? state.detail.title + ' — ' : '') + (ep.label || ('Episode ' + (index + 1)));
    if (foot) foot.innerHTML = '<span>' + esc(ep.label || ('Episode ' + (index + 1))) + '</span><span>' + (index + 1) + ' / ' + eps.length + '</span>';
    if (load) load.classList.remove('hidden');
    destroyHls();
    v.onerror = null;
    v.onloadeddata = null;
    v.onplaying = null;

    var isM3u8 = /\.m3u8(?:[?#]|$)/i.test(url);
    var retryCount = 0;
    var maxRetries = 3;
    function tryPlay() {
      if (retryCount >= maxRetries) {
        if (load) load.classList.add('hidden');
        if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. This title\'s HLS stream may not be supported in your browser. Try another title or check back later.</span>';
        return;
      }
      retryCount++;
      if (isM3u8 && window.Hls && window.Hls.isSupported()) {
        // Destroy any existing HLS instance
        try { if (state.hls) { state.hls.destroy(); state.hls = null; } } catch (e) {}
        state.hls = new window.Hls({ enableWorker: true, lowLatencyMode: false });
        // MovieLinkBD's HLS worker returns "forbidden" to browser-origin
        // requests, so fetch the playlist through our same-origin proxy.
        state.hls.loadSource('/api/proxy?url=' + encodeURIComponent(url));
        state.hls.attachMedia(v);
        state.hls.on(window.Hls.Events.MANIFEST_PARSED, function () {
          retryCount = 0;
          // When HLS manifest parses, try playing; if that fails, retry
          v.play().catch(function (e) { if (retryCount < maxRetries) setTimeout(tryPlay, 2000); });
        });
        state.hls.on(window.Hls.Events.ERROR, function (_, data) {
          if (data && data.fatal) {
            if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
              state.hls.startLoad();
              setTimeout(tryPlay, 1000);
            } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
              // MEDIA_ERROR (code 4): try recovery then retry
              state.hls.recoverMediaError();
              setTimeout(tryPlay, 2000);
            } else {
              destroyHls();
              if (retryCount < maxRetries) setTimeout(tryPlay, 2000);
              else {
                if (load) load.classList.add('hidden');
                if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. This title\'s HLS stream may not be supported in your browser. Try another title or check back later.</span>';
              }
            }
          }
        });
      } else {
        v.src = '/api/proxy?url=' + encodeURIComponent(url);
        v.play().catch(function (e) {
          if (retryCount < maxRetries) { setTimeout(tryPlay, 2000); }
          else {
            if (load) load.classList.add('hidden');
            if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. This title\'s HLS stream may not be supported in your browser. Try another title or check back later.</span>';
          }
        });
      }
    }
    tryPlay();
  }

  // ---------------- setup ----------------
  function setSource(source) {
    if (source !== 'mlbd' && source !== 'mb') return;
    state.source = source;
    Array.prototype.forEach.call(document.querySelectorAll('.mv-tab'), function (t) {
      var on = t.dataset.source === source;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    var input = $('mvSearch');
    if (input) { input.value = ''; input.placeholder = source === 'mlbd' ? 'Search MovieLinkBD…' : 'Search MovieBox…'; }
    state.cards = [];
    loadBrowse('');
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.mv-tab'), function (t) {
      t.addEventListener('click', function () { setSource(t.dataset.source); });
    });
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
    var close = $('mvPlayerClose');
    if (close) close.addEventListener('click', closePlayer);
    var ov = $('mvPlayer');
    if (ov) ov.addEventListener('click', function (e) { if (e.target === ov) closePlayer(); });
    var prev = $('mvPrevEp');
    if (prev) prev.addEventListener('click', function () { playEpisode(state.episodeIndex - 1); });
    var next = $('mvNextEp');
    if (next) next.addEventListener('click', function () { playEpisode(state.episodeIndex + 1); });
    var fs = $('mvFullscreen');
    if (fs) fs.addEventListener('click', function () {
      var v = $('mvVideo');
      try { if (v.requestFullscreen) v.requestFullscreen(); else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen(); } catch (e) {}
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && $('mvPlayer') && !$('mvPlayer').classList.contains('hidden')) closePlayer();
    });
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    bind();
    setSource('mlbd');
  }

  window.ShamimMovies = {
    init: init,
    open: function () {
      state.active = true;
      init();
      if (!state.cards.length && !state.loading) loadBrowse('');
    },
    close: function () { state.active = false; closePlayer(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
