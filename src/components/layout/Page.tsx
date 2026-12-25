import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';

/** 모든 화면의 본문 틀 */
export function Page({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <main id="main" tabIndex={-1} className={`page-x pb-28 pt-6 outline-none md:pb-20 lg:pt-8 ${className}`}>
      {children}
    </main>
  );
}

interface PageHeaderProps {
  title: string;
  /** 제목 옆에 옅게 붙는 개수나 짧은 요약 */
  count?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({ title, count, actions, className = '' }: PageHeaderProps) {
  return (
    <header className={`mb-6 flex min-h-9 flex-wrap items-center justify-between gap-x-6 gap-y-3 ${className}`}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h1 className="text-[24px] font-bold sm:text-[26px]">{title}</h1>
        {count !== undefined && <span className="tnum text-[14px] text-ink-muted">{count}</span>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** 작품·시리즈·작가 화면의 큰 제목 */
export function DetailTitle({ children }: { children: ReactNode }) {
  return <h1 className="text-balance text-[28px] font-bold sm:text-[30px]">{children}</h1>;
}

interface SectionHeadingProps {
  title: ReactNode;
  count?: ReactNode;
  action?: ReactNode;
  id?: string;
  className?: string;
  /** 아래에 선이 있는 탭이나 카드가 바로 이어지면 선을 뺀다 */
  plain?: boolean;
}

export function SectionHeading({ title, count, action, id, className = '', plain = false }: SectionHeadingProps) {
  return (
    <div className={`flex items-center gap-2 ${plain ? 'mb-3' : 'mb-4 border-b border-line pb-2.5'} ${className}`}>
      <h2 id={id} className="min-w-0 text-[16px]">
        {title}
      </h2>
      {count !== undefined && <span className="tnum shrink-0 text-[14px] text-ink-muted">{count}</span>}
      {action && <div className="ml-auto shrink-0">{action}</div>}
    </div>
  );
}

/** 표지 아래의 이름-값 줄. 값이 없는 줄은 그리지 않는다. */
export function MetaRows({ rows, className = '' }: { rows: { label: string; value: ReactNode }[]; className?: string }) {
  const shown = rows.filter((r) => r.value !== null && r.value !== undefined && r.value !== false && r.value !== '');
  if (shown.length === 0) return null;
  return (
    <dl className={`divide-y divide-line text-[14px] ${className}`}>
      {shown.map((r) => (
        <div key={r.label} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="shrink-0 text-ink-muted">{r.label}</dt>
          <dd className="tnum min-w-0 text-right text-ink">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface Crumb {
  label: string;
  to?: string;
}

export function Breadcrumbs({ items, className = '' }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label="현재 위치" className={`text-[13px] text-ink-muted ${className}`}>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {items.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-2">
            {i > 0 && <span aria-hidden className="text-line-strong">/</span>}
            {c.to ? (
              <Link to={c.to} className="truncate transition-colors hover:text-ink">
                {c.label}
              </Link>
            ) : (
              <span aria-current="page" className="truncate font-medium text-ink">
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
