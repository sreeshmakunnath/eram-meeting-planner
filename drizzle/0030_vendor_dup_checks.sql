ALTER TABLE "vendor_applications" ADD COLUMN "bank_account_fp" varchar(64);--> statement-breakpoint
CREATE INDEX "vendor_apps_bank_fp_idx" ON "vendor_applications" USING btree ("bank_account_fp");