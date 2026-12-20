ALTER TABLE "clients" ADD COLUMN "territory" varchar(100);--> statement-breakpoint
CREATE INDEX "clients_territory_idx" ON "clients" USING btree (lower("territory"));