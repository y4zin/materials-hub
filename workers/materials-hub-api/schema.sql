CREATE TABLE IF NOT EXISTS site_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL UNIQUE CHECK (username = 'MAE'),
  password_hash TEXT NOT NULL CHECK (length(password_hash) = 64),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS admin_sessions_expires_at_idx
  ON admin_sessions (expires_at);

CREATE TABLE IF NOT EXISTS telegram_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bot_token_encrypted TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS site_files (
  file_id TEXT PRIMARY KEY CHECK (length(file_id) = 36),
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS site_file_chunks (
  file_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  chunk_data BLOB NOT NULL CHECK (length(chunk_data) <= 524288),
  PRIMARY KEY (file_id, chunk_index),
  FOREIGN KEY (file_id) REFERENCES site_files(file_id) ON DELETE CASCADE
);

INSERT INTO site_state (id, state_json, updated_at)
VALUES (1, '{"subjects":[],"posts":[],"notifications":[]}', unixepoch())
ON CONFLICT(id) DO NOTHING;
