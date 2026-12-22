ALTER TABLE "bid_documents" ALTER COLUMN "url" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bid_documents" ADD COLUMN "storage_key" varchar(500);--> statement-breakpoint
ALTER TABLE "bid_documents" ADD COLUMN "file_name" varchar(255);--> statement-breakpoint
ALTER TABLE "bid_documents" ADD COLUMN "mime_type" varchar(100);--> statement-breakpoint
ALTER TABLE "bid_documents" ADD COLUMN "size_bytes" integer;--> statement-breakpoint
ALTER TABLE "bid_documents" ADD COLUMN "sha256" varchar(64);--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "storage_folder" varchar(80);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "storage_folder" varchar(80);--> statement-breakpoint
ALTER TABLE "vendor_reg_documents" ADD COLUMN "file_name" varchar(255);--> statement-breakpoint
ALTER TABLE "vendor_reg_documents" ADD COLUMN "mime_type" varchar(100);--> statement-breakpoint
ALTER TABLE "vendor_reg_documents" ADD COLUMN "size_bytes" integer;--> statement-breakpoint
ALTER TABLE "vendor_reg_documents" ADD COLUMN "sha256" varchar(64);--> statement-breakpoint
ALTER TABLE "bid_documents" ADD CONSTRAINT "bid_documents_storage_key_unique" UNIQUE("storage_key");--> statement-breakpoint
ALTER TABLE "vendor_reg_documents" ADD CONSTRAINT "vendor_reg_documents_storage_key_unique" UNIQUE("storage_key");--> statement-breakpoint
ALTER TABLE "bid_documents" ADD CONSTRAINT "bid_documents_link_or_file" CHECK ("bid_documents"."url" is not null or "bid_documents"."storage_key" is not null);--> statement-breakpoint
ALTER TABLE "vendor_reg_documents" ADD CONSTRAINT "vendor_reg_docs_link_or_file" CHECK ("vendor_reg_documents"."url" is not null or "vendor_reg_documents"."storage_key" is not null);