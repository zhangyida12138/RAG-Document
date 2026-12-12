import type { Node } from '@tiptap/pm/model';
export const prefix = 'ragdoc:tiptap:1\n';

export function readDocument(schema: Node['type']['schema'], text: string) {
  if (text.startsWith(prefix)) {
    try {
      const doc = schema.nodeFromJSON(JSON.parse(text.slice(prefix.length)));
      doc.check();
      if (doc.type === schema.topNodeType) return doc;
    } catch {
      // 旧笔记可能包含同名前缀，按原文展示。
    }
  }
  return schema.node(
    'doc',
    null,
    text
      .split(/\r\n?|\n/)
      .map((line) => schema.node('paragraph', null, line ? schema.text(line) : undefined)),
  );
}
