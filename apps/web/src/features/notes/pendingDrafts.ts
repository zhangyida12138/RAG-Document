export type Edit = { key: string; scope: string; update: Uint8Array };
let opening: Promise<IDBDatabase> | undefined;
function database() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('ragdoc-pending', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('edits', { keyPath: 'key' }).createIndex('scope', 'scope');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); opening = undefined; };
      resolve(request.result);
    };
    request.onerror = () => { opening = undefined; reject(request.error); };
  });
}

// 每个增量独立编号。其他标签页恢复旧批次时，确认只能删除这一批。
async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => () => T) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('edits', mode);
    tx.onabort = () => reject(tx.error);
    const result = run(tx.objectStore('edits'));
    tx.oncomplete = () => resolve(result());
  });
}

const memory = new Map<string, Edit>();
const listeners = new Set<() => void>();
export function subscribeDrafts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function notify() { listeners.forEach(listener => listener()); }
export function pendingNotes(user: string) {
  return [...new Set([...memory.values()].filter(e => e.scope.startsWith(user + '/'))
    .map(e => e.scope.slice(user.length + 1)))].join(',');
}

export function appendEdit(edit: Edit) {
  memory.set(edit.key, edit);
  notify();
  return transaction('readwrite', store => {
    store.put(edit);
    return () => undefined;
  });
}

export function acknowledge(edits: Edit[]) {
  for (const edit of edits) memory.delete(edit.key);
  notify();
  return transaction('readwrite', store => {
    for (const edit of edits) store.delete(edit.key);
    return () => undefined;
  });
}

export async function recover(scope: string, warn: () => void) {
  const stored = await transaction<Edit[]>('readonly', store => {
    const request = store.index('scope').getAll(scope);
    return () => request.result;
  }).catch(() => { warn(); return []; });
  for (const edit of stored) memory.set(edit.key, edit);
  notify();
  return [...memory.values()].filter(edit => edit.scope === scope);
}
