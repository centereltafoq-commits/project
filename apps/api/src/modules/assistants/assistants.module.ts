import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { AssistantsRepository } from './assistants.repository';
import { AssistantsProfileRepository } from './assistants-profile.repository';
import { AssistantsService } from './assistants.service';
import { AssistantsController } from './assistants.controller';

@Module({
  imports: [FinanceModule],
  controllers: [AssistantsController],
  providers: [AssistantsRepository, AssistantsProfileRepository, AssistantsService],
  exports: [AssistantsService, AssistantsRepository],
})
export class AssistantsModule {}
