import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PERMISSIONS, SystemRole } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CacheService } from '../../common/cache/cache.module';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { buildStaffSettlementBatch } from './calculators/staff-batch.builder';
import { buildStudentSettlementBatch } from './calculators/student-batch.builder';
import {
  AssistantRecordsQueryDto,
  StudentRecordsQueryDto,
  TeacherRecordsQueryDto,
} from './dto/settlement.dto';
import { FinanceOverviewRepository } from './repositories/finance-overview.repository';
import { MonthlySettlementReadRepository } from './repositories/monthly-settlement-read.repository';
import { MonthlySettlementWriteRepository } from './repositories/monthly-settlement-write.repository';
import { FinanceTransaction } from './repositories/finance-month-lock.util';
import { StaffRecordsRepository } from './repositories/staff-records.repository';
import { StudentRecordsRepository } from './repositories/student-records.repository';

@Injectable()
export class MonthlySettlementService {
  constructor(
    private readonly overviewRepo: FinanceOverviewRepository,
    private readonly readRepo: MonthlySettlementReadRepository,
    private readonly studentRecordsRepo: StudentRecordsRepository,
    private readonly staffRecordsRepo: StaffRecordsRepository,
    private readonly writeRepo: MonthlySettlementWriteRepository,
    private readonly auditLogsService: AuditLogsService,
    private readonly cache: CacheService,
  ) {}

  async getLookups(actor?: AuthenticatedUser) {
    const lookups = await this.overviewRepo.fetchFinanceLookups();
    if (!actor || actor.roleCode === SystemRole.OWNER) {
      return lookups;
    }

    const perms = actor.permissions ?? [];
    const canViewFullFinance = perms.includes(PERMISSIONS.FINANCE_VIEW);
    const canViewCollections =
      canViewFullFinance || perms.includes(PERMISSIONS.FINANCE_COLLECT_PAYMENT);
    const canViewPayouts =
      canViewFullFinance || perms.includes(PERMISSIONS.FINANCE_PAYOUTS);

    return {
      students: canViewCollections ? lookups.students : [],
      groups: canViewCollections ? lookups.groups : [],
      teachers: canViewPayouts ? lookups.teachers : [],
      assistants: canViewPayouts ? lookups.assistants : [],
    };
  }

  async ensureOpenMonthSynced(yearMonth?: string): Promise<void> {
    if (!yearMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) return;
    const syncKey = `finance:auto-synced:${yearMonth}`;
    try {
      const alreadySynced = await this.cache?.get<boolean>(syncKey);
      if (alreadySynced) return;
      await this.recalculateMonth(yearMonth);
      await this.cache?.set(syncKey, true, 60);
    } catch {
      // Non-blocking safeguard so read endpoints never fail
    }
  }

  async getMonthSummary(yearMonth: string, actor?: AuthenticatedUser) {
    await this.ensureOpenMonthSynced(yearMonth);
    const summary = await this.overviewRepo.fetchMonthExecutiveSummary(yearMonth);
    if (!actor || actor.roleCode === SystemRole.OWNER) {
      return summary;
    }

    const perms = actor.permissions ?? [];
    const canViewFullFinance = perms.includes(PERMISSIONS.FINANCE_VIEW);
    if (canViewFullFinance) {
      return summary;
    }

    const canViewCollections = perms.includes(PERMISSIONS.FINANCE_COLLECT_PAYMENT);
    const canViewPayouts = perms.includes(PERMISSIONS.FINANCE_PAYOUTS);
    const canViewExpenses = perms.includes(PERMISSIONS.FINANCE_EXPENSES);

    return {
      ...summary,
      students: canViewCollections
        ? summary.students
        : { totalDue: 0, totalPaid: 0, remainingBalance: 0 },
      teachers: canViewPayouts
        ? summary.teachers
        : { totalDues: 0, totalPaidOut: 0, remainingBalance: 0 },
      assistants: canViewPayouts
        ? summary.assistants
        : { totalDues: 0, totalPaidOut: 0, remainingBalance: 0 },
      expenses: canViewExpenses ? summary.expenses : { totalAmount: 0 },
      otherRevenues:
        canViewCollections || canViewExpenses ? summary.otherRevenues : { totalAmount: 0 },
      centerDues: 0,
      netCenterProfit: 0,
      netProfitAfterExpenses: 0,
      netCashFlow: 0,
    };
  }

  async listStudentRecords(query: StudentRecordsQueryDto) {
    await this.ensureOpenMonthSynced(query.yearMonth);
    const { rows, total, page, limit } =
      await this.studentRecordsRepo.findStudentRecordsPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  async listTeacherRecords(query: TeacherRecordsQueryDto) {
    await this.ensureOpenMonthSynced(query.yearMonth);
    const { rows, total, page, limit } =
      await this.staffRecordsRepo.findTeacherRecordsPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  async listTeacherGroupRecords(query: TeacherRecordsQueryDto) {
    await this.ensureOpenMonthSynced(query.yearMonth);
    const { rows, total, page, limit } =
      await this.staffRecordsRepo.findTeacherGroupRecordsPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  async listAssistantRecords(query: AssistantRecordsQueryDto) {
    await this.ensureOpenMonthSynced(query.yearMonth);
    const { rows, total, page, limit } =
      await this.staffRecordsRepo.findAssistantRecordsPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  async isMonthClosed(yearMonth: string): Promise<boolean> {
    const summary = await this.overviewRepo.fetchMonthExecutiveSummary(yearMonth);
    return Boolean(summary.isMonthClosed);
  }

  async assertMonthOpen(yearMonth: string): Promise<void> {
    if (await this.isMonthClosed(yearMonth)) {
      throw new ConflictException(
        `الشهر المالي (${yearMonth}) مغلق نهائياً ولا يمكن إضافة أو تعديل معاملات مالية عليه`,
      );
    }
  }

  async withPaymentSettlement<T>(
    yearMonth: string,
    post: (tx: FinanceTransaction) => Promise<T>,
  ): Promise<T> {
    return this.writeRepo.withMonthLock(yearMonth, async (tx) => {
      await this.recalculateMonthInTransaction(yearMonth, tx, false);
      const result = await post(tx);
      await this.recalculateMonthInTransaction(yearMonth, tx, false);
      return result;
    });
  }

  async recalculateMonth(yearMonth: string, actor?: AuthenticatedUser) {
    const result = await this.writeRepo.withMonthLock(yearMonth, (tx) =>
      this.recalculateMonthInTransaction(yearMonth, tx, Boolean(actor)),
    );

    if (actor && result.recalculated) {
      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'FINANCE_RECALCULATE_MONTH',
        entityType: 'monthly_settlement',
        entityId: yearMonth,
        afterData: result.summary,
      });
    }

    if (result.recalculated) {
      await this.invalidateFinanceCaches();
      try {
        await this.cache?.set(`finance:auto-synced:${yearMonth}`, true, 60);
      } catch {}
    }
    return result.summary;
  }

  async closeMonth(yearMonth: string, actor: AuthenticatedUser) {
    const lockSummary = await this.writeRepo.withMonthLock(yearMonth, async (tx) => {
      const currentSummary = await this.overviewRepo.fetchMonthExecutiveSummary(yearMonth, tx);
      if (currentSummary.isMonthClosed) {
        throw new ConflictException(
          `الشهر المالي (${yearMonth}) مغلق نهائياً ولا يمكن إعادة إغلاقه`,
        );
      }
      await this.recalculateMonthInTransaction(yearMonth, tx, false, true);
      const locked = await this.writeRepo.lockMonthRecords(yearMonth, tx);
      const totalLocked =
        (locked.closedStudentRecords ?? 0) +
        (locked.closedTeacherRecords ?? 0) +
        (locked.closedAssistantRecords ?? 0);
      if (totalLocked === 0) {
        throw new BadRequestException(
          `لا توجد سجلات مالية أو اشتراكات مسجلة في شهر (${yearMonth}) ليتم إغلاقها.`,
        );
      }
      return locked;
    });

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_CLOSE_MONTH',
      entityType: 'monthly_settlement',
      entityId: yearMonth,
      afterData: { yearMonth, ...lockSummary },
    });

    await this.invalidateFinanceCaches();

    return {
      yearMonth,
      ...lockSummary,
    };
  }

  async recalculateMonthInTransaction(
    yearMonth: string,
    tx: FinanceTransaction,
    failIfClosed = false,
    isFinalizing = false,
  ): Promise<{ summary: Record<string, number | string>; recalculated: boolean }> {
    const currentSummary = await this.overviewRepo.fetchMonthExecutiveSummary(yearMonth, tx);
    if (currentSummary.isMonthClosed) {
      if (failIfClosed) {
        throw new ConflictException(
          `الشهر المالي (${yearMonth}) مغلق نهائياً ولا يمكن إعادة احتسابه`,
        );
      }
      return {
        summary: {
          yearMonth,
          updatedStudentRecords: 0,
          updatedTeacherRecords: 0,
          updatedAssistantRecords: 0,
        },
        recalculated: false,
      };
    }

    const snap = await this.readRepo.fetchMonthSettlementSnapshot(yearMonth, tx);
    const studentBatch = buildStudentSettlementBatch(yearMonth, snap, isFinalizing);
    const staffBatch = buildStaffSettlementBatch(yearMonth, snap, studentBatch);

    await this.writeRepo.persistRecalculationBatch(
      {
        yearMonth,
        studentRows: studentBatch.studentRows,
        teacherDueRows: staffBatch.teacherDueRows,
        teacherMonthlyRows: staffBatch.teacherMonthlyRows,
        openAssistantIdsToRefreshDues: staffBatch.openAssistantIdsToRefreshDues,
        assistantDueRows: staffBatch.assistantDueRows,
        assistantMonthlyRows: staffBatch.assistantMonthlyRows,
      },
      tx,
    );

    return {
      summary: {
        yearMonth,
        updatedStudentRecords: studentBatch.studentRows.length,
        updatedTeacherRecords: staffBatch.teacherMonthlyRows.length,
        updatedAssistantRecords: staffBatch.assistantMonthlyRows.length,
      },
      recalculated: true,
    };
  }

  private async invalidateFinanceCaches(): Promise<void> {
    try {
      await Promise.all([
        this.cache.invalidatePrefix('dashboard:summary:'),
        this.cache.invalidatePrefix('reports:'),
        this.cache.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}
  }
}
