import { boardExtension } from './InlineBoard.tsx';
import { BubbleMenu } from '@tiptap/react/menus';
import { readDocument, prefix } from './documentFormat.ts';
import { useSlash } from './Slash.tsx';
import {
  Bold,
  Italic,
  Heading2,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  CodeXml,
  Pilcrow,
  Link2,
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
import { useState } from 'react';
import { Button, Group } from '@mantine/core';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Node } from '@tiptap/pm/model';
import type { DocumentDraft } from './useDocument.ts';
import styles from './BlockEditor.module.css';

function encode(doc: Node) {
  const lines: string[] = [];
  for (let i = 0; i < doc.childCount; i++) {
    const block = doc.child(i);
    if (
      block.type.name !== 'paragraph' ||
      block.childCount > 1 ||
      (block.firstChild && (!block.firstChild.isText || block.firstChild.marks.length))
    ) {
      return prefix + JSON.stringify(doc.toJSON());
    }
    lines.push(block.textContent);
  }
  const text = lines.join('\n');
  return text.startsWith(prefix) ? prefix + JSON.stringify(doc.toJSON()) : text;
}

const commands = [
  ['正文', 'paragraph', (e: Editor) => e.chain().focus().setParagraph().run()],
  ['标题', 'heading', (e: Editor) => e.chain().focus().toggleHeading({ level: 2 }).run()],
  ['列表', 'bulletList', (e: Editor) => e.chain().focus().toggleBulletList().run()],
  ['编号', 'orderedList', (e: Editor) => e.chain().focus().toggleOrderedList().run()],
  ['待办', 'taskList', (e: Editor) => e.chain().focus().toggleTaskList().run()],
  ['引用', 'blockquote', (e: Editor) => e.chain().focus().toggleBlockquote().run()],
  ['代码', 'codeBlock', (e: Editor) => e.chain().focus().toggleCodeBlock().run()],
  ['粗体', 'bold', (e: Editor) => e.chain().focus().toggleBold().run()],
  ['斜体', 'italic', (e: Editor) => e.chain().focus().toggleItalic().run()],
  ['删除线', 'strike', (e: Editor) => e.chain().focus().toggleStrike().run()],
] as const;

const icons = [Pilcrow, Heading2, List, ListOrdered, ListChecks, Quote, CodeXml, Bold, Italic, Strikethrough];
function Toolbar({ editor }: { editor: Editor }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => commands.map(([, name]) => e.isActive(name)),
  });
  const [url, setUrl] = useState<string | null>(null);
  const ok = url === '' || /^https?:\/\//i.test(url ?? '');
  return (
    <>
      <Group gap={3} className={styles.tools} aria-label="文本格式" role="group">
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
            error={!ok ? '仅支持 HTTP 或 HTTPS 地址' : undefined}
          />
          <Button
            disabled={!ok}
            onClick={() => {
              const chain = editor.chain().focus().extendMarkRange('link');
              if (!url) chain.unsetLink().run();
              else if (editor.state.selection.empty && !editor.isActive('link'))
                chain
                  .insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] })
                  .run();
              else chain.setLink({ href: url }).run();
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

type Props = {
  awareness?: Awareness;
  doc?: Doc;
  readOnly?: boolean;
  initial: DocumentDraft['content'];
  onChange: (patch: Partial<DocumentDraft>) => void;
};

export default function BlockEditor({ initial, onChange, doc, readOnly, awareness }: Props) {
  const { slash, panel } = useSlash();
  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [
        Markdown,
        slash,
        ...(awareness
          ? [Extension.create({ name: 'presence', addProseMirrorPlugins: () => [yCursorPlugin(awareness)] })]
          : []),
        ...(doc ? [boardExtension(doc), Collaboration.configure({ document: doc })] : []),
        StarterKit.configure({ ...(doc ? { undoRedo: false as const } : {}), link: { openOnClick: false } }),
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
      editorProps: { attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': '文档正文' } },
    },
    [readOnly, doc],
  );
  if (!editor) return null;
  return (
    <>
      {!readOnly && (
        <BubbleMenu editor={editor} options={{ placement: 'top', offset: 10 }}>
          <div className={styles.formatBar}>
            <Toolbar editor={editor} />
          </div>
        </BubbleMenu>
      )}
      <EditorContent editor={editor} className={styles.body} />
      {panel}
    </>
  );
}
