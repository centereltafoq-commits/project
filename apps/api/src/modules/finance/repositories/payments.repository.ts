import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  auditLogs,
  groups,
  paymentAllocations,
  payments,
  studentMonthlyRecords,
  students,
} from '../../../database/schemas';
import { generateReferenceCode, parseMoney, roundMoney, toMoneyString } from '../utils/money.util';
import {
  assertCalendarDateMonthOpen,
  type FinanceTransaction,
  lockFinanceMonths,
  runQueriesSequentially,
} from './finance-month-lock.util';
import { getReversalValues, MovementReversalInput } from './movement-reversal.util';
import { reconcileClosedPaidAssistantDues } from './closed-paid-assistant-dues.util';
import {
  adjustClosedStaffDues,
  computeRebalancedReversalTeacherShare,
  postStaffAllocation,
} from './payment-staff-allocation.util';
import { assertPaymentReversalDoesNotOverpayTeachers } from './payment-reversal-guard.util';

export interface BatchGroupPaymentTxInput {
  groupId: string;
  yearMonth: string;
  paymentDate: string;
  paymentMethod: string;
  receivedByUserId: string;
  notes?: string;
  items: Array<{
    studentId: string;
    amount: number;
    notes?: string;
  }>;
}

export interface CreatePaymentTxInput {
  receiptNumber: string;
  studentId: string;
  yearMonth: string;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  receivedByUserId: string;
  notes?: string;
  explicitAllocations?: Array<{ groupId: string; amount: number }>;
}

@Injectable()
export class PaymentsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async createPaymentWithAllocations(input: CreatePaymentTxInput, existingTx?: FinanceTransaction) {
    const now = new Date();

    const post = async (tx: FinanceTransaction) => {
      const calendarYm = input.paymentDate?.slice(0, 7);
      await lockFinanceMonths(
        tx,
        calendarYm ? [input.yearMonth, calendarYm] : [input.yearMonth],
      );
      await assertCalendarDateMonthOpen(tx, input.paymentDate, input.yearMonth);

      const [student] = await tx
        .select()
        .from(students)
        .where(eq(students.id, input.studentId))
        .limit(1);
      if (!student) {
        throw new NotFoundException('الطالب غير موجود');
      }

      const [existingReceipt] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.receiptNumber, input.receiptNumber))
        .limit(1);
      if (existingReceipt) {
        throw new ConflictException('رقم الإيصال مستخدم مسبقاً، يرجى المحاولة مرة أخرى');
      }

      const monthlyRows = await tx
        .select()
        .from(studentMonthlyRecords)
        .where(
          and(
            eq(studentMonthlyRecords.studentId, input.studentId),
            eq(studentMonthlyRecords.yearMonth, input.yearMonth),
          ),
        )
        .for('update');

      const isClosedMonth = monthlyRows.some((row) => row.isClosed);
      if (monthlyRows.length === 0) {
        throw new BadRequestException('لا توجد مستحقات مسجلة على الطالب في هذا الشهر');
      }

      const totalRemaining = roundMoney(
        monthlyRows.reduce((sum, r) => sum + parseMoney(r.remainingBalance), 0),
      );

      if (totalRemaining <= 0) {
        throw new BadRequestException(
          'لا توجد مبالغ متبقية مستحقة على الطالب لهذا الشهر (خالص بالكامل)',
        );
      }

      if (input.amount > totalRemaining) {
        throw new BadRequestException(
          `المبلغ المدفوع (${input.amount} ج.م) يتجاوز إجمالي المستحق المتبقي على الطالب لهذا الشهر (${totalRemaining} ج.م)`,
        );
      }

      const recordByGroup = new Map(monthlyRows.map((r) => [r.groupId, r]));
      const plannedAllocations: Array<{
        groupId: string;
        studentMonthlyRecordId: string | null;
        amount: number;
      }> = [];

      if (input.explicitAllocations && input.explicitAllocations.length > 0) {
        const merged = new Map<string, number>();
        for (const item of input.explicitAllocations) {
          merged.set(item.groupId, roundMoney((merged.get(item.groupId) ?? 0) + item.amount));
        }
        for (const [groupId, allocAmt] of merged) {
          const rec = recordByGroup.get(groupId);
          if (!rec) {
            throw new BadRequestException('لا توجد مستحقات مسجلة للطالب على هذه المجموعة في هذا الشهر');
          }
          const groupRemaining = parseMoney(rec.remainingBalance);
          if (allocAmt > groupRemaining) {
            throw new BadRequestException('المبلغ المخصص للمجموعة يتجاوز المتبقي عليها');
          }
          plannedAllocations.push({
            groupId,
            studentMonthlyRecordId: rec.id,
            amount: allocAmt,
          });
        }
      } else {
        let remainingToAllocate = roundMoney(input.amount);
        const unpaidSorted = [...monthlyRows]
          .filter((r) => parseMoney(r.remainingBalance) > 0)
          .sort((a, b) => parseMoney(b.remainingBalance) - parseMoney(a.remainingBalance));

        for (const rec of unpaidSorted) {
          if (remainingToAllocate <= 0) break;
          const rem = parseMoney(rec.remainingBalance);
          const take = roundMoney(Math.min(remainingToAllocate, rem));
          if (take > 0) {
            plannedAllocations.push({
              groupId: rec.groupId,
              studentMonthlyRecordId: rec.id,
              amount: take,
            });
            remainingToAllocate = roundMoney(remainingToAllocate - take);
          }
        }

      }

      if (plannedAllocations.some((allocation) => allocation.amount <= 0) ||
          roundMoney(plannedAllocations.reduce((sum, allocation) => sum + allocation.amount, 0)) !== input.amount) {
        throw new BadRequestException('يجب أن يطابق مجموع التخصيصات قيمة الإيصال');
      }

      const [createdPayment] = await tx
        .insert(payments)
        .values({
          receiptNumber: input.receiptNumber,
          studentId: input.studentId,
          yearMonth: input.yearMonth,
          amount: toMoneyString(input.amount),
          paymentDate: input.paymentDate,
          paymentMethod: input.paymentMethod,
          receivedByUserId: input.receivedByUserId,
          notes: input.notes ?? null,
        })
        .returning();

      for (const alloc of plannedAllocations) {
        await postStaffAllocation(tx, {
          paymentId: createdPayment!.id,
          studentMonthlyRecordId: alloc.studentMonthlyRecordId,
          groupId: alloc.groupId,
          yearMonth: input.yearMonth,
          allocatedAmount: toMoneyString(alloc.amount),
        }, input.studentId, isClosedMonth);

        const rec = recordByGroup.get(alloc.groupId);
        if (rec) {
          const newTotalPaid = roundMoney(parseMoney(rec.totalPaid) + alloc.amount);
          const newRemaining = roundMoney(
            Math.max(0, parseMoney(rec.totalDue) - newTotalPaid),
          );
          await tx
            .update(studentMonthlyRecords)
            .set({
              totalPaid: toMoneyString(newTotalPaid),
              remainingBalance: toMoneyString(newRemaining),
              updatedAt: now,
            })
            .where(eq(studentMonthlyRecords.id, rec.id));
        }
      }

      const groupIds = plannedAllocations.map((a) => a.groupId);
      if (isClosedMonth) {
        await reconcileClosedPaidAssistantDues(tx, input.yearMonth, groupIds);
      }
      const groupInfoRows =
        groupIds.length > 0
          ? await tx
              .select({ id: groups.id, name: groups.name, groupCode: groups.groupCode })
              .from(groups)
              .where(inArray(groups.id, groupIds))
          : [];
      const groupInfoMap = new Map(groupInfoRows.map((g) => [g.id, g]));

      return {
        id: createdPayment!.id,
        receiptNumber: createdPayment!.receiptNumber,
        studentId: student.id,
        studentCode: student.studentCode,
        studentName: student.fullName,
        studentPhone: student.phone,
        guardianPhone: student.guardianPhone,
        yearMonth: createdPayment!.yearMonth,
        amount: parseMoney(createdPayment!.amount),
        paymentDate: createdPayment!.paymentDate,
        paymentMethod: createdPayment!.paymentMethod,
        notes: createdPayment!.notes,
        createdAt: createdPayment!.createdAt,
        allocations: plannedAllocations.map((a) => ({
          groupId: a.groupId,
          groupName: groupInfoMap.get(a.groupId)?.name ?? '—',
          groupCode: groupInfoMap.get(a.groupId)?.groupCode ?? '',
          allocatedAmount: a.amount,
        })),
      };
    };
    return existingTx ? post(existingTx) : this.db.transaction(post);
  }

  async createBatchGroupPayments(input: BatchGroupPaymentTxInput, existingTx?: FinanceTransaction) {
    const now = new Date();
    const seenStudents = new Set<string>();
    for (const item of input.items) {
      if (seenStudents.has(item.studentId)) {
        throw new BadRequestException('لا يمكن تكرار نفس الطالب مرتين في نفس عملية التحصيل الجماعي');
      }
      seenStudents.add(item.studentId);
    }

    const studentIds = Array.from(seenStudents);

    const post = async (tx: FinanceTransaction) => {
      const calendarYm = input.paymentDate?.slice(0, 7);
      await lockFinanceMonths(
        tx,
        calendarYm ? [input.yearMonth, calendarYm] : [input.yearMonth],
      );
      await assertCalendarDateMonthOpen(tx, input.paymentDate, input.yearMonth);

      const [group] = await tx
        .select({ id: groups.id, name: groups.name, groupCode: groups.groupCode })
        .from(groups)
        .where(eq(groups.id, input.groupId))
        .limit(1);
      if (!group) {
        throw new NotFoundException('المجموعة غير موجودة');
      }

      const studentRows = await tx
        .select({
          id: students.id,
          studentCode: students.studentCode,
          fullName: students.fullName,
          phone: students.phone,
          guardianPhone: students.guardianPhone,
        })
        .from(students)
        .where(inArray(students.id, studentIds));

      const monthlyRows = await tx
        .select()
        .from(studentMonthlyRecords)
        .where(
          and(
            eq(studentMonthlyRecords.groupId, input.groupId),
            eq(studentMonthlyRecords.yearMonth, input.yearMonth),
            inArray(studentMonthlyRecords.studentId, studentIds),
          ),
        )
        .for('update');

      const studentById = new Map(studentRows.map((s) => [s.id, s]));
      const recordByStudent = new Map(monthlyRows.map((r) => [r.studentId, r]));

      for (const item of input.items) {
        const student = studentById.get(item.studentId);
        if (!student) {
          throw new NotFoundException('أحد الطلاب المحددين غير موجود');
        }
        const rec = recordByStudent.get(item.studentId);
        if (!rec) {
          throw new BadRequestException(
            `لا توجد مستحقات مسجلة للطالب (${student.fullName}) في هذه المجموعة لشهر ${input.yearMonth}`,
          );
        }
        const remaining = parseMoney(rec.remainingBalance);
        const cleanAmt = roundMoney(item.amount);
        if (remaining <= 0) {
          throw new BadRequestException(
            `الطالب (${student.fullName}) مسدد بالكامل بالفعل في هذه المجموعة لشهر ${input.yearMonth}`,
          );
        }
        if (cleanAmt > remaining) {
          throw new BadRequestException(
            `المبلغ المدفوع للطالب (${student.fullName}) (${cleanAmt} ج.م) يتجاوز المتبقي عليه (${remaining} ج.م)`,
          );
        }
      }

      const usedReceiptNumbers = new Set<string>();
      const createdReceipts = [];

      for (const item of input.items) {
        const student = studentById.get(item.studentId)!;
        const rec = recordByStudent.get(item.studentId)!;
        const cleanAmt = roundMoney(item.amount);

        let receiptNumber = generateReferenceCode('RCP', input.yearMonth, 6);
        while (usedReceiptNumbers.has(receiptNumber)) {
          receiptNumber = generateReferenceCode('RCP', input.yearMonth, 6);
        }
        usedReceiptNumbers.add(receiptNumber);

        const [createdPayment] = await tx
          .insert(payments)
          .values({
            receiptNumber,
            studentId: student.id,
            yearMonth: input.yearMonth,
            amount: toMoneyString(cleanAmt),
            paymentDate: input.paymentDate,
            paymentMethod: input.paymentMethod,
            receivedByUserId: input.receivedByUserId,
            notes: item.notes?.trim() || input.notes?.trim() || null,
          })
          .returning();

        await postStaffAllocation(tx, {
          paymentId: createdPayment!.id,
          studentMonthlyRecordId: rec.id,
          groupId: input.groupId,
          yearMonth: input.yearMonth,
          allocatedAmount: toMoneyString(cleanAmt),
        }, student.id, rec.isClosed);

        const newTotalPaid = roundMoney(parseMoney(rec.totalPaid) + cleanAmt);
        const newRemaining = roundMoney(Math.max(0, parseMoney(rec.totalDue) - newTotalPaid));

        await tx
          .update(studentMonthlyRecords)
          .set({
            totalPaid: toMoneyString(newTotalPaid),
            remainingBalance: toMoneyString(newRemaining),
            updatedAt: now,
          })
          .where(eq(studentMonthlyRecords.id, rec.id));

        createdReceipts.push({
          id: createdPayment!.id,
          receiptNumber: createdPayment!.receiptNumber,
          studentId: student.id,
          studentCode: student.studentCode,
          studentName: student.fullName,
          studentPhone: student.phone,
          guardianPhone: student.guardianPhone,
          yearMonth: createdPayment!.yearMonth,
          amount: cleanAmt,
          paymentDate: createdPayment!.paymentDate,
          paymentMethod: createdPayment!.paymentMethod,
          notes: createdPayment!.notes,
          createdAt: createdPayment!.createdAt,
          allocations: [
            {
              groupId: group.id,
              groupName: group.name,
              groupCode: group.groupCode,
              allocatedAmount: cleanAmt,
            },
          ],
        });
      }

      if (monthlyRows.some((record) => record.isClosed)) {
        await reconcileClosedPaidAssistantDues(tx, input.yearMonth, [input.groupId]);
      }

      return {
        groupId: group.id,
        groupName: group.name,
        groupCode: group.groupCode,
        yearMonth: input.yearMonth,
        receipts: createdReceipts,
      };
    };
    return existingTx ? post(existingTx) : this.db.transaction(post);
  }

  async reversePaymentTx(
    paymentId: string,
    input: MovementReversalInput = {},
    existingTx?: FinanceTransaction,
    afterPost?: (tx: FinanceTransaction, yearMonth: string) => Promise<unknown>,
  ) {
    const now = new Date();
    const post = async (tx: FinanceTransaction) => {
      const [payment] = await tx
        .select({
          id: payments.id,
          receiptNumber: payments.receiptNumber,
          studentId: payments.studentId,
          studentName: students.fullName,
          studentCode: students.studentCode,
          yearMonth: payments.yearMonth,
          amount: payments.amount,
          paymentDate: payments.paymentDate,
          paymentMethod: payments.paymentMethod,
          notes: payments.notes,
          reversesPaymentId: payments.reversesPaymentId,
        })
        .from(payments)
        .innerJoin(students, eq(students.id, payments.studentId))
        .where(eq(payments.id, paymentId))
        .limit(1);

      if (!payment || parseMoney(payment.amount) <= 0 || payment.reversesPaymentId) {
        throw new NotFoundException('إيصال التحصيل غير موجود أو تم التراجع عنه بالفعل');
      }

      await lockFinanceMonths(tx, [payment.yearMonth]);
      const [existingReversal] = await tx.select({ id: payments.id }).from(payments)
        .where(eq(payments.reversesPaymentId, paymentId)).limit(1);
      if (existingReversal) throw new ConflictException('تم عكس هذا الإيصال بالفعل');

      const allocs = await tx
        .select({
          id: paymentAllocations.id,
          groupId: paymentAllocations.groupId,
          groupName: groups.name,
          groupCode: groups.groupCode,
          studentMonthlyRecordId: paymentAllocations.studentMonthlyRecordId,
          allocatedAmount: paymentAllocations.allocatedAmount,
          teacherId: paymentAllocations.teacherId,
          teacherAmount: paymentAllocations.teacherAmount,
          sessionRate: paymentAllocations.sessionRate,
          isClosedAdjustment: paymentAllocations.isClosedAdjustment,
        })
        .from(paymentAllocations)
        .leftJoin(groups, eq(groups.id, paymentAllocations.groupId))
        .where(eq(paymentAllocations.paymentId, paymentId));

      const monthlyRows = await tx
        .select()
        .from(studentMonthlyRecords)
        .where(
          and(
            eq(studentMonthlyRecords.studentId, payment.studentId),
            eq(studentMonthlyRecords.yearMonth, payment.yearMonth),
          ),
        )
        .for('update');

      const closed = monthlyRows.some((row) => row.isClosed);
      if (closed && (!allocs.length || allocs.some((allocation) => !allocation.isClosedAdjustment))) {
        throw new ConflictException(
          `الشهر المالي (${payment.yearMonth}) مغلق نهائياً ولا يمكن التراجع عن الدفع فيه`,
        );
      }

      const effectiveAllocations: typeof allocs = [];
      for (const allocation of allocs) {
        if (!allocation.teacherId || allocation.teacherAmount === null) {
          effectiveAllocations.push(allocation);
          continue;
        }
        const rebalancedTeacherShare = await computeRebalancedReversalTeacherShare(tx, {
          studentId: payment.studentId,
          groupId: allocation.groupId,
          yearMonth: payment.yearMonth,
          teacherId: allocation.teacherId,
          allocatedAmount: parseMoney(allocation.allocatedAmount),
          recordedTeacherAmount: parseMoney(allocation.teacherAmount),
          closed,
        });
        effectiveAllocations.push({
          ...allocation,
          teacherAmount: toMoneyString(rebalancedTeacherShare),
        });
      }

      await assertPaymentReversalDoesNotOverpayTeachers({
        executor: tx,
        paymentId,
        yearMonth: payment.yearMonth,
        allocations: effectiveAllocations,
      });

      const reversal = getReversalValues({
        id: payment.id, amount: payment.amount,
        reference: payment.receiptNumber,
      }, input);
      const [entry] = await tx.insert(payments).values({
        receiptNumber: reversal.reference,
        studentId: payment.studentId,
        yearMonth: payment.yearMonth,
        amount: reversal.amount,
        paymentDate: reversal.date,
        paymentMethod: payment.paymentMethod,
        receivedByUserId: input.actorId,
        reversesPaymentId: payment.id,
        notes: reversal.notes,
      }).returning({ id: payments.id });
      if (effectiveAllocations.length) {
        await tx.insert(paymentAllocations).values(effectiveAllocations.map((allocation) => ({
          paymentId: entry!.id,
          studentMonthlyRecordId: allocation.studentMonthlyRecordId,
          groupId: allocation.groupId,
          yearMonth: payment.yearMonth,
          allocatedAmount: toMoneyString(-parseMoney(allocation.allocatedAmount)),
          teacherId: allocation.teacherId,
          teacherAmount: allocation.teacherAmount === null ? null : toMoneyString(-parseMoney(allocation.teacherAmount)),
          sessionRate: allocation.sessionRate,
          isClosedAdjustment: allocation.isClosedAdjustment,
        })));
      }

      const remainingPaidRows = await tx
        .select({
          groupId: paymentAllocations.groupId,
          paidSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
        .where(
          and(
            eq(payments.studentId, payment.studentId),
            eq(paymentAllocations.yearMonth, payment.yearMonth),
          ),
        )
        .groupBy(paymentAllocations.groupId);

      const exactPaidByGroup = new Map(
        remainingPaidRows.map((r) => [r.groupId, parseMoney(r.paidSum)]),
      );

      const affectedGroupIds = new Set(allocs.map((a) => a.groupId));
      for (const rec of monthlyRows) {
        if (affectedGroupIds.size > 0 && !affectedGroupIds.has(rec.groupId)) continue;
        const exactPaid = roundMoney(exactPaidByGroup.get(rec.groupId) ?? 0);
        const newRemaining = roundMoney(Math.max(0, parseMoney(rec.totalDue) - exactPaid));
        await tx
          .update(studentMonthlyRecords)
          .set({
            totalPaid: toMoneyString(exactPaid),
            remainingBalance: toMoneyString(newRemaining),
            updatedAt: now,
          })
          .where(eq(studentMonthlyRecords.id, rec.id));
      }

      if (closed) {
        for (const allocation of effectiveAllocations) {
          if (!allocation.teacherId) continue;
          await adjustClosedStaffDues(tx, {
            groupId: allocation.groupId, yearMonth: payment.yearMonth, teacherId: allocation.teacherId,
            amount: -parseMoney(allocation.allocatedAmount), teacherAmount: -parseMoney(allocation.teacherAmount),
            studentCountChange: (exactPaidByGroup.get(allocation.groupId) ?? 0) <= 0 ? -1 : 0,
          });
        }
        await reconcileClosedPaidAssistantDues(tx, payment.yearMonth, [...affectedGroupIds]);
      }
      await afterPost?.(tx, payment.yearMonth);

      const [originalAudit] = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, 'FINANCE_COLLECT_PAYMENT'),
            eq(auditLogs.entityId, paymentId),
          ),
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(1);

      return {
        payment: {
          ...payment,
          amount: parseMoney(payment.amount),
        },
        allocations: allocs.map((a) => ({
          groupId: a.groupId,
          groupName: a.groupName ?? '—',
          groupCode: a.groupCode ?? '',
          allocatedAmount: parseMoney(a.allocatedAmount),
        })),
        reversalId: entry!.id,
        reversalDate: reversal.date,
        originalAuditLogId: originalAudit?.id ?? null,
      };
    };
    return existingTx ? post(existingTx) : this.db.transaction(post);
  }
}
