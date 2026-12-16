import { Extension, Node, type Editor } from '@tiptap/core';
import { Plugin, TextSelection, type Transaction } from '@tiptap/pm/state';
import { MEDIA_LIMIT, mediaTypes, referenceId, type MediaRef } from '@ragdoc/contracts';
import { postJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';
import { mediaAttrs } from './mediaHtml.ts';

export const localMedia = Node.create({
  name: 'localMedia', group: 'inline', inline: true, atom: true, draggable: true,
  addAttributes: () => ({
    id: { default: '' }, kind: { default: 'image' }, name: { default: '' },
  }),
  parseHTML: () => [
    { tag: 'img', getAttrs: (element) => mediaAttrs(element, 'image') },
    { tag: 'video', getAttrs: (element) => mediaAttrs(element, 'video') },
    { tag: 'audio', getAttrs: (element) => mediaAttrs(element, 'audio') },
  ],
  renderHTML({ node }) {
    const { id, kind, name } = node.attrs;
    if (!referenceId.test(id) || !Object.hasOwn(mediaTypes, kind)) return ['span', '媒体无效'];
    const attrs = { src: '/api/media/' + id, title: String(name), 'aria-label': String(name) };
    if (kind === 'image') return ['img', { ...attrs, alt: String(name), loading: 'lazy' }];
    return [kind === 'video' ? 'video' : 'audio', { ...attrs, controls: '', preload: 'metadata', playsinline: '' }];
  },
  renderMarkdown(node) {
    const { kind, name, id } = node.attrs!;
    return (kind === 'image' ? '!' : '') + '[' + String(name).replaceAll(']', '\\]') + '](/api/media/' + id + ')';
  },
});

const aliases: Record<string, string> = {
  'audio/x-wav': 'audio/wav', 'audio/x-m4a': 'audio/mp4', 'audio/mp3': 'audio/mpeg',
  'audio/x-flac': 'audio/flac', 'image/jpg': 'image/jpeg',
};

export async function insertFiles(editor: Editor, noteId: string, files: File[], pos: number,
  progress: (delta: number) => void) {
  if (!editor.isEditable || !files.length) return;
  const point = TextSelection.near(editor.state.doc.resolve(pos));
  if (point.$from.parent.type.spec.code ||
      !point.$from.parent.canReplaceWith(point.$from.index(), point.$from.index(), editor.schema.nodes.localMedia!)) {
    message.error('请在普通正文中插入媒体');
    return;
  }
  // 文件上传期间，跟随本地输入和协作事务移动插入点。
  let at = point.from;
  const map = ({ transaction }: { transaction: Transaction }) => { at = transaction.mapping.map(at, -1); };
  editor.on('transaction', map);
  progress(1);
  try {
    for (const file of files) {
      if (editor.isDestroyed || !editor.isEditable) break;
      const mime = aliases[file.type] ?? file.type;
      if (!Object.values(mediaTypes).some(types => types.includes(mime)) || !file.size || file.size > MEDIA_LIMIT) {
        message.error(file.name + '：请选择支持的图片、视频或音频，单个文件不超过 25 MB');
        continue;
      }
      try {
        const result = await postJson<Omit<MediaRef, 'name'>>(
          '/api/notes/' + noteId + '/media?type=' + encodeURIComponent(mime), file);
        if (editor.isDestroyed || !editor.isEditable) break;
        const media = editor.schema.nodes.localMedia!.create({ ...result, name: file.name });
        const { state, view } = editor;
        const tr = state.tr.insert(at, media);
        if (!tr.docChanged) throw new Error('当前位置无法插入媒体');
        const next = tr.mapping.map(at, 1);
        if (state.selection.empty && state.selection.from === at)
          tr.setSelection(TextSelection.near(tr.doc.resolve(next)));
        view.dispatch(tr);
        at = next;
      } catch (error) {
        message.error(file.name + '：' + (error instanceof Error ? error.message : '上传失败'));
      }
    }
  } finally {
    editor.off('transaction', map);
    progress(-1);
  }
}

export function mediaDrop(noteId: string, progress: (delta: number) => void) {
  return Extension.create({
    name: 'mediaDrop',
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [new Plugin({
        props: {
          handleDOMEvents: {
            dragover(_, event) {
              if (!event.dataTransfer?.types.includes('Files')) return false;
              event.preventDefault();
              event.dataTransfer.dropEffect = editor.isEditable ? 'copy' : 'none';
              return true;
            },
            drop(view, event) {
              if (!event.dataTransfer?.files.length) return false;
              event.preventDefault();
              const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
              void insertFiles(editor, noteId, Array.from(event.dataTransfer.files), hit?.pos ?? view.state.selection.from, progress);
              return true;
            },
          },
        },
      })];
    },
  });
}
