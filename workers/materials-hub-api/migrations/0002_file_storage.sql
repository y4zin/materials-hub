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
