import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { EnrollmentStatus } from '@edu-center/shared';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  auditLogs,
  enrollments,
  groups,
  paymentAllocations,
  payments,
  studentMonthlyRecords,
  students,
} from '../../../database/schemas';
import { generateReferenceCode, parseMoney, roundMoney, toMoneyString } from '../utils/money.util';
import { isFinanceMonthClosed, lockFinanceMonths } from './finance-month-lock.util';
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

  async createPaymentWithAllocations(input: CreatePaymentTxInput) {
    const now = new Date();

    return this.db.transaction(async (tx) => {
      await lockFinanceMonths(tx, [input.yearMonth]);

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

      const isClosedMonth =
        monthlyRows.some((r) => r.isClosed) ||
        (monthlyRows.length === 0 && (await isFinanceMonthClosed(tx, input.yearMonth)));
      if (isClosedMonth && monthlyRows.length === 0) {
        throw new ConflictException(
          'هذا الشهر المالي مغلق ولا توجد مستحقات مسجلة على الطالب فيه',
        );
      }

      const totalRemaining = roundMoney(
        monthlyRows.reduce((sum, r) => sum + parseMoney(r.remainingBalance), 0),
      );

      if (monthlyRows.length > 0 && totalRemaining <= 0) {
        throw new BadRequestException(
          'لا توجد مبالغ متبقية مستحقة على الطالب لهذا الشهر (خالص بالكامل)',
        );
      }

      if (monthlyRows.length > 0 && input.amount > totalRemaining) {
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
            if (isClosedMonth || monthlyRows.length > 0) {
              throw new BadRequestException(
                'لا توجد مستحقات مسجلة للطالب على هذه المجموعة في هذا الشهر',
              );
            }
            const [activeEnr] = await tx
              .select({ id: enrollments.id })
              .from(enrollments)
              .where(
                and(
                  eq(enrollments.studentId, input.studentId),
                  eq(enrollments.groupId, groupId),
                  ne(enrollments.status, EnrollmentStatus.CANCELLED),
                ),
              )
              .limit(1);
            if (!activeEnr) {
              throw new BadRequestException(
                'الطالب غير مشترك في هذه المجموعة لتخصيص الدفعة عليها',
              );
            }
          } else {
            const groupRem = parseMoney(rec.remainingBalance);
            if (allocAmt > groupRem) {
              throw new BadRequestException(
                `المبلغ المخصص للمجموعة (${allocAmt} ج.م) يتجاوز المستحق المتبقي عليها (${groupRem} ج.م)`,
              );
            }
          }
          plannedAllocations.push({
            groupId,
            studentMonthlyRecordId: rec?.id ?? null,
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

        if (remainingToAllocate > 0) {
          if (monthlyRows.length > 0) {
            const firstRec = monthlyRows[0]!;
            const existingIdx = plannedAllocations.findIndex(
              (p) => p.groupId === firstRec.groupId,
            );
            if (existingIdx >= 0) {
              plannedAllocations[existingIdx]!.amount = roundMoney(
                plannedAllocations[existingIdx]!.amount + remainingToAllocate,
              );
            } else {
              plannedAllocations.push({
                groupId: firstRec.groupId,
                studentMonthlyRecordId: firstRec.id,
                amount: remainingToAllocate,
              });
            }
          } else {
            const [fallbackEnrollment] = await tx
              .select({ groupId: enrollments.groupId })
              .from(enrollments)
              .where(
                and(
                  eq(enrollments.studentId, input.studentId),
                  ne(enrollments.status, EnrollmentStatus.CANCELLED),
                ),
              )
              .limit(1);
            if (!fallbackEnrollment) {
              throw new BadRequestException(
                'لا توجد مجموعات أو مستحقات مسجلة لهذا الطالب لتوزيع الدفعة عليها',
              );
            }
            plannedAllocations.push({
              groupId: fallbackEnrollment.groupId,
              studentMonthlyRecordId: null,
              amount: remainingToAllocate,
            });
          }
        }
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
        await tx.insert(paymentAllocations).values({
          paymentId: createdPayment!.id,
          studentMonthlyRecordId: alloc.studentMonthlyRecordId,
          groupId: alloc.groupId,
          yearMonth: input.yearMonth,
          allocatedAmount: toMoneyString(alloc.amount),
        });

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
    });
  }

  async createBatchGroupPayments(input: BatchGroupPaymentTxInput) {
    const now = new Date();
    const seenStudents = new Set<string>();
    for (const item of input.items) {
      if (seenStudents.has(item.studentId)) {
        throw new BadRequestException('لا يمكن تكرار نفس الطالب مرتين في نفس عملية التحصيل الجماعي');
      }
      seenStudents.add(item.studentId);
    }

    const studentIds = Array.from(seenStudents);

    return this.db.transaction(async (tx) => {
      await lockFinanceMonths(tx, [input.yearMonth]);

      const [group] = await tx
        .select({ id: groups.id, name: groups.name, groupCode: groups.groupCode })
        .from(groups)
        .where(eq(groups.id, input.groupId))
        .limit(1);
      if (!group) {
        throw new NotFoundException('المجموعة غير موجودة');
      }

      const [studentRows, monthlyRows] = await Promise.all([
        tx
          .select({
            id: students.id,
            studentCode: students.studentCode,
            fullName: students.fullName,
            phone: students.phone,
            guardianPhone: students.guardianPhone,
          })
          .from(students)
          .where(inArray(students.id, studentIds)),
        tx
          .select()
          .from(studentMonthlyRecords)
          .where(
            and(
              eq(studentMonthlyRecords.groupId, input.groupId),
              eq(studentMonthlyRecords.yearMonth, input.yearMonth),
              inArray(studentMonthlyRecords.studentId, studentIds),
            ),
          )
          .for('update'),
      ]);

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

        await tx.insert(paymentAllocations).values({
          paymentId: createdPayment!.id,
          studentMonthlyRecordId: rec.id,
          groupId: input.groupId,
          yearMonth: input.yearMonth,
          allocatedAmount: toMoneyString(cleanAmt),
        });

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

      return {
        groupId: group.id,
        groupName: group.name,
        groupCode: group.groupCode,
        yearMonth: input.yearMonth,
        receipts: createdReceipts,
      };
    });
  }

  async reversePaymentTx(paymentId: string) {
    const now = new Date();
    return this.db.transaction(async (tx) => {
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
        })
        .from(payments)
        .innerJoin(students, eq(students.id, payments.studentId))
        .where(eq(payments.id, paymentId))
        .limit(1);

      if (!payment) {
        throw new NotFoundException('إيصال التحصيل غير موجود أو تم التراجع عنه بالفعل');
      }

      await lockFinanceMonths(tx, [payment.yearMonth]);

      const allocs = await tx
        .select({
          id: paymentAllocations.id,
          groupId: paymentAllocations.groupId,
          groupName: groups.name,
          groupCode: groups.groupCode,
          studentMonthlyRecordId: paymentAllocations.studentMonthlyRecordId,
          allocatedAmount: paymentAllocations.allocatedAmount,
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

      if (monthlyRows.some((r) => r.isClosed)) {
        throw new ConflictException(
          `الشهر المالي (${payment.yearMonth}) مغلق نهائياً ولا يمكن التراجع عن الدفع فيه`,
        );
      }

      await assertPaymentReversalDoesNotOverpayTeachers({
        executor: tx,
        paymentId,
        yearMonth: payment.yearMonth,
        allocations: allocs,
      });

      // Delete the payment first (payment_allocations cascades automatically), then recompute exact remaining paid per group
      await tx.delete(payments).where(eq(payments.id, paymentId));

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
        originalAuditLogId: originalAudit?.id ?? null,
      };
    });
  }
}
