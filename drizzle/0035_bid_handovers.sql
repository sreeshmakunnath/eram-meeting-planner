CREATE TYPE "public"."bid_handover_status" AS ENUM('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "bid_handovers" (
	"id" serial PRIMARY KEY NOT NULL,
	"bid_id" integer NOT NULL,
	"status" "bid_handover_status" DEFAULT 'PENDING' NOT NULL,
	"from_bu_id" integer NOT NULL,
	"from_owner_id" integer,
	"from_client_id" integer NOT NULL,
	"to_bu_id" integer NOT NULL,
	"to_client_id" integer,
	"to_owner_id" integer,
	"note" text,
	"decision_note" text,
	"requested_by_id" integer,
	"decided_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "originated_by_id" integer;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "origin_bu_id" integer;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_bid_id_bids_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."bids"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_from_bu_id_business_units_id_fk" FOREIGN KEY ("from_bu_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_from_owner_id_users_id_fk" FOREIGN KEY ("from_owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_from_client_id_clients_id_fk" FOREIGN KEY ("from_client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_to_bu_id_business_units_id_fk" FOREIGN KEY ("to_bu_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_to_client_id_clients_id_fk" FOREIGN KEY ("to_client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_to_owner_id_users_id_fk" FOREIGN KEY ("to_owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_requested_by_id_users_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_handovers" ADD CONSTRAINT "bid_handovers_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bid_handovers_bid_idx" ON "bid_handovers" USING btree ("bid_id");--> statement-breakpoint
CREATE INDEX "bid_handovers_to_bu_idx" ON "bid_handovers" USING btree ("to_bu_id","status");--> statement-breakpoint
CREATE INDEX "bid_handovers_from_client_idx" ON "bid_handovers" USING btree ("from_client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bid_handovers_one_pending_idx" ON "bid_handovers" USING btree ("bid_id") WHERE status = 'PENDING';--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_originated_by_id_users_id_fk" FOREIGN KEY ("originated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_origin_bu_id_business_units_id_fk" FOREIGN KEY ("origin_bu_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bids_originated_by_idx" ON "bids" USING btree ("originated_by_id");--> statement-breakpoint
-- Existing bids: credit the current owner (or whoever added it) and the unit the bid is in now
UPDATE "bids" SET "originated_by_id" = COALESCE("owner_id", "created_by_id"), "origin_bu_id" = "business_unit_id" WHERE "origin_bu_id" IS NULL;
