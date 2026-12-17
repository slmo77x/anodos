import type { MiddlewareHandler } from 'hono';
import { AppError, type UserRole } from '@anodos/shared';
import type { Env } from '../env.js';
import type { AppVariables } from '../app.js';
import { verifySessionBearerToken, type AuthenticatedContextUser } from '../services/auth.js';
import { sha256Hex } from '../lib/crypto.js';

export type AuthMiddlewareEnv = {
  Bindings: Env;
  Variables: AppVariables & {
    user?: AuthenticatedContextUser;
    ipHash?: string;
  };
};

export const attachIpHash: MiddlewareHandler<AuthMiddlewareEnv> = async (c, next) => {
  const ip = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for') ?? 'local';
  const salt = c.env.SESSION_SIGNING_SECRET ?? 'anodos-ip-salt';
  c.set('ipHash', (await sha256Hex(`${salt}:${ip}`)).slice(0, 32));
  await next();
};

export const optionalAuth: MiddlewareHandler<AuthMiddlewareEnv> = async (c, next) => {
  const authHeader = c.req.header('authorization') ?? '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const user = await verifySessionBearerToken(c.env.DB, token);
    if (user) {
      c.set('user', user);
    }
  }
  await next();
};

export const requireAuth: MiddlewareHandler<AuthMiddlewareEnv> = async (c, next) => {
  const authHeader = c.req.header('authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new AppError('UNAUTHORIZED', 'Authentication required.', 401);
  }
  const token = authHeader.slice(7).trim();
  const user = await verifySessionBearerToken(c.env.DB, token);
  if (!user) {
    throw new AppError('UNAUTHORIZED', 'Session is invalid, expired, or revoked.', 401);
  }
  c.set('user', user);
  await next();
};

export function requireRole(allowedRoles: UserRole[]): MiddlewareHandler<AuthMiddlewareEnv> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      throw new AppError('UNAUTHORIZED', 'Authentication required.', 401);
    }
    if (!allowedRoles.includes(user.role)) {
      throw new AppError('FORBIDDEN', 'Insufficient privileges for this operation.', 403);
    }
    await next();
  };
}
