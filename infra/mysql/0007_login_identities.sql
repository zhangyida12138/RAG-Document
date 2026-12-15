CREATE TABLE IF NOT EXISTS login_identities (
  kind VARCHAR(12) NOT NULL,
  subject VARCHAR(191) NOT NULL,
  user_id CHAR(36) NOT NULL,
  PRIMARY KEY (kind, subject),
  UNIQUE KEY one_per_provider (user_id, kind),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
