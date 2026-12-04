ALTER TABLE games ADD COLUMN total_line REAL;
--> statement-breakpoint
ALTER TABLE games ADD COLUMN home_spread REAL;
--> statement-breakpoint
ALTER TABLE games ADD COLUMN away_score INTEGER;
--> statement-breakpoint
ALTER TABLE games ADD COLUMN home_score INTEGER;
--> statement-breakpoint
ALTER TABLE games ADD COLUMN away_source TEXT REFERENCES games(id);
--> statement-breakpoint
ALTER TABLE games ADD COLUMN home_source TEXT REFERENCES games(id);
--> statement-breakpoint
ALTER TABLE games ADD COLUMN championship INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE UNIQUE INDEX one_championship ON games(championship) WHERE championship=1;
--> statement-breakpoint
ALTER TABLE sheet_picks ADD COLUMN team TEXT;
--> statement-breakpoint
CREATE TABLE total_picks (sheet TEXT NOT NULL REFERENCES sheets(id), game TEXT NOT NULL REFERENCES games(id), side TEXT NOT NULL CHECK (side IN ('over','under')), PRIMARY KEY(sheet,game));
--> statement-breakpoint
CREATE TABLE score_guesses (sheet TEXT PRIMARY KEY REFERENCES sheets(id), game TEXT NOT NULL REFERENCES games(id), winning INTEGER NOT NULL, losing INTEGER NOT NULL);
