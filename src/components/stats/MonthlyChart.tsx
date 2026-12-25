interface MonthlyChartProps {
  data: { month: string; count: number }[];
  unit?: string;
}

function niceTicks(max: number): number[] {
  const step = max <= 4 ? 1 : [1, 2, 5, 10, 20, 50].find((s) => max / s <= 4) ?? Math.ceil(max / 4);
  const top = Math.max(step, Math.ceil(max / step) * step);
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

/** 달마다 막대 하나. 값은 막대 위에 늘 적는다. */
export function MonthlyChart({ data, unit = '권' }: MonthlyChartProps) {
  const max = Math.max(...data.map((d) => d.count), 0);
  const ticks = niceTicks(Math.max(max, 1));
  const top = ticks[ticks.length - 1];
  const at = (n: number) => `${(n / top) * 100}%`;

  return (
    <div className="flex pt-5">
      <div className="relative mr-2 h-[180px] w-5 shrink-0" aria-hidden>
        {ticks.map((t) => (
          <span key={t} className="tnum absolute right-0 translate-y-1/2 text-[11.5px] text-ink-faint" style={{ bottom: at(t) }}>
            {t}
          </span>
        ))}
      </div>
      <div className="relative min-w-0 flex-1">
        <div className="absolute inset-x-0 top-0 h-[180px]" aria-hidden>
          {ticks.map((t) => (
            <div key={t} className={`absolute inset-x-0 border-t ${t === 0 ? 'border-line-strong' : 'border-line-soft'}`} style={{ bottom: at(t) }} />
          ))}
        </div>
        <ol className="relative flex">
          {data.map((d) => (
            <li key={d.month} className="flex-1" aria-label={`${d.month} ${d.count}${unit}`}>
              <div className="relative h-[180px]" aria-hidden>
                {d.count > 0 && (
                  <span className="absolute bottom-0 left-1/2 block w-[min(18px,56%)] -translate-x-1/2 rounded-t-[2px] bg-ink" style={{ height: at(d.count) }}>
                    <span className="tnum absolute -top-5 left-1/2 -translate-x-1/2 text-[12px] text-ink">{d.count}</span>
                  </span>
                )}
              </div>
              <span className="mt-2 block text-center text-[11.5px] text-ink-muted" aria-hidden>
                {d.month.replace('월', '')}
                <span className="hidden sm:inline">월</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function MonthlyTable({ data, unit = '권' }: MonthlyChartProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-center text-[13px]">
        <caption className="sr-only">달마다 완독한 수</caption>
        <thead>
          <tr className="border-b border-line text-ink-muted">
            <th scope="row" className="py-2 pr-3 text-left font-medium">월</th>
            {data.map((d) => (
              <th key={d.month} scope="col" className="py-2 font-medium">{d.month}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className="py-2.5 pr-3 text-left font-medium text-ink-muted">{unit}</th>
            {data.map((d) => (
              <td key={d.month} className={`tnum py-2.5 ${d.count ? 'font-semibold text-ink' : 'text-ink-faint'}`}>{d.count}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
