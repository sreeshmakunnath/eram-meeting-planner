CREATE TYPE "public"."contract_doc_kind" AS ENUM('CONTRACT', 'AWARD_LETTER', 'PO', 'AMENDMENT', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."contract_status" AS ENUM('AWARDED', 'MOBILISING', 'ACTIVE', 'SUSPENDED', 'COMPLETED', 'TERMINATED');--> statement-breakpoint
CREATE TYPE "public"."price_structure" AS ENUM('RATE_PER_HEAD', 'LUMP_SUM', 'UNIT_RATES', 'COST_PLUS');--> statement-breakpoint
CREATE TABLE "contract_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"contract_id" integer NOT NULL,
	"kind" "contract_doc_kind" NOT NULL,
	"name" varchar(200) NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"storage_key" varchar(300) NOT NULL,
	"mime_type" varchar(100) NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"uploaded_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_documents_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "contracts" (
	"id" serial PRIMARY KEY NOT NULL,
	"bid_id" integer NOT NULL,
	"title" varchar(200) NOT NULL,
	"contract_no" varchar(100),
	"po_no" varchar(100),
	"status" "contract_status" DEFAULT 'AWARDED' NOT NULL,
	"awarded_value" numeric(14, 2),
	"price_structure" "price_structure",
	"retention_pct" numeric(5, 2),
	"payment_terms" text,
	"award_date" date,
	"start_date" date,
	"end_date" date,
	"option_months" integer,
	"completed_date" date,
	"planned_headcount" integer,
	"rotation" boolean DEFAULT false NOT NULL,
	"rotation_pattern" varchar(20),
	"notes" text,
	"created_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contracts_bid_id_unique" UNIQUE("bid_id")
);
--> statement-breakpoint
ALTER TABLE "contract_documents" ADD CONSTRAINT "contract_documents_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_documents" ADD CONSTRAINT "contract_documents_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_bid_id_bids_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."bids"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_documents_contract_idx" ON "contract_documents" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "contracts_status_idx" ON "contracts" USING btree ("status","end_date");