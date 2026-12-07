CREATE TYPE "public"."vendor_mailing_recipient_status" AS ENUM('PENDING', 'SENT', 'FAILED');--> statement-breakpoint
CREATE TABLE "vendor_mailing_recipients" (
	"mailing_id" integer NOT NULL,
	"vendor_id" integer NOT NULL,
	"email" varchar(150) NOT NULL,
	"status" "vendor_mailing_recipient_status" DEFAULT 'PENDING' NOT NULL,
	"error" varchar(300),
	"sent_at" timestamp with time zone,
	CONSTRAINT "vendor_mailing_recipients_mailing_id_vendor_id_pk" PRIMARY KEY("mailing_id","vendor_id")
);
--> statement-breakpoint
CREATE TABLE "vendor_mailings" (
	"id" serial PRIMARY KEY NOT NULL,
	"subject" varchar(200) NOT NULL,
	"message" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sent_by_id" integer,
	"reply_to" varchar(150) NOT NULL,
	"recipient_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vendor_mailing_recipients" ADD CONSTRAINT "vendor_mailing_recipients_mailing_id_vendor_mailings_id_fk" FOREIGN KEY ("mailing_id") REFERENCES "public"."vendor_mailings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_mailing_recipients" ADD CONSTRAINT "vendor_mailing_recipients_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_mailings" ADD CONSTRAINT "vendor_mailings_sent_by_id_users_id_fk" FOREIGN KEY ("sent_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_mailing_recipients_vendor_idx" ON "vendor_mailing_recipients" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "vendor_mailings_sender_idx" ON "vendor_mailings" USING btree ("sent_by_id","created_at");