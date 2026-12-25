interface ProgressBarProps {
  value: number;
  /** 읽는 중은 회색, 다 읽은 비율은 차콜 */
  tone?: 'reading' | 'completed';
  label?: string;
  className?: string;
}

export function ProgressBar({ value, tone = 'reading', label, className = '' }: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={label}
      className={`h-1 overflow-hidden rounded-full bg-line ${className}`}
    >
      <div
        className={`h-full w-full origin-left transition-transform duration-500 ${tone === 'completed' ? 'bg-ink' : 'bg-[var(--color-progress)]'}`}
        style={{ transform: `scaleX(${pct / 100})` }}
      />
    </div>
  );
}
