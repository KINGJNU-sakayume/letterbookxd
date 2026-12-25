import type { ReactNode } from 'react';

/** 숫자 칸을 세로 선으로 나눠 한 줄에 놓는 틀 */
export function StatRow({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <dl className={`grid py-4 ${className}`}>{children}</dl>;
}

interface StatFigureProps {
  label: string;
  value: string | number;
  unit?: string;
  className?: string;
}

/** 이름과 값. 모든 숫자가 같은 크기로 같은 줄에 선다. */
export function StatFigure({ label, value, unit, className = '' }: StatFigureProps) {
  return (
    <div className={`min-w-0 border-line px-4 sm:px-5 [&:not(:first-child)]:border-l ${className}`}>
      <dt className="truncate text-[13px] text-ink-soft">{label}</dt>
      <dd className="tnum mt-1 whitespace-nowrap text-[20px] font-semibold leading-tight tracking-[-0.02em] text-ink sm:text-[24px]">
        {value}
        {unit}
      </dd>
    </div>
  );
}
