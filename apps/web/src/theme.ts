import { createTheme } from '@mantine/core';
import type { MantineColorsTuple } from '@mantine/core';

/**
 * 品牌色：松绿色系，与正文的高对比背景配套，只用于主按钮、焦点和选中态。
 * 颜色 / 边框 / 圆角 / 焦点样式同时以 src/styles/global.css 的 --app-* 变量暴露，
 * 页面与组件只引用主题或这些变量，不写字面色值。
 */
const brand: MantineColorsTuple = [
  '#eff7f3', '#dfede6', '#c2ded2', '#95c9b5', '#78bba4',
  '#41876e', '#286653', '#205543', '#1b4538', '#13342c',
];

export const theme = createTheme({
  primaryColor: 'brand',
  primaryShade: { light: 6, dark: 4 },
  colors: { brand },
  defaultRadius: 'md',
  focusRing: 'auto',
  fontFamily:
    "system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif",
  headings: { fontWeight: '600' },
  components: {
    Button: { defaultProps: { radius: 'md' } },
    TextInput: { defaultProps: { radius: 'md' } },
    PasswordInput: { defaultProps: { radius: 'md' } },
  },
});
