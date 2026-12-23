import { ConflictException, Inject, Injectable } from '@nestjs/common';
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
import { centerRevenues, users } from '../../../database/schemas';
import { normalizePagination } from '../../../common/utils/pagination.util';
import { OtherRevenuesQueryDto } from '../dto/other-revenues.dto';
import { parseMoney, roundMoney } from '../utils/money.util';
import {
  assertCalendarDateMonthOpen,
  FinanceTransaction,
  isFinanceMonthClosed,
  lockFinanceMonths,
} from './finance-month-lock.util';

export type NewCenterRevenueRow = typeof centerRevenues.$inferInsert;

@Injectable()
export class OtherRevenuesRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(centerRevenues)
      .where(eq(centerRevenues.id, id))
      .limit(1);
    return row ?? null;
  }

  async findPaginatedWithSummary(query: OtherRevenuesQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];
    const summaryConditions: SQL[] = [];

    if (query.yearMonth) {
      conditions.push(eq(centerRevenues.yearMonth, query.yearMonth));
      summaryConditions.push(eq(centerRevenues.yearMonth, query.yearMonth));
    }
    if (query.date) {
      conditions.push(eq(centerRevenues.revenueDate, query.date));
      summaryConditions.push(eq(centerRevenues.revenueDate, query.date));
    }
    if (query.category) {
      conditions.push(eq(centerRevenues.category, query.category));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(ilike(centerRevenues.title, pattern), ilike(centerRevenues.notes, pattern))!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const monthClause =
      summaryConditions.length > 0 ? and(...summaryConditions) : undefined;

    const [rows, [{ total, filteredSum }], categorySums] = await Promise.all([
      this.db
        .select({
          id: centerRevenues.id,
          category: centerRevenues.category,
          title: centerRevenues.title,
          amount: centerRevenues.amount,
          revenueDate: centerRevenues.revenueDate,
          yearMonth: centerRevenues.yearMonth,
          paymentMethod: centerRevenues.paymentMethod,
          recordedByUserId: centerRevenues.recordedByUserId,
          recordedByName: users.fullName,
          notes: centerRevenues.notes,
          createdAt: centerRevenues.createdAt,
        })
        .from(centerRevenues)
        .leftJoin(users, eq(users.id, centerRevenues.recordedByUserId))
        .where(whereClause)
        .orderBy(desc(centerRevenues.revenueDate), desc(centerRevenues.createdAt))
        .limit(limit)
        .offset(offset),
      this.db
        .select({
          total: count(),
          filteredSum: sql<string>`COALESCE(SUM(${centerRevenues.amount}), 0)`,
        })
        .from(centerRevenues)
        .where(whereClause),
      this.db
        .select({
          category: centerRevenues.category,
          sum: sql<string>`COALESCE(SUM(${centerRevenues.amount}), 0)`,
        })
        .from(centerRevenues)
        .where(monthClause)
        .groupBy(centerRevenues.category),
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

  async create(values: NewCenterRevenueRow) {
    return this.db.transaction(async (tx) => {
      const calendarYm = values.revenueDate?.slice(0, 7);
      const monthsToLock = calendarYm ? [values.yearMonth, calendarYm] : [values.yearMonth];
      await lockFinanceMonths(tx, monthsToLock);
      await this.assertMonthOpenInTransaction(tx, values.yearMonth);
      await assertCalendarDateMonthOpen(tx, values.revenueDate, values.yearMonth);
      const [created] = await tx.insert(centerRevenues).values(values).returning();
      return { ...created!, amount: parseMoney(created!.amount) };
    });
  }

  async update(id: string, patch: Partial<NewCenterRevenueRow>) {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(centerRevenues)
        .where(eq(centerRevenues.id, id))
        .for('update')
        .limit(1);
      if (!existing) return null;

      const targetMonth = patch.yearMonth ?? existing.yearMonth;
      const targetDate = patch.revenueDate ?? existing.revenueDate;
      const calendarYm = targetDate?.slice(0, 7);
      await lockFinanceMonths(
        tx,
        [existing.yearMonth, targetMonth, ...(calendarYm ? [calendarYm] : [])],
      );
      await this.assertMonthOpenInTransaction(tx, existing.yearMonth);
      await this.assertMonthOpenInTransaction(tx, targetMonth);
      await assertCalendarDateMonthOpen(tx, targetDate, targetMonth);

      const [updated] = await tx
        .update(centerRevenues)
        .set(patch)
        .where(eq(centerRevenues.id, id))
        .returning();
      return updated ? { ...updated, amount: parseMoney(updated.amount) } : null;
    });
  }

  async delete(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(centerRevenues)
        .where(eq(centerRevenues.id, id))
        .for('update')
        .limit(1);
      if (!existing) return;
      await lockFinanceMonths(tx, [existing.yearMonth]);
      await this.assertMonthOpenInTransaction(tx, existing.yearMonth);
      await tx.delete(centerRevenues).where(eq(centerRevenues.id, id));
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
