import { useEffect, useState } from 'react';
import { Button, Checkbox, Highlight, NativeSelect, Stack, Text } from '@mantine/core';
import { RotateCcw } from 'lucide-react';
import { spotlight, Spotlight, type SpotlightActionData } from '@mantine/spotlight';
import type { SearchHit } from '@ragdoc/contracts';
import { postJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';
import { currentSpaceId } from './api.ts';
import { useDocumentClick } from './useDocumentClick.ts';
import { openFind } from './findCommands.ts';
import { settleChanges } from './live.ts';
import type { UseDocumentResult } from './useDocument.ts';
import type { Space } from './Spaces.tsx';
import { formatUpdatedAt } from './format.ts';
import styles from './WorkspaceTools.module.css';

type Results = { hits: SearchHit[]; cursor?: string };
const all = { space: '', days: '', favoritesOnly: false };

export function GlobalSearch({ doc, defaults, spaces }: {
  doc: UseDocumentResult;
  defaults: SpotlightActionData[];
  spaces: Space[];
}) {
  const documentClick = useDocumentClick();
  const [input, setInput] = useState('');
  const query = input.trim();
  const [results, setResults] = useState<Results>({ hits: [] });
  const [loading, setLoading] = useState(false);
  const [cursor, setCursor] = useState('');
  const [filters, setFilters] = useState(all);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  function resetResults(nextQuery: string, nextFilters: typeof all) {
    setFilters(nextFilters);
    setResults({ hits: [] });
    setCursor('');
    setFailed(false);
    setLoading(!!nextQuery);
  }
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const next = await postJson<Results>('/api/note-search', {
          query, cursor,
          spaceId: filters.space === 'personal' ? null : filters.space || undefined,
          days: filters.days ? Number(filters.days) : undefined,
          favoritesOnly: filters.favoritesOnly,
        }, undefined, signal);
        if (!signal.aborted) setResults(prev => cursor ? { ...next, hits: [...prev.hits, ...next.hits] } : next);
      } catch {
        if (!signal.aborted) setFailed(true);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, cursor ? 0 : 140);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, cursor, filters, retry]);

  function address(hit: SearchHit) {
    return '/' + (hit.spaceId ? '?space=' + encodeURIComponent(hit.spaceId) : '') + '#' + hit.id;
  }

  async function select(hit: SearchHit) {
    spotlight.close();
    const crossSpace = (hit.spaceId ?? null) !== currentSpaceId();
    if (crossSpace && (!(await doc.saveNow()) || !(await settleChanges()))) {
      message.error('当前文档尚未保存，请稍后再试');
      return;
    }
    if (hit.snippet) openFind(hit.id, { query, replace: false }, crossSpace);
    if (crossSpace) {
      location.assign(address(hit));
    } else doc.selectNote(hit.id);
  }

  const actions: SpotlightActionData[] = results.hits.map(hit => ({
    id: hit.id,
    closeSpotlightOnTrigger: false,
    onClick: event => documentClick(event, address(hit), () => void select(hit)),
    children: (
      <Stack gap={3} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <Text size="xs" c="dimmed">{hit.space || '个人空间'} · {formatUpdatedAt(hit.updatedAt)} 修改</Text>
        <Highlight size="sm" fw={600} highlight={query}>{[hit.name, hit.name !== hit.title && hit.title].filter(Boolean).join(' · ')}</Highlight>
        {hit.preview && <Text size="sm" c="dimmed" lineClamp={3}>{hit.preview}</Text>}
        {hit.snippet && <Highlight size="sm" lineClamp={3} c="dimmed" highlight={query}>{hit.snippet}</Highlight>}
      </Stack>
    ),
  }));
  if (failed) actions.push({
    id: 'retry', label: '搜索失败，点击重试', closeSpotlightOnTrigger: false,
    onClick: () => { setFailed(false); setLoading(true); setRetry(value => value + 1); },
  });
  else if (results.cursor) actions.push({
    id: 'more', label: loading ? '搜索中…' : '加载更多结果', closeSpotlightOnTrigger: false,
    onClick: () => { if (!loading) { setLoading(true); setCursor(results.cursor!); } },
  });
  const list = query ? actions : defaults.slice(0, 15);
  const filtered = !!(filters.space || filters.days || filters.favoritesOnly);
  return <Spotlight.Root size="lg" shortcut={null} scrollable maxHeight="55dvh"
    query={input} onQueryChange={value => {
      setInput(value);
      if (value.trim() === query) return;
      resetResults(value.trim(), value.trim() ? filters : all);
    }}>
    <Spotlight.Search placeholder="搜索文档名称、标题和正文" maxLength={200} aria-label="全局搜索" />
    {query && <div className={styles.searchFilters}>
      <NativeSelect size="xs" aria-label="搜索空间" value={filters.space}
        data={[{ value: '', label: '全部空间' }, { value: 'personal', label: '个人空间' },
          ...spaces.map(s => ({ value: s.id, label: s.name }))]}
        onChange={e => resetResults(query, { ...filters, space: e.currentTarget.value })} />
      <NativeSelect size="xs" aria-label="修改时间" value={filters.days}
        data={[{ value: '', label: '不限时间' }, { value: '1', label: '近 24 小时' },
          { value: '7', label: '近 7 天' }, { value: '30', label: '近 30 天' }]}
        onChange={e => resetResults(query, { ...filters, days: e.currentTarget.value })} />
      <Checkbox size="xs" label="仅收藏" checked={filters.favoritesOnly}
        onChange={e => resetResults(query, { ...filters, favoritesOnly: e.currentTarget.checked })} />
      <Button variant="subtle" size="compact-xs" leftSection={<RotateCcw size={13} />} aria-label="重置筛选"
        disabled={!filtered} onClick={() => resetResults(query, all)}>
        重置
      </Button>
    </div>}
    {list.length ? <Spotlight.ActionsList style={{marginInlineEnd: 0, minHeight: 0}}>
      {list.map(({ id, ...action }, index) => (
        <Spotlight.Action key={id} className={styles.searchHit} data-selected={query && index === 0 ? true : undefined} {...action} />
      ))}
    </Spotlight.ActionsList> : <Spotlight.Empty>
      {loading ? '搜索中…' : filtered ? '当前筛选条件下没有匹配的文档' : '未找到匹配的文档'}
    </Spotlight.Empty>}
  </Spotlight.Root>;
}
