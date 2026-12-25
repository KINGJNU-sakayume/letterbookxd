import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Page, PageHeader, SectionHeading } from '../components/layout/Page';
import { BookCover } from '../components/ui/BookCover';
import { LikedHeart, RatingText } from '../components/ui/ReadingMark';
import { Tabs } from '../components/ui/Tabs';
import { EmptyState, ErrorState, PageLoader } from '../components/ui/States';
import { PROGRESS_GRID, ProgressCard, ReadingCard } from '../components/book/ReadingCard';
import { ProgressDialog } from '../components/book/ProgressDialog';
import { useLogStore } from '../store/logStore';
import { useCatalogStore, type CatalogSeries, type CatalogWork } from '../store/catalogStore';
import { useReadingItems, type ReadingItem } from '../hooks/useLibrary';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { parseEditionSetId } from '../utils/editionUtils';
import { compareKo, formatDate } from '../utils/format';
import { setReview, MISSING_WORK_TITLE } from '../utils/readingState';
import { LifeHubPanel } from '../lifehub/LifeHubPanel';

type FilterTab = 'all' | 'reading' | 'completed' | 'incomplete_series';
type SortOption = 'recent' | 'rating' | 'author';

const SORT_LABEL: Record<SortOption, string> = {
  recent: '최근 완독순',
  rating: '별점 높은순',
  author: '작가순',
};

interface Completion {
  id: string;
  workId: string;
  /** 이 기기 카탈로그에 없는 책이면 null. 완독 목록·개수에서 빼지 않는다. */
  work: CatalogWork | null;
  title: string;
  author: string;
  publisher: string;
  cover: string | null;
  createdAt: string;
  rating: number | null;
  liked: boolean;
}

interface SeriesProgress {
  series: CatalogSeries;
  done: number;
  total: number;
  next: CatalogWork | null;
}

const COVER_GRID = 'grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-4 lg:grid-cols-6 lg:gap-x-5';

export function BookshelfPage() {
  useDocumentTitle('내 책장');
  const { works, series, status, load, reload } = useCatalogStore();
  const { volumeLogs, setCompletionLogs, hasLoaded } = useLogStore();
  const [params, setParams] = useSearchParams();
  const [progressItem, setProgressItem] = useState<ReadingItem | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const tab: FilterTab = (['reading', 'completed', 'incomplete_series'] as const).find((t) => t === params.get('tab')) ?? 'all';
  const sort: SortOption = (['rating', 'author'] as const).find((s) => s === params.get('sort')) ?? 'recent';
  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next, { replace: true });
  }

  const readingItems = useReadingItems(works);
  const workById = useMemo(() => new Map(works.map((w) => [w.id, w])), [works]);

  // 같은 판본 세트의 완독 기록은 하나만 센다
  const completions = useMemo<Completion[]>(() => {
    const unique = Array.from(new Map(setCompletionLogs.map((log) => [log.editionSetId, log])).values());
    return unique
      .map((log): Completion => {
        const work = workById.get(log.workId) ?? null;
        const { publisher } = parseEditionSetId(log.editionSetId);
        const setEditions = work?.editions.filter((e) => e.publisher === publisher) ?? [];
        const first = setEditions.find((e) => e.volume_number === '1') ?? setEditions[0];
        return {
          id: log.id, workId: log.workId, work, title: work?.title ?? MISSING_WORK_TITLE, author: work?.author ?? '',
          publisher, cover: first?.cover_url || work?.cover || null, createdAt: log.createdAt, ...setReview(log, volumeLogs),
        };
      });
  }, [setCompletionLogs, volumeLogs, workById]);

  const incompleteSeries = useMemo<SeriesProgress[]>(() => {
    const doneIds = new Set(completions.map((c) => c.workId));
    return series
      .map((s) => {
        const members = s.workIds.map((id) => workById.get(id)).filter((w): w is CatalogWork => !!w);
        const done = members.filter((w) => doneIds.has(w.id)).length;
        return {
          series: s,
          done,
          total: members.length,
          next: members.find((w) => !doneIds.has(w.id)) ?? null,
        };
      })
      .filter((p) => p.done > 0 && p.done < p.total);
  }, [series, completions, workById]);

  const groups = useMemo(() => {
    if (sort === 'author') {
      return [{ key: 'all', label: '', items: [...completions].sort((a, b) => compareKo(a.author, b.author) || compareKo(a.title, b.title)) }];
    }
    if (sort === 'rating') {
      const buckets = new Map<number, Completion[]>();
      completions.forEach((c) => buckets.set(c.rating ?? 0, [...(buckets.get(c.rating ?? 0) ?? []), c]));
      return Array.from(buckets.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([rating, items]) => ({
          key: `r${rating}`,
          label: rating ? `별 ${rating}개` : '별점 없음',
          items: items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        }));
    }
    const byYear = new Map<number, Completion[]>();
    completions.forEach((c) => {
      const y = new Date(c.createdAt).getFullYear();
      byYear.set(y, [...(byYear.get(y) ?? []), c]);
    });
    return Array.from(byYear.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([year, items]) => ({ key: `y${year}`, label: `${year}년`, items: items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }));
  }, [completions, sort]);

  if (!hasLoaded || status === 'idle' || status === 'loading') return <PageLoader />;

  const thisYear = new Date().getFullYear();
  const thisYearCount = completions.filter((c) => new Date(c.createdAt).getFullYear() === thisYear).length;
  const showReading = tab === 'all' || tab === 'reading';
  const showCompleted = tab === 'all' || tab === 'completed';
  const showSeries = tab === 'all' || tab === 'incomplete_series';
  const nothingAtAll = readingItems.length === 0 && completions.length === 0 && incompleteSeries.length === 0;

  return (
    <Page>
      <PageHeader
        title="내 책장"
        count={`완독 ${completions.length} · ${thisYear}년 ${thisYearCount} · 읽는 중 ${readingItems.length}`}
      />

      <LifeHubPanel />

      {status === 'error' ? (
        <ErrorState onRetry={() => void reload()} />
      ) : nothingAtAll ? (
        <EmptyState
          title="아직 기록한 책이 없습니다"
          description="둘러보기에서 책을 골라 권마다 ‘읽는 중’이나 ‘완독’으로 표시하면 이곳에 모입니다."
          action={
            <Link to="/" className="btn btn-primary">
              둘러보기
            </Link>
          }
        />
      ) : (
        <>
          <Tabs
              label="책장 보기"
              className="mb-7"
              value={tab}
              onChange={(t) => update({ tab: t === 'all' ? null : t })}
              items={[
                { value: 'all', label: '전체' },
                { value: 'reading', label: '읽는 중', count: readingItems.length },
                { value: 'completed', label: '완독', count: completions.length },
                { value: 'incomplete_series', label: '이어 읽을 시리즈', count: incompleteSeries.length },
              ]}
            />

          {showReading && (readingItems.length > 0 || tab === 'reading') && (
            <Shelf title="읽는 중" count={readingItems.length}>
              {readingItems.length === 0 ? (
                <p className="text-[14px] text-ink-muted">지금 읽는 책이 없습니다.</p>
              ) : (
                <ul className={PROGRESS_GRID}>
                  {readingItems.map((it) => (
                    <li key={it.log.id}>
                      <ReadingCard item={it} onEdit={setProgressItem} />
                    </li>
                  ))}
                </ul>
              )}
            </Shelf>
          )}

          {showSeries && (incompleteSeries.length > 0 || tab === 'incomplete_series') && (
            <Shelf title="이어 읽을 시리즈" count={incompleteSeries.length}>
              {incompleteSeries.length === 0 ? (
                <p className="text-[14px] text-ink-muted">중간까지 읽은 시리즈가 없습니다.</p>
              ) : (
                <ul className={PROGRESS_GRID}>
                  {incompleteSeries.map(({ series: s, done, total, next }) => (
                    <li key={s.id}>
                      <ProgressCard
                        to={`/series/${s.id}`}
                        title={s.title}
                        subtitle={s.author}
                        cover={s.cover}
                        percent={(done / total) * 100}
                        percentLabel={`${s.title} 완독 비율`}
                        footer={next ? `다음 차례: ${next.title}` : ''}
                        action={<span className="tnum text-ink-muted"><span className="font-medium text-ink">{done}</span> / {total}</span>}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Shelf>
          )}

          {showCompleted && (completions.length > 0 || tab === 'completed') && (
            <Shelf
              title="완독"
              count={completions.length}
              action={
                // 정렬은 완독 칸에만 적용되므로 그 제목 옆에 둔다
                completions.length > 1 && (
                  <select
                    value={sort}
                    onChange={(e) => update({ sort: e.target.value === 'recent' ? null : e.target.value })}
                    aria-label="완독 정렬"
                    className="field-select field-inline"
                  >
                    {(Object.keys(SORT_LABEL) as SortOption[]).map((s) => (
                      <option key={s} value={s}>
                        {SORT_LABEL[s]}
                      </option>
                    ))}
                  </select>
                )
              }
            >
              {completions.length === 0 ? (
                <p className="text-[14px] text-ink-muted">아직 완독한 책이 없습니다.</p>
              ) : (
                <div className="space-y-10">
                  {groups.map((g) => (
                    <div key={g.key}>
                      {g.label && (
                        <h3 className="mb-3 text-[13px] font-normal tracking-normal text-ink-muted">
                          {g.label} <span className="tnum">{g.items.length}권</span>
                        </h3>
                      )}
                      <ul className={COVER_GRID}>
                        {g.items.map((c) => (
                          <li key={c.id}>
                            <CompletedTile item={c} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </Shelf>
          )}
        </>
      )}

      <ProgressDialog item={progressItem} onClose={() => setProgressItem(null)} />
    </Page>
  );
}

function Shelf({ title, count, action, children }: { title: string; count: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-9">
      <SectionHeading plain title={title} count={count} action={action || undefined} />
      {children}
    </section>
  );
}

function CompletedTile({ item }: { item: Completion }) {
  const body = (
    <>
      <BookCover src={item.cover} alt={item.title} title={item.title} author={item.author} className="w-full" />
      <p className="tile-title mt-2.5 line-clamp-1">{item.title}</p>
      <p className="tile-meta">{item.publisher}</p>
      <p className="tile-meta flex items-center gap-1.5">
        <span className="tnum">{formatDate(item.createdAt)}</span>
        {item.rating ? <RatingText rating={item.rating} /> : null}
        {item.liked && <LikedHeart />}
      </p>
    </>
  );
  // 카탈로그에 없는 책은 갈 화면이 없으므로 링크 없이 보인다
  return item.work ? <Link to={`/book/${item.workId}`} className="tile group">{body}</Link> : <div className="tile">{body}</div>;
}
