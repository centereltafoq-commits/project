ALTER TABLE enrollments ADD COLUMN has_custom_pricing boolean NOT NULL DEFAULT false;
--> statement-breakpoint
UPDATE enrollments e
SET has_custom_pricing = true
FROM groups g
WHERE g.id = e.group_id
  AND (e.agreed_monthly_price IS DISTINCT FROM g.monthly_price
    OR e.agreed_sessions_count IS DISTINCT FROM g.monthly_sessions_count
    OR e.agreed_session_price IS DISTINCT FROM g.calculated_session_price);
--> statement-breakpoint
ALTER TABLE payments ADD COLUMN reverses_payment_id uuid REFERENCES payments(id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX uq_payments_reversal ON payments(reverses_payment_id);
--> statement-breakpoint
ALTER TABLE teacher_payouts ADD COLUMN reverses_payout_id uuid REFERENCES teacher_payouts(id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX uq_teacher_payouts_reversal ON teacher_payouts(reverses_payout_id);
--> statement-breakpoint
ALTER TABLE assistant_payouts ADD COLUMN reverses_payout_id uuid REFERENCES assistant_payouts(id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX uq_assistant_payouts_reversal ON assistant_payouts(reverses_payout_id);
--> statement-breakpoint
ALTER TABLE teacher_dues ADD COLUMN settlement_policy jsonb;
--> statement-breakpoint
ALTER TABLE payment_allocations
  ADD COLUMN teacher_id uuid REFERENCES teachers(id) ON DELETE RESTRICT,
  ADD COLUMN teacher_amount numeric(12,2),
  ADD COLUMN session_rate numeric(12,2),
  ADD COLUMN is_closed_adjustment boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- Legacy receipts carry no per-payment ownership. Preserve the saved group-month
-- split proportionally across the corresponding allocations.
WITH legacy_dues AS (
  SELECT DISTINCT ON (group_id, year_month)
    group_id, year_month, teacher_id, teacher_amount, is_locked
  FROM teacher_dues
  ORDER BY group_id, year_month, is_locked DESC, gross_group_revenue DESC, updated_at DESC, id
),
allocations AS (
  SELECT pa.id, pa.allocated_amount,
    COALESCE(td.teacher_id, g.primary_teacher_id) AS teacher_id,
    td.teacher_amount AS due,
    CASE WHEN NOT COALESCE(td.is_locked, false) AND fp.revenue_split_method = 'FIXED_PER_SESSION'
      THEN fp.teacher_share_per_student END AS session_rate,
    SUM(pa.allocated_amount) OVER group_month AS total_paid,
    SUM(pa.allocated_amount) OVER (
      PARTITION BY pa.group_id, pa.year_month ORDER BY pa.created_at, pa.id
    ) AS running_paid
  FROM payment_allocations pa
  INNER JOIN groups g ON g.id = pa.group_id
  LEFT JOIN legacy_dues td ON td.group_id = pa.group_id AND td.year_month = pa.year_month
  LEFT JOIN financial_policies fp ON fp.group_id = pa.group_id
  WINDOW group_month AS (PARTITION BY pa.group_id, pa.year_month)
)
UPDATE payment_allocations pa
SET teacher_id = a.teacher_id,
    session_rate = a.session_rate,
    teacher_amount = CASE WHEN a.session_rate IS NULL AND a.total_paid > 0 AND a.due IS NOT NULL
      THEN ROUND(LEAST(a.due, a.total_paid) * a.running_paid / a.total_paid, 2)
         - ROUND(LEAST(a.due, a.total_paid) * (a.running_paid - a.allocated_amount) / a.total_paid, 2)
      END
FROM allocations a
WHERE pa.id = a.id;
