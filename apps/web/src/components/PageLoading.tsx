export function PageLoading({ compact = false, label = '正在加载…' }: { compact?: boolean; label?: string }) {
  return (
    <div className={compact ? 'page-loading compact' : 'page-loading'} role="status" aria-live="polite">
      {label}
    </div>
  );
}
