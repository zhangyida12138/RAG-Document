import { writeLog } from './log.ts';
import { HttpError } from './errors.ts';
import type { ReadPath } from '../store/documentReader.ts';

export type ReaderIdentity = { user: string; client: string; service: 'mcp' | 'api' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Keep logging independent of request and response objects. Queries, URLs, tokens,
// document bodies and arbitrary path input must never reach the application log.
export function readerEvent(
  identity: ReaderIdentity,
  operation: ReadPath | 'authorize',
  status: number,
  target?: string,
) {
  return {
    time: new Date().toISOString(),
    action: 'external.read',
    actor: identity.user,
    client: identity.client,
    service: identity.service,
    operation,
    status,
    ...(target && (target === 'personal' || uuid.test(target)) ? { target } : {}),
  };
}

export async function auditRead<T>(
  identity: ReaderIdentity,
  operation: ReadPath | 'authorize',
  target: string | undefined,
  run: () => Promise<T>,
  record: (event: ReturnType<typeof readerEvent>) => void = writeLog,
) {
  try {
    const result = await run();
    record(readerEvent(identity, operation, 200, target));
    return result;
  } catch (error) {
    record(readerEvent(identity, operation, error instanceof HttpError ? error.status : 500, target));
    throw error;
  }
}
