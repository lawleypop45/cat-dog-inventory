// Database setup: schema, first-run seed, and small helpers.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'inventory.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','staff')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS areas (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  area_id INTEGER NOT NULL REFERENCES areas(id),
  name TEXT NOT NULL,
  category TEXT, sub_category TEXT, location TEXT, unit TEXT, vendor TEXT,
  on_hand REAL, reorder_point REAL, par_level REAL,
  notes TEXT,
  backordered INTEGER NOT NULL DEFAULT 0,
  backorder_note TEXT, backorder_at TEXT, backorder_by TEXT,
  last_counted_at TEXT, last_counted_by TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS items_area ON items(area_id);
CREATE TABLE IF NOT EXISTS counts (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  username TEXT NOT NULL,
  prev_qty REAL, qty REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'count',
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS counts_item ON counts(item_id, at);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL,
  vendor TEXT, note TEXT,
  status TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered','partial','received','cancelled')),
  ordered_by TEXT NOT NULL, ordered_at TEXT NOT NULL,
  received_qty REAL NOT NULL DEFAULT 0,
  received_by TEXT, received_at TEXT,
  closed_by TEXT, closed_at TEXT
);
CREATE INDEX IF NOT EXISTS orders_item ON orders(item_id, ordered_at);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_id INTEGER, username TEXT NOT NULL,
  action TEXT NOT NULL, entity TEXT, entity_id INTEGER,
  summary TEXT NOT NULL, detail TEXT
);
CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at);
CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

const now = () => new Date().toISOString();

function audit(user, action, entity, entityId, summary, detail) {
  db.prepare(`INSERT INTO audit_log (at,user_id,username,action,entity,entity_id,summary,detail) VALUES (?,?,?,?,?,?,?,?)`)
    .run(now(), user ? user.id : null, user ? user.username : 'system', action, entity || null, entityId || null, summary, detail ? JSON.stringify(detail) : null);
}

// Stable session secret, generated once and kept with the data.
function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const row = db.prepare(`SELECT value FROM settings WHERE key='session_secret'`).get();
  if (row) return row.value;
  const s = crypto.randomBytes(48).toString('hex');
  db.prepare(`INSERT INTO settings VALUES ('session_secret',?)`).run(s);
  return s;
}

function seed() {
  if (!db.prepare(`SELECT 1 FROM users LIMIT 1`).get()) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const generated = !process.env.ADMIN_PASSWORD;
    const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    db.prepare(`INSERT INTO users (username,display_name,role,password_hash,must_change_password,created_at) VALUES (?,?,?,?,1,?)`)
      .run(username, 'Administrator', 'admin', bcrypt.hashSync(password, 12), now());
    audit(null, 'user.create', 'user', 1, `First admin account "${username}" created`);
    console.log('\n==============================================');
    console.log(' First run: admin account created');
    console.log(`   username: ${username}`);
    if (generated) console.log(`   password: ${password}   (shown once - you must change it at first login)`);
    else console.log('   password: from ADMIN_PASSWORD (you must change it at first login)');
    console.log('==============================================\n');
  }
  if (!db.prepare(`SELECT 1 FROM areas LIMIT 1`).get()) {
    const file = path.join(__dirname, '..', 'seed', 'items.json');
    if (!fs.existsSync(file)) return;
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    const areaIds = new Map();
    const insArea = db.prepare(`INSERT INTO areas (name,sort) VALUES (?,?)`);
    const insItem = db.prepare(`INSERT INTO items (area_id,name,category,sub_category,location,unit,on_hand,reorder_point,par_level,notes,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    db.transaction(() => {
      for (const r of rows) {
        if (!areaIds.has(r.area)) areaIds.set(r.area, insArea.run(r.area, areaIds.size).lastInsertRowid);
        insItem.run(areaIds.get(r.area), r.name, r.category, r.sub_category, r.location, r.unit, r.on_hand, r.reorder_point, r.par_level, r.notes, now());
      }
    })();
    audit(null, 'import', 'item', null, `Imported ${rows.length} items in ${areaIds.size} areas from the 2026 spreadsheet`);
    console.log(`Imported ${rows.length} items from seed/items.json`);
  }
}
seed();

module.exports = { db, now, audit, sessionSecret };
