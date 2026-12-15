import type { EditorEvents } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { ReplaceStep, Step } from '@tiptap/pm/transform';
import type { EditorState } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';

export const limit = 100;
export const restoreTag = 'localHistoryRestore';
export type Edit = {
  token: string;
  scope: string;
  time: number;
  label: string;
  before: string;
  after: string;
  forward: unknown[];
  inverse: unknown[];
};

// ProseMirror 节点不可变，未改动的子树复用指纹，不序列化整个文档。
const hashes = new WeakMap<Node, string>();
export function fingerprint(node: Node): string {
  const known = hashes.get(node);
  if (known) return known;
  let a = 2166136261, b = 5381;
  function feed(text: string) {
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 16777619);
      b = Math.imul(b, 33) ^ text.charCodeAt(i);
    }
  }
  feed(JSON.stringify([node.type.name, node.attrs, node.marks, node.text]));
  node.forEach(child => feed(fingerprint(child)));
  const hash = a + ':' + b + ';';
  hashes.set(node, hash);
  return hash;
}

// 协作撤销会产生替换整篇正文的事务，只提取实际变化的区间。
function difference(before: Node, after: Node) {
  const from = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (from == null || !end) return;
  const overlap = Math.max(0, from - Math.min(end.a, end.b));
  const step = new ReplaceStep(from, end.a + overlap, after.slice(from, end.b + overlap));
  if (!step.apply(before).doc?.eq(after)) return;
  return step;
}

export function recordEdit(scope: string, event: EditorEvents['transaction']): Edit | undefined {
  const { transaction, appendedTransactions } = event;
  const sync = transaction.getMeta(ySyncPluginKey);
  if (sync && !sync.isUndoRedoOperation) return;
  const changes = [transaction, ...appendedTransactions].filter(t => t.docChanged);
  if (!changes.length) return;
  const before = transaction.before, after = changes.at(-1)!.doc;
  if (before.eq(after)) return;
  const restore = transaction.getMeta(restoreTag);
  const compact = (sync || restore) && difference(before, after);
  const pairs = compact ? [{ step: compact, doc: before }] :
    changes.flatMap(t => t.steps.map((step, i) => ({ step, doc: t.docs[i]! })));
  const delta = after.content.size - before.content.size;
  const label = restore ? '恢复历史' : sync ? '撤销或重做' :
    delta > 0 ? '插入内容' : delta < 0 ? '删除内容' : '修改内容或格式';
  return {
    token: crypto.randomUUID(), scope, time: Date.now(), label, before: fingerprint(before), after: fingerprint(after),
    forward: pairs.map(({ step }) => step.toJSON()),
    inverse: pairs.reverse().map(({ step, doc }) => step.invert(doc).toJSON()),
  };
}

// 最新操作在前。若离线编辑还未提交，可从服务端仍保留的起点正向重放。
export function paths(current: string, edits: Edit[]) {
  let cursor = current;
  const rollback: Edit[] = [];
  for (const edit of edits) {
    if (edit.after !== cursor) break;
    rollback.push(edit);
    cursor = edit.before;
  }
  const recover: Edit[] = [];
  if (!rollback.length) {
    cursor = edits[0]?.after ?? '';
    for (const edit of edits) {
      if (cursor !== edit.after) break;
      recover.unshift(edit);
      cursor = edit.before;
      if (cursor === current) break;
    }
    if (cursor !== current) recover.length = 0;
  }
  return { rollback, recover };
}

export function replay(state: EditorState, edits: Edit[], forward: boolean) {
  const tr = state.tr;
  for (const edit of edits) {
    if (fingerprint(tr.doc) !== (forward ? edit.before : edit.after)) throw new Error('历史起点不匹配');
    for (const json of forward ? edit.forward : edit.inverse) tr.step(Step.fromJSON(state.schema, json));
    if (fingerprint(tr.doc) !== (forward ? edit.after : edit.before)) throw new Error('历史回放不完整');
  }
  tr.doc.check();
  return tr.setMeta(restoreTag, true);
}

let opening: Promise<IDBDatabase> | undefined;
function database() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('ragdoc-edit-history', 2);
    request.onupgradeneeded = () => {
      const store = request.result.objectStoreNames.contains('edits')
        ? request.transaction!.objectStore('edits')
        : request.result.createObjectStore('edits', { autoIncrement: true });
      if (!store.indexNames.contains('scope')) store.createIndex('scope', 'scope');
      store.createIndex('token', 'token', { unique: true });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); opening = undefined; };
      resolve(request.result);
    };
    request.onerror = () => { opening = undefined; reject(request.error); };
  });
}

async function writeBatch(scope: string, edits: Edit[]) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('edits', 'readwrite');
    const store = tx.objectStore('edits');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    for (const edit of edits) {
      const add = store.add(edit);
      // 刷新前的事务可能已提交，重放尾部时按操作 ID 去重。
      add.onerror = event => {
        if (add.error?.name === 'ConstraintError') event.preventDefault();
      };
    }
    // 同一读写事务内仅扫描索引键，多标签页也共用 100 条上限。
    const keys = store.index('scope').openKeyCursor(scope, 'prev');
    let first = true;
    keys.onsuccess = () => {
      const cursor = keys.result;
      if (!cursor) return;
      if (first) {
        first = false;
        cursor.advance(limit);
      } else {
        store.delete(cursor.primaryKey);
        cursor.continue();
      }
    };
  });
}

type Queue = { pending: Edit[]; writing?: Promise<void> };
const queues = new Map<string, Queue>();
const tailKey = (scope: string) => 'ragdoc.history.pending:' + scope;

// 每个文档最多一笔写事务在途。切换文档后继续写入，页面卸载时只暂存未提交的尾部。
window.addEventListener('pagehide', () => {
  for (const [scope, queue] of queues) {
    if (!queue.pending.length) continue;
    try { sessionStorage.setItem(tailKey(scope), JSON.stringify(queue.pending.slice(-limit))); }
    catch { /* IndexedDB 仍会尽力完成当前事务。 */ }
  }
});

async function drain(scope: string, queue: Queue) {
  try {
    while (queue.pending.length) {
      const batch = queue.pending.slice();
      await writeBatch(scope, batch.slice(-limit));
      queue.pending.splice(0, batch.length);
    }
    queues.delete(scope);
    sessionStorage.removeItem(tailKey(scope));
  } finally {
    queue.writing = undefined;
  }
}

export function append(scope: string, edit?: Edit) {
  let queue = queues.get(scope);
  if (!queue) {
    const tail = sessionStorage.getItem(tailKey(scope));
    if (!tail && !edit) return Promise.resolve();
    queue = { pending: tail ? JSON.parse(tail) : [] };
    queues.set(scope, queue);
  }
  if (edit) queue.pending.push(edit);
  if (!queue.writing && queue.pending.length > limit) queue.pending.splice(0, queue.pending.length - limit);
  return queue.writing ??= drain(scope, queue);
}

export async function readEdits(scope: string) {
  await append(scope);
  const db = await database();
  return new Promise<Edit[]>((resolve, reject) => {
    const request = db.transaction('edits').objectStore('edits').index('scope').getAll(scope);
    request.onsuccess = () => resolve(request.result.reverse());
    request.onerror = () => reject(request.error);
  });
}
