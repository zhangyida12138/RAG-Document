import { useEffect, useRef, useState } from 'react';
import { postJson, requestJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';

const endpoint = '/api/favorites';
type Favorites = { ids: string[] };

async function loadFavorites(key: string) {
  let legacy: unknown;
  try {
    legacy = JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    // Browser storage may be disabled. Server favorites are still available.
  }
  if (!Array.isArray(legacy)) return requestJson<Favorites>(endpoint);
  const ids = legacy.filter(id => typeof id === 'string' && /^[\da-f-]{36}$/i.test(id));
  let result: Favorites | undefined;
  // Import the oldest batch first. A retry never overwrites an explicit change.
  while (ids.length) {
    result = await postJson<Favorites>(endpoint, { importIds: ids.splice(-100) });
  }
  try {
    localStorage.removeItem(key);
  } catch {
    // The import is idempotent.
  }
  return result ?? requestJson<Favorites>(endpoint);
}

export function useFavorites(key: string, id: string | null) {
  const [stars, setStars] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const sequence = useRef(0);
  const writing = useRef(false);

  function refreshStars() {
    if (writing.current) return;
    const version = ++sequence.current;
    void loadFavorites(key).then(({ ids }) => {
      if (version !== sequence.current) return;
      setStars(ids);
      setReady(true);
      setFailed(false);
    }).catch(() => {
      if (version === sequence.current) setFailed(true);
    });
  }
  useEffect(() => {
    const sync = new BroadcastChannel('ragdoc.favorites');
    channel.current = sync;
    sync.onmessage = refreshStars;
    refreshStars();
    window.addEventListener('focus', refreshStars);
    window.addEventListener('online', refreshStars);
    return () => {
      sequence.current++;
      window.removeEventListener('focus', refreshStars);
      window.removeEventListener('online', refreshStars);
      sync.close();
      channel.current = null;
    };
  }, [key]);

  async function toggleStar() {
    if (!id || writing.current) return;
    if (failed || !ready) return refreshStars();
    const version = ++sequence.current;
    writing.current = true;
    setSaving(true);
    try {
      const result = await postJson<Favorites>(endpoint, { id, starred: !stars.includes(id) });
      if (version === sequence.current) setStars(result.ids);
      channel.current?.postMessage('changed');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return { stars, toggleStar, refreshStars, starBusy: saving || (!ready && !failed), starFailed: failed };
}
