-- PenguLive sunucusu (Cloudflare D1 / SQLite). Tekrar çalıştırılabilir (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  message TEXT NOT NULL,
  contact TEXT,
  platform TEXT,
  app_version TEXT,
  status TEXT NOT NULL DEFAULT 'bekliyor',
  admin_note TEXT,
  token TEXT
);
CREATE INDEX IF NOT EXISTS reports_token ON reports(token);

CREATE TABLE IF NOT EXISTS report_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  report_id INTEGER,
  contact TEXT,
  message TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS mod_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  client TEXT,
  platform TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  secs INTEGER,
  ok INTEGER NOT NULL DEFAULT 1,
  source TEXT,
  mod_twitch TEXT,
  mod_kick TEXT
);
CREATE INDEX IF NOT EXISTS mod_log_target ON mod_log(target);

CREATE TABLE IF NOT EXISTS roles (
  platform TEXT NOT NULL,
  username TEXT NOT NULL,
  can_modlog INTEGER NOT NULL DEFAULT 0,
  can_reports INTEGER NOT NULL DEFAULT 0,
  can_stats INTEGER NOT NULL DEFAULT 0,
  can_stream INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (platform, username)
);

CREATE TABLE IF NOT EXISTS errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  client TEXT,
  platform TEXT,
  version TEXT,
  account TEXT,
  kind TEXT,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS app_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  announcement TEXT NOT NULL DEFAULT '',
  announcement_at TEXT,
  maintenance INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  eta TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO app_config (id) VALUES (1);

CREATE TABLE IF NOT EXISTS pro_users (
  platform TEXT NOT NULL,
  username TEXT NOT NULL,
  until TEXT,
  note TEXT,
  source TEXT NOT NULL DEFAULT 'elle',
  added_at TEXT NOT NULL,
  PRIMARY KEY (platform, username)
);
CREATE TABLE IF NOT EXISTS pro_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  open INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO pro_config (id, open) VALUES (1, 1);

-- Kötüye kullanım sınırı (dakikalık sayaç)
CREATE TABLE IF NOT EXISTS hits (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  until INTEGER NOT NULL
);
