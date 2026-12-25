import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pencil, Search, Trash2, X } from 'lucide-react';
import { Page, PageHeader } from '../components/layout/Page';
import { BookCover } from '../components/ui/BookCover';
import { StarRating } from '../components/ui/StarRating';
import { LikeButton } from '../components/ui/LikeButton';
import { Dialog } from '../components/ui/Dialog';
import { useConfirm } from '../components/ui/confirm';
import { EmptyState, PageLoader } from '../components/ui/States';
import { LikedHeart } from '../components/ui/ReadingMark';
import { useLogStore } from '../store/logStore';
import { useCatalogStore } from '../store/catalogStore';
import { toast } from '../store/toastStore';
import { parseEditionSetId, parseVolumeId } from '../utils/editionUtils';
import { compareKo, volumeLabel } from '../utils/format';
import { matchesQuery } from '../lib/hangul';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { MISSING_SERIES_TITLE, MISSING_WORK_TITLE } from '../utils/readingState';

type Kind = 'volume' | 'set' | 'series' | 'reading';
type SortOption = 'date' | 'rating' | 'author';

const KIND_LABEL: Record<Kind, string> = {
  volume: '완독',
  set: '전권 완독',
  series: '시리즈 완주',
  reading: '읽는 중',
};
/** 도구 줄의 고르는 칸. 전화기에서는 두 칸씩 놓여 여섯 가지가 모두 보인다 */
const SELECT = 'field-select field-inline max-sm:w-full';

const SORT_LABEL: Record<SortOption, string> = { date: '날짜순', rating: '별점 높은순', author: '작가순' };

interface Entry {
  id: string;
  kind: Kind;
  createdAt: string;
  date: Date;
  /** 카탈로그에 없는 책이면 null (갈 화면이 없다) */
  to: string | null;
  title: string;
  author: string;
  publisher: string;
  volume: string;
  cover: string | null;
  rating: number | null;
  liked: boolean;
}

/** 갈 화면이 있으면 링크, 카탈로그에 없는 책이면 같은 모양의 글자 */
function EntryLink({ to, className, children }: { to: string | null; className: string; children: ReactNode }) {
  return to ? <Link to={to} className={className}>{children}</Link> : <span className={className}>{children}</span>;
}

function toDateInput(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 시간대가 달라도 날짜가 밀리지 않도록 그날 정오로 저장한다 */
function fromDateInput(value: string): string | null {
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, 12, 0, 0).toISOString();
}

export function ReadingLogPage() {
  useDocumentTitle('독서 기록');
  const { volumeLogs, setCompletionLogs, seriesCompletionLogs, hasLoaded, updateLogMetadata, deleteLogById } = useLogStore();
  const { works, series, status, load } = useCatalogStore();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<Entry | null>(null);
  const confirm = useConfirm();

  useEffect(() => {
    void load();
  }, [load]);

  const entries = useMemo<Entry[]>(() => {
    const workById = new Map(works.map((w) => [w.id, w]));
    const seriesById = new Map(series.map((s) => [s.id, s]));
    const out: Entry[] = [];

    for (const log of volumeLogs) {
      if (log.readingState === 'unread') continue;
      const work = workById.get(log.workId);
      const edition = work?.editions.find((e) => e.id === parseVolumeId(log.volumeId));
      const publisher = edition?.publisher || parseEditionSetId(log.editionSetId).publisher;
      const setSize = work?.editions.filter((e) => e.publisher === publisher).length ?? 1;
      out.push({
        id: log.id,
        kind: log.readingState === 'reading' ? 'reading' : 'volume',
        createdAt: log.createdAt,
        date: new Date(log.createdAt),
        to: work ? `/book/${log.workId}` : null,
        title: work?.title ?? MISSING_WORK_TITLE,
        author: work?.author ?? '',
        publisher,
        volume: setSize > 1 ? volumeLabel(edition?.volume_number) : '',
        cover: edition?.cover_url || work?.cover || null,
        rating: log.rating,
        liked: log.liked,
      });
    }

    for (const log of setCompletionLogs) {
      const work = workById.get(log.workId);
      const { publisher } = parseEditionSetId(log.editionSetId);
      const setEditions = work?.editions.filter((e) => e.publisher === publisher) ?? [];
      // 한 권짜리 판본은 권 기록이 곧 완독 기록이다.
      // 카탈로그에 없는 책은 권 수를 모르므로, 그 판본의 권 기록이 하나뿐일 때만 권 줄에 맡기고 나머지는 숨기지 않는다.
      if (work ? setEditions.length <= 1 : volumeLogs.filter((v) => v.editionSetId === log.editionSetId && v.readingState !== 'unread').length === 1) continue;
      out.push({
        id: log.id,
        kind: 'set',
        createdAt: log.createdAt,
        date: new Date(log.createdAt),
        to: work ? `/book/${log.workId}` : null,
        title: work?.title ?? MISSING_WORK_TITLE,
        author: work?.author ?? '',
        publisher,
        volume: work ? `전${setEditions.length}권` : '',
        cover: setEditions[0]?.cover_url || work?.cover || null,
        rating: log.rating,
        liked: log.liked,
      });
    }

    for (const log of seriesCompletionLogs) {
      const s = seriesById.get(log.seriesId);
      out.push({
        id: log.id,
        kind: 'series',
        createdAt: log.createdAt,
        date: new Date(log.createdAt),
        to: s ? `/series/${log.seriesId}` : null,
        title: s?.title ?? MISSING_SERIES_TITLE,
        author: s?.author ?? '',
        publisher: '',
        volume: s ? `${s.workIds.length}부작` : '',
        cover: s?.cover ?? null,
        rating: log.rating,
        liked: log.liked,
      });
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [volumeLogs, setCompletionLogs, seriesCompletionLogs, works, series]);

  // ---- 필터 ----
  const year = Number(params.get('year')) || null;
  const minRating = Number(params.get('min')) || null;
  const kind = (['volume', 'set', 'series', 'reading'] as Kind[]).find((k) => k === params.get('kind')) ?? null;
  const author = params.get('author') ?? '';
  const query = params.get('q') ?? '';
  const sort: SortOption = (['rating', 'author'] as const).find((s) => s === params.get('sort')) ?? 'date';
  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next, { replace: true });
  }

  const years = useMemo(() => {
    const counts = new Map<number, number>();
    entries.forEach((e) => counts.set(e.date.getFullYear(), (counts.get(e.date.getFullYear()) ?? 0) + 1));
    return Array.from(counts.entries()).sort((a, b) => b[0] - a[0]);
  }, [entries]);
  const authors = useMemo(
    () => Array.from(new Set(entries.map((e) => e.author).filter(Boolean))).sort(compareKo),
    [entries],
  );

  const filtered = useMemo(() => {
    const rows = entries.filter(
      (e) =>
        (!year || e.date.getFullYear() === year) &&
        (!minRating || (e.rating ?? 0) >= minRating) &&
        (!kind || e.kind === kind) &&
        (!author || e.author === author) &&
        (!query || matchesQuery(e.title, query) || matchesQuery(e.author, query)),
    );
    if (sort === 'rating') return [...rows].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.createdAt.localeCompare(a.createdAt));
    if (sort === 'author') return [...rows].sort((a, b) => compareKo(a.author, b.author) || b.createdAt.localeCompare(a.createdAt));
    return rows;
  }, [entries, year, minRating, kind, author, query, sort]);

  const months = useMemo(() => {
    if (sort !== 'date') return [{ key: 'all', year: 0, month: 0, entries: filtered }];
    const map = new Map<string, Entry[]>();
    filtered.forEach((e) => {
      const key = `${e.date.getFullYear()}-${e.date.getMonth()}`;
      map.set(key, [...(map.get(key) ?? []), e]);
    });
    return Array.from(map.entries()).map(([key, list]) => ({
      key,
      year: list[0].date.getFullYear(),
      month: list[0].date.getMonth() + 1,
      entries: list,
    }));
  }, [filtered, sort]);

  const hasFilters = !!(year || minRating || kind || author || query);

  async function remove(entry: Entry) {
    const ok = await confirm({
      title: '이 기록을 지울까요?',
      description:
        entry.kind === 'series'
          ? '시리즈 완주 기록이 지워집니다. 작품별 기록은 그대로 남습니다.'
          : entry.kind === 'set'
            ? '전권 완독 기록과 해당 시리즈의 완주 기록이 지워집니다. 권별 기록은 남습니다.'
            : '이 권의 기록과 함께, 이 판본의 전권 완독·시리즈 완주 기록도 지워집니다.',
      confirmLabel: '지우기',
      tone: 'danger',
    });
    if (!ok) return false;
    const done = await deleteLogById(entry.id);
    toast(done ? '기록을 지웠습니다.' : '기록을 지우지 못했습니다.', done ? 'default' : 'error');
    return done;
  }

  if (!hasLoaded || status === 'idle' || status === 'loading') return <PageLoader />;

  const reset = () => update({ year: null, min: null, kind: null, author: null, q: null });

  return (
    <Page>
      <PageHeader title="독서 기록" count={entries.length} />

      {entries.length === 0 ? (
        <EmptyState
          title="아직 남긴 기록이 없습니다"
          description="작품 화면에서 권마다 ‘완독’을 누르면 그날 날짜로 기록이 쌓입니다."
          action={<Link to="/" className="btn btn-primary">둘러보기</Link>}
        />
      ) : (
        <section aria-label="기록 목록">
          <div className="mb-5 grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap" role="group" aria-label="기록 필터">
            <div className="field-shell col-span-2 flex h-9 min-w-0 items-center gap-2 border-line sm:w-64 coarse:h-11">
              <Search size={15} className="shrink-0 text-ink-faint" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => update({ q: e.target.value || null })}
                placeholder="제목, 작가로 찾기"
                aria-label="기록 안에서 찾기"
                className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-ink-faint coarse:text-[16px] [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button type="button" onClick={() => update({ q: null })} className="rounded p-0.5 text-ink-faint hover:text-ink" aria-label="지우기">
                  <X size={14} />
                </button>
              )}
            </div>
            <select value={year ?? ''} onChange={(e) => update({ year: e.target.value || null })} aria-label="연도" className={SELECT}>
              <option value="">모든 연도</option>
              {years.map(([y, n]) => <option key={y} value={y}>{y}년 ({n})</option>)}
            </select>
            <select value={kind ?? ''} onChange={(e) => update({ kind: e.target.value || null })} aria-label="구분" className={SELECT}>
              <option value="">모든 구분</option>
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]} ({entries.filter((e) => e.kind === k).length})</option>)}
            </select>
            <select value={minRating ?? ''} onChange={(e) => update({ min: e.target.value || null })} aria-label="별점" className={SELECT}>
              <option value="">모든 별점</option>
              {[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r === 5 ? '5점' : `${r}점 이상`}</option>)}
            </select>
            <select value={author} onChange={(e) => update({ author: e.target.value || null })} aria-label="작가" className={`${SELECT} sm:max-w-[12rem]`}>
              <option value="">모든 작가</option>
              {authors.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
            {hasFilters && (
              <p className="flex items-center gap-2 px-1 text-[13px] text-ink-muted max-sm:order-last max-sm:col-span-2" aria-live="polite">
                <span className="tnum">{filtered.length}건</span>
                <button type="button" onClick={reset} className="underline decoration-line-strong underline-offset-4 hover:text-ink coarse:min-h-11">
                  필터 지우기
                </button>
              </p>
            )}
            <select value={sort} onChange={(e) => update({ sort: e.target.value === 'date' ? null : e.target.value })} aria-label="정렬" className={`${SELECT} max-sm:col-span-2 sm:ml-auto`}>
              {(Object.keys(SORT_LABEL) as SortOption[]).map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
            </select>
          </div>

          {filtered.length === 0 ? (
            <EmptyState title="조건에 맞는 기록이 없습니다" description="필터를 하나씩 풀어 보세요." />
          ) : (
            <div className="border-t border-line">
              {months.map((m) => (
                <section key={m.key} aria-label={sort === 'date' ? `${m.year}년 ${m.month}월` : undefined}>
                  {sort === 'date' && (
                    <h2 className="tnum border-b border-line bg-paper-sunken px-3 py-2 text-[13px] font-normal tracking-normal text-ink-soft">
                      {m.year}년 {m.month}월 · {m.entries.length}건
                    </h2>
                  )}
                  <ul>
                    {m.entries.map((e) => (
                      <EntryRow key={e.id} entry={e} withYear={sort !== 'date'} onEdit={() => setEditing(e)} onRemove={() => void remove(e)} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>
      )}

      <EditDialog
        entry={editing}
        onClose={() => setEditing(null)}
        onSave={async (patch) => {
          if (!editing) return;
          const ok = await updateLogMetadata(editing.id, patch);
          toast(ok ? '기록을 고쳤습니다.' : '기록을 고치지 못했습니다.', ok ? 'default' : 'error');
          if (ok) setEditing(null);
        }}
        onDelete={async () => {
          if (editing && (await remove(editing))) setEditing(null);
        }}
      />
    </Page>
  );
}

const two = (n: number) => String(n).padStart(2, '0');

/** 기록 한 줄. 넓은 화면은 칸을 맞춘 한 줄, 좁은 화면은 제목 아래에 상태와 별점을 붙인다. */
function EntryRow({ entry: e, withYear, onEdit, onRemove }: { entry: Entry; withYear: boolean; onEdit: () => void; onRemove: () => void }) {
  const day = `${withYear ? `${e.date.getFullYear()}.` : ''}${two(e.date.getMonth() + 1)}.${two(e.date.getDate())}`;
  const edition = [e.publisher, e.volume].filter(Boolean).join(' ');
  return (
    <li className="flex min-h-[60px] items-center gap-3 border-b border-line px-1 py-2 transition-colors hover:bg-paper-sunken sm:px-3 md:min-h-[52px] md:gap-4 md:py-1.5">
      <time dateTime={toDateInput(e.date)} className={`tnum shrink-0 text-[13px] text-ink-soft ${withYear ? 'w-[74px]' : 'w-10'}`}>{day}</time>
      <EntryLink to={e.to} className="group flex min-w-0 flex-1 items-center gap-3">
        <BookCover src={e.cover} alt="" title={e.title} className="w-[26px] shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px]">
            <span className={`font-medium text-ink ${e.to ? 'decoration-line-strong underline-offset-4 group-hover:underline' : ''}`}>{e.title}</span>
            {e.author && <span className="text-ink-muted"> · {e.author}</span>}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-2 text-[12.5px] text-ink-muted md:hidden">
            <span className="shrink-0">{KIND_LABEL[e.kind]}</span>
            {edition && <span className="truncate">{edition}</span>}
            {e.kind !== 'reading' && <StarRating rating={e.rating} size="xs" readonly showEmpty={false} />}
            {e.liked && <LikedHeart size={11} />}
          </span>
        </span>
      </EntryLink>
      <span className="w-32 shrink-0 truncate text-[13px] text-ink-soft max-md:hidden lg:w-40">{edition}</span>
      <span className={`w-20 shrink-0 text-[13px] max-md:hidden ${e.kind === 'reading' ? 'text-ink-muted' : 'text-ink'}`}>{KIND_LABEL[e.kind]}</span>
      <span className="w-[76px] shrink-0 max-md:hidden">{e.kind !== 'reading' && <StarRating rating={e.rating} size="sm" readonly />}</span>
      <span className="flex w-6 shrink-0 justify-center max-md:hidden">{e.liked && <LikedHeart size={14} />}</span>
      <span className="flex shrink-0">
        <button type="button" onClick={onEdit} className="btn-icon btn-icon-sm" aria-label={`${e.title} 기록 고치기`}>
          <Pencil size={14} strokeWidth={1.75} />
        </button>
        <button type="button" onClick={onRemove} className="btn-icon btn-icon-sm hover:text-seal max-md:hidden" aria-label={`${e.title} 기록 지우기`}>
          <X size={15} strokeWidth={1.75} />
        </button>
      </span>
    </li>
  );
}

interface EditDialogProps {
  entry: Entry | null;
  onClose: () => void;
  onSave: (patch: { rating: number | null; liked: boolean; createdAt: string }) => Promise<void>;
  onDelete: () => Promise<void>;
}

function EditDialog({ entry, onClose, onSave, onDelete }: EditDialogProps) {
  return (
    <Dialog open={entry !== null} onClose={onClose} title="기록 고치기">
      {entry && <EditForm key={entry.id} entry={entry} onClose={onClose} onSave={onSave} onDelete={onDelete} />}
    </Dialog>
  );
}

function EditForm({ entry, onClose, onSave, onDelete }: EditDialogProps & { entry: Entry }) {
  const [date, setDate] = useState(toDateInput(entry.date));
  const [rating, setRating] = useState<number | null>(entry.rating);
  const [liked, setLiked] = useState(entry.liked);
  const [saving, setSaving] = useState(false);
  const dateId = useId();
  const completed = entry.kind !== 'reading';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const createdAt = fromDateInput(date);
    if (!createdAt) return;
    setSaving(true);
    await onSave({ rating: completed ? rating : entry.rating, liked: completed ? liked : entry.liked, createdAt });
    setSaving(false);
  }

  return (
    <form onSubmit={submit}>
      <div className="flex items-center gap-4">
        <BookCover src={entry.cover} alt="" title={entry.title} className="w-14 shrink-0" />
        <div className="min-w-0">
          <p className="truncate text-[16px] font-semibold text-ink">{entry.title}</p>
          <p className="truncate text-[13px] text-ink-muted">
            {[entry.author, [entry.publisher, entry.volume].filter(Boolean).join(' ')].filter(Boolean).join(', ')}
          </p>
          <p className="mt-0.5 text-[13px] text-ink-soft">{KIND_LABEL[entry.kind]}</p>
        </div>
      </div>

      <div className="mt-6 space-y-5">
        <div>
          <label htmlFor={dateId} className="field-label">{completed ? '완독한 날' : '읽기 시작한 날'}</label>
          <input id={dateId} type="date" required value={date} max={toDateInput(new Date())} onChange={(e) => setDate(e.target.value)} className="field tnum w-48" />
        </div>
        {completed && (
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="field-label">별점</p>
              <StarRating rating={rating} onChange={setRating} size="lg" label="별점" />
            </div>
            <LikeButton liked={liked} onToggle={() => setLiked((v) => !v)} />
          </div>
        )}
      </div>

      <div className="-mx-6 -mb-4 mt-7 flex items-center gap-2 border-t border-line-soft bg-paper px-6 py-3.5">
        <button type="button" onClick={() => void onDelete()} className="btn btn-ghost -ml-2 text-seal hover:bg-seal-soft hover:text-seal-dark">
          <Trash2 size={15} aria-hidden /> 지우기
        </button>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={onClose} className="btn btn-ghost">취소</button>
          <button type="submit" disabled={saving} className="btn btn-primary">{saving ? '저장 중' : '저장'}</button>
        </div>
      </div>
    </form>
  );
}
