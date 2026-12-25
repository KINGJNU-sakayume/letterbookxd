/**
 * 서지 찾기: 작품 제목으로 묻고, 못 찾은 판본이 있으면 시리즈 제목으로 한 번 더 찾는다.
 * 책 등록(lifehub/bookEntryApply)과 서지 보강(biblioFill)이 함께 쓴다. 고르기 규칙은 lifehub/bookEntry.chooseBiblio.
 */
import { chooseBiblio, type BiblioCandidate, type BiblioResult, type SeriesHint } from '../lifehub/bookEntry';
import { LookupKeyMissingError } from './bookLookup';
import { extractVolumeFromTitle } from './db';

export const BIBLIO_PAGE_SIZE = 50;
/** 시리즈 제목은 판본이 많아 여러 쪽을 본다 */
const SERIES_PAGES = 4;

export type BiblioSearch = (title: string, page: number) => Promise<BiblioCandidate[]>;

export interface BiblioWant { id: string; publisher: string; volume: string }

/** 같은 제목·쪽을 다시 묻지 않는다 (시리즈의 여러 작품이 시리즈 제목 조회를 나눠 씀). 실패도 기억한다. */
export function cachedSearch(search: BiblioSearch): BiblioSearch {
  const cache = new Map<string, Promise<BiblioCandidate[]>>();
  return (title, page) => {
    const key = `${page}:${title}`;
    let hit = cache.get(key);
    if (!hit) cache.set(key, (hit = search(title, page)));
    return hit;
  };
}

const volumeOf = (c: BiblioCandidate) => c.volume || extractVolumeFromTitle(c.title);

/** 한 작품의 판본들 (id → 판정). 키가 없으면 no_key, 조회가 실패해 못 찾은 것은 failed. 던지지 않는다. */
export async function searchBiblio(
  workTitle: string, series: SeriesHint | null, wants: BiblioWant[], search: BiblioSearch,
): Promise<Record<string, BiblioResult>> {
  const out: Record<string, BiblioResult> = {};
  const candidates: BiblioCandidate[] = [];
  const missing = () => wants.filter((w) => !out[w.id] || out[w.id].kind === 'none');
  const match = () => { for (const w of missing()) out[w.id] = chooseBiblio(w, workTitle, candidates, volumeOf, series); };
  try {
    candidates.push(...(await search(workTitle, 1)));
    match();
    const seen = new Set(candidates.map((c) => c.isbn || c.title));
    for (let page = 1; series && page <= SERIES_PAGES && missing().length; page++) {
      const found = await search(series.title, page);
      const fresh = found.filter((c) => !seen.has(c.isbn || c.title));
      // 빈 쪽이면 끝. 첫 쪽은 작품 제목 결과와 겹칠 수 있어 다음 쪽까지 본다.
      if (!found.length || (page > 1 && !fresh.length)) break;
      for (const c of fresh) seen.add(c.isbn || c.title);
      candidates.push(...fresh);
      match();
    }
  } catch (error) {
    const kind = error instanceof LookupKeyMissingError ? 'no_key' : 'failed';
    for (const w of missing()) out[w.id] = { kind };
  }
  return out;
}
