import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Page, PageHeader } from '../components/layout/Page';
import { BookCover } from '../components/ui/BookCover';
import { ProgressBar } from '../components/ui/ProgressBar';
import { EmptyState, ErrorState, PageLoader } from '../components/ui/States';
import { StarRating } from '../components/ui/StarRating';
import { StatFigure, StatRow } from '../components/stats/StatFigure';
import { MonthlyChart, MonthlyTable } from '../components/stats/MonthlyChart';
import { BarList } from '../components/stats/BarList';
import { LiteraryMap } from '../components/stats/LiteraryMap';
import { SeriesCollections } from '../components/stats/SeriesCollections';
import { BrickBooksArchive } from '../components/stats/BrickBooksArchive';
import { LiteraryHonors } from '../components/stats/LiteraryHonors';
import { computeStats, type RawStatsData, type YearFilter } from '../domain/stats/computeStats';
import { useLogStore } from '../store/logStore';
import { useCatalogStore } from '../store/catalogStore';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function StatsPage() {
  useDocumentTitle('통계');
  const { volumeLogs, setCompletionLogs, seriesCompletionLogs, hasLoaded } = useLogStore();
  const { works, series, authors, status, load, reload } = useCatalogStore();
  const [params, setParams] = useSearchParams();
  const [showTable, setShowTable] = useState(false);
  const [country, setCountry] = useState<string | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  // 스토어의 기록과 카탈로그를 계산 함수가 받는 행 모양으로 맞춘다
  const raw = useMemo<RawStatsData>(() => ({
    logs: [
      ...volumeLogs.map((l) => ({
        id: l.id, log_type: 'volume', work_id: l.workId, volume_id: l.volumeId, edition_set_id: l.editionSetId,
        reading_state: l.readingState, rating: l.rating, liked: l.liked, created_at: l.createdAt,
      })),
      ...setCompletionLogs.map((l) => ({
        id: l.id, log_type: 'set_completion', work_id: l.workId, volume_id: null, edition_set_id: l.editionSetId,
        rating: l.rating, liked: l.liked, created_at: l.createdAt,
      })),
      ...seriesCompletionLogs.map((l) => ({
        id: l.id, log_type: 'series_completion', work_id: null, series_id: l.seriesId, rating: l.rating, liked: l.liked, created_at: l.createdAt,
      })),
    ],
    works: works.map((w) => ({
      id: w.id, title: w.title, author: w.author, genre: w.genre, lists: w.lists,
      representative_edition_id: w.representative_edition_id, published_year: w.published_year ?? undefined,
    })),
    editions: works.flatMap((w) => w.editions.map((e) => ({
      id: e.id, work_id: w.id, publisher: e.publisher, cover_url: e.cover_url, page_count: e.page_count,
      spine_url: e.spine_url,
    }))),
    seriesTotal: series.length,
    seriesIds: series.map((s) => s.id),
    series,
    authors,
  }), [volumeLogs, setCompletionLogs, seriesCompletionLogs, works, series, authors]);

  const allTime = useMemo(() => computeStats(raw, 'all'), [raw]);
  const allYears = useMemo(() => [...allTime.completionYears].sort((a, b) => b - a), [allTime]);
  const requested = Number(params.get('year'));
  const year: YearFilter = allYears.includes(requested) ? requested : 'all';
  const stats = useMemo(() => (year === 'all' ? allTime : computeStats(raw, year)), [raw, year, allTime]);

  if (!hasLoaded || status === 'idle' || status === 'loading') return <PageLoader />;
  if (status === 'error') {
    return (
      <Page>
        <PageHeader title="통계" />
        <ErrorState onRetry={() => void reload()} />
      </Page>
    );
  }

  if (allTime.totalWorks === 0) {
    return (
      <Page>
        <PageHeader title="통계" />
        <EmptyState
          title="아직 완독한 책이 없습니다"
          description="한 권을 끝까지 읽고 ‘완독’으로 표시하면 여기서부터 통계가 쌓입니다."
          action={<Link to="/" className="btn btn-primary">둘러보기</Link>}
        />
      </Page>
    );
  }

  const ratedCount = stats.ratingDist.reduce((s, r) => s + r.count, 0);
  // 맨 위 '완독'은 작품 수, 달별 그래프는 완독 기록 수다. 같은 작품을 다른 판본으로 또 읽으면 둘이 달라지므로 그 차이를 밝힌다.
  const completionCount = stats.monthlyDist.reduce((s, m) => s + m.count, 0);
  const rereadNote = completionCount > stats.totalWorks ? `다른 판본으로 다시 읽은 책까지 ${completionCount}번` : '';
  const countryCounts = Object.fromEntries(
    Object.entries(stats.countryDataMap).map(([k, v]) => [k, v.works.length]),
  );
  const countryRows = Object.entries(countryCounts).sort((a, b) => (a[0] === '미분류' ? 1 : b[0] === '미분류' ? -1 : b[1] - a[1]));
  const selectedCountry = country && stats.countryDataMap[country] ? country : null;

  // 시리즈와 문학상은 노벨 100선처럼 늘 전체 기간으로 센다
  const scopeNote = year === 'all' ? undefined : '전체 기간';

  const notes = [
    stats.pagesKnownWorkCount < stats.totalWorks && `읽은 쪽수는 쪽수를 아는 ${stats.pagesKnownWorkCount}권 기준입니다.`,
    stats.missingWorkCount > 0 && `카탈로그에 아직 없는 책 ${stats.missingWorkCount}권은 완독 수에는 들어가고, 작가·나라 통계에서는 빠집니다.`,
  ].filter(Boolean);

  return (
    <Page>
      <PageHeader
        title="통계"
        actions={
          <div role="group" aria-label="기간" className="flex flex-wrap items-center gap-0.5 rounded-control bg-paper-deep p-[3px]">
            {(['all', ...allYears] as YearFilter[]).map((y) => {
              const active = y === year;
              return (
                <button
                  key={y}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setCountry(null);
                    const next = new URLSearchParams(params);
                    if (y === 'all') next.delete('year');
                    else next.set('year', String(y));
                    setParams(next, { replace: true });
                  }}
                  className={`tnum h-7 rounded-[4px] px-3 text-[13px] transition-colors coarse:h-[38px] coarse:px-4 ${
                    active ? 'bg-paper font-medium text-ink ring-1 ring-line-strong' : 'text-ink-soft hover:text-ink'
                  }`}
                >
                  {y === 'all' ? '전체' : `${y}`}
                </button>
              );
            })}
          </div>
        }
      />

      <StatRow className="panel grid-cols-2 gap-y-5 sm:grid-cols-3 lg:grid-cols-5 max-sm:[&>:nth-child(odd)]:border-l-0 sm:max-lg:[&>:nth-child(4)]:border-l-0">
        <StatFigure label="완독" value={stats.totalWorks} unit="권" />
        <StatFigure label="읽은 쪽수" value={stats.totalPages.toLocaleString()} unit="쪽" />
        <StatFigure label="평균 별점" value={ratedCount ? stats.avgRating : '없음'} unit={ratedCount ? '점' : undefined} />
        <StatFigure label="인생책" value={stats.lifeBookCount} unit="권" />
        <StatFigure label="시리즈 완주" value={`${stats.seriesCompletedCount} / ${stats.seriesTotalCount}`} />
      </StatRow>
      {notes.length > 0 && <p className="mt-2.5 text-[12.5px] text-ink-muted">{notes.join(' ')}</p>}

      <div className="mt-4 grid gap-4 lg:grid-cols-12">
        <Card
          className="lg:col-span-8"
          title="월별 완독"
          note={rereadNote}
          action={
            <button type="button" onClick={() => setShowTable((v) => !v)} className="btn btn-secondary h-7 px-2 text-[12.5px]" aria-pressed={showTable}>
              {showTable ? '그래프로 보기' : '표로 보기'}
            </button>
          }
        >
          {showTable ? <MonthlyTable data={stats.monthlyDist} /> : <MonthlyChart data={stats.monthlyDist} />}
        </Card>

        <Card className="lg:col-span-4" title="별점 분포" note={ratedCount < stats.totalWorks ? `별점 없는 ${stats.totalWorks - ratedCount}권 제외` : ''}>
          <div className="pt-2">
            <BarList
              labelWidth="6.4rem"
              items={[...stats.ratingDist].reverse().map((r, i) => ({
                key: r.rating,
                label: (
                  <span className="flex items-center gap-2">
                    <span className="tnum text-ink-soft">{r.rating}</span>
                    <span aria-hidden><StarRating rating={5 - i} size="xs" readonly /></span>
                  </span>
                ),
                value: r.count,
              }))}
            />
          </div>
        </Card>

        <Card className="lg:col-span-4" title="많이 읽은 작가">
          <BarList
            ranked
            items={stats.authorDist.slice(0, 6).map((a) => ({ key: a.name, label: a.name, value: a.count, to: `/author/${encodeURIComponent(a.name)}` }))}
          />
        </Card>

        <Card className="lg:col-span-4" title="원작의 나라">
          <ul className="-mt-1 mb-2 flex flex-wrap gap-x-1 text-[13px]" aria-label="나라별 완독 수">
            {countryRows.map(([name, count]) => {
              const active = selectedCountry === name;
              return (
                <li key={name}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCountry(active ? null : name)}
                    className={`-ml-1.5 mr-1.5 rounded-[4px] px-1.5 py-0.5 transition-colors coarse:min-h-11 ${active ? 'bg-paper-deep text-ink' : 'text-ink-soft hover:bg-paper-sunken hover:text-ink'}`}
                  >
                    {name === '미분류' ? '나라 정보 없음' : name} <span className="tnum">{count}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <LiteraryMap counts={countryCounts} selected={selectedCountry} onSelect={(c) => setCountry((cur) => (cur === c ? null : c))} />
          {selectedCountry && (
            <ul className="animate-fade-in mt-3 grid grid-cols-5 gap-2.5 border-t border-line pt-4" aria-label={`${selectedCountry === '미분류' ? '나라 정보 없는' : selectedCountry} 책`}>
              {stats.countryDataMap[selectedCountry].works.map((w) => (
                <li key={w.id}>
                  <Link to={`/book/${w.id}`} title={w.title} className="tile group">
                    <BookCover src={w.displayCover} alt="" title={w.title} className="w-full" />
                    <span className="mt-1 block truncate text-[12px] text-ink-soft group-hover:text-ink">{w.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          className="lg:col-span-4"
          title="노벨 연구소 100선"
          action={<span className="tnum text-[13px] text-ink-soft">{stats.challenge.read} / {stats.challenge.total}권 ({stats.challenge.percent}%)</span>}
        >
          <ProgressBar value={stats.challenge.percent} tone="completed" className="h-1.5" label="100선 읽은 비율" />
          {stats.nobelBestBooks.length > 0 && (
            <ul className="mt-4 grid grid-cols-8 gap-2 lg:grid-cols-6 xl:grid-cols-8">
              {stats.nobelBestBooks.map((w) => {
                const read = stats.readWorkIds.has(w.id);
                return (
                  <li key={w.id}>
                    <Link to={`/book/${w.id}`} title={`${w.title}${read ? ', 읽음' : ''}`} className="tile group">
                      <BookCover
                        src={w.displayCover}
                        alt={`${w.title}${read ? ', 읽음' : ', 안 읽음'}`}
                        title={w.title}
                        className={`w-full transition-[filter,opacity] ${read ? '' : 'opacity-40 grayscale group-hover:opacity-90 group-hover:grayscale-0'}`}
                      />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {stats.nobelBestBooks.length < 100 && <p className="mt-4 text-[12.5px] text-ink-muted">이 목록으로 등록된 작품 기준입니다. 흐린 표지는 아직 읽지 않은 책입니다.</p>}
        </Card>
      </div>

      <SeriesCollections items={stats.seriesCollections} scopeNote={scopeNote} />
      <BrickBooksArchive books={stats.thickestBooks} avgPages={stats.avgPagesPerBook} totalPages={stats.totalPages} heightMeters={stats.heightMeters} />
      <LiteraryHonors honors={stats.literaryHonors} authorCount={stats.honoredAuthorCount} scopeNote={scopeNote} />
    </Page>
  );
}

function Card({ title, note, action, className = '', children }: { title: string; note?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`panel min-w-0 p-4 sm:p-5 ${className}`}>
      <header className="mb-4 flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
          <h2 className="text-[15px]">{title}</h2>
          {note && <p className="text-[12.5px] text-ink-muted">{note}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
