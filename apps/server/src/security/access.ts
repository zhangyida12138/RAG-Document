import type { RowDataPacket } from 'mysql2/promise';
import { ERROR_CODES, type AccessPolicy, type Permission } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { HttpError } from '../http/errors.ts';

export async function policy(ctx: RequestContext, userId: string): Promise<AccessPolicy> {
  if (!ctx.stores.mysql) return { admin: false, denied: [] };
  if (userId === ctx.config.adminUserId) return { admin: true, denied: [] };
  const [rows] = await ctx.stores.mysql.execute<RowDataPacket[]>(
    'SELECT is_admin,denied FROM user_access WHERE user_id=?',
    [userId],
  );
  const row = rows[0];
  return { admin: !!row?.is_admin, denied: row?.denied ?? [] };
}
export function check(policy: AccessPolicy, ...required: Permission[]) {
  if (required.some((key) => policy.denied.includes(key)))
    throw new HttpError(403, ERROR_CODES.forbidden, '该操作未获授权');
}
