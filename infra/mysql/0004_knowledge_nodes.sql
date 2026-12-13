-- Preserve existing document URLs. A directory has its own ID and no note.
CREATE TABLE IF NOT EXISTS knowledge_nodes (
  id CHAR(36) PRIMARY KEY,
  note_id CHAR(36) UNIQUE,
  owner_id CHAR(36) NOT NULL,
  space_id CHAR(36),
  name VARCHAR(200) NOT NULL,
  parent_id CHAR(36),
  sort_order INT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  archived_at DATETIME(3),
  INDEX tree_order (owner_id,space_id,parent_id,sort_order),
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id) REFERENCES knowledge_nodes(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

INSERT INTO knowledge_nodes (id,note_id,owner_id,space_id,name,sort_order,created_at)
SELECT n.id,n.id,n.owner_id,s.space_id,n.title,n.sort_order,n.created_at
FROM notes n LEFT JOIN space_notes s ON s.note_id=n.id
LEFT JOIN knowledge_nodes k ON k.id=n.id WHERE k.id IS NULL;

UPDATE knowledge_nodes k JOIN notes n ON n.id=k.note_id
JOIN knowledge_nodes p ON p.id=n.parent_id AND p.owner_id=k.owner_id AND p.space_id <=> k.space_id
SET k.parent_id=p.id WHERE k.parent_id IS NULL;
