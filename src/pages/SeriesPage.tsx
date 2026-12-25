import { useState, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { Breadcrumbs, DetailTitle, MetaRows, Page, SectionHeading } from '../components/layout/Page';
import { BookCover } from '../components/ui/BookCover';
import { StarRating } from '../components/ui/StarRating';
import { LikeButton } from '../components/ui/LikeButton';
import { ProgressBar } from '../components/ui/ProgressBar';
import { ReadingMark } from '../components/ui/ReadingMark';
import { Tabs } from '../components/ui/Tabs';
import { EmptyState, PageLoader } from '../components/ui/States';
import { VolumeRow } from '../components/book/VolumeRow';
import { SetReviewPanel } from '../components/book/SetReviewPanel';
import { useLogStore } from '../store/logStore';
import { useBookStore } from '../store/bookStore';
import { fetchSeriesById, fetchWorksBySeriesId, groupEditionsByPublisher } from '../services/db';
import type { DbSeries, DbWork, DbEdition } from '../services/db';
import type { Work, EditionSet, Volume } from '../types';
import { groupKey, dbWorkToWork, groupToEditionSet, editionToVolume } from '../utils/bookMappers';
import { bestCompletion, latestReadingLog, workReadingState } from '../utils/readingState';
import { formatDate, progressPercent, splitGenre, volumeLabel } from '../utils/format';
import { parseVolumeId } from '../utils/editionUtils';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

type WorkWithEditions = DbWork & { editions: DbEdition[] };

export function SeriesPage() {
  const { id } = useParams<{ id: string }>();

  const [series, setSeries] = useState<DbSeries | null>(null);
  const [works, setWorks] = useState<WorkWithEditions[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [selectedWorkId, setSelectedWorkId] = useState<string>('');
  const [selectedPublisher, setSelectedPublisher] = useState<string>('');

  const { setGroupedData } = useBookStore();
  const {
    volumeLogs,
    setCompletionLogs,
    getSetCompletionLog,
    getSeriesCompletionLog,
    upsertSeriesCompletionLog,
  } = useLogStore();
  useDocumentTitle(series?.title);

  useEffect(() => {
    if (!id) { setNotFound(true); setLoading(false); return; }
    setLoading(true);

    Promise.all([fetchSeriesById(id), fetchWorksBySeriesId(id)])
      .then(([s, ws]) => {
        if (!s) { setNotFound(true); return; }
        setSeries(s);
        setWorks(ws);

        if (ws.length > 0) setSelectedWorkId(ws[0].id);

        const allEditionSets: EditionSet[] = [];
        const allVolumes: Volume[] = [];
        const allWorks: Work[] = ws.map(dbWorkToWork);

        ws.forEach(w => {
          const groups = groupEditionsByPublisher(w.editions);
          groups.forEach(g => allEditionSets.push(groupToEditionSet(g, w.id)));
          w.editions.forEach(e => allVolumes.push(editionToVolume(e, w.id)));
        });

        setGroupedData({ works: allWorks, editionSets: allEditionSets, volumes: allVolumes });
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [id, setGroupedData]);

  const selectedWork = works.find(w => w.id === selectedWorkId) ?? null;
  const editionGroups = useMemo(
    () => selectedWork ? groupEditionsByPublisher(selectedWork.editions) : [],
    [selectedWork]
  );

  if (loading) return <PageLoader />;

  if (notFound || !series) {
    return (
      <Page>
        <EmptyState
          className="mt-6"
          title="시리즈를 찾을 수 없습니다"
          description="지워졌거나 주소가 잘못된 시리즈입니다."
          action={<Link to="/?view=series" className="btn btn-primary">시리즈 목록으로</Link>}
        />
      </Page>
    );
  }

  // 완독 수와 완주 표시는 같은 규칙(작품 id 기준 세트 완독)으로 센다. 이 기기 카탈로그에 없는 출판사 판본의 완독도 그 작품의 완독이다.
  const completedCount = works.filter(w => workReadingState(w.id, volumeLogs, setCompletionLogs) === 'completed').length;
  const isSeriesComplete = works.length > 0 && completedCount === works.length;

  const seriesLog = getSeriesCompletionLog(series.id);

  function handleSeriesRating(rating: number | null) {
    if (!series) return;
    upsertSeriesCompletionLog({ seriesId: series.id, liked: seriesLog?.liked ?? false, rating });
  }

  function toggleSeriesLiked() {
    if (!series) return;
    upsertSeriesCompletionLog({
      seriesId: series.id,
      liked: !(seriesLog?.liked ?? false),
      rating: seriesLog?.rating ?? null,
    });
  }

  const seriesCover = series.cover_url || works.find(w => w.editions[0]?.cover_url)?.editions[0]?.cover_url || '';

  // 고른 출판사가 없으면 대표 판본, 그것도 없으면 첫 출판사
  const repEdition = selectedWork?.editions.find(e => e.id === selectedWork.representative_edition_id);
  const activePublisher = editionGroups.some(g => g.publisher === selectedPublisher)
    ? selectedPublisher
    : repEdition?.publisher ?? editionGroups[0]?.publisher ?? '';
  const selectedGroup = editionGroups.find(g => g.publisher === activePublisher);

  const tags = splitGenre(series.genre);

  const facts = [
    { label: '구성', value: works.length > 0 && `${works.length}부작` },
    {
      label: '분류',
      value: tags.length > 0 && (
        <span className="flex flex-wrap justify-end gap-x-1">
          {tags.map((t, i) => (
            <span key={t}>
              <Link to={`/?view=series&tag=${encodeURIComponent(t)}`} className="link-quiet">{t}</Link>
              {i < tags.length - 1 && ','}
            </span>
          ))}
        </span>
      ),
    },
  ];

  // 내 진행: 넓은 화면은 표지 아래, 좁은 화면은 제목과 소개 다음에 둔다
  const progress = works.length > 0 ? (
    <div className="well mt-5 p-4">
      <p className="text-[12.5px] text-ink-soft">내 진행</p>
      <p className="tnum mt-1 text-[14px] font-medium text-ink">
        {completedCount} / {works.length}작품 완독
      </p>
      <ProgressBar value={(completedCount / works.length) * 100} tone="completed" className="mt-2" label="시리즈 완독 비율" />
      {isSeriesComplete ? (
        <div className="mt-3">
          <p className="tnum text-[13px] text-ink-soft">시리즈 완주{seriesLog && ` · ${formatDate(seriesLog.createdAt)}`}</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <StarRating rating={seriesLog?.rating ?? null} onChange={handleSeriesRating} size="md" label="시리즈 별점" />
            <LikeButton liked={seriesLog?.liked ?? false} onToggle={toggleSeriesLiked} compact />
          </div>
        </div>
      ) : (
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-soft">모든 작품을 읽으면 시리즈 전체에 별점을 남길 수 있습니다.</p>
      )}
    </div>
  ) : null;

  return (
    <Page>
      <Breadcrumbs
        items={[
          { label: '둘러보기', to: '/' },
          { label: '시리즈', to: '/?view=series' },
          { label: series.title },
        ]}
      />

      <div className="mt-6 grid gap-x-14 gap-y-7 lg:mt-7 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside aria-label="시리즈 표지와 진행">
          <div className="lg:sticky lg:top-20">
            <BookCover src={seriesCover} alt={`${series.title} 표지`} title={series.title} author={series.author} loading="eager" className="mx-auto w-40 sm:w-48 lg:w-full" />
            <div className="hidden lg:block">
              <MetaRows rows={facts} className="mt-5" />
              {progress}
            </div>
          </div>
        </aside>

        <div className="min-w-0">
          <header>
            <DetailTitle>{series.title}</DetailTitle>
            <p className="mt-1.5 text-[15px] text-ink-muted">
              <Link to={`/author/${encodeURIComponent(series.author)}`} className="link-quiet">{series.author}</Link>
            </p>
            {series.description && (
              <p className="text-pretty mt-5 max-w-[72ch] whitespace-pre-line text-[15px] leading-[1.75] text-ink">{series.description}</p>
            )}
            <div className="lg:hidden">
              <MetaRows rows={facts} className="mt-5 border-y border-line" />
              {progress}
            </div>
          </header>

          <section className="mt-10" aria-labelledby="series-works">
            <SectionHeading plain id="series-works" title="수록 작품" count={`${works.length}편`} />

            {works.length === 0 ? (
              <p className="border-y border-line py-6 text-[14px] text-ink-muted">아직 이 시리즈에 등록된 작품이 없습니다.</p>
            ) : (
              <ol className="divide-y divide-line border-y border-line">
                {works.map((work, index) => {
                  const state = workReadingState(work.id, volumeLogs, setCompletionLogs);
                  const best = state === 'completed' ? bestCompletion(work.id, volumeLogs, setCompletionLogs) : null;
                  const readingLog = state === 'reading' ? latestReadingLog(work.id, volumeLogs) : null;
                  const readingEdition = readingLog ? work.editions.find(e => e.id === parseVolumeId(readingLog.volumeId)) : undefined;
                  const active = work.id === selectedWorkId;
                  return (
                    <li key={work.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedWorkId(work.id)}
                        aria-pressed={active}
                        className={`flex min-h-11 w-full items-center gap-2.5 px-2.5 py-2 text-left text-[14px] transition-colors ${active ? 'bg-paper-deep' : 'hover:bg-paper-sunken'}`}
                      >
                        <span className="tnum shrink-0 font-medium text-ink">{work.series_order != null ? `${work.series_order}부` : index + 1}</span>
                        <span className="min-w-0 truncate text-ink">{work.title}</span>
                        <span aria-hidden className="text-ink-faint">·</span>
                        <span className="shrink-0 text-[13px] text-ink-soft">
                          {state === 'unread' ? '안 읽음' : (
                            <ReadingMark full state={state} rating={best?.rating} liked={best?.liked} percent={progressPercent(readingLog?.currentPage, readingEdition?.page_count)} />
                          )}
                        </span>
                        <ChevronDown size={15} strokeWidth={1.75} className={`ml-auto shrink-0 ${active ? 'text-ink' : 'text-ink-faint'}`} aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}

            {selectedWork && (
              <section className="panel mt-5 p-4 sm:p-5" aria-labelledby="selected-work">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3 id="selected-work" className="text-[16px]">
                    {selectedWork.series_order != null && `${selectedWork.series_order}부 `}
                    {selectedWork.title}
                  </h3>
                  <Link to={`/book/${selectedWork.id}`} className="link-quiet inline-flex items-center gap-1 text-[13px] text-ink-soft coarse:min-h-11">
                    작품 화면으로 <ArrowRight size={14} aria-hidden />
                  </Link>
                </div>
                {selectedWork.description && (
                  <p className="mt-2 line-clamp-3 max-w-[72ch] whitespace-pre-line text-[14px] leading-[1.7] text-ink-soft">{selectedWork.description}</p>
                )}
                {editionGroups.length > 1 && (
                  <Tabs
                    label="출판사"
                    className="mt-4"
                    value={activePublisher}
                    onChange={setSelectedPublisher}
                    items={editionGroups.map(g => ({ value: g.publisher, label: g.publisher }))}
                  />
                )}
                {selectedGroup ? (() => {
                  const setId = groupKey(selectedWork.id, selectedGroup.publisher);
                  const isSingle = selectedGroup.editions.length === 1;
                  return (
                    <div className={`-mb-2 divide-y divide-line ${editionGroups.length > 1 ? '' : 'mt-4 border-t border-line'}`}>
                      {editionGroups.length === 1 && <p className="py-2.5 text-[13px] text-ink-muted">{selectedGroup.publisher}</p>}
                      <ul className="divide-y divide-line">
                        {selectedGroup.editions.map(edition => (
                          <VolumeRow
                            key={edition.id}
                            volume={editionToVolume(edition, selectedWork.id)}
                            volumeMark={edition.volume_number}
                            label={isSingle ? selectedWork.title : `${selectedWork.title} ${volumeLabel(edition.volume_number)}`}
                            workId={selectedWork.id}
                            editionSetId={setId}
                            isSingleVolume={isSingle}
                            totalPages={edition.page_count || undefined}
                          />
                        ))}
                      </ul>
                      {!isSingle && getSetCompletionLog(setId) && (
                        <SetReviewPanel
                          editionSetId={setId}
                          workId={selectedWork.id}
                          publisher={selectedGroup.publisher}
                          title={selectedWork.title}
                          isSinglePublisher={editionGroups.length === 1}
                        />
                      )}
                    </div>
                  );
                })() : <p className="mt-3 text-[14px] text-ink-muted">아직 등록된 판본이 없습니다.</p>}
              </section>
            )}
          </section>
        </div>
      </div>
    </Page>
  );
}
