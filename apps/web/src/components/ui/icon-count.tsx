import type { ReactNode } from 'react';

export function IconCount({ children, count, focus = false }: { children: ReactNode; count: number; focus?: boolean }) {
  return <span className="hive-count-anchor">{children}<span className={`hive-icon-count ${focus && count > 0 ? "focus-unread-dot" : ""}`} aria-label={`${count} unread`} data-visible={count > 0} data-dot={focus} aria-hidden="true"><span key={count} className="hive-count-number" data-count={count > 99 ? '99+' : String(count)}/></span></span>;
}
