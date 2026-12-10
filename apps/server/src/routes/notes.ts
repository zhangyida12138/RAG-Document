/** 受保护示例接口 GET /api/notes（本轮不做笔记功能，只验证会话有效）。 */

import type { RequestContext } from '../http/context.ts';
import { sendJson } from '../http/json.ts';
import { requireSession } from './auth.ts';

export type NotesResponse = {
  notes: unknown[];
};

export async function handleListNotes(ctx: RequestContext): Promise<void> {
  await requireSession(ctx);
  const body: NotesResponse = { notes: [] };
  sendJson(ctx.res, 200, body);
}
