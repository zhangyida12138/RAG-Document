CREATE TABLE IF NOT EXISTS note_versions (
  note_id CHAR(36) NOT NULL,
  seq INT UNSIGNED NOT NULL,
  author_id CHAR(36) NOT NULL,
  author_name VARCHAR(100) NOT NULL,
  changed_at DATETIME(3) NOT NULL,
  restored_from INT UNSIGNED NULL,
  undo_delta MEDIUMBLOB NOT NULL,
  checkpoint MEDIUMBLOB NULL,
  PRIMARY KEY (note_id,seq),
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
