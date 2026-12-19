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
    category: 'all',
    cards: [],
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
    genreFor: null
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
    return bits.join('');
  }

  // category label + icon
  function catLabel(cat) {
    var map = { all: 'All', movie: 'Movie', series: 'Series', anime: 'Anime', drama: 'Drama' };
    return map[cat] || cat;
  }

  // ---------------- browse ----------------
  function renderCards(cards) {
    var el = browseEl();
    if (!el) return;
    detailEl().classList.add('hidden');
    browseEl().classList.remove('hidden');

    // apply category filter + sort (server-genre results are already filtered)
    var filtered = cards.slice();
    var fromGenre = state.genreFor === state.category && (state.category === 'action' || state.category === 'comedy');
    if (state.category !== 'all' && !fromGenre) {
      filtered = filtered.filter(function (c) {
        var t = String(c.type || '').toLowerCase();
        var title = String(c.title || '').toLowerCase();
        var lang = String(c.language || '').toLowerCase();
        var views = Number(c.views && c.views.replace ? c.views.replace(/[^0-9.]/g, '') : 0) || 0;
        if (state.category === 'trending') return views > 0; // will sort below
        if (state.category === 'top') return views > 0; // will sort below
        if (state.category === 'new-release') return true; // will sort below
        if (state.category === 'bollywood') return /hindi|bollywood/.test(lang) || /bollywood|hind[ai]/i.test(title);
        if (state.category === 'action') return /action/.test(title) || /action/.test(t);
        if (state.category === 'comedy') return /comedy/.test(title) || /comedy/.test(t);
        if (state.category === 'drama') return /drama/.test(t) || /drama/.test(title);
        if (state.category === 'movie') return /movie|film/.test(t) && !/series|tv|show/.test(t);
        if (state.category === 'series') return /series|tv|show/.test(t);
        if (state.category === 'anime') return /anime/.test(t);
        return true;
      });

      // sort for trending / top / new-release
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

    if (!filtered || !filtered.length) {
      el.innerHTML = '<div class="mv-empty"><i class="fa-solid fa-magnifying-glass"></i><h3>No titles found</h3><p>Try a different category or source.</p></div>';
      return;
    }
    var html = '<div class="mv-grid">';
    filtered.forEach(function (c, i) {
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
      btn.addEventListener('click', function () { openDetail(filtered[+btn.dataset.index]); });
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
    // category filter for MovieBox rows too
    var filtered = all;
    if (state.category !== 'all') {
      filtered = all.filter(function (c) {
        var t = String(c.type || '').toLowerCase();
        var title = String(c.title || '').toLowerCase();
        var lang = String(c.language || '').toLowerCase();
        var views = Number(c.views && c.views.replace ? c.views.replace(/[^0-9.]/g, '') : 0) || 0;
        if (state.category === 'trending') return views > 0;
        if (state.category === 'top') return views > 0;
        if (state.category === 'new-release') return true;
        if (state.category === 'bollywood') return /hindi|bollywood/.test(lang) || /bollywood|hind[ai]/i.test(title);
        if (state.category === 'action') return /action/.test(title) || /action/.test(t);
        if (state.category === 'comedy') return /comedy/.test(title) || /comedy/.test(t);
        if (state.category === 'drama') return /drama/.test(t) || /drama/.test(title);
        if (state.category === 'movie') return /movie|film/.test(t) && !/series|tv|show/.test(t);
        if (state.category === 'series') return /series|tv|show/.test(t);
        if (state.category === 'anime') return /anime/.test(t);
        return true;
      });

      // sort for trending / top / new-release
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
    el.innerHTML = html || '<div class="mv-empty"><i class="fa-solid fa-film"></i><h3>Nothing available</h3><p>The catalog is empty right now.</p></div>';
    Array.prototype.forEach.call(el.querySelectorAll('.mv-card'), function (btn) {
      btn.addEventListener('click', function () { openDetail(filtered[+btn.dataset.index]); });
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
        if (!query && (state.category === 'action' || state.category === 'comedy')) {
          // Browse cards carry no genre, so fetch MovieLinkBD genre page server-side.
          var mg = await api('mlbd-genre', { g: state.category });
          state.cards = mg.cards || [];
          state.genreFor = state.category;
        } else {
          state.genreFor = null;
          var ml = await api(query ? 'mlbd-search' : 'mlbd-home', query ? { q: query } : {});
          state.cards = ml.cards || [];
        }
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
          return '<button class="mv-ep' + (i === state.episodeIndex ? ' active' : '') + '" type="button" data-ep="' + i + '"><i class="fa-solid fa-play"></i><span>' + esc(e.label || ('Episode ' + (i + 1))) + '</span></button>';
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

  function updateProgress() {
    var v = videoEl();
    var p = progressEl();
    var cur = $('mvTimeCurrent');
    var dur = $('mvTimeDuration');
    if (!v) return;
    if (cur) cur.textContent = fmtTime(v.currentTime);
    if (dur) dur.textContent = fmtTime(v.duration);
    if (p && v.duration) {
      var pct = (v.currentTime / v.duration) * 100;
      p.value = isNaN(pct) ? 0 : pct;
    }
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

  function skipIntro() {
    var v = videoEl();
    if (!v || !v.duration) return;
    var target = Math.min(v.currentTime + state.skipSeconds, v.duration - 1);
    v.currentTime = target;
    var btn = $('mvSkipIntro');
    if (btn) btn.classList.add('hidden');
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
      destroyHls();
      v.muted = state.muted;
      v.volume = state.volume;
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
    destroyHls();
    v.muted = state.muted;
    v.volume = state.volume;
    v.onerror = null;
    v.onloadeddata = null;
    v.onplaying = null;

    var isM3u8 = /\.m3u8(?:[?#]|$)/i.test(url);
    var retryCount = 0;
    var maxRetries = 3;
    function tryPlay() {
      if (retryCount >= maxRetries) {
        if (load) load.classList.add('hidden');
        var foot = $('mvPlayerFoot');
        if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. Try another title or check back later.</span>';
        return;
      }
      retryCount++;
      if (isM3u8 && window.Hls && window.Hls.isSupported()) {
        try { if (state.hls) { state.hls.destroy(); state.hls = null; } } catch (e) {}
        state.hls = new window.Hls({ enableWorker: true, lowLatencyMode: false });
        // MovieLinkBD's HLS worker returns "forbidden" to browser-origin
        // requests, so fetch the playlist through our same-origin proxy.
        state.hls.loadSource('/api/proxy?url=' + encodeURIComponent(url));
        state.hls.attachMedia(v);
        state.hls.on(window.Hls.Events.MANIFEST_PARSED, function () {
          retryCount = 0;
          if (load) load.classList.add('hidden');
          v.play().catch(function (e) { if (retryCount < maxRetries) setTimeout(tryPlay, 2000); });
        });
        state.hls.on(window.Hls.Events.ERROR, function (_, data) {
          if (data && data.fatal) {
            if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
              state.hls.startLoad();
              setTimeout(tryPlay, 1000);
            } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
              state.hls.recoverMediaError();
              setTimeout(tryPlay, 2000);
            } else {
              destroyHls();
              if (retryCount < maxRetries) setTimeout(tryPlay, 2000);
              else {
                if (load) load.classList.add('hidden');
                var foot = $('mvPlayerFoot');
                if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. Try another title or check back later.</span>';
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
            var foot = $('mvPlayerFoot');
            if (foot) foot.innerHTML = '<span class="mv-player-error">Stream could not be loaded. Try another title or check back later.</span>';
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

  function setCategory(cat) {
    var valid = ['all','trending','new-release','top','bollywood','action','comedy','drama','movie','series','anime'];
    if (valid.indexOf(cat) < 0) return;
    state.category = cat;
    Array.prototype.forEach.call(document.querySelectorAll('.mv-cat'), function (t) {
      var on = t.dataset.cat === cat;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    if (state.source === 'mlbd' && (cat === 'action' || cat === 'comedy' || cat === 'all')) {
      loadBrowse('');
    } else {
      renderCards(state.cards);
    }
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.mv-tab'), function (t) {
      t.addEventListener('click', function () { setSource(t.dataset.source); });
    });
    // category tabs
    Array.prototype.forEach.call(document.querySelectorAll('.mv-cat'), function (t) {
      t.addEventListener('click', function () { setCategory(t.dataset.cat); });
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

    // fullscreen
    var fs = $('mvBtnFullscreen');
    if (fs) fs.addEventListener('click', function () {
      var v = videoEl();
      try { if (v.requestFullscreen) v.requestFullscreen(); else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen(); } catch (e) {}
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

    // video events: progress + play/pause icon
    var v = videoEl();
    if (v) {
      v.addEventListener('timeupdate', updateProgress);
      v.addEventListener('loadedmetadata', updateProgress);
      v.addEventListener('play', updatePlayPauseIcon);
      v.addEventListener('pause', updatePlayPauseIcon);
      v.addEventListener('ended', function () {
        var eps = state.episodes || [];
        if (state.episodeIndex < eps.length - 1) {
          playEpisode(state.episodeIndex + 1);
        }
      });
    }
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