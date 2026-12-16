export const COPY_LINK_WARNING =
  '链接有效期为 10 分钟。期间登录并打开链接的用户将永久获得本篇文章的阅读权限，链接过期不会收回权限。请仅发送给可信的接收人。';

export type CopyLinkOptions = {
  confirmed: boolean;
  /** 向后端申请临时链接（10 分钟有效）。 */
  createLink: () => Promise<string>;
  writeText: (text: string) => Promise<void>;
  onCopied: (link: string) => void;
  onError: (error: unknown) => void;
};

/**
 * 复制链接前的二次确认：
 * - confirmed=false（用户取消/关闭弹窗）：不请求后端、不写入剪贴板，返回 false；
 * - confirmed=true：先调用 createLink 获取临时链接，再写入剪贴板；成功触发 onCopied，失败触发 onError。
 */
export async function copyLinkAfterConfirm({
  confirmed,
  createLink,
  writeText,
  onCopied,
  onError,
}: CopyLinkOptions): Promise<boolean> {
  if (!confirmed) return false;
  let link: string;
  try {
    link = await createLink();
  } catch (error) {
    onError(error);
    return false;
  }
  try {
    await writeText(link);
  } catch (error) {
    onError(error);
    return false;
  }
  onCopied(link);
  return true;
}
