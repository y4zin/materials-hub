-- نقل اسم حساب الممثل إلى MAE مع الحفاظ على hash الحالي وإبطال الجلسات القديمة.
CREATE TABLE admin_credentials_new (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL UNIQUE CHECK (username = 'MAE'),
  password_hash TEXT NOT NULL CHECK (length(password_hash) = 64),
  updated_at INTEGER NOT NULL
);

INSERT INTO admin_credentials_new (id, username, password_hash, updated_at)
SELECT id, 'MAE', password_hash, updated_at FROM admin_credentials WHERE id = 1;

DROP TABLE admin_credentials;
ALTER TABLE admin_credentials_new RENAME TO admin_credentials;
DELETE FROM admin_sessions;
