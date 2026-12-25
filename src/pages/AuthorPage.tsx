import { useParams, Link } from 'react-router-dom';
import { useEffect, useMemo, useState } from 'react';
import { useLogStore } from '../store/logStore';
import { fetchAuthorByName, fetchFlowchartByAuthor, fetchWorksByAuthor } from '../services/db';
import type { DbFlowchart } from '../types';
import { FlowchartSidebar, FlowchartModal } from '../components/flowchart';
import { Breadcrumbs, DetailTitle, MetaRows, Page, SectionHeading } from '../components/layout/Page';
import { BookCover } from '../components/ui/BookCover';
import { Portrait } from '../components/ui/Portrait';
import { StatFigure, StatRow } from '../components/stats/StatFigure';
import { ReadingMark } from '../components/ui/ReadingMark';
import { EmptyState, PageLoader } from '../components/ui/States';
import { bestCompletion, setReview, workReadingState } from '../utils/readingState';
import { progressPercent } from '../utils/format';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

interface WorkItem {
  id: string;
  title: string;
  published_year: number;
  representative_edition_id: string | null;
  series_id: string | null;
  display_cover: string;
  editions: { id: string; cover_url: string; publisher?: string; page_count?: number }[];
}

interface AuthorRecord {
  name: string;
  photo_url: string | null;
  birth_death: string | null;
  country: string | null;
  awards: string[] | null;
  bio: string | null;
}

export function AuthorPage() {
  const { name } = useParams();
  const [author, setAuthor] = useState<AuthorRecord | null>(null);
  const [works, setWorks] = useState<WorkItem[]>([]);
  const [flowchart, setFlowchart] = useState<DbFlowchart | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const { volumeLogs, setCompletionLogs } = useLogStore();
  useDocumentTitle(name);

  useEffect(() => {
    async function fetchAuthorData() {
      if (!name) return;
      setIsLoading(true);
      try {
        const authorData = await fetchAuthorByName(name);
        setAuthor(authorData as AuthorRecord | null);

        const worksData = await fetchWorksByAuthor(name);

        const processedWorks = ((worksData ?? []) as unknown as Omit<WorkItem, 'display_cover'>[]).map(work => {
          const editions = work.editions || [];
          const repEdition = editions.find(e => e.id === work.representative_edition_id);
          return {
            ...work,
            editions,
            display_cover: repEdition?.cover_url || editions[0]?.cover_url || '',
          };
        });

        setWorks(processedWorks);

        // Fetch flowchart data for this author
        const fc = await fetchFlowchartByAuthor(name);
        setFlowchart(fc);
      } catch (err) {
        console.error('처리 중 에러:', err);
      } finally {
        setIsLoading(false);
      }
    }
    fetchAuthorData();
  }, [name]);

  const personal = useMemo(() => {
    const ids = new Set(works.map(w => w.id));
    const completions = setCompletionLogs.filter(l => ids.has(l.workId));
    const readIds = new Set(completions.map(l => l.workId));
    const reviews = completions.map(l => ({ workId: l.workId, ...setReview(l, volumeLogs) }));
    const rated = reviews.filter(r => r.rating);
    const avg = rated.length > 0 ? (rated.reduce((s, r) => s + (r.rating ?? 0), 0) / rated.length).toFixed(1) : null;
    const lifeBookIds = new Set(reviews.filter(r => r.liked).map(r => r.workId));
    return { readCount: readIds.size, avg, lifeBooks: works.filter(w => lifeBookIds.has(w.id)) };
  }, [works, setCompletionLogs, volumeLogs]);

  if (isLoading) return <PageLoader />;

  if (!name || (!author && works.length === 0)) {
    return (
      <Page>
        <EmptyState
          className="mt-6"
          title="작가 정보를 찾을 수 없습니다"
          description="등록되지 않았거나 이름이 바뀐 작가입니다."
          action={<Link to="/?view=authors" className="btn btn-primary">작가 목록으로</Link>}
        />
      </Page>
    );
  }

  const hasFlowchart = flowchart !== null && flowchart.nodes.length > 0;
  const displayName = author?.name ?? name;
  const facts = [
    { label: '생몰', value: author?.birth_death?.replace(/\s*—\s*/, '–') },
    { label: '국가', value: author?.country },
    { label: '수상', value: author?.awards?.join(', ') },
  ];

  return (
    <Page>
      <Breadcrumbs
        items={[
          { label: '둘러보기', to: '/' },
          { label: '작가', to: '/?view=authors' },
          { label: displayName },
        ]}
      />

      <div className="mt-6 grid gap-x-10 gap-y-7 lg:mt-7 lg:grid-cols-[200px_minmax(0,1fr)]">
        <aside aria-label="작가 사진과 정보">
          <div className="lg:sticky lg:top-20">
            <Portrait src={author?.photo_url} name={displayName} className="aspect-[3/4] w-28 sm:w-36 lg:w-full" />
            <MetaRows rows={facts} className="mt-4 hidden lg:block" />
          </div>
        </aside>

        <div className="min-w-0">
          <header>
            <DetailTitle>{displayName}</DetailTitle>
            {author?.bio && <p className="text-pretty mt-3 max-w-[72ch] whitespace-pre-line text-[15px] leading-[1.75] text-ink">{author.bio}</p>}
            <MetaRows rows={facts} className="mt-5 border-y border-line lg:hidden" />
          </header>

          {works.length > 0 && (
            <StatRow className="well mt-6 grid-cols-3">
              <StatFigure label="읽은 작품" value={`${personal.readCount} / ${works.length}`} />
              <StatFigure label="평균 별점" value={personal.avg ?? '없음'} />
              <StatFigure label="인생책" value={personal.lifeBooks.length} unit="권" />
            </StatRow>
          )}

          {personal.lifeBooks.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 text-[14px]">
              <span className="text-[13px] text-ink-muted">인생책</span>
              {personal.lifeBooks.map((w) => (
                <Link key={w.id} to={`/book/${w.id}`} className="group flex items-center gap-2">
                  <BookCover src={w.display_cover} alt="" title={w.title} className="w-6" />
                  <span className="text-ink decoration-line-strong underline-offset-4 group-hover:underline">{w.title}</span>
                </Link>
              ))}
            </div>
          )}

          <section className="mt-9" aria-labelledby="author-works">
            <SectionHeading plain id="author-works" title="작품" count={`${works.length}편 · 발표순`} />
            {works.length === 0 ? (
              <p className="border-y border-line py-6 text-[14px] text-ink-muted">아직 등록된 작품이 없습니다.</p>
            ) : (
              <ul className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-4 lg:gap-x-5 xl:grid-cols-5">
                {works.map((work) => {
                  const state = workReadingState(work.id, volumeLogs, setCompletionLogs);
                  const best = state === 'completed' ? bestCompletion(work.id, volumeLogs, setCompletionLogs) : null;
                  const readingLog = state === 'reading' ? volumeLogs.find(l => l.workId === work.id && l.readingState === 'reading') : undefined;
                  const readingEdition = readingLog ? work.editions.find(e => `vol-${e.id}` === readingLog.volumeId) : undefined;
                  return (
                    <li key={work.id}>
                      <Link to={`/book/${work.id}`} className="tile group">
                        <BookCover src={work.display_cover} alt={work.title} title={work.title} author={displayName} className="w-full" />
                        <p className="tile-title mt-2.5 line-clamp-2">{work.title}</p>
                        <p className="tile-meta tnum flex items-center gap-1">
                          {work.published_year || '연도 미상'}
                          {state !== 'unread' && (
                            <>
                              <span aria-hidden>·</span>
                              <ReadingMark
                                state={state}
                                rating={best?.rating}
                                liked={best?.liked}
                                percent={progressPercent(readingLog?.currentPage, readingEdition?.page_count)}
                              />
                            </>
                          )}
                        </p>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {hasFlowchart && (
            <div className="mt-10">
              <FlowchartSidebar
                nodes={flowchart!.nodes}
                edges={flowchart!.edges}
                setCompletionLogs={setCompletionLogs}
                onExpand={() => setModalOpen(true)}
              />
            </div>
          )}
        </div>
      </div>

      {modalOpen && hasFlowchart && (
        <FlowchartModal
          title={`${displayName} 읽기 순서`}
          nodes={flowchart!.nodes}
          edges={flowchart!.edges}
          setCompletionLogs={setCompletionLogs}
          works={works}
          onClose={() => setModalOpen(false)}
        />
      )}
    </Page>
  );
}
