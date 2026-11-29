ALTER TABLE "teacher_payouts" ADD COLUMN IF NOT EXISTS "group_id" uuid REFERENCES "groups"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_teacher_payouts_group_month" ON "teacher_payouts" USING btree ("teacher_id","group_id","year_month");
