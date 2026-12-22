CREATE TYPE "public"."unit_doc_kind" AS ENUM('REVENUE_SHEET', 'MONTHLY_REPORT', 'OTHER');--> statement-breakpoint
CREATE TABLE "target_group_units" (
	"group_id" integer NOT NULL,
	"business_unit_id" integer NOT NULL,
	"year" integer NOT NULL,
	"share_pct" numeric(5, 2) NOT NULL,
	CONSTRAINT "target_group_units_group_id_business_unit_id_pk" PRIMARY KEY("group_id","business_unit_id"),
	CONSTRAINT "target_group_units_share_ok" CHECK ("target_group_units"."share_pct" > 0 and "target_group_units"."share_pct" <= 100)
);
--> statement-breakpoint
CREATE TABLE "target_groups" (
	"id" serial PRIMARY KEY NOT NULL,
	"year" integer NOT NULL,
	"name" varchar(100) NOT NULL,
	"target_usd" numeric(14, 2) NOT NULL,
	"notes" text,
	"created_by_id" integer,
	"updated_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "target_groups_target_ok" CHECK ("target_groups"."target_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "unit_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_unit_id" integer NOT NULL,
	"year" integer NOT NULL,
	"month" integer,
	"kind" "unit_doc_kind" NOT NULL,
	"title" varchar(200) NOT NULL,
	"storage_key" varchar(500) NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"mime_type" varchar(100) NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"uploaded_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_documents_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "unit_documents_month_ok" CHECK ("unit_documents"."month" is null or "unit_documents"."month" between 1 and 12)
);
--> statement-breakpoint
CREATE TABLE "unit_revenue" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_unit_id" integer NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"revenue_usd" numeric(14, 2) NOT NULL,
	"note" varchar(500),
	"entered_by_id" integer,
	"updated_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_revenue_month_ok" CHECK ("unit_revenue"."month" between 1 and 12),
	CONSTRAINT "unit_revenue_amount_ok" CHECK ("unit_revenue"."revenue_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "target_group_units" ADD CONSTRAINT "target_group_units_group_id_target_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."target_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_group_units" ADD CONSTRAINT "target_group_units_business_unit_id_business_units_id_fk" FOREIGN KEY ("business_unit_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_groups" ADD CONSTRAINT "target_groups_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_groups" ADD CONSTRAINT "target_groups_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_documents" ADD CONSTRAINT "unit_documents_business_unit_id_business_units_id_fk" FOREIGN KEY ("business_unit_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_documents" ADD CONSTRAINT "unit_documents_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_revenue" ADD CONSTRAINT "unit_revenue_business_unit_id_business_units_id_fk" FOREIGN KEY ("business_unit_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_revenue" ADD CONSTRAINT "unit_revenue_entered_by_id_users_id_fk" FOREIGN KEY ("entered_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_revenue" ADD CONSTRAINT "unit_revenue_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "target_group_units_year_bu_uq" ON "target_group_units" USING btree ("year","business_unit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "target_groups_year_name_uq" ON "target_groups" USING btree ("year","name");--> statement-breakpoint
CREATE INDEX "unit_documents_bu_year_idx" ON "unit_documents" USING btree ("business_unit_id","year","month");--> statement-breakpoint
CREATE UNIQUE INDEX "unit_revenue_bu_month_uq" ON "unit_revenue" USING btree ("business_unit_id","year","month");