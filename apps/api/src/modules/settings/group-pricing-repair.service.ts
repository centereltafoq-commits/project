import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { EnrollmentStatus } from '@edu-center/shared';
import { CacheService } from '../../common/cache/cache.module';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  enrollments,
  groups,
  studentMonthBillings,
  studentMonthlyRecords,
} from '../../database/schemas';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { BackupsService } from '../backups/backups.service';
import { MonthlySettlementService } from '../finance/monthly-settlement.service';
import { getAccountingDate } from '../finance/utils/money.util';
import { preservePriorPaidMonthsInTx } from '../groups/enrollment-pricing-sync.helper';
import { resyncOpenMonthPaymentSplitsInTx } from '../groups/group-policy-split-resync.helper';
import {
  auditOpenMonthPaymentSplits,
  MismatchedPaymentSplitGroupPreview,
} from './group-payment-splits-audit.helper';

export interface GroupPricingRepairGroupPreview {
  groupId: string;
  groupCode: string;
  groupName: string;
  groupMonthlyPrice: number;
  groupSessionsCount: number;
  affectedStudentsCount: number;
  minOldPrice: number;
  maxOldPrice: number;
}

export interface GroupPricingRepairPreviewResponse {
  currentYearMonth: string;
  alreadySynced: boolean;
  mismatchedGroupsCount: number;
  mismatchedEnrollmentsCount: number;
  priorOpenRecordsToFreezeCount: number;
  affectedGroups: GroupPricingRepairGroupPreview[];
  mismatchedSplitGroupsCount: number;
  mismatchedSplitReceiptsCount: number;
  affectedSplitGroups: MismatchedPaymentSplitGroupPreview[];
}

export interface SkippedSplitGroupItem {
  groupId: string;
  groupCode: string;
  groupName: string;
  reason: string;
}

export interface GroupPricingRepairRunResponse {
  alreadySynced: boolean;
  currentYearMonth: string;
  backupFileName: string | null;
  updatedGroupsCount: number;
  updatedEnrollmentsCount: number;
  preservedPriorRecordsCount: number;
  updatedSplitGroupsCount: number;
  updatedSplitReceiptsCount: number;
  skippedSplitGroups: SkippedSplitGroupItem[];
  recalculatedMonths: string[];
  message: string;
}

interface MismatchedEnrollmentRow {
  enrollmentId: string;
  studentId: string;
  groupId: string;
  groupCode: string;
  groupName: string;
  agreedMonthlyPrice: string;
  groupMonthlyPrice: string;
  groupSessionsCount: number;
  groupCalculatedSessionPrice: string;
}

/**
 * Temporary maintenance service for syncing legacy pre-v1.0.8 mismatched active enrollments
 * back to their group's current pricing while freezing all prior open months safely.
 */
@Injectable()
export class GroupPricingRepairService {
  private readonly logger = new Logger(GroupPricingRepairService.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase,
    private readonly backupsService: BackupsService,
    private readonly settlementService: MonthlySettlementService,
    private readonly auditLogsService: AuditLogsService,
    private readonly cache: CacheService,
  ) {}

  private buildMismatchedCondition() {
    return and(
      eq(enrollments.status, EnrollmentStatus.ACTIVE),
      sql`(
        ${enrollments.hasCustomPricing} = true
        OR ABS(ROUND(CAST(${enrollments.agreedMonthlyPrice} AS numeric) * 100) - ROUND(CAST(${groups.monthlyPrice} AS numeric) * 100)) > 1
        OR ${enrollments.agreedSessionsCount} IS DISTINCT FROM ${groups.monthlySessionsCount}
        OR ABS(ROUND(CAST(${enrollments.agreedSessionPrice} AS numeric) * 100) - ROUND(CAST(${groups.calculatedSessionPrice} AS numeric) * 100)) > 1
      )`,
    );
  }

  private async fetchMismatchedActiveEnrollments(
    executor: Pick<DrizzleDatabase, 'select'> = this.db,
  ): Promise<MismatchedEnrollmentRow[]> {
    return executor
      .select({
        enrollmentId: enrollments.id,
        studentId: enrollments.studentId,
        groupId: enrollments.groupId,
        groupCode: groups.groupCode,
        groupName: groups.name,
        agreedMonthlyPrice: enrollments.agreedMonthlyPrice,
        groupMonthlyPrice: groups.monthlyPrice,
        groupSessionsCount: groups.monthlySessionsCount,
        groupCalculatedSessionPrice: groups.calculatedSessionPrice,
      })
      .from(enrollments)
      .innerJoin(groups, eq(groups.id, enrollments.groupId))
      .where(this.buildMismatchedCondition());
  }

  async previewRepair(): Promise<GroupPricingRepairPreviewResponse> {
    const currentYearMonth = getAccountingDate().slice(0, 7);
    const [mismatchedRows, splitAudit] = await Promise.all([
      this.fetchMismatchedActiveEnrollments(),
      auditOpenMonthPaymentSplits(this.db, currentYearMonth),
    ]);

    if (mismatchedRows.length === 0 && splitAudit.mismatchedSplitReceiptsCount === 0) {
      return {
        currentYearMonth,
        alreadySynced: true,
        mismatchedGroupsCount: 0,
        mismatchedEnrollmentsCount: 0,
        priorOpenRecordsToFreezeCount: 0,
        affectedGroups: [],
        mismatchedSplitGroupsCount: 0,
        mismatchedSplitReceiptsCount: 0,
        affectedSplitGroups: [],
      };
    }

    const byGroup = new Map<string, GroupPricingRepairGroupPreview>();
    const mismatchedKeys = new Set<string>();
    const groupIds = new Set<string>();

    for (const row of mismatchedRows) {
      groupIds.add(row.groupId);
      mismatchedKeys.add(`${row.groupId}:${row.studentId}`);
      const oldPrice = Number(row.agreedMonthlyPrice);
      const existing = byGroup.get(row.groupId);
      if (!existing) {
        byGroup.set(row.groupId, {
          groupId: row.groupId,
          groupCode: row.groupCode,
          groupName: row.groupName,
          groupMonthlyPrice: Number(row.groupMonthlyPrice),
          groupSessionsCount: row.groupSessionsCount,
          affectedStudentsCount: 1,
          minOldPrice: oldPrice,
          maxOldPrice: oldPrice,
        });
      } else {
        existing.affectedStudentsCount += 1;
        existing.minOldPrice = Math.min(existing.minOldPrice, oldPrice);
        existing.maxOldPrice = Math.max(existing.maxOldPrice, oldPrice);
      }
    }

    let priorOpenRecordsToFreezeCount = 0;
    if (groupIds.size > 0) {
      const [priorOpenRows, existingBillingRows] = await Promise.all([
        this.db
          .select({
            groupId: studentMonthlyRecords.groupId,
            studentId: studentMonthlyRecords.studentId,
            yearMonth: studentMonthlyRecords.yearMonth,
          })
          .from(studentMonthlyRecords)
          .where(
            and(
              inArray(studentMonthlyRecords.groupId, Array.from(groupIds)),
              lt(studentMonthlyRecords.yearMonth, currentYearMonth),
              eq(studentMonthlyRecords.isClosed, false),
              sql`(CAST(${studentMonthlyRecords.totalDue} AS numeric) > 0 OR CAST(${studentMonthlyRecords.totalPaid} AS numeric) > 0)`,
            ),
          ),
        this.db
          .select({
            groupId: studentMonthBillings.groupId,
            studentId: studentMonthBillings.studentId,
            yearMonth: studentMonthBillings.yearMonth,
          })
          .from(studentMonthBillings)
          .where(
            and(
              inArray(studentMonthBillings.groupId, Array.from(groupIds)),
              lt(studentMonthBillings.yearMonth, currentYearMonth),
            ),
          ),
      ]);

      const existingBillingSet = new Set(
        existingBillingRows.map((b) => `${b.groupId}:${b.studentId}:${b.yearMonth}`),
      );
      for (const r of priorOpenRows) {
        if (
          mismatchedKeys.has(`${r.groupId}:${r.studentId}`) &&
          !existingBillingSet.has(`${r.groupId}:${r.studentId}:${r.yearMonth}`)
        ) {
          priorOpenRecordsToFreezeCount += 1;
        }
      }
    }

    const affectedGroups = Array.from(byGroup.values()).sort(
      (a, b) => b.affectedStudentsCount - a.affectedStudentsCount || a.groupCode.localeCompare(b.groupCode),
    );

    return {
      currentYearMonth,
      alreadySynced: false,
      mismatchedGroupsCount: affectedGroups.length,
      mismatchedEnrollmentsCount: mismatchedRows.length,
      priorOpenRecordsToFreezeCount,
      affectedGroups,
      mismatchedSplitGroupsCount: splitAudit.mismatchedSplitGroupsCount,
      mismatchedSplitReceiptsCount: splitAudit.mismatchedSplitReceiptsCount,
      affectedSplitGroups: splitAudit.affectedSplitGroups,
    };
  }

  async runRepair(actor: AuthenticatedUser): Promise<GroupPricingRepairRunResponse> {
    const preview = await this.previewRepair();
    if (preview.alreadySynced) {
      return {
        alreadySynced: true,
        currentYearMonth: preview.currentYearMonth,
        backupFileName: null,
        updatedGroupsCount: 0,
        updatedEnrollmentsCount: 0,
        preservedPriorRecordsCount: 0,
        updatedSplitGroupsCount: 0,
        updatedSplitReceiptsCount: 0,
        skippedSplitGroups: [],
        recalculatedMonths: [],
        message: 'جميع أسعار اشتراكات المجموعات وتقسيمات الإيصالات متطابقة بالفعل ولا تحتاج إلى تصحيح.',
      };
    }

    this.logger.warn(
      `Starting group pricing & receipt split sync requested by [${actor.id}] (${preview.mismatchedEnrollmentsCount} enrollments in ${preview.mismatchedGroupsCount} groups, ${preview.mismatchedSplitReceiptsCount} receipts in ${preview.mismatchedSplitGroupsCount} groups)...`,
    );

    // Mandatory pre-repair full database backup before mutating any production rows
    const backup = await this.backupsService.createBackup('MANUAL', actor);
    const currentYearMonth = preview.currentYearMonth;

    const txSummary =
      preview.mismatchedEnrollmentsCount > 0
        ? await this.db.transaction(async (tx) => {
            const rows = await this.fetchMismatchedActiveEnrollments(tx);
            if (rows.length === 0) {
              return {
                updatedGroupsCount: 0,
                updatedEnrollmentsCount: 0,
                preservedPriorRecordsCount: 0,
                openMonthsToRecalc: [] as string[],
              };
            }

            const byGroup = new Map<
              string,
              {
                enrollmentIds: string[];
                studentIds: string[];
                monthlyPrice: string;
                sessionsCount: number;
                sessionPrice: string;
              }
            >();

            for (const row of rows) {
              const entry = byGroup.get(row.groupId);
              if (!entry) {
                byGroup.set(row.groupId, {
                  enrollmentIds: [row.enrollmentId],
                  studentIds: [row.studentId],
                  monthlyPrice: row.groupMonthlyPrice,
                  sessionsCount: row.groupSessionsCount,
                  sessionPrice: row.groupCalculatedSessionPrice,
                });
              } else {
                entry.enrollmentIds.push(row.enrollmentId);
                entry.studentIds.push(row.studentId);
              }
            }

            let preservedPriorRecordsCount = 0;
            const now = new Date();

            for (const [groupId, payload] of byGroup) {
              preservedPriorRecordsCount += await preservePriorPaidMonthsInTx(tx, {
                groupId,
                studentIds: payload.studentIds,
                beforeYearMonth: currentYearMonth,
                actorUserId: actor.id,
                notes: 'تثبيت مستحق الشهر السابق تلقائياً قبل مزامنة أسعار المجموعات التاريخية',
              });

              await tx
                .update(enrollments)
                .set({
                  agreedMonthlyPrice: payload.monthlyPrice,
                  agreedSessionsCount: payload.sessionsCount,
                  agreedSessionPrice: payload.sessionPrice,
                  hasCustomPricing: false,
                  updatedAt: now,
                })
                .where(inArray(enrollments.id, payload.enrollmentIds));
            }

            const openMonthRows = await tx
              .selectDistinct({ yearMonth: studentMonthlyRecords.yearMonth })
              .from(studentMonthlyRecords)
              .where(
                and(
                  inArray(studentMonthlyRecords.groupId, Array.from(byGroup.keys())),
                  gte(studentMonthlyRecords.yearMonth, currentYearMonth),
                  eq(studentMonthlyRecords.isClosed, false),
                ),
              );

            const monthSet = new Set<string>([currentYearMonth]);
            for (const m of openMonthRows) {
              if (m.yearMonth) monthSet.add(m.yearMonth);
            }

            return {
              updatedGroupsCount: byGroup.size,
              updatedEnrollmentsCount: rows.length,
              preservedPriorRecordsCount,
              openMonthsToRecalc: Array.from(monthSet).sort(),
            };
          })
        : {
            updatedGroupsCount: 0,
            updatedEnrollmentsCount: 0,
            preservedPriorRecordsCount: 0,
            openMonthsToRecalc: [] as string[],
          };

    let updatedSplitGroupsCount = 0;
    let updatedSplitReceiptsCount = 0;
    const skippedSplitGroups: SkippedSplitGroupItem[] = [];

    for (const grp of preview.affectedSplitGroups) {
      try {
        const resyncResult = await this.db.transaction((tx) =>
          resyncOpenMonthPaymentSplitsInTx(tx, {
            groupId: grp.groupId,
            yearMonth: currentYearMonth,
            primaryTeacherId: grp.primaryTeacherId,
            monthlyPrice: grp.monthlyPrice,
            policy: {
              revenueSplitMethod: grp.revenueSplitMethod,
              teacherSharePerStudent: grp.teacherSharePerStudent,
              centerSharePerStudent: grp.centerSharePerStudent,
              teacherPercentage: grp.teacherPercentage,
            },
          }),
        );
        if (resyncResult.updatedAllocationsCount > 0) {
          updatedSplitGroupsCount += 1;
          updatedSplitReceiptsCount += resyncResult.updatedAllocationsCount;
        }
      } catch (err) {
        if (err instanceof ConflictException) {
          skippedSplitGroups.push({
            groupId: grp.groupId,
            groupCode: grp.groupCode,
            groupName: grp.groupName,
            reason: err.message,
          });
        } else {
          throw err;
        }
      }
    }

    const monthsToRecalcSet = new Set<string>(txSummary.openMonthsToRecalc);
    if (updatedSplitReceiptsCount > 0) {
      monthsToRecalcSet.add(currentYearMonth);
    }
    const openMonthsToRecalc = Array.from(monthsToRecalcSet).sort();

    for (const ym of openMonthsToRecalc) {
      await this.settlementService.recalculateMonth(ym);
    }

    try {
      await this.cache.invalidatePrefix('');
    } catch {}

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'SYNC_HISTORICAL_GROUP_PRICES',
      entityType: 'GROUP',
      entityId: 'maintenance-group-pricing-sync',
      afterData: {
        currentYearMonth,
        backupFileName: backup.fileName,
        updatedGroupsCount: txSummary.updatedGroupsCount,
        updatedEnrollmentsCount: txSummary.updatedEnrollmentsCount,
        preservedPriorRecordsCount: txSummary.preservedPriorRecordsCount,
        updatedSplitGroupsCount,
        updatedSplitReceiptsCount,
        skippedSplitGroups,
        recalculatedMonths: openMonthsToRecalc,
      },
    });

    this.logger.log(
      `Group pricing & split sync complete: ${txSummary.updatedEnrollmentsCount} enrollments (${txSummary.updatedGroupsCount} groups), ${updatedSplitReceiptsCount} receipt splits (${updatedSplitGroupsCount} groups), skipped ${skippedSplitGroups.length}.`,
    );

    const summaryParts: string[] = [];
    if (txSummary.updatedEnrollmentsCount > 0) {
      summaryParts.push(
        `مزامنة ${txSummary.updatedEnrollmentsCount} اشتراك في ${txSummary.updatedGroupsCount} مجموعة`,
      );
    }
    if (updatedSplitReceiptsCount > 0) {
      summaryParts.push(
        `تصحيح تقسيمة ${updatedSplitReceiptsCount} إيصال في ${updatedSplitGroupsCount} مجموعة وتحديث حسابات المدرسين والسنتر`,
      );
    }
    const baseMsg =
      summaryParts.length > 0
        ? `تمت ${summaryParts.join(' و')} بنجاح مع حفظ نسخة أمان (${backup.fileName}).`
        : skippedSplitGroups.length > 0
          ? `تم تخطي ${skippedSplitGroups.length} مجموعة بسبب صرف مستحقات المدرس بالفعل (راجع التفاصيل).`
          : 'جميع الأسعار وتقسيمات الإيصالات متطابقة بالفعل.';

    return {
      alreadySynced: false,
      currentYearMonth,
      backupFileName: backup.fileName,
      updatedGroupsCount: txSummary.updatedGroupsCount,
      updatedEnrollmentsCount: txSummary.updatedEnrollmentsCount,
      preservedPriorRecordsCount: txSummary.preservedPriorRecordsCount,
      updatedSplitGroupsCount,
      updatedSplitReceiptsCount,
      skippedSplitGroups,
      recalculatedMonths: openMonthsToRecalc,
      message: baseMsg,
    };
  }
}
