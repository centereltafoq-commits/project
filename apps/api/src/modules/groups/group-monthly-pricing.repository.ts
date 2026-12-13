import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, like } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  assistantMonthlyRecords,
  financialPolicies,
  groupMonthlyPricings,
  groups,
  studentMonthlyRecords,
  teacherMonthlyRecords,
} from '../../database/schemas';
import {
  isFinanceMonthClosed,
  lockFinanceMonths,
} from '../finance/repositories/finance-month-lock.util';

export interface GroupDefaultPricingRecord {
  id: string;
  name: string;
  groupCode: string;
  monthlyPrice: string;
  monthlySessionsCount: number;
  calculatedSessionPrice: string;
  revenueSplitMethod: string | null;
  teacherSharePerStudent: string | null;
  centerSharePerStudent: string | null;
  teacherPercentage: string | null;
}

export type GroupMonthlyPricingRow = typeof groupMonthlyPricings.$inferSelect;

export interface UpsertGroupMonthlyPricingPayload {
  monthlyPrice: string;
  monthlySessionsCount: number;
  calculatedSessionPrice: string;
  revenueSplitMethod: string;
  teacherSharePerStudent: string;
  centerSharePerStudent: string;
  teacherPercentage: string;
  notes: string | null;
  updatedByUserId: string;
}

@Injectable()
export class GroupMonthlyPricingRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findGroupWithPolicy(groupId: string): Promise<GroupDefaultPricingRecord | null> {
    const [row] = await this.db
      .select({
        id: groups.id,
        name: groups.name,
        groupCode: groups.groupCode,
        monthlyPrice: groups.monthlyPrice,
        monthlySessionsCount: groups.monthlySessionsCount,
        calculatedSessionPrice: groups.calculatedSessionPrice,
        revenueSplitMethod: financialPolicies.revenueSplitMethod,
        teacherSharePerStudent: financialPolicies.teacherSharePerStudent,
        centerSharePerStudent: financialPolicies.centerSharePerStudent,
        teacherPercentage: financialPolicies.teacherPercentage,
      })
      .from(groups)
      .leftJoin(financialPolicies, eq(financialPolicies.groupId, groups.id))
      .where(eq(groups.id, groupId))
      .limit(1);

    return row ?? null;
  }

  async findByGroupAndYear(groupId: string, year: number): Promise<GroupMonthlyPricingRow[]> {
    return this.db
      .select()
      .from(groupMonthlyPricings)
      .where(
        and(
          eq(groupMonthlyPricings.groupId, groupId),
          like(groupMonthlyPricings.yearMonth, `${year}-%`),
        ),
      );
  }

  async findByGroupAndMonth(
    groupId: string,
    yearMonth: string,
  ): Promise<GroupMonthlyPricingRow | null> {
    const [row] = await this.db
      .select()
      .from(groupMonthlyPricings)
      .where(
        and(
          eq(groupMonthlyPricings.groupId, groupId),
          eq(groupMonthlyPricings.yearMonth, yearMonth),
        ),
      )
      .limit(1);

    return row ?? null;
  }

  async findByGroupIdsAndMonth(
    groupIds: string[],
    yearMonth: string,
  ): Promise<GroupMonthlyPricingRow[]> {
    if (!groupIds.length) return [];
    return this.db
      .select()
      .from(groupMonthlyPricings)
      .where(
        and(
          inArray(groupMonthlyPricings.groupId, groupIds),
          eq(groupMonthlyPricings.yearMonth, yearMonth),
        ),
      );
  }

  async findByGroupIds(groupIds: string[]): Promise<GroupMonthlyPricingRow[]> {
    if (!groupIds.length) return [];
    return this.db
      .select()
      .from(groupMonthlyPricings)
      .where(inArray(groupMonthlyPricings.groupId, groupIds));
  }

  async findClosedMonthsForYear(year: number): Promise<Set<string>> {
    const pattern = `${year}-%`;
    const [studentRows, teacherRows, assistantRows] = await Promise.all([
      this.db
        .select({ yearMonth: studentMonthlyRecords.yearMonth, isClosed: studentMonthlyRecords.isClosed })
        .from(studentMonthlyRecords)
        .where(like(studentMonthlyRecords.yearMonth, pattern)),
      this.db
        .select({ yearMonth: teacherMonthlyRecords.yearMonth, isClosed: teacherMonthlyRecords.isClosed })
        .from(teacherMonthlyRecords)
        .where(like(teacherMonthlyRecords.yearMonth, pattern)),
      this.db
        .select({ yearMonth: assistantMonthlyRecords.yearMonth, isClosed: assistantMonthlyRecords.isClosed })
        .from(assistantMonthlyRecords)
        .where(like(assistantMonthlyRecords.yearMonth, pattern)),
    ]);

    const statusByMonth = new Map<string, { total: number; closed: number }>();
    for (const r of [...studentRows, ...teacherRows, ...assistantRows]) {
      const entry = statusByMonth.get(r.yearMonth) ?? { total: 0, closed: 0 };
      entry.total += 1;
      if (r.isClosed) entry.closed += 1;
      statusByMonth.set(r.yearMonth, entry);
    }

    const closed = new Set<string>();
    for (const [ym, counts] of statusByMonth) {
      if (counts.total > 0 && counts.closed === counts.total) {
        closed.add(ym);
      }
    }
    return closed;
  }

  async upsertInTx(
    groupId: string,
    yearMonth: string,
    payload: UpsertGroupMonthlyPricingPayload,
  ): Promise<GroupMonthlyPricingRow> {
    return this.db.transaction(async (tx) => {
      await lockFinanceMonths(tx, [yearMonth]);
      if (await isFinanceMonthClosed(tx, yearMonth)) {
        throw new ConflictException(
          `الشهر المالي (${yearMonth}) مغلق نهائياً ولا يمكن تعديل تسعير المجموعة فيه`,
        );
      }

      const now = new Date();
      const [row] = await tx
        .insert(groupMonthlyPricings)
        .values({
          groupId,
          yearMonth,
          monthlyPrice: payload.monthlyPrice,
          monthlySessionsCount: payload.monthlySessionsCount,
          calculatedSessionPrice: payload.calculatedSessionPrice,
          revenueSplitMethod: payload.revenueSplitMethod,
          teacherSharePerStudent: payload.teacherSharePerStudent,
          centerSharePerStudent: payload.centerSharePerStudent,
          teacherPercentage: payload.teacherPercentage,
          notes: payload.notes,
          updatedByUserId: payload.updatedByUserId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [groupMonthlyPricings.groupId, groupMonthlyPricings.yearMonth],
          set: {
            monthlyPrice: payload.monthlyPrice,
            monthlySessionsCount: payload.monthlySessionsCount,
            calculatedSessionPrice: payload.calculatedSessionPrice,
            revenueSplitMethod: payload.revenueSplitMethod,
            teacherSharePerStudent: payload.teacherSharePerStudent,
            centerSharePerStudent: payload.centerSharePerStudent,
            teacherPercentage: payload.teacherPercentage,
            notes: payload.notes,
            updatedByUserId: payload.updatedByUserId,
            updatedAt: now,
          },
        })
        .returning();

      return row!;
    });
  }

  async deleteInTx(
    groupId: string,
    yearMonth: string,
  ): Promise<GroupMonthlyPricingRow | null> {
    return this.db.transaction(async (tx) => {
      await lockFinanceMonths(tx, [yearMonth]);
      if (await isFinanceMonthClosed(tx, yearMonth)) {
        throw new ConflictException(
          `الشهر المالي (${yearMonth}) مغلق نهائياً ولا يمكن حذف أو تغيير تسعير المجموعة فيه`,
        );
      }

      const [deleted] = await tx
        .delete(groupMonthlyPricings)
        .where(
          and(
            eq(groupMonthlyPricings.groupId, groupId),
            eq(groupMonthlyPricings.yearMonth, yearMonth),
          ),
        )
        .returning();

      return deleted ?? null;
    });
  }
}
