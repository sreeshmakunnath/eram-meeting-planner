ALTER TABLE "bids" ADD COLUMN "next_follow_up_date" date;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "next_follow_up_note" text;--> statement-breakpoint
CREATE INDEX "bids_follow_up_idx" ON "bids" USING btree ("next_follow_up_date");