import { Comments, commentMarks } from './Comments.tsx';
import { ArticleComments } from './ArticleComments.tsx';
import { layout } from './layout.ts';
import { EditHistory } from './EditHistory.tsx';
import { FindPanel, findExtension } from './FindPanel.tsx';
import { SegmentedControl } from '@mantine/core';
import { EditorContent, useEditor } from '@tiptap/react';
import Collaboration from '@tiptap/extension-collaboration';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { Fragment, Slice } from '@tiptap/pm/model';
import { TableKit } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { useEffect, useState, type RefObject } from 'react';
import type * as Y from 'yjs';
import classes from './notes.module.css';

function Preview({ source }: { source: string }) {
  const editor = useEditor({
    extensions: [StarterKit, TableKit, TaskList, TaskItem, Markdown],
    editable: false,
    content: source,
    contentType: 'markdown',
  });
  useEffect(() => {
    editor?.commands.setContent(source, { contentType: 'markdown' });
  }, [editor, source]);
  return <EditorContent className={classes.markdownPreview} editor={editor} />;
}

export default function MarkdownPage({ noteId, doc, initial, readOnly, save, startBody, beforeComments }: {
  beforeComments?: React.ReactNode;
  noteId: string;
  doc?: Y.Doc;
  initial: string;
  readOnly: boolean;
  save: (value: string) => void;
  startBody: RefObject<(() => void) | null>;
}) {
  const [mode, setMode] = useState(readOnly ? '预览' : '编辑');
  const [source, setSource] = useState(initial);
  const editor = useEditor({
    extensions: [Document, Paragraph, Text, layout, findExtension, commentMarks, ...(doc ? [Collaboration.configure({ document: doc })] : [])],
    editable: !readOnly,
    content: doc ? undefined : {
      type: 'doc',
      content: initial.split('\n').map(text => ({
        type: 'paragraph', content: text ? [{ type: 'text', text }] : [],
      })),
    },
    editorProps: {
      attributes: { 'aria-label': 'Markdown 源码' },
      clipboardTextSerializer: slice => slice.content.textBetween(0, slice.content.size, '\n'),
      handlePaste(view, event) {
        const text = event.clipboardData?.getData('text/plain');
        if (!text) return false;
        const { schema, tr } = view.state;
        const lines = text.split(/\r\n?|\n/).map(line =>
          schema.node('paragraph', null, line ? schema.text(line) : undefined));
        view.dispatch(tr.replaceSelection(Slice.maxOpen(Fragment.fromArray(lines))).scrollIntoView());
        return true;
      },
    },
    onUpdate({ editor }) {
      const body = editor.state.doc;
      const value = body.textBetween(0, body.content.size, '\n');
      setSource(value);
      if (!doc) save(value);
    },
  }, [doc]);
  useEffect(() => {
    editor?.setEditable(!readOnly, false);
    startBody.current = () => {
      setMode('编辑');
      editor?.commands.focus('start');
    };
    return () => { startBody.current = null; };
  }, [editor, readOnly, startBody]);
  return (
    <>
      {editor && doc && <Comments editor={editor} noteId={noteId} source={mode === '编辑'} showSource={() => setMode('编辑')} />}
      {editor && <EditHistory editor={editor} noteId={noteId} markdown shared={!!doc} readOnly={readOnly} />}
      {editor && <FindPanel editor={editor} noteId={noteId} mode={mode} setMode={setMode} />}
      <SegmentedControl data={['编辑', '预览']} value={mode} onChange={setMode} size="xs" mb="md" />
      <EditorContent hidden={mode !== '编辑'} className={classes.markdownSource} editor={editor} />
      {mode === '预览' && <Preview source={source} />}
      {beforeComments}
      <ArticleComments noteId={noteId} />
    </>
  );
}
