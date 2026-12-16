CREATE TABLE IF NOT EXISTS league_email_updates (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sent_at INTEGER NOT NULL,
  results TEXT NOT NULL
);
