import type { MiddlewareHandler } from 'hono';
import type { GatewayEnv } from '../types/env.types';
import { constantTimeEquals, verifyParentJwt } from '../utils/jwt.util';

export type ParentAuthVariables = {
  guardianPhone: string;
};

export const requireCenterApiKey: MiddlewareHandler<{ Bindings: GatewayEnv }> = async (c, next) => {
  const expected = c.env.CENTER_API_KEY?.trim();
  const provided = c.req.header('x-center-api-key')?.trim() || '';
  if (!expected || !provided || !constantTimeEquals(provided, expected)) {
    return c.json({ error: 'مفتاح الربط السري للسنتر غير صالح أو مفقود' }, 401);
  }
  await next();
};

export const requireParentJwt: MiddlewareHandler<{
  Bindings: GatewayEnv;
  Variables: ParentAuthVariables;
}> = async (c, next) => {
  const authHeader = c.req.header('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const secret = c.env.JWT_SECRET?.trim() || '';

  if (!token || !secret) {
    return c.json({ error: 'يرجى تسجيل الدخول برقم الموبايل أولاً' }, 401);
  }

  const payload = await verifyParentJwt(token, secret);
  if (!payload) {
    return c.json({ error: 'انتهت جلسة الدخول، يرجى تسجيل الدخول مجدداً' }, 401);
  }

  c.set('guardianPhone', payload.sub);
  await next();
};
