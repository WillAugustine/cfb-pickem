ALTER TABLE games ADD COLUMN section TEXT NOT NULL DEFAULT 'Money Line';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN away_fact TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN home_fact TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE sheets (id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX sheets_owner ON sheets(uid);
--> statement-breakpoint
CREATE TABLE sheet_picks (sheet TEXT NOT NULL REFERENCES sheets(id), game TEXT NOT NULL REFERENCES games(id), side TEXT NOT NULL CHECK (side IN ('away','home')), PRIMARY KEY(sheet,game));
--> statement-breakpoint
INSERT INTO sheets SELECT m.pool || ':' || m.uid, m.uid, p.name FROM members m JOIN pools p ON p.id=m.pool;
--> statement-breakpoint
INSERT INTO sheet_picks SELECT p.pool || ':' || p.uid, p.game, p.side FROM picks p
JOIN sheets s ON s.id=p.pool || ':' || p.uid JOIN games g ON g.id=p.game;
