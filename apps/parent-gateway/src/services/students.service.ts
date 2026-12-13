import type { Client } from '@libsql/client';
import { isValidGuardianPhone, normalizeGuardianPhone } from '../utils/phone.util';

export interface StudentGroupSummaryItem {
  groupName: string;
  subject: string;
  teacherName: string;
  scheduleSummary?: string;
}

export interface StudentMonthGroupBreakdownItem {
  groupName: string;
  subject: string;
  teacherName: string;
  presentCount: number;
  absentCount: number;
  totalSessions: number;
  totalDue: number;
  totalPaid: number;
  remaining: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'EXEMPT';
}

export interface StudentMonthAttendanceEntry {
  sessionDate: string;
  startTime?: string;
  groupName: string;
  subject?: string;
  teacherName?: string;
  status: 'PRESENT' | 'ABSENT' | 'EXCUSED' | string;
  notes?: string;
}

export interface StudentMonthPaymentEntry {
  receiptNumber: string;
  paymentDate: string;
  amount: number;
  paymentMethod: string;
  groupName?: string;
  notes?: string;
}

export interface StudentMonthHistoryItem {
  yearMonth: string;
  presentCount: number;
  absentCount: number;
  totalSessions: number;
  attendanceRate: number;
  totalDue: number;
  totalPaid: number;
  remaining: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'EXEMPT';
  groupBreakdown?: StudentMonthGroupBreakdownItem[];
  attendanceRecords?: StudentMonthAttendanceEntry[];
  payments?: StudentMonthPaymentEntry[];
}

export interface SyncStudentSnapshotInput {
  centerStudentId: string;
  guardianPhone: string;
  studentName: string;
  studentCode: string;
  gradeLevel?: string;
  status?: string;
  monthYear?: string;
  monthPresentCount?: number;
  monthAbsentCount?: number;
  monthTotalSessions?: number;
  monthRemainingBalance?: number;
  groups?: StudentGroupSummaryItem[];
  monthsHistory?: Array<Partial<StudentMonthHistoryItem> & { yearMonth: string }>;
}

function normalizeMonthItem(
  raw: Partial<StudentMonthHistoryItem> & { yearMonth: string },
): StudentMonthHistoryItem {
  const present = Math.max(0, Math.trunc(Number(raw.presentCount ?? 0)));
  const absent = Math.max(0, Math.trunc(Number(raw.absentCount ?? 0)));
  const total = Math.max(0, Math.trunc(Number(raw.totalSessions ?? 0)));
  const recorded = present + absent;
  const attendanceRate =
    raw.attendanceRate !== undefined
      ? Math.min(100, Math.max(0, Math.round(Number(raw.attendanceRate))))
      : recorded > 0
        ? Math.min(100, Math.round((present / recorded) * 100))
        : total > 0
          ? Math.min(100, Math.round((present / total) * 100))
          : 100;

  const totalDue = Math.max(0, Number(raw.totalDue ?? 0));
  const totalPaid = Math.max(0, Number(raw.totalPaid ?? 0));
  const remaining = Math.max(0, Number(raw.remaining ?? Math.max(0, totalDue - totalPaid)));

  let paymentStatus: StudentMonthHistoryItem['paymentStatus'] = raw.paymentStatus ?? 'PAID';
  if (!raw.paymentStatus) {
    if (totalDue <= 0.009 && remaining <= 0.009) {
      paymentStatus = 'EXEMPT';
    } else if (remaining <= 0.009) {
      paymentStatus = 'PAID';
    } else if (totalPaid > 0.009) {
      paymentStatus = 'PARTIAL';
    } else {
      paymentStatus = 'UNPAID';
    }
  }

  return {
    yearMonth: String(raw.yearMonth).trim(),
    presentCount: present,
    absentCount: absent,
    totalSessions: total,
    attendanceRate,
    totalDue,
    totalPaid,
    remaining,
    paymentStatus,
    groupBreakdown: Array.isArray(raw.groupBreakdown) ? raw.groupBreakdown : [],
    attendanceRecords: Array.isArray(raw.attendanceRecords) ? raw.attendanceRecords : [],
    payments: Array.isArray(raw.payments) ? raw.payments : [],
  };
}

export async function upsertStudentSnapshots(
  db: Client,
  items: SyncStudentSnapshotInput[],
): Promise<{ syncedCount: number; skippedInvalidPhoneCount: number }> {
  const nowIso = new Date().toISOString();
  let syncedCount = 0;
  let skippedInvalidPhoneCount = 0;

  const upsertSql = `INSERT INTO parent_students (
              id, center_student_id, guardian_phone, student_name, student_code,
              grade_level, status, month_year, month_present_count, month_absent_count,
              month_total_sessions, month_remaining_balance, groups_summary_json, months_json, synced_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(center_student_id) DO UPDATE SET
              guardian_phone = excluded.guardian_phone,
              student_name = excluded.student_name,
              student_code = excluded.student_code,
              grade_level = excluded.grade_level,
              status = excluded.status,
              month_year = excluded.month_year,
              month_present_count = excluded.month_present_count,
              month_absent_count = excluded.month_absent_count,
              month_total_sessions = excluded.month_total_sessions,
              month_remaining_balance = excluded.month_remaining_balance,
              groups_summary_json = excluded.groups_summary_json,
              months_json = excluded.months_json,
              synced_at = excluded.synced_at`;

  const statements: Array<{ sql: string; args: Array<string | number> }> = [];

  for (const item of items) {
    const normalizedPhone = normalizeGuardianPhone(item.guardianPhone);
    if (!isValidGuardianPhone(normalizedPhone)) {
      skippedInvalidPhoneCount += 1;
      continue;
    }

    const monthsHistory = Array.isArray(item.monthsHistory)
      ? item.monthsHistory
          .filter((m) => m && typeof m.yearMonth === 'string' && /^\d{4}-\d{2}$/.test(m.yearMonth))
          .map(normalizeMonthItem)
          .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth))
      : [];

    statements.push({
      sql: upsertSql,
      args: [
        crypto.randomUUID(),
        item.centerStudentId,
        normalizedPhone,
        item.studentName.trim(),
        item.studentCode.trim(),
        (item.gradeLevel || '').trim(),
        item.status || 'ACTIVE',
        item.monthYear || '',
        Math.max(0, Math.trunc(item.monthPresentCount ?? 0)),
        Math.max(0, Math.trunc(item.monthAbsentCount ?? 0)),
        Math.max(0, Math.trunc(item.monthTotalSessions ?? 0)),
        Math.max(0, Number(item.monthRemainingBalance ?? 0)),
        JSON.stringify(item.groups ?? []),
        JSON.stringify(monthsHistory),
        nowIso,
      ],
    });
  }

  // Execute in chunks of 100 using Turso batched transactions (up to 100x fewer HTTP round-trips)
  const BATCH_SIZE = 100;
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    const chunk = statements.slice(i, i + BATCH_SIZE);
    await db.batch(chunk, 'write');
    syncedCount += chunk.length;
  }

  return { syncedCount, skippedInvalidPhoneCount };
}

export async function getParentChildren(db: Client, guardianPhone: string) {
  const res = await db.execute({
    sql: `SELECT center_student_id, student_name, student_code, grade_level, status,
                 month_year, month_present_count, month_absent_count, month_total_sessions,
                 month_remaining_balance, groups_summary_json, months_json, synced_at
          FROM parent_students
          WHERE guardian_phone = ?
          ORDER BY student_name ASC`,
    args: [guardianPhone],
  });

  return res.rows.map((r) => {
    let groups: StudentGroupSummaryItem[] = [];
    try {
      groups = JSON.parse(String(r.groups_summary_json || '[]'));
    } catch {
      groups = [];
    }
    let monthsHistory: StudentMonthHistoryItem[] = [];
    try {
      const parsed = JSON.parse(String(r.months_json || '[]'));
      if (Array.isArray(parsed)) {
        monthsHistory = parsed;
      }
    } catch {
      monthsHistory = [];
    }

    const present = Number(r.month_present_count ?? 0);
    const absent = Number(r.month_absent_count ?? 0);
    const total = Number(r.month_total_sessions ?? 0);
    const recorded = present + absent;
    const attendanceRate =
      recorded > 0
        ? Math.min(100, Math.round((present / recorded) * 100))
        : total > 0
          ? Math.min(100, Math.round((present / total) * 100))
          : 100;

    return {
      centerStudentId: String(r.center_student_id),
      studentName: String(r.student_name),
      studentCode: String(r.student_code),
      gradeLevel: String(r.grade_level || ''),
      status: String(r.status || 'ACTIVE'),
      monthYear: String(r.month_year || ''),
      monthPresentCount: present,
      monthAbsentCount: absent,
      monthTotalSessions: total,
      attendanceRate,
      monthRemainingBalance: Number(r.month_remaining_balance ?? 0),
      groups,
      monthsHistory,
      syncedAt: String(r.synced_at),
    };
  });
}

export async function hasRegisteredGuardian(db: Client, guardianPhone: string): Promise<boolean> {
  const [studentCheck, msgCheck] = await Promise.all([
    db.execute({
      sql: `SELECT 1 AS found FROM parent_students WHERE guardian_phone = ? LIMIT 1`,
      args: [guardianPhone],
    }),
    db.execute({
      sql: `SELECT 1 AS found FROM messages WHERE guardian_phone = ? LIMIT 1`,
      args: [guardianPhone],
    }),
  ]);
  return studentCheck.rows.length > 0 || msgCheck.rows.length > 0;
}
