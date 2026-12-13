import { createClient, type Client } from '@libsql/client/web';
import type { GatewayEnv } from '../types/env.types';

const clientCache = new Map<string, Client>();

export function createTursoClient(env: GatewayEnv): Client {
  const url = env.TURSO_DATABASE_URL?.trim();
  if (!url) {
    throw new Error('TURSO_DATABASE_URL is not configured');
  }
  const authToken = env.TURSO_AUTH_TOKEN?.trim() || undefined;
  const cacheKey = `${url}|${authToken ? authToken.slice(-8) : ''}`;
  const cached = clientCache.get(cacheKey);
  if (cached) return cached;

  const client = createClient({ url, authToken });
  if (clientCache.size > 10) clientCache.clear();
  clientCache.set(cacheKey, client);
  return client;
}
