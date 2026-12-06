import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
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
  }> {
    if (purgeStudents) {
      throw new BadRequestException('بدء سنة جديدة يدعم تصفير تحصيلات الطلاب فقط.');
    }
    await this.db.transaction(async (tx) => {
      await lockFinancePaymentReset(tx);

      await tx.delete(paymentAllocations);
      await tx.delete(payments);

      const updatedAt = new Date();
      await tx.update(studentMonthlyRecords).set({
        totalPaid: '0.00', remainingBalance: sql`${studentMonthlyRecords.totalDue}`, updatedAt,
      });
      await tx.update(teacherDues).set({
        grossGroupRevenue: '0.00', teacherAmount: '0.00', centerAmount: '0.00',
        studentsCount: 0, updatedAt,
      });
      await tx.update(teacherMonthlyRecords).set({
        totalDues: '0.00', remainingBalance: '0.00', updatedAt,
      });

      // Only revenue-based assistant entitlements depend on student collections.
      await tx.execute(sql`
        WITH commission AS (
          SELECT assistant_id, year_month, SUM(amount) AS total
          FROM ${assistantDues}
          WHERE calculation_method = ${AssistantCalculationMethod.SESSION_COMMISSION_PERCENT}
          GROUP BY assistant_id, year_month
        )
        UPDATE ${assistantMonthlyRecords} AS monthly
        SET total_dues = GREATEST(0, monthly.total_dues - commission.total),
            remaining_balance = GREATEST(0, monthly.total_dues - commission.total - monthly.total_paid_out),
            updated_at = now()
        FROM commission
        WHERE commission.assistant_id = monthly.assistant_id AND commission.year_month = monthly.year_month
      `);
      await tx.update(assistantDues).set({ amount: '0.00', updatedAt })
        .where(eq(assistantDues.calculationMethod, AssistantCalculationMethod.SESSION_COMMISSION_PERCENT));
    });

    return { success: true, purgedStudents: false };
  }
}
