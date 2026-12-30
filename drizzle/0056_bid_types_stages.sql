ALTER TYPE "public"."bid_stage" ADD VALUE IF NOT EXISTS 'AWAITING_RFP' BEFORE 'PRE_BID';--> statement-breakpoint
ALTER TYPE "public"."bid_stage" ADD VALUE IF NOT EXISTS 'RFP_RECEIVED' BEFORE 'PRE_BID';--> statement-breakpoint
ALTER TYPE "public"."bid_stage" ADD VALUE IF NOT EXISTS 'IN_PROCESS' BEFORE 'PRE_BID';--> statement-breakpoint
ALTER TYPE "public"."bid_stage" ADD VALUE IF NOT EXISTS 'RFP_SUBMITTED' BEFORE 'UNDER_EVALUATION';--> statement-breakpoint
ALTER TYPE "public"."bid_stage" ADD VALUE IF NOT EXISTS 'SIGNED_MOU' BEFORE 'ON_HOLD';--> statement-breakpoint
ALTER TYPE "public"."bid_type" ADD VALUE IF NOT EXISTS 'LEAD' BEFORE 'BID';--> statement-breakpoint
ALTER TYPE "public"."bid_type" ADD VALUE IF NOT EXISTS 'RFI' BEFORE 'BID';