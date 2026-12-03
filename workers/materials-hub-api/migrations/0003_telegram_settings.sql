CREATE TABLE IF NOT EXISTS telegram_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bot_token_encrypted TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
