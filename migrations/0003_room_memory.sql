CREATE TABLE IF NOT EXISTS s2_room_memory (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS s2_idx_room_memory_room ON s2_room_memory(room_id, created_at);
