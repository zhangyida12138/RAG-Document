import { box, paint, paintLink, type Shape } from './boardModel.ts';

// Cache content independently of the camera. Panning only composites the bitmap and viewport.
export function overview(
  el: HTMLCanvasElement,
  theme: { dark: boolean },
  shapes: Map<string, Shape>,
  image: (id: string) => HTMLImageElement | undefined,
  go: (x: number, y: number) => void,
) {
  const layer = document.createElement('canvas');
  layer.width = 640;
  layer.height = 400;
  const c = el.getContext('2d')!,
    ink = layer.getContext('2d')!;
  let dirty = true,
    left = 0,
    top = 0,
    width = 0,
    height = 0,
    scale = 1,
    x = 0,
    y = 0,
    tracking = false;
  function rebuild() {
    dirty = false;
    left = top = Infinity;
    let right = -Infinity,
      bottom = -Infinity;
    shapes.forEach((s) => {
      if (s.tool === '连接') return;
      const b = box(s);
      left = Math.min(left, b.x);
      top = Math.min(top, b.y);
      right = Math.max(right, b.x + b.w);
      bottom = Math.max(bottom, b.y + b.h);
    });
    ink.resetTransform();
    ink.clearRect(0, 0, 640, 400);
    width = height = 0;
    if (!Number.isFinite(left)) return;
    const z = Math.min(632 / Math.max(1, right - left), 392 / Math.max(1, bottom - top));
    left -= 4 / z;
    top -= 4 / z;
    width = 640 / z;
    height = 400 / z;
    ink.setTransform(z, 0, 0, z, -left * z, -top * z);
    shapes.forEach((s) => {
      if (s.tool === '连接') paintLink(ink, s, (id) => shapes.get(id), false, theme.dark);
    });
    shapes.forEach((s) => {
      if (s.tool !== '连接') paint(ink, s, s.tool === '图片' ? image(s.id) : undefined, theme.dark);
    });
  }
  function navigate(e: PointerEvent) {
    const r = el.getBoundingClientRect();
    go(
      (((e.clientX - r.left) * 320) / r.width - x) / scale,
      (((e.clientY - r.top) * 200) / r.height - y) / scale,
    );
  }
  el.onpointerdown = (e) => {
    if (e.button !== 0) return;
    tracking = true;
    el.setPointerCapture(e.pointerId);
    navigate(e);
  };
  el.onpointermove = (e) => {
    if (tracking) navigate(e);
  };
  el.onlostpointercapture = () => {
    tracking = false;
  };
  return {
    invalidate() {
      dirty = true;
    },
    draw(l: number, t: number, w: number, h: number) {
      if (dirty) rebuild();
      el.hidden = !width;
      if (!width) return;
      if (!tracking) {
        const a = Math.min(left, l),
          b = Math.min(top, t),
          dw = Math.max(left + width, l + w) - a,
          dh = Math.max(top + height, t + h) - b;
        scale = Math.min(300 / dw, 180 / dh);
        x = 160 - (a + dw / 2) * scale;
        y = 100 - (b + dh / 2) * scale;
      }
      c.clearRect(0, 0, 320, 200);
      c.drawImage(layer, x + left * scale, y + top * scale, width * scale, height * scale);
      c.fillStyle = '#007aff13';
      c.strokeStyle = '#007aff';
      c.lineWidth = 2.5;
      c.beginPath();
      c.rect(x + l * scale, y + t * scale, w * scale, h * scale);
      c.fill();
      c.stroke();
    },
    destroy() {
      el.onpointerdown = el.onpointermove = el.onlostpointercapture = null;
    },
  };
}
