import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, inArray } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  groups,
  studentMonthlyRecords,
  students,
  systemSettings,
} from '../../database/schemas';
import { WhatsappPhonePreference } from './whatsapp.types';

export interface WhatsappRecipientProfile {
  studentId: string;
  studentCode: string;
  studentName: string;
  gradeLevel: string;
  phone: string | null;
  guardianPhone: string | null;
}

export interface WhatsappOverdueRecipient {
  studentId: string;
  studentCode: string;
  studentName: string;
  gradeLevel: string;
  phone: string | null;
  guardianPhone: string | null;
  groupId: string;
  groupName: string;
  yearMonth: string;
  remainingBalance: number;
}

export function pickRecipientPhone(
  student: { phone?: string | null; guardianPhone?: string | null },
  preference: WhatsappPhonePreference,
): string {
  if (preference === 'guardian') return (student.guardianPhone || '').trim();
  if (preference === 'student') return (student.phone || '').trim();
  return (student.guardianPhone || student.phone || '').trim();
}

@Injectable()
export class WhatsappRecipientsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async getCenterName(): Promise<string> {
    const [row] = await this.db
      .select({ centerName: systemSettings.centerName })
      .from(systemSettings)
      .where(eq(systemSettings.id, 'default'))
      .limit(1);
    return row?.centerName?.trim() || 'السنتر التعليمي';
  }

  async findStudentsByIds(studentIds: string[]): Promise<WhatsappRecipientProfile[]> {
    if (studentIds.length === 0) return [];
    const rows = await this.db
      .select({
        studentId: students.id,
        studentCode: students.studentCode,
        studentName: students.fullName,
        gradeLevel: students.gradeLevel,
        phone: students.phone,
        guardianPhone: students.guardianPhone,
      })
      .from(students)
      .where(inArray(students.id, studentIds));
    return rows;
  }

  async findStudentMonthRemaining(studentId: string, yearMonth: string): Promise<number> {
    const rows = await this.db
      .select({ remainingBalance: studentMonthlyRecords.remainingBalance })
      .from(studentMonthlyRecords)
      .where(
        and(
          eq(studentMonthlyRecords.studentId, studentId),
          eq(studentMonthlyRecords.yearMonth, yearMonth),
        ),
      );
    return Math.round(rows.reduce((sum, r) => sum + Number(r.remainingBalance || 0), 0) * 100) / 100;
  }

  async findOverdueRecipients(params: {
    yearMonth: string;
    groupId?: string;
    studentIds?: string[];
  }): Promise<WhatsappOverdueRecipient[]> {
    const conditions = [
      eq(studentMonthlyRecords.yearMonth, params.yearMonth),
      gt(studentMonthlyRecords.remainingBalance, '0'),
    ];
    if (params.groupId) {
      conditions.push(eq(studentMonthlyRecords.groupId, params.groupId));
    }
    if (params.studentIds && params.studentIds.length > 0) {
      conditions.push(inArray(studentMonthlyRecords.studentId, params.studentIds));
    }

    const rows = await this.db
      .select({
        studentId: students.id,
        studentCode: students.studentCode,
        studentName: students.fullName,
        gradeLevel: students.gradeLevel,
        phone: students.phone,
        guardianPhone: students.guardianPhone,
        groupId: groups.id,
        groupName: groups.name,
        yearMonth: studentMonthlyRecords.yearMonth,
        remainingBalance: studentMonthlyRecords.remainingBalance,
      })
      .from(studentMonthlyRecords)
      .innerJoin(students, eq(students.id, studentMonthlyRecords.studentId))
      .innerJoin(groups, eq(groups.id, studentMonthlyRecords.groupId))
      .where(and(...conditions));

    return rows.map((r) => ({
      ...r,
      remainingBalance: Number(r.remainingBalance || 0),
    }));
  }
}
