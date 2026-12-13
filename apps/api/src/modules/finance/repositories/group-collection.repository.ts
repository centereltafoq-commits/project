import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  financialPolicies,
  groupMonthlyPricings,
  groups,
  paymentAllocations,
  payments,
  studentMonthlyRecords,
  students,
  teachers,
  users,
} from '../../../database/schemas';
import { parseMoney, roundMoney } from '../utils/money.util';

export interface GroupCollectionStudentPayment {
  paymentId: string;
  receiptNumber: string;
  amount: number;
  allocatedAmount: number;
  isReversed: boolean;
  isClosedAdjustment: boolean;
  paymentDate: string;
  paymentMethod: string;
  receivedByName: string | null;
  notes: string | null;
  createdAt: Date | string;
}

export interface GroupCollectionStudentRow {
  recordId: string;
  studentId: string;
  studentCode: string;
  studentName: string;
  studentPhone: string | null;
  guardianPhone: string | null;
  totalDue: number;
  totalPaid: number;
  allocatedTeacherAmount: number;
  remainingBalance: number;
  isClosed: boolean;
  status: 'PAID' | 'PARTIAL' | 'UNPAID' | 'EXEMPT';
  payments: GroupCollectionStudentPayment[];
}

@Injectable()
export class GroupCollectionRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async getGroupCollectionSheet(groupId: string, yearMonth: string) {
    const [groupRow] = await this.db
      .select({
        id: groups.id,
        code: groups.groupCode,
        name: groups.name,
        subject: groups.subject,
        gradeLevel: groups.gradeLevel,
        teacherName: teachers.fullName,
        monthlyPrice: groups.monthlyPrice,
        monthlySessionsCount: groups.monthlySessionsCount,
        calculatedSessionPrice: groups.calculatedSessionPrice,
        isActive: groups.isActive,
        revenueSplitMethod: financialPolicies.revenueSplitMethod,
        teacherSharePerStudent: financialPolicies.teacherSharePerStudent,
        centerSharePerStudent: financialPolicies.centerSharePerStudent,
        teacherPercentage: financialPolicies.teacherPercentage,
      })
      .from(groups)
      .leftJoin(teachers, eq(teachers.id, groups.primaryTeacherId))
      .leftJoin(financialPolicies, eq(financialPolicies.groupId, groups.id))
      .where(eq(groups.id, groupId))
      .limit(1);

    if (!groupRow) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    const [recordRows, allocationRows, monthPricingRows] = await Promise.all([
      this.db
        .select({
          recordId: studentMonthlyRecords.id,
          studentId: studentMonthlyRecords.studentId,
          studentCode: students.studentCode,
          studentName: students.fullName,
          studentPhone: students.phone,
          guardianPhone: students.guardianPhone,
          totalDue: studentMonthlyRecords.totalDue,
          totalPaid: studentMonthlyRecords.totalPaid,
          remainingBalance: studentMonthlyRecords.remainingBalance,
          isClosed: studentMonthlyRecords.isClosed,
        })
        .from(studentMonthlyRecords)
        .innerJoin(students, eq(students.id, studentMonthlyRecords.studentId))
        .where(
          and(
            eq(studentMonthlyRecords.groupId, groupId),
            eq(studentMonthlyRecords.yearMonth, yearMonth),
          ),
        )
        .orderBy(desc(studentMonthlyRecords.remainingBalance), asc(students.fullName)),
      this.db
        .select({
          paymentId: payments.id,
          receiptNumber: payments.receiptNumber,
          studentId: payments.studentId,
          amount: payments.amount,
          allocatedAmount: paymentAllocations.allocatedAmount,
          allocatedTeacherAmount: paymentAllocations.teacherAmount,
          paymentDate: payments.paymentDate,
          paymentMethod: payments.paymentMethod,
          notes: payments.notes,
          createdAt: payments.createdAt,
          isReversed: sql<boolean>`EXISTS (SELECT 1 FROM payments AS reversal WHERE reversal.reverses_payment_id = ${payments.id})`,
          isClosedAdjustment: sql<boolean>`EXISTS (SELECT 1 FROM payment_allocations AS allocation WHERE allocation.payment_id = ${payments.id} AND allocation.is_closed_adjustment)`,
          receivedByName: users.fullName,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
        .leftJoin(users, eq(users.id, payments.receivedByUserId))
        .where(
          and(
            eq(paymentAllocations.groupId, groupId),
            eq(paymentAllocations.yearMonth, yearMonth),
          ),
        )
        .orderBy(desc(payments.createdAt)),
      this.db
        .select()
        .from(groupMonthlyPricings)
        .where(
          and(
            eq(groupMonthlyPricings.groupId, groupId),
            eq(groupMonthlyPricings.yearMonth, yearMonth),
          ),
        )
        .limit(1),
    ]);
    const monthPricing = monthPricingRows[0] ?? null;

    const teacherShareByStudent = new Map<string, number>();
    const paymentsByStudent = new Map<string, GroupCollectionStudentPayment[]>();
    for (const row of allocationRows) {
      teacherShareByStudent.set(row.studentId, roundMoney(
        (teacherShareByStudent.get(row.studentId) ?? 0) + parseMoney(row.allocatedTeacherAmount),
      ));
      const list = paymentsByStudent.get(row.studentId) ?? [];
      list.push({
        paymentId: row.paymentId,
        isReversed: row.isReversed,
        isClosedAdjustment: row.isClosedAdjustment,
        receiptNumber: row.receiptNumber,
        amount: parseMoney(row.amount),
        allocatedAmount: parseMoney(row.allocatedAmount),
        paymentDate: row.paymentDate,
        paymentMethod: row.paymentMethod,
        receivedByName: row.receivedByName ?? null,
        notes: row.notes ?? null,
        createdAt: row.createdAt,
      });
      paymentsByStudent.set(row.studentId, list);
    }

    let paidStudentsCount = 0;
    let partialStudentsCount = 0;
    let unpaidStudentsCount = 0;
    let exemptStudentsCount = 0;
    let totalDueSum = 0;
    let totalPaidSum = 0;
    let remainingSum = 0;

    const studentRows: GroupCollectionStudentRow[] = recordRows.map((r) => {
      const due = parseMoney(r.totalDue);
      const paid = parseMoney(r.totalPaid);
      const rem = parseMoney(r.remainingBalance);
      const status: 'PAID' | 'PARTIAL' | 'UNPAID' | 'EXEMPT' =
        due <= 0.009 && rem <= 0.009
          ? 'EXEMPT'
          : rem <= 0.009
            ? 'PAID'
            : paid > 0.009
              ? 'PARTIAL'
              : 'UNPAID';

      if (status === 'EXEMPT') exemptStudentsCount += 1;
      else if (status === 'PAID') paidStudentsCount += 1;
      else if (status === 'PARTIAL') partialStudentsCount += 1;
      else unpaidStudentsCount += 1;

      totalDueSum = roundMoney(totalDueSum + due);
      totalPaidSum = roundMoney(totalPaidSum + paid);
      remainingSum = roundMoney(remainingSum + rem);

      return {
        recordId: r.recordId,
        studentId: r.studentId,
        studentCode: r.studentCode,
        studentName: r.studentName,
        studentPhone: r.studentPhone,
        guardianPhone: r.guardianPhone,
        totalDue: due,
        totalPaid: paid,
        allocatedTeacherAmount: teacherShareByStudent.get(r.studentId) ?? 0,
        remainingBalance: rem,
        isClosed: r.isClosed,
        status,
        payments: paymentsByStudent.get(r.studentId) ?? [],
      };
    });

    const isMonthClosed = recordRows.length > 0 && recordRows.every((r) => r.isClosed);

    return {
      group: {
        ...groupRow,
        monthlyPrice: monthPricing
          ? parseMoney(monthPricing.monthlyPrice)
          : parseMoney(groupRow.monthlyPrice),
        monthlySessionsCount: monthPricing
          ? monthPricing.monthlySessionsCount
          : groupRow.monthlySessionsCount,
        calculatedSessionPrice: monthPricing
          ? parseMoney(monthPricing.calculatedSessionPrice)
          : parseMoney(groupRow.calculatedSessionPrice),
        revenueSplitMethod: monthPricing
          ? monthPricing.revenueSplitMethod
          : groupRow.revenueSplitMethod,
        teacherSharePerStudent: monthPricing
          ? parseMoney(monthPricing.teacherSharePerStudent)
          : parseMoney(groupRow.teacherSharePerStudent),
        centerSharePerStudent: monthPricing
          ? parseMoney(monthPricing.centerSharePerStudent)
          : parseMoney(groupRow.centerSharePerStudent),
        teacherPercentage: monthPricing
          ? parseMoney(monthPricing.teacherPercentage)
          : parseMoney(groupRow.teacherPercentage),
        hasCustomMonthPricing: Boolean(monthPricing),
      },
      yearMonth,
      isMonthClosed,
      summary: {
        totalStudents: studentRows.length,
        paidStudentsCount,
        partialStudentsCount,
        unpaidStudentsCount,
        exemptStudentsCount,
        totalDue: totalDueSum,
        totalPaid: totalPaidSum,
        remainingBalance: remainingSum,
      },
      students: studentRows,
    };
  }
}
