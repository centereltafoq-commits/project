CREATE TABLE IF NOT EXISTS "whatsapp_settings" (
	"id" varchar(32) PRIMARY KEY DEFAULT 'default' NOT NULL,
	"provider" varchar(24) DEFAULT 'MANUAL_WEB' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"is_paused" boolean DEFAULT false NOT NULL,
	"pause_reason" text,
	"connected_phone" varchar(32),
	"connected_first_at" timestamp with time zone,
	"warmup_enabled" boolean DEFAULT true NOT NULL,
	"daily_limit" integer DEFAULT 120 NOT NULL,
	"hourly_limit" integer DEFAULT 20 NOT NULL,
	"min_delay_sec" integer DEFAULT 15 NOT NULL,
	"max_delay_sec" integer DEFAULT 40 NOT NULL,
	"batch_size" integer DEFAULT 15 NOT NULL,
	"batch_cooldown_min_sec" integer DEFAULT 300 NOT NULL,
	"batch_cooldown_max_sec" integer DEFAULT 600 NOT NULL,
	"allowed_start_hour" integer DEFAULT 9 NOT NULL,
	"allowed_end_hour" integer DEFAULT 22 NOT NULL,
	"timezone" varchar(64) DEFAULT 'Africa/Cairo' NOT NULL,
	"typing_simulation_enabled" boolean DEFAULT true NOT NULL,
	"category_cooldown_minutes" integer DEFAULT 360 NOT NULL,
	"overdue_cooldown_hours" integer DEFAULT 24 NOT NULL,
	"recipient_phone_preference" varchar(16) DEFAULT 'guardian' NOT NULL,
	"auto_notify_absence" boolean DEFAULT false NOT NULL,
	"auto_notify_attendance" boolean DEFAULT false NOT NULL,
	"auto_notify_payment" boolean DEFAULT false NOT NULL,
	"auto_notify_schedule_change" boolean DEFAULT false NOT NULL,
	"auto_overdue_enabled" boolean DEFAULT false NOT NULL,
	"auto_overdue_time" varchar(8) DEFAULT '18:00' NOT NULL,
	"allow_operator_override" boolean DEFAULT true NOT NULL,
	"retention_days" integer DEFAULT 90 NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid REFERENCES "users"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"external_event_key" varchar(180),
	"student_id" uuid REFERENCES "students"("id") ON DELETE set null,
	"group_id" uuid REFERENCES "groups"("id") ON DELETE set null,
	"recipient_phone" varchar(24) NOT NULL,
	"recipient_name" varchar(160),
	"category" varchar(32) DEFAULT 'GENERAL' NOT NULL,
	"priority" smallint DEFAULT 10 NOT NULL,
	"body" text NOT NULL,
	"body_hash" varchar(64) NOT NULL,
	"status" varchar(32) DEFAULT 'QUEUED' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"provider_message_id" varchar(180),
	"last_error" text,
	"created_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_wa_messages_external_event_key" ON "whatsapp_messages" USING btree ("external_event_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wa_messages_queue_poll" ON "whatsapp_messages" USING btree ("status","next_attempt_at","priority","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wa_messages_recipient_cat" ON "whatsapp_messages" USING btree ("recipient_phone","category","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wa_messages_sent_at" ON "whatsapp_messages" USING btree ("sent_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wa_messages_student" ON "whatsapp_messages" USING btree ("student_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_contacts_cache" (
	"phone" varchar(24) PRIMARY KEY NOT NULL,
	"exists_on_whatsapp" boolean NOT NULL,
	"jid" varchar(64),
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_opt_outs" (
	"phone" varchar(24) PRIMARY KEY NOT NULL,
	"student_id" uuid REFERENCES "students"("id") ON DELETE set null,
	"reason" varchar(255) DEFAULT 'MANUAL_ADMIN' NOT NULL,
	"source_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wa_opt_outs_student" ON "whatsapp_opt_outs" USING btree ("student_id");
--> statement-breakpoint
INSERT INTO "whatsapp_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;
