CREATE TABLE IF NOT EXISTS s2_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  room_code TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS s2_idx_messages_room_created ON s2_messages(room_id, created_at);
