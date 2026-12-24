CREATE TABLE IF NOT EXISTS document_favorites (
  user_id CHAR(36) NOT NULL,
  node_id CHAR(36) NOT NULL,
  starred BOOLEAN NOT NULL,
  changed_at DATETIME(3) NOT NULL,
  PRIMARY KEY (user_id, node_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (node_id) REFERENCES knowledge_nodes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
