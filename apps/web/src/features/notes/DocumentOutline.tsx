import { useEffect, useRef, useState } from 'react';
import { Portal } from '@mantine/core';
import { ListTree } from 'lucide-react';
import type { Editor } from '@tiptap/react';
import styles from './DocumentOutline.module.css';

type Heading = { pos: number; title: string; level: number };

export function DocumentOutline({ editor }: { editor: Editor }) {
  const [items, setItems] = useState<Heading[]>([]);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    function refresh() {
      const headings: Heading[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading' && node.textContent.trim())
          headings.push({ pos, title: node.textContent.trim(), level: node.attrs.level });
        return !node.isTextblock;
      });
      setItems(headings);
    }
    refresh();
    editor.on('update', refresh);
    return () => { editor.off('update', refresh); };
  }, [editor]);
  if (!items.length) return null;
  return (
    <Portal>
      <nav
        className={styles.rail}
        aria-label="文档目录"
        onPointerEnter={event => { if (event.pointerType === 'mouse') setOpen(true); }}
        onPointerLeave={event => {
          if (event.pointerType === 'mouse' && !event.currentTarget.contains(document.activeElement)) setOpen(false);
        }}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            trigger.current?.focus();
            setOpen(false);
          }
        }}
      >
        <button
          ref={trigger}
          className={styles.trigger}
          aria-label="切换文档目录"
          aria-expanded={open}
          onClick={event => setOpen(event.detail > 0 && matchMedia('(hover: hover)').matches ? true : !open)}
        >
          <ListTree size={18} />
        </button>
        {open && (
          <div className={styles.panel}>
            <strong>目录</strong>
            {items.map(({ pos, title, level }) => (
              <button
                key={pos}
                title={title}
                style={{ paddingLeft: 10 + (level - 1) * 14, fontWeight: level <= 2 ? 600 : 400 }}
                onClick={() => {
                  const target = editor.view.nodeDOM(pos);
                  if (target instanceof HTMLElement)
                    target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
                  setOpen(false);
                }}
              >
                {title}
              </button>
            ))}
          </div>
        )}
      </nav>
    </Portal>
  );
}
