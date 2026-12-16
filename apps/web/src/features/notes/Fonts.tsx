import { message } from '../../components/message.tsx';
import { useState, useSyncExternalStore } from 'react';
import { Button, FileButton, Group, Stack, Text } from '@mantine/core';
import { useEditorState, type Editor } from '@tiptap/react';

const presets = [
  { label: '默认字体', family: '' },
  { label: '无衬线', family: 'system-ui, sans-serif' },
  { label: '宋体', family: 'SimSun, Songti SC, serif' },
  { label: '楷体', family: 'KaiTi, STKaiti, serif' },
  { label: '黑体', family: 'SimHei, Heiti SC, sans-serif' },
  { label: '等宽', family: 'Consolas, Menlo, monospace' },
];
type StoredFont = { family: string; label: string; file: File };
type LoadedFont = { family: string; label: string; face: FontFace };
let fonts: LoadedFont[] = [];
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function useFonts() {
  return useSyncExternalStore(subscribe, () => fonts);
}
function publish(next: LoadedFont[]) {
  fonts = next;
  listeners.forEach(listener => listener());
}

async function storage(change?: StoredFont | string): Promise<StoredFont[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('ragdoc-fonts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('fonts', { keyPath: 'family' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<StoredFont[]>((resolve, reject) => {
      const tx = db.transaction('fonts', change ? 'readwrite' : 'readonly');
      const store = tx.objectStore('fonts');
      const read = change ? undefined : store.getAll();
      if (typeof change === 'string') store.delete(change);
      else if (change) store.put(change);
      tx.oncomplete = () => resolve(read?.result ?? []);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function register({ label, family, file }: StoredFont, save = false) {
  const face = await new FontFace(family, await file.arrayBuffer()).load();
  if (save) await storage({ label, family, file });
  document.fonts.add(face);
  publish([...fonts, { label, family, face }]);
}
const ready = storage().then(async records => {
  for (const record of records) await register(record).catch(() => undefined);
}).catch(() => undefined);

export function FontSettings() {
  const loaded = useFonts();
  const [busy, setBusy] = useState(false);
  async function add(file: File | null) {
    if (!file) return;
    if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) return message.error('请选择 TTF、OTF、WOFF 或 WOFF2 文件');
    setBusy(true);
    try {
      await ready;
      const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const family = 'ragfont-' + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
      if (fonts.some(font => font.family === family)) return message.error('该字体已导入');
      await register({ family, label: file.name.replace(/\.[^.]+$/, ''), file }, true);
    } catch {
      message.error('无法导入，请检查字体文件、浏览器存储空间，并使用 HTTPS 或 localhost。');
    } finally {
      setBusy(false);
    }
  }
  async function remove(font: LoadedFont) {
    try {
      await storage(font.family);
      document.fonts.delete(font.face);
      publish(fonts.filter(f => f !== font));
    } catch {
      message.error('移除失败，请检查浏览器存储权限。');
    }
  }
  return (
    <Stack gap="sm">
      <Text size="sm">选中正文后，在浮动工具栏中选择字体。字体文件仅保存在本浏览器，其他设备需导入同一文件。移除后文字会使用备用字体。</Text>
      <FileButton accept=".ttf,.otf,.woff,.woff2" onChange={add}>
        {props => <Button {...props} loading={busy}>导入字体文件</Button>}
      </FileButton>
      <Text size="xs" c="dimmed">支持 TTF、OTF、WOFF 和 WOFF2</Text>
      {loaded.map(font => (
        <Group key={font.family} wrap="nowrap">
          <div style={{ flex: 1, minWidth: 0 }}>
            <Text truncate size="sm" c="dimmed">{font.label}</Text>
            <Text style={{ fontFamily: font.family }}>笔记示例 Aa 123</Text>
          </div>
          <Button variant="subtle" color="gray" onClick={() => remove(font)}>移除</Button>
        </Group>
      ))}
    </Stack>
  );
}

export function FontSizePicker({ editor }: { editor: Editor }) {
  const current = useEditorState({ editor, selector: ({ editor: e }) => e.getAttributes('textStyle').fontSize ?? '' });
  return (
    <select aria-label="文字大小" title="文字大小" value={current}
      style={{ width: 84, flexShrink: 0, border: 0, background: 'var(--mantine-color-body)', color: 'inherit', fontSize: 13 }}
      onChange={event => {
        const size = event.currentTarget.value;
        const chain = editor.chain().focus();
        if (size) chain.setFontSize(size).run();
        else chain.unsetFontSize().run();
      }}>
      {!sizes.some(s => s.size === current) && <option disabled value={current}>其他字号</option>}
      {sizes.map(({ size, label }) => <option key={size} value={size}>{label}</option>)}
    </select>
  );
}

const sizes = [
  { label: '默认字号', size: '' },
  { label: '12px', size: '12px' },
  { label: '14px', size: '14px' },
  { label: '16px', size: '16px' },
  { label: '18px', size: '18px' },
  { label: '20px', size: '20px' },
  { label: '24px', size: '24px' },
  { label: '28px', size: '28px' },
  { label: '32px', size: '32px' },
];

export function FontPicker({ editor }: { editor: Editor }) {
  const loaded = useFonts();
  const current = useEditorState({ editor, selector: ({ editor: e }) => e.getAttributes('textStyle').fontFamily ?? '' });
  return (
    <select aria-label="文字字体" title="文字字体" value={current}
      style={{ width: 98, flexShrink: 0, border: 0, background: 'var(--mantine-color-body)', color: 'inherit', fontSize: 13 }}
      onChange={event => {
        const family = event.currentTarget.value;
        const chain = editor.chain().focus();
        if (family) chain.setFontFamily(family).run();
        else chain.unsetFontFamily().run();
      }}>
      {![...presets, ...loaded].some(f => f.family === current) && (
        <option disabled value={current}>{current.startsWith('ragfont-') ? '字体未导入' : '其他字体'}</option>
      )}
      {[...presets, ...loaded].map(({ family, label }) =>
        <option key={family} value={family} style={{ fontFamily: family }}>{label}</option>)}
    </select>
  );
}
