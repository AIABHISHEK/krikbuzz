import type { ReactNode } from "react";

/** Error banner (StatusMessage in the design system): what failed, the fix, and Retry. */
export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="kb-banner kb-banner--error" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button className="kb-button kb-button--quiet" type="button" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

/** Empty state: what is missing, then the next step. */
export function EmptyState({
  title,
  children,
  level = 2,
}: {
  title: string;
  children?: ReactNode;
  /** 1 when the empty state is the whole page (not found), so the page still has an h1. */
  level?: 1 | 2;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <div className="kb-empty">
      <Heading className="kb-heading">{title}</Heading>
      {children && <div className="kb-empty__text">{children}</div>}
    </div>
  );
}

/** Skeleton rows shown while loading; they only appear after 300ms. */
export function SkeletonRows({ rows = 3, label }: { rows?: number; label: string }) {
  const widths = ["70%", "90%", "50%", "80%", "60%"];
  return (
    <div className="skeleton-rows kb-delayed" role="status" aria-busy="true">
      <span className="kb-sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="kb-skeleton" style={{ width: widths[i % widths.length] }} />
      ))}
    </div>
  );
}
