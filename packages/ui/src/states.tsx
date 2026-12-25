'use client';

import { createContext, forwardRef, useCallback, useContext, useId, useLayoutEffect, useState, type HTMLAttributes, type ReactNode } from 'react';

export type LoadingStateProps = HTMLAttributes<HTMLDivElement> & {
  /** Short accessible and visible description of the work in progress. */
  label?: string;
  /** Optional supporting text for longer loading operations. */
  detail?: string;
  /** Inline keeps the indicator compact; section centers it in its available space. */
  layout?: 'inline' | 'section';
  /** Keep independent panel loading within that panel instead of the workspace canvas. */
  local?: boolean;
};

type LoadingEntry = { label: string; detail?: string };
type RegisterLoading = (id: string, entry: LoadingEntry | null) => void;
const LoadingScope = createContext<RegisterLoading | null>(null);

const LoadingPresentation = forwardRef<HTMLDivElement, LoadingStateProps>(function LoadingPresentation(
  { label = 'Loading', detail, layout = 'section', className = '', local: _local, ...props }, ref,
) {
  return <div {...props} ref={ref} role="status" aria-live="polite" aria-busy="true"
    className={`ui-loading-state ui-loading-state-${layout} ${className}`}>
    <span aria-hidden className="ui-spinner" />
    <span className="ui-loading-copy"><span className="ui-loading-label">{label}</span>{detail && <span className="ui-loading-detail">{detail}</span>}</span>
  </div>;
});

/** A single, stable loading indicator for the active workspace's main content area.
 *  Nested section requests share the indicator, instead of painting competing spinners.
 *  Inline and explicitly independent panel states remain local.
 */
export function WorkspaceLoadingScope({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Map<string, LoadingEntry>>(() => new Map());
  const register = useCallback<RegisterLoading>((id, entry) => {
    setEntries(previous => {
      if (!entry && !previous.has(id)) return previous;
      if (entry && previous.get(id)?.label === entry.label && previous.get(id)?.detail === entry.detail) return previous;
      const next = new Map(previous);
      if (entry) next.set(id, entry);
      else next.delete(id);
      return next;
    });
  }, []);
  const active = Array.from(entries.values()).at(-1);
  return <LoadingScope.Provider value={register}>
    {children}
    {active && <LoadingPresentation data-workspace-loader="" className="ui-workspace-loader" label={active.label} detail={active.detail} />}
  </LoadingScope.Provider>;
}

/** Consistent, accessible loading presentation for pages and sections. */
export const LoadingState = forwardRef<HTMLDivElement, LoadingStateProps>(function LoadingState(
  { label = 'Loading', detail, layout = 'section', local = false, ...props }, ref,
) {
  const scope = useContext(LoadingScope);
  const id = useId();
  const central = !!scope && layout === 'section' && !local;
  useLayoutEffect(() => {
    if (!central || !scope) return;
    scope(id, { label, detail });
    return () => scope(id, null);
  }, [scope, central, id, label, detail]);
  if (central) return null;
  return <LoadingPresentation {...props} ref={ref} label={label} detail={detail} layout={layout} />;
});

export type EmptyStateProps = HTMLAttributes<HTMLDivElement> & {
  /** Heading that explains why the section has no content. */
  title: string;
  /** Suggested next step or additional context. */
  description?: string;
  /** Optional decorative icon or illustration. */
  icon?: ReactNode;
  /** Optional action buttons or links. */
  children?: ReactNode;
  /** Compact is intended for small panels and individual columns. */
  layout?: 'compact' | 'section';
};

/** Consistent empty-state layout with optional icon and next-step actions. */
export const EmptyState = forwardRef<HTMLDivElement, EmptyStateProps>(function EmptyState(
  { title, description, icon, children, layout = 'section', className = '', ...props }, ref,
) {
  return <div {...props} ref={ref} className={`ui-empty-state ui-empty-state-${layout} ${className}`}>
    {icon && <span aria-hidden className="ui-empty-icon">{icon}</span>}
    <h3 className="ui-empty-title">{title}</h3>
    {description && <p className="ui-empty-description">{description}</p>}
    {children && <div className="ui-empty-actions">{children}</div>}
  </div>;
});
