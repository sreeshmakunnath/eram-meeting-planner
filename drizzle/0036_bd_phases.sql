ALTER TABLE "clients" ALTER COLUMN "bd_stage" SET DATA TYPE text;--> statement-breakpoint
-- Old stages to the new phases: research / MIR = not started; approach / follow-up = introduced; active client = awarded
UPDATE "clients" SET "bd_stage" = CASE "bd_stage" WHEN 'RESEARCH' THEN 'NOT_STARTED' WHEN 'MIR' THEN 'NOT_STARTED' WHEN 'APPROACH' THEN 'INTRODUCTION' WHEN 'FOLLOW_UP' THEN 'INTRODUCTION' WHEN 'ACTIVE_CLIENT' THEN 'AWARDED' ELSE "bd_stage" END;--> statement-breakpoint
DROP TYPE "public"."bd_stage";--> statement-breakpoint
CREATE TYPE "public"."bd_stage" AS ENUM('NOT_STARTED', 'INTRODUCTION', 'QUALIFIED', 'TENDERING', 'AWARDED', 'LOST_ON_HOLD');--> statement-breakpoint
ALTER TABLE "clients" ALTER COLUMN "bd_stage" SET DATA TYPE "public"."bd_stage" USING "bd_stage"::"public"."bd_stage";