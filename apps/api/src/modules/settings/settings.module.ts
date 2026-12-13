import { Module } from '@nestjs/common';
import { BackupsModule } from '../backups/backups.module';
import { FinanceModule } from '../finance/finance.module';
import { GroupPricingRepairController } from './group-pricing-repair.controller';
import { GroupPricingRepairService } from './group-pricing-repair.service';
import { SettingsController } from './settings.controller';
import { SettingsRepository } from './settings.repository';
import { SettingsService } from './settings.service';

@Module({
  imports: [BackupsModule, FinanceModule],
  controllers: [SettingsController, GroupPricingRepairController],
  providers: [SettingsRepository, SettingsService, GroupPricingRepairService],
  exports: [SettingsService],
})
export class SettingsModule {}
