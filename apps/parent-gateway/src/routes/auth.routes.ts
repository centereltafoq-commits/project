import { Hono } from 'hono';
import type { Client } from '@libsql/client';
import type { GatewayEnv } from '../types/env.types';
import { createRateLimiter } from '../middlewares/rate-limit.middleware';
import { getCenterConfigMap } from '../services/purge.service';
import { getParentChildren, hasRegisteredGuardian } from '../services/students.service';
import { signParentJwt } from '../utils/jwt.util';
import { isValidGuardianPhone, normalizeGuardianPhone } from '../utils/phone.util';

export function createAuthRoutes(getDb: (env: GatewayEnv) => Client) {
  const app = new Hono<{ Bindings: GatewayEnv }>();

  app.post(
    '/phone-login',
    createRateLimiter({ windowMs: 60_000, maxRequests: 6, keyPrefix: 'parent-login-min' }),
    createRateLimiter({ windowMs: 3_600_000, maxRequests: 40, keyPrefix: 'parent-login-hr' }),
    async (c) => {
      const jwtSecret = c.env.JWT_SECRET?.trim() || '';
      if (jwtSecret.length < 16) {
        return c.json({ error: 'إعدادات الأمان للخادم غير مكتملة' }, 500);
      }

      const body = await c.req.json<{ phone?: string }>().catch(() => ({ phone: '' }));
      const normalized = normalizeGuardianPhone(body.phone || '');
      if (!isValidGuardianPhone(normalized)) {
        return c.json(
          { error: 'يرجى إدخال رقم موبايل صحيح مكون من 11 رقماً (مثال: 01012345678)' },
          400,
        );
      }

      const db = getDb(c.env);
      const exists = await hasRegisteredGuardian(db, normalized);
      if (!exists) {
        return c.json(
          {
            error:
              'رقم الموبايل غير مسجل لدى السنتر كولي أمر حالياً. يرجى التأكد من الرقم أو مراجعة إدارة السنتر.',
          },
          404,
        );
      }

      const [token, children, centerConfig] = await Promise.all([
        signParentJwt(normalized, jwtSecret),
        getParentChildren(db, normalized),
        getCenterConfigMap(db),
      ]);

      return c.json({
        token,
        guardianPhone: normalized,
        centerName: centerConfig.center_name || 'تواصل السنتر',
        children,
      });
    },
  );

  return app;
}
