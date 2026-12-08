const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const { db, now, audit, sessionSecret } = require('./db');

const PROD = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);
const SESSION_HOURS = Number(process.env.SESSION_HOURS || 12);

// ---------- session store (SQLite, so logins survive restarts) ----------
class SqliteStore extends session.Store {
  get(sid, cb) {
    const r = db.prepare(`SELECT data FROM sessions WHERE sid=? AND expires>?`).get(sid, Date.now());
    cb(null, r ? JSON.parse(r.data) : null);
  }
  set(sid, sess, cb) {
    const exp = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + SESSION_HOURS * 3600e3;
    db.prepare(`INSERT INTO sessions (sid,data,expires) VALUES (?,?,?) ON CONFLICT(sid) DO UPDATE SET data=excluded.data, expires=excluded.expires`)
      .run(sid, JSON.stringify(sess), exp);
    cb && cb(null);
  }
  destroy(sid, cb) { db.prepare(`DELETE FROM sessions WHERE sid=?`).run(sid); cb && cb(null); }
  touch(sid, sess, cb) { this.set(sid, sess, cb); }
}
setInterval(() => db.prepare(`DELETE FROM sessions WHERE expires<?`).run(Date.now()), 3600e3).unref();
const killSessions = (uid) => db.prepare(`DELETE FROM sessions WHERE json_extract(data,'$.uid')=?`).run(uid);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], upgradeInsecureRequests: null } },
  hsts: PROD,
}));
app.use(express.json({ limit: '200kb' }));
app.use(session({
  name: 'cv.sid',
  secret: sessionSecret(),
  store: new SqliteStore(),
  resave: false, saveUninitialized: false, rolling: true,
  cookie: { httpOnly: true, sameSite: 'strict', secure: PROD && process.env.INSECURE_COOKIES !== '1', maxAge: SESSION_HOURS * 3600e3 },
}));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: PROD ? '1h' : 0 }));

// ---------- helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new HttpError(400, msg); };
const str = (v, max = 200) => (v == null ? null : String(v).trim().slice(0, max) || null);
const num = (v, label, { allowNull = true } = {}) => {
  if (v === null || v === undefined || v === '') { if (allowNull) return null; bad(`${label} is required`); }
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1e6) bad(`${label} must be a number 0 or higher`);
  return Math.round(n * 100) / 100;
};
const id = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) bad('Bad id'); return n; };

function statusOf(i) {
  if (i.on_hand == null) return 'Not counted';
  if (i.reorder_point == null || i.par_level == null) return 'Set levels';
  if (i.reorder_point >= i.par_level) return 'Check levels';
  return i.on_hand <= i.reorder_point ? 'ORDER' : 'OK';
}
const orderQty = (i) => (statusOf(i) === 'ORDER' ? Math.max(i.par_level - i.on_hand, 0) : 0);

// Every state-changing request must carry this header; browsers will not add it cross-site.
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'creekview') return res.status(403).json({ error: 'Bad request origin' });
  res.set('Cache-Control', 'no-store');
  next();
});

// Load the signed-in user fresh on every request so deactivation / role changes apply immediately.
app.use('/api', (req, res, next) => {
  if (req.session.uid) {
    const u = db.prepare(`SELECT id,username,display_name,role,must_change_password,active FROM users WHERE id=?`).get(req.session.uid);
    if (u && u.active) req.user = u; else req.session.destroy(() => {});
  }
  next();
});
const pub = (u) => ({ id: u.id, username: u.username, display_name: u.display_name, role: u.role, must_change_password: !!u.must_change_password });
const auth = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  if (req.user.must_change_password) return res.status(403).json({ error: 'Password change required', code: 'PASSWORD_CHANGE' });
  next();
};
const admin = (req, res, next) => (req.user && req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admins only' }));

// ---------- auth ----------
const fails = new Map(); // key -> {n, until}
const DUMMY = bcrypt.hashSync('not-a-real-password', 12);
app.post('/api/login', (req, res) => {
  const username = str(req.body.username, 60) || '';
  const password = String(req.body.password || '').slice(0, 200);
  const key = `${username.toLowerCase()}|${req.ip}`;
  const f = fails.get(key);
  if (f && f.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const u = db.prepare(`SELECT * FROM users WHERE username=?`).get(username);
  const ok = bcrypt.compareSync(password, u ? u.password_hash : DUMMY) && u && u.active;
  if (!ok) {
    const n = (f ? f.n : 0) + 1;
    fails.set(key, { n, until: n >= 8 ? Date.now() + 15 * 60e3 : 0 });
    if (n >= 8) fails.get(key).n = 0;
    audit(null, 'login.failed', 'user', u ? u.id : null, `Failed sign-in for "${username}"`);
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  fails.delete(key);
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Could not sign in' });
    req.session.uid = u.id;
    db.prepare(`UPDATE users SET last_login_at=? WHERE id=?`).run(now(), u.id);
    audit(u, 'login', 'user', u.id, `${u.username} signed in`);
    res.json({ user: pub(u) });
  });
});
app.post('/api/logout', (req, res) => {
  if (req.user) audit(req.user, 'logout', 'user', req.user.id, `${req.user.username} signed out`);
  req.session.destroy(() => { res.clearCookie('cv.sid'); res.json({ ok: true }); });
});
app.get('/api/me', (req, res) => res.json({ user: req.user ? pub(req.user) : null }));

const checkPassword = (pw, username) => {
  pw = String(pw || '');
  if (pw.length < 8) bad('Password must be at least 8 characters');
  if (pw.length > 200) bad('Password is too long');
  if (pw.toLowerCase() === String(username).toLowerCase()) bad('Password cannot be the same as the username');
  return pw;
};
app.post('/api/password', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  const row = db.prepare(`SELECT password_hash FROM users WHERE id=?`).get(req.user.id);
  if (!bcrypt.compareSync(String(req.body.current || ''), row.password_hash)) bad('Current password is not correct');
  const pw = checkPassword(req.body.next, req.user.username);
  if (bcrypt.compareSync(pw, row.password_hash)) bad('New password must be different from the current one');
  db.prepare(`UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?`).run(bcrypt.hashSync(pw, 12), req.user.id);
  db.prepare(`DELETE FROM sessions WHERE json_extract(data,'$.uid')=? AND sid<>?`).run(req.user.id, req.sessionID);
  audit(req.user, 'user.password', 'user', req.user.id, `${req.user.username} changed their own password`);
  res.json({ ok: true });
});

// ---------- inventory ----------
const ITEM_SQL = `SELECT i.*, a.name AS area,
  (SELECT COALESCE(SUM(o.qty-o.received_qty),0) FROM orders o WHERE o.item_id=i.id AND o.status IN ('ordered','partial')) AS on_order,
  (SELECT MAX(o.ordered_at) FROM orders o WHERE o.item_id=i.id AND o.status IN ('ordered','partial')) AS on_order_since
  FROM items i JOIN areas a ON a.id=i.area_id`;
const getItem = (itemId) => db.prepare(`${ITEM_SQL} WHERE i.id=?`).get(itemId) || (() => { throw new HttpError(404, 'Item not found'); })();

app.get('/api/bootstrap', auth, (req, res) => {
  res.json({
    user: pub(req.user),
    areas: db.prepare(`SELECT * FROM areas ORDER BY sort,name`).all(),
    items: db.prepare(`${ITEM_SQL} WHERE i.active=1 ORDER BY a.sort, i.name COLLATE NOCASE`).all(),
  });
});

app.post('/api/items/:id/count', auth, (req, res) => {
  const item = getItem(id(req.params.id));
  const qty = num(req.body.qty, 'Count', { allowNull: false });
  const at = now();
  db.transaction(() => {
    db.prepare(`INSERT INTO counts (item_id,user_id,username,prev_qty,qty,source,at) VALUES (?,?,?,?,?, 'count', ?)`).run(item.id, req.user.id, req.user.username, item.on_hand, qty, at);
    db.prepare(`UPDATE items SET on_hand=?, last_counted_at=?, last_counted_by=? WHERE id=?`).run(qty, at, req.user.username, item.id);
  })();
  res.json({ item: getItem(item.id) });
});

app.post('/api/items/:id/backorder', auth, (req, res) => {
  const item = getItem(id(req.params.id));
  const on = !!req.body.backordered;
  const note = on ? str(req.body.note, 300) : null;
  db.prepare(`UPDATE items SET backordered=?, backorder_note=?, backorder_at=?, backorder_by=? WHERE id=?`)
    .run(on ? 1 : 0, note, on ? now() : null, on ? req.user.username : null, item.id);
  audit(req.user, on ? 'backorder.flag' : 'backorder.clear', 'item', item.id,
    on ? `Flagged "${item.name}" as backordered${note ? ` (${note})` : ''}` : `Cleared backorder flag on "${item.name}"`);
  res.json({ item: getItem(item.id) });
});

app.get('/api/items/:id/history', auth, (req, res) => {
  const itemId = id(req.params.id);
  res.json({
    counts: db.prepare(`SELECT * FROM counts WHERE item_id=? ORDER BY at DESC LIMIT 50`).all(itemId),
    orders: db.prepare(`SELECT * FROM orders WHERE item_id=? ORDER BY ordered_at DESC LIMIT 50`).all(itemId),
    changes: db.prepare(`SELECT at,username,summary FROM audit_log WHERE entity='item' AND entity_id=? ORDER BY at DESC LIMIT 50`).all(itemId),
  });
});

// ---------- orders ----------
const ORDER_SQL = `SELECT o.*, i.name AS item, i.unit, a.name AS area FROM orders o JOIN items i ON i.id=o.item_id JOIN areas a ON a.id=i.area_id`;
app.post('/api/orders', auth, (req, res) => {
  const lines = Array.isArray(req.body.items) ? req.body.items : [];
  if (!lines.length || lines.length > 500) bad('Pick at least one item to order');
  const at = now();
  const ids = db.transaction(() => lines.map((l) => {
    const item = getItem(id(l.item_id));
    const qty = num(l.qty, `Quantity for ${item.name}`, { allowNull: false });
    if (qty <= 0) bad(`Quantity for ${item.name} must be more than 0`);
    return db.prepare(`INSERT INTO orders (item_id,qty,vendor,note,ordered_by,ordered_at) VALUES (?,?,?,?,?,?)`)
      .run(item.id, qty, str(l.vendor, 80) || item.vendor, str(l.note, 300), req.user.username, at).lastInsertRowid;
  }))();
  audit(req.user, 'order.create', 'order', null, `Marked ${ids.length} item${ids.length === 1 ? '' : 's'} as ordered`, { order_ids: ids });
  res.json({ ok: true, count: ids.length });
});

app.get('/api/orders', auth, (req, res) => {
  const where = [], args = [];
  if (req.query.status === 'open') where.push(`o.status IN ('ordered','partial')`);
  else if (['ordered', 'partial', 'received', 'cancelled'].includes(req.query.status)) { where.push(`o.status=?`); args.push(req.query.status); }
  const q = str(req.query.q, 80);
  if (q) { where.push(`(i.name LIKE ? OR o.ordered_by LIKE ? OR o.vendor LIKE ?)`); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  res.json({ orders: db.prepare(`${ORDER_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.ordered_at DESC, o.id DESC LIMIT 500`).all(...args) });
});

const getOrder = (oid) => db.prepare(`${ORDER_SQL} WHERE o.id=?`).get(oid) || (() => { throw new HttpError(404, 'Order not found'); })();
app.post('/api/orders/:id/receive', auth, (req, res) => {
  const o = getOrder(id(req.params.id));
  if (!['ordered', 'partial'].includes(o.status)) bad('This order is already closed');
  const qty = num(req.body.qty, 'Received quantity', { allowNull: false });
  if (qty <= 0) bad('Received quantity must be more than 0');
  const total = o.received_qty + qty, at = now();
  const done = total >= o.qty || !!req.body.close;
  db.transaction(() => {
    db.prepare(`UPDATE orders SET received_qty=?, status=?, received_by=?, received_at=?, closed_by=?, closed_at=? WHERE id=?`)
      .run(total, done ? 'received' : 'partial', req.user.username, at, done ? req.user.username : null, done ? at : null, o.id);
    if (req.body.add_to_stock !== false) {
      const item = getItem(o.item_id);
      const next = (item.on_hand || 0) + qty;
      db.prepare(`INSERT INTO counts (item_id,user_id,username,prev_qty,qty,source,at) VALUES (?,?,?,?,?, 'received', ?)`).run(item.id, req.user.id, req.user.username, item.on_hand, next, at);
      db.prepare(`UPDATE items SET on_hand=? WHERE id=?`).run(next, item.id);
    }
  })();
  audit(req.user, 'order.receive', 'order', o.id, `Received ${qty} of "${o.item}" (${total}/${o.qty})${done ? ' - order closed' : ''}`);
  res.json({ order: getOrder(o.id), item: getItem(o.item_id) });
});
app.post('/api/orders/:id/cancel', auth, admin, (req, res) => {
  const o = getOrder(id(req.params.id));
  if (!['ordered', 'partial'].includes(o.status)) bad('This order is already closed');
  const reason = str(req.body.reason, 300);
  db.prepare(`UPDATE orders SET status='cancelled', closed_by=?, closed_at=?, note=COALESCE(?,note) WHERE id=?`).run(req.user.username, now(), reason, o.id);
  audit(req.user, 'order.cancel', 'order', o.id, `Cancelled order of ${o.qty} "${o.item}"${reason ? ` (${reason})` : ''}`);
  res.json({ order: getOrder(o.id), item: getItem(o.item_id) });
});

app.get('/api/counts', auth, (req, res) => {
  const q = str(req.query.q, 80);
  const rows = db.prepare(`SELECT c.*, i.name AS item, i.unit, a.name AS area FROM counts c JOIN items i ON i.id=c.item_id JOIN areas a ON a.id=i.area_id
    ${q ? 'WHERE i.name LIKE ? OR c.username LIKE ?' : ''} ORDER BY c.at DESC, c.id DESC LIMIT 500`).all(...(q ? [`%${q}%`, `%${q}%`] : []));
  res.json({ counts: rows });
});

// ---------- admin: items & areas ----------
const ITEM_FIELDS = ['name', 'area_id', 'category', 'sub_category', 'location', 'unit', 'vendor', 'reorder_point', 'par_level', 'notes'];
const LABELS = { name: 'name', area_id: 'area', category: 'category', sub_category: 'sub-category', location: 'location', unit: 'unit', vendor: 'vendor', reorder_point: 'reorder point', par_level: 'par level', notes: 'notes' };
function readItem(body) {
  const v = {
    name: str(body.name, 160), area_id: id(body.area_id),
    category: str(body.category, 80), sub_category: str(body.sub_category, 80), location: str(body.location, 80),
    unit: str(body.unit, 40), vendor: str(body.vendor, 80),
    reorder_point: num(body.reorder_point, 'Reorder point'), par_level: num(body.par_level, 'Par level'), notes: str(body.notes, 500),
  };
  if (!v.name) bad('Item name is required');
  if (!db.prepare(`SELECT 1 FROM areas WHERE id=?`).get(v.area_id)) bad('Pick an area');
  if (v.reorder_point != null && v.par_level != null && v.reorder_point >= v.par_level) bad('Par level must be higher than the reorder point');
  return v;
}
app.post('/api/admin/items', auth, admin, (req, res) => {
  const v = readItem(req.body);
  const r = db.prepare(`INSERT INTO items (name,area_id,category,sub_category,location,unit,vendor,reorder_point,par_level,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(...ITEM_FIELDS.map((f) => v[f]), now());
  audit(req.user, 'item.create', 'item', r.lastInsertRowid, `Added item "${v.name}"`, v);
  res.json({ item: getItem(r.lastInsertRowid) });
});
app.put('/api/admin/items/:id', auth, admin, (req, res) => {
  const old = getItem(id(req.params.id));
  const v = readItem(req.body);
  const changes = {};
  for (const f of ITEM_FIELDS) if ((old[f] ?? null) !== (v[f] ?? null)) changes[LABELS[f]] = { from: old[f] ?? null, to: v[f] ?? null };
  if (changes.area) {
    const nm = (a) => db.prepare(`SELECT name FROM areas WHERE id=?`).get(a).name;
    changes.area = { from: nm(old.area_id), to: nm(v.area_id) };
  }
  if (!Object.keys(changes).length) return res.json({ item: old });
  db.prepare(`UPDATE items SET ${ITEM_FIELDS.map((f) => `${f}=?`).join(',')} WHERE id=?`).run(...ITEM_FIELDS.map((f) => v[f]), old.id);
  const text = Object.entries(changes).map(([k, c]) => `${k}: ${c.from ?? 'blank'} -> ${c.to ?? 'blank'}`).join('; ');
  audit(req.user, 'item.update', 'item', old.id, `Edited "${old.name}" - ${text}`, changes);
  res.json({ item: getItem(old.id) });
});
app.post('/api/admin/items/:id/archive', auth, admin, (req, res) => {
  const old = getItem(id(req.params.id));
  const active = req.body.active ? 1 : 0;
  db.prepare(`UPDATE items SET active=? WHERE id=?`).run(active, old.id);
  audit(req.user, active ? 'item.restore' : 'item.archive', 'item', old.id, `${active ? 'Restored' : 'Archived'} item "${old.name}"`);
  res.json({ item: getItem(old.id) });
});
app.get('/api/admin/items/archived', auth, admin, (req, res) => res.json({ items: db.prepare(`${ITEM_SQL} WHERE i.active=0 ORDER BY i.name COLLATE NOCASE`).all() }));

app.post('/api/admin/areas', auth, admin, (req, res) => {
  const name = str(req.body.name, 60); if (!name) bad('Area name is required');
  if (db.prepare(`SELECT 1 FROM areas WHERE name=?`).get(name)) bad('That area already exists');
  const sort = db.prepare(`SELECT COALESCE(MAX(sort),0)+1 s FROM areas`).get().s;
  const r = db.prepare(`INSERT INTO areas (name,sort) VALUES (?,?)`).run(name, sort);
  audit(req.user, 'area.create', 'area', r.lastInsertRowid, `Added area "${name}"`);
  res.json({ area: { id: r.lastInsertRowid, name, sort } });
});
app.put('/api/admin/areas/:id', auth, admin, (req, res) => {
  const a = db.prepare(`SELECT * FROM areas WHERE id=?`).get(id(req.params.id)); if (!a) throw new HttpError(404, 'Area not found');
  const name = str(req.body.name, 60); if (!name) bad('Area name is required');
  if (db.prepare(`SELECT 1 FROM areas WHERE name=? AND id<>?`).get(name, a.id)) bad('That area already exists');
  db.prepare(`UPDATE areas SET name=? WHERE id=?`).run(name, a.id);
  audit(req.user, 'area.update', 'area', a.id, `Renamed area "${a.name}" to "${name}"`);
  res.json({ area: { ...a, name } });
});

// ---------- admin: users ----------
const USER_COLS = `id,username,display_name,role,active,must_change_password,created_at,last_login_at`;
const adminCount = (exceptId) => db.prepare(`SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1 AND id<>?`).get(exceptId || 0).n;
app.get('/api/admin/users', auth, admin, (req, res) => res.json({ users: db.prepare(`SELECT ${USER_COLS} FROM users ORDER BY active DESC, username`).all() }));
app.post('/api/admin/users', auth, admin, (req, res) => {
  const username = str(req.body.username, 40);
  if (!username || !/^[a-zA-Z0-9._-]{3,40}$/.test(username)) bad('Username must be 3-40 letters, numbers, dots, dashes or underscores');
  if (db.prepare(`SELECT 1 FROM users WHERE username=?`).get(username)) bad('That username is taken');
  const role = req.body.role === 'admin' ? 'admin' : 'staff';
  const display = str(req.body.display_name, 80) || username;
  const pw = checkPassword(req.body.password, username);
  const r = db.prepare(`INSERT INTO users (username,display_name,role,password_hash,must_change_password,created_at) VALUES (?,?,?,?,1,?)`)
    .run(username, display, role, bcrypt.hashSync(pw, 12), now());
  audit(req.user, 'user.create', 'user', r.lastInsertRowid, `Created ${role} account "${username}" (${display})`);
  res.json({ ok: true });
});
app.put('/api/admin/users/:id', auth, admin, (req, res) => {
  const u = db.prepare(`SELECT ${USER_COLS} FROM users WHERE id=?`).get(id(req.params.id)); if (!u) throw new HttpError(404, 'User not found');
  const role = req.body.role === 'admin' ? 'admin' : 'staff';
  const active = req.body.active ? 1 : 0;
  const display = str(req.body.display_name, 80) || u.username;
  if (u.id === req.user.id && (!active || role !== 'admin')) bad('You cannot remove your own admin access. Ask another admin.');
  if (u.role === 'admin' && u.active && (role !== 'admin' || !active) && adminCount(u.id) === 0) bad('There must be at least one active admin');
  const ch = [];
  if (role !== u.role) ch.push(`role: ${u.role} -> ${role}`);
  if (active !== u.active) ch.push(active ? 'reactivated' : 'deactivated');
  if (display !== u.display_name) ch.push(`name: ${u.display_name} -> ${display}`);
  if (!ch.length) return res.json({ ok: true });
  db.prepare(`UPDATE users SET role=?, active=?, display_name=? WHERE id=?`).run(role, active, display, u.id);
  if (!active) killSessions(u.id);
  audit(req.user, 'user.update', 'user', u.id, `Updated account "${u.username}" - ${ch.join('; ')}`);
  res.json({ ok: true });
});
app.post('/api/admin/users/:id/reset-password', auth, admin, (req, res) => {
  const u = db.prepare(`SELECT id,username FROM users WHERE id=?`).get(id(req.params.id)); if (!u) throw new HttpError(404, 'User not found');
  const pw = checkPassword(req.body.password, u.username);
  db.prepare(`UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?`).run(bcrypt.hashSync(pw, 12), u.id);
  if (u.id !== req.user.id) killSessions(u.id);
  audit(req.user, 'user.reset', 'user', u.id, `Reset password for "${u.username}"`);
  res.json({ ok: true });
});

// ---------- admin: audit log ----------
function auditRows(query, limit) {
  const where = [], args = [];
  const q = str(query.q, 80);
  if (q) { where.push(`(summary LIKE ? OR username LIKE ?)`); args.push(`%${q}%`, `%${q}%`); }
  const type = str(query.type, 20);
  if (type && /^[a-z]+$/.test(type)) { where.push(`action LIKE ?`); args.push(`${type}.%`); }
  if (query.hideLogins === '1') where.push(`action NOT LIKE 'log%'`);
  return db.prepare(`SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...args, limit);
}
app.get('/api/admin/audit', auth, admin, (req, res) => res.json({ rows: auditRows(req.query, 500) }));

// ---------- CSV exports ----------
const cell = (v) => {
  if (v == null) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function sendCsv(req, res, name, head, rows) {
  audit(req.user, 'export', null, null, `Exported ${name} (${rows.length} rows)`);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="creekview-${name}-${now().slice(0, 10)}.csv"`);
  res.send('﻿' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n'));
}
const allItems = () => db.prepare(`${ITEM_SQL} WHERE i.active=1 ORDER BY a.sort, i.name COLLATE NOCASE`).all();
app.get('/api/export/inventory.csv', auth, (req, res) => sendCsv(req, res, 'inventory',
  ['Area', 'Item', 'Category', 'Sub-Category', 'Location', 'Vendor', 'Unit', 'On Hand', 'Reorder Point', 'Par Level', 'Order Qty', 'Status', 'On Order', 'Backordered', 'Backorder Note', 'Last Counted (UTC)', 'Counted By', 'Notes'],
  allItems().map((i) => [i.area, i.name, i.category, i.sub_category, i.location, i.vendor, i.unit, i.on_hand, i.reorder_point, i.par_level, orderQty(i) || '', statusOf(i), i.on_order || '', i.backordered ? 'YES' : '', i.backorder_note, i.last_counted_at, i.last_counted_by, i.notes])));
app.get('/api/export/order-list.csv', auth, (req, res) => sendCsv(req, res, 'order-list',
  ['Vendor', 'Area', 'Item', 'Unit', 'On Hand', 'Reorder Point', 'Par Level', 'Order Qty', 'Already On Order', 'Backordered', 'Backorder Note'],
  allItems().filter((i) => statusOf(i) === 'ORDER').sort((a, b) => (a.vendor || '~').localeCompare(b.vendor || '~'))
    .map((i) => [i.vendor, i.area, i.name, i.unit, i.on_hand, i.reorder_point, i.par_level, orderQty(i), i.on_order || '', i.backordered ? 'YES' : '', i.backorder_note])));
app.get('/api/export/orders.csv', auth, (req, res) => sendCsv(req, res, 'order-history',
  ['Order #', 'Ordered (UTC)', 'Ordered By', 'Area', 'Item', 'Qty', 'Unit', 'Vendor', 'Status', 'Received Qty', 'Received By', 'Received (UTC)', 'Closed By', 'Closed (UTC)', 'Note'],
  db.prepare(`${ORDER_SQL} ORDER BY o.ordered_at DESC, o.id DESC`).all()
    .map((o) => [o.id, o.ordered_at, o.ordered_by, o.area, o.item, o.qty, o.unit, o.vendor, o.status, o.received_qty, o.received_by, o.received_at, o.closed_by, o.closed_at, o.note])));
app.get('/api/export/counts.csv', auth, (req, res) => sendCsv(req, res, 'count-log',
  ['When (UTC)', 'User', 'Area', 'Item', 'Previous', 'New', 'Source'],
  db.prepare(`SELECT c.*, i.name item, a.name area FROM counts c JOIN items i ON i.id=c.item_id JOIN areas a ON a.id=i.area_id ORDER BY c.at DESC, c.id DESC`).all()
    .map((c) => [c.at, c.username, c.area, c.item, c.prev_qty, c.qty, c.source])));
app.get('/api/export/audit.csv', auth, admin, (req, res) => sendCsv(req, res, 'audit-log',
  ['When (UTC)', 'User', 'Action', 'Summary'], auditRows(req.query, 100000).map((r) => [r.at, r.username, r.action, r.summary])));

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

app.listen(PORT, () => console.log(`Creekview Inventory running on http://localhost:${PORT}`));
