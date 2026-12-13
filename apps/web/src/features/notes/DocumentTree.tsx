import { useCan } from './permissions.ts';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useLocalStorage } from '@mantine/hooks';
import { postJson } from '../../api/http.ts';
import { changeNode, spaceId } from './api.ts';
import {
  Folder,
  FolderPlus,
  FilePlus2,
  Ellipsis,
  Pencil,
  Trash2,
  FileText,
  PenTool,
  RotateCw,
} from 'lucide-react';
import { Modal, Menu, TextInput, ActionIcon, UnstyledButton } from '@mantine/core';
import { useMemo, useState } from 'react';
import type { CSSProperties, DragEvent } from 'react';

import { Alert, Button, Group, NavLink, ScrollArea, Skeleton, Stack, Text } from '@mantine/core';

import { NOTE_MAX_DEPTH } from '@ragdoc/contracts';
import type { NoteSummary } from '@ragdoc/contracts';

import { AlertIcon, PlusIcon } from '../../components/icons.tsx';

import classes from './notes.module.css';

/** 每一级缩进的像素宽度：拖拽时横向位移按它换算层级，CSS 里按同一数值渲染缩进。 */
const INDENT_PX = 14;

export type DocumentTreeProps = {
  notes: NoteSummary[];
  activeId: string | null;
  status: 'loading' | 'ready' | 'error';
  errorMessage: string | null;
  readOnly?: boolean;
  creating: boolean;
  onChild: (id: string) => void;
  beforeDelete: () => Promise<boolean>;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onRetry: () => void;
  /** 拖拽落位后调用：parentId 为 null 表示顶层，index 为目标父级子列表里的插入位置。 */
  onMove?: (id: string, parentId: string | null, index: number) => void;
  /** 移动端抽屉里选中文档后关闭抽屉 */
  onNavigate?: () => void;
};

/** 扁平化后的一行：depth 用于渲染缩进，parentId 用于换算拖拽落点的兄弟序号。 */
type TreeRow = {
  note: NoteSummary;
  depth: number;
  parentId: string | null;
};

type DropTarget = {
  rowId: string;
  position: 'before' | 'after';
  /** 光标横向位移换算出的期望层级（最终还会被上一行层级与 NOTE_MAX_DEPTH 夹住）。 */
  depth: number;
};

function TreeSkeleton() {
  return (
    <Stack gap={6} p={4}>
      <Skeleton height={40} radius="md" />
      <Skeleton height={40} radius="md" />
      <Skeleton height={40} radius="md" />
    </Stack>
  );
}

/** 同级顺序：sort_order → created_at → id，与服务端 order by 一致。 */
function compareSiblings(a: NoteSummary, b: NoteSummary): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 把扁平的 notes 还原成 Notion 式的行序列：按 parentId 分组、组内排序后深度优先展开。
 *
 * - 父级不在列表里（已归档 / 数据断链）的行按顶层处理，否则整棵子树会从侧栏消失；
 * - visited 兜住脏数据里的环，避免无限递归。
 */
function flattenTree(notes: readonly NoteSummary[], collapsed: Set<string>): TreeRow[] {
  const knownIds = new Set(notes.map((note) => note.id));
  const childrenByParent = new Map<string | null, NoteSummary[]>();
  for (const note of notes) {
    const parentId = note.parentId !== null && knownIds.has(note.parentId) ? note.parentId : null;
    const bucket = childrenByParent.get(parentId);
    if (bucket === undefined) {
      childrenByParent.set(parentId, [note]);
    } else {
      bucket.push(note);
    }
  }
  for (const bucket of childrenByParent.values()) {
    bucket.sort(compareSiblings);
  }

  const rows: TreeRow[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number): void => {
    const bucket = childrenByParent.get(parentId);
    if (bucket === undefined) return;
    for (const note of bucket) {
      if (visited.has(note.id)) continue;
      visited.add(note.id);
      rows.push({ note, depth, parentId });
      if (!collapsed.has(note.id)) walk(note.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

/** candidateId 是否就是 ancestorId 或它的后代（不能把节点放进自己的子树里）。 */
function isSelfOrDescendant(notes: readonly NoteSummary[], ancestorId: string, candidateId: string): boolean {
  if (ancestorId === candidateId) return true;
  const byId = new Map(notes.map((note) => [note.id, note]));
  const seen = new Set<string>();
  let cursor = byId.get(candidateId);
  while (cursor !== undefined && cursor.parentId !== null) {
    if (cursor.parentId === ancestorId) return true;
    if (seen.has(cursor.parentId)) return false;
    seen.add(cursor.parentId);
    cursor = byId.get(cursor.parentId);
  }
  return false;
}

/**
 * 由「落点行 + 前/后 + 横向位移」推出 (parentId, index)：
 * - 纵向位置决定插到目标行之前还是之后；
 * - 缩进层级 = 横向位移 / INDENT_PX，上限是插入点上一行的 depth + 1，且不超过 NOTE_MAX_DEPTH；
 * - 往回找最近一层更浅的行作为父级，找不到就是顶层；
 * - index 只数目标父级下、位于插入点之前的兄弟（被拖动的行自身不计），与服务端 clamp 语义一致。
 */
function resolveDrop(
  rows: readonly TreeRow[],
  draggedId: string,
  target: DropTarget,
): {
  parentId: string | null;
  index: number;
} {
  const targetIndex = rows.findIndex((row) => row.note.id === target.rowId);
  const insertion = Math.max(targetIndex, 0) + (target.position === 'after' ? 1 : 0);

  let previousDepth = -1;
  for (let i = insertion - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row === undefined || row.note.id === draggedId) continue;
    previousDepth = row.depth;
    break;
  }
  const depth = Math.min(Math.max(target.depth, 0), Math.min(previousDepth + 1, NOTE_MAX_DEPTH));

  let parentId: string | null = null;
  let parentDepth = -1;
  for (let i = insertion - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row === undefined || row.note.id === draggedId) continue;
    if (row.depth < depth) {
      parentId = row.note.id;
      parentDepth = row.depth;
      break;
    }
  }

  let index = 0;
  for (let i = 0; i < insertion; i += 1) {
    const row = rows[i];
    if (row === undefined || row.note.id === draggedId) continue;
    if (row.parentId === parentId && row.depth === (parentId === null ? 0 : parentDepth + 1)) {
      index += 1;
    }
  }
  return { parentId, index };
}

function rowClassName(isDragging: boolean, drop: 'before' | 'after' | undefined): string {
  const parts = [
    classes.treeItem,
    isDragging ? classes.treeDragging : undefined,
    drop === 'before' ? classes.treeDropBefore : undefined,
    drop === 'after' ? classes.treeDropAfter : undefined,
  ];
  return parts.filter((part): part is string => typeof part === 'string' && part.length > 0).join(' ');
}

/**
 * 侧栏文档树使用独立按钮控制分支折叠。
 * 长标题用 noWrap 截断，完整标题挂在 title 属性上（悬停可看）。
 *
 * 拖拽用原生 HTML5 API（不引入 dnd 库）：纵向位置 = 插到目标行前/后，
 * 横向位移 = 缩进层级；松手时把 (parentId, index) 交给 onMove，由上层乐观更新 + 落库。
 */
export function DocumentTree({
  notes,
  activeId,
  status,
  errorMessage,
  readOnly,
  creating,
  onSelect,
  onChild,
  beforeDelete,
  onCreate,
  onRetry,
  onMove,
  onNavigate,
}: DocumentTreeProps) {
  const can = useCan();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const [folded, setFolded] = useLocalStorage<string[]>({
    key: 'ragdoc.folds.' + (spaceId ?? 'personal'),
    defaultValue: [],
  });
  const collapsed = useMemo(() => new Set(folded), [folded]);
  const parents = useMemo(() => new Set(notes.map((n) => n.parentId)), [notes]);
  const rows = useMemo(() => flattenTree(notes, collapsed), [notes, collapsed]);
  function toggle(id: string) {
    setFolded((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]));
  }
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ op: 'rename' | 'create' | 'archive'; note?: NoteSummary } | null>(
    null,
  );
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const display = (note: NoteSummary) => note.name ?? note.title;
  function show(op: 'rename' | 'create' | 'archive', note?: NoteSummary) {
    setMenu(null);
    setError('');
    setName(op === 'rename' && note ? display(note) : '');
    setDialog({ op, note });
  }
  function reveal(id?: string) {
    setFolded((prev) => prev.filter((key) => key !== 'root' && key !== id));
  }
  async function submit() {
    if (!dialog || busy) return;
    const { op, note } = dialog;
    setBusy(true);
    try {
      if (op === 'archive' && note && !note.folder) {
        if (activeId === note.id && !(await beforeDelete())) throw Error('仍有改动等待保存');
        await postJson('/api/notes/' + note.id + '/members', { operation: 'archive' });
        if (activeId === note.id) {
          location.reload();
          return;
        }
      } else if (op === 'create') {
        await changeNode({ op, name, parentId: note?.id ?? null });
        reveal(note?.id);
      } else if (note) await changeNode({ op, id: note.id, name });
      setDialog(null);
      onRetry();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const draggable = onMove !== undefined;

  /** 由鼠标位置换算出落点：纵向一半分前后，横向每 INDENT_PX 一级。 */
  function readDropTarget(event: DragEvent<HTMLElement>, row: TreeRow): DropTarget {
    const rect = event.currentTarget.getBoundingClientRect();
    const position: 'before' | 'after' = event.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
    const offsetX = Math.max(event.clientX - rect.left, 0);
    return { rowId: row.note.id, position, depth: Math.round(offsetX / INDENT_PX) };
  }

  function handleDragStart(event: DragEvent<HTMLElement>, note: NoteSummary): void {
    if (!draggable || (note.sharedRole && !note.spaceId)) {
      event.preventDefault();
      return;
    }
    setDraggingId(note.id);
    setDropTarget(null);
    event.dataTransfer.effectAllowed = 'move';
    // Firefox 只有 setData 之后才会真正开始拖拽
    event.dataTransfer.setData('text/plain', note.id);
  }

  function handleDragOver(event: DragEvent<HTMLElement>, row: TreeRow): void {
    if (draggingId === null || draggingId === row.note.id) return;
    // 拖进自己的子树是非法操作：不给落点反馈，服务端也会返回 NOTE_TREE_INVALID
    if (isSelfOrDescendant(notes, draggingId, row.note.id)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(readDropTarget(event, row));
  }

  function handleDrop(event: DragEvent<HTMLElement>, row: TreeRow): void {
    event.preventDefault();
    const draggedId = draggingId;
    setDraggingId(null);
    setDropTarget(null);
    if (draggedId === null || onMove === undefined) return;
    if (draggedId === row.note.id || isSelfOrDescendant(notes, draggedId, row.note.id)) return;
    const move = resolveDrop(rows, draggedId, readDropTarget(event, row));
    onMove(draggedId, move.parentId, move.index);
  }

  function handleDragEnd(): void {
    setDraggingId(null);
    setDropTarget(null);
  }

  return (
    <Stack gap="sm" className={classes.tree}>
      <Group justify="space-between" gap="xs" wrap="nowrap" className={classes.treeHeader}>
        <UnstyledButton
          aria-expanded={!collapsed.has('root')}
          onClick={() => toggle('root')}
          aria-label={collapsed.has('root') ? '展开知识库' : '收起知识库'}
        >
          <Group gap={5} c="var(--app-muted)">
            {collapsed.has('root') ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            <Text size="xs" fw={600}>
              知识库
            </Text>
          </Group>
        </UnstyledButton>
        <Group gap={2}>
          {!readOnly && can('folders') && (
            <ActionIcon
              aria-label="新建知识库"
              title="新建知识库"
              size="sm"
              color="gray"
              variant="subtle"
              onClick={() => show('create')}
            >
              <FolderPlus size={15} />
            </ActionIcon>
          )}
          <ActionIcon
            aria-label="刷新列表"
            title="刷新列表"
            variant="subtle"
            size="sm"
            color="gray"
            onClick={onRetry}
          >
            <RotateCw size={13} />
          </ActionIcon>
          {!readOnly && can('create') && (
            <ActionIcon
              aria-label="新建文档"
              title="新建文档"
              size="sm"
              color="gray"
              variant="subtle"
              disabled={readOnly}
              loading={creating}
              onClick={() => {
                reveal();
                onCreate();
              }}
            >
              <PlusIcon size={15} />
            </ActionIcon>
          )}
        </Group>
      </Group>

      {!collapsed.has('root') && (
        <ScrollArea className={classes.treeScroll} type="hover" offsetScrollbars>
          {status === 'loading' ? <TreeSkeleton /> : null}

          {status === 'error' ? (
            <Alert
              variant="light"
              color="red"
              icon={<AlertIcon size={16} />}
              title="文档列表加载失败"
              role="alert"
            >
              <Stack gap="xs" align="flex-start">
                <Text size="xs">{errorMessage ?? '请稍后重试。'}</Text>
                <Button size="compact-xs" variant="light" onClick={onRetry}>
                  重试
                </Button>
              </Stack>
            </Alert>
          ) : null}

          {status === 'ready' && rows.length === 0 ? (
            <Stack gap={4} align="center" className={classes.treeEmpty}>
              <Text size="sm" fw={500}>
                还没有文档
              </Text>
            </Stack>
          ) : null}

          {status === 'ready' && rows.length > 0 ? (
            <Stack gap={2} className={classes.treeList}>
              {rows.map((row) => {
                const item = row.note;
                const writable =
                  (can('create') || can('folders') || can('rename') || can('archive')) &&
                  !readOnly &&
                  !(!item.spaceId && item.sharedRole) &&
                  item.sharedRole !== 'reader';
                const label = display(item);
                const isDragging = row.note.id === draggingId;
                const drop = dropTarget?.rowId === row.note.id ? dropTarget.position : undefined;
                // 缩进走 CSS 变量：具体像素值由 notes.module.css 决定，组件只给层级
                const style = { '--row-depth': row.depth } as CSSProperties;
                return (
                  <div
                    key={row.note.id}
                    className={classes.branch}
                    style={style}
                    onContextMenu={(event) => {
                      if (!writable) return;
                      event.preventDefault();
                      setMenu(item.id);
                    }}
                    onKeyDown={(event) => {
                      if (writable && event.shiftKey && event.key === 'F10') {
                        event.preventDefault();
                        setMenu(item.id);
                      }
                    }}
                  >
                    {parents.has(row.note.id) ? (
                      <ActionIcon
                        aria-label={(collapsed.has(row.note.id) ? '展开' : '收起') + label}
                        aria-expanded={!collapsed.has(row.note.id)}
                        variant="subtle"
                        color="gray"
                        size="xs"
                        onClick={() => toggle(row.note.id)}
                      >
                        {collapsed.has(row.note.id) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      </ActionIcon>
                    ) : (
                      <span />
                    )}
                    <NavLink
                      component="button"
                      type="button"
                      variant="light"
                      active={row.note.id === activeId}
                      aria-current={row.note.id === activeId ? 'true' : undefined}
                      noWrap
                      className={rowClassName(isDragging, drop)}
                      classNames={{ label: classes.treeItemLabel }}
                      leftSection={
                        item.folder ? (
                          <Folder size={16} />
                        ) : row.note.board ? (
                          <PenTool size={16} />
                        ) : (
                          <FileText size={16} />
                        )
                      }
                      label={(row.note.sharedRole ? '共享 · ' : '') + label}
                      rightSection={
                        item.mine && !item.published ? (
                          <Text size="xs" c="dimmed">
                            草稿
                          </Text>
                        ) : undefined
                      }

                      title={label}

                      draggable={draggable && !(!item.spaceId && item.sharedRole)}
                      onDragStart={(event) => {
                        handleDragStart(event, row.note);
                      }}
                      onDragOver={(event) => {
                        handleDragOver(event, row);
                      }}
                      onDrop={(event) => {
                        handleDrop(event, row);
                      }}
                      onDragEnd={handleDragEnd}
                      onClick={() => {
                        if (item.folder) {
                          toggle(item.id);
                          return;
                        }
                        onSelect(row.note.id);
                        onNavigate?.();
                      }}
                    />
                    {writable && (
                      <Menu
                        opened={menu === item.id}
                        onChange={(v) =>
                          setMenu((current) => (v ? item.id : current === item.id ? null : current))
                        }
                        position="bottom-end"
                        shadow="md"
                        width={166}
                        withinPortal
                      >
                        <Menu.Target>
                          <ActionIcon
                            className={classes.more}
                            aria-label={'更多操作 · ' + label}
                            variant="subtle"
                            color="gray"
                            size="xs"
                          >
                            <Ellipsis size={16} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          {can('create') && (
                            <Menu.Item
                              leftSection={<FilePlus2 size={15} />}
                              disabled={creating || row.depth >= NOTE_MAX_DEPTH}
                              onClick={() => {
                                reveal(item.id);
                                onChild(item.id);
                                onNavigate?.();
                              }}
                            >
                              新建子文档
                            </Menu.Item>
                          )}
                          {can('folders') && (
                            <Menu.Item
                              leftSection={<FolderPlus size={15} />}
                              disabled={row.depth >= NOTE_MAX_DEPTH}
                              onClick={() => show('create', item)}
                            >
                              新建子目录
                            </Menu.Item>
                          )}
                          {(can('create') || can('folders')) && (can('rename') || can('archive')) && (
                            <Menu.Divider />
                          )}
                          {can('rename') && (
                            <Menu.Item
                              leftSection={<Pencil size={15} />}
                              onClick={() => show('rename', item)}
                            >
                              重命名
                            </Menu.Item>
                          )}
                          {can('archive') && (
                            <Menu.Item
                              leftSection={<Trash2 size={15} />}
                              color="red"
                              onClick={() => show('archive', item)}
                            >
                              删除
                            </Menu.Item>
                          )}
                        </Menu.Dropdown>
                      </Menu>
                    )}
                  </div>
                );
              })}
            </Stack>
          ) : null}
        </ScrollArea>
      )}
      <Modal
        opened={!!dialog && can(dialog.op === 'create' ? 'folders' : dialog.op)}
        onClose={() => {
          if (!busy) setDialog(null);
        }}
        centered
        size="sm"
        title={
          dialog?.op === 'archive'
            ? '移入回收站'
            : dialog?.op === 'rename'
              ? '重命名'
              : dialog?.note
                ? '新建子目录'
                : '新建知识库'
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Stack>
            {dialog?.op === 'archive' && dialog.note ? (
              <Text size="sm">
                删除「{display(dialog.note)}」？
                {parents.has(dialog.note.id) && '下级内容会保留并显示在顶层。'}
              </Text>
            ) : (
              <TextInput
                data-autofocus
                label="名称"
                maxLength={200}
                value={name}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setName(e.currentTarget.value)}
              />
            )}
            {error && (
              <Text c="red" role="alert">
                {error}
              </Text>
            )}
            <Group justify="end">
              <Button variant="default" disabled={busy} onClick={() => setDialog(null)}>
                取消
              </Button>
              <Button
                type="submit"
                color={dialog?.op === 'archive' ? 'red' : undefined}
                loading={busy}
                disabled={dialog?.op !== 'archive' && !name.trim()}
              >
                {dialog?.op === 'archive' ? '确认删除' : dialog?.op === 'rename' ? '保存' : '创建'}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}
