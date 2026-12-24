import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { PERMISSIONS, StudentStatus, SystemRole } from '@edu-center/shared';
import { CacheService } from '../../common/cache/cache.module';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { MonthlySettlementService } from '../finance/monthly-settlement.service';
import {
  BulkUnenrolledActionDto,
  UnenrolledStudentsScanQueryDto,
} from './dto/unenrolled-students.dto';
import { StudentsRepository } from './students.repository';
import {
  StudentsUnenrolledRepository,
  UnenrolledStudentScanItem,
} from './students-unenrolled.repository';

export interface UnenrolledStudentsScanResponse {
  summary: {
    totalCount: number;
    neverEnrolledCount: number;
    formerStudentsCount: number;
    withOutstandingDuesCount: number;
    withPaymentsHistoryCount: number;
  };
  students: UnenrolledStudentScanItem[];
}

export interface BulkUnenrolledActionResult {
  action: 'SUSPEND' | 'ARCHIVE' | 'DELETE';
  requestedCount: number;
  processedCount: number;
  skippedCount: number;
  skippedStudents: Array<{
    id: string;
    studentCode: string;
    fullName: string;
    reason: string;
  }>;
  message: string;
}

@Injectable()
export class StudentsUnenrolledService {
  constructor(
    private readonly unenrolledRepo: StudentsUnenrolledRepository,
    private readonly studentsRepo: StudentsRepository,
    private readonly audit: AuditLogsService,
    @Optional() private readonly cache?: CacheService,
    @Optional() private readonly settlementService?: MonthlySettlementService,
  ) {}

  async scan(query: UnenrolledStudentsScanQueryDto): Promise<UnenrolledStudentsScanResponse> {
    const allRows = await this.unenrolledRepo.scanUnenrolledStudents(query);

    let neverEnrolledCount = 0;
    let formerStudentsCount = 0;
    let withOutstandingDuesCount = 0;
    let withPaymentsHistoryCount = 0;

    for (const row of allRows) {
      if (row.category === 'NEVER_ENROLLED') neverEnrolledCount += 1;
      else formerStudentsCount += 1;
      if (row.totalRemainingDues > 0.009) withOutstandingDuesCount += 1;
      if (row.paymentsCount > 0) withPaymentsHistoryCount += 1;
    }

    const filteredRows =
      query.category && query.category !== 'ALL'
        ? allRows.filter((row) => row.category === query.category)
        : allRows;

    return {
      summary: {
        totalCount: allRows.length,
        neverEnrolledCount,
        formerStudentsCount,
        withOutstandingDuesCount,
        withPaymentsHistoryCount,
      },
      students: filteredRows,
    };
  }

  async executeBulkAction(
    dto: BulkUnenrolledActionDto,
    actor: AuthenticatedUser,
  ): Promise<BulkUnenrolledActionResult> {
    const uniqueIds = Array.from(new Set(dto.studentIds));
    if (uniqueIds.length === 0) {
      throw new BadRequestException('يرجى تحديد طالب واحد على الأقل');
    }

    const isOwner = actor.roleCode === SystemRole.OWNER;
    const perms = actor.permissions ?? [];
    const canArchiveOrDelete = isOwner || perms.includes(PERMISSIONS.STUDENTS_ARCHIVE);
    const canSuspend = canArchiveOrDelete || perms.includes(PERMISSIONS.STUDENTS_UPDATE);

    if (dto.action === 'SUSPEND' && !canSuspend) {
      throw new ForbiddenException('ليس لديك صلاحية إيقاف ملفات الطلاب');
    }
    if ((dto.action === 'ARCHIVE' || dto.action === 'DELETE') && !canArchiveOrDelete) {
      throw new ForbiddenException('ليس لديك صلاحية حذف أو أرشفة ملفات الطلاب');
    }

    const inspected = await this.unenrolledRepo.inspectStudentsForBulkAction(uniqueIds);
    const skippedStudents: BulkUnenrolledActionResult['skippedStudents'] = [];
    const eligibleStudents: typeof inspected = [];

    for (const st of inspected) {
      if (st.activeEnrollmentsCount > 0) {
        skippedStudents.push({
          id: st.id,
          studentCode: st.studentCode,
          fullName: st.fullName,
          reason: 'الطالب لديه اشتراك نشط في مجموعة حالياً ولا يمكن تنفيذ الإجراء عليه من هذه القائمة',
        });
        continue;
      }

      if (dto.action === 'DELETE') {
        if (st.hasClosedMonthFinancials) {
          skippedStudents.push({
            id: st.id,
            studentCode: st.studentCode,
            fullName: st.fullName,
            reason:
              'للطالب سجل مالي في شهر مغلق — يُرجى استخدام «إيقاف» أو «أرشفة» بدلاً من الحذف النهائي لحماية حسابات الشهور المغلقة',
          });
          continue;
        }
        if (st.totalRemainingDues > 0.009 && !dto.waiveDues) {
          skippedStudents.push({
            id: st.id,
            studentCode: st.studentCode,
            fullName: st.fullName,
            reason: `عليه متأخرات بقيمة ${st.totalRemainingDues} ج.م — فعّل خيار التغاضي عن المتأخرات أو اختر «إيقاف»`,
          });
          continue;
        }
      }

      eligibleStudents.push(st);
    }

    let processedCount = 0;

    if (dto.action === 'SUSPEND' || dto.action === 'ARCHIVE') {
      const targetStatus =
        dto.action === 'SUSPEND' ? StudentStatus.SUSPENDED : StudentStatus.ARCHIVED;
      const eligibleIds = eligibleStudents.map((s) => s.id);
      processedCount = await this.unenrolledRepo.bulkUpdateStatus(eligibleIds, targetStatus);

      if (processedCount > 0) {
        await this.audit.record({
          actorUserId: actor.id,
          actorName: actor.fullName,
          action:
            dto.action === 'SUSPEND'
              ? 'BULK_SUSPEND_UNENROLLED_STUDENTS'
              : 'BULK_ARCHIVE_UNENROLLED_STUDENTS',
          entityType: 'STUDENT',
          entityId: 'bulk-unenrolled',
          afterData: {
            targetStatus,
            processedCount,
            studentCodes: eligibleStudents.map((s) => s.studentCode),
          },
        });
        await this.cache?.invalidateRosterViews();
        try {
          await this.cache?.invalidatePrefix('dashboard:summary:');
        } catch {}
      }
    } else {
      const affectedMonths = new Set<string>();
      const deletedCodes: string[] = [];

      for (const st of eligibleStudents) {
        const res = await this.studentsRepo.hardDeleteStudentTx(st.id);
        if (res.deleted) {
          processedCount += 1;
          deletedCodes.push(st.studentCode);
          for (const ym of res.affectedYearMonths) {
            affectedMonths.add(ym);
          }
        }
      }

      if (processedCount > 0) {
        await this.audit.record({
          actorUserId: actor.id,
          actorName: actor.fullName,
          action: 'BULK_DELETE_UNENROLLED_STUDENTS',
          entityType: 'STUDENT',
          entityId: 'bulk-unenrolled',
          beforeData: {
            processedCount,
            waiveDues: Boolean(dto.waiveDues),
            studentCodes: deletedCodes,
          },
        });

        if (this.settlementService && affectedMonths.size > 0) {
          for (const ym of Array.from(affectedMonths).sort()) {
            try {
              const isClosed = this.settlementService.isMonthClosed
                ? await this.settlementService.isMonthClosed(ym)
                : false;
              if (!isClosed) {
                await this.settlementService.recalculateMonth(ym);
              }
            } catch {
              // Skip any closed/locked historical month cleanly
            }
          }
        }

        await this.cache?.invalidateRosterViews();
        try {
          await Promise.all([
            this.cache?.invalidatePrefix('dashboard:summary:'),
            this.cache?.invalidatePrefix('reports:'),
            this.cache?.invalidatePrefix('finance:auto-synced:'),
          ]);
        } catch {}
      }
    }

    const actionLabel =
      dto.action === 'SUSPEND'
        ? 'إيقاف'
        : dto.action === 'ARCHIVE'
          ? 'أرشفة'
          : 'حذف';

    const message =
      processedCount > 0 && skippedStudents.length === 0
        ? `تم ${actionLabel} ${processedCount} طالب بنجاح.`
        : processedCount > 0 && skippedStudents.length > 0
          ? `تم ${actionLabel} ${processedCount} طالب بنجاح، وتم تخطي ${skippedStudents.length} طالب (راجع التفاصيل).`
          : `لم يتم تنفيذ الإجراء على أي طالب — تم تخطي ${skippedStudents.length} طالب لأسباب حماية البيانات.`;

    return {
      action: dto.action,
      requestedCount: uniqueIds.length,
      processedCount,
      skippedCount: skippedStudents.length,
      skippedStudents,
      message,
    };
  }
}
