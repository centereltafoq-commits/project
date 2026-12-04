import { BadRequestException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { PERMISSIONS, SystemRole } from '@edu-center/shared';
import { CacheService } from '../../common/cache/cache.module';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { normalizePagination } from '../../common/utils/pagination.util';
import { MonthlySettlementService } from '../finance/monthly-settlement.service';
import { REPORT_TYPES, ReportQueryDto, ReportType } from './dto/report-query.dto';
import { AcademicReportsRepository } from './repositories/academic-reports.repository';
import { CashflowReportsRepository } from './repositories/cashflow-reports.repository';
import { FinanceStatementsRepository } from './repositories/finance-statements.repository';
import { FinancialSummaryRepository } from './repositories/financial-summary.repository';
import { OperationsReportsRepository } from './repositories/operations-reports.repository';
import { StaffStatementsRepository } from './repositories/staff-statements.repository';
import {
  MAX_EXPORT_ROWS,
  NormalizedReportPagination,
  ReportFilterOptionsResponse,
  ReportPayload,
} from './reports.types';
import { buildUtf8BomCsv } from './utils/csv-exporter.util';
import { REPORT_TITLES_AR } from './utils/report-labels.util';

@Injectable()
export class ReportsService {
  constructor(
    private readonly academicRepo: AcademicReportsRepository,
    private readonly operationsRepo: OperationsReportsRepository,
    private readonly financeStatementsRepo: FinanceStatementsRepository,
    private readonly staffStatementsRepo: StaffStatementsRepository,
    private readonly cashflowRepo: CashflowReportsRepository,
    private readonly financialSummaryRepo: FinancialSummaryRepository,
    private readonly cache: CacheService,
    @Optional() private readonly settlementService?: MonthlySettlementService,
  ) {}

  async getFilterOptions(actor?: AuthenticatedUser): Promise<ReportFilterOptionsResponse> {
    const cacheKey = 'reports:filter-options';
    let result = await this.cache.get<ReportFilterOptionsResponse>(cacheKey);
    if (!result) {
      result = await this.academicRepo.getFilterOptions();
      await this.cache.set(cacheKey, result, 60);
    }

    if (!actor || actor.roleCode === SystemRole.OWNER) {
      return result;
    }

    const perms = actor.permissions ?? [];
    const canSeeCollections =
      perms.includes(PERMISSIONS.FINANCE_VIEW) ||
      perms.includes(PERMISSIONS.FINANCE_COLLECT_PAYMENT);
    const canSeeGroups =
      perms.includes(PERMISSIONS.GROUPS_VIEW) ||
      perms.includes(PERMISSIONS.ATTENDANCE_VIEW) ||
      canSeeCollections ||
      perms.includes(PERMISSIONS.CLASSROOMS_VIEW);
    const canSeeTeachers =
      perms.includes(PERMISSIONS.TEACHERS_VIEW) ||
      perms.includes(PERMISSIONS.FINANCE_VIEW) ||
      perms.includes(PERMISSIONS.ATTENDANCE_VIEW);
    const canSeeStudents =
      perms.includes(PERMISSIONS.STUDENTS_VIEW) ||
      canSeeCollections ||
      perms.includes(PERMISSIONS.ATTENDANCE_VIEW);

    return {
      groups: canSeeGroups ? result.groups : [],
      teachers: canSeeTeachers ? result.teachers : [],
      students: canSeeStudents ? result.students : [],
    };
  }

  async generateReport(
    rawReportType: string,
    query: ReportQueryDto,
    actor: AuthenticatedUser,
  ): Promise<ReportPayload> {
    const reportType = this.validateReportType(rawReportType);
    this.assertReportAccess(reportType, actor);
    const isExport = query.exportAll === 'true';

    if (
      isExport &&
      actor.roleCode !== SystemRole.OWNER &&
      !actor.permissions.includes(PERMISSIONS.REPORTS_EXPORT)
    ) {
      throw new ForbiddenException('ليس لديك صلاحية تصدير أو طباعة التقارير الكاملة');
    }

    const pg = this.resolvePagination(query, isExport);
    const yearMonth =
      query.yearMonth ||
      (query.date ? query.date.slice(0, 7) : this.getCurrentYearMonth());

    const financialReportsNeedingSync = new Set<ReportType>([
      'student-statement',
      'groups-revenue',
      'teacher-statement',
      'assistant-statement',
      'financial-summary',
    ]);
    if (financialReportsNeedingSync.has(reportType) && this.settlementService?.ensureOpenMonthSynced) {
      await this.settlementService.ensureOpenMonthSynced(yearMonth);
    }

    const baseResult = await this.dispatchReportQuery(reportType, query, yearMonth, pg);

    return {
      reportType,
      titleAr: REPORT_TITLES_AR[reportType],
      yearMonth,
      generatedAt: new Date().toISOString(),
      ...baseResult,
    };
  }

  async exportReportCsv(
    rawReportType: string,
    query: ReportQueryDto,
    actor: AuthenticatedUser,
  ): Promise<{ filename: string; content: string }> {
    const payload = await this.generateReport(
      rawReportType,
      { ...query, exportAll: 'true' },
      actor,
    );
    const csvContent = buildUtf8BomCsv(
      payload.reportType,
      payload.data as Array<Record<string, unknown>>,
    );
    const filename = `${payload.reportType}-${query.date || payload.yearMonth}.csv`;
    return { filename, content: csvContent };
  }

  private validateReportType(raw: string): ReportType {
    if ((REPORT_TYPES as readonly string[]).includes(raw)) {
      return raw as ReportType;
    }
    throw new BadRequestException(`نوع التقرير غير معروف: ${raw}`);
  }

  private assertReportAccess(reportType: ReportType, actor: AuthenticatedUser): void {
    if (actor.roleCode === SystemRole.OWNER) {
      return;
    }

    const permissionMap: Record<ReportType, string[]> = {
      students: [PERMISSIONS.STUDENTS_VIEW],
      attendance: [PERMISSIONS.ATTENDANCE_VIEW],
      'student-statement': [PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_COLLECT_PAYMENT],
      'groups-revenue': [PERMISSIONS.FINANCE_VIEW],
      'teacher-statement': [PERMISSIONS.FINANCE_VIEW],
      'assistant-statement': [PERMISSIONS.FINANCE_VIEW],
      collections: [PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_COLLECT_PAYMENT],
      expenses: [PERMISSIONS.FINANCE_VIEW],
      classrooms: [PERMISSIONS.CLASSROOMS_VIEW],
      'financial-summary': [PERMISSIONS.FINANCE_VIEW],
    };

    const allowedAny = permissionMap[reportType] ?? [];
    if (
      allowedAny.length > 0 &&
      !allowedAny.some((perm) => actor.permissions.includes(perm as any))
    ) {
      throw new ForbiddenException(
        `ليس لديك صلاحية عرض تقرير ${REPORT_TITLES_AR[reportType] || reportType}`,
      );
    }
  }

  private resolvePagination(query: ReportQueryDto, isExport: boolean): NormalizedReportPagination {
    if (isExport) {
      return { page: 1, limit: MAX_EXPORT_ROWS, offset: 0, isExport: true };
    }
    const norm = normalizePagination(query.page, query.limit);
    return { ...norm, isExport: false };
  }

  private getCurrentYearMonth(): string {
    const now = new Date();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${now.getFullYear()}-${m}`;
  }

  private async dispatchReportQuery(
    reportType: ReportType,
    query: ReportQueryDto,
    yearMonth: string,
    pg: NormalizedReportPagination,
  ) {
    switch (reportType) {
      case 'students':
        return this.academicRepo.getStudentsReport(query, pg);
      case 'attendance':
        return this.academicRepo.getAttendanceReport(query, yearMonth, pg);
      case 'student-statement':
        return this.financeStatementsRepo.getStudentStatementReport(query, yearMonth, pg);
      case 'groups-revenue':
        return this.financeStatementsRepo.getGroupsRevenueReport(query, yearMonth, pg);
      case 'teacher-statement':
        return this.staffStatementsRepo.getTeacherStatementReport(query, yearMonth, pg);
      case 'assistant-statement':
        return this.staffStatementsRepo.getAssistantStatementReport(query, yearMonth, pg);
      case 'collections':
        return this.cashflowRepo.getCollectionsReport(query, yearMonth, pg);
      case 'expenses':
        return this.cashflowRepo.getExpensesReport(query, yearMonth, pg);
      case 'classrooms':
        return this.operationsRepo.getClassroomsReport(query, yearMonth, pg);
      case 'financial-summary':
        return this.financialSummaryRepo.getFinancialSummaryReport(
          yearMonth,
          query.date,
        );
    }
  }
}
