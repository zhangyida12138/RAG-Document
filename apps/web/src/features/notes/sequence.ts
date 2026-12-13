import type { SequenceData } from '@ragdoc/contracts';
export function exampleSequence(): SequenceData {
  return {
    actors: ['用户', '应用', '服务端'],
    messages: [
      { from: 0, to: 1, label: '提交登录', reply: false },
      { from: 1, to: 2, label: '验证身份', reply: false },
      { from: 2, to: 1, label: '返回结果', reply: true },
      { from: 1, to: 0, label: '显示首页', reply: true },
    ],
  };
}
export function sequenceSize(data: SequenceData) {
  return { w: data.actors.length * 216, h: 140 + data.messages.length * 72 };
}
export function drawSequence(c: CanvasRenderingContext2D, data: SequenceData, color: string, dark = false) {
  const { w, h } = sequenceSize(data);
  const at = (i: number) => 108 + 216 * i;
  c.fillStyle = dark ? '#202936' : '#ffffff';
  c.beginPath();
  c.roundRect(0, 0, w, h, 14);
  c.fill();
  c.strokeStyle = dark ? '#465469' : '#dae3ee';
  c.lineWidth = 1;
  c.stroke();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  data.actors.forEach((name, i) => {
    const x = at(i);
    c.setLineDash([5, 5]);
    c.lineWidth = 1.4;
    c.strokeStyle = '#91a3bb';
    c.beginPath();
    c.moveTo(x, 59);
    c.lineTo(x, h - 59);
    c.stroke();
    c.setLineDash([]);
    for (const y of [18, h - 60]) {
      c.beginPath();
      c.roundRect(x - 82, y, 164, 42, 9);
      c.fillStyle = dark ? '#29384a' : '#f2f7ff';
      c.fill();
      c.strokeStyle = color;
      c.stroke();
      c.fillStyle = dark ? '#e6edf3' : '#172a45';
      c.font = '600 16px system-ui';
      c.fillText(name, x, y + 21, 148);
    }
  });
  data.messages.forEach(({ from, to, label, reply }, i) => {
    const a = at(from),
      b = at(to),
      y = 108 + i * 72,
      self = a === b,
      dir = self ? (from === data.actors.length - 1 ? -1 : 1) : Math.sign(b - a);
    c.strokeStyle = reply ? (dark ? '#a7bad0' : '#526982') : color;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(a, y);
    c.setLineDash(reply ? [6, 5] : []);
    if (self) {
      c.lineTo(a + dir * 66, y);
      c.lineTo(a + dir * 66, y + 23);
    }
    const tip = self ? y + 23 : y,
      sign = self ? -dir : dir;
    c.lineTo(b, tip);
    c.stroke();
    c.setLineDash([]);
    c.beginPath();
    c.moveTo(b - 10 * sign, tip - 5);
    c.lineTo(b, tip);
    c.lineTo(b - 10 * sign, tip + 5);
    c.stroke();
    if (!reply) {
      c.fillStyle = color;
      c.fill();
    }
    c.fillStyle = dark ? '#e6edf3' : '#24354d';
    c.font = '500 15px system-ui';
    c.fillText(
      i + 1 + '. ' + label,
      self ? a + dir * 91 : (a + b) / 2,
      y - 16,
      self ? 166 : Math.abs(a - b) - 22,
    );
  });
}
