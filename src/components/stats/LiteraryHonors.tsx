import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { LiteraryHonor } from '../../domain/stats/computeStats';
import { SectionHeading } from '../layout/Page';
import { BookCover } from '../ui/BookCover';
import { ProgressBar } from '../ui/ProgressBar';

interface LiteraryHonorsProps {
  honors: LiteraryHonor[];
  /** 완독한 수상 작가 수 (여러 상을 받은 작가는 한 번) */
  authorCount: number;
  scopeNote?: string;
}

export function LiteraryHonors({ honors, authorCount, scopeNote }: LiteraryHonorsProps) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = honors.find((h) => h.key === openKey);

  return (
    <section className="mt-10 border-t border-line pt-8" aria-labelledby="stats-honors">
      <SectionHeading
        plain
        id="stats-honors"
        title="문학상 아카이브"
        count={scopeNote}
        className="flex-wrap"
        action={<span className="tnum text-[13px] text-ink-soft">{honors.length}개 주요 문학상 · 수상 작가 {authorCount}명 완독</span>}
      />
      <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 lg:gap-4">
        {honors.map((h) => (
          <li key={h.key} className="min-w-0">
            <Plaque honor={h} open={h.key === openKey} onToggle={() => setOpenKey((k) => (k === h.key ? null : h.key))} />
          </li>
        ))}
      </ul>
      {open && <HonorWorks honor={open} />}
    </section>
  );
}

function Plaque({ honor, open, onToggle }: { honor: LiteraryHonor; open: boolean; onToggle: () => void }) {
  const empty = honor.authorCount === 0;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? 'honor-works' : undefined}
      onClick={onToggle}
      className={`well flex h-full w-full flex-col px-3.5 py-5 text-left transition-colors hover:border-line-strong sm:px-4 ${open ? '!border-ink' : ''}`}
    >
      <span className="block min-h-[2lh] text-[10.5px] uppercase leading-[1.35] tracking-wider text-ink-muted lg:min-h-0">{honor.nameEn}</span>
      <span className="mt-1 block text-[15px] font-semibold text-ink">{honor.nameKo}</span>

      <span className="mt-7 flex items-baseline gap-1.5">
        <span className={`tnum text-[36px] font-bold leading-none tracking-[-0.03em] ${empty ? 'text-ink-muted' : 'text-ink'}`}>{honor.authorCount}</span>
        <span className="tnum text-[13.5px] text-ink-soft">명 · {honor.workCount}권</span>
      </span>
      <ProgressBar
        value={honor.progress}
        tone="completed"
        className="mt-4 !h-0.5 w-full"
        label={`등록된 수상 작가 ${honor.registeredCount}명 가운데 완독한 작가 비율`}
      />

      <span className="mt-5 grid w-full grid-cols-3 gap-2">
        {[0, 1, 2].map((i) => {
          const w = honor.sampleWorks[i];
          return w ? (
            <span key={w.id} className="min-w-0">
              <BookCover src={w.cover} alt={w.title} title={w.title} className="w-full" />
              <span className="-mx-1 mt-1.5 line-clamp-2 break-keep text-center text-[11px] tracking-tight leading-snug text-ink-soft">{w.author}</span>
            </span>
          ) : (
            <span key={i} aria-hidden className="block aspect-[2/3] self-start rounded-cover border border-dashed border-line-strong opacity-70" />
          );
        })}
      </span>
    </button>
  );
}

function HonorWorks({ honor }: { honor: LiteraryHonor }) {
  const ref = useRef<HTMLDivElement>(null);
  // 좁은 화면에서는 목록이 명판들 아래 화면 밖에 열리므로 보이는 곳까지 옮긴다
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, [honor.key]);

  return (
    <div ref={ref} id="honor-works" className="animate-fade-in panel mt-4 scroll-mb-20 scroll-mt-20 p-4 sm:p-5" role="region" aria-label={`${honor.nameKo} 수상 작가의 작품`}>
      <h3 className="text-[15px]">
        {honor.nameKo} 수상 작가의 작품
        {honor.works.length > 0 && <span className="tnum ml-2 text-[13px] font-normal text-ink-muted">{honor.workCount} / {honor.works.length}권 완독</span>}
      </h3>
      {honor.works.length === 0 ? (
        <p className="mt-2 text-[14px] text-ink-muted">이 상을 받은 작가가 아직 카탈로그에 없습니다.</p>
      ) : (
        <ul className="mt-4 grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-5 lg:grid-cols-8">
          {honor.works.map((w) => (
            <li key={w.id} className="min-w-0">
              <Link to={`/book/${w.id}`} className="tile group">
                <BookCover src={w.cover} alt="" title={w.title} author={w.author} className={`w-full ${w.read ? '' : 'opacity-40 grayscale'}`} />
                <span className="tile-title mt-2 line-clamp-2">{w.title}</span>
                <span className="tile-meta block">{w.author}</span>
                <span className={`mt-0.5 block text-[12.5px] ${w.read ? 'text-ink' : 'text-ink-muted'}`}>{w.read ? '완독' : '안 읽음'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
