import type { MediaKind } from '@ragdoc/contracts';
import { Extension, type ChainedCommands } from '@tiptap/core';
import { shift, size } from '@floating-ui/dom';
import { isChangeOrigin } from '@tiptap/extension-collaboration';
import { Suggestion, exitSuggestion, type SuggestionProps } from '@tiptap/suggestion';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { UnstyledButton } from '@mantine/core';
import {
  Image, Video, Music,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  PenTool,
  Columns2,
  Table2,
  CodeXml,
  Pilcrow,
  Files,
  Minus,
  Bold,
  Italic,
  Strikethrough,
  type LucideIcon,
} from 'lucide-react';
import styles from './BlockEditor.module.css';

type Item = {
  media?: MediaKind;
  name: string;
  icon: LucideIcon;
  keywords: string;
  hint: string;
  apply: (chain: ChainedCommands) => ChainedCommands;
};
const options: Item[] = [
  { name: '正文', icon: Pilcrow, keywords: 'text paragraph p', hint: '', apply: (c) => c.setParagraph() },
  { name: '图片', media: 'image', icon: Image, keywords: 'image photo img 照片 媒体', hint: '', apply: c => c },
  { name: '视频', media: 'video', icon: Video, keywords: 'video mp4 媒体', hint: '', apply: c => c },
  { name: '音频', media: 'audio', icon: Music, keywords: 'audio music mp3 音乐 媒体', hint: '', apply: c => c },
  { name: '引用页面', icon: Files, keywords: 'reference link url 网页 网址 引用文章 引用画板 页面链接', hint: '', apply: c => c },
  {
    name: '画板',
    icon: PenTool,
    keywords: 'board canvas whiteboard drawing',
    hint: '',
    apply: (c) => c.insertContent({ type: 'inlineBoard', attrs: { id: crypto.randomUUID() } }),
  },
  {
    name: '表格',
    icon: Table2,
    keywords: 'table grid 表格 行列',
    hint: '3 × 3',
    apply: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
  },
  {
    name: '左右分栏',
    icon: Columns2,
    keywords: 'columns layout 双栏 两列',
    hint: '',
    apply: (c) =>
      c.insertContent({
        type: 'columns',
        content: [1, 2].map(() => ({ type: 'column', content: [{ type: 'paragraph' }] })),
      }),
  },
  {
    name: '一级标题',
    icon: Heading1,
    keywords: 'h1 heading 1',
    hint: '#',
    apply: (c) => c.setHeading({ level: 1 }),
  },
  {
    name: '二级标题',
    icon: Heading2,
    keywords: 'h2 heading 2',
    hint: '##',
    apply: (c) => c.setHeading({ level: 2 }),
  },
  {
    name: '三级标题',
    icon: Heading3,
    keywords: 'h3 heading 3',
    hint: '###',
    apply: (c) => c.setHeading({ level: 3 }),
  },
  {
    name: '待办事项',
    icon: ListChecks,
    keywords: 'todo task checkbox 任务 清单 任务列表 待办列表',
    hint: '[]',
    apply: (c) => c.toggleTaskList(),
  },
  {
    name: '无序列表',
    icon: List,
    keywords: 'bullet list 项目符号',
    hint: '-',
    apply: (c) => c.toggleBulletList(),
  },
  {
    name: '有序列表',
    icon: ListOrdered,
    keywords: 'ordered list 编号',
    hint: '1.',
    apply: (c) => c.toggleOrderedList(),
  },
  { name: '引用', icon: Quote, keywords: 'quote', hint: '>', apply: (c) => c.toggleBlockquote() },
  { name: '代码块', icon: CodeXml, keywords: 'code', hint: '```', apply: (c) => c.toggleCodeBlock() },
  {
    name: '分隔线',
    icon: Minus,
    keywords: 'divider line hr 分割线',
    hint: '---',
    apply: (c) => c.setHorizontalRule(),
  },
  { name: '粗体', icon: Bold, keywords: 'bold 加粗', hint: '**', apply: (c) => c.toggleBold() },
  { name: '斜体', icon: Italic, keywords: 'italic', hint: '', apply: (c) => c.toggleItalic() },
  { name: '删除线', icon: Strikethrough, keywords: 'strike', hint: '', apply: (c) => c.toggleStrike() },
];
function matches(item: Item, raw: string) {
  const query = raw
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^\+/, '').trim();
  if (!query) return true;
  if (item.hint.startsWith(query)) return true;
  if (query === '*') return item.icon === List || item.icon === Bold;
  if (query === '**') return item.icon === Bold;
  if (query === '~~') return item.icon === Strikethrough;
  if (query === '__') return item.icon === Bold;
  if (query === '_') return item.icon === Italic || item.icon === Bold;
  if (query === '[') return item.icon === ListChecks;
  if (query === '--') return item.icon === Minus;
  return item.name.includes(query) || item.keywords.split(' ').some((word) => word.includes(query));
}
type Popup = { host: HTMLElement; items: Item[]; index: number; choose: (item: Item) => void };
export function useSlash(boards: boolean, openReference: () => void, pick: (kind: MediaKind) => void) {
  const [popup, setPopup] = useState<Popup | null>(null);
  const slash = useMemo(
    () =>
      Extension.create({
        name: 'slashCommands',
        priority: 1100,
        addProseMirrorPlugins() {
          const editor = this.editor;
          return [
            Suggestion<Item>({
              editor: this.editor,
              char: '/',
              floatingUi: {
                strategy: 'fixed',
                middleware: [
                  shift({ padding: 8 }),
                  size({
                    padding: 8,
                    apply({ elements, availableHeight, availableWidth }) {
                      elements.floating.style.setProperty('--slash-height', Math.max(0, availableHeight) + 'px');
                      elements.floating.style.setProperty('--slash-width', Math.max(0, availableWidth) + 'px');
                    },
                  }),
                ],
              },
              allowedPrefixes: null,
              allow: ({ editor, state, range }) => {
                const pos = state.doc.resolve(range.from);
                const before = pos.parent.textBetween(0, pos.parentOffset);
                return (
                  editor.isEditable &&
                  pos.parent.isTextblock &&
                  !editor.isActive('codeBlock') &&
                  !editor.isActive('code') &&
                  !/[\\/:]$|https?:\/\/\S*$/i.test(before)
                );
              },
              shouldShow: ({ transaction }) => !isChangeOrigin(transaction),
              items: ({ query }) =>
                options.filter(
                  (item) =>
                    (item.icon !== Table2 || !editor.isActive('table')) &&
                    (item.icon !== PenTool || (boards && editor.schema.nodes.inlineBoard)) &&
                    matches(item, query),
                ),
              command: ({ editor, range, props }) => {
                const chain = editor.chain().focus().deleteRange(range);
                if (!props.apply(chain).run()) return;
                if (props.icon === Files) openReference();
                if (props.media) pick(props.media);
              },
              render: () => {
                let active: Popup | null = null;
                let unmount: (() => void) | undefined;
                const host = document.createElement('div');
                host.style.zIndex = '250';
                const outside = (event: PointerEvent) => {
                  if (!host.contains(event.target as HTMLElement) && !editor.isDestroyed)
                    exitSuggestion(editor.view);
                };
                const update = (props: SuggestionProps<Item>) => {
                  active = { host, items: props.items, index: 0, choose: props.command };
                  setPopup(active);
                };
                return {
                  onStart: (props) => {
                    document.addEventListener('pointerdown', outside);
                    update(props);
                    unmount = props.mount(host);
                  },
                  onUpdate: update,
                  onExit: () => {
                    document.removeEventListener('pointerdown', outside);
                    unmount?.();
                    active = null;
                    setPopup(null);
                  },
                  onKeyDown: ({ view, event }) => {
                    if (
                      !active ||
                      !active.items.length ||
                      event.isComposing ||
                      view.composing ||
                      event.keyCode === 229
                    )
                      return false;
                    if (event.key === 'Enter' || event.key === 'Tab') {
                      active.choose(active.items[active.index]!);
                      return true;
                    }
                    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return false;
                    const len = active.items.length;
                    active = {
                      ...active,
                      index: (active.index + len + (event.key === 'ArrowDown' ? 1 : -1)) % len,
                    };
                    setPopup(active);
                    return true;
                  },
                };
              },
            }),
          ];
        },
      }),
    [boards, openReference, pick],
  );
  useEffect(() => {
    const list = popup?.host.querySelector<HTMLElement>('[role=listbox]');
    const selected = list?.querySelector<HTMLElement>('[aria-selected=true]');
    if (!list || !selected) return;
    const row = selected.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    if (popup?.index === 0) list.scrollTop = 0;
    else if (row.top < box.top) list.scrollTop -= box.top - row.top + 6;
    else if (row.bottom > box.bottom) list.scrollTop += row.bottom - box.bottom + 6;
  }, [popup]);
  const panel =
    popup &&
    createPortal(
      <div className={styles.menu} role="listbox" aria-label="块命令">
        {popup.items.length === 0 && <div className={styles.empty}>没有匹配的命令</div>}
        {popup.items.map(({ name, icon: Icon, hint }, i) => (
          <UnstyledButton
            key={name}
            role="option"
            aria-selected={i === popup.index}
            className={styles.option}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => popup.choose(popup.items[i]!)}
          >
            <Icon size={17} />
            {name}
            <small>{hint}</small>
          </UnstyledButton>
        ))}
      </div>,
      popup.host,
    );
  return { slash, panel };
}
