import { MobileTools, ImageViewer } from './WritingTools.tsx';
const selections=new Map<string,number>();
import { Comments, commentMarks, commentOn } from './Comments.tsx';
import { MessageSquare } from 'lucide-react';
import { EditHistory } from './EditHistory.tsx';
import { mediaTypes, type MediaKind } from '@ragdoc/contracts';
import { insertFiles, mediaDrop } from './localMedia.ts';

import { FindPanel, findExtension } from './FindPanel.tsx';
import { pasteReference } from './referenceNode.ts';
import { message } from '../../components/message.tsx';
import { InkMenu } from './InkMenu.tsx';
import { FontPicker, FontSizePicker } from './Fonts.tsx';
import { ArticleComments } from './ArticleComments.tsx';
import { TextTypeMenu } from './TextTypeMenu.tsx';
import { DocumentOutline } from './DocumentOutline.tsx';
import { HighlightCode } from './HighlightCode.ts';
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style';
import { resizeView } from './tableResize.ts';
import { TableTools } from './TableTools.tsx';
import { CellSelection } from '@tiptap/pm/tables';
import { copyBlocks, pasteBlocks } from './blockClipboard.ts';
import { handleBlockCopy, shouldRestoreSelection } from './blockCopy.ts';
import { readBoardPayloadFromHtml } from './blockCopyPayload.ts';
import { pasteBoardSnapshot, readBoardSnapshot } from './boardSnapshot.ts';
import { selectShortcut, blockKeys, layoutExtensions } from './layout.ts';
import { BlockHandle } from './BlockHandle.tsx';
import { useCan } from './permissions.ts';
import { boardExtension } from './InlineBoard.tsx';
import { BubbleMenu } from '@tiptap/react/menus';
import { readDocument, prefix } from './documentFormat.ts';
import { useSlash } from './Slash.tsx';
import { ReferencePicker, referenceExtension } from './PageReference.tsx';
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  CodeXml,
  Link2,
  Files,
  Undo2,
  Redo2,
  Strikethrough,
} from 'lucide-react';
import { ActionIcon, Divider, Modal, Stack, TextInput } from '@mantine/core';
import { Extension } from '@tiptap/core';
import { yCursorPlugin } from '@tiptap/y-tiptap';
import type { Awareness } from 'y-protocols/awareness';
import Collaboration from '@tiptap/extension-collaboration';
import type { Doc } from 'yjs';
import { Markdown } from '@tiptap/markdown';
import { useCallback, useRef, useEffect, useState, useImperativeHandle, type Ref } from 'react';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Plugin, AllSelection, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { Button, Group } from '@mantine/core';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Node } from '@tiptap/pm/model';
import type { DocumentDraft } from './useDocument.ts';
import styles from './BlockEditor.module.css';

function encode(doc: Node) {
  return prefix + JSON.stringify(doc.toJSON());
}

const commands = [
  ['列表', 'bulletList', (e: Editor) => e.chain().focus().toggleBulletList().run()],
  ['编号', 'orderedList', (e: Editor) => e.chain().focus().toggleOrderedList().run()],
  ['待办', 'taskList', (e: Editor) => e.chain().focus().toggleTaskList().run()],
  ['引用', 'blockquote', (e: Editor) => e.chain().focus().toggleBlockquote().run()],
  ['代码', 'codeBlock', (e: Editor) => e.chain().focus().toggleCodeBlock().run()],
  ['粗体', 'bold', (e: Editor) => e.chain().focus().toggleBold().run()],
  ['斜体', 'italic', (e: Editor) => e.chain().focus().toggleItalic().run()],
  ['删除线', 'strike', (e: Editor) => e.chain().focus().toggleStrike().run()],
] as const;

const icons = [List, ListOrdered, ListChecks, Quote, CodeXml, Bold, Italic, Strikethrough];
function Toolbar({ editor, openReference }: { editor: Editor; openReference: () => void }) {
  const ink = useEditorState({editor,selector:({editor:e})=>e.getAttributes('textStyle').color ?? '#202938'});
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => commands.map(([, name]) => e.isActive(name)),
  });
  const [url, setUrl] = useState<string | null>(null);
  const ok = url === '' || /^https?:\/\//i.test(url ?? '');
  return (
    <>
      <Group gap={3} className={styles.tools} aria-label="文本格式" role="group">
        <FontPicker editor={editor} />
        <FontSizePicker editor={editor} />
        <TextTypeMenu editor={editor} />
        <InkMenu label="正文颜色" compact value={ink}
          onChange={color => editor.chain().focus().setColor(color).run()}
          onReset={() => editor.chain().focus().unsetColor().run()} />
        {commands.map(([label, name, run], i) => {
          const Icon = icons[i]!;
          return (
            <ActionIcon
              key={name}
              size={32}
              aria-label={label}
              title={label}
              variant={active[i] ? 'white' : 'subtle'}
              color={active[i] ? 'brand' : 'gray'}
              aria-pressed={active[i]}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => run(editor)}
            >
              <Icon size={17} strokeWidth={1.8} />
            </ActionIcon>
          );
        })}
        <ActionIcon
          variant="subtle"
          color="gray"
          title="链接"
          aria-label="链接"
          onClick={() => setUrl(editor.getAttributes('link').href ?? '')}
        >
          <Link2 size={17} />
        </ActionIcon>
        <ActionIcon variant="subtle" color="gray" aria-label="批注内容块" title="批注内容块"
          onMouseDown={e => e.preventDefault()} onClick={() => commentOn(editor)}>
          <MessageSquare size={17} />
        </ActionIcon>
        <ActionIcon variant="subtle" color="gray" aria-label="引用页面" title="引用文章、画板或网页"
          onMouseDown={e => e.preventDefault()} onClick={openReference}>
          <Files size={17} />
        </ActionIcon>
        <Divider orientation="vertical" mx={4} />
        <ActionIcon
          variant="subtle"
          color="gray"
          title="撤销"
          aria-label="撤销"
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 size={17} />
        </ActionIcon>
        <ActionIcon
          variant="subtle"
          color="gray"
          title="重做"
          aria-label="重做"
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 size={17} />
        </ActionIcon>
      </Group>
      <Modal centered opened={url !== null} onClose={() => setUrl(null)} title="编辑链接">
        <Stack>
          <TextInput
            label="网页地址"
            placeholder="https://"
            value={url ?? ''}
            onChange={(e) => setUrl(e.target.value.trim())}
            error={!ok}
          />
          <Button
            onClick={() => {
              if (!ok) return message.error('仅支持 HTTP 或 HTTPS 地址');
              const chain = editor.chain().focus().extendMarkRange('link');
              if (!url) chain.unsetLink().run();
              else if (editor.state.selection.empty && !editor.isActive('link'))
                chain
                  .insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] })
                  .run();
              else chain.unsetMark('plainUrl').setLink({ href: url }).run();
              setUrl(null);
            }}
          >
            {url ? '应用链接' : '移除链接'}
          </Button>
        </Stack>
      </Modal>
    </>
  );
}

const emptyHint = '输入文字或者“/”打开命令面板';

type Props = {
  beforeComments?: React.ReactNode;
  noteId: string;
  startBody: Ref<() => void>;
  people?: string[];
  awareness?: Awareness;
  doc?: Doc;
  readOnly?: boolean;
  initial: DocumentDraft['content'];
  onChange: (patch: Partial<DocumentDraft>) => void;
};

export default function BlockEditor({ noteId, people, startBody, initial, onChange, doc, readOnly, awareness, beforeComments }: Props) {
  const plainPaste = useRef(false);
  const [preview,setPreview]=useState<HTMLImageElement>();
  const [mobileLink,setMobileLink]=useState<string>();
  const host = useRef<HTMLDivElement>(null);
  const blankStart = useRef<{ x: number; y: number } | null>(null);
  const boards = useCan()('board');
  const [picking, setPicking] = useState(false);
  const openReference = useCallback(() => setPicking(true), []);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState(0);
  const progress = useCallback((delta: number) => setUploads(n => n + delta), []);
  const pick = useCallback((kind?: MediaKind) => {
    const input = fileInput.current;
    if (!input) return;
    input.accept = (kind ? mediaTypes[kind] : Object.values(mediaTypes).flat()).join(',');
    input.click();
  }, []);
  const { slash, panel } = useSlash(boards, openReference, pick);
  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [
        Markdown,
        ...layoutExtensions,
        mediaDrop(noteId, progress),
        Extension.create({
          name: 'resizeTableEdges',
          addProseMirrorPlugins: () => [new Plugin({ view: resizeView })],
        }),
        slash,
        referenceExtension,
        findExtension,
        commentMarks,
        ...(awareness
          ? [Extension.create({ name: 'presence', addProseMirrorPlugins: () => [yCursorPlugin(awareness)] })]
          : []),
        ...(doc ? [boardExtension(doc, boards), Collaboration.configure({ document: doc })] : []),
        TextStyle, Color, FontFamily, FontSize, HighlightCode, StarterKit.configure({ codeBlock:false, ...(doc ? { undoRedo: false as const } : {}), link: { openOnClick: false } }),
        TaskList,
        TaskItem.configure({ nested: true }),
      ],
      shouldRerenderOnTransaction: false,
      onBeforeCreate({ editor }) {
        if (doc) return;
        editor.options.content = readDocument(
          editor.schema,
          typeof initial === 'string' ? initial : initial(),
        ).toJSON();
      },
      onUpdate({ editor }) {
        if (doc) return;
        const snapshot = editor.state.doc;
        onChange({ content: () => encode(snapshot) });
      },
      editorProps: {
        decorations({ doc }) {
          const first = doc.firstChild;
          if (readOnly || doc.childCount !== 1 || first?.type.name !== 'paragraph' || first.content.size)
            return null;
          return DecorationSet.create(doc, [
            Decoration.node(0, first.nodeSize, { 'data-placeholder': emptyHint }),
          ]);
        },
        handleKeyDown: blockKeys,
        handleDOMEvents: {
          keydown: (_, e) => { plainPaste.current = e.shiftKey; },
          keyup: (_, e) => { plainPaste.current = e.shiftKey; },
          blur: () => { plainPaste.current = false; },
        },
        transformCopied: copyBlocks,
        handlePaste: (view, event, slice) => {
          if (pasteReference(view, event, plainPaste.current)) return true;
          if (doc && !readOnly) {
            const snapshot = readBoardPayloadFromHtml(event.clipboardData?.getData('text/html') ?? '');
            if (snapshot) {
              event.preventDefault();
              return pasteBoardSnapshot(view, doc, snapshot);
            }
          }
          return pasteBlocks(view, event, slice);
        },
        attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': '文档正文', ...(!readOnly && { 'aria-placeholder': emptyHint }) },
      },
    },
    [readOnly, doc, boards, noteId, progress],
  );
  useEffect(() => {
    if (!editor) return;
    function copyBlock(e: ClipboardEvent) {
      if (!editor || editor.isDestroyed) return;
      const { view } = editor;
      if (!handleBlockCopy(view, e, (id) => (doc ? readBoardSnapshot(doc, id) : null))) return;
      e.stopPropagation();
      const at = view.state.selection.from;
      const snapshot = view.state.doc;
      setTimeout(() => {
        if (view.isDestroyed || view.state.doc !== snapshot) return;
        const after = view.state.selection;
        if (
          !shouldRestoreSelection({
            before: true,
            afterNode: after instanceof NodeSelection,
            afterEmpty: after.empty,
            docUnchanged: view.state.doc === snapshot,
            focused: view.hasFocus(),
          })
        )
          return;
        if (snapshot.nodeAt(at)) {
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(snapshot, at)));
        }
      }, 0);
    }
    function selectBody(e: KeyboardEvent) {
      if (
        !editor ||
        editor.isDestroyed ||
        !editor.isEditable ||
        e.defaultPrevented ||
        !selectShortcut(e) ||
        e.target !== document.body ||
        document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]')
      )
        return;
      e.preventDefault();
      const { view, state } = editor;
      view.dispatch(state.tr.setSelection(new AllSelection(state.doc)));
      view.focus();
    }
    document.addEventListener('copy', copyBlock, true);
    document.addEventListener('keydown', selectBody);
    return () => {
      document.removeEventListener('copy', copyBlock, true);
      document.removeEventListener('keydown', selectBody);
    };
  }, [editor, doc]);

  useEffect(()=>{
    if(!editor || editor.isDestroyed)return;
    const pos=selections.get(noteId);
    if(pos && pos<=editor.state.doc.content.size && editor.state.doc.resolve(pos).parent.inlineContent)
      editor.commands.setTextSelection(pos);
    function remember(){if(editor?.isFocused)selections.set(noteId,editor.state.selection.head)}
    editor.on('selectionUpdate',remember);
    return ()=>{editor.off('selectionUpdate',remember)};
  },[editor,noteId]);
  useImperativeHandle(
    startBody,
    () => () => {
      if (!editor?.isEditable || editor.isDestroyed) return;
      const { state, view } = editor;
      const first = state.doc.firstChild;
      const tr = state.tr;
      if (first?.type.name !== 'paragraph' || first.content.size || first.attrs.indent)
        tr.insert(0, state.schema.nodes.paragraph!.create());
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, 1)).setStoredMarks([]).scrollIntoView());
      view.focus();
    },
    [editor],
  );
  if (!editor) return null;
  return (
    <>
      {!readOnly && (
        <BubbleMenu
          editor={editor}
          updateDelay={60}
          className={styles.bubbleHost}
          shouldShow={({ state, editor }) =>
            editor.isFocused &&
            !state.selection.empty &&
            !(state.selection instanceof CellSelection) &&
            !!state.doc.textBetween(state.selection.from, state.selection.to)
          }
          options={{ placement: 'top', offset: 10 }}
        >
          <div className={styles.formatBar}>
            <Toolbar editor={editor} openReference={openReference} />
          </div>
        </BubbleMenu>
      )}
      {!readOnly && (
        <Group gap="xs" className={styles.mediaRow}>
          <input type="file" hidden multiple ref={fileInput} aria-label="选择本地媒体"
            onChange={event => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              void insertFiles(editor, noteId, files, editor.state.selection.from, progress);
            }} />
          <MobileTools editor={editor} pick={()=>pick()} link={()=>setMobileLink(editor.getAttributes('link').href ?? '')}/>
          <Modal opened={mobileLink!==undefined} onClose={()=>setMobileLink(undefined)} title="链接" centered>
            <TextInput label="链接地址" value={mobileLink??''} onChange={e=>setMobileLink(e.currentTarget.value)}/>
            <Button mt="sm" disabled={!!mobileLink&&!/^https?:\/\//i.test(mobileLink)} onClick={()=>{
              if(mobileLink)editor.chain().focus().unsetMark('plainUrl').setLink({href:mobileLink}).run();
              else editor.chain().focus().unsetLink().run();
              setMobileLink(undefined);
            }}>{mobileLink?'应用链接':'移除链接'}</Button>
          </Modal>
          {uploads > 0 && <span role="status">正在上传媒体…</span>}
        </Group>
      )}
      {preview && <ImageViewer image={preview} close={()=>setPreview(undefined)}/>}
      <div ref={host} className={styles.blockHost} onPointerDown={e => {
        blankStart.current = e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
          ? { x: e.clientX, y: e.clientY } : null;
      }} onClick={e=>{
        if(e.target instanceof HTMLImageElement && e.target.closest('.tiptap') && !e.target.closest('a'))setPreview(e.target);
        const start = blankStart.current;
        blankStart.current = null;
        if (!start || readOnly || !editor.isEditable || editor.isDestroyed || e.defaultPrevented ||
            Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) return;
        const { view, state } = editor;
        const root = view.dom;
        if (view.composing || (e.target !== root && e.target !== root.parentElement && e.target !== host.current)) return;
        const last = state.doc.lastChild;
        if (!last) return;
        const element = view.nodeDOM(state.doc.content.size - last.nodeSize);
        if (!(element instanceof HTMLElement) || e.clientY < element.getBoundingClientRect().bottom) return;
        const tr = state.tr;
        if (last.type.name !== 'paragraph' || last.content.size)
          tr.insert(state.doc.content.size, state.schema.nodes.paragraph!.create());
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1)).setStoredMarks([]).scrollIntoView());
        view.focus();
      }}>
        <EditorContent editor={editor} className={styles.body} />
        <DocumentOutline editor={editor} />
        {!readOnly && <TableTools host={host} editor={editor} />}
        {!readOnly && (
          <BlockHandle editor={editor} boards={boards} openReference={openReference} pick={pick} />
        )}
      </div>
      {beforeComments}
      <ArticleComments noteId={noteId} names={people} canAttach={!readOnly} />
      {doc && <Comments editor={editor} noteId={noteId} />}
      <EditHistory editor={editor} noteId={noteId} shared={!!doc} readOnly={readOnly} />
      <FindPanel noteId={noteId} editor={editor} />
      {panel}
      {picking && !readOnly && <ReferencePicker editor={editor} close={() => setPicking(false)} />}
    </>
  );
}
