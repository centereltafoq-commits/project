ALTER TABLE assistant_dues ADD COLUMN rate_value_snapshot numeric(12,2);
--> statement-breakpoint
-- Older per-paid rows record the historical rate in the generated breakdown,
-- including rows for which no payment had arrived at month close.
UPDATE assistant_dues
SET rate_value_snapshot = COALESCE(
  substring(calculation_breakdown FROM '^([0-9]+[.]?[0-9]*) ج[.]م × ')::numeric,
  amount / NULLIF(students_count, 0)
)
WHERE calculation_method = 'PER_PAID_STUDENT';
