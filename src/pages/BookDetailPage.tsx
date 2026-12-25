import { useState, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { Breadcrumbs, DetailTitle, MetaRows, Page, SectionHeading, type Crumb } from '../components/layout/Page';
import { BookCover } from '../components/ui/BookCover';
import { Tabs } from '../components/ui/Tabs';
import { PageLoader, EmptyState } from '../components/ui/States';
import { VolumeRow } from '../components/book/VolumeRow';
import { SetReviewPanel } from '../components/book/SetReviewPanel';
import { TranslationComparison } from '../components/book/TranslationComparison';
import { useLogStore } from '../store/logStore';
import { useBookStore } from '../store/bookStore';
import { useCatalogStore, type CatalogWork } from '../store/catalogStore';
import { toast } from '../store/toastStore';
import { fetchWorkById, fetchEditionsByWorkId, fetchSeriesById, groupEditionsByPublisher, updateWork } from '../services/db';
import type { DbWork, DbEdition, DbSeries, EditionGroup } from '../services/db';
import {
  groupKey,
  dbWorkToWork,
  buildWorkTranslations,
  groupToEditionSet,
  editionToVolume,
} from '../utils/bookMappers';
import { findCountry } from '../domain/stats/computeStats';
import { formatDate, splitGenre, volumeLabel } from '../utils/format';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useWorkStatuses } from '../hooks/useLibrary';
import { ReadingMark } from '../components/ui/ReadingMark';

export function BookDetailPage() {
  const { workId } = useParams<{ workId: string }>();

  const [dbWork, setDbWork] = useState<DbWork | null>(null);
  const [dbEditions, setDbEditions] = useState<DbEdition[]>([]);
  const [editionGroups, setEditionGroups] = useState<EditionGroup[]>([]);
  const [series, setSeries] = useState<DbSeries | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [repEditionId, setRepEditionId] = useState<string | null>(null);
  const [savingCover, setSavingCover] = useState(false);
  const [selectedPublisher, setSelectedPublisher] = useState<string>('');

  const { setGroupedData } = useBookStore();
  const { getSetCompletionLog, volumeLogs } = useLogStore();
  useDocumentTitle(dbWork?.title);

  useEffect(() => {
    if (!workId) { setNotFound(true); setLoading(false); return; }
    setLoading(true);
    setNotFound(false);
    setSelectedPublisher('');
    setSeries(null);

    Promise.all([fetchWorkById(workId), fetchEditionsByWorkId(workId)])
      .then(([w, eds]) => {
        if (!w) { setNotFound(true); return; }
        setDbWork(w);
        setRepEditionId(w.representative_edition_id ?? null);
        setDbEditions(eds);

        const groups = groupEditionsByPublisher(eds);
        setEditionGroups(groups);

        setGroupedData({
          works: [dbWorkToWork(w)],
          editionSets: groups.map((g) => groupToEditionSet(g, w.id)),
          volumes: eds.map((e) => editionToVolume(e, w.id)),
        });

        if (w.series_id) {
          fetchSeriesById(w.series_id).then(setSeries).catch(() => setSeries(null));
        }
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [workId, setGroupedData]);

  async function handleSetRepresentative(editionId: string) {
    if (!workId || savingCover) return;
    setSavingCover(true);
    try {
      await updateWork(workId, { representative_edition_id: editionId });
      setRepEditionId(editionId);
      toast('대표 표지를 바꿨습니다.');
      void useCatalogStore.getState().reload();
    } catch (err) {
      console.error('대표 설정 실패:', err);
      toast('대표 표지를 바꾸지 못했습니다.', 'error');
    } finally {
      setSavingCover(false);
    }
  }

  const related = useRelatedWorks(dbWork, series);

  if (loading) return <PageLoader />;

  if (notFound || !dbWork) {
    return (
      <Page>
        <EmptyState
          className="mt-6"
          title="작품을 찾을 수 없습니다"
          description="지워졌거나 주소가 잘못된 작품입니다."
          action={<Link to="/" className="btn btn-primary">둘러보기로 가기</Link>}
        />
      </Page>
    );
  }

  // 고른 출판사가 이 작품에 없으면 대표 판본(없으면 첫 출판사)을 보여 준다
  const activePublisher = editionGroups.some((g) => g.publisher === selectedPublisher)
    ? selectedPublisher
    : dbEditions.find((e) => e.id === repEditionId)?.publisher ?? editionGroups[0]?.publisher ?? '';
  const selectedGroup = editionGroups.find((g) => g.publisher === activePublisher);

  const displayCoverUrl = (() => {
    if (activePublisher) {
      const pubGroup = editionGroups.find(g => g.publisher === activePublisher);
      if (pubGroup?.editions[0]?.cover_url) return pubGroup.editions[0].cover_url;
    }
    const repEdition = dbEditions.find(e => e.id === repEditionId);
    return repEdition?.cover_url || dbEditions[0]?.cover_url || '';
  })();

  const workTranslations = buildWorkTranslations(dbWork);
  const editionTranslations = editionGroups
    .map((g) => {
      const firstExcerpt = g.editions.find((e) => e.excerpt)?.excerpt ?? '';
      return firstExcerpt
        ? { key: `pub-${g.publisher}`, label: `${g.publisher} 번역`, text: firstExcerpt }
        : null;
    })
    .filter((t): t is { key: string; label: string; text: string } => t !== null);

  const allTranslations = [...workTranslations, ...editionTranslations];
  // 내가 다 읽은 판본의 번역
  const readTranslationKeys = editionGroups
    .filter((g) => !!getSetCompletionLog(groupKey(dbWork.id, g.publisher)))
    .map((g) => `pub-${g.publisher}`);
  const hasTranslations = allTranslations.length > 0;
  const hasMultiplePublishers = editionGroups.length > 1;
  const tags = splitGenre(dbWork.genre);
  const lists = dbWork.lists ?? [];
  const facts = [
    { label: '발표', value: dbWork.published_year },
    { label: '국가', value: findCountry(tags) },
    { label: '분류', value: tags.length > 0 && <TagLinks param="tag" values={tags} /> },
    { label: '목록', value: lists.length > 0 && <TagLinks param="list" values={lists} /> },
  ];

  const crumbs: Crumb[] = [
    { label: '둘러보기', to: '/' },
    series
      ? { label: series.title, to: `/series/${series.id}` }
      : { label: dbWork.author, to: `/author/${encodeURIComponent(dbWork.author)}` },
    { label: dbWork.title },
  ];

  return (
    <Page>
      <Breadcrumbs items={crumbs} />

      <div className="mt-6 grid gap-x-14 gap-y-7 lg:mt-7 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside aria-label="표지와 서지">
          <div className="lg:sticky lg:top-20">
            <BookCover
              src={displayCoverUrl}
              alt={`${dbWork.title} 표지`}
              title={dbWork.title}
              author={dbWork.author}
              loading="eager"
              className="mx-auto w-40 sm:w-48 lg:w-full"
            />
            {hasMultiplePublishers && activePublisher && (
              <p className="mt-2.5 text-center text-[12.5px] text-ink-muted lg:text-left">{activePublisher} 판 표지</p>
            )}
            <MetaRows rows={facts} className="mt-5 hidden lg:block" />
          </div>
        </aside>

        <div className="min-w-0 space-y-10">
          <header>
            <DetailTitle>{dbWork.title}</DetailTitle>
            <p className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 text-[15px] text-ink-muted">
              <Link to={`/author/${encodeURIComponent(dbWork.author)}`} className="link-quiet">{dbWork.author}</Link>
              {dbWork.published_year ? <span className="tnum">· {dbWork.published_year}</span> : null}
              {series && (
                <>
                  <span aria-hidden>·</span>
                  <Link to={`/series/${series.id}`} className="link-quiet">
                    {series.title}
                    {dbWork.series_order != null ? ` ${dbWork.series_order}부` : ''}
                  </Link>
                </>
              )}
            </p>
            <p className={`text-pretty mt-5 max-w-[72ch] whitespace-pre-line text-[15px] leading-[1.75] ${dbWork.description ? 'text-ink' : 'text-ink-muted'}`}>
              {dbWork.description || '등록된 작품 소개가 없습니다.'}
            </p>
            <MetaRows rows={facts} className="mt-5 border-y border-line lg:hidden" />
          </header>

          <section aria-labelledby="editions-heading">
            <SectionHeading plain id="editions-heading" title="판본 및 기록" />

            {editionGroups.length === 0 && <p className="border-y border-line py-6 text-[14px] text-ink-muted">아직 등록된 판본이 없습니다.</p>}

            {hasMultiplePublishers && (
              <Tabs
                label="출판사"
                value={activePublisher}
                onChange={setSelectedPublisher}
                items={editionGroups.map((g) => {
                  const setId = groupKey(dbWork.id, g.publisher);
                  const complete = !!getSetCompletionLog(setId);
                  const reading = !complete && volumeLogs.some((l) => l.editionSetId === setId && l.readingState === 'reading');
                  return {
                    value: g.publisher,
                    label: g.publisher,
                    adornment: complete ? (
                      <Check size={13} strokeWidth={2.4} aria-label="완독" />
                    ) : reading ? (
                      <span className="text-[12px] font-normal text-ink-muted">읽는 중</span>
                    ) : undefined,
                  };
                })}
              />
            )}

            {selectedGroup && (() => {
              const setId = groupKey(dbWork.id, selectedGroup.publisher);
              const setLog = getSetCompletionLog(setId);
              const volCount = selectedGroup.editions.length;
              const isSingle = volCount === 1;
              const firstEditionId = selectedGroup.editions[0]?.id;
              const isRepresentative = repEditionId === firstEditionId;
              const totalPages = selectedGroup.editions.reduce((sum, e) => sum + (e.page_count || 0), 0);
              const summary = [
                hasMultiplePublishers ? null : selectedGroup.publisher,
                isSingle ? null : `${volCount}권`,
                !isSingle && totalPages > 0 ? `모두 ${totalPages.toLocaleString()}쪽` : null,
                setLog ? `${formatDate(setLog.createdAt)} 완독` : null,
              ].filter(Boolean).join(' · ');
              const canPickCover = !!firstEditionId && hasMultiplePublishers;

              return (
                <div className={hasMultiplePublishers ? '' : 'border-t border-line'}>
                  {(summary || canPickCover) && (
                    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 border-b border-line py-1.5 text-[13px] text-ink-muted">
                      <span className="tnum">{summary}</span>
                      {canPickCover && (
                        <button
                          type="button"
                          onClick={() => void handleSetRepresentative(firstEditionId)}
                          disabled={savingCover || isRepresentative}
                          className={`ml-auto inline-flex h-7 items-center text-[12.5px] coarse:h-11 ${isRepresentative ? 'text-ink-muted' : 'underline decoration-line-strong underline-offset-4 hover:text-ink'}`}
                        >
                          {isRepresentative ? '대표 표지' : '대표 표지로 지정'}
                        </button>
                      )}
                    </div>
                  )}
                  <ul className="divide-y divide-line border-b border-line">
                    {selectedGroup.editions.map((edition) => (
                      <VolumeRow
                        key={edition.id}
                        volume={editionToVolume(edition, dbWork.id)}
                        volumeMark={edition.volume_number}
                        label={isSingle ? dbWork.title : `${dbWork.title} ${volumeLabel(edition.volume_number)}`}
                        workId={dbWork.id}
                        editionSetId={setId}
                        isSingleVolume={isSingle}
                        totalPages={edition.page_count || undefined}
                      />
                    ))}
                  </ul>
                  {!isSingle && setLog && (
                    <SetReviewPanel
                      editionSetId={setId}
                      workId={dbWork.id}
                      publisher={selectedGroup.publisher}
                      title={dbWork.title}
                      isSinglePublisher={!hasMultiplePublishers}
                    />
                  )}
                </div>
              );
            })()}
          </section>

          {hasTranslations && (
            <TranslationComparison
              translations={allTranslations}
              highlightKey={`pub-${activePublisher}`}
              readKeys={readTranslationKeys}
            />
          )}
          {related.items.length > 0 && <RelatedWorks title={related.title} items={related.items} currentId={dbWork.id} moreLink={related.more} />}
        </div>
      </div>
    </Page>
  );
}

/** 누르면 둘러보기에서 같은 분류·목록만 보여 준다 */
function TagLinks({ param, values }: { param: 'tag' | 'list'; values: string[] }) {
  return (
    <span className="flex flex-wrap justify-end gap-x-1">
      {values.map((v, i) => (
        <span key={v}>
          <Link to={`/?${param}=${encodeURIComponent(v)}`} className="link-quiet">{v}</Link>
          {i < values.length - 1 && ','}
        </span>
      ))}
    </span>
  );
}

/** 같은 시리즈(없으면 같은 작가)의 다른 작품 */
function useRelatedWorks(work: DbWork | null, series: DbSeries | null) {
  const { works, load } = useCatalogStore();
  useEffect(() => {
    void load();
  }, [load]);
  return useMemo(() => {
    if (!work) return { title: '', items: [] as CatalogWork[], more: undefined };
    if (work.series_id) {
      const items = works
        .filter((w) => w.series_id === work.series_id)
        .sort((a, b) => (a.series_order ?? Infinity) - (b.series_order ?? Infinity));
      return { title: series ? `${series.title} 수록 작품` : '같은 시리즈', items: items.length > 1 ? items : [], more: `/series/${work.series_id}` };
    }
    const items = works
      .filter((w) => w.author === work.author && w.id !== work.id)
      .sort((a, b) => (a.published_year ?? 9999) - (b.published_year ?? 9999));
    return { title: `${work.author}의 다른 작품`, items: items.slice(0, 6), more: items.length > 0 ? `/author/${encodeURIComponent(work.author)}` : undefined };
  }, [work, series, works]);
}

function RelatedWorks({ title, items, currentId, moreLink }: { title: string; items: CatalogWork[]; currentId: string; moreLink?: string }) {
  const statuses = useWorkStatuses(items);
  return (
    <section aria-labelledby="related-heading">
      <SectionHeading
        plain
        id="related-heading"
        title={title}
        action={moreLink && <Link to={moreLink} className="link-quiet text-[13px] text-ink-muted">모두 보기</Link>}
      />
      <ul className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6">
        {items.map((w) => {
          const current = w.id === currentId;
          const status = statuses.get(w.id);
          const order = w.series_id && w.series_order != null ? `${w.series_order}부` : w.published_year;
          return (
            <li key={w.id}>
              <Link to={`/book/${w.id}`} aria-current={current ? 'page' : undefined} className={`tile group ${current ? 'pointer-events-none' : ''}`}>
                <BookCover src={w.cover} alt="" title={w.title} author={w.author} className="w-full" />
                <p className="tile-title mt-2 line-clamp-2">{w.title}</p>
                <p className="tile-meta tnum flex items-center gap-1.5">
                  {order}
                  {current ? <span>보는 중</span> : status && <ReadingMark state={status.state} percent={status.percent} rating={status.rating} liked={status.liked} />}
                </p>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
