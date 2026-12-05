CREATE TABLE IF NOT EXISTS site_sections (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 2 AND 40),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  image_url TEXT NOT NULL DEFAULT '' CHECK (length(image_url) <= 1000),
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS section_telegram_settings (
  section_id TEXT PRIMARY KEY,
  bot_token_encrypted TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (section_id) REFERENCES site_sections(id) ON DELETE CASCADE
);

INSERT INTO site_sections (id, name, description, image_url, state_json, updated_at)
SELECT 'materials', 'هندسة مواد', 'منشورات ومتطلبات هندسة المواد والمواد الجامعية المهمة.', '', state_json, updated_at
FROM site_state WHERE id = 1
ON CONFLICT(id) DO NOTHING;

INSERT INTO site_sections (id, name, description, image_url, state_json, updated_at)
VALUES ('civil', 'هندسة مدني', 'مساحة مستقلة وفارغة لمحتوى قسم هندسة المدني.', '', '{"subjects":[],"posts":[],"notifications":[]}', unixepoch())
ON CONFLICT(id) DO NOTHING;

INSERT INTO section_telegram_settings (section_id, bot_token_encrypted, chat_id, updated_at)
SELECT 'materials', bot_token_encrypted, chat_id, updated_at
FROM telegram_settings WHERE id = 1
ON CONFLICT(section_id) DO NOTHING;
