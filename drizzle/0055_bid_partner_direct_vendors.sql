ALTER TABLE "vendors" ALTER COLUMN "application_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "partner_vendor_id" integer;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_partner_vendor_id_vendors_id_fk" FOREIGN KEY ("partner_vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bids_partner_idx" ON "bids" USING btree ("partner_vendor_id");