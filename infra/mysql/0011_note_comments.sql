CREATE TABLE IF NOT EXISTS note_comments (
  id CHAR(36) PRIMARY KEY,
  note_id CHAR(36) NOT NULL,
  parent_id CHAR(36) NULL,
  block_id CHAR(36) NULL,
  excerpt VARCHAR(240) NOT NULL DEFAULT '',
  author_id CHAR(36) NOT NULL,
  author_name VARCHAR(100) NOT NULL,
  body TEXT NOT NULL,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL,
  INDEX thread_order (note_id, created_at, id),
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
