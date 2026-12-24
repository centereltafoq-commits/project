import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { StudentsRepository } from './students.repository';
import { StudentsProfileRepository } from './students-profile.repository';
import { StudentsUnenrolledRepository } from './students-unenrolled.repository';
import { StudentsUnenrolledService } from './students-unenrolled.service';
import { StudentsService } from './students.service';
import { StudentsExcelService } from './students-excel.service';
import { StudentsController } from './students.controller';

@Module({
  imports: [FinanceModule],
  controllers: [StudentsController],
  providers: [
    StudentsRepository,
    StudentsProfileRepository,
    StudentsUnenrolledRepository,
    StudentsUnenrolledService,
    StudentsService,
    StudentsExcelService,
  ],
  exports: [StudentsService, StudentsRepository, StudentsUnenrolledService],
})
export class StudentsModule {}
