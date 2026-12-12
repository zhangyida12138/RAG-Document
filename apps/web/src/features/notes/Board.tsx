import { useEffect, useRef, useState } from 'react';
import { Button, Group, Modal, Textarea } from '@mantine/core';
import * as Y from 'yjs';

const tools = ['选择', '平移', '画笔', '矩形', '椭圆', '箭头', '便签', '文字'] as const;
type Tool = (typeof tools)[number];
type Point = { x: number; y: number };
export type Shape = Point & {
  id: string;
  tool: Tool;
  w: number;
  h: number;
  color: string;
  points: Point[];
  text: string;
};
type Action = { start: Point; original: Shape; preview: Shape; moving: boolean; resizing: boolean };

function bounds(s: Shape) {
  return { x: Math.min(s.x, s.x + s.w), y: Math.min(s.y, s.y + s.h), w: Math.abs(s.w), h: Math.abs(s.h) };
}
export function paint(c: CanvasRenderingContext2D, s: Shape) {
  const { x, y, w, h, tool } = s;
  c.strokeStyle = s.color;
  c.fillStyle = s.color;
  c.lineWidth = 2.4;
  c.beginPath();
  if (tool === '画笔') {
    c.moveTo(x, y);
    for (const p of s.points) c.lineTo(x + p.x, y + p.y);
    c.stroke();
  } else if (tool === '箭头') {
    const a = Math.atan2(h, w);
    c.moveTo(x, y);
    c.lineTo(x + w, y + h);
    for (const offset of [-0.48, 0.48]) {
      c.moveTo(x + w, y + h);
      c.lineTo(x + w - 14 * Math.cos(a + offset), y + h - 14 * Math.sin(a + offset));
    }
    c.stroke();
  } else if (tool === '矩形') c.strokeRect(x, y, w, h);
  else if (tool === '椭圆') {
    c.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
    c.stroke();
  } else {
    if (tool === '便签') {
      c.fillStyle = '#fff2a8';
      c.fillRect(x, y, w, h);
      c.fillStyle = '#27241b';
    }
    c.font = '16px system-ui';
    s.text.split('\n').forEach((line, i) => c.fillText(line, x + 10, y + 24 + i * 22, Math.max(1, w - 20)));
  }
}
function box(s: Shape) {
  if (s.tool !== '画笔') return bounds(s);
  let x = 0,
    y = 0,
    r = 0,
    b = 0;
  for (const p of s.points) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    r = Math.max(r, p.x);
    b = Math.max(b, p.y);
  }
  return { x: s.x + x, y: s.y + y, w: r - x, h: b - y };
}

export function fitBoard(shapes: Y.Map<Shape>, width: number, height: number) {
  if (!shapes.size) return { scale: 1, dx: 0, dy: 0 };
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const shape of shapes.values()) {
    const b = box(shape);
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  const scale = Math.min(
    1,
    Math.max(1, width - 48) / Math.max(1, right - left),
    Math.max(1, height - 48) / Math.max(1, bottom - top),
  );
  return { scale, dx: (width - (left + right) * scale) / 2, dy: (height - (top + bottom) * scale) / 2 };
}

export default function Board({
  doc,
  readOnly,
  boardId,
}: {
  doc: Y.Doc;
  readOnly: boolean;
  boardId?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>('选择');
  const [color, setColor] = useState('#1664d9');
  const [editing, setEditing] = useState<Shape | null>(null);
  const [zoom, setZoom] = useState(100);
  const control = useRef({ zoom: (_factor: number) => {}, undo: () => {}, redo: () => {}, remove: () => {} });
  const current = useRef({ tool, color });
  current.current = { tool, color };
  const editedId = useRef('');
  const shapes = doc.getMap<Shape>(boardId ? 'board:' + boardId : 'shapes');

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext('2d')!;
    const undo = new Y.UndoManager(shapes, { captureTimeout: 0 });
    let scale = 1,
      dx = 0,
      dy = 0,
      frame = 0,
      selected = '',
      space = false;
    const selection = new Set<string>();
    const touches = new Map<number, Point>();
    let pinch = 0;
    let center: Point = { x: 0, y: 0 };
    function gesture() {
      const [a, b] = [...touches.values()];
      if (!a || !b) {
        pinch = 0;
        return;
      }
      drag = pan = undefined;
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinch) {
        dx += middle.x - center.x;
        dy += middle.y - center.y;
        magnify(distance / pinch, middle.x, middle.y);
      }
      center = middle;
      pinch = distance;
    }
    let drag: Action | undefined, pan: Point | undefined;
    let fit = !!boardId;
    function draw() {
      frame = 0;
      const ratio = Math.min(devicePixelRatio, 2);
      const width = el.clientWidth,
        height = el.clientHeight;
      if (fit && width && height) {
        ({ scale, dx, dy } = fitBoard(shapes, width, height));
        setZoom(Math.round(scale * 100));
        fit = false;
      }
      if (el.width !== Math.round(width * ratio) || el.height !== Math.round(height * ratio)) {
        el.width = Math.round(width * ratio);
        el.height = Math.round(height * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = '#fafbfc';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#d5dae3';
      const step = 24 * Math.max(0.5, scale);
      for (let x = dx % step; x < width; x += step)
        for (let y = dy % step; y < height; y += step) ctx.fillRect(x, y, 1.6, 1.6);
      ctx.translate(dx, dy);
      ctx.scale(scale, scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      shapes.forEach((s) => {
        if (s.id === drag?.preview.id) return;
        if (selection.has(s.id) && drag?.moving && !drag.resizing) {
          s = { ...s, x: s.x + drag.preview.x - drag.original.x, y: s.y + drag.preview.y - drag.original.y };
        }
        const b = box(s);
        if (
          (b.x + b.w) * scale + dx < 0 ||
          b.x * scale + dx > width ||
          (b.y + b.h) * scale + dy < 0 ||
          b.y * scale + dy > height
        )
          return;
        paint(ctx, s);
        if (selection.has(s.id) && s.id !== selected) {
          ctx.strokeStyle = '#007aff';
          ctx.lineWidth = 1 / scale;
          ctx.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6);
        }
      });
      if (drag) paint(ctx, drag.preview);
      const item = drag?.preview ?? shapes.get(selected);
      if (item && !readOnly) {
        const b = box(item);
        ctx.strokeStyle = '#007aff';
        ctx.lineWidth = 1 / scale;
        ctx.setLineDash([4 / scale, 4 / scale]);
        ctx.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6);
        ctx.setLineDash([]);
        if (item.tool !== '画笔') {
          ctx.fillStyle = '#007aff';
          ctx.fillRect(item.x + item.w - 4 / scale, item.y + item.h - 4 / scale, 8 / scale, 8 / scale);
        }
      }
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw);
    }
    const resize = new ResizeObserver(schedule);
    resize.observe(el);
    function changed() {
      if (drag?.moving && !shapes.has(drag.original.id)) drag = undefined;
      schedule();
    }
    shapes.observe(changed);
    const world = (e: PointerEvent) => ({ x: (e.offsetX - dx) / scale, y: (e.offsetY - dy) / scale });
    function magnify(factor: number, x = el.clientWidth / 2, y = el.clientHeight / 2) {
      const next = Math.max(0.2, Math.min(4, scale * factor));
      dx = x - ((x - dx) * next) / scale;
      dy = y - ((y - dy) * next) / scale;
      scale = next;
      setZoom(Math.round(next * 100));
      schedule();
    }
    function remove() {
      if (!readOnly)
        doc.transact(() => {
          for (const id of selection) shapes.delete(id);
          selection.clear();
          selected = '';
        });
    }
    control.current = { zoom: magnify, undo: () => undo.undo(), redo: () => undo.redo(), remove };
    el.onwheel = (e) => {
      e.preventDefault();
      magnify(Math.exp(-e.deltaY * 0.002), e.offsetX, e.offsetY);
    };
    el.onpointerdown = (e) => {
      if (e.pointerType === 'touch') {
        el.setPointerCapture(e.pointerId);
        touches.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        if (touches.size >= 2) {
          gesture();
          return;
        }
      }
      if (!e.isPrimary) return;
      el.focus();
      el.setPointerCapture(e.pointerId);
      const { tool, color } = current.current;
      const start = world(e);
      if (space || readOnly || tool === '平移' || e.button === 1) {
        pan = { x: e.clientX - dx, y: e.clientY - dy };
        return;
      }
      if (tool === '选择') {
        const hit = Array.from(shapes.values())
          .reverse()
          .find((s) => {
            const b = box(s),
              t = 8 / scale;
            return (
              start.x >= b.x - t && start.x <= b.x + b.w + t && start.y >= b.y - t && start.y <= b.y + b.h + t
            );
          });
        if (!hit || (!e.shiftKey && !selection.has(hit.id))) selection.clear();
        if (hit && e.shiftKey && selection.has(hit.id)) {
          selection.delete(hit.id);
          selected = '';
          schedule();
          return;
        }
        if (hit) selection.add(hit.id);
        selected = hit?.id ?? '';
        if (hit)
          drag = {
            start,
            original: hit,
            preview: { ...hit },
            moving: true,
            resizing:
              hit.tool !== '画笔' &&
              Math.hypot(start.x - hit.x - hit.w, start.y - hit.y - hit.h) < 12 / scale,
          };
      } else {
        const item: Shape = {
          id: crypto.randomUUID(),
          tool,
          color,
          ...start,
          w: 0,
          h: 0,
          points: [],
          text: '',
        };
        if (tool === '便签' || tool === '文字') {
          editedId.current = '';
          setEditing({ ...item, w: 184, h: 104 });
          return;
        }
        drag = { start, original: item, preview: { ...item }, moving: false, resizing: false };
        selection.clear();
        selection.add(item.id);
        selected = item.id;
      }
      schedule();
    };
    el.onpointermove = (e) => {
      if (touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        if (touches.size >= 2) {
          gesture();
          return;
        }
      }
      if (!e.isPrimary) return;
      if (pan) {
        dx = e.clientX - pan.x;
        dy = e.clientY - pan.y;
        schedule();
        return;
      }
      if (!drag) return;
      const p = world(e),
        s = drag.preview,
        o = drag.original;
      const x = p.x - drag.start.x,
        y = p.y - drag.start.y;
      if (drag.resizing) {
        s.w = o.w + x;
        s.h = o.h + y;
      } else if (drag.moving) {
        s.x = o.x + x;
        s.y = o.y + y;
      } else if (s.tool === '画笔') s.points.push({ x, y });
      else {
        s.w = x;
        s.h = y;
      }
      schedule();
    };
    el.onpointerup = (e) => {
      touches.delete(e.pointerId);
      if (touches.size < 2) pinch = 0;
      if (!e.isPrimary) return;
      if (drag && (!drag.moving || shapes.has(selected))) {
        const s = drag.preview;
        if (!drag.moving && s.tool !== '画笔' && !s.w && !s.h) {
          s.w = 120;
          s.h = 70;
        }
        const current = drag;
        if (
          !drag.moving ||
          s.x !== drag.original.x ||
          s.y !== drag.original.y ||
          s.w !== drag.original.w ||
          s.h !== drag.original.h
        )
          doc.transact(() => {
            if (current.moving && !current.resizing) {
              for (const id of selection) {
                const old = shapes.get(id);
                if (old)
                  shapes.set(id, {
                    ...old,
                    x: old.x + s.x - current.original.x,
                    y: old.y + s.y - current.original.y,
                  });
              }
            } else shapes.set(s.id, s);
          });
      }
      drag = pan = undefined;
      schedule();
    };
    el.onpointercancel = (e) => {
      touches.delete(e.pointerId);
      pinch = 0;
      drag = pan = undefined;
      schedule();
    };
    el.ondblclick = () => {
      const s = shapes.get(selected);
      if (!readOnly && s?.text) {
        editedId.current = s.id;
        setEditing({ ...s });
      }
    };
    el.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.code === 'Space') {
        space = true;
        e.preventDefault();
      }
      if (readOnly) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        remove();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) undo.redo();
        else undo.undo();
      }
    };
    el.onkeyup = (e) => {
      if (e.code === 'Space') space = false;
    };
    el.onblur = () => {
      space = false;
    };
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      shapes.unobserve(changed);
      undo.destroy();
      el.onpointerdown = el.onpointermove = el.onpointerup = el.onpointercancel = null;
      el.onwheel = el.ondblclick = el.onkeydown = el.onkeyup = el.onblur = null;
    };
  }, [shapes, readOnly, doc, boardId]);

  return (
    <>
      <Group gap={4} my="sm">
        {!readOnly &&
          tools.map((t) => (
            <Button
              key={t}
              size="compact-sm"
              variant={tool === t ? 'filled' : 'subtle'}
              onClick={() => setTool(t)}
            >
              {t}
            </Button>
          ))}
        {!readOnly && (
          <>
            <input
              type="color"
              aria-label="画笔颜色"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
            <Button size="compact-sm" variant="light" onClick={() => control.current.undo()}>
              撤销
            </Button>
            <Button size="compact-sm" variant="light" onClick={() => control.current.redo()}>
              重做
            </Button>
            <Button size="compact-sm" variant="subtle" color="red" onClick={() => control.current.remove()}>
              删除
            </Button>
          </>
        )}
        <Button size="compact-sm" variant="light" onClick={() => control.current.zoom(0.8)}>
          −
        </Button>
        {zoom}%
        <Button size="compact-sm" variant="light" onClick={() => control.current.zoom(1.25)}>
          +
        </Button>
      </Group>
      <canvas
        title="按住 Shift 多选 · 空格拖动画布 · 滚轮或双指缩放"
        ref={canvas}
        tabIndex={0}
        aria-label="协作画板"
        style={{
          width: '100%',
          height: boardId ? 0 : '55vh',
          flexGrow: boardId ? 1 : 0,
          flexShrink: 0,
          touchAction: 'none',
          borderRadius: 14,
          cursor: readOnly || tool === '平移' ? 'grab' : tool === '选择' ? 'default' : 'crosshair',
        }}
      />
      <Modal opened={!!editing} onClose={() => setEditing(null)} title="编辑文字">
        {editing && (
          <>
            <Textarea
              autosize
              minRows={3}
              maxLength={500}
              value={editing.text}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            />
            <Button
              mt="md"
              disabled={!editing.text.trim()}
              onClick={() => {
                if (editedId.current && !shapes.has(editing.id)) {
                  setEditing(null);
                  return;
                }
                shapes.set(editing.id, {
                  ...editing,
                  h: Math.max(editing.h, editing.text.split('\n').length * 22 + 20),
                });
                setEditing(null);
                setTool('选择');
              }}
            >
              确定
            </Button>
          </>
        )}
      </Modal>
    </>
  );
}
