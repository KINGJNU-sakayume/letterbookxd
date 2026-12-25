import { Link } from 'react-router-dom';
import type { SeriesCollection } from '../../domain/stats/computeStats';
import { SectionHeading } from '../layout/Page';
import { BookCover } from '../ui/BookCover';

const MAX_COVERS = 6;
/** 묶음 너비에 대한 표지 한 장의 너비(%) */
const COVER_WIDTH = 32;

interface SeriesCollectionsProps {
  items: SeriesCollection[];
  /** 연도를 골랐을 때 이 섹션은 전체 기간이라고 밝힌다 */
  scopeNote?: string;
}

export function SeriesCollections({ items, scopeNote }: SeriesCollectionsProps) {
  if (items.length === 0) return null;
  return (
    <section className="mt-10 border-t border-line pt-8" aria-labelledby="stats-series">
      <SectionHeading plain id="stats-series" title="완주한 시리즈" count={scopeNote} />
      <ul className="mt-5 grid gap-x-8 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((s) => (
          <li key={s.id} className="min-w-0">
            <Link to={`/series/${s.id}`} className="tile group">
              <CoverFan series={s} />
              <p className={`tile-title mt-3 truncate ${s.complete ? '' : '!text-ink-muted'}`}>
                {!s.complete && '완주 임박 · '}
                {s.title}
              </p>
              <p className="tile-meta tnum">
                {s.complete
                  ? `${s.done}/${s.total} 완주 · ${s.totalPages.toLocaleString()}쪽`
                  : `${s.done}/${s.total} (${s.total - s.done}권 남음)`}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 첫 권이 맨 위에 오도록 겹친 표지. 안 읽은 권은 점선 빈칸으로 둔다. */
function CoverFan({ series }: { series: SeriesCollection }) {
  // 권수가 많으면 여섯 권만. 남은 권이 있으면 처음 안 읽은 권이 보이는 자리부터 자른다.
  const firstUnread = series.works.findIndex((w) => !w.read);
  const start = Math.max(0, Math.min(firstUnread - 3, series.total - MAX_COVERS));
  const shown = series.works.slice(start, start + MAX_COVERS);
  const hidden = series.total - shown.length;
  // 완주한 묶음은 늘 조금 겹치고, 임박한 묶음은 세 권까지 나란히 놓는다
  const widest = series.complete ? COVER_WIDTH * 0.72 : 34;
  const step = shown.length > 1 ? Math.min(widest, (100 - COVER_WIDTH) / (shown.length - 1)) : 0;

  return (
    <div className="relative aspect-[100/48]" aria-hidden>
      {shown.map((w, i) => {
        const place = { left: `${i * step}%`, width: `${COVER_WIDTH}%`, zIndex: shown.length - i };
        return w.read ? (
          <div key={w.id} className="absolute top-0 rounded-cover ring-1 ring-paper" style={place}>
            <BookCover src={w.cover} alt="" title={w.title} author={series.author} className="w-full" />
          </div>
        ) : (
          <div key={w.id} className="absolute top-0 aspect-[2/3] rounded-cover border border-dashed border-line-strong bg-paper-sunken" style={place} />
        );
      })}
      {hidden > 0 && (
        <span className="tnum absolute bottom-1 right-1 z-10 rounded-[3px] bg-paper px-1 text-[11px] text-ink-soft">+{hidden}</span>
      )}
    </div>
  );
}
