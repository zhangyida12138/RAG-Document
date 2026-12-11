import { Group, Loader, Text } from '@mantine/core';

import { formatUpdatedAt } from './format.ts';
import type { SaveStatus } from './useDocument.ts';
import classes from './notes.module.css';

type StatusTone = 'muted' | 'busy' | 'ok' | 'danger';

type StatusView = {
  text: string;
  tone: StatusTone;
};

function describeSaveStatus(
  status: SaveStatus,
  dirty: boolean,
  savedAt: string | null,
  errorMessage: string | null,
  compact: boolean,
): StatusView {
  if (status === 'error') {
    return { text: errorMessage ?? '保存失败', tone: 'danger' };
  }
  if (status === 'saving') {
    return { text: '正在保存…', tone: 'busy' };
  }
  if (dirty) {
    return { text: '未保存', tone: 'busy' };
  }
  if (savedAt !== null) {
    const time = formatUpdatedAt(savedAt);
    return { text: compact || time.length === 0 ? '已保存' : `已保存 ${time}`, tone: 'ok' };
  }
  return { text: '尚无改动', tone: 'muted' };
}

export type SaveStatusIndicatorProps = {
  status: SaveStatus;
  dirty: boolean;
  savedAt: string | null;
  errorMessage: string | null;
  /** 顶部栏用紧凑模式：只留「已保存」，时间交给编辑区显示 */
  compact?: boolean;
};

/**
 * 保存状态指示器：顶部栏与编辑区共用同一份状态。
 * aria-live=polite 让读屏在状态变化时播报，但不打断正在输入的键盘焦点。
 */
export function SaveStatusIndicator({
  status,
  dirty,
  savedAt,
  errorMessage,
  compact = false,
}: SaveStatusIndicatorProps) {
  const view = describeSaveStatus(status, dirty, savedAt, errorMessage, compact);

  return (
    <Group gap={6} wrap="nowrap" className={classes.status} role="status" aria-live="polite">
      {status === 'saving' ? <Loader size={12} color="brand" /> : null}
      {status === 'saving' ? null : (
        <span className={classes.statusDot} data-tone={view.tone} aria-hidden="true" />
      )}
      <Text
        size="xs"
        className={classes.statusText}
        c={view.tone === 'danger' ? 'var(--mantine-color-red-6)' : 'var(--app-muted)'}
      >
        {view.text}
      </Text>
    </Group>
  );
}
