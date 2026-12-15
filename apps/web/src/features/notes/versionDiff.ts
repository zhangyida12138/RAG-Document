export type Change = { kind: 'same' | 'add' | 'remove'; text: string };

// 先跳过公共前后缀，只对变化区间做最长公共子序列。大范围改写按整段比较，限制内存和 DOM 数量。
export function versionDiff(before: string, after: string): Change[] {
  const a = Array.from(before), b = Array.from(after);
  let start = 0, end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  const changes: Change[] = [];
  function push(kind: Change['kind'], text: string) {
    if (!text) return;
    const last = changes.at(-1);
    if (last?.kind === kind) last.text += text;
    else changes.push({ kind, text });
  }
  push('same', a.slice(0, start).join(''));
  const x = a.slice(start, a.length - end), y = b.slice(start, b.length - end);
  if (!x.length || !y.length || (x.length + 1) * (y.length + 1) > 300000) {
    push('remove', x.join(''));
    push('add', y.join(''));
  } else {
    const width = y.length + 1;
    const scores = new Uint32Array((x.length + 1) * width);
    const score = (i: number, j: number) => scores[i * width + j]!;
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        scores[i * width + j] = x[i] === y[j] ? 1 + score(i + 1, j + 1)
          : Math.max(score(i + 1, j), score(i, j + 1));
    let i = 0, j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) {
        push('same', x[i++]!);
        j++;
      } else if (score(i + 1, j) >= score(i, j + 1)) push('remove', x[i++]!);
      else push('add', y[j++]!);
    }
    push('remove', x.slice(i).join(''));
    push('add', y.slice(j).join(''));
  }
  push('same', a.slice(a.length - end).join(''));
  return changes;
}
