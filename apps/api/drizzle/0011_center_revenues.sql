CREATE TABLE IF NOT EXISTS "center_revenues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category" varchar(48) NOT NULL,
	"title" varchar(180) NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"revenue_date" date NOT NULL,
	"year_month" varchar(7) NOT NULL,
	"payment_method" varchar(32) DEFAULT 'CASH' NOT NULL,
	"recorded_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_center_revenues_month_category" ON "center_revenues" USING btree ("year_month","category");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_center_revenues_date" ON "center_revenues" USING btree ("revenue_date");
