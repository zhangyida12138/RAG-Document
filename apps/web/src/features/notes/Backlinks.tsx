import { useEffect, useRef, useState } from 'react';
import { Anchor, Badge, Button, Group, Loader, Text } from '@mantine/core';
import { ArrowUpRight, FileText, Link2 } from 'lucide-react';
import type { Backlink } from '@ragdoc/contracts';
import { requestJson } from '../../api/http.ts';
import styles from './PageReference.module.css';

type Results = { items: Backlink[]; cursor?: string };

export function Backlinks({ id, title, board }: { id: string; title: string; board: boolean }) {
  const sentinel = useRef<HTMLDivElement>(null);
  const [results, setResults] = useState<Results>({ items: [] });
  const [request, setRequest] = useState<{ cursor?: string }>();
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('ready');

  // Defer reading incoming links until the reader approaches the end of the document.
  useEffect(() => {
    let visible = false;
    let loaded = false;
    const refresh = () => {
      if (visible) setRequest({});
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      if (visible && !loaded) {
        loaded = true;
        refresh();
      }
    }, { rootMargin: '240px' });
    observer.observe(sentinel.current!);
    window.addEventListener('focus', refresh);
    return () => {
      observer.disconnect();
      window.removeEventListener('focus', refresh);
    };
  }, [id]);

  useEffect(() => {
    if (!request) return;
    let active = true;
    setStatus('loading');
    const query = request.cursor ? '?cursor=' + encodeURIComponent(request.cursor) : '';
    requestJson<Results>('/api/notes/' + id + '/backlinks' + query).then(page => {
      if (!active) return;
      setResults(prev => request.cursor ? { items: [...prev.items, ...page.items], cursor: page.cursor } : page);
      setStatus('ready');
    }).catch(() => {
      if (!active) return;
      if (!request.cursor) setResults({ items: [] });
      setStatus('error');
    });
    return () => { active = false; };
  }, [id, request]);

  return <>
    <div ref={sentinel} aria-hidden="true" className={styles.sentinel} />
    {(results.items.length > 0 || status === 'error') && (
      <section aria-label={board ? '谁引用了这张画板' : '谁引用了这篇文章'} className={styles.sources} data-board={board || undefined}>
        <Group gap={7} mb={10}>
          <Link2 size={17} className={styles.accent} />
          <Text fw={600} size="sm">{board ? '谁引用了这张画板' : '谁引用了这篇文章'}</Text>
          {!!results.items.length && <Badge variant="light" size="sm">{results.items.length}{results.cursor ? '+' : ''} 篇</Badge>}
          {status === 'loading' && <Loader size={14} />}
        </Group>
        <ul className={styles.sourceList}>
          {results.items.map(item => {
            const params = new URLSearchParams({ mention: id });
            if (item.spaceId) params.set('space', item.spaceId);
            return <li key={item.id}>
              <Anchor className={styles.source} underline="never"
                href={'/?' + params + '#' + item.id} target="_blank" rel="noopener">
                <span className={styles.file}><FileText size={17} /></span>
                <span className={styles.summary}>
                  <Text component="span" fw={600} size="sm" truncate>{item.title || '无标题文档'}</Text>
                  <Text component="span" size="xs" c="dimmed" truncate>
                    {item.space || '个人空间'} · {item.count} 处引用
                  </Text>
                  {(item.before || item.after) && <Text component="span" size="sm" c="dimmed" lineClamp={2}>
                    {item.before}<mark>{title || '无标题文档'}</mark>{item.after}
                  </Text>}
                </span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </Anchor>
            </li>;
          })}
        </ul>
        {status !== 'loading' && (status === 'error' || results.cursor) &&
          <Button size="compact-sm" variant="subtle" mt="xs" onClick={() =>
            setRequest(status === 'error' ? { ...request } : { cursor: results.cursor! })}>
            {status === 'error' ? '加载失败，点击重试' : '加载更多'}
          </Button>}
      </section>
    )}
  </>;
}
