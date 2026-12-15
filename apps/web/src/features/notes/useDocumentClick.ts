import { useEffect, useRef, type MouseEvent } from 'react';

export function openTab(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

// 等待第二次单击，避免双击时当前标签页也跟着导航。
export function useDocumentClick() {
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (event: MouseEvent, url: string, select: () => void) => {
    if ((event.shiftKey || event.altKey) && event.currentTarget instanceof HTMLAnchorElement) return;
    event.preventDefault();
    window.clearTimeout(timer.current);
    if (event.ctrlKey || event.metaKey) {
      if (event.detail < 2) openTab(url);
    } else if (event.detail === 2) openTab(url);
    else if (!event.detail) select();
    else timer.current = window.setTimeout(select, 320);
  };
}
