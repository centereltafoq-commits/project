CREATE TABLE IF NOT EXISTS "student_month_billings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE restrict,
	"group_id" uuid NOT NULL REFERENCES "groups"("id") ON DELETE restrict,
	"year_month" varchar(7) NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"notes" text,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_student_month_billings_unique" ON "student_month_billings" USING btree ("student_id","group_id","year_month");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_student_month_billings_group_month" ON "student_month_billings" USING btree ("group_id","year_month");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_student_month_billings_month" ON "student_month_billings" USING btree ("year_month");
