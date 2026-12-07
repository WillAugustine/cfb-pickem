CREATE TABLE IF NOT EXISTS bracket_team_stats (
  season INTEGER NOT NULL,
  school_key TEXT NOT NULL,
  stats TEXT NOT NULL,
  PRIMARY KEY (season, school_key)
);
