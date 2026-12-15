import type { Shape } from './boardModel.ts';

export const layerActions = ['置顶', '置底', '向上一层', '向下一层'] as const;
export type LayerAction = typeof layerActions[number];

// 从底到顶。旧画板的连接线默认在图形下方，新增元素排在已排序的元素之后。
export function orderedShapes(items: Iterable<Shape>, order?: string[]) {
  const rest = new Map(Array.from(items, item => [item.id, item]));
  const result: Shape[] = [];
  for (const id of order ?? []) {
    const item = rest.get(id);
    if (item) result.push(item);
    rest.delete(id);
  }
  const added = [...rest.values()];
  if (!order) added.sort((a, b) => Number(b.tool === '连接') - Number(a.tool === '连接'));
  return result.concat(added);
}

export function moveLayers(items: Shape[], selected: ReadonlySet<string>, action: LayerAction) {
  const marked = (item: Shape) => selected.has(item.id);
  if (action === '置顶' || action === '置底') {
    const group = items.filter(marked);
    const rest = items.filter(item => !marked(item));
    return action === '置顶' ? rest.concat(group) : group.concat(rest);
  }
  // 从移动方向的前端开始，使连续选中的元素一起越过相邻的未选元素。
  const result = items.slice();
  const step = action === '向上一层' ? 1 : -1;
  for (let i = step === 1 ? result.length - 2 : 1; i >= 0 && i < result.length; i -= step) {
    const item = result[i]!, neighbor = result[i + step]!;
    if (marked(item) && !marked(neighbor)) {
      result[i] = neighbor;
      result[i + step] = item;
    }
  }
  return result;
}
