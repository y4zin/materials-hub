CREATE TABLE IF NOT EXISTS section_images (
  section_id TEXT PRIMARY KEY,
  image_data TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (section_id) REFERENCES site_sections(id) ON DELETE CASCADE
);
