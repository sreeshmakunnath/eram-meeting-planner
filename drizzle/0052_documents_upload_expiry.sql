-- Documents: plain uploads (status STORED), a reference, an expiry date and "expired – closed". Only adds; no rows
-- change. Re-runnable, so it is safe even where the approval tables differ (see 0050).
ALTER TYPE "public"."approval_doc_status" ADD VALUE IF NOT EXISTS 'STORED';--> statement-breakpoint
ALTER TABLE "approval_documents" ADD COLUMN IF NOT EXISTS "reference" varchar(100);--> statement-breakpoint
ALTER TABLE "approval_documents" ADD COLUMN IF NOT EXISTS "expires_on" date;--> statement-breakpoint
ALTER TABLE "approval_documents" ADD COLUMN IF NOT EXISTS "expiry_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approval_documents" ADD COLUMN IF NOT EXISTS "expiry_closed_by" integer;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'approval_documents_expiry_closed_by_users_id_fk') THEN
    ALTER TABLE "approval_documents" ADD CONSTRAINT "approval_documents_expiry_closed_by_users_id_fk" FOREIGN KEY ("expiry_closed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_documents_owner_created_idx" ON "approval_documents" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_documents_expires_idx" ON "approval_documents" USING btree ("expires_on");
