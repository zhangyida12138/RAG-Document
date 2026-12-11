import { useEffect, useRef } from 'react';

import { Alert, Button, Group, Skeleton, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { NOTE_CONTENT_MAX_LENGTH, NOTE_DEFAULT_TITLE, NOTE_TITLE_MAX_LENGTH } from '@ragdoc/contracts';

import { AlertIcon, PlusIcon } from '../../components/icons.tsx';
import { formatUpdatedAt } from './format.ts';
import { SaveStatusIndicator } from './SaveStatusIndicator.tsx';
import type { ActiveStatus, DocumentDraft, SaveStatus } from './useDocument.ts';
import classes from './notes.module.css';

export type EditorPaneProps = {
  activeStatus: ActiveStatus;
  draft: DocumentDraft | null;
  activeError: string | null;
  saveStatus: SaveStatus;
  saveError: string | null;
  savedAt: string | null;
  dirty: boolean;
  creating: boolean;
  onChange: (patch: Partial<DocumentDraft>) => void;
  onSave: () => void;
  onCreate: () => void;
};

const MOD_KEY_LABEL = 'Ctrl/⌘+S';

/** 只用 Mantine 组件：多行正文用 Textarea，块编辑器（Tiptap/Yjs）留给下一阶段。 */
export function EditorPane({
  activeStatus,
  draft,
  activeError,
  saveStatus,
  saveError,
  savedAt,
  dirty,
  creating,
  onChange,
  onSave,
  onCreate,
}: EditorPaneProps) {
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const canSave = activeStatus === 'ready' && draft !== null;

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
          <Alert
            variant="light"
            color="red"
            icon={<AlertIcon size={16} />}
            title="无法打开这篇文档"
            role="alert"
          >
            <Stack gap="sm" align="flex-start">
              <Text size="sm">{activeError ?? '请从左侧选择其他文档。'}</Text>
              <Button
                size="compact-sm"
                variant="light"
                leftSection={<PlusIcon size={14} />}
                loading={creating}
                onClick={onCreate}
              >
                新建文档
              </Button>
            </Stack>
          </Alert>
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
              <Text fw={600}>还没有打开任何文档</Text>
              <Text size="sm" c="var(--app-muted)" ta="center">
                新建一篇文档开始记录，标题与正文会在停止输入后自动保存。
              </Text>
              <Button
                leftSection={<PlusIcon size={14} />}
                loading={creating}
                onClick={onCreate}
                mt={4}
              >
                新建文档
              </Button>
            </Stack>
          </div>
        </div>
      </section>
    );
  }

  const savedTime = savedAt === null ? '' : formatUpdatedAt(savedAt);

  return (
    <section className={classes.editor} aria-label="文档编辑区">
      <div className={classes.editorInner}>
        <div className={classes.editorSurface}>
          <div className={classes.editorMeta}>
            <SaveStatusIndicator
              status={saveStatus}
              dirty={dirty}
              savedAt={savedAt}
              errorMessage={saveError}
            />
            <Group gap="xs" wrap="nowrap">
              <Text size="xs" c="var(--app-muted)" visibleFrom="sm">
                {MOD_KEY_LABEL} 立即保存
              </Text>
              <Button size="compact-xs" variant="subtle" onClick={onSave}>
                保存
              </Button>
            </Group>
          </div>

          <TextInput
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

          {saveStatus === 'error' && saveError !== null ? (
            <Alert variant="light" color="red" role="alert" mt="xs" icon={<AlertIcon size={16} />}>
              <Text size="xs">{saveError}内容仍保留在编辑区，可再次保存。</Text>
            </Alert>
          ) : null}

          <div className={classes.bodyWrap}>
            <Textarea
              value={draft.content}
              onChange={(event) => {
                onChange({ content: event.currentTarget.value });
              }}
              placeholder="从这里开始写…"
              aria-label="文档正文"
              maxLength={NOTE_CONTENT_MAX_LENGTH}
              autosize={false}
              variant="unstyled"
              classNames={{ input: classes.bodyInput }}
            />
          </div>
        </div>

        {savedTime.length === 0 ? null : (
          <Text size="xs" c="var(--app-muted)" ta="center">
            最后保存：{savedTime}
          </Text>
        )}
      </div>
    </section>
  );
}
