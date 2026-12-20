import 'reflect-metadata';
import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../app.module';
import { CacheService } from '../../common/cache/cache.module';
import { DRIZZLE_DB, PG_POOL } from '../../database/database.module';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { BaileysWorkerHostService } from './providers/baileys-worker-host.service';
import { WhatsappAntiBanService } from './whatsapp-antiban.service';
import { WhatsappAutoHooksService } from './whatsapp-auto-hooks.service';
import { WhatsappConnectionController } from './whatsapp-connection.controller';
import { WhatsappMessagesController } from './whatsapp-messages.controller';
import { WhatsappMessagesRepository } from './whatsapp-messages.repository';
import { WhatsappQueueService } from './whatsapp-queue.service';
import { WhatsappQueueWorker } from './whatsapp-queue.worker';
import { WhatsappRecipientsRepository } from './whatsapp-recipients.repository';
import { WhatsappSettingsController } from './whatsapp-settings.controller';
import { WhatsappSettingsService } from './whatsapp-settings.service';
import { WhatsappTemplatesService } from './whatsapp-templates.service';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappModule } from './whatsapp.module';

function createStubDb() {
  const chain: Record<string, any> = {};
  for (const method of [
    'select',
    'from',
    'where',
    'limit',
    'offset',
    'orderBy',
    'groupBy',
    'innerJoin',
    'insert',
    'values',
    'update',
    'set',
    'delete',
    'onConflictDoNothing',
    'onConflictDoUpdate',
  ]) {
    chain[method] = vi.fn(() => chain);
  }
  chain.returning = vi.fn().mockResolvedValue([]);
  chain.execute = vi.fn().mockResolvedValue({ rows: [] });
  return chain;
}

describe('WhatsappModule DI wiring', () => {
  it('compiles WhatsappModule and resolves all providers and controllers cleanly', async () => {
    @Global()
    @Module({
      providers: [
        { provide: DRIZZLE_DB, useValue: createStubDb() },
        {
          provide: CacheService,
          useValue: {
            get: vi.fn().mockResolvedValue(null),
            set: vi.fn().mockResolvedValue(undefined),
            del: vi.fn().mockResolvedValue(undefined),
            invalidatePrefix: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
      exports: [DRIZZLE_DB, CacheService],
    })
    class MockGlobalInfraModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [MockGlobalInfraModule, WhatsappModule],
    })
      .overrideProvider(AuditLogsService)
      .useValue({ record: vi.fn().mockResolvedValue(undefined) })
      .compile();

    try {
      expect(moduleRef.get(BaileysWorkerHostService)).toBeInstanceOf(BaileysWorkerHostService);
      expect(moduleRef.get(WhatsappQueueWorker)).toBeInstanceOf(WhatsappQueueWorker);
      expect(moduleRef.get(WhatsappQueueService)).toBeInstanceOf(WhatsappQueueService);
      expect(moduleRef.get(WhatsappAutoHooksService)).toBeInstanceOf(WhatsappAutoHooksService);
      expect(moduleRef.get(WhatsappSettingsService)).toBeInstanceOf(WhatsappSettingsService);
      expect(moduleRef.get(WhatsappAntiBanService)).toBeInstanceOf(WhatsappAntiBanService);
      expect(moduleRef.get(WhatsappTemplatesService)).toBeInstanceOf(WhatsappTemplatesService);
      expect(moduleRef.get(WhatsappMessagesRepository)).toBeInstanceOf(
        WhatsappMessagesRepository,
      );
      expect(moduleRef.get(WhatsappRecipientsRepository)).toBeInstanceOf(
        WhatsappRecipientsRepository,
      );

      expect(moduleRef.get(WhatsappController)).toBeInstanceOf(WhatsappController);
      expect(moduleRef.get(WhatsappSettingsController)).toBeInstanceOf(
        WhatsappSettingsController,
      );
      expect(moduleRef.get(WhatsappConnectionController)).toBeInstanceOf(
        WhatsappConnectionController,
      );
      expect(moduleRef.get(WhatsappMessagesController)).toBeInstanceOf(
        WhatsappMessagesController,
      );
    } finally {
      await moduleRef.close();
    }
  });

  it('compiles full AppModule DI graph without unresolved dependencies', async () => {
    const prevEnv = {
      DATABASE_URL: process.env.DATABASE_URL,
      JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
      JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET,
      REDIS_URL: process.env.REDIS_URL,
    };
    process.env.DATABASE_URL = 'postgresql://user:pass@127.0.0.1:5432/test_db';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';
    process.env.REDIS_URL = '';

    let moduleRef: Awaited<ReturnType<typeof Test.createTestingModule>> extends infer B
      ? B extends { compile(): Promise<infer M> }
        ? M | undefined
        : never
      : never;

    try {
      moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(PG_POOL)
        .useValue({ end: vi.fn().mockResolvedValue(undefined) })
        .overrideProvider(DRIZZLE_DB)
        .useValue(createStubDb())
        .compile();

      expect(moduleRef.get(BaileysWorkerHostService)).toBeInstanceOf(BaileysWorkerHostService);
      expect(moduleRef.get(WhatsappAutoHooksService)).toBeInstanceOf(WhatsappAutoHooksService);
    } finally {
      if (moduleRef) {
        await moduleRef.close();
      }
      for (const [key, val] of Object.entries(prevEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    }
  });
});
