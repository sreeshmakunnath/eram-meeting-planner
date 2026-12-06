CREATE TYPE "public"."vendor_app_status" AS ENUM('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'INFO_REQUESTED', 'APPROVED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."vendor_check_result" AS ENUM('PASS', 'FAIL', 'NEEDS_INFO');--> statement-breakpoint
CREATE TYPE "public"."vendor_doc_requirement" AS ENUM('REQUIRED', 'OPTIONAL', 'IF_TAX_REGISTERED');--> statement-breakpoint
CREATE TYPE "public"."vendor_doc_review" AS ENUM('PENDING', 'OK', 'NEEDS_REPLACEMENT', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."vendor_status" AS ENUM('ACTIVE', 'INACTIVE');--> statement-breakpoint
CREATE TABLE "vendor_app_assignments" (
	"id" serial PRIMARY KEY NOT NULL,
	"application_id" integer NOT NULL,
	"assigned_to_id" integer NOT NULL,
	"assigned_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "vendor_app_categories" (
	"application_id" integer NOT NULL,
	"category_id" integer NOT NULL,
	CONSTRAINT "vendor_app_categories_application_id_category_id_pk" PRIMARY KEY("application_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "vendor_app_checks" (
	"application_id" integer NOT NULL,
	"section" varchar(20) NOT NULL,
	"result" "vendor_check_result" NOT NULL,
	"note" text,
	"checked_by_id" integer,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_app_checks_application_id_section_pk" PRIMARY KEY("application_id","section")
);
--> statement-breakpoint
CREATE TABLE "vendor_app_comments" (
	"id" serial PRIMARY KEY NOT NULL,
	"application_id" integer NOT NULL,
	"author_id" integer,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_app_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"application_id" integer NOT NULL,
	"requirement_id" integer,
	"doc_type_code" varchar(40) NOT NULL,
	"label" varchar(150) NOT NULL,
	"storage_key" varchar(300) NOT NULL,
	"original_name" varchar(255) NOT NULL,
	"mime_type" varchar(100) NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"issued_on" date,
	"expires_on" date,
	"review_status" "vendor_doc_review" DEFAULT 'PENDING' NOT NULL,
	"reviewer_note" text,
	"reviewed_by_id" integer,
	"reviewed_at" timestamp with time zone,
	"superseded_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_app_documents_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "vendor_applications" (
	"id" serial PRIMARY KEY NOT NULL,
	"reference" varchar(20),
	"business_unit_id" integer NOT NULL,
	"status" "vendor_app_status" DEFAULT 'DRAFT' NOT NULL,
	"assigned_to_id" integer,
	"version" integer DEFAULT 0 NOT NULL,
	"steps_done" integer DEFAULT 0 NOT NULL,
	"legal_name" varchar(200) NOT NULL,
	"legal_name_local" varchar(200),
	"trading_name" varchar(200),
	"country" varchar(2) NOT NULL,
	"legal_form" varchar(40),
	"registration_number" varchar(40),
	"registration_number_norm" varchar(40),
	"registration_issued" date,
	"registration_expiry" date,
	"year_established" integer,
	"employees_band" varchar(20),
	"website" varchar(300),
	"primary_email" varchar(150) NOT NULL,
	"tax_registered" boolean,
	"tax_id" varchar(40),
	"tax_id_norm" varchar(40),
	"tax_cert_expiry" date,
	"bank_name" varchar(150),
	"bank_country" varchar(2),
	"account_holder" varchar(200),
	"bank_account_enc" text,
	"bank_account_last4" varchar(4),
	"bank_account_is_iban" boolean,
	"bank_swift" varchar(11),
	"bank_local_code" varchar(30),
	"currency" varchar(3),
	"payment_terms" varchar(100),
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"declarations" jsonb,
	"draft_token_hash" varchar(64),
	"token_expires_at" timestamp with time zone,
	"created_ip" varchar(64),
	"info_request" jsonb,
	"recommendation" varchar(20),
	"recommendation_note" text,
	"recommended_by_id" integer,
	"recommended_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_id" integer,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_applications_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
CREATE TABLE "vendor_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_unit_id" integer NOT NULL,
	"name" varchar(100) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_doc_requirements" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_unit_id" integer,
	"country" varchar(2),
	"category_id" integer,
	"doc_type_code" varchar(40) NOT NULL,
	"label" varchar(150) NOT NULL,
	"requirement" "vendor_doc_requirement" DEFAULT 'OPTIONAL' NOT NULL,
	"has_expiry" boolean DEFAULT false NOT NULL,
	"multiple" boolean DEFAULT false NOT NULL,
	"help_text" varchar(300),
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_field_validators" (
	"id" serial PRIMARY KEY NOT NULL,
	"country" varchar(2) NOT NULL,
	"field" varchar(30) NOT NULL,
	"pattern" varchar(200) NOT NULL,
	"blocking" boolean DEFAULT false NOT NULL,
	"message" varchar(200) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendors" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(20) NOT NULL,
	"application_id" integer NOT NULL,
	"business_unit_id" integer NOT NULL,
	"legal_name" varchar(200) NOT NULL,
	"country" varchar(2) NOT NULL,
	"registration_number" varchar(40),
	"tax_id" varchar(40),
	"contact_name" varchar(100),
	"contact_email" varchar(150) NOT NULL,
	"contact_phone" varchar(30),
	"status" "vendor_status" DEFAULT 'ACTIVE' NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"approved_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendors_code_unique" UNIQUE("code"),
	CONSTRAINT "vendors_application_id_unique" UNIQUE("application_id")
);
--> statement-breakpoint
ALTER TABLE "vendor_app_assignments" ADD CONSTRAINT "vendor_app_assignments_application_id_vendor_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."vendor_applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_assignments" ADD CONSTRAINT "vendor_app_assignments_assigned_to_id_users_id_fk" FOREIGN KEY ("assigned_to_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_assignments" ADD CONSTRAINT "vendor_app_assignments_assigned_by_id_users_id_fk" FOREIGN KEY ("assigned_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_categories" ADD CONSTRAINT "vendor_app_categories_application_id_vendor_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."vendor_applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_categories" ADD CONSTRAINT "vendor_app_categories_category_id_vendor_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."vendor_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_checks" ADD CONSTRAINT "vendor_app_checks_application_id_vendor_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."vendor_applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_checks" ADD CONSTRAINT "vendor_app_checks_checked_by_id_users_id_fk" FOREIGN KEY ("checked_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_comments" ADD CONSTRAINT "vendor_app_comments_application_id_vendor_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."vendor_applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_comments" ADD CONSTRAINT "vendor_app_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_documents" ADD CONSTRAINT "vendor_app_documents_application_id_vendor_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."vendor_applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_documents" ADD CONSTRAINT "vendor_app_documents_requirement_id_vendor_doc_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."vendor_doc_requirements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_documents" ADD CONSTRAINT "vendor_app_documents_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_app_documents" ADD CONSTRAINT "vendor_app_documents_superseded_by_id_vendor_app_documents_id_fk" FOREIGN KEY ("superseded_by_id") REFERENCES "public"."vendor_app_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_applications" ADD CONSTRAINT "vendor_applications_business_unit_id_business_units_id_fk" FOREIGN KEY ("business_unit_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_applications" ADD CONSTRAINT "vendor_applications_assigned_to_id_users_id_fk" FOREIGN KEY ("assigned_to_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_applications" ADD CONSTRAINT "vendor_applications_recommended_by_id_users_id_fk" FOREIGN KEY ("recommended_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_applications" ADD CONSTRAINT "vendor_applications_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_categories" ADD CONSTRAINT "vendor_categories_business_unit_id_business_units_id_fk" FOREIGN KEY ("business_unit_id") REFERENCES "public"."business_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_doc_requirements" ADD CONSTRAINT "vendor_doc_requirements_business_unit_id_business_units_id_fk" FOREIGN KEY ("business_unit_id") REFERENCES "public"."business_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_doc_requirements" ADD CONSTRAINT "vendor_doc_requirements_category_id_vendor_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."vendor_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_application_id_vendor_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."vendor_applications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_business_unit_id_business_units_id_fk" FOREIGN KEY ("business_unit_id") REFERENCES "public"."business_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_app_assign_app_idx" ON "vendor_app_assignments" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "vendor_app_categories_cat_idx" ON "vendor_app_categories" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "vendor_app_comments_app_idx" ON "vendor_app_comments" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "vendor_app_docs_app_idx" ON "vendor_app_documents" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "vendor_apps_bu_status_idx" ON "vendor_applications" USING btree ("business_unit_id","status","submitted_at");--> statement-breakpoint
CREATE INDEX "vendor_apps_assignee_idx" ON "vendor_applications" USING btree ("assigned_to_id","status");--> statement-breakpoint
CREATE INDEX "vendor_apps_country_idx" ON "vendor_applications" USING btree ("country","status");--> statement-breakpoint
CREATE INDEX "vendor_apps_reg_idx" ON "vendor_applications" USING btree ("country","registration_number_norm");--> statement-breakpoint
CREATE INDEX "vendor_apps_tax_idx" ON "vendor_applications" USING btree ("country","tax_id_norm");--> statement-breakpoint
CREATE INDEX "vendor_apps_email_idx" ON "vendor_applications" USING btree ("primary_email");--> statement-breakpoint
CREATE INDEX "vendor_apps_ip_idx" ON "vendor_applications" USING btree ("created_ip","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_apps_token_idx" ON "vendor_applications" USING btree ("draft_token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_categories_bu_name_idx" ON "vendor_categories" USING btree ("business_unit_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_doc_req_scope_idx" ON "vendor_doc_requirements" USING btree (coalesce("business_unit_id", 0),coalesce("country", ''),coalesce("category_id", 0),"doc_type_code");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_field_validators_idx" ON "vendor_field_validators" USING btree ("country","field");--> statement-breakpoint
CREATE INDEX "vendors_bu_idx" ON "vendors" USING btree ("business_unit_id","status");--> statement-breakpoint
CREATE INDEX "vendors_country_idx" ON "vendors" USING btree ("country");--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "vendor_app_ref_seq";--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "vendor_code_seq";--> statement-breakpoint
-- Starting configuration (editable in Vendor applications > Settings).
INSERT INTO "vendor_categories" ("business_unit_id", "name", "sort_order")
SELECT bu.id, c.name, c.ord FROM "business_units" bu
CROSS JOIN (VALUES
  ('Manpower supply', 1), ('Construction and civil works', 2), ('Mechanical and electrical', 3), ('IT and telecom', 4),
  ('Facility management', 5), ('Logistics and transport', 6), ('Equipment rental', 7), ('Consultancy and professional services', 8),
  ('Materials and supplies', 9), ('Other', 10)
) AS c(name, ord)
WHERE bu.active;--> statement-breakpoint
INSERT INTO "vendor_doc_requirements" ("doc_type_code", "label", "requirement", "has_expiry", "multiple", "help_text", "sort_order") VALUES
  ('COMPANY_REGISTRATION', 'Company registration certificate', 'REQUIRED', true, false, 'As issued by the company registry of your country.', 10),
  ('BANK_LETTER', 'Bank confirmation letter', 'REQUIRED', false, false, 'On bank letterhead (or a bank statement header) showing the account holder and the account number or IBAN.', 20),
  ('TAX_REGISTRATION', 'Tax registration certificate', 'IF_TAX_REGISTERED', true, false, 'VAT, GST or sales tax registration.', 30),
  ('SIGNATORY_AUTHORIZATION', 'Authorized signatory ID or authorization letter', 'OPTIONAL', false, false, NULL, 70),
  ('QUALITY_CERTIFICATES', 'Quality, ISO or HSE certificates', 'OPTIONAL', true, true, NULL, 80),
  ('INSURANCE_CERTIFICATES', 'Insurance certificates', 'OPTIONAL', true, true, NULL, 85),
  ('COMPANY_PROFILE', 'Company profile', 'OPTIONAL', false, false, NULL, 90),
  ('OTHER', 'Other supporting documents', 'OPTIONAL', false, true, NULL, 99);--> statement-breakpoint
INSERT INTO "vendor_doc_requirements" ("country", "doc_type_code", "label", "requirement", "has_expiry", "help_text", "sort_order") VALUES
  ('SA', 'TAX_COMPLIANCE', 'Tax compliance certificate', 'REQUIRED', true, 'A valid tax compliance or clearance certificate.', 40),
  ('SA', 'SOCIAL_INSURANCE', 'Social insurance certificate', 'REQUIRED', true, NULL, 50),
  ('SA', 'CHAMBER_MEMBERSHIP', 'Chamber of commerce membership', 'REQUIRED', true, NULL, 60);--> statement-breakpoint
INSERT INTO "vendor_doc_requirements" ("business_unit_id", "country", "category_id", "doc_type_code", "label", "requirement", "has_expiry", "sort_order")
SELECT c.business_unit_id, 'SA', c.id, 'LOCAL_WORKFORCE', 'Local workforce certificate', 'REQUIRED', true, 65
FROM "vendor_categories" c WHERE c.name = 'Manpower supply';--> statement-breakpoint
INSERT INTO "vendor_field_validators" ("country", "field", "pattern", "blocking", "message") VALUES
  ('SA', 'registration_number', '^[0-9]{10}$', false, 'Company registration numbers here have 10 digits.'),
  ('SA', 'tax_id', '^3[0-9]{13}3$', false, 'Tax numbers here have 15 digits, starting and ending with 3.');
