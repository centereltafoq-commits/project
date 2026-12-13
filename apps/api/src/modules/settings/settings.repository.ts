import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import { systemSettings, studentMonthlyRecords, teacherMonthlyRecords, assistantMonthlyRecords, teacherDues, assistantDues, payments, paymentAllocations } from '../../database/schemas';
import { lockFinancePaymentReset } from '../finance/repositories/finance-month-lock.util';
import { AssistantCalculationMethod } from '@edu-center/shared';
import { UpdateSettingsDto } from './dto/settings.dto';

export type SystemSettingsRecord = typeof systemSettings.$inferSelect;

@Injectable()
export class SettingsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async getSettings(): Promise<SystemSettingsRecord> {
    const [row] = await this.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.id, 'default'))
      .limit(1);

    if (row) {
      return row;
    }

    const [created] = await this.db
      .insert(systemSettings)
      .values({ id: 'default' })
      .onConflictDoUpdate({
        target: systemSettings.id,
        set: { updatedAt: new Date() },
      })
      .returning();

    return created;
  }

  async upsertSettings(
    dto: UpdateSettingsDto,
    actorUserId?: string,
  ): Promise<SystemSettingsRecord> {
    const updatePayload: Record<string, unknown> = {
      updatedAt: new Date(),
      ...(actorUserId ? { updatedBy: actorUserId } : {}),
    };

    if (dto.centerName !== undefined) updatePayload.centerName = dto.centerName;
    if (dto.centerSubtitle !== undefined)
      updatePayload.centerSubtitle = dto.centerSubtitle ? dto.centerSubtitle.trim() : null;
    if (dto.logoUrl !== undefined)
      updatePayload.logoUrl = dto.logoUrl ? dto.logoUrl.trim() : null;
    if (dto.phone !== undefined)
      updatePayload.phone = dto.phone ? dto.phone.trim() : null;
    if (dto.address !== undefined)
      updatePayload.address = dto.address ? dto.address.trim() : null;
    if (dto.academicYear !== undefined) updatePayload.academicYear = dto.academicYear;
    if (dto.currencySymbol !== undefined) updatePayload.currencySymbol = dto.currencySymbol;
    if (dto.partialPaymentSplitPriority !== undefined) {
      updatePayload.partialPaymentSplitPriority = dto.partialPaymentSplitPriority;
    }

    const [result] = await this.db
      .insert(systemSettings)
      .values({
        id: 'default',
        ...updatePayload,
      })
      .onConflictDoUpdate({
        target: systemSettings.id,
        set: updatePayload,
      })
      .returning();

    return result;
  }

  async clearOperationalData(purgeStudents: boolean): Promise<{
    success: boolean;
    purgedStudents: boolean;
    preservedClosedMonths: string[];
  }> {
    if (purgeStudents) {
      throw new BadRequestException('بدء سنة جديدة يدعم تصفير تحصيلات الطلاب فقط.');
    }
    let preservedClosedMonths: string[] = [];
    await this.db.transaction(async (tx) => {
      await lockFinancePaymentReset(tx);

      // Preserve all finalized/closed historical months intact so prior-year accounting & QR gate are never corrupted.
      const closedRes = await tx.execute(sql`
        SELECT DISTINCT year_month FROM ${studentMonthlyRecords} WHERE is_closed = true
        UNION
        SELECT DISTINCT year_month FROM ${teacherMonthlyRecords} WHERE is_closed = true
        UNION
        SELECT DISTINCT year_month FROM ${assistantMonthlyRecords} WHERE is_closed = true
      `);
      const closedRows = Array.isArray((closedRes as any)?.rows)
        ? (closedRes as any).rows
        : Array.isArray(closedRes)
          ? closedRes
          : [];
      preservedClosedMonths = closedRows
        .map((r: any) => String(r?.year_month ?? ''))
        .filter((ym: string) => /^\d{4}-\d{2}$/.test(ym))
        .sort();

      const hasClosed = preservedClosedMonths.length > 0;
      await tx
        .delete(paymentAllocations)
        .where(
          hasClosed
            ? notInArray(paymentAllocations.yearMonth, preservedClosedMonths)
            : sql`true`,
        );
      await tx
        .delete(payments)
        .where(
          hasClosed
            ? notInArray(payments.yearMonth, preservedClosedMonths)
            : sql`true`,
        );

      const updatedAt = new Date();
      await tx
        .update(studentMonthlyRecords)
        .set({
          totalPaid: '0.00',
          remainingBalance: sql`${studentMonthlyRecords.totalDue}`,
          updatedAt,
        })
        .where(
          hasClosed
            ? and(
                eq(studentMonthlyRecords.isClosed, false),
                notInArray(studentMonthlyRecords.yearMonth, preservedClosedMonths),
              )
            : eq(studentMonthlyRecords.isClosed, false),
        );
      await tx
        .update(teacherDues)
        .set({
          grossGroupRevenue: '0.00',
          teacherAmount: '0.00',
          centerAmount: '0.00',
          studentsCount: 0,
          updatedAt,
        })
        .where(
          hasClosed
            ? and(
                eq(teacherDues.isLocked, false),
                notInArray(teacherDues.yearMonth, preservedClosedMonths),
              )
            : eq(teacherDues.isLocked, false),
        );
      await tx
        .update(teacherMonthlyRecords)
        .set({
          totalDues: '0.00',
          remainingBalance: '0.00',
          updatedAt,
        })
        .where(
          hasClosed
            ? and(
                eq(teacherMonthlyRecords.isClosed, false),
                notInArray(teacherMonthlyRecords.yearMonth, preservedClosedMonths),
              )
            : eq(teacherMonthlyRecords.isClosed, false),
        );

      // Only open/unlocked collection-based assistant entitlements depend on open-month student payments.
      await tx.execute(sql`
        WITH collection_based AS (
          SELECT assistant_id, year_month, SUM(amount) AS total
          FROM ${assistantDues}
          WHERE is_locked = false
            AND calculation_method IN (
              ${AssistantCalculationMethod.SESSION_COMMISSION_PERCENT},
              ${AssistantCalculationMethod.PER_PAID_STUDENT}
            )
          GROUP BY assistant_id, year_month
        )
        UPDATE ${assistantMonthlyRecords} AS monthly
        SET total_dues = GREATEST(0, monthly.total_dues - collection_based.total),
            remaining_balance = GREATEST(0, monthly.total_dues - collection_based.total - monthly.total_paid_out),
            updated_at = now()
        FROM collection_based
        WHERE monthly.is_closed = false
          AND collection_based.assistant_id = monthly.assistant_id
          AND collection_based.year_month = monthly.year_month
      `);
      await tx
        .update(assistantDues)
        .set({ amount: '0.00', studentsCount: 0, updatedAt })
        .where(
          and(
            eq(assistantDues.isLocked, false),
            inArray(assistantDues.calculationMethod, [
              AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
              AssistantCalculationMethod.PER_PAID_STUDENT,
            ]),
            ...(hasClosed ? [notInArray(assistantDues.yearMonth, preservedClosedMonths)] : []),
          ),
        );
    });

    return { success: true, purgedStudents: false, preservedClosedMonths };
  }
}
