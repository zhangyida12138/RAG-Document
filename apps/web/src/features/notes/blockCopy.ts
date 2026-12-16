import { NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { boardClipboard, codeBlockClipboard, type BoardSnapshot } from './blockCopyPayload.ts';

/** Ctrl/Cmd+C 复制快捷键（排除组合修饰与输入法会话）。 */
export function copyShortcut(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>,
) {
  if (e.isComposing || e.altKey || e.shiftKey) return false;
  if (!(e.ctrlKey || e.metaKey)) return false;
  return e.code === 'KeyC' || e.key?.toLowerCase() === 'c';
}

/**
 * 只有「块被整体选中（NodeSelection）」时才接管 Ctrl+C；
 * 焦点在输入框 / 其它可编辑区 / 对话框内时保留原生复制。
 */
export function shouldCopyBlock(opts: {
  isNodeSelection: boolean;
  editable: boolean;
  target: Element | null;
  editorDom: HTMLElement | null;
}) {
  if (!opts.editable || !opts.isNodeSelection) return false;
  const { target, editorDom } = opts;
  if (!target || !editorDom) return true;
  if (target === editorDom || editorDom.contains(target)) return true;
  return !target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="dialog"]');
}

/**
 * 把选中的块（含其全部内容与子块）以 HTML + 纯文本写入系统剪贴板。
 * 画板与代码块走专用序列化：画板把完整内容快照塞进 HTML 属性（粘贴时还原），
 * 代码块直接取节点文本生成 `<pre><code>`，不依赖节点视图的序列化结果。
 */
/** 当前块选区的剪贴板内容（同步构造，不写剪贴板、不改选区）；非块选区返回 null。 */
export function blockClipboard(
  view: EditorView,
  readBoard?: (id: string) => BoardSnapshot | null,
): { html: string; text: string } | null {
  const selection = view.state.selection;
  if (!(selection instanceof NodeSelection)) return null;
  const node = selection.node;
  if (node.type.name === 'codeBlock') return codeBlockClipboard(node);
  if (node.type.name === 'inlineBoard') {
    const id = typeof node.attrs.id === 'string' ? node.attrs.id : '';
    return boardClipboard(id ? (readBoard?.(id) ?? null) : null);
  }
  const serialized = view.serializeForClipboard(selection.content());
  return { html: serialized.dom.innerHTML, text: serialized.text };
}

/** copy 事件的 target 只有是元素（带 closest）时才参与判定；document / window 等目标视为 null。 */
function elementTarget(target: EventTarget | null): Element | null {
  return target && typeof (target as Element).closest === 'function' ? (target as Element) : null;
}

/** 把块内容同步写入浏览器 copy 事件的 clipboardData，不触碰编辑器选区。 */
export function writeClipboardEvent(
  event: Pick<ClipboardEvent, 'clipboardData' | 'preventDefault'>,
  data: { html: string; text: string },
) {
  if (!event.clipboardData) return false;
  event.clipboardData.setData('text/html', data.html);
  event.clipboardData.setData('text/plain', data.text);
  event.preventDefault();
  return true;
}

/**
 * 在 copy 事件里按块选区接管复制（写 HTML + 纯文本），返回是否已接管。
 * 供 document 级捕获监听与 ProseMirror 的 copy 处理器共用：
 * 焦点落在编辑器外的块手柄按钮上时，事件不会到达编辑器 DOM，必须由 document 级监听兜住。
 */
export function handleBlockCopy(
  view: EditorView,
  event: Pick<ClipboardEvent, 'target' | 'clipboardData' | 'preventDefault'>,
  readBoard?: (id: string) => BoardSnapshot | null,
) {
  if (
    !shouldCopyBlock({
      isNodeSelection: view.state.selection instanceof NodeSelection,
      editable: view.editable,
      target: elementTarget(event.target),
      editorDom: view.dom,
    })
  )
    return false;
  const data = blockClipboard(view, readBoard);
  return !!data && writeClipboardEvent(event, data);
}

/** 复制后若选区被浏览器折叠成空光标（且文档未改动、编辑器仍聚焦），需要恢复块选区。 */
export function shouldRestoreSelection(input: {
  before: boolean;
  afterNode: boolean;
  afterEmpty: boolean;
  docUnchanged: boolean;
  focused: boolean;
}) {
  return input.before && !input.afterNode && input.afterEmpty && input.docUnchanged && input.focused;
}

export async function copySelectedBlock(
  view: EditorView,
  readBoard?: (id: string) => BoardSnapshot | null,
) {
  const data = blockClipboard(view, readBoard);
  if (!data) return false;
  const { html, text } = data;
  if (typeof ClipboardItem !== 'undefined' && typeof navigator !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
      return true;
    } catch {
      // 剪贴板 API 不可用或被拒绝时退回 copy 事件写入
    }
  }
  return copyThroughEvent(html, text);
}

function copyThroughEvent(html: string, text: string) {
  if (typeof document === 'undefined') return false;
  let written = false;
  function onCopy(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/html', html);
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    event.stopPropagation();
    written = true;
  }
  document.addEventListener('copy', onCopy, true);
  try {
    document.execCommand('copy');
  } catch {
    // 忽略：不支持 execCommand 的环境
  } finally {
    document.removeEventListener('copy', onCopy, true);
  }
  return written;
}
