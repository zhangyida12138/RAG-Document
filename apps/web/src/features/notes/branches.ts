import type { Shape } from './boardModel.ts';

// A hand-drawn map may contain cross-links. Only the first parent owns a subtree.
export function branches(items: Iterable<Shape>, folded: Set<string>, visible: Map<string, Shape>) {
  const all = Array.from(items);
  const parent = new Map<string, string>(),
    children = new Map<string, string[]>(),
    hidden = new Set<string>();
  visible.clear();
  for (const s of all) visible.set(s.id, s);
  for (const edge of all) {
    const a = edge.from,
      b = edge.to;
    if (
      edge.route !== '分支' ||
      !a ||
      !b ||
      parent.has(b) ||
      visible.get(a)?.tool !== '主题' ||
      visible.get(b)?.tool !== '主题'
    )
      continue;
    let p: string | undefined = a;
    while (p && p !== b) p = parent.get(p);
    if (p) continue;
    parent.set(b, a);
    if (!children.has(a)) children.set(a, []);
    children.get(a)!.push(b);
  }
  function descendants(id: string) {
    const result = [...(children.get(id) ?? [])];
    for (const next of result) result.push(...(children.get(next) ?? []));
    return result;
  }
  for (const id of folded) {
    if (!children.has(id) || hidden.has(id)) continue;
    for (const child of descendants(id)) hidden.add(child);
  }
  for (const id of hidden) visible.delete(id);
  for (const s of all)
    if (s.tool === '连接' && (hidden.has(s.from!) || hidden.has(s.to!))) visible.delete(s.id);
  return { children, descendants, parent };
}
