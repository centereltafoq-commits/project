ALTER TABLE "system_settings" ADD COLUMN IF NOT EXISTS "partial_payment_split_priority" varchar(32) NOT NULL DEFAULT 'CENTER_FIRST';
