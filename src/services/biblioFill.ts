/**
 * 서지 보강 (design/BOOK_ENTRY.md 6절): 추가분 판본 중 ISBN·쪽수·표지가 빠진 것을 국립중앙도서관에서 한꺼번에 찾아 채운다.
 * 고르기 규칙은 책 등록과 같다(lifehub/bookEntry.chooseBiblio). 채우기는 mutateCatalog를 거쳐 추가분 행 갱신으로 쓰이고,
 * 책 목록 동기화로 다른 기기에 퍼진다.
 */
import type { CatalogData, DbEdition, DbWork } from '../catalog/model';
import type { AdditionsState } from '../catalog/additions';
import type { BiblioResult, SeriesHint } from '../lifehub/bookEntry';
import { BIBLIO_PAGE_SIZE, cachedSearch, searchBiblio, type BiblioSearch } from './biblioSearch';
import { searchBooks } from './bookLookup';

export type BiblioField = 'isbn' | 'page_count' | 'cover';

export interface BiblioTarget {
  edition: DbEdition;
  work: DbWork;
  /** 빠진 것 */
  missing: BiblioField[];
  /** 작품이 시리즈에 들어 있으면 */
  series?: SeriesHint | null;
}

export function missingBiblio(e: Pick<DbEdition, 'isbn' | 'page_count' | 'cover_url'>): BiblioField[] {
  return [!e.isbn && 'isbn', !(e.page_count > 0) && 'page_count', !e.cover_url && 'cover'].filter((x): x is BiblioField => !!x);
}

export const BIBLIO_FIELD_LABEL: Record<BiblioField, string> = { isbn: 'ISBN', page_count: '쪽수', cover: '표지' };

/**
 * 보강할 판본(화면에 보이는 추가분 판본 중 biblio 'needed')과 연결이 끊긴 추가분 판본(작품이 유효 카탈로그에 없음).
 * @param baseEditionIds 기반(번들·편집본)의 판본 id: 같은 id면 기반이 이겨 추가분 행은 보이지 않는다
 */
export function biblioTargets(
  catalog: Pick<CatalogData, 'works' | 'editions' | 'series'>, additions: AdditionsState, baseEditionIds: Set<string>,
): { needed: BiblioTarget[]; orphans: DbEdition[] } {
  const works = new Map(catalog.works.map((w) => [w.id, w]));
  const series = new Map(catalog.series.map((x) => [x.id, x]));
  const visible = new Map(catalog.editions.map((e) => [e.id, e]));
  const needed: BiblioTarget[] = [];
  const orphans: DbEdition[] = [];
  for (const r of additions.rows) {
    if (r.kind !== 'edition' || baseEditionIds.has(r.id)) continue;
    const edition = visible.get(r.id);
    if (!edition) continue;
    const work = works.get(edition.work_id);
    if (!work) { orphans.push(edition); continue; }
    if (r.meta.biblio !== 'needed') continue;
    const inSeries = work.series_id ? series.get(work.series_id) : undefined;
    needed.push({ edition, work, missing: missingBiblio(edition), series: inSeries ? { title: inSeries.title, order: work.series_order ?? null } : null });
  }
  const key = (t: BiblioTarget) => [t.work.title, t.edition.publisher, t.edition.volume_number.padStart(4, '0'), t.edition.id];
  needed.sort((a, b) => {
    const x = key(a);
    const y = key(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i].localeCompare(y[i], 'ko');
    return 0;
  });
  orphans.sort((a, b) => a.publisher.localeCompare(b.publisher, 'ko') || a.id.localeCompare(b.id));
  return { needed, orphans };
}

/**
 * 작품마다 제목으로 조회해 판본마다 고른다 (판본 id → 판정). 못 찾은 판본이 있고 시리즈에 들어 있으면 시리즈 제목으로도 찾는다.
 * 키가 없으면 남은 것 모두 no_key, 조회가 실패한 것은 failed.
 * @param search 제목·쪽 → 후보 (기본: 국립중앙도서관 50건씩)
 */
export async function findBiblio(
  targets: BiblioTarget[],
  search: BiblioSearch = (title, page) => searchBooks(title, { pageSize: BIBLIO_PAGE_SIZE, page }),
  onProgress?: (done: number, total: number) => void,
): Promise<Record<string, BiblioResult>> {
  const byWork = new Map<string, BiblioTarget[]>();
  for (const t of targets) byWork.set(t.work.id, [...(byWork.get(t.work.id) ?? []), t]);
  const cached = cachedSearch(search);
  const out: Record<string, BiblioResult> = {};
  let done = 0;
  for (const group of byWork.values()) {
    const { work, series } = group[0];
    const wants = group.map((t) => ({ id: t.edition.id, publisher: t.edition.publisher, volume: t.edition.volume_number }));
    Object.assign(out, await searchBiblio(work.title, series ?? null, wants, cached));
    done += group.length;
    onProgress?.(done, targets.length);
  }
  return out;
}

export interface BiblioFill {
  editionId: string;
  isbn: string;
  pageCount: number | null;
  cover: string;
}

/** 고른 서지를 판본에 넣는다: 비어 있는 칸만 채우고, 이미 있는 값은 바꾸지 않는다. 바뀐 판본 수. */
export function applyBiblioFills(draft: CatalogData, fills: BiblioFill[]): number {
  const byId = new Map(fills.map((f) => [f.editionId, f]));
  let n = 0;
  draft.editions = draft.editions.map((e) => {
    const f = byId.get(e.id);
    if (!f) return e;
    const next: DbEdition = {
      ...e,
      isbn: e.isbn || f.isbn,
      page_count: e.page_count > 0 ? e.page_count : f.pageCount ?? e.page_count,
      cover_url: e.cover_url || f.cover,
    };
    if (next.isbn === e.isbn && next.page_count === e.page_count && next.cover_url === e.cover_url) return e;
    n++;
    return next;
  });
  return n;
}
