import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { PERMISSIONS } from '@edu-center/shared';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import {
  ActivateGroupMonthDto,
  BulkActivateGroupsMonthDto,
  DeactivateGroupMonthDto,
  OverrideAssistantMonthDueDto,
  OverrideStudentMonthDueDto,
  StopStudentMonthsDto,
} from './dto/month-billings.dto';
import {
  AssistantRecordsQueryDto,
  StudentRecordsQueryDto,
  TeacherRecordsQueryDto,
  YearMonthBodyDto,
  YearMonthQueryDto,
} from './dto/settlement.dto';
import { MonthBillingsService } from './month-billings.service';
import { MonthlySettlementService } from './monthly-settlement.service';

@Controller('finance')
export class FinanceSettlementController {
  constructor(
    private readonly monthlySettlementService: MonthlySettlementService,
    private readonly monthBillingsService: MonthBillingsService,
  ) {}

  @Get('lookups')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_PAYOUTS,
    PERMISSIONS.FINANCE_EXPENSES,
  )
  async getLookups(@CurrentUser() actor: AuthenticatedUser) {
    return this.monthlySettlementService.getLookups(actor);
  }

  @Get('month-summary')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_PAYOUTS,
    PERMISSIONS.FINANCE_EXPENSES,
  )
  async getMonthSummary(
    @Query() query: YearMonthQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthlySettlementService.getMonthSummary(query.yearMonth, actor);
  }

  @Post('recalculate-month')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_PAYOUTS,
    PERMISSIONS.FINANCE_CLOSE_MONTH,
  )
  async recalculateMonth(
    @Body() dto: YearMonthBodyDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthlySettlementService.recalculateMonth(dto.yearMonth, actor);
  }

  @Post('close-month')
  @RequirePermissions(PERMISSIONS.FINANCE_CLOSE_MONTH)
  async closeMonth(
    @Body() dto: YearMonthBodyDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthlySettlementService.closeMonth(dto.yearMonth, actor);
  }

  @Get('student-records')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_COLLECT_PAYMENT)
  async listStudentRecords(@Query() query: StudentRecordsQueryDto) {
    return this.monthlySettlementService.listStudentRecords(query);
  }

  @Get('teacher-records')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_PAYOUTS)
  async listTeacherRecords(@Query() query: TeacherRecordsQueryDto) {
    return this.monthlySettlementService.listTeacherRecords(query);
  }

  @Get('teacher-group-records')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_PAYOUTS)
  async listTeacherGroupRecords(@Query() query: TeacherRecordsQueryDto) {
    return this.monthlySettlementService.listTeacherGroupRecords(query);
  }

  @Get('assistant-records')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_PAYOUTS)
  async listAssistantRecords(@Query() query: AssistantRecordsQueryDto) {
    return this.monthlySettlementService.listAssistantRecords(query);
  }

  @Post('groups/bulk-month-billings')
  @RequireAnyPermissions(
    PERMISSIONS.ENROLLMENTS_MANAGE,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_VIEW,
  )
  async bulkActivateGroupsMonth(
    @Body() dto: BulkActivateGroupsMonthDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthBillingsService.bulkActivateGroupsMonth(dto, actor);
  }

  @Post('groups/:groupId/month-billings')
  @RequireAnyPermissions(
    PERMISSIONS.ENROLLMENTS_MANAGE,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_VIEW,
  )
  async activateGroupMonth(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: ActivateGroupMonthDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthBillingsService.activateGroupMonth(groupId, dto, actor);
  }

  @Delete('groups/:groupId/month-billings')
  @RequireAnyPermissions(
    PERMISSIONS.ENROLLMENTS_MANAGE,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_VIEW,
  )
  async deactivateGroupMonth(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query() query: DeactivateGroupMonthDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthBillingsService.deactivateGroupMonth(groupId, query, actor);
  }

  @Post('groups/:groupId/stop-months')
  @RequireAnyPermissions(
    PERMISSIONS.ENROLLMENTS_MANAGE,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_VIEW,
  )
  async stopStudentMonths(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: StopStudentMonthsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthBillingsService.stopStudentMonths(groupId, dto, actor);
  }

  @Patch('student-month-due')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_VIEW,
  )
  async overrideStudentMonthDue(
    @Body() dto: OverrideStudentMonthDueDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthBillingsService.overrideStudentMonthDue(dto, actor);
  }

  @Patch('assistant-month-due')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_PAYOUTS,
    PERMISSIONS.FINANCE_VIEW,
  )
  async overrideAssistantMonthDue(
    @Body() dto: OverrideAssistantMonthDueDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.monthBillingsService.overrideAssistantMonthDue(dto, actor);
  }
}
