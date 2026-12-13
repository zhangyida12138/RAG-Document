CREATE TABLE IF NOT EXISTS publications (
  node_id CHAR(36) PRIMARY KEY,
  author_id CHAR(36) NOT NULL,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  visible BOOLEAN NOT NULL DEFAULT TRUE,
  INDEX author_nodes(author_id,published),
  FOREIGN KEY(node_id) REFERENCES knowledge_nodes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

-- Existing pages retain the access their owners already granted.
INSERT INTO publications(node_id,author_id,published)
SELECT k.id,k.owner_id,TRUE FROM knowledge_nodes k
LEFT JOIN publications p ON p.node_id=k.id WHERE p.node_id IS NULL;
