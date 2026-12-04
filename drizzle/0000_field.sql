CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE sessions (token TEXT PRIMARY KEY, uid TEXT NOT NULL, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE pools (id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE);
--> statement-breakpoint
CREATE TABLE members (pool TEXT NOT NULL, uid TEXT NOT NULL, PRIMARY KEY(pool,uid));
--> statement-breakpoint
CREATE TABLE games (id TEXT PRIMARY KEY, bowl TEXT NOT NULL, away TEXT NOT NULL, home TEXT NOT NULL, kickoff INTEGER NOT NULL, winner TEXT);
--> statement-breakpoint
CREATE TABLE picks (pool TEXT NOT NULL, uid TEXT NOT NULL, game TEXT NOT NULL, side TEXT NOT NULL, PRIMARY KEY(pool,uid,game));
