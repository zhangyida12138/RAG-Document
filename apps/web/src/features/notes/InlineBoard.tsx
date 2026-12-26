import { orderedShapes } from './boardLayers.ts';
import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Modal, useComputedColorScheme } from '@mantine/core';
import { Maximize2, PenTool } from 'lucide-react';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import type * as Y from 'yjs';
import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import { fitBoard, paint, paintLink, imageCache, type Shape } from './boardModel.ts';
import { inlineBoard } from './boardNode.ts';
const Board = lazy(() => import('./Board.tsx'));

export function BoardThumbnail({doc, mapKey, height, readOnly}: {
  doc: Y.Doc; mapKey: string; height: number; readOnly: boolean;
}) {
  const dark = useComputedColorScheme('light') === 'dark';
  const canvas = useRef<HTMLCanvasElement>(null);
  const [empty, setEmpty] = useState(true);
  const layers = doc.getMap<string[]>('layers:' + mapKey);
  const shapes = doc.getMap<Shape>(mapKey);
  useEffect(() => {
    const el = canvas.current!;
    let frame = 0;
    function draw() {
      frame = 0;
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(devicePixelRatio, 2);
      el.width = Math.round(w * ratio);
      el.height = Math.round(h * ratio);
      const ctx = el.getContext('2d')!;
      const { scale, dx, dy } = fitBoard(shapes.values(), w, h);
      ctx.setTransform(scale * ratio, 0, 0, scale * ratio, dx * ratio, dy * ratio);
      ctx.lineWidth = 2;
      for (const shape of orderedShapes(shapes.values(), layers.get('order'))) {
        if (shape.tool === '连接') paintLink(ctx, shape, key => shapes.get(key), false, dark);
        else paint(ctx, shape, shape.tool === '图片' ? cache.get(shape.id) : undefined, dark);
      }
      setEmpty(!shapes.size);
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const cache = imageCache(doc.getMap<Uint8Array>('images:' + mapKey), schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(el);
    shapes.observe(schedule);
    layers.observe(schedule);
    return () => {
      cache.destroy();
      resize.disconnect();
      shapes.unobserve(schedule);
      layers.unobserve(schedule);
      cancelAnimationFrame(frame);
    };
  }, [shapes, layers, doc, mapKey, dark]);
  return (
    <>
        <canvas
          ref={canvas}
          aria-label="画板缩略图"
          style={{ display: 'block', width: '100%', height }}
        />
        {empty && (
          <span
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              fontSize: 14,
              color: '#586579',
              pointerEvents: 'none',
            }}
          >
            <PenTool size={17} />
            {readOnly ? '空白画板' : '双击编辑画板'}
          </span>
        )}
    </>
  );
}

function Preview({
  doc,
  id,
  readOnly,
  blockId,
  indent,
}: {
  blockId: string;
  indent: number;
  doc: Y.Doc;
  id: string;
  readOnly: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(false);
  function open() {
    trigger.current?.focus({ preventScroll: true });
    setOpened(true);
  }
  const label = readOnly ? '全屏查看画板' : '全屏编辑画板';
  return (
    <NodeViewWrapper
      data-block-id={blockId}
      data-indent={indent}
      style={{ marginInlineStart: Math.max(0, Math.min(6, indent || 0)) * 24 }}
      contentEditable={false}
    >
      <div
        onDoubleClick={open}
        style={{
          position: 'relative',
          margin: '16px 0',
          borderRadius: 14,
          overflow: 'hidden',
          border: '1px solid #e3e7ed',
          background: 'radial-gradient(var(--app-grid) 0.85px,transparent 1px) 0 0/18px 18px var(--app-workspace)',
          cursor: 'zoom-in',
          userSelect: 'none',
        }}
      >
        <BoardThumbnail doc={doc} mapKey={"board:" + id} height={220} readOnly={readOnly} />
        <ActionIcon
          ref={trigger}
          variant="white"
          color="gray"
          aria-label={label}
          title={label}
          onClick={open}
          style={{ position: 'absolute', right: 10, top: 10 }}
        >
          <Maximize2 size={16} />
        </ActionIcon>
      </div>
      <Modal
        fullScreen
        opened={opened}
        onClose={() => setOpened(false)}
        title={readOnly ? '画板 · 只读' : '画板'}
        closeButtonProps={{ 'aria-label': '关闭画板' }}
        styles={{
          content: { display: 'flex', flexDirection: 'column', height: '100dvh' },
          body: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 },
        }}
      >
        <Suspense fallback={<Loader/>}><Board doc={doc} boardId={id} readOnly={readOnly} /></Suspense>
      </Modal>
    </NodeViewWrapper>
  );
}

export function boardExtension(doc: Y.Doc, boards: boolean) {
  return inlineBoard.extend({
    addNodeView() {
      return ReactNodeViewRenderer(
        ({ node, editor }) => (
          <Preview
            blockId={node.attrs.blockId}
            indent={node.attrs.indent}
            key={node.attrs.id}
            doc={doc}
            id={node.attrs.id}
            readOnly={!boards || !editor.isEditable}
          />
        ),
        { stopEvent: () => true },
      );
    },
  });
}
