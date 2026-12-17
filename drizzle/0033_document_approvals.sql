-- Document approvals. Written to be safe to re-run: the shared dev/demo database already has these tables from
-- the module's earlier (unreleased) migrations, so existing objects are skipped; a fresh database gets them all.
DO $$ BEGIN
  CREATE TYPE "public"."approval_doc_status" AS ENUM('DRAFT', 'IN_PROGRESS', 'APPROVED', 'REJECTED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."approval_step_status" AS ENUM('WAITING', 'PENDING', 'APPROVED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "approval_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"owner_id" integer NOT NULL,
	"business_unit_id" integer NOT NULL,
	"status" "approval_doc_status" DEFAULT 'DRAFT' NOT NULL,
	"file_key" varchar(300) NOT NULL,
	"file_name" varchar(200) NOT NULL,
	"file_size" integer NOT NULL,
	"page_count" integer NOT NULL,
	"original_sha256" varchar(64) NOT NULL,
	"signed_key" varchar(300),
	"signed_sha256" varchar(64),
	"verify_code" varchar(16),
	"sealed" boolean DEFAULT false NOT NULL,
	"revision_of_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "approval_documents_verify_code_unique" UNIQUE("verify_code")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "approval_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_id" integer NOT NULL,
	"step_order" integer NOT NULL,
	"approver_id" integer NOT NULL,
	"page" integer,
	"x" double precision,
	"y" double precision,
	"width" double precision,
	"height" double precision,
	"status" "approval_step_status" DEFAULT 'WAITING' NOT NULL,
	"remarks" text,
	"acted_at" timestamp with time zone,
	"output_sha256" varchar(64)
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "signature_key" varchar(300);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "approval_documents" ADD CONSTRAINT "approval_documents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "approval_documents" ADD CONSTRAINT "approval_documents_business_unit_id_business_units_id_fk" FOREIGN KEY ("business_unit_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "approval_documents" ADD CONSTRAINT "approval_documents_revision_of_id_approval_documents_id_fk" FOREIGN KEY ("revision_of_id") REFERENCES "public"."approval_documents"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_document_id_approval_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."approval_documents"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_documents_owner_idx" ON "approval_documents" USING btree ("owner_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "approval_steps_order_uq" ON "approval_steps" USING btree ("document_id","step_order");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_steps_approver_idx" ON "approval_steps" USING btree ("approver_id","status");
