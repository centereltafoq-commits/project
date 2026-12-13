import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { FinanceModule } from '../finance/finance.module';
import { GroupsRepository } from './groups.repository';
import { GroupsMutationRepository } from './groups-mutation.repository';
import { EnrollmentsRepository } from './enrollments.repository';
import { GroupMonthlyPricingRepository } from './group-monthly-pricing.repository';
import { GroupMonthlyPricingService } from './group-monthly-pricing.service';
import { GroupsService } from './groups.service';
import { GroupsExcelService } from './groups-excel.service';
import { GroupEnrollmentsExcelService } from './group-enrollments-excel.service';
import { EnrollmentsService } from './enrollments.service';
import { GroupsController } from './groups.controller';

@Module({
  imports: [FinanceModule, AttendanceModule],
  controllers: [GroupsController],
  providers: [
    GroupsRepository,
    GroupsMutationRepository,
    EnrollmentsRepository,
    GroupMonthlyPricingRepository,
    GroupMonthlyPricingService,
    GroupsService,
    GroupsExcelService,
    GroupEnrollmentsExcelService,
    EnrollmentsService,
  ],
  exports: [
    GroupsService,
    GroupsExcelService,
    GroupEnrollmentsExcelService,
    EnrollmentsService,
    GroupsRepository,
    EnrollmentsRepository,
    GroupMonthlyPricingRepository,
    GroupMonthlyPricingService,
  ],
})
export class GroupsModule {}
