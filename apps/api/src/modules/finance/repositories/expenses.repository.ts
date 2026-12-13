import { Inject, Injectable } from '@nestjs/common';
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
import { ConflictException } from '@nestjs/common';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import { expenses, users } from '../../../database/schemas';
import { normalizePagination } from '../../../common/utils/pagination.util';
import { ExpensesQueryDto } from '../dto/expenses.dto';
import { parseMoney, roundMoney } from '../utils/money.util';
import {
  assertCalendarDateMonthOpen,
  FinanceTransaction,
  isFinanceMonthClosed,
  lockFinanceMonths,
} from './finance-month-lock.util';

export type NewExpenseRow = typeof expenses.$inferInsert;

@Injectable()
export class ExpensesRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(expenses)
      .where(eq(expenses.id, id))
      .limit(1);
    return row ?? null;
  }

  async findPaginatedWithSummary(query: ExpensesQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];
    const summaryConditions: SQL[] = [];

    const isExactCalendarDayDrawer = Boolean(
      query.date && (!query.yearMonth || query.date.startsWith(query.yearMonth)),
    );

    if (query.yearMonth && !isExactCalendarDayDrawer) {
      conditions.push(eq(expenses.yearMonth, query.yearMonth));
      summaryConditions.push(eq(expenses.yearMonth, query.yearMonth));
    }
    if (query.date) {
      conditions.push(eq(expenses.expenseDate, query.date));
      summaryConditions.push(eq(expenses.expenseDate, query.date));
    }
    if (query.category) {
      conditions.push(eq(expenses.category, query.category));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(ilike(expenses.title, pattern), ilike(expenses.notes, pattern))!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const monthClause =
      summaryConditions.length > 0 ? and(...summaryConditions) : undefined;

    const [rows, [{ total, filteredSum }], categorySums] = await Promise.all([
      this.db
        .select({
          id: expenses.id,
          category: expenses.category,
          title: expenses.title,
          amount: expenses.amount,
          expenseDate: expenses.expenseDate,
          yearMonth: expenses.yearMonth,
          paymentMethod: expenses.paymentMethod,
          recordedByUserId: expenses.recordedByUserId,
          recordedByName: users.fullName,
          notes: expenses.notes,
          createdAt: expenses.createdAt,
        })
        .from(expenses)
        .leftJoin(users, eq(users.id, expenses.recordedByUserId))
        .where(whereClause)
        .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
        .limit(limit)
        .offset(offset),
      this.db
        .select({
          total: count(),
          filteredSum: sql<string>`COALESCE(SUM(${expenses.amount}), 0)`,
        })
        .from(expenses)
        .where(whereClause),
      this.db
        .select({
          category: expenses.category,
          sum: sql<string>`COALESCE(SUM(${expenses.amount}), 0)`,
        })
        .from(expenses)
        .where(monthClause)
        .groupBy(expenses.category),
    ]);

    const byCategory: Record<string, number> = {};
    let monthTotal = 0;
    for (const c of categorySums) {
      const val = parseMoney(c.sum);
      byCategory[c.category] = val;
      monthTotal = roundMoney(monthTotal + val);
    }

    return {
      rows: rows.map((r) => ({ ...r, amount: parseMoney(r.amount) })),
      total: Number(total),
      page,
      limit,
      summary: {
        monthTotal,
        filteredTotal: parseMoney(filteredSum),
        byCategory,
      },
    };
  }

  async create(values: NewExpenseRow) {
    return this.db.transaction(async (tx) => {
      const calendarYm = values.expenseDate?.slice(0, 7);
      const monthsToLock = calendarYm ? [values.yearMonth, calendarYm] : [values.yearMonth];
      await lockFinanceMonths(tx, monthsToLock);
      await this.assertMonthOpenInTransaction(tx, values.yearMonth);
      await assertCalendarDateMonthOpen(tx, values.expenseDate, values.yearMonth);
      const [created] = await tx.insert(expenses).values(values).returning();
      return { ...created!, amount: parseMoney(created!.amount) };
    });
  }

  async update(id: string, patch: Partial<NewExpenseRow>) {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(expenses)
        .where(eq(expenses.id, id))
        .for('update')
        .limit(1);
      if (!existing) return null;

      const targetMonth = patch.yearMonth ?? existing.yearMonth;
      const targetDate = patch.expenseDate ?? existing.expenseDate;
      const calendarYm = targetDate?.slice(0, 7);
      await lockFinanceMonths(
        tx,
        [existing.yearMonth, targetMonth, ...(calendarYm ? [calendarYm] : [])],
      );
      await this.assertMonthOpenInTransaction(tx, existing.yearMonth);
      await this.assertMonthOpenInTransaction(tx, targetMonth);
      await assertCalendarDateMonthOpen(tx, targetDate, targetMonth);

      const [updated] = await tx
        .update(expenses)
        .set(patch)
        .where(eq(expenses.id, id))
        .returning();
      return updated ? { ...updated, amount: parseMoney(updated.amount) } : null;
    });
  }

  async delete(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(expenses)
        .where(eq(expenses.id, id))
        .for('update')
        .limit(1);
      if (!existing) return;
      await lockFinanceMonths(tx, [existing.yearMonth]);
      await this.assertMonthOpenInTransaction(tx, existing.yearMonth);
      await tx.delete(expenses).where(eq(expenses.id, id));
    });
  }

  private async assertMonthOpenInTransaction(
    tx: FinanceTransaction,
    yearMonth: string,
  ): Promise<void> {
    if (await isFinanceMonthClosed(tx, yearMonth)) {
      throw new ConflictException(
        `الشهر المالي (${yearMonth}) مغلق نهائياً ولا يمكن إضافة أو تعديل معاملات مالية عليه`,
      );
    }
  }
}
