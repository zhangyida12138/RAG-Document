import { Eye, EyeOff, Maximize2, Minimize2 } from 'lucide-react';
import { layerActions, moveLayers, orderedShapes, type LayerAction } from './boardLayers.ts';
import { bindFind } from './findCommands.ts';
import { FindRow } from './FindPanel.tsx';
import findStyles from './FindPanel.module.css';
import { message } from '../../components/message.tsx';
import { useComputedColorScheme } from '@mantine/core';
import { InkMenu } from './InkMenu.tsx';
import { SequenceEditor } from './SequenceEditor.tsx';
import { sequenceSize } from './sequence.ts';
import { ListOrdered } from 'lucide-react';
import { branches } from './branches.ts';
import { overview } from './overview.ts';
import { useEffect, useRef, useState } from 'react';
import {
  Paper, Portal,
  ActionIcon,
  Button,
  Group,
  Modal,
  Textarea,
  Menu,
  Tooltip,
  NumberInput,
  Text,
} from '@mantine/core';
import {
  MousePointer2,
  Hand,
  Pencil,
  Square,
  Circle,
  MoveUpRight,
  StickyNote,
  Type,
  Undo2,
  Redo2,
  Trash2,
  ImagePlus,
  Workflow,
  Network,
  Database,
  GitBranch,
  Scan,
  Minus,
  Plus,
  RotateCw,
  Diamond,
  RectangleHorizontal,
  Waypoints,
  Copy,
} from 'lucide-react';
import * as Y from 'yjs';
import {
  type Shape,
  type Tool,
  type Point,
  type Diagram,
  make,
  center,
  connect,
  template,
  rawBox, corners, resizeCorner, type Corner,
  box,
  rotate,
  contains,
  fitBoard,
  nodeTool,
  paint,
  paintLink,
  path,
  distance,
  imageCache,
  prepareImage,
} from './boardModel.ts';
import styles from './Board.module.css';

const basic = [
  ['选择', MousePointer2],
  ['平移', Hand],
  ['画笔', Pencil],
  ['矩形', Square],
  ['椭圆', Circle],
  ['箭头', MoveUpRight],
  ['便签', StickyNote],
  ['文字', Type],
  ['连接', Waypoints],
] as const;
const diagrams = [
  ['流程图', Workflow],
  ['思维导图', GitBranch],
  ['ER 图', Database],
  ['时序图', ListOrdered],
] as const;
const nodes = [
  ['流程', RectangleHorizontal],
  ['判断', Diamond],
  ['主题', Network],
  ['实体', Database],
] as const;
type Action = { start: Point; old: Shape; preview: Shape; } & (
  | { mode: 'resize'; corner: Corner }
  | { mode: 'move' | 'rotate' | 'draw' }
);
type Control = {
  zoom: (n: number) => void;
  fit: () => void;
  undo: () => void;
  redo: () => void;
  remove: () => void;
  angle: (n: number) => void;
  insert: (kind: Diagram) => void;
  child: (sibling?: boolean) => void;
  extend: (kind: '实体' | '流程' | '判断') => void;
  toggle: () => void;
  duplicate: () => void;
  image: (file: File, p?: Point) => void;
  reset: () => void;
  style: (field:'opacity'|'strokeWidth', value:number)=>void;
  changeColor: (value: string, field?: "color"|"fillColor"|"textColor") => void;
};
const normalize = (n: number) => ((Math.round(n) % 360) + 360) % 360;
function handleAt(s: Shape, scale: number, p: Point) {
  const b = rawBox(s),
    o = center(b);
  const q = rotate(p, o, -(s.angle ?? 0));
  if (Math.hypot(q.x - o.x, q.y - b.y + 24 / scale) < 10 / scale) return { mode: 'rotate' as const };
  const corner = corners.find(c => c.x === (q.x < o.x ? -1 : 1) && c.y === (q.y < o.y ? -1 : 1))!;
  const dx = Math.abs(q.x - o.x) - b.w / 2, dy = Math.abs(q.y - o.y) - b.h / 2;
  if (Math.hypot(dx, dy) < 12 / scale) return { mode: 'resize' as const, corner };
}
function Icon({
  name,
  active,
  shortcut,
  historyKeys,
  action,
  children,
}: {
  name: string;
  active?: boolean;
  shortcut?: string;
  historyKeys?: string;
  action: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={shortcut || historyKeys ? name + ' · ' + (shortcut ?? historyKeys?.replaceAll('Control', 'Ctrl').replaceAll(' ', ' / ')) : name} openDelay={350}>
      <ActionIcon
        aria-label={name}
        aria-keyshortcuts={shortcut ?? historyKeys}
        data-numbered={shortcut ? true : undefined}
        aria-pressed={active}
        size={32}
        radius="md"
        variant={active ? 'light' : 'subtle'}
        color={active ? 'brand' : 'gray'}
        onClick={action}
      >
        {children}
        {shortcut && <span aria-hidden className={styles.shortcut}>{shortcut}</span>}
      </ActionIcon>
    </Tooltip>
  );
}
export default function Board({
  noteId,
  doc,
  readOnly,
  boardId,
}: {
  doc: Y.Doc;
  readOnly: boolean;
  noteId?: string;
  boardId?: string;
}) {
  const [clean,setClean] = useState(false);
  const [expanded,setExpanded] = useState(false);
  useEffect(()=>{
    if(!expanded && !clean)return;
    function escape(e: KeyboardEvent){
      if(e.key !== 'Escape' || e.isComposing || (e.target instanceof HTMLElement && e.target.closest('textarea,input,[contenteditable=true]')) || document.querySelector('[role="menu"]')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if(clean) setClean(false);else setExpanded(false);
    }
    window.addEventListener('keydown',escape,true);
    return ()=>window.removeEventListener('keydown',escape,true);
  },[clean,expanded]);
  const dark = useComputedColorScheme('light') === 'dark';
  const refreshTheme = useRef<(() => void) | null>(null);
  useEffect(() => { refreshTheme.current?.(); }, [dark]);
  const findInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState<{ query: string; index: number; count: number }>();
  const searchBoard = useRef<((action?: { query?: string; step?: number }) => void) | null>(null);
  const mini = useRef<HTMLCanvasElement>(null);
  const [branchCount, setBranchCount] = useState(0);
  const [count, setCount] = useState(0);
  const importButton = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>('选择'),
    [color, setColor] = useState('#1664d9'),
    [zoom, setZoom] = useState(100);
  const [selected, setSelected] = useState<Shape>(),
    [editing, setEditing] = useState<Shape>();
  const commitNode = useRef<((item: Shape) => void) | null>(null);
  const pending = useRef<Shape | null>(null);
  const control = useRef<Control | null>(null);
  const current = useRef({ tool, color });
  current.current = { tool, color };
  const key = boardId ? 'board:' + boardId : 'shapes';
  const [layerMenu, setLayerMenu] = useState<{ x: number; y: number }>();
  const reorder = useRef<((action: LayerAction) => void) | null>(null);
  const layers = doc.getMap<string[]>('layers:' + key);
  const shapes = doc.getMap<Shape>(key),
    assets = doc.getMap<Uint8Array>('images:' + key);
  function choose(t: Tool) {
    control.current?.reset();
    setTool(t);
    canvas.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    const el = canvas.current!,
      ctx = el.getContext('2d')!;
    const undo = new Y.UndoManager([shapes, assets, layers], { captureTimeout: 0 });
    let scale = 1,
      dx = 0,
      dy = 0,
      frame = 0,
      active = '',
      space = false,
      disposed = false,
      fit = !!boardId;
    let drag: Action | undefined, pan: Point | undefined;
    let linkCursor: Point | undefined,
      linkDown = false;
    function destination(p: Point) {
      const candidate = hit(p);
      return candidate && candidate.id !== active && nodeTool(candidate) ? candidate : undefined;
    }
    const selection = new Set<string>(),
      touches = new Map<number, Point>();
    let pinch = 0,
      last = { x: 0, y: 0 };
    function schedule() {
      if (!disposed && !frame) frame = requestAnimationFrame(draw);
    }
    const cache = imageCache(assets, () => {
      map.invalidate();
      schedule();
    });
    const visible = new Map<string, Shape>(),
      folded = new Set<string>();
    for (const s of shapes.values())
      if (s.tool === '主题' && sessionStorage.getItem('branch:' + s.id)) folded.add(s.id);
    let tree = branches(shapes.values(), folded, visible);
    function sortVisible() {
      // 首次排序被撤销后，从原始图形顺序恢复，不能沿用上次的显示顺序。
      const ordered = orderedShapes(shapes.values(), layers.get('order')).filter(item => visible.has(item.id));
      visible.clear();
      for (const item of ordered) visible.set(item.id, item);
    }
    sortVisible();
    function layersChanged() {
      sortVisible();
      map.invalidate();
      schedule();
    }
    layers.observe(layersChanged);
    reorder.current = action => {
      if (readOnly || !selection.size) return;
      const all = orderedShapes(shapes.values(), layers.get('order'));
      const next = moveLayers([...visible.values()], selection, action);
      let i = 0;
      const ids = all.map(item => visible.has(item.id) ? next[i++]!.id : item.id);
      if (ids.some((id, index) => id !== all[index]!.id)) layers.set('order', ids);
      schedule();
      el.focus({ preventScroll: true });
    };
    const badges = new Map<string, Point>();
    function toggle(id: string) {
      if (!tree.children.has(id)) return;
      if (folded.delete(id)) sessionStorage.removeItem('branch:' + id);
      else {
        folded.add(id);
        sessionStorage.setItem('branch:' + id, '1');
      }
      changed();
      select(id);
      el.focus({ preventScroll: true });
    }
    function moving() {
      const ids = new Set(selection);
      for (const id of selection)
        if (folded.has(id)) for (const child of tree.descendants(id)) ids.add(child);
      return ids;
    }
    const theme = { background: '', grid: '', dark: false };
    const map = overview(
      mini.current!,
      theme,
      visible,
      (id) => cache.get(id),
      (x, y) => {
        dx = el.clientWidth / 2 - x * scale;
        dy = el.clientHeight / 2 - y * scale;
        el.focus({ preventScroll: true });
        schedule();
      },
    );
    // Repaint the cached minimap without resetting selection, history or camera.
    refreshTheme.current = () => {
      const css = getComputedStyle(el);
      theme.background = css.getPropertyValue('--app-workspace').trim();
      theme.grid = css.getPropertyValue('--app-grid').trim();
      theme.dark = css.colorScheme === 'dark';
      map.invalidate();
      schedule();
    };
    refreshTheme.current();
    let rect: { start: Point; end: Point; original: Set<string>; extend: boolean } | undefined;
    function updateBox(p: Point, cancel = false) {
      if (!rect) return;
      rect.end = p;
      selection.clear();
      if (rect.extend || cancel)
        rect.original.forEach((id) => {
          if (visible.has(id)) selection.add(id);
        });
      const { start } = rect;
      if (!cancel && Math.hypot(start.x - p.x, start.y - p.y) * scale > 3) {
        const l = Math.min(start.x, p.x),
          r = Math.max(start.x, p.x),
          t = Math.min(start.y, p.y),
          b = Math.max(start.y, p.y);
        visible.forEach((s) => {
          if (s.tool === '连接') return;
          const bounds = box(s);
          if (bounds.x <= r && bounds.y <= b && bounds.x + bounds.w >= l && bounds.y + bounds.h >= t)
            selection.add(s.id);
        });
      }
      select(selection.values().next().value, true);
    }
    function cancelBox() {
      if (rect) updateBox(rect.start, true);
      rect = undefined;
    }
    const world = (x: number, y: number) => ({ x: (x - dx) / scale, y: (y - dy) / scale });
    const middle = () => world(el.clientWidth / 2, el.clientHeight / 2);
    function select(id = '', add = false) {
      if (!add) selection.clear();
      if (id) selection.add(id);
      setCount(selection.size);
      active = id;
      setBranchCount(tree.children.has(id) ? tree.descendants(id).length * (folded.has(id) ? -1 : 1) : 0);
      setSelected(shapes.get(id));
      schedule();
    }
    let query = '', index = 0;
    function findShapes(step = 0, navigate = true) {
      const term = query.toLowerCase();
      const hits = term ? Array.from(visible.values()).filter(item => item.text?.toLowerCase().includes(term)) : [];
      index = hits.length ? (index + step + hits.length) % hits.length : 0;
      const hit = hits[index];
      if (navigate && hit) {
        select(hit.id);
        fitTo([hit]);
      }
      setSearch({ query, index, count: hits.length });
    }
    searchBoard.current = action => {
      if (!action) {
        query = '';
        setSearch(undefined);
        el.focus({ preventScroll: true });
        return;
      }
      if (action.query !== undefined) {
        query = action.query;
        index = 0;
      }
      findShapes(action.step);
    };
    const unbind = noteId && bindFind(noteId, command => {
      searchBoard.current?.({ query: command.query });
      requestAnimationFrame(() => findInput.current?.select());
    });
    function get(id: string) {
      if (drag?.preview.id === id) return drag.preview;
      const s = shapes.get(id);
      if (s && drag?.mode === 'move' && selection.has(id))
        return { ...s, x: s.x + drag.preview.x - drag.old.x, y: s.y + drag.preview.y - drag.old.y };
      return s;
    }
    function fitTo(items: Iterable<Shape>) {
      ({ scale, dx, dy } = fitBoard(items, el.clientWidth, el.clientHeight));
      setZoom(Math.round(scale * 100));
      schedule();
    }
    function draw() {
      frame = 0;
      const ratio = Math.min(devicePixelRatio, 2),
        w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      if (fit) {
        fit = false;
        fitTo(visible.values());
      }
      if (el.width !== Math.round(w * ratio) || el.height !== Math.round(h * ratio)) {
        el.width = Math.round(w * ratio);
        el.height = Math.round(h * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = theme.background;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = theme.grid;
      const step = 24 * Math.max(0.55, scale);
      for (let x = dx % step; x < w; x += step)
        for (let y = dy % step; y < h; y += step) ctx.fillRect(x, y, 1.5, 1.5);
      ctx.translate(dx, dy);
      ctx.scale(scale, scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      function render(s: Shape) {
        const b = box(s);
        if (
          (b.x + b.w) * scale + dx < 0 ||
          b.x * scale + dx > w ||
          (b.y + b.h) * scale + dy < 0 ||
          b.y * scale + dy > h
        )
          return;
        paint(ctx, s, s.tool === '图片' ? cache.get(s.id) : undefined, theme.dark);
      }
      function outline(s: Shape) {
        if (s.tool !== '连接') {
          const r = rawBox(s),
            o = center(r);
          ctx.save();
          ctx.translate(o.x, o.y);
          ctx.rotate(((s.angle ?? 0) * Math.PI) / 180);
          ctx.translate(-o.x, -o.y);
          ctx.strokeStyle = '#007aff';
          ctx.lineWidth = 1.3 / scale;
          ctx.strokeRect(r.x - 3 / scale, r.y - 3 / scale, r.w + 6 / scale, r.h + 6 / scale);
          if (selection.size === 1 && active === s.id && current.current.tool === '选择') {
            ctx.beginPath();
            ctx.moveTo(o.x, r.y - 3 / scale);
            ctx.lineTo(o.x, r.y - 24 / scale);
            ctx.stroke();
            ctx.fillStyle = 'white';
            ctx.beginPath();
            ctx.arc(o.x, r.y - 24 / scale, 5 / scale, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            for (const corner of corners) {
              const x = o.x + corner.x * (r.w / 2 + 3 / scale) - 5 / scale;
              const y = o.y + corner.y * (r.h / 2 + 3 / scale) - 5 / scale;
              ctx.fillRect(x, y, 10 / scale, 10 / scale);
              ctx.strokeRect(x, y, 10 / scale, 10 / scale);
            }
          }
          ctx.restore();
        }
      }
      for (const s of visible.values()) {
        if (s.tool === '连接') paintLink(ctx, s, get, selection.has(s.id), theme.dark);
        else render(drag ? get(s.id)! : s);
      }
      if (drag?.mode === 'draw') render(drag.preview);
      if (!readOnly) for (const id of selection) {
        const item = get(id);
        if (item) outline(item);
      }
      badges.clear();
      if (current.current.tool === '选择' || readOnly)
        for (const id of tree.children.keys()) {
          if (!visible.has(id)) continue;
          const node = get(id)!;
          const b = box(node);
          const x = b.x + b.w + 19,
            y = b.y + b.h / 2;
          badges.set(id, { x, y });
          const closed = folded.has(id);
          ctx.save();
          ctx.translate(x, y);
          ctx.beginPath();
          ctx.arc(0, 0, 13, 0, 2 * Math.PI);
          ctx.fillStyle = closed ? '#1769d4' : '#fff';
          ctx.fill();
          ctx.strokeStyle = '#79a9ed';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = closed ? 'white' : '#1769d4';
          ctx.font = '600 13px system-ui';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(closed ? String(tree.descendants(id).length) : '−', 0, 0, 22);
          ctx.restore();
        }
      map.draw(-dx / scale, -dy / scale, w / scale, h / scale);
      if (rect) {
        const { start, end } = rect;
        ctx.save();
        ctx.fillStyle = '#007aff1c';
        ctx.strokeStyle = '#007aff';
        ctx.lineWidth = 1.4 / scale;
        ctx.beginPath();
        ctx.rect(start.x, start.y, end.x - start.x, end.y - start.y);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      const source = shapes.get(active);
      if (linkCursor && source && current.current.tool === '连接') {
        const pointer = world(linkCursor.x, linkCursor.y);
        const target = destination(pointer);
        if (!target && contains(source, pointer, 0)) return;
        const end = target ?? { ...source, id: '', ...pointer, w: 0, h: 0, angle: 0 };
        ctx.save();
        ctx.setLineDash([7 / scale, 5 / scale]);
        paintLink(ctx, connect(source, end), (id) => (id === source.id ? source : end), true, theme.dark);
        ctx.setLineDash([]);
        ctx.strokeStyle = '#007aff';
        ctx.fillStyle = 'rgba(0,122,255,.11)';
        ctx.lineWidth = 2 / scale;
        if (target) {
          const r = box(target),
            pad = 4 / scale;
          ctx.beginPath();
          ctx.roundRect(r.x - pad, r.y - pad, r.w + 2 * pad, r.h + 2 * pad, 8 / scale);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(pointer.x, pointer.y, 4 / scale, 0, 2 * Math.PI);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    function changed(event?: Y.YMapEvent<Shape>) {
      event?.keysChanged.forEach((id) => {
        if (shapes.get(id)?.tool === '主题' && sessionStorage.getItem('branch:' + id)) folded.add(id);
      });
      tree = branches(shapes.values(), folded, visible);
      sortVisible();
      if (query) findShapes(0, false);
      setBranchCount(
        tree.children.has(active) ? tree.descendants(active).length * (folded.has(active) ? -1 : 1) : 0,
      );
      map.invalidate();
      for (const id of selection) if (!visible.has(id)) selection.delete(id);
      setCount(selection.size);
      if (drag && drag.mode !== 'draw' && !shapes.has(drag.old.id)) drag = undefined;
      if (active && !visible.has(active)) select();
      else setSelected(shapes.get(active));
      schedule();
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    shapes.observe(changed);
    function magnify(factor: number, x = el.clientWidth / 2, y = el.clientHeight / 2) {
      const next = Math.max(0.03, Math.min(6, scale * factor));
      dx = x - ((x - dx) * next) / scale;
      dy = y - ((y - dy) * next) / scale;
      scale = next;
      setZoom(Math.round(scale * 100));
      schedule();
    }
    function gesture() {
      const [a, b] = [...touches.values()];
      if (!a || !b) {
        pinch = 0;
        return;
      }
      cancelBox();
      linkDown = false;
      drag = pan = undefined;
      const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinch) {
        dx += mid.x - last.x;
        dy += mid.y - last.y;
        magnify(d / pinch, mid.x, mid.y);
      }
      last = mid;
      pinch = d;
      schedule();
    }
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (e.ctrlKey || e.metaKey) magnify(Math.exp(-e.deltaY * unit * 0.007), e.offsetX, e.offsetY);
      else {
        if (e.shiftKey && !e.deltaX) dx -= e.deltaY * unit;
        else {
          dx -= e.deltaX * unit;
          dy -= e.deltaY * unit;
        }
        schedule();
      }
    }
    el.addEventListener('wheel', wheel, { passive: false });
    let safariScale = 1;
    function safari(e: Event) {
      e.preventDefault();
      const ev = e as Event & { scale: number; clientX: number; clientY: number };
      const rect = el.getBoundingClientRect();
      if (e.type === 'gesturechange' && !touches.size)
        magnify(ev.scale / safariScale, ev.clientX - rect.left, ev.clientY - rect.top);
      safariScale = ev.scale || 1;
    }
    el.addEventListener('gesturestart', safari);
    el.addEventListener('gesturechange', safari);
    function remove() {
      if (readOnly) return;
      doc.transact(() => {
        for (const s of shapes.values())
          if (s.tool === '连接' && (selection.has(s.from!) || selection.has(s.to!))) shapes.delete(s.id);
        for (const id of selection) {
          shapes.delete(id);
          assets.delete(id);
        }
      });
      select();
    }
    function add(items: Shape[], focus = true) {
      if (readOnly) return;
      doc.transact(() => {
        for (const s of items) shapes.set(s.id, s);
      });
      setTool('选择');
      select(focus ? items[0]?.id : '');
      el.focus({ preventScroll: true });
    }
    function child(sibling = false) {
      let parent = shapes.get(active);
      if (!parent || parent.tool !== '主题') return;
      if (sibling) {
        const edge = Array.from(shapes.values()).find((s) => s.to === active && s.route === '分支');
        if (!edge) return;
        parent = shapes.get(edge.from!);
        if (!parent) return;
      }
      if (folded.has(parent.id)) toggle(parent.id);
      extend('主题', parent);
    }
    function extend(kind: '主题' | '实体' | '流程' | '判断', parent = shapes.get(active)) {
      if (!parent || readOnly) return;
      const text = {
        主题: '新分支',
        流程: '下一步',
        判断: '条件？',
        实体: '新实体\nPK  id : bigint\nFK  parent_id : bigint',
      }[kind];
      const item = make(kind, parent.x + parent.w + 88, parent.y, text, parent.color);
      const boxes = Array.from(shapes.values())
        .filter((s) => s.tool !== '连接')
        .map(box)
        .sort((a, b) => a.y - b.y);
      for (const b of boxes)
        if (
          b.x < item.x + item.w + 20 &&
          b.x + b.w + 20 > item.x &&
          b.y < item.y + item.h + 24 &&
          b.y + b.h + 24 > item.y
        )
          item.y = b.y + b.h + 32;
      pending.current = item;
      const sourceId = parent.id;
      commitNode.current = (item) => {
        const parent = shapes.get(sourceId);
        if (!parent || disposed) return;
        add([item, connect(parent, item)]);
        if (
          (item.x + item.w) * scale + dx > el.clientWidth - 24 ||
          (item.y + item.h) * scale + dy > el.clientHeight - 60
        )
          fitTo([parent, item]);
      };
      setEditing(item);
    }
    async function image(file: File, p = middle()) {
      if (readOnly) return;
      try {
        const { bytes, width, height } = await prepareImage(file);
        if (disposed) return;
        if (Y.encodeStateAsUpdate(doc).length + bytes.length > 1800000)
          throw Error('此文档的图片空间不足，请删除部分图片或另建画板');
        const ratio = Math.min(
          1,
          (el.clientWidth * 0.62) / scale / width,
          (el.clientHeight * 0.62) / scale / height,
        );
        const w = width * ratio,
          h = height * ratio;
        const item = { ...make('图片', p.x - w / 2, p.y - h / 2), w, h };
        doc.transact(() => {
          assets.set(item.id, bytes);
          add([item]);
        });
      } catch (e) {
        if (!disposed)
          message.error(e instanceof DOMException ? '图片无法读取，请更换文件' : (e as Error).message);
      }
    }
    control.current = {
      zoom: magnify,
      fit: () => fitTo(visible.values()),
      undo: () => undo.undo(),
      redo: () => undo.redo(),
      remove,
      image,
      child,
      extend: (kind) => extend(kind),
      toggle: () => toggle(active),
      reset: () => {
        rect = undefined;
        linkCursor = undefined;
        linkDown = false;
        drag = pan = undefined;
        select();
      },
      style: (field,value) => {
        const s=shapes.get(active);
        if(s) shapes.set(active,{ ...s, [field]:value });
      },
      changeColor: (value, field="color") =>
        doc.transact(() => {
          for (const id of selection) {
            const s = shapes.get(id);
            if (s) shapes.set(id, { ...s, [field]: value });
          }
        }),
      angle: (n) => {
        const s = shapes.get(active);
        if (s && s.tool !== '连接') shapes.set(active, { ...s, angle: normalize(n) });
      },
      duplicate: () => {
        const s = shapes.get(active);
        if (!s || s.tool === '图片' || s.tool === '连接') return;
        add([{ ...s, id: crypto.randomUUID(), x: s.x + 28, y: s.y + 28 }]);
      },
      insert: (kind) => {
        const p = middle();
        let x = p.x;
        for (const s of shapes.values()) {
          const b = box(s);
          if (s.tool !== '连接') x = Math.max(x, b.x + b.w + 510);
        }
        const items = template(kind, x, p.y);
        add(items, kind === '时序图');
        fitTo(items);
      },
    };
    function hit(p: Point) {
      const all = Array.from(visible.values()).reverse(),
        t = 8 / scale;
      return (
        all.find((s) => {
          if (s.tool !== '连接') return contains(s, p, t);
          const pts = path(s, get);
          if (s.route === '分支' && pts.length === 4) {
            const tolerance = t;
            const [a, b, c, d] = pts as [Point, Point, Point, Point];
            let prev = a;
            for (let i = 1; i <= 24; i++) {
              const t = i / 24,
                u = 1 - t;
              const at = (k: 'x' | 'y') =>
                u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k];
              const next = { x: at('x'), y: at('y') };
              if (distance(p, prev, next) < tolerance) return true;
              prev = next;
            }
            return false;
          }
          return pts.some((v, i) => i > 0 && distance(p, pts[i - 1]!, v) < t);
        })
      );
    }
    el.oncontextmenu = e => {
      if (readOnly) return;
      const item = hit(world(e.offsetX, e.offsetY));
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      if (!selection.has(item.id)) select(item.id);
      setLayerMenu({ x: e.clientX, y: e.clientY });
    };
    el.onpointerdown = (e) => {
      if (e.button === 2) return;
      el.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        if (touches.size >= 2) {
          gesture();
          return;
        }
      }
      if (!e.isPrimary) return;
      el.focus({ preventScroll: true });
      const { tool, color } = current.current,
        start = world(e.offsetX, e.offsetY);
      const beginPan = () => {
        pan = { x: e.clientX - dx, y: e.clientY - dy };
        el.style.cursor = 'grabbing';
      };
      if (!space && e.button === 0 && (tool === '选择' || readOnly)) {
        for (const [id, p] of badges)
          if (Math.hypot(p.x - start.x, p.y - start.y) < 15) {
            toggle(id);
            return;
          }
      }
      if (space || readOnly || tool === '平移' || e.button === 1) {
        beginPan();
        return;
      }
      if (tool === '连接') {
        linkCursor = undefined;
        linkDown = false;
        const node = hit(start);
        if (!node || !nodeTool(node)) {
          select();
          return;
        }
        const from = shapes.get(active);
        if (from && from.id !== node.id) {
          add([connect(from, node)]);
          return;
        }
        linkDown = true;
        select(node.id);
        return;
      }
      if (tool === '选择') {
        const old = shapes.get(active);
        if (selection.size === 1 && old && old.tool !== '连接') {
          const handle = handleAt(old, scale, start);
          if (handle) {
            drag = { start, old, preview: { ...old }, ...handle };
            return;
          }
        }
        const item = hit(start);
        if (!item) {
          rect = { start, end: start, original: new Set(selection), extend: e.shiftKey };
          updateBox(start);
          return;
        }
        if (e.shiftKey && selection.has(item.id)) {
          selection.delete(item.id);
          select([...selection].at(-1), true);
          return;
        }
        select(item.id, e.shiftKey || selection.has(item.id));
        if (item.tool !== '连接') drag = { start, old: item, preview: { ...item }, mode: 'move' };
        return;
      }
      const item = make(tool, start.x, start.y, '', color);
      if (['便签', '文字', '流程', '判断', '主题', '实体'].includes(tool)) {
        item.x -= item.w / 2;
        item.y -= item.h / 2;
        item.text =
          tool === '实体'
            ? '实体名\nPK  id : bigint\n名称 : varchar'
            : tool === '便签' || tool === '文字'
              ? ''
              : tool;
        pending.current = item;
        choose('选择');
        setEditing(item);
        return;
      }
      item.w = item.h = 0;
      select();
      drag = { start, old: item, preview: { ...item }, mode: 'draw' };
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
      if (rect) {
        updateBox(world(e.offsetX, e.offsetY));
        return;
      }
      if (pan) {
        dx = e.clientX - pan.x;
        dy = e.clientY - pan.y;
        schedule();
        return;
      }
      if (current.current.tool === '连接' && active) {
        linkCursor = { x: e.offsetX, y: e.offsetY };
        schedule();
        return;
      }
      if (!drag) {
        if (!readOnly && current.current.tool === '选择') {
          const item = selection.size === 1 ? shapes.get(active) : undefined;
          const handle = item && item.tool !== '连接' && handleAt(item, scale, world(e.offsetX, e.offsetY));
          if (handle && handle.mode === 'resize') {
            const degrees = (item?.angle ?? 0) + handle.corner.x * handle.corner.y * 45;
            const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
            el.style.cursor = cursors[(Math.round(degrees / 45) % 4 + 4) % 4]!;
          } else el.style.cursor = handle ? 'grab' : 'default';
        }
        return;
      }
      const p = world(e.offsetX, e.offsetY),
        s = drag.preview,
        o = drag.old;
      const x = p.x - drag.start.x,
        y = p.y - drag.start.y;
      if (drag.mode === 'rotate') {
        const c = center(rawBox(o)),
          angle = (v: Point) => (Math.atan2(v.y - c.y, v.x - c.x) * 180) / Math.PI;
        const a = (o.angle ?? 0) + angle(p) - angle(drag.start);
        s.angle = normalize(e.shiftKey ? Math.round(a / 15) * 15 : a);
      } else if (drag.mode === 'resize') {
        Object.assign(s, resizeCorner(o, drag.corner, { x, y }, e.shiftKey));
      } else if (drag.mode === 'move') {
        s.x = o.x + x;
        s.y = o.y + y;
      } else if (s.tool === '画笔') s.points.push({ x, y });
      else {
        s.w = x;
        s.h = y;
      }
      schedule();
    };
    function end(e: PointerEvent, cancel = false) {
      touches.delete(e.pointerId);
      if (touches.size < 2) pinch = 0;
      if (!e.isPrimary) return;
      el.style.cursor =
        readOnly || current.current.tool === '平移'
          ? 'grab'
          : current.current.tool === '选择'
            ? 'default'
            : 'crosshair';
      if (rect) {
        updateBox(world(e.offsetX, e.offsetY), cancel);
        rect = undefined;
        schedule();
        return;
      }
      if (linkDown) {
        linkDown = false;
        const src = shapes.get(active),
          dst = destination(world(e.offsetX, e.offsetY));
        if (cancel) {
          linkCursor = undefined;
          select();
        } else if (src && dst && !pan && current.current.tool === '连接') {
          linkCursor = undefined;
          add([connect(src, dst)]);
        }
      }
      const action = drag;
      drag = pan = undefined;
      schedule();
      if (cancel || !action) return;
      const { old, preview: s, mode } = action;
      if (mode === 'draw') {
        if (s.tool !== '画笔' && Math.hypot(s.w, s.h) < 4 / scale) {
          s.w = 120;
          s.h = 70;
        }
        if (s.tool === '矩形' || s.tool === '椭圆') Object.assign(s, rawBox(s));
        if (s.tool === '画笔') {
          if (!s.points.length) s.points.push({ x: 1, y: 1 });
          shapes.set(s.id, s);
        } else add([s]);
        return;
      }
      if (!shapes.has(old.id)) return;
      if (mode === 'move') {
        if (s.x === old.x && s.y === old.y) return;
        doc.transact(() => {
          for (const id of moving()) {
            const v = shapes.get(id);
            if (v && v.tool !== '连接') shapes.set(id, { ...v, x: v.x + s.x - old.x, y: v.y + s.y - old.y });
          }
        });
      } else shapes.set(s.id, s);
    }
    el.onpointerup = (e) => end(e);
    el.onpointercancel = (e) => end(e, true);
    el.ondblclick = (e) => {
      const s = hit(world(e.offsetX, e.offsetY));
      if (!readOnly && s && ((nodeTool(s) && s.tool !== '图片') || s.tool === '连接')) setEditing(s);
    };
    el.ondragover = (e) => {
      if (!readOnly) e.preventDefault();
    };
    el.ondrop = (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file) void image(file, world(e.offsetX, e.offsetY));
    };
    el.onpaste = (e) => {
      const file = e.clipboardData?.files[0];
      if (file) {
        e.preventDefault();
        void image(file);
      }
    };
    const board = el.parentElement!.parentElement!;
    function shortcut(e: KeyboardEvent) {
      if (readOnly || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat ||
          e.altKey ||
          !(e.target instanceof HTMLElement) || e.target.isContentEditable ||
          e.target.closest('input, textarea, select, [role="textbox"], [role="combobox"], [role="spinbutton"], [role="menu"]'))
        return;
      if (!board.contains(e.target) && (boardId || e.target !== document.body || document.querySelector('[role="dialog"]'))) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key !== 'z' && !(e.ctrlKey && !e.shiftKey && key === 'y')) return;
        e.preventDefault();
        e.stopPropagation();
        if (key === 'y' || e.shiftKey) undo.redo();
        else undo.undo();
        return;
      }
      if (e.shiftKey || !/^[0-9]$/.test(key)) return;
      e.preventDefault();
      if (e.key === '0') importButton.current?.click();
      else choose(basic[Number(e.key) - 1]![0]);
    }
    document.addEventListener('keydown', shortcut);
    function selectAll(e: KeyboardEvent) {
      if (
        readOnly ||
        e.isComposing ||
        !(e.target instanceof Element) ||
        e.target.closest('input,textarea,[contenteditable=true]')
      )
        return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        e.stopPropagation();
        choose('选择');
        visible.forEach((s) => selection.add(s.id));
        select(selection.values().next().value, true);
        return;
      }
    }
    board.addEventListener('keydown', selectAll);
    el.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.code === 'Space') {
        space = true;
        e.preventDefault();
      }
      if ((e.key === 'f' || (readOnly && e.key === '0')) && !e.metaKey && !e.ctrlKey && !e.altKey)
        fitTo(visible.values());
      if (readOnly) return;
      if (e.key === 'Escape') {
        if (rect) {
          e.preventDefault();
          e.stopPropagation();
          cancelBox();
          return;
        }
        linkCursor = undefined;
        linkDown = false;
        select();
        setTool('选择');
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        remove();
      }
      if (
        selection.size === 1 &&
        shapes.get(active)?.tool === '主题' &&
        (e.key === 'Tab' || e.key === 'Enter') &&
        !e.shiftKey
      ) {
        e.preventDefault();
        child(e.key === 'Enter');
      }
    };
    el.onkeyup = (e) => {
      if (e.code === 'Space') space = false;
    };
    el.onblur = () => {
      space = false;
    };
    return () => {
      if (unbind) unbind();
      searchBoard.current = null;
      document.removeEventListener('keydown', shortcut);
      board.removeEventListener('keydown', selectAll);
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      shapes.unobserve(changed);
      layers.unobserve(layersChanged);
      el.oncontextmenu = null;
      reorder.current = null;
      refreshTheme.current = null;
      map.destroy();
      cache.destroy();
      undo.destroy();
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', safari);
      el.removeEventListener('gesturechange', safari);
      el.onpointerdown = el.onpointermove = el.onpointerup = el.onpointercancel = null;
      el.ondblclick = el.onkeydown = el.onkeyup = el.onblur = el.ondragover = el.ondrop = el.onpaste = null;
      control.current = null;
    };
  }, [doc, shapes, assets, readOnly, boardId, noteId, layers]);
  const editable = selected && !['画笔', '箭头', '图片'].includes(selected.tool);
  function saveText() {
    if (!editing || readOnly) return;
    const item = pending.current ?? shapes.get(editing.id);
    pending.current = null;
    if (item) {
      const lines = editing.text.split('\n').length;
      const next = {
        ...item,
        text: editing.text,
        h:
          item.tool === '连接'
            ? item.h
            : Math.max(item.h, item.tool === '实体' ? 48 + 24 * (lines - 1) : lines * 22 + 18),
      };
      if (commitNode.current) commitNode.current(next);
      else shapes.set(item.id, next);
      commitNode.current = null;
    }
    setEditing(undefined);
  }
  return (
    <div className={styles.board} data-clean={clean || undefined} data-expanded={expanded || undefined}>
      {!readOnly && (
        <Menu opened={!!layerMenu} onClose={() => setLayerMenu(undefined)}
          shadow="md" width={152} position="bottom-start" offset={0} zIndex={340}>
          <Menu.Target>
            <span style={{ position: 'fixed', left: layerMenu?.x, top: layerMenu?.y }} />
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>{count > 1 ? '调整层级 · 已选 ' + count + ' 项' : '调整层级'}</Menu.Label>
            {layerActions.map(action => (
              <Menu.Item key={action} onClick={() => reorder.current?.(action)}>{action}</Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      )}
      {search && (
        <Portal>
          <Paper role="search" aria-label="画板查找" className={findStyles.panel} p="xs" withBorder shadow="md"
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) searchBoard.current?.();
            }}>
            <div className={findStyles.row}>
              <FindRow {...search} input={findInput} label="查找画板文字"
                change={action => searchBoard.current?.(action)} close={() => searchBoard.current?.()} />
            </div>
          </Paper>
        </Portal>
      )}
      {!readOnly && (
        <div className={styles.toolbar} role="toolbar" aria-label="画板工具">
          <div className={styles.strip}>
            {basic.map(([name, Symbol], i) => (
              <Icon key={name} shortcut={String(i + 1)} name={name} active={name === tool} action={() => choose(name)}>
                <Symbol size={17} />
              </Icon>
            ))}
            <span className={styles.line} />
            <input ref={importButton} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
              const file=e.currentTarget.files?.[0];
              e.currentTarget.value='';
              if(file)control.current?.image(file);
            }}/>
            <ActionIcon size={36} color="gray" variant="subtle" aria-label="导入图片" aria-keyshortcuts="0"
              title="导入图片 · 0" onClick={()=>importButton.current?.click()}>
              <ImagePlus size={18}/><span aria-hidden className={styles.shortcut}>0</span>
            </ActionIcon>
            <InkMenu compact label={selected?.tool === '文字' ? '文字颜色' : '画笔与描边颜色'}
              value={selected?.color ?? color}
              onChange={next => {
                setColor(next);
                control.current?.changeColor(next);
              }} />
            <span className={styles.line} />
          </div>
          <Menu position="bottom-end" shadow="md" width={190} zIndex={310}>
            <Menu.Target>
              <Button variant="light" size="compact-sm" leftSection={<Workflow size={16} />}>
                {nodes.some(([n]) => n === tool) ? tool : '图表'}
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label>插入模板</Menu.Label>
              {diagrams.map(([name, Symbol]) => (
                <Menu.Item
                  key={name}
                  leftSection={<Symbol size={16} />}
                  onClick={() => control.current?.insert(name)}
                >
                  {name}
                </Menu.Item>
              ))}
              <Menu.Divider />
              <Menu.Label>添加节点</Menu.Label>
              {nodes.map(([name, Symbol]) => (
                <Menu.Item key={name} leftSection={<Symbol size={16} />} onClick={() => choose(name)}>
                  {name}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        </div>
      )}
      <div className={styles.surface}>
        <canvas
          ref={canvas}
          data-autofocus={boardId ? true : undefined}
          tabIndex={0}
          aria-label="协作画板"
          className={styles.canvas}
          style={{ cursor: readOnly || tool === '平移' ? 'grab' : tool === '选择' ? 'default' : 'crosshair' }}
        />
        <canvas
          ref={mini}
          hidden
          width={320}
          height={200}
          aria-label="画板小地图"
          title="点击或拖动定位"
          className={styles.mini}
        />
        {count > 1 && !readOnly && tool === '选择' && (
          <div className={styles.properties}>
            <span style={{ fontSize: 13, paddingInline: 8 }}>已选 {count} 项</span>
            <Icon name="删除选中元素" action={() => control.current?.remove()}>
              <Trash2 size={16} />
            </Icon>
          </div>
        )}
        {count === 1 && selected && !readOnly && tool === '选择' && (
          <div className={styles.properties}>
            {selected.tool !== '图片' && selected.tool !== '文字' && selected.tool !== '时序图' &&
              <label>线宽<select aria-label="线宽" value={selected.strokeWidth ?? 2.4}
                onChange={e=>control.current?.style('strokeWidth',Number(e.target.value))}>
                {[1,2,2.4,4,6,8,12].map(n=><option key={n} value={n}>{n} px</option>)}
              </select></label>}
            <label>不透明度<select aria-label="不透明度" value={selected.opacity ?? 1}
              onChange={e=>control.current?.style('opacity',Number(e.target.value))}>
              {[1,.9,.75,.5,.25,.1].map(n=><option key={n} value={n}>{n*100}%</option>)}
            </select></label>
            {editable && selected.tool !== '连接' && selected.tool !== '时序图' && selected.tool !== '文字' && <>
              <InkMenu label="填充" value={selected.fillColor ??
                (selected.tool === '便签' ? '#fff2a8' : selected.tool === '主题' ? selected.color : '#ffffff')}
                onChange={next => control.current?.changeColor(next, 'fillColor')} />
              <InkMenu label="文字" value={selected.textColor ?? (selected.tool === '主题' ? '#ffffff' : '#1e3047')}
                onChange={next => control.current?.changeColor(next, 'textColor')} />
            </>}
            {editable && (
              <Button variant="subtle" color="gray" size="compact-xs" onClick={() => setEditing(selected)}>
                {selected.tool === '时序图'
                  ? '编辑时序图'
                  : selected.tool === '实体'
                    ? '编辑字段'
                    : selected.tool === '连接'
                      ? '关系标签'
                      : '编辑文字'}
              </Button>
            )}
            {selected.tool === '实体' && (
              <Button size="compact-xs" variant="light" onClick={() => control.current?.extend('实体')}>
                关联实体
              </Button>
            )}
            {['流程', '判断', '椭圆'].includes(selected.tool) && (
              <>
                <Button size="compact-xs" variant="light" onClick={() => control.current?.extend('流程')}>
                  下一步
                </Button>
                <Button size="compact-xs" variant="light" onClick={() => control.current?.extend('判断')}>
                  加判断
                </Button>
              </>
            )}
            {branchCount !== 0 && (
              <Button variant="subtle" size="compact-xs" onClick={() => control.current?.toggle()}>
                {branchCount < 0 ? '展开' : '收起'} {Math.abs(branchCount)}
              </Button>
            )}
            {selected.tool === '主题' && (
              <Button variant="light" size="compact-xs" onClick={() => control.current?.child()}>
                添加分支
              </Button>
            )}
            {selected.tool !== '连接' && (
              <>
                <Icon name="旋转 90°" action={() => control.current?.angle((selected.angle ?? 0) + 90)}>
                  <RotateCw size={16} />
                </Icon>
                <NumberInput
                  key={selected.id + ':' + selected.angle}
                  aria-label="旋转角度"
                  size="xs"
                  w={69}
                  hideControls
                  suffix="°"
                  defaultValue={selected.angle ?? 0}
                  decimalScale={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  onBlur={(e) => {
                    const n = parseFloat(e.currentTarget.value);
                    if (Number.isFinite(n) && n !== (selected.angle ?? 0)) control.current?.angle(n);
                  }}
                />
                {selected.tool !== '图片' && (
                  <Icon name="复制元素" action={() => control.current?.duplicate()}>
                    <Copy size={15} />
                  </Icon>
                )}
              </>
            )}
            <Icon name="删除" action={() => control.current?.remove()}>
              <Trash2 size={16} />
            </Icon>
          </div>
        )}
        {tool === '连接' && (
          <button className={styles.hint} onClick={() => choose('选择')}>
            {(selected ? '选择终点 · 点击此处取消' : '拖动连线或依次点击两个节点 · 点击此处取消')}
          </button>
        )}
        {!readOnly && <div className={styles.history}>
            <Icon name="撤销" historyKeys="Control+Z Meta+Z" action={() => control.current?.undo()}>
              <Undo2 size={17} />
            </Icon>
            <Icon name="重做" historyKeys="Control+Y Control+Shift+Z Meta+Shift+Z" action={() => control.current?.redo()}>
              <Redo2 size={17} />
            </Icon>
        </div>}
        <div className={styles.zoom}>
          <Icon name="缩小" action={() => control.current?.zoom(0.8)}>
            <Minus size={16} />
          </Icon>
          <Button
            size="compact-xs"
            color="gray"
            variant="subtle"
            aria-label="还原 100%"
            onClick={() => control.current?.zoom(100 / Math.max(zoom, 1))}
          >
            {zoom}%
          </Button>
          <Icon name="放大" action={() => control.current?.zoom(1.25)}>
            <Plus size={16} />
          </Icon>
          <span className={styles.line} />
          <Icon name="适合画布" shortcut="F" action={() => control.current?.fit()}>
            <Scan size={16} />
          </Icon>
          {!boardId && <Icon name={expanded?'退出全屏':'全屏画板'} action={()=>setExpanded(!expanded)}>
            {expanded?<Minimize2 size={16}/>:<Maximize2 size={16}/>}
          </Icon>}
          <Icon name={clean?'显示工具栏':'隐藏工具栏'} action={()=>setClean(!clean)}>
            {clean?<Eye size={16}/>:<EyeOff size={16}/>}
          </Icon>
        </div>
      </div>
      <Modal
        opened={!!editing && !readOnly}
        onClose={() => {
          commitNode.current = null;
          pending.current = null;
          setEditing(undefined);
        }}
        centered
        size={editing?.tool === '时序图' ? 'xl' : 'md'}
        title={
          editing?.tool === '时序图'
            ? '编辑时序图'
            : editing?.tool === '实体'
              ? '编辑实体'
              : editing?.tool === '连接'
                ? '关系标签'
                : '编辑文字'
        }
        zIndex={320}
      >
        {editing?.sequence && editing.tool === '时序图' ? (
          <SequenceEditor
            key={editing.id}
            initial={editing.sequence}
            save={(sequence) => {
              const item = shapes.get(editing.id);
              if (item?.sequence && !readOnly) {
                const before = sequenceSize(item.sequence),
                  after = sequenceSize(sequence);
                shapes.set(item.id, {
                  ...item,
                  sequence,
                  w: (item.w * after.w) / before.w,
                  h: (item.h * after.h) / before.h,
                });
              }
              setEditing(undefined);
            }}
          />
        ) : (
          editing && (
            <>
              {editing.tool === '实体' && (
                <Text size="sm" c="dimmed" mb="sm">
                  第一行是表名，后续每行一个字段，可用 PK、FK 标记主键和外键。
                </Text>
              )}
              {editing.route === '关系' && (
                <Group mb="sm">
                  {['1 : 1', '1 : N', 'N : M'].map((text) => (
                    <Button
                      key={text}
                      size="compact-sm"
                      variant="light"
                      onClick={() => setEditing({ ...editing, text })}
                    >
                      {text}
                    </Button>
                  ))}
                </Group>
              )}
              <Textarea
                data-autofocus
                aria-label="元素内容"
                onFocus={(e) => e.currentTarget.select()}
                autosize
                minRows={2}
                maxRows={12}
                maxLength={500}
                value={editing.text}
                onChange={(e) => setEditing({ ...editing, text: e.currentTarget.value })}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) saveText();
                }}
              />
              <Button
                mt="md"
                disabled={['实体', '文字', '便签', '主题'].includes(editing.tool) && !editing.text.trim()}
                onClick={saveText}
              >
                确定
              </Button>
            </>
          )
        )}
      </Modal>
    </div>
  );
}
