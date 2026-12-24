import { useEffect, useState } from 'react';
import { Highlight, Stack, Text } from '@mantine/core';
import { spotlight, Spotlight, type SpotlightActionData } from '@mantine/spotlight';
import type { SearchHit } from '@ragdoc/contracts';
import { postJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';
import { currentSpaceId } from './api.ts';
import { useDocumentClick } from './useDocumentClick.ts';
import { openFind } from './findCommands.ts';
import { settleChanges } from './live.ts';
import type { UseDocumentResult } from './useDocument.ts';

type Results = { hits: SearchHit[]; cursor?: string };

export function GlobalSearch({ doc, defaults }: { doc: UseDocumentResult; defaults: SpotlightActionData[] }) {
  const documentClick = useDocumentClick();
  const [input, setInput] = useState('');
  const query = input.trim();
  const [results, setResults] = useState<Results>({ hits: [] });
  const [loading, setLoading] = useState(false);
  const [cursor, setCursor] = useState('');
  useEffect(() => {
    if (!query) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const next = await postJson<Results>('/api/note-search', { query, cursor });
        if (active) setResults(prev => cursor ? { ...next, hits: [...prev.hits, ...next.hits] } : next);
      } catch (error) {
        if (active) message.error((error as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    }, cursor ? 0 : 140);
    return () => { active = false; clearTimeout(timer); };
  }, [query, cursor]);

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
        <Text size="xs" c="dimmed">{hit.space || '个人空间'}</Text>
        <Highlight size="sm" fw={600} highlight={query}>{[hit.name, hit.name !== hit.title && hit.title].filter(Boolean).join(' · ')}</Highlight>
        {hit.preview && <Text size="sm" c="dimmed" lineClamp={3}>{hit.preview}</Text>}
        {hit.snippet && <Highlight size="sm" lineClamp={3} c="dimmed" highlight={query}>{hit.snippet}</Highlight>}
      </Stack>
    ),
  }));
  if (results.cursor) actions.push({
    id: 'more', label: loading ? '搜索中…' : '加载更多结果', closeSpotlightOnTrigger: false,
    onClick: () => { if (!loading) { setLoading(true); setCursor(results.cursor!); } },
  });
  return <Spotlight size="lg" shortcut={null} scrollable maxHeight="60vh"
    searchProps={{ placeholder: '搜索所有空间的文档标题和正文', maxLength: 200, 'aria-label': '全局搜索' }}
    query={input} onQueryChange={value => {
      setInput(value);
      if (value.trim() === query) return;
      setResults({ hits: [] });
      setCursor('');
      setLoading(!!value.trim());
    }}
    nothingFound={loading ? '搜索中…' : '未找到匹配的文档'}
    filter={(_, items) => items} actions={query ? actions : defaults.slice(0,15)} />;
}
