import type * as Y from 'yjs';
import type { EditorView } from '@tiptap/pm/view';
import { orderedShapes } from './boardLayers.ts';
import type { Shape } from './boardModel.ts';
import { decodeBase64, encodeBase64, type BoardSnapshot } from './blockCopyPayload.ts';

function plain<T>(value: unknown): T {
  const v = value as { toJSON?: () => unknown } | null;
  if (v && typeof v === 'object' && typeof v.toJSON === 'function') return v.toJSON() as T;
  return value as T;
}

/** 从协作文档读取某个画板的完整内容快照（图形 + 图层顺序 + 图片资源）。 */
export function readBoardSnapshot(doc: Y.Doc, id: string): BoardSnapshot | null {
  if (!id) return null;
  const key = 'board:' + id;
  const shapes = doc.getMap<Shape>(key);
  const layers = doc.getMap<string[]>('layers:' + key);
  const images = doc.getMap<Uint8Array>('images:' + key);
  const order = layers.get('order');
  const snapshot: BoardSnapshot = {
    shapes: orderedShapes(shapes.values(), order).map((shape) => plain<Record<string, unknown>>(shape)),
  };
  if (order?.length) snapshot.order = [...order];
  const encoded: Record<string, string> = {};
  images.forEach((value, k) => {
    const bytes = value instanceof Uint8Array ? value : plain<Uint8Array>(value);
    if (bytes instanceof Uint8Array) encoded[k] = encodeBase64(bytes);
  });
  if (Object.keys(encoded).length) snapshot.images = encoded;
  return snapshot;
}

/** 把画板快照写入协作文档（用于粘贴新画板）。 */
export function writeBoardSnapshot(doc: Y.Doc, id: string, snapshot: BoardSnapshot) {
  const key = 'board:' + id;
  const shapes = doc.getMap<Shape>(key);
  const layers = doc.getMap<string[]>('layers:' + key);
  const images = doc.getMap<Uint8Array>('images:' + key);
  const ids: string[] = [];
  doc.transact(() => {
    snapshot.shapes.forEach((shape, index) => {
      const shapeId = typeof shape.id === 'string' && shape.id ? shape.id : `shape-${index}`;
      ids.push(shapeId);
      shapes.set(shapeId, { ...shape, id: shapeId } as Shape);
    });
    const order = Array.isArray(snapshot.order) ? snapshot.order.filter((sid) => ids.includes(sid)) : [];
    layers.set('order', order.length ? order : ids);
    if (snapshot.images)
      for (const [k, b64] of Object.entries(snapshot.images)) images.set(k, decodeBase64(b64));
  });
}

/** 在光标处粘贴一个带完整内容的画板块（新 id），写入协作文档后插入节点。 */
export function pasteBoardSnapshot(view: EditorView, doc: Y.Doc, snapshot: BoardSnapshot): boolean {
  const type = view.state.schema.nodes.inlineBoard;
  if (!type) return false;
  const id = crypto.randomUUID();
  writeBoardSnapshot(doc, id, snapshot);
  const tr = view.state.tr.replaceSelectionWith(type.create({ id }));
  view.dispatch(tr.scrollIntoView());
  return true;
}
