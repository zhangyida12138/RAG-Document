import type { EditorEvents } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { ReplaceStep, Step } from '@tiptap/pm/transform';
import type { EditorState } from '@tiptap/pm/state';
import type { UndoManager } from 'yjs';
import { yUndoPluginKey, ySyncPluginKey } from '@tiptap/y-tiptap';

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

export const blockDelay = 10_000;

// 在视图向 Yjs 写入之前划分撤销边界。以文本块起点区分嵌套列表、表格单元格等。
export function blockHistory(state: EditorState) {
  const undo: UndoManager | undefined = yUndoPluginKey.getState(state)?.undoManager;
  if (undo) undo.captureTimeout = blockDelay;
  let group: { start: number; base: Node; last: Node; time: number; token: string } | undefined;
  function reset() {
    group = undefined;
    undo?.stopCapturing();
  }
  function before({ transaction: tr, nextState }: EditorEvents['beforeTransaction']) {
    const pos = nextState.selection.$from;
    if (!tr.docChanged) {
      if (group && pos.start() !== group.start) reset();
      return;
    }
    const step = tr.steps[0];
    if (tr.getMeta(ySyncPluginKey) || tr.getMeta(restoreTag) || tr.getMeta('paste') ||
        tr.getMeta('uiEvent') || tr.steps.length !== 1 || !(step instanceof ReplaceStep) ||
        !pos.parent.isTextblock || tr.getMeta('addToHistory') === false) {
      reset();
      return;
    }
    const from = tr.before.resolve(step.from);
    const inline = from.parent.isTextblock && from.sameParent(tr.before.resolve(step.to)) &&
      !step.slice.openStart && !step.slice.openEnd && (!step.slice.size || step.slice.content.firstChild?.isText);
    // 回车和新段落的后续输入一起撤销，上一段保留。
    const split = step.from === step.to && step.slice.openStart > 0 && pos.start() > from.start();
    if (!inline && !split) { reset(); return; }
    const now = Date.now();
    if (!group || split || group.start !== pos.start() || group.last !== tr.before ||
        now - group.time >= blockDelay) {
      reset();
      group = { start: pos.start(), base: tr.before, last: nextState.doc, time: now, token: crypto.randomUUID() };
    } else {
      group.last = nextState.doc;
      group.time = now;
    }
  }
  function capture(scope: string, event: EditorEvents['transaction']) {
    if (!event.transaction.docChanged || !group) return recordEdit(scope, event);
    const { base, last, token } = group;
    const step = difference(base, last);
    if (!step && !base.eq(last)) { reset(); return recordEdit(scope, event); }
    return {
      scope, token, time: group.time, label: '编辑内容块',
      before: fingerprint(base), after: fingerprint(last),
      forward: step ? [step.toJSON()] : [], inverse: step ? [step.invert(base).toJSON()] : [],
    };
  }
  return { before, capture, reset };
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
    // 同一块只保留最新的正反向差量。按 token 更新，刷新重放也不会新增重复记录。
    const latest = new Map(edits.map(edit => [edit.token, edit]));
    let remaining = latest.size;
    for (const edit of latest.values()) {
      const key = store.index('token').getKey(edit.token);
      key.onsuccess = () => {
        if (edit.before === edit.after) {
          if (key.result !== undefined) store.delete(key.result);
        } else if (key.result === undefined) store.add(edit);
        else store.put(edit, key.result);
        if (--remaining === 0) trim();
      };
    }
    function trim() {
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
    }
  });
}

type Queue = { pending: Edit[]; inFlight: number; writing?: Promise<void> };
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
      // 短窗口内只写每个块的最终差量，pagehide 仍能同步读取待写内容。
      await new Promise(resolve => setTimeout(resolve, 180));
      const batch = queue.pending.slice();
      queue.inFlight = batch.length;
      await writeBatch(scope, batch.slice(-limit));
      queue.pending.splice(0, batch.length);
    }
    queues.delete(scope);
    sessionStorage.removeItem(tailKey(scope));
  } finally {
    queue.inFlight = 0;
    queue.writing = undefined;
  }
}

export function append(scope: string, edit?: Edit) {
  let queue = queues.get(scope);
  if (!queue) {
    const tail = sessionStorage.getItem(tailKey(scope));
    if (!tail && !edit) return Promise.resolve();
    queue = { inFlight: 0, pending: tail ? JSON.parse(tail) : [] };
    queues.set(scope, queue);
  }
  if (edit) {
    const last = queue.pending.length - 1;
    if (last >= queue.inFlight && queue.pending[last]?.token === edit.token) queue.pending[last] = edit;
    else queue.pending.push(edit);
  }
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
