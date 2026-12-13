ALTER TABLE "business_units" ADD COLUMN "accepts_vendor_apps" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Keep today's portal as it is: every active unit stays listed until its Admins switch it off.
UPDATE "business_units" SET "accepts_vendor_apps" = true WHERE "active" = true;
