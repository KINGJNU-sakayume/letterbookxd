/**
 * 책 등록 적용 (design/BOOK_ENTRY.md 4.4–4.7): 서지 조회, 이미 적용됐는지 확인, 추가분에 쓰기, 영수증 대기열.
 * 계획과 고르기는 bookEntry.ts(순수)가 한다. 이 파일은 저장소·네트워크를 쓴다.
 */
import type { CatalogData, DbEdition } from '../catalog/model';
import { additionKey } from '../catalog/additions';
import { getAdditionsState, getCatalog, writeAdditions } from '../services/catalogSource';
import { BIBLIO_PAGE_SIZE, searchBiblio } from '../services/biblioSearch';
import { getLookupKey, searchBooks } from '../services/bookLookup';
import { bestKakaoCover, KakaoKeyMissingError, lookupKakaoCover } from '../services/kakaoCover';
import {
  bookEntryPuts, isbnOwner, planBookEntry, planWorkId, withBiblio,
  type BiblioCandidate, type BiblioResult, type BookEntryIds, type BookEntryPlan, type PlanPicks,
} from './bookEntry';
import { deriveBookEntryIds } from './uuid5';
import { mayHaveSyncScope, rememberBookReceipt, type BookEntryProposal, type Deps } from './remote';
import { readConfig } from './logSync';
import { readCatalogConfig } from './catalogSync';

/** 이 기기가 책 목록(추가분)을 Life Hub와 동기화하는지. 아니면 영수증을 기다리지 않고 바로 보낸다. */
export function catalogSyncActive(deps: Pick<Deps, 'storage'>): boolean {
  return readConfig(deps).enabled && mayHaveSyncScope(deps) && readCatalogConfig(deps).blocked !== 'no_scope';
}

export async function bookEntryIds(p: BookEntryProposal): Promise<BookEntryIds> {
  return deriveBookEntryIds(p.hubId, p.editions, p.work.author);
}

/**
 * 이미 적용된 제안이면 그 작품 id: 같은 결정적 작품 id의 행이나 묘비(소유자가 지운 책은 되살리지 않음),
 * 또는 이 제안에서 나온 추가분 행이 있다.
 */
export async function appliedWorkId(p: BookEntryProposal, ids: BookEntryIds): Promise<string | null> {
  const state = await getAdditionsState();
  const workKey = additionKey('work', ids.work);
  if (state.rows.some((r) => r.key === workKey) || state.tombstones.some((t) => t.key === workKey)) return ids.work;
  const own = state.rows.find((r) => r.meta.source.type === 'life_hub' && r.meta.source.hubId === p.hubId);
  if (!own) return null;
  if (own.kind === 'work') return own.id;
  if (own.kind === 'edition') return (own.row as DbEdition).work_id;
  return null;
}

export async function planFor(p: BookEntryProposal, picks: PlanPicks = {}, catalog?: CatalogData): Promise<{ ids: BookEntryIds; plan: BookEntryPlan; catalog: CatalogData }> {
  const ids = await bookEntryIds(p);
  const cat = catalog ?? (await getCatalog());
  return { ids, plan: planBookEntry(p, cat, ids, picks), catalog: cat };
}

export interface BiblioLookup {
  /** 새로 만드는 판본 역할 → 판정 */
  results: Record<string, BiblioResult>;
  /** ISBN → 카카오 표지 (못 찾으면 없음) */
  covers: Record<string, string>;
  /** 카카오 키가 없거나 실패해 표지를 못 채웠다 */
  coverMissing: boolean;
}

/**
 * 새로 만드는 판본의 서지를 찾는다. 국립중앙도서관에 작품 제목으로 묻고, 못 찾은 판본이 있으면 시리즈 제목으로도 묻는다.
 * 키가 없거나 실패해도 던지지 않는다(등록은 막지 않음, 결정 5).
 */
export async function lookupBiblio(p: BookEntryProposal, plan: BookEntryPlan, options: { fetcher?: typeof fetch } = {}): Promise<BiblioLookup> {
  const created = plan.editions.filter((e) => e.action.kind === 'create');
  const out: BiblioLookup = { results: {}, covers: {}, coverMissing: false };
  if (!created.length) return out;
  const work = plan.work.kind === 'reuse' ? plan.work.row : null;
  const seriesRow = plan.series && plan.series.kind !== 'choose' ? plan.series.row : null;
  const title = seriesRow?.title ?? (work ? null : p.series?.title);
  const series = title ? { title, order: (work ? work.series_order : p.series?.order) ?? null } : null;
  out.results = await searchBiblio(
    p.work.title, series, created.map((e) => ({ id: e.role, publisher: e.publisher, volume: e.volume })),
    (q, page) => searchBooks(q, { pageSize: BIBLIO_PAGE_SIZE, page, fetcher: options.fetcher }),
  );
  // 표지가 없는 후보는 카카오에서 (자동으로 고른 것만; 여럿 중 고르는 것은 고른 뒤에)
  for (const r of Object.values(out.results)) {
    if (r.kind !== 'auto' || r.pick.cover || !r.pick.isbn || out.covers[r.pick.isbn] !== undefined) continue;
    try {
      const cover = bestKakaoCover(await lookupKakaoCover(r.pick.isbn, { fetcher: options.fetcher }));
      if (cover) out.covers[r.pick.isbn] = cover;
      else out.coverMissing = true;
    } catch (error) {
      out.coverMissing = true;
      if (!(error instanceof KakaoKeyMissingError)) console.error('카카오 표지 조회 실패:', error);
    }
  }
  return out;
}

export const hasLookupKey = async () => !!(await getLookupKey());

/**
 * 고른 서지(역할 → 후보, null이면 비워 두기)를 판본 행에 넣는다. ISBN이 다른 판본에 이미 있으면 그 판본을 돌려준다.
 */
export function fillEditions(
  plan: BookEntryPlan, picks: Record<string, BiblioCandidate | null>, covers: Record<string, string>, catalog: Pick<CatalogData, 'editions'>,
): { rows: Record<string, DbEdition>; isbnTaken: Array<{ role: string; owner: DbEdition }> } {
  const rows: Record<string, DbEdition> = {};
  const isbnTaken: Array<{ role: string; owner: DbEdition }> = [];
  const own = new Set(plan.editions.map((e) => e.action.row.id));
  for (const e of plan.editions) {
    if (e.action.kind !== 'create') continue;
    const pick = picks[e.role] ?? null;
    rows[e.role] = withBiblio(e.action.row, pick, pick?.isbn ? covers[pick.isbn] ?? null : null);
    const owner = pick?.isbn ? isbnOwner(pick.isbn, catalog, own) : null;
    if (owner) isbnTaken.push({ role: e.role, owner });
  }
  return { rows, isbnTaken };
}

let tail: Promise<unknown> = Promise.resolve();
/** 같은 기기의 탭 사이(Web Locks), 같은 탭 안(줄 세우기)에서 한 번에 하나만 적용한다 */
function withBookLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (typeof navigator !== 'undefined' ? navigator.locks : undefined) as LockManager | undefined;
  const run = () => (locks ? (locks.request('letterbookxd-book-entry', fn) as Promise<T>) : fn());
  const next = tail.then(run, run);
  tail = next.catch(() => undefined);
  return next;
}

export interface ApplyResult {
  workId: string;
  /** 새로 쓴 행 수 (이미 적용됐거나 모두 이미 있으면 0) */
  created: number;
  /** 서지 보강이 필요한 새 판본 수 */
  biblioNeeded: number;
  alreadyApplied: boolean;
}

/**
 * 계획대로 추가분에 쓴다 (작품·시리즈·저자·판본을 한 트랜잭션에, 모두 또는 아무것도). 이미 적용된 제안이면 다시 만들지 않는다.
 * 영수증은 대기열에 둔다: 책 목록 동기화 중이면 업로드가 끝난 뒤, 아니면 바로 보낸다.
 */
export function applyBookEntry(
  p: BookEntryProposal, ids: BookEntryIds, plan: BookEntryPlan, editionRows: Record<string, DbEdition>, deps: Pick<Deps, 'storage' | 'now'>,
): Promise<ApplyResult> {
  return withBookLock(async () => {
    const ready = !catalogSyncActive(deps);
    const applied = await appliedWorkId(p, ids);
    if (applied) {
      rememberBookReceipt(p.key, applied, deps, ready);
      return { workId: applied, created: 0, biblioNeeded: 0, alreadyApplied: true };
    }
    const workId = planWorkId(plan);
    if (!workId) throw new Error('붙일 작품을 고르지 않았습니다.');
    if (plan.blockers.includes('id_conflict')) throw new Error('내부 id 충돌로 등록하지 않았습니다.');
    const puts = bookEntryPuts(p, plan, editionRows);
    if (puts.length) await writeAdditions({ puts }, { immediate: true });
    rememberBookReceipt(p.key, workId, deps, ready || puts.length === 0);
    return {
      workId, created: puts.length, alreadyApplied: false,
      biblioNeeded: puts.filter((x) => x.kind === 'edition' && x.meta.biblio === 'needed').length,
    };
  });
}
