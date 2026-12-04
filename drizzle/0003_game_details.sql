ALTER TABLE games ADD COLUMN location TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN watch_on TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN away_rank TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN home_rank TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN away_conference TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN home_conference TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN away_record TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN home_record TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN away_conference_record TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN home_conference_record TEXT NOT NULL DEFAULT '';
