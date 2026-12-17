import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import { ErrorMessage } from '../../components/message.tsx';
import { Readers } from './Readers.tsx';
import { useCan } from './permissions.ts';
import { spaceId } from './api.ts';
import { useLive, settleChanges } from './live.ts';
import { lazy, Suspense, useEffect, useRef } from 'react';

import { Button, Group, Portal, Skeleton, Stack, Text, TextInput } from '@mantine/core';
import { NOTE_DEFAULT_TITLE, NOTE_TITLE_MAX_LENGTH } from '@ragdoc/contracts';

import { PlusIcon } from '../../components/icons.tsx';
import { formatUpdatedAt } from './format.ts';
import { SaveStatusIndicator } from './SaveStatusIndicator.tsx';
import type { ActiveStatus, DocumentDraft, SaveStatus } from './useDocument.ts';
import classes from './notes.module.css';

export type EditorPaneProps = {
  noteId: string;
  ancestors?: { id: string; title: string; folder?: boolean; name?: string }[];
  onNavigate?: (id: string) => void;
  activeStatus: ActiveStatus;
  draft: DocumentDraft | null;
  activeError: string | null;
  saveStatus: SaveStatus;
  saveError: string | null;
  savedAt: string | null;
  dirty: boolean;
  readOnly?: boolean;
  creating: boolean;
  onChange: (patch: Partial<DocumentDraft>) => void;
  onRetry: () => void;
  onSave: () => void;
  onCreate: () => void;
};

const MarkdownPage = lazy(() => import('./MarkdownPage.tsx'));
const Board = lazy(() => import('./Board.tsx'));
const BlockEditor = lazy(() => import('./BlockEditor.tsx'));

export function EditorPane({
  noteId,
  ancestors,
  onNavigate,
  activeStatus,
  draft,
  activeError,
  saveStatus,
  saveError,
  savedAt,
  dirty,
  readOnly,
  creating,
  onChange,
  onRetry,
  onSave,
  onCreate,
}: EditorPaneProps) {
  const can = useCan();
  const live = useLive(draft?.liveId);
  const startBody = useRef<(() => void) | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const canSave = can('edit') && live.room?.role !== 'reader' && activeStatus === 'ready' && draft !== null;

  // Ctrl/Cmd+S：只有确实会触发保存时才拦截浏览器默认行为，输入法组合期间不响应
  useEffect(() => {
    if (!canSave) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      if (event.isComposing || event.key.toLowerCase() !== 's') {
        return;
      }
      event.preventDefault();
      void settleChanges();
      onSaveRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [canSave]);

  if (activeStatus === 'loading') {
    return (
      <section className={classes.editor} aria-busy="true" aria-label="正在载入文档">
        <div className={classes.editorInner}>
          <Skeleton height={34} width="45%" radius="sm" />
          <Skeleton height={18} width="30%" radius="sm" />
          <Skeleton height={240} radius="md" />
        </div>
      </section>
    );
  }

  if (activeStatus === 'error') {
    return (
      <section className={classes.editor} aria-label="文档加载失败">
        <div className={classes.editorInner}>
          <ErrorMessage text={activeError || "无法打开这篇文档"} />
          <Stack gap="sm" align="flex-start">
              <Button onClick={onRetry}>重新加载文档</Button>
              {!readOnly && can('create') && (
                <Button
                  size="compact-sm"
                  variant="light"
                  leftSection={<PlusIcon size={14} />}
                  disabled={readOnly}
                  loading={creating}
                  onClick={onCreate}
                >
                  新建文档
                </Button>
              )}
            </Stack>

        </div>
      </section>
    );
  }

  if (draft === null) {
    return (
      <section className={classes.editor} aria-label="工作区为空">
        <div className={classes.editorInner}>
          <div className={classes.editorPlaceholder}>
            <Stack gap={8} align="center" maw={420}>
              <Text size="sm" c="var(--app-muted)" ta="center">
                {readOnly ? '暂无页面' : ''}
              </Text>
              {!readOnly && can('create') && (
                <Button
                  leftSection={<PlusIcon size={14} />}
                  disabled={readOnly}
                  loading={creating}
                  onClick={onCreate}
                  mt={4}
                >
                  新建文档
                </Button>
              )}
            </Stack>
          </div>
        </div>
      </section>
    );
  }

  const savedTime = savedAt === null ? '' : formatUpdatedAt(savedAt);

  return (
    <section className={classes.editor} data-board={live.room?.board || undefined} aria-label="文档编辑区">
      <div className={classes.editorInner} style={live.room?.board ? { maxWidth: '100%' } : undefined}>
        <div className={classes.editorSurface}>
          <Readers online={live.online} />
          {live.warning && <ErrorMessage text="本地草稿读写失败，请保持页面打开并确认服务器已保存。" />}
          {!!live.otherPending.length && (
            <Button variant="light" color="orange" size="compact-xs"
              onClick={() => onNavigate?.(live.otherPending[0]!)}>
              还有 {live.otherPending.length} 篇文档待保存，查看
            </Button>
          )}
          <Portal target="#save-feedback">
            {saveStatus === "error" && canSave ? (
              <Button size="compact-xs" variant="light" onClick={onSave}>重试保存</Button>
            ) : draft.liveId && !dirty && saveStatus !== "saving" ? (
              <Text
                size="xs"
                c={live.blocked ? 'red' : 'var(--app-muted)'}
                role="status"
                title={live.online.map((p) => p.name).join('、')}
              >
                {live.blocked ? '已断开' : live.status}

                {live.room?.role === 'reader' ? '· 只读' : ''}
              </Text>
            ) : (
              <SaveStatusIndicator
                status={saveStatus}
                dirty={dirty}
                savedAt={savedAt}
                errorMessage={null}
                compact
              />
            )}
          </Portal>

          {ancestors && ancestors.length > 0 && (
            <Group gap={0} mt="xs" aria-label="上级目录">
              {ancestors.map((n) =>
                n.folder ? (
                  <Text key={n.id} size="xs" c="dimmed" px={6}>
                    {n.name ?? n.title} ›
                  </Text>
                ) : (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="gray"
                    key={n.id}
                    onClick={() => onNavigate?.(n.id)}
                  >
                    {n.name ?? n.title} ›
                  </Button>
                ),
              )}
            </Group>
          )}
          <TextInput
            readOnly={
              !can('edit') ||
              live.blocked ||
              (!!draft.liveId && draft.role !== 'owner' && !(spaceId && draft.role === 'editor'))
            }
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.currentTarget.readOnly || !startBody.current) return;
              e.preventDefault();
              startBody.current();
            }}
            value={draft.title}
            onChange={(event) => {
              onChange({ title: event.currentTarget.value });
            }}
            placeholder={NOTE_DEFAULT_TITLE}
            aria-label="文档标题"
            maxLength={NOTE_TITLE_MAX_LENGTH}
            variant="unstyled"
            classNames={{ input: classes.titleInput }}
            mt="sm"
          />

          <ErrorMessage text={saveStatus === "error" ? (saveError || "保存失败") + " 内容仍保留在编辑区。" : null} />

          <Suspense fallback={<Skeleton height={200} />}>
            {live.blocked ? (
              <Stack align="flex-start">
                <ErrorMessage text={live.status} />
                <Group>
                  <Button onClick={live.retry}>重新连接</Button>
                  {live.exportDraft && <Button variant="light" onClick={live.exportDraft}>导出 Yjs 草稿</Button>}
                </Group>
              </Stack>
            ) : draft.liveId && !live.room ? (
              <Skeleton height={240} />
            ) : typeof draft.content === 'string' && draft.content.startsWith(MARKDOWN_PREFIX) ? (
              <MarkdownPage noteId={noteId} doc={live.room?.doc} initial={draft.content.slice(MARKDOWN_PREFIX.length)}
                readOnly={!!readOnly || !can('edit') || live.room?.role === 'reader'}
                save={value => onChange({ content: MARKDOWN_PREFIX + value })} startBody={startBody} />
            ) : live.room?.board ? (
              <Board noteId={noteId}
                doc={live.room.doc}
                readOnly={!can('board') || !can('edit') || live.room.role === 'reader'}
              />
            ) : (
              <BlockEditor
                noteId={noteId}
                startBody={startBody}
                awareness={live.room?.awareness}
                doc={live.room?.doc}
                readOnly={!can('edit') || live.room?.role === 'reader'}
                initial={draft.content}
                onChange={onChange}
              />
            )}
          </Suspense>
        </div>

        {draft.liveId || savedTime.length === 0 ? null : (
          <Text size="xs" c="var(--app-muted)" ta="center">
            最后保存：{savedTime}
          </Text>
        )}
      </div>
    </section>
  );
}
