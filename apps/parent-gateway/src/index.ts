import { createGatewayApp } from './app';
import { ensureGatewaySchema } from './db/schema';
import { createTursoClient } from './db/turso.client';
import { purgeExpiredData } from './services/purge.service';
import type { GatewayEnv } from './types/env.types';

const app = createGatewayApp();

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: GatewayEnv, _ctx: ExecutionContext) {
    const db = createTursoClient(env);
    await ensureGatewaySchema(db);
    const result = await purgeExpiredData(db);
    console.log(
      `[ParentGatewayCron] Purged ${result.deletedMessagesCount} expired messages and ${result.deletedDevicesCount} stale devices`,
    );
  },
};
