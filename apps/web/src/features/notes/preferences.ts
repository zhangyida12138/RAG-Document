import { useLocalStorage } from '@mantine/hooks';
export function useWritingPreferences() {
  const [width, setWidth] = useLocalStorage({ key: 'ragdoc.page.width', defaultValue: 'normal' });
  const [size, setSize] = useLocalStorage({ key: 'ragdoc.page.size', defaultValue: 16 });
  const [line, setLine] = useLocalStorage({ key: 'ragdoc.page.line', defaultValue: 1.7 });
  return { width, setWidth, size, setSize, line, setLine };
}
export const keyGuide = [
  ['全局搜索与新建', 'Ctrl K'], ['搜索全部文档', 'Ctrl Shift F'], ['查找', 'Ctrl F'], ['替换', 'Ctrl H'],
  ['专注模式', 'Ctrl Shift .'], ['退出专注模式', 'Esc'], ['插入内容块', '/'], ['保存', 'Ctrl S'],
  ['粗体', 'Ctrl B'], ['斜体', 'Ctrl I'], ['撤销', 'Ctrl Z'], ['重做', 'Ctrl Shift Z'],
  ['画板重做', 'Ctrl Y'], ['选择、平移、画笔', '1 2 3'], ['矩形、椭圆、箭头', '4 5 6'],
  ['便签、文字、连接、图片', '7 8 9 0'], ['适合画布', 'F'],
] as const;
