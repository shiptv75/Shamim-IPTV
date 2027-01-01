export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();
  const json = (data, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': url.origin,
    }
  });

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': url.origin,
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'content-type,authorization',
        'access-control-max-age': '86400',
      }
    });
  }

  const db = env.DB;
  if (!db) return json({ ok: false, error: 'Database is not configured. Add a D1 binding named DB.' }, 500);

  await ensureSchema(db);
  await promoteBuiltinAdmin(db);

  try {
    if (action === 'register' && request.method === 'POST') return await handleRegister(request, db, json);
    if (action === 'login' && request.method === 'POST') return await handleLogin(request, db, json);
    if (action === 'logout' && request.method === 'POST') return await handleLogout(request, db, json);
    if (action === 'me' && request.method === 'GET') return await handleMe(request, db, json);
    if (action === 'sync' && request.method === 'POST') return await handleSync(request, db, json);
    if (action === 'overrides' && request.method === 'GET') {
      const overrides = await getAdminOverrides(db);
      return json({ ok: true, overrides });
    }
    if (action === 'admin-set' && request.method === 'POST') {
      const admin = await requireAdmin(request, db);
      if (!admin) return json({ ok: false, error: 'Admin only.' }, 403);
      const body = await readJson(request);
      const channelId = String(body.channelId || '').trim().slice(0, 300);
      if (!channelId) return json({ ok: false, error: 'channelId is required.' }, 400);
      const hidden = body.hidden ? 1 : 0;
      const isNew = body.isNew ? 1 : 0;
      const nameOverride = String(body.nameOverride || '').trim().slice(0, 120);
      const categoryOverride = String(body.categoryOverride || '').trim().slice(0, 40);
      const sortOrder = Math.max(0, Math.min(999999, parseInt(body.sortOrder, 10) || 0));
      const now = Date.now();
      if (!hidden && !isNew && !nameOverride && !categoryOverride && !sortOrder) {
        await db.prepare('DELETE FROM channel_overrides WHERE channel_id = ?').bind(channelId).run();
      } else {
        await db.prepare(
          `INSERT INTO channel_overrides (channel_id, hidden, is_new, name_override, category_override, sort_order, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(channel_id) DO UPDATE SET hidden = excluded.hidden, is_new = excluded.is_new, name_override = excluded.name_override, category_override = excluded.category_override, sort_order = excluded.sort_order, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
        ).bind(channelId, hidden, isNew, nameOverride, categoryOverride, sortOrder, now, admin.id).run();
      }
      const overrides = await getAdminOverrides(db);
      return json({ ok: true, overrides });
    }
    return json({ ok: false, error: 'Not found' }, 404);
  } catch (err) {
    return json({ ok: false, error: 'Server error', detail: String(err && err.message || err) }, 500);
  }
}

async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      username_lc TEXT NOT NULL UNIQUE,
      pass_salt TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS user_data (
      user_id INTEGER PRIMARY KEY,
      favorites_json TEXT NOT NULL DEFAULT '[]',
      history_json TEXT NOT NULL DEFAULT '[]',
      movies_fav_json TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    )`),
  ]);
  // Migration for databases created before movies favorites existed.
  try { await db.prepare("ALTER TABLE user_data ADD COLUMN movies_fav_json TEXT NOT NULL DEFAULT '[]'").run(); } catch (e) {}
  // Admin role + admin-managed overrides (hidden channels / NEW tags).
  try { await db.prepare("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0").run(); } catch (e) {}
  await db.prepare(`CREATE TABLE IF NOT EXISTS channel_overrides (
      channel_id TEXT PRIMARY KEY,
      hidden INTEGER NOT NULL DEFAULT 0,
      is_new INTEGER NOT NULL DEFAULT 0,
      name_override TEXT NOT NULL DEFAULT '',
      category_override TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      updated_by INTEGER
    )`).run();
  try { await db.prepare("ALTER TABLE channel_overrides ADD COLUMN name_override TEXT NOT NULL DEFAULT ''").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE channel_overrides ADD COLUMN category_override TEXT NOT NULL DEFAULT ''").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE channel_overrides ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0").run(); } catch (e) {}
}

// The built-in admin account name (created via register, promoted here).
const ADMIN_USERNAME_LC = 'shamimadmin';

async function promoteBuiltinAdmin(db) {
  try {
    await db.prepare('UPDATE users SET is_admin = 1 WHERE username_lc = ?').bind(ADMIN_USERNAME_LC).run();
  } catch (e) {}
}

async function getAdminOverrides(db) {
  const rows = await db.prepare('SELECT channel_id, hidden, is_new, name_override, category_override, sort_order FROM channel_overrides').all();
  const out = {};
  (rows.results || []).forEach((r) => {
    out[r.channel_id] = { hidden: !!r.hidden, isNew: !!r.is_new, nameOverride: r.name_override || '', categoryOverride: r.category_override || '', sortOrder: Number(r.sort_order) || 0 };
  });
  return out;
}

async function requireAdmin(request, db) {
  const auth = await getAuthUser(request, db);
  if (!auth) return null;
  if (!auth.isAdmin) return null;
  return auth;
}

function normUsername(name) {
  return String(name || '').trim();
}
function validUsername(name) {
  return /^[A-Za-z0-9_.-]{3,20}$/.test(name);
}
function validPassword(pass) {
  return typeof pass === 'string' && pass.length >= 6 && pass.length <= 200;
}

function bytesToHex(buf) {
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}
function hexToBytes(hex) {
  const clean = String(hex || '').trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}
function randomHex(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return bytesToHex(a);
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return bytesToHex(buf);
}
async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(saltHex), iterations: 100000 },
    key,
    256
  );
  return bytesToHex(bits);
}
async function makeSession(db, userId) {
  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const expiresAt = now + 1000 * 60 * 60 * 24 * 30; // 30 days
  await db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, userId, now, expiresAt).run();
  return { token, expiresAt };
}
async function getAuthUser(request, db) {
  const auth = request.headers.get('authorization') || '';
  const m = auth.match(/^Bearers?\s+(.+)$/i);
  if (!m) return null;
  const token = m[1].trim();
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db.prepare(
    `SELECT s.token_hash, s.expires_at, u.id, u.username, u.is_admin, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  ).bind(tokenHash).first();
  if (!row) return null;
  if (Number(row.expires_at) < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return { id: row.id, username: row.username, isAdmin: !!row.is_admin, createdAt: row.created_at, tokenHash };
}

async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}

function cleanFavorites(input) {
  const arr = Array.isArray(input) ? input : [];
  const out = [];
  const seen = new Set();
  for (const v of arr) {
    if (typeof v !== 'string') continue;
    const id = v.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 500) break;
  }
  return out;
}
function cleanHistory(input) {
  const arr = Array.isArray(input) ? input : [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) continue;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    const key = id || name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: id || name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,''),
      name: name.slice(0, 120),
      logo: typeof item.logo === 'string' ? item.logo.slice(0, 500) : '',
      group: typeof item.group === 'string' ? item.group.slice(0, 80) : '',
      sources: Array.isArray(item.sources) ? item.sources.filter(s => typeof s === 'string' && /^https?:\/\//i.test(s)).slice(0, 8) : [],
      sourceTags: Array.isArray(item.sourceTags) ? item.sourceTags.filter(s => typeof s === 'string').slice(0, 8) : [],
      at: Number(item.at) || Date.now(),
    });
    if (out.length >= 100) break;
  }
  out.sort((a,b) => (b.at||0) - (a.at||0));
  return out;
}

function cleanMoviesFavorites(input) {
  const arr = Array.isArray(input) ? input : [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const fid = typeof item.fid === 'string' && item.fid.trim() ? item.fid.trim().slice(0, 300) : '';
    if (!fid || seen.has(fid)) continue;
    seen.add(fid);
    out.push({
      fid: fid,
      source: typeof item.source === 'string' ? item.source.slice(0, 20) : '',
      slug: typeof item.slug === 'string' ? item.slug.slice(0, 300) : '',
      tmdbId: item.tmdbId ? String(item.tmdbId).slice(0, 30) : '',
      mediaType: typeof item.mediaType === 'string' ? item.mediaType.slice(0, 10) : '',
      id: typeof item.id === 'string' ? item.id.slice(0, 300) : '',
      title: typeof item.title === 'string' ? item.title.slice(0, 180) : fid,
      poster: typeof item.poster === 'string' ? item.poster.slice(0, 500) : '',
      type: typeof item.type === 'string' ? item.type.slice(0, 30) : '',
      year: item.year ? String(item.year).slice(0, 10) : ''
    });
    if (out.length >= 500) break;
  }
  return out;
}

async function getUserData(db, userId) {
  let row = await db.prepare('SELECT favorites_json, history_json, movies_fav_json, updated_at FROM user_data WHERE user_id = ?').bind(userId).first();
  if (!row) {
    const now = Date.now();
    await db.prepare('INSERT INTO user_data (user_id, favorites_json, history_json, movies_fav_json, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(userId, '[]', '[]', '[]', now).run();
    row = { favorites_json: '[]', history_json: '[]', movies_fav_json: '[]', updated_at: now };
  }
  let favorites = [];
  let history = [];
  let moviesFavorites = [];
  try { favorites = cleanFavorites(JSON.parse(row.favorites_json || '[]')); } catch {}
  try { history = cleanHistory(JSON.parse(row.history_json || '[]')); } catch {}
  try { moviesFavorites = cleanMoviesFavorites(JSON.parse(row.movies_fav_json || '[]')); } catch {}
  return { favorites, history, moviesFavorites, updatedAt: Number(row.updated_at) || 0 };
}

async function handleRegister(request, db, json) {
  const body = await readJson(request);
  const username = normUsername(body.username);
  const password = String(body.password || '');
  if (!validUsername(username)) return json({ ok: false, error: 'Username must be 3-20 letters, numbers, dots, dashes or underscores.' }, 400);
  if (!validPassword(password)) return json({ ok: false, error: 'Password must be at least 6 characters.' }, 400);

  const existing = await db.prepare('SELECT id FROM users WHERE username_lc = ?').bind(username.toLowerCase()).first();
  if (existing) return json({ ok: false, error: 'That username is already taken.' }, 409);

  const salt = randomHex(16);
  const passHash = await hashPassword(password, salt);
  const now = Date.now();
  const res = await db.prepare('INSERT INTO users (username, username_lc, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(username, username.toLowerCase(), salt, passHash, now).run();
  const userId = res.meta && res.meta.last_row_id ? res.meta.last_row_id : (await db.prepare('SELECT id FROM users WHERE username_lc = ?').bind(username.toLowerCase()).first()).id;
  if (username.toLowerCase() === ADMIN_USERNAME_LC) {
    await db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(userId).run();
  }
  await db.prepare('INSERT INTO user_data (user_id, favorites_json, history_json, movies_fav_json, updated_at) VALUES (?, ?, ?, ?, ?)')
    .bind(userId, JSON.stringify(cleanFavorites(body.favorites || [])), JSON.stringify(cleanHistory(body.history || [])), JSON.stringify(cleanMoviesFavorites(body.moviesFavorites || [])), now).run();
  const session = await makeSession(db, userId);
  const data = await getUserData(db, userId);
  return json({ ok: true, user: { username, isAdmin: username.toLowerCase() === ADMIN_USERNAME_LC, createdAt: now }, token: session.token, expiresAt: session.expiresAt, ...data });
}

async function handleLogin(request, db, json) {
  const body = await readJson(request);
  const username = normUsername(body.username);
  const password = String(body.password || '');
  if (!username || !password) return json({ ok: false, error: 'Enter your username and password.' }, 400);
  const user = await db.prepare('SELECT id, username, pass_salt, pass_hash, is_admin, created_at FROM users WHERE username_lc = ?')
    .bind(username.toLowerCase()).first();
  if (!user) return json({ ok: false, error: 'No account found. Check your username or create a new account.' }, 404);
  const passHash = await hashPassword(password, user.pass_salt);
  if (passHash !== user.pass_hash) return json({ ok: false, error: 'Wrong password. Try again.' }, 401);
  const session = await makeSession(db, user.id);
  const data = await getUserData(db, user.id);
  return json({ ok: true, user: { username: user.username, isAdmin: !!user.is_admin, createdAt: user.created_at }, token: session.token, expiresAt: session.expiresAt, ...data });
}

async function handleLogout(request, db, json) {
  const auth = await getAuthUser(request, db);
  if (auth) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(auth.tokenHash).run();
  }
  return json({ ok: true });
}

async function handleMe(request, db, json) {
  const auth = await getAuthUser(request, db);
  if (!auth) return json({ ok: false, error: 'Not logged in.' }, 401);
  const data = await getUserData(db, auth.id);
  return json({ ok: true, user: { username: auth.username, isAdmin: !!auth.isAdmin, createdAt: auth.createdAt }, ...data });
}

async function handleSync(request, db, json) {
  const auth = await getAuthUser(request, db);
  if (!auth) return json({ ok: false, error: 'Not logged in.' }, 401);
  const body = await readJson(request);
  const mode = body.mode === 'merge' ? 'merge' : 'replace';
  const userId = auth.id;

  // Only update the fields actually present in the payload, so the movies
  // client syncing favorites alone never wipes channel favorites/history
  // (and vice versa).
  const sets = [];
  const binds = [];

  if (Array.isArray(body.favorites)) {
    let favorites = cleanFavorites(body.favorites);
    if (mode === 'merge') {
      const existing = await getUserData(db, userId);
      const favSet = new Set(existing.favorites);
      favorites.forEach(id => favSet.add(id));
      favorites = Array.from(favSet).slice(0, 500);
    }
    sets.push('favorites_json = ?'); binds.push(JSON.stringify(favorites));
  }

  if (Array.isArray(body.history)) {
    let history = cleanHistory(body.history);
    if (mode === 'merge') {
      const existing = await getUserData(db, userId);
      const map = new Map();
      existing.history.forEach(item => { if (item && item.id) map.set(item.id, item); });
      history.forEach(item => { if (item && item.id) map.set(item.id, item); });
      history = Array.from(map.values()).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 100);
    }
    sets.push('history_json = ?'); binds.push(JSON.stringify(history));
  }

  if (Array.isArray(body.moviesFavorites)) {
    let moviesFavorites = cleanMoviesFavorites(body.moviesFavorites);
    if (mode === 'merge') {
      const existing = await getUserData(db, userId);
      const byFid = new Map();
      existing.moviesFavorites.forEach(item => { if (item && item.fid) byFid.set(item.fid, item); });
      moviesFavorites.forEach(item => { if (item && item.fid) byFid.set(item.fid, item); });
      moviesFavorites = Array.from(byFid.values()).slice(0, 500);
    }
    sets.push('movies_fav_json = ?'); binds.push(JSON.stringify(moviesFavorites));
  }

  if (sets.length) {
    sets.push('updated_at = ?'); binds.push(Date.now()); binds.push(userId);
    await db.prepare(`UPDATE user_data SET ${sets.join(', ')} WHERE user_id = ?`).bind(...binds).run();
  }
  const current = await getUserData(db, userId);
  return json({ ok: true, favorites: current.favorites, history: current.history, moviesFavorites: current.moviesFavorites });
}
