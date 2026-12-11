/**
 * 时间展示：只做「今天 / 本月 / 更早」三档，避免在窄侧栏里塞完整时间戳。
 * 服务端时间统一是 ISO 字符串（UTC），这里按本地时区渲染。
 */

const TIME_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const DATE_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
});

/** 非法或缺失时间返回空串，调用方按「无时间」处理，不显示 Invalid Date。 */
export function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return `今天 ${TIME_FORMATTER.format(date)}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return DATE_FORMATTER.format(date);
  }
  return `${date.getFullYear()}年${DATE_FORMATTER.format(date)}`;
}
