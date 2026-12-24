-- Production already had the approval tables from the module's earlier, unreleased migrations, so 0033's
-- CREATE TABLE IF NOT EXISTS skipped them and these later columns were never added there. Safe to re-run:
-- a database that already has them (dev, or any fresh one built from 0033) is left unchanged.
ALTER TABLE "approval_documents" ADD COLUMN IF NOT EXISTS "verify_code" varchar(16);
--> statement-breakpoint
ALTER TABLE "approval_documents" ADD COLUMN IF NOT EXISTS "sealed" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "approval_steps" ADD COLUMN IF NOT EXISTS "output_sha256" varchar(64);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'approval_documents_verify_code_unique') THEN
    ALTER TABLE "approval_documents" ADD CONSTRAINT "approval_documents_verify_code_unique" UNIQUE ("verify_code");
  END IF;
END $$;
