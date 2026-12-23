import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { PERMISSIONS } from '@edu-center/shared';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { DailyLedgerQueryDto } from './dto/daily-ledger.dto';
import {
  CreateExpenseDto,
  ExpensesQueryDto,
  UpdateExpenseDto,                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   
} from './dto/expenses.dto';
import {
  AssistantPayoutsQueryDto,
  BatchGroupPaymentDto,
  CreateAssistantPayoutDto,
  CreatePaymentDto,
  CreateTeacherPayoutDto,
  GroupCollectionQueryDto,
  PaymentsQueryDto,
  ReversePaymentDto,
  TeacherPayoutsQueryDto,
} from './dto/payments-payouts.dto';
import {
  CreateOtherRevenueDto,
  OtherRevenuesQueryDto,
  UpdateOtherRevenueDto,
} from './dto/other-revenues.dto';
import { ExpensesService } from './expenses.service';
import { OtherRevenuesService } from './other-revenues.service';
import { PaymentsService } from './payments.service';
import { PayoutsService } from './payouts.service';
import { DailyLedgerRepository } from './repositories/daily-ledger.repository';

@Controller('finance')
export class FinanceTransactionsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly payoutsService: PayoutsService,
    private readonly expensesService: ExpensesService,
    private readonly otherRevenuesService: OtherRevenuesService,
    private readonly dailyLedgerRepository: DailyLedgerRepository,
  ) {}

  @Get('daily-ledger')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_PAYOUTS,
    PERMISSIONS.FINANCE_EXPENSES,
  )
  async getDailyLedger(
    @Query() query: DailyLedgerQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.dailyLedgerRepository.getDailyLedger(query, actor);
  }

  @Get('payments')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_COLLECT_PAYMENT)
  async listPayments(
    @Query() query: PaymentsQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.paymentsService.list(query, actor);
  }

  @Post('payments')
  @RequirePermissions(PERMISSIONS.FINANCE_COLLECT_PAYMENT)
  async collectPayment(
    @Body() dto: CreatePaymentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.paymentsService.collectPayment(dto, actor);
  }

  @Get('group-collection')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_COLLECT_PAYMENT)
  async getGroupCollection(@Query() query: GroupCollectionQueryDto) {
    return this.paymentsService.getGroupCollection(query);
  }

  @Post('payments/batch-group')
  @RequirePermissions(PERMISSIONS.FINANCE_COLLECT_PAYMENT)
  async collectGroupBatch(
    @Body() dto: BatchGroupPaymentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.paymentsService.collectGroupBatch(dto, actor);
  }

  @Delete('payments/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_COLLECT_PAYMENT)
  async reversePayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReversePaymentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.paymentsService.reversePayment(id, dto?.reason, actor);
  }

  @Get('teacher-payouts')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_PAYOUTS)
  async listTeacherPayouts(@Query() query: TeacherPayoutsQueryDto) {
    return this.payoutsService.listTeacherPayouts(query);
  }

  @Post('teacher-payouts')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYOUTS)
  async recordTeacherPayout(
    @Body() dto: CreateTeacherPayoutDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.payoutsService.recordTeacherPayout(dto, actor);
  }

  @Delete('teacher-payouts/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYOUTS)
  async reverseTeacherPayout(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReversePaymentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.payoutsService.reverseTeacherPayout(id, dto?.reason, actor);
  }

  @Get('assistant-payouts')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_PAYOUTS)
  async listAssistantPayouts(@Query() query: AssistantPayoutsQueryDto) {
    return this.payoutsService.listAssistantPayouts(query);
  }

  @Post('assistant-payouts')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYOUTS)
  async recordAssistantPayout(
    @Body() dto: CreateAssistantPayoutDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.payoutsService.recordAssistantPayout(dto, actor);
  }

  @Delete('assistant-payouts/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYOUTS)
  async reverseAssistantPayout(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReversePaymentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.payoutsService.reverseAssistantPayout(id, dto?.reason, actor);
  }

  @Get('expenses')
  @RequireAnyPermissions(PERMISSIONS.FINANCE_VIEW, PERMISSIONS.FINANCE_EXPENSES)
  async listExpenses(@Query() query: ExpensesQueryDto) {
    return this.expensesService.list(query);
  }

  @Post('expenses')
  @RequirePermissions(PERMISSIONS.FINANCE_EXPENSES)
  async createExpense(
    @Body() dto: CreateExpenseDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.expensesService.create(dto, actor);
  }

  @Patch('expenses/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_EXPENSES)
  async updateExpense(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExpenseDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.expensesService.update(id, dto, actor);
  }

  @Delete('expenses/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_EXPENSES)
  async removeExpense(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.expensesService.remove(id, actor);
  }

  @Get('other-revenues')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_EXPENSES,
  )
  async listOtherRevenues(@Query() query: OtherRevenuesQueryDto) {
    return this.otherRevenuesService.list(query);
  }

  @Post('other-revenues')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_EXPENSES,
  )
  async createOtherRevenue(
    @Body() dto: CreateOtherRevenueDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.otherRevenuesService.create(dto, actor);
  }

  @Patch('other-revenues/:id')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_EXPENSES,
  )
  async updateOtherRevenue(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOtherRevenueDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.otherRevenuesService.update(id, dto, actor);
  }

  @Delete('other-revenues/:id')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_EXPENSES,
  )
  async removeOtherRevenue(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.otherRevenuesService.remove(id, actor);
  }
}
