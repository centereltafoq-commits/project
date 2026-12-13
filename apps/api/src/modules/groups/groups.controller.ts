import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { PERMISSIONS } from '@edu-center/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import type { UploadedMulterFile } from '../../common/types/multer.types';
import {
  CheckGroupSlotsConcurrencyDto,
  CreateGroupDto,
  GroupQueryDto,
  UpdateGroupDto,
} from './dto/group.dto';
import {
  GroupExcelCommitDto,
  GroupExcelImportOptionsDto,
  GroupExportQueryDto,
} from './dto/group-excel.dto';
import {
  BulkCreateEnrollmentsDto,
  CreateEnrollmentDto,
  EnrollmentQueryDto,
  TransferEnrollmentDto,
  UpdateEnrollmentDto,
} from './dto/enrollment.dto';
import {
  EnrollmentExcelCommitDto,
  EnrollmentExcelImportOptionsDto,
  EnrollmentExportQueryDto,
} from './dto/enrollment-excel.dto';
import { GroupsService } from './groups.service';
import { GroupsExcelService } from './groups-excel.service';
import { GroupEnrollmentsExcelService } from './group-enrollments-excel.service';
import { EnrollmentsService } from './enrollments.service';
import { UpsertGroupMonthlyPricingDto } from './dto/group-monthly-pricing.dto';
import { GroupMonthlyPricingService } from './group-monthly-pricing.service';

@Controller('groups')
export class GroupsController {
  constructor(
    private readonly groupsService: GroupsService,
    private readonly groupsExcelService: GroupsExcelService,
    private readonly groupEnrollmentsExcelService: GroupEnrollmentsExcelService,
    private readonly enrollmentsService: EnrollmentsService,
    private readonly groupMonthlyPricingService: GroupMonthlyPricingService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.GROUPS_VIEW)
  async list(
    @Query() query: GroupQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupsService.list(query, actor);
  }

  @Get('lookups')
  @RequireAnyPermissions(
    PERMISSIONS.GROUPS_VIEW,
    PERMISSIONS.GROUPS_MANAGE,
    PERMISSIONS.ENROLLMENTS_MANAGE,
  )
  async getLookups(@CurrentUser() actor: AuthenticatedUser) {
    return this.groupsService.getLookups(actor);
  }

  @Post('check-slot-conflicts')
  @RequireAnyPermissions(
    PERMISSIONS.GROUPS_MANAGE,
    PERMISSIONS.GROUPS_VIEW,
    PERMISSIONS.CLASSROOMS_MANAGE,
  )
  async checkSlotConcurrency(@Body() dto: CheckGroupSlotsConcurrencyDto) {
    return this.groupsService.checkSlotConcurrency(dto.slots, dto.excludeGroupId);
  }

  @Get('import/template')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  async downloadImportTemplate(@Res() res: Response) {
    const buffer = await this.groupsExcelService.generateTemplate();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="groups-import-template.xlsx"');
    res.send(buffer);
  }

  @Post('import/preview')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async previewImport(
    @UploadedFile() file: UploadedMulterFile,
    @Body() dto: GroupExcelImportOptionsDto,
  ) {
    return this.groupsExcelService.previewImport(file, dto.duplicateStrategy);
  }

  @Post('import/commit')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async commitImport(
    @UploadedFile() file: UploadedMulterFile,
    @Body() dto: GroupExcelCommitDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupsExcelService.commitImport(file, dto, actor);
  }

  @Get('export')
  @RequirePermissions(PERMISSIONS.GROUPS_VIEW, PERMISSIONS.REPORTS_EXPORT)
  async exportExcel(
    @Query() query: GroupExportQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.groupsExcelService.exportExcel(query, actor);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Patch('enrollments/:enrollmentId')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_MANAGE)
  async updateEnrollment(
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() dto: UpdateEnrollmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.enrollmentsService.updateEnrollment(enrollmentId, dto, actor);
  }

  @Delete('enrollments/:enrollmentId')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_MANAGE)
  async deleteEnrollment(
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.enrollmentsService.deleteEnrollment(enrollmentId, actor);
  }

  @Get(':groupId/enrollments/active-student-ids')
  @RequireAnyPermissions(PERMISSIONS.ENROLLMENTS_VIEW, PERMISSIONS.ENROLLMENTS_MANAGE)
  async getActiveStudentIds(@Param('groupId', ParseUUIDPipe) groupId: string) {
    return this.enrollmentsService.getActiveStudentIds(groupId);
  }

  @Get(':groupId/enrollments/import/template')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_MANAGE)
  async downloadEnrollmentsImportTemplate(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Res() res: Response,
  ) {
    const buffer = await this.groupEnrollmentsExcelService.generateTemplate(groupId);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="group-enrollments-import-template.xlsx"',
    );
    res.send(buffer);
  }

  @Post(':groupId/enrollments/import/preview')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_MANAGE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async previewEnrollmentsImport(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @UploadedFile() file: UploadedMulterFile,
    @Body() dto: EnrollmentExcelImportOptionsDto,
  ) {
    return this.groupEnrollmentsExcelService.previewImport(groupId, file, dto);
  }

  @Post(':groupId/enrollments/import/commit')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_MANAGE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async commitEnrollmentsImport(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @UploadedFile() file: UploadedMulterFile,
    @Body() dto: EnrollmentExcelCommitDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupEnrollmentsExcelService.commitImport(groupId, file, dto, actor);
  }

  @Get(':groupId/enrollments/export')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_VIEW, PERMISSIONS.REPORTS_EXPORT)
  async exportEnrollmentsExcel(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query() query: EnrollmentExportQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.groupEnrollmentsExcelService.exportExcel(
      groupId,
      query,
      actor,
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post(':groupId/enrollments/bulk')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_MANAGE)
  async bulkSubscribeStudents(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: BulkCreateEnrollmentsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.enrollmentsService.bulkSubscribeStudents(groupId, dto, actor);
  }

  @Get(':groupId/enrollments')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_VIEW)
  async listEnrollments(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query() query: EnrollmentQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.enrollmentsService.listEnrollments(groupId, query, actor);
  }

  @Post(':groupId/enrollments')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_MANAGE)
  async subscribeStudent(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: CreateEnrollmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.enrollmentsService.subscribeStudent(groupId, dto, actor);
  }

  @Post(':groupId/enrollments/:enrollmentId/transfer')
  @RequirePermissions(PERMISSIONS.ENROLLMENTS_MANAGE)
  async transferEnrollment(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() dto: TransferEnrollmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.enrollmentsService.transferEnrollment(groupId, enrollmentId, dto, actor);
  }

  @Get(':id/delete-check')
  @RequirePermissions(PERMISSIONS.GROUPS_DELETE)
  async getDeleteCheck(@Param('id', ParseUUIDPipe) id: string) {
    return this.groupsService.getDeleteCheck(id);
  }

  @Post(':id/cancel')
  @RequirePermissions(PERMISSIONS.GROUPS_DELETE)
  async cancelGroup(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupsService.cancelGroup(id, actor);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.GROUPS_DELETE)
  async deleteGroup(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupsService.deleteGroup(id, actor);
  }

  @Get(':id/monthly-pricing')
  @RequireAnyPermissions(
    PERMISSIONS.GROUPS_VIEW,
    PERMISSIONS.GROUPS_MANAGE,
    PERMISSIONS.FINANCE_VIEW,
  )
  async getMonthlyPricing(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('year') year?: string,
  ) {
    return this.groupMonthlyPricingService.getYearSchedule(id, year);
  }

  @Put(':id/monthly-pricing/:yearMonth')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  async upsertMonthlyPricing(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('yearMonth') yearMonth: string,
    @Body() dto: UpsertGroupMonthlyPricingDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupMonthlyPricingService.upsertMonthPricing(id, yearMonth, dto, actor);
  }

  @Delete(':id/monthly-pricing/:yearMonth')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  async deleteMonthlyPricing(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('yearMonth') yearMonth: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupMonthlyPricingService.deleteMonthPricing(id, yearMonth, actor);
  }

  @Get(':id/sessions-summary')
  @RequirePermissions(PERMISSIONS.GROUPS_VIEW)
  async getSessionsSummary(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('yearMonth') yearMonth?: string,
  ) {
    return this.groupsService.getSessionsSummary(id, yearMonth);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.GROUPS_VIEW)
  async getById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupsService.getById(id, actor);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  async create(@Body() dto: CreateGroupDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.groupsService.create(dto, actor);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.groupsService.update(id, dto, actor);
  }
}
