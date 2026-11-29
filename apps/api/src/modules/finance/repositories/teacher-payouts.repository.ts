import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  ilike,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  groups,
  teacherDues,
  teacherMonthlyRecords,
  teacherPayouts,
  teachers,
  users,
} from '../../../database/schemas';
import { normalizePagination } from '../../../common/utils/pagination.util';
import { TeacherPayoutsQueryDto } from '../dto/payments-payouts.dto';
import {
  assertPayoutWithinRemainingBalance,
  parseMoney,
  roundMoney,
  toMoneyString,
} from '../utils/money.util';
import { lockFinanceMonths } from './finance-month-lock.util';

export interface CreateTeacherPayoutTxInput {
  referenceNumber: string;
  teacherId: string;
  groupId?: string;
  yearMonth: string;
  amount: number;
  payoutDate: string;
  paymentMethod: string;
  paidByUserId: string;
  notes?: string;
}

@Injectable()
export class TeacherPayoutsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findPaginated(query: TeacherPayoutsQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];

    if (query.yearMonth) conditions.push(eq(teacherPayouts.yearMonth, query.yearMonth));
    if (query.date) conditions.push(eq(teacherPayouts.payoutDate, query.date));
    if (query.teacherId) conditions.push(eq(teacherPayouts.teacherId, query.teacherId));
    if (query.groupId) conditions.push(eq(teacherPayouts.groupId, query.groupId));
    if (query.paymentMethod) {
      conditions.push(eq(teacherPayouts.paymentMethod, query.paymentMethod));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(teacherPayouts.referenceNumber, pattern),
          ilike(teachers.fullName, pattern),
          ilike(teachers.teacherCode, pattern),
          ilike(teachers.phone, pattern),
          ilike(groups.name, pattern),
          ilike(groups.groupCode, pattern),
        )!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: teacherPayouts.id,
          referenceNumber: teacherPayouts.referenceNumber,
          teacherId: teacherPayouts.teacherId,
          teacherCode: teachers.teacherCode,
          teacherName: teachers.fullName,
          groupId: teacherPayouts.groupId,
          groupName: groups.name,
          groupCode: groups.groupCode,
          yearMonth: teacherPayouts.yearMonth,
          amount: teacherPayouts.amount,
          payoutDate: teacherPayouts.payoutDate,
          paymentMethod: teacherPayouts.paymentMethod,
          paidByUserId: teacherPayouts.paidByUserId,
          paidByName: users.fullName,
          notes: teacherPayouts.notes,
          createdAt: teacherPayouts.createdAt,
        })
        .from(teacherPayouts)
        .innerJoin(teachers, eq(teachers.id, teacherPayouts.teacherId))
        .leftJoin(groups, eq(groups.id, teacherPayouts.groupId))
        .leftJoin(users, eq(users.id, teacherPayouts.paidByUserId))
        .where(whereClause)
        .orderBy(desc(teacherPayouts.createdAt))
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(teacherPayouts)
        .innerJoin(teachers, eq(teachers.id, teacherPayouts.teacherId))
        .leftJoin(groups, eq(groups.id, teacherPayouts.groupId))
        .where(whereClause),
    ]);

    return {
      rows: rows.map((r) => ({ ...r, amount: parseMoney(r.amount) })),
      total: Number(total),
      page,
      limit,
    };
  }

  async createTx(input: CreateTeacherPayoutTxInput) {
    const now = new Date();

    return this.db.transaction(async (tx) => {
      await lockFinanceMonths(tx, [input.yearMonth]);

      const [teacher] = await tx
        .select()
        .from(teachers)
        .where(eq(teachers.id, input.teacherId))
        .limit(1);
      if (!teacher) throw new NotFoundException('المدرس غير موجود');

      const [dup] = await tx
        .select({ id: teacherPayouts.id })
        .from(teacherPayouts)
        .where(eq(teacherPayouts.referenceNumber, input.referenceNumber))
        .limit(1);
      if (dup) throw new ConflictException('رقم مرجع الصرف مستخدم مسبقاً');

      const [monthly] = await tx
        .select()
        .from(teacherMonthlyRecords)
        .where(
          and(
            eq(teacherMonthlyRecords.teacherId, input.teacherId),
            eq(teacherMonthlyRecords.yearMonth, input.yearMonth),
          ),
        )
        .for('update');

      assertPayoutWithinRemainingBalance(monthly, input.amount);

      if (input.groupId) {
        const [groupDue] = await tx
          .select({ teacherAmount: teacherDues.teacherAmount })
          .from(teacherDues)
          .where(
            and(
              eq(teacherDues.teacherId, input.teacherId),
              eq(teacherDues.groupId, input.groupId),
              eq(teacherDues.yearMonth, input.yearMonth),
            ),
          )
          .limit(1);

        if (groupDue) {
          const [paidAgg] = await tx
            .select({
              paidSum: sql<string>`COALESCE(SUM(${teacherPayouts.amount}), 0)`,
            })
            .from(teacherPayouts)
            .where(
              and(
                eq(teacherPayouts.teacherId, input.teacherId),
                eq(teacherPayouts.groupId, input.groupId),
                eq(teacherPayouts.yearMonth, input.yearMonth),
              ),
            );
          const groupRemaining = roundMoney(
            Math.max(0, parseMoney(groupDue.teacherAmount) - parseMoney(paidAgg?.paidSum)),
          );
          if (groupRemaining <= 0) {
            throw new BadRequestException(
              'لا توجد مبالغ متبقية للصرف على هذه المجموعة في هذا الشهر (تمت التصفية بالكامل)',
            );
          }
          if (input.amount > groupRemaining + 0.001) {
            throw new BadRequestException(
              `مبلغ الصرف (${input.amount} ج.م) يتجاوز المتبقي للصرف لهذه المجموعة (${groupRemaining} ج.م)`,
            );
          }
        }
      }

      const [created] = await tx
        .insert(teacherPayouts)
        .values({
          referenceNumber: input.referenceNumber,
          teacherId: input.teacherId,
          groupId: input.groupId ?? null,
          yearMonth: input.yearMonth,
          amount: toMoneyString(input.amount),
          payoutDate: input.payoutDate,
          paymentMethod: input.paymentMethod,
          paidByUserId: input.paidByUserId,
          notes: input.notes ?? null,
        })
        .returning();

      if (monthly) {
        const newPaidOut = roundMoney(parseMoney(monthly.totalPaidOut) + input.amount);
        const newRemaining = roundMoney(
          Math.max(0, parseMoney(monthly.totalDues) - newPaidOut),
        );
        await tx
          .update(teacherMonthlyRecords)
          .set({
            totalPaidOut: toMoneyString(newPaidOut),
            remainingBalance: toMoneyString(newRemaining),
            updatedAt: now,
          })
          .where(eq(teacherMonthlyRecords.id, monthly.id));
      } else {
        await tx.insert(teacherMonthlyRecords).values({
          teacherId: input.teacherId,
          yearMonth: input.yearMonth,
          groupsCount: 0,
          executedSessionsCount: 0,
          totalDues: '0.00',
          totalPaidOut: toMoneyString(input.amount),
          remainingBalance: '0.00',
          isClosed: false,
        });
      }

      return {
        ...created!,
        amount: parseMoney(created!.amount),
        teacherName: teacher.fullName,
        teacherCode: teacher.teacherCode,
      };
    });
  }
}
