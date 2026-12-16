export type TextTypeLevel = 0 | 1 | 2 | 3;

export type TextType = {
  level: TextTypeLevel;
  label: string;
  hint: string;
};

/** 选区可切换的文本类型：正文（段落）与 H1–H3 标题。 */
export const TEXT_TYPES: readonly TextType[] = [
  { level: 0, label: '正文', hint: '段落' },
  { level: 1, label: '一级标题', hint: 'H1' },
  { level: 2, label: '二级标题', hint: 'H2' },
  { level: 3, label: '三级标题', hint: 'H3' },
];

/** 根据编辑器当前激活状态解析选区所在块的文本类型；非标题统一归为正文。 */
export function resolveTextTypeLevel(
  isActive: (name: string, attrs?: Record<string, unknown>) => boolean,
): TextTypeLevel {
  for (const level of [1, 2, 3] as const) {
    if (isActive('heading', { level })) return level;
  }
  return 0;
}
