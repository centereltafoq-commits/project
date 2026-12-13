CREATE TABLE IF NOT EXISTS "group_monthly_pricings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL REFERENCES "groups"("id") ON DELETE cascade,
	"year_month" varchar(7) NOT NULL,
	"monthly_price" numeric(12, 2) NOT NULL,
	"monthly_sessions_count" integer NOT NULL,
	"calculated_session_price" numeric(12, 2) NOT NULL,
	"revenue_split_method" varchar(48) NOT NULL,
	"teacher_share_per_student" numeric(12, 2) NOT NULL,
	"center_share_per_student" numeric(12, 2) NOT NULL,
	"teacher_percentage" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"notes" text,
    "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_group_monthly_pricing_group_month" ON "group_monthly_pricings" USING btree ("group_id","year_month");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_group_monthly_pricing_month" ON "group_monthly_pricings" USING btree ("year_month");
