import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { TeachersRepository } from './teachers.repository';
import { TeachersProfileRepository } from './teachers-profile.repository';
import { TeachersService } from './teachers.service';
import { TeachersExcelService } from './teachers-excel.service';
import { TeachersController } from './teachers.controller';

@Module({
  imports: [FinanceModule],
  controllers: [TeachersController],
  providers: [TeachersRepository, TeachersProfileRepository, TeachersService, TeachersExcelService],
  exports: [TeachersService, TeachersRepository],
})
export class TeachersModule {}
