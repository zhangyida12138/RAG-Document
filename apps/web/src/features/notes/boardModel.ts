import type { SequenceData } from '@ragdoc/contracts';
import { drawSequence, exampleSequence, sequenceSize } from './sequence.ts';
import type * as Y from 'yjs';

export const tools = [
  '选择',
  '平移',
  '画笔',
  '矩形',
  '椭圆',
  '箭头',
  '便签',
  '文字',
  '流程',
  '判断',
  '主题',
  '实体',
  '连接',
  '图片',
  '时序图',
] as const;
export type Tool = (typeof tools)[number];
export type Point = { x: number; y: number };
export type Shape = Point & {
  id: string;
  tool: Tool;
  w: number;
  h: number;
  color: string;
  strokeWidth?: number;
  opacity?: number;
  fillColor?: string;
  textColor?: string;
  points: Point[];
  text: string;
  angle?: number;
  sequence?: SequenceData;
  from?: string;
  to?: string;
  route?: '步骤' | '分支' | '关系';
};
export type Diagram = '流程图' | '思维导图' | 'ER 图' | '时序图';
export function make(tool: Tool, x: number, y: number, text = '', color = '#2467cc'): Shape {
  const [w, h] =
    tool === '实体'
      ? [212, 128]
      : tool === '判断'
        ? [164, 96]
        : tool === '便签' || tool === '文字'
          ? [184, 104]
          : [160, 58];
  return { id: crypto.randomUUID(), tool, x, y, text, color, points: [], w: w!, h: h! };
}
export const nodeTool = (s: Shape) => !['连接', '画笔', '箭头'].includes(s.tool);
export function connect(a: Shape, b: Shape, label?: string): Shape {
  const route =
    a.tool === '实体' && b.tool === '实体'
      ? '关系'
      : a.tool === '主题' && b.tool === '主题'
        ? '分支'
        : '步骤';
  return {
    ...make('连接', 0, 0, label ?? (route === '关系' ? '1 : N' : ''), route === '分支' ? b.color : '#667894'),
    from: a.id,
    to: b.id,
    route,
  };
}
export function template(kind: Diagram, x: number, y: number) {
  if (kind === '时序图') {
    const sequence = exampleSequence(),
      { w, h } = sequenceSize(sequence);
    return [{ ...make('时序图', x - w / 2, y - h / 2), w, h, sequence }];
  }
  if (kind === 'ER 图') {
    const a = make('实体', x - 360, y - 64, '用户\nPK  id : bigint\n姓名 : varchar\n邮箱 : varchar');
    const b = make(
      '实体',
      x + 150,
      y - 64,
      '订单\nPK  id : bigint\nFK  用户_id : bigint\n金额 : decimal',
      '#087d70',
    );
    return [a, b, connect(a, b)];
  }
  if (kind === '思维导图') {
    const a = make('主题', x - 190, y - 29, '中心主题');
    const children = ['目标', '行动', '复盘'].map((t, i) =>
      make('主题', x + 85, y - 29 + (i - 1) * 104, t, ['#7256c7', '#087d70', '#bf601a'][i]),
    );
    return [a, ...children, ...children.map((c) => connect(a, c))];
  }
  const a = make('椭圆', x - 408, y - 29, '开始'),
    b = make('流程', x - 188, y - 29, '处理请求'),
    c = make('判断', x + 34, y - 48, '是否通过？', '#7256c7'),
    d = make('椭圆', x + 264, y - 29, '完成', '#087d70'),
    e = make('流程', x + 36, y + 118, '修改后重试', '#bf601a');
  return [
    a,
    b,
    c,
    d,
    e,
    connect(a, b),
    connect(b, c),
    connect(c, d, '是'),
    connect(c, e, '否'),
    connect(e, b),
  ];
}
export function rawBox(s: Shape) {
  if (s.tool !== '画笔')
    return { x: Math.min(s.x, s.x + s.w), y: Math.min(s.y, s.y + s.h), w: Math.abs(s.w), h: Math.abs(s.h) };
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
export const center = (b: { x: number; y: number; w: number; h: number }) => ({
  x: b.x + b.w / 2,
  y: b.y + b.h / 2,
});
export function rotate(p: Point, o: Point, degrees: number) {
  const a = (degrees * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a),
    x = p.x - o.x,
    y = p.y - o.y;
  return { x: o.x + x * c - y * s, y: o.y + x * s + y * c };
}
export const corners = [
  { x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 },
] as const;
export type Corner = typeof corners[number];

export function resizeCorner(shape: Shape, corner: Corner, delta: Point, free: boolean) {
  const b = rawBox(shape);
  const angle = shape.angle ?? 0;
  // 在元素自身坐标系中计算尺寸，再将中心平移量转回画布坐标，保持对角不动。
  const origin = { x: 0, y: 0 };
  const local = rotate(delta, origin, -angle);
  let w = b.w + corner.x * local.x;
  let h = b.h + corner.y * local.y;
  if (shape.tool === '画笔') {
    w = b.w ? Math.max(1, w) : 0;
    h = b.h ? Math.max(1, h) : 0;
  } else if (shape.tool === '图片' && !free && b.w && b.h) {
    const ratio = Math.max(24 / b.w, 20 / b.h, (w * b.w + h * b.h) / (b.w ** 2 + b.h ** 2));
    w = b.w * ratio;
    h = b.h * ratio;
  } else if (shape.tool !== '箭头') {
    w = Math.max(24, w);
    h = Math.max(20, h);
  }
  const shift = rotate({ x: corner.x * (w - b.w) / 2, y: corner.y * (h - b.h) / 2 }, origin, angle);
  const mid = center(b);
  if (shape.tool === '画笔') {
    const sx = b.w ? w / b.w : 1, sy = b.h ? h / b.h : 1;
    return {
      x: mid.x + shift.x + (shape.x - mid.x) * sx,
      y: mid.y + shift.y + (shape.y - mid.y) * sy,
      points: shape.points.map(p => ({ x: p.x * sx, y: p.y * sy })),
    };
  }
  if (shape.w < 0) w = -w;
  if (shape.h < 0) h = -h;
  return { x: mid.x + shift.x - w / 2, y: mid.y + shift.y - h / 2, w, h };
}

export function box(s: Shape) {
  const b = rawBox(s);
  if (!s.angle) return b;
  const a = (s.angle * Math.PI) / 180,
    c = Math.abs(Math.cos(a)),
    d = Math.abs(Math.sin(a)),
    w = b.w * c + b.h * d,
    h = b.w * d + b.h * c;
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}
export function distance(p: Point, a: Point, b: Point) {
  const x = b.x - a.x,
    y = b.y - a.y,
    t = Math.min(1, Math.max(0, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1)));
  return Math.hypot(p.x - a.x - t * x, p.y - a.y - t * y);
}
export function contains(s: Shape, p: Point, t: number) {
  const b = rawBox(s),
    q = rotate(p, center(b), -(s.angle ?? 0));
  if (s.tool === '箭头') return distance(q, s, { x: s.x + s.w, y: s.y + s.h }) < t;
  if (s.tool === '画笔') {
    let last: Point = s;
    for (const v of s.points) {
      const next = { x: s.x + v.x, y: s.y + v.y };
      if (distance(q, last, next) < t) return true;
      last = next;
    }
    return Math.hypot(q.x - s.x, q.y - s.y) < t;
  }
  return q.x >= b.x - t && q.x <= b.x + b.w + t && q.y >= b.y - t && q.y <= b.y + b.h + t;
}
export function fitBoard(shapes: Iterable<Shape>, width: number, height: number) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const s of shapes) {
    if (s.tool === '连接') continue;
    const b = box(s);
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  if (!Number.isFinite(left)) return { scale: 1, dx: 0, dy: 0 };
  const scale = Math.min(
    1,
    Math.max(1, width - 64) / Math.max(1, right - left),
    Math.max(1, height - 64) / Math.max(1, bottom - top),
  );
  return { scale, dx: (width - (left + right) * scale) / 2, dy: (height - (top + bottom) * scale) / 2 };
}
function port(node: Shape, direction: Point) {
  const b = rawBox(node),
    o = center(b),
    angle = node.angle ?? 0;
  const q = rotate({ x: o.x + direction.x, y: o.y + direction.y }, o, -angle);
  const x = (Math.abs(q.x - o.x) * 2) / Math.max(1, b.w),
    y = (Math.abs(q.y - o.y) * 2) / Math.max(1, b.h);
  const r = node.tool === '判断' ? x + y : node.tool === '椭圆' ? Math.hypot(x, y) : Math.max(x, y);
  return { x: o.x + direction.x / (r || 1), y: o.y + direction.y / (r || 1) };
}
export function path(s: Shape, get: (id: string) => Shape | undefined) {
  const a = get(s.from!),
    b = get(s.to!);
  if (!a || !b) return [];
  const m = center(a),
    n = center(b),
    horizontal = Math.abs(m.x - n.x) > Math.abs(m.y - n.y);
  if (
    s.route === '步骤' &&
    Math.abs(m.x - n.x) > (a.w + b.w) / 2 + 12 &&
    Math.abs(m.y - n.y) > (a.h + b.h) / 2 + 12
  ) {
    const p = port(a, { x: Math.sign(n.x - m.x), y: 0 }),
      q = port(b, { x: 0, y: Math.sign(m.y - n.y) });
    return [p, { x: q.x, y: p.y }, { x: q.x, y: (p.y + q.y) / 2 }, q];
  }
  const dir = horizontal ? { x: Math.sign(n.x - m.x) || 1, y: 0 } : { y: Math.sign(n.y - m.y) || 1, x: 0 };
  const p = port(a, dir),
    q = port(b, { x: -dir.x, y: -dir.y });
  const x = (p.x + q.x) / 2,
    y = (p.y + q.y) / 2;
  return horizontal ? [p, { x, y: p.y }, { x, y: q.y }, q] : [p, { x: p.x, y }, { x: q.x, y }, q];
}
function head(c: CanvasRenderingContext2D, a: Point, b: Point) {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  for (const offset of [-0.48, 0.48]) {
    c.moveTo(b.x, b.y);
    c.lineTo(b.x - 11 * Math.cos(angle + offset), b.y - 11 * Math.sin(angle + offset));
  }
}
export function paintLink(
  c: CanvasRenderingContext2D,
  s: Shape,
  get: (id: string) => Shape | undefined,
  selected = false,
  dark = false,
) {
  const pts = path(s, get);
  if (!pts.length) return;
  const [a, b, d, e] = pts as [Point, Point, Point, Point];
  c.save();
  c.beginPath();
  c.moveTo(a.x, a.y);
  c.strokeStyle = selected ? '#007aff' : s.color;
  c.globalAlpha *= s.opacity ?? 1;
  c.lineWidth = selected ? (s.strokeWidth ?? 2) + 1.6 : (s.strokeWidth ?? 2);
  if (s.route === '分支') c.bezierCurveTo(b.x, b.y, d.x, d.y, e.x, e.y);
  else {
    for (const p of pts) c.lineTo(p.x, p.y);
    if (s.route === '步骤') head(c, d, e);
  }
  c.stroke();
  if (s.text) {
    const x = (b.x + d.x) / 2,
      y = (b.y + d.y) / 2;
    c.font = '500 14px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const width = Math.min(152, c.measureText(s.text).width + 12);
    c.fillStyle = dark ? '#161b22' : '#fafbfc';
    c.fillRect(x - width / 2, y - 11, width, 22);
    c.fillStyle = s.textColor ?? (dark ? '#e6edf3' : '#394965');
    c.fillText(s.text, x, y, 140);
  }
  c.restore();
}
export function paint(c: CanvasRenderingContext2D, s: Shape, image?: HTMLImageElement, dark = false) {
  const { x, y, w, h, tool, color, text } = s;
  if (tool === '连接') return;
  c.save();
  if (s.angle) {
    const o = center(rawBox(s));
    c.translate(o.x, o.y);
    c.rotate((s.angle * Math.PI) / 180);
    c.translate(-o.x, -o.y);
  }
  c.strokeStyle = color;
  c.fillStyle = color;
  c.globalAlpha *= s.opacity ?? 1;
  c.lineWidth = s.strokeWidth ?? 2.4;
  c.beginPath();
  if (tool === '时序图' && s.sequence) {
    const base = sequenceSize(s.sequence);
    c.translate(x, y);
    c.scale(w / base.w, h / base.h);
    drawSequence(c, s.sequence, color, dark);
  } else if (tool === '图片') {
    if (image?.naturalWidth) c.drawImage(image, x, y, w, h);
    else {
      c.fillStyle = '#e5eaf2';
      c.fillRect(x, y, w, h);
    }
  } else if (tool === '画笔') {
    c.moveTo(x, y);
    for (const p of s.points) c.lineTo(x + p.x, y + p.y);
    c.stroke();
  } else if (tool === '箭头') {
    const end = { x: x + w, y: y + h };
    c.moveTo(x, y);
    c.lineTo(end.x, end.y);
    head(c, s, end);
    c.stroke();
  } else {
    const b = rawBox(s),
      o = center(b);
    if (tool === '椭圆') c.ellipse(o.x, o.y, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
    else if (tool === '判断') {
      c.moveTo(o.x, b.y);
      c.lineTo(b.x + b.w, o.y);
      c.lineTo(o.x, b.y + b.h);
      c.lineTo(b.x, o.y);
      c.closePath();
    } else c.roundRect(b.x, b.y, b.w, b.h, tool === '矩形' ? 0 : tool === '主题' ? 24 : 10);
    if (tool !== '文字') {
      c.fillStyle = s.fillColor ?? (tool === '便签' ? '#fff2a8' : tool === '主题' ? color : '#fff');
      if (s.fillColor || !['矩形', '椭圆'].includes(tool) || text) c.fill();
      if (tool !== '便签') c.stroke();
    }
    if (text) {
      c.clip();
      const lines = text.split('\n');
      c.font = '16px system-ui';
      c.fillStyle = s.textColor ?? (tool === '主题' ? '#fff' : tool === '文字' ? color : '#1e3047');
      if (tool === '实体') {
        c.fillStyle = color;
        c.fillRect(b.x, b.y, b.w, 36);
        c.fillStyle = '#fff';
        c.font = '600 16px system-ui';
        c.fillText(lines[0]!, b.x + 12, b.y + 24, Math.max(1, b.w - 24));
        c.fillStyle = s.textColor ?? '#253957';
        c.font = '14px monospace';
        lines
          .slice(1)
          .forEach((line, i) => c.fillText(line, b.x + 12, b.y + 59 + i * 24, Math.max(1, b.w - 24)));
      } else if (tool === '便签' || tool === '文字')
        lines.forEach((line, i) => c.fillText(line, b.x + 10, b.y + 24 + i * 22, Math.max(1, b.w - 20)));
      else {
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        lines.forEach((line, i) =>
          c.fillText(
            line,
            o.x,
            o.y + (i - (lines.length - 1) / 2) * 21,
            Math.max(1, b.w * (tool === '判断' ? 0.62 : 1) - 20),
          ),
        );
      }
    }
  }
  c.restore();
}

// Keep image bytes out of shape updates, so dragging only sends geometry.
export function imageCache(assets: Y.Map<Uint8Array>, schedule: () => void) {
  const cache = new Map<string, HTMLImageElement>();
  const invalidate = (e: Y.YMapEvent<Uint8Array>) => {
    for (const key of e.keysChanged) cache.delete(key);
    schedule();
  };
  assets.observe(invalidate);
  return {
    get(id: string) {
      if (cache.has(id)) return cache.get(id);
      const bytes = assets.get(id);
      if (!bytes) return;
      const image = new Image();
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
      image.onload = image.onerror = () => {
        URL.revokeObjectURL(url);
        if (cache.get(id) === image) schedule();
      };
      cache.set(id, image);
      image.src = url;
      return image;
    },
    destroy() {
      cache.clear();
      assets.unobserve(invalidate);
    },
  };
}
export async function prepareImage(file: File, maxBytes = 300000) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024)
    throw Error('请选择 12 MiB 以内的 PNG、JPEG 或 WebP 图片');
  const source = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    for (const edge of [1800, 1280, 960, 640, ...(maxBytes < 300000 ? [540, 480, 400, 320, 240, 160] : [])]) {
      const ratio = Math.min(1, edge / Math.max(source.width, source.height));
      canvas.width = Math.max(1, Math.round(source.width * ratio));
      canvas.height = Math.max(1, Math.round(source.height * ratio));
      canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', maxBytes < 300000 && edge <= 960 ? 0.72 : 0.84));
      if (blob && blob.size <= maxBytes)
        return {
          bytes: new Uint8Array(await blob.arrayBuffer()),
          width: canvas.width,
          height: canvas.height,
        };
    }
    throw Error('压缩后图片仍过大，请裁剪后重试');
  } finally {
    source.close();
  }
}
