CREATE TABLE IF NOT EXISTS oauth_grants (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  client_id VARCHAR(80) NOT NULL,
  redirect_uri VARCHAR(1024) NOT NULL,
  scope VARCHAR(128) NOT NULL,
  spaces JSON NOT NULL,
  challenge CHAR(43) NOT NULL,
  code_hash CHAR(64) UNIQUE,
  access_hash CHAR(64) UNIQUE,
  access_until DATETIME(3),
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  last_used DATETIME(3),
  revoked_at DATETIME(3),
  INDEX (expires_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

-- Keep spent digests until the grant expires so replay invalidates the whole family.
CREATE TABLE IF NOT EXISTS oauth_refresh (
  digest CHAR(64) PRIMARY KEY,
  grant_id CHAR(36) NOT NULL,
  spent BOOLEAN NOT NULL DEFAULT FALSE,
  FOREIGN KEY (grant_id) REFERENCES oauth_grants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
