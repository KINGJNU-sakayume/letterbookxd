/**
 * 책 등록(book_entry) 계획 — 순수 함수 (design/BOOK_ENTRY.md 4.2–4.5).
 *
 * 재사용 먼저: 유효 카탈로그에 같은 작품·시리즈·저자·판본이 있으면 그것을 쓰고, 없을 때만 결정적 id로 새로 만든다.
 * 하나로 정해지지 않으면(같은 제목 작품이 둘, 비슷한 제목, 서지 후보 여럿) 소유자에게 묻고, 자동 적용하지 않는다.
 * 재사용한 기반 행은 고치지 않는다.
 */
import type { CatalogData, DbAuthor, DbEdition, DbSeries, DbWork } from '../catalog/model';
import type { AdditionPut, AdditionSource } from '../catalog/additions';
import { nextBiblio } from '../catalog/additions';
import type { BookEntryProposal } from './remote';
import { normalizeTitle } from './resolve';
import { editionRole, normAuthor } from './uuid5';

export interface BookEntryIds {
  work: string;
  series: string;
  author: string;
  /** 판본 역할(editionRole) → id */
  editions: Record<string, string>;
}

/** 검토 화면에서 소유자가 고른 것 */
export interface PlanPicks {
  /** 붙일 기존 작품 id, 또는 'new' */
  workId?: string;
  /** 쓸 기존 시리즈 id, 또는 'new' */
  seriesId?: string;
}

export type WorkPlan =
  | { kind: 'reuse'; row: DbWork; applied: boolean }
  | { kind: 'create'; row: DbWork }
  | { kind: 'choose'; options: DbWork[]; create: DbWork };

export type SeriesPlan =
  /** 재사용한 작품의 시리즈를 그대로 둔다 (없으면 row null). 제안의 시리즈는 쓰지 않는다. */
  | { kind: 'keep'; row: DbSeries | null }
  | { kind: 'reuse'; row: DbSeries }
  | { kind: 'create'; row: DbSeries }
  | { kind: 'choose'; options: DbSeries[]; create: DbSeries };

export type AuthorPlan = { kind: 'reuse'; row: DbAuthor } | { kind: 'create'; row: DbAuthor };

export interface EditionPlan {
  role: string;
  /** 저장할 출판사 문자열 (작품에 정규화가 같은 출판사가 있으면 그 문자열) */
  publisher: string;
  volume: string;
  action: { kind: 'reuse'; row: DbEdition } | { kind: 'create'; row: DbEdition };
}

export type Blocker = 'work_choice' | 'series_choice' | 'similar_title' | 'id_conflict' | 'isbn_exists';

export interface BookEntryPlan {
  work: WorkPlan;
  series: SeriesPlan | null;
  author: AuthorPlan | null;
  editions: EditionPlan[];
  /** 새로 만들 때 붙일 수도 있는 비슷한 제목의 작품 (같은 제목·지은이는 아님) */
  similar: DbWork[];
  blockers: Blocker[];
  /** 작품도 판본도 모두 이미 있다: 만들 것 없이 영수증만 */
  nothingToCreate: boolean;
}

const authorMatches = (a: string, b: string) => {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  return x.length > 0 && y.length > 0 && (x.includes(y) || y.includes(x));
};
const sameVolume = (a: string, b: string) => normalizeTitle(a) === normalizeTitle(b);
const isOne = (v: string) => v === '' || normalizeTitle(v) === '1';

export function planBookEntry(p: BookEntryProposal, catalog: Pick<CatalogData, 'works' | 'editions' | 'series' | 'authors'>, ids: BookEntryIds, pick: PlanPicks = {}): BookEntryPlan {
  const blockers = new Set<Blocker>();
  const title = normalizeTitle(p.work.title);

  // --- 작품 ---
  const applied = catalog.works.find((w) => w.id === ids.work);
  const same = catalog.works.filter((w) => w.id !== ids.work && normalizeTitle(w.title) === title && authorMatches(w.author, p.work.author));
  const similar = applied || same.length ? [] : catalog.works
    .filter((w) => {
      const t = normalizeTitle(w.title);
      return t === title || (title.length >= 2 && t.length >= 2 && (t.includes(title) || title.includes(t)));
    })
    .slice(0, 8);
  const picked = pick.workId && pick.workId !== 'new' ? catalog.works.find((w) => w.id === pick.workId) : undefined;

  let work: WorkPlan;
  const newWork = (seriesId: string | null): DbWork => ({
    id: ids.work, title: p.work.title, author: p.work.author, genre: p.work.genre, lists: null, description: p.work.description,
    ai_translation: null, original_excerpt: '', representative_cover_url: null, representative_edition_id: null,
    series_id: seriesId, series_order: seriesId ? p.series?.order ?? null : null, published_year: p.work.publishedYear, created_at: p.createdAt,
  });
  if (applied) work = { kind: 'reuse', row: applied, applied: true };
  else if (picked) work = { kind: 'reuse', row: picked, applied: false };
  else if (same.length === 1 && pick.workId !== 'new') work = { kind: 'reuse', row: same[0], applied: false };
  else if (same.length > 1 && pick.workId !== 'new') {
    work = { kind: 'choose', options: same, create: newWork(null) };
    blockers.add('work_choice');
  } else {
    work = { kind: 'create', row: newWork(null) };
    if (similar.length && pick.workId !== 'new') blockers.add('similar_title');
  }

  // --- 시리즈 (새 작품일 때만; 재사용한 작품은 고치지 않는다) ---
  let series: SeriesPlan | null = null;
  if (work.kind === 'reuse') {
    const seriesId = work.row.series_id;
    series = { kind: 'keep', row: catalog.series.find((x) => x.id === seriesId) ?? null };
  } else if (p.series) {
    const s = p.series;
    const create: DbSeries = { id: ids.series, title: s.title, author: p.work.author, genre: s.genre, description: s.description, cover_url: null, created_at: p.createdAt };
    const existing = catalog.series.find((x) => x.id === ids.series);
    const matches = catalog.series.filter((x) => x.id !== ids.series && normalizeTitle(x.title) === normalizeTitle(s.title) && authorMatches(x.author, p.work.author));
    const pickedSeries = pick.seriesId && pick.seriesId !== 'new' ? catalog.series.find((x) => x.id === pick.seriesId) : undefined;
    if (existing) series = { kind: 'reuse', row: existing };
    else if (pickedSeries) series = { kind: 'reuse', row: pickedSeries };
    else if (matches.length === 1 && pick.seriesId !== 'new') series = { kind: 'reuse', row: matches[0] };
    else if (matches.length > 1 && pick.seriesId !== 'new') {
      series = { kind: 'choose', options: matches, create };
      blockers.add('series_choice');
    } else series = { kind: 'create', row: create };
  }
  if (work.kind !== 'reuse') {
    const seriesId = series && (series.kind === 'reuse' || series.kind === 'create') ? series.row.id : null;
    const row = newWork(seriesId);
    work = work.kind === 'choose' ? { ...work, create: row } : { kind: 'create', row };
  }

  // --- 저자 (새 작품일 때만) ---
  let author: AuthorPlan | null = null;
  if (work.kind !== 'reuse') {
    const name = p.work.author;
    const found = catalog.authors.find((a) => a.name === name) ?? catalog.authors.find((a) => a.id === ids.author || normAuthor(a.name) === normAuthor(name));
    if (found) author = { kind: 'reuse', row: found };
    else if (p.authorInfo) {
      const a = p.authorInfo;
      author = { kind: 'create', row: { id: ids.author, name, birth_death: a.birthDeath, country: a.country, awards: null, bio: a.bio, photo_url: null, created_at: p.createdAt } };
    }
  }

  // --- 판본 ---
  const targetId = work.kind === 'reuse' ? work.row.id : ids.work;
  const existingEditions = catalog.editions.filter((e) => e.work_id === targetId);
  const editions: EditionPlan[] = p.editions.map((e) => {
    const role = editionRole(e.publisher, e.volume);
    const id = ids.editions[role];
    const volume = e.volume ?? '';
    const already = catalog.editions.find((x) => x.id === id);
    const sameSet = existingEditions.filter((x) => normalizeTitle(x.publisher) === normalizeTitle(e.publisher));
    const publisher = sameSet[0]?.publisher ?? e.publisher;
    const match = already ?? sameSet.find((x) => sameVolume(x.volume_number, volume)) ??
      (sameSet.length === 1 && isOne(sameSet[0].volume_number) && isOne(volume) ? sameSet[0] : undefined);
    if (match) return { role, publisher: match.publisher, volume: match.volume_number, action: { kind: 'reuse', row: match } };
    return {
      role, publisher, volume,
      action: { kind: 'create', row: { id, work_id: targetId, publisher, isbn: '', excerpt: null, cover_url: '', volume_number: volume, page_count: 0, created_at: p.createdAt } },
    };
  });

  // --- 내부 id 충돌: 새로 만들 id가 다른 표에 이미 있다 ---
  const taken = new Set([...catalog.works, ...catalog.editions, ...catalog.series, ...catalog.authors].map((r) => r.id));
  const created = [
    work.kind !== 'reuse' ? ids.work : null,
    series?.kind === 'create' ? series.row.id : null,
    author?.kind === 'create' ? author.row.id : null,
    ...editions.filter((e) => e.action.kind === 'create').map((e) => e.action.row.id),
  ].filter((x): x is string => !!x);
  if (created.some((id) => taken.has(id)) || new Set(created).size !== created.length) blockers.add('id_conflict');

  return {
    work, series, author, editions, similar, blockers: [...blockers],
    nothingToCreate: work.kind === 'reuse' && editions.every((e) => e.action.kind === 'reuse'),
  };
}

/* ---------- 서지 (4.4) ---------- */

/** 국립중앙도서관 후보 (services/bookLookup.BookCandidate와 같은 모양) */
export interface BiblioCandidate { isbn: string; title: string; publisher: string; cover: string; pageCount: number | null; volume: string }

export type BiblioResult =
  | { kind: 'auto'; pick: BiblioCandidate }
  | { kind: 'choose'; options: BiblioCandidate[] }
  | { kind: 'none' }
  | { kind: 'no_key' }
  | { kind: 'failed' };

/** 작품이 속한 시리즈 (제목과 이 작품의 순서) */
export interface SeriesHint { title: string; order: number | null }

const isSetTitle = (title: string) => /세트|\d\s*[~∼～]\s*\d/.test(title);

/** 「시리즈 제목 3: 편 제목 1」에서 시리즈 제목 바로 뒤의 숫자(3). 없으면 ''. */
export function volumeAfterSeries(title: string, seriesTitle: string): string {
  const letters = [...normalizeTitle(seriesTitle)];
  if (!letters.length) return '';
  const gap = '[^\\p{L}\\p{N}]*';
  const m = title.normalize('NFKC').toLowerCase().match(new RegExp(`${letters.join(gap)}${gap}(?:제\\s*)?(\\d+)`, 'u'));
  return m ? String(Number(m[1])) : '';
}

/**
 * 한 판본의 후보 고르기: 출판사(정규화 포함 관계)가 맞는 것 중에서 차례로
 * 1. 권 · 제목(후보 제목이 작품 제목을 포함)이 모두 맞는 것.
 * 2. 시리즈: 제목은 맞고 권이 시리즈 제목 뒤 숫자인 것 (「시리즈 3: 둘째 편 1」 = 3권). 그 숫자가 작품의 시리즈 순서와
 *    같으면 권이 아니라 편 번호일 수 있어 자동으로 고르지 않는다.
 * 3. 시리즈: 작품 제목은 없고 시리즈 제목과 권만 맞는 것. 어느 편인지 확인할 수 없어 늘 소유자가 고른다.
 * @param volumeOf 후보 권 (`c.volume || 제목에서 뽑은 권`)
 */
export function chooseBiblio(
  edition: { publisher: string; volume: string }, workTitle: string, candidates: BiblioCandidate[], volumeOf: (c: BiblioCandidate) => string,
  series?: SeriesHint | null,
): BiblioResult {
  const pub = normalizeTitle(edition.publisher);
  const title = normalizeTitle(workTitle);
  const seen = new Set<string>();
  const list = candidates.filter((c) => {
    const cp = normalizeTitle(c.publisher);
    if (!cp || !pub || !(cp.includes(pub) || pub.includes(cp))) return false;
    const key = c.isbn || c.title;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const volumeFits = (v: string) => sameVolume(v, edition.volume) || (isOne(v) && isOne(edition.volume));
  const hasTitle = (c: BiblioCandidate) => normalizeTitle(c.title).includes(title);
  const result = (hits: BiblioCandidate[], auto: boolean): BiblioResult | null => {
    if (!hits.length) return null;
    return auto && hits.length === 1 ? { kind: 'auto', pick: hits[0] } : { kind: 'choose', options: hits };
  };

  const exact = result(list.filter((c) => hasTitle(c) && volumeFits(volumeOf(c))), true);
  if (exact) return exact;
  const seriesTitle = normalizeTitle(series?.title ?? '');
  if (!series || !seriesTitle || !edition.volume) return { kind: 'none' };

  const inSeries = list.filter((c) => normalizeTitle(c.title).includes(seriesTitle) && !isSetTitle(c.title));
  const numbered = inSeries.filter((c) => hasTitle(c) && sameVolume(volumeAfterSeries(c.title, series.title), edition.volume));
  const maybeOrder = series.order === null || sameVolume(String(series.order), edition.volume);
  return result(numbered, !maybeOrder)
    ?? result(inSeries.filter((c) => !hasTitle(c) && sameVolume(volumeAfterSeries(c.title, series.title) || volumeOf(c), edition.volume)), false)
    ?? { kind: 'none' };
}

/** 서지 고른 결과를 판본 행에 넣는다 (표지는 따로 받은 것이 있으면 그것) */
export function withBiblio(row: DbEdition, pick: BiblioCandidate | null, cover: string | null): DbEdition {
  if (!pick) return row;
  return { ...row, isbn: pick.isbn || row.isbn, page_count: pick.pageCount ?? row.page_count, cover_url: cover || pick.cover || row.cover_url };
}

/** ISBN이 유효 카탈로그의 다른 판본에 이미 있으면 그 판본 */
export function isbnOwner(isbn: string, catalog: Pick<CatalogData, 'editions'>, ownIds: Set<string>): DbEdition | null {
  const digits = isbn.replace(/[^0-9X]/gi, '');
  if (!digits) return null;
  return catalog.editions.find((e) => !ownIds.has(e.id) && e.isbn.replace(/[^0-9X]/gi, '') === digits) ?? null;
}

/* ---------- 쓸 행 ---------- */

/**
 * 계획을 추가분 행으로. 재사용 행은 쓰지 않는다. 판본은 서지 상태(다 채워지면 done, 아니면 needed)를 붙인다.
 * @param editionRows 서지를 채운 판본 행 (역할 → 행). 없으면 계획의 빈 행.
 */
export function bookEntryPuts(p: BookEntryProposal, plan: BookEntryPlan, editionRows: Record<string, DbEdition> = {}): AdditionPut[] {
  const source: AdditionSource = { type: 'life_hub', proposalKey: p.key, hubId: p.hubId };
  const puts: AdditionPut[] = [];
  if (plan.work.kind === 'create') puts.push({ kind: 'work', id: plan.work.row.id, row: plan.work.row, meta: { source } });
  if (plan.series?.kind === 'create') puts.push({ kind: 'series', id: plan.series.row.id, row: plan.series.row, meta: { source } });
  if (plan.author?.kind === 'create') puts.push({ kind: 'author', id: plan.author.row.id, row: plan.author.row, meta: { source } });
  for (const e of plan.editions) {
    if (e.action.kind !== 'create') continue;
    const row = editionRows[e.role] ?? e.action.row;
    puts.push({ kind: 'edition', id: row.id, row, meta: { source, biblio: nextBiblio(undefined, row) } });
  }
  return puts;
}

/** 작품 id (영수증의 entity_id): 새로 만든 작품이거나 재사용한 작품 */
export const planWorkId = (plan: BookEntryPlan): string | null => (plan.work.kind === 'choose' ? null : plan.work.row.id);

/* ---------- 자동 적용 (4.5) ---------- */

export interface AutoContext {
  /** 설정 「Claude에서 승인된 항목 자동 반영」 */
  autoApply: boolean;
  /** 이번 패스의 책 목록 pull이 성공했거나, 이 기기가 책 목록을 동기화하지 않는다 */
  catalogFresh: boolean;
  /** 이 기기에 국립중앙도서관 인증키가 있다 */
  hasLookupKey: boolean;
}

/**
 * 자동 적용을 막는 이유(한 줄 문구). 비었을 때만 소유자에게 묻지 않고 등록한다.
 * @param biblio 새로 만드는 판본 역할 → 서지 판정 (조회 전이면 비움)
 */
export function autoApplyReasons(p: BookEntryProposal, plan: BookEntryPlan, ctx: AutoContext, biblio: Record<string, BiblioResult> = {}): string[] {
  const out: string[] = [];
  if (p.status !== 'approved') out.push('Claude 카드에서 아직 승인하지 않았어요');
  if (p.needsAppReview) out.push('Life Hub가 책장에서 확인하라고 했어요');
  if (!ctx.autoApply) out.push('자동 반영이 꺼져 있어요');
  if (!ctx.catalogFresh) out.push('다른 기기의 책 목록을 아직 받지 못했어요');
  if (plan.blockers.includes('work_choice')) out.push(`같은 제목의 책이 ${plan.work.kind === 'choose' ? plan.work.options.length : 2}권 있어요`);
  if (plan.blockers.includes('similar_title')) out.push('비슷한 제목의 책이 있어요');
  if (plan.blockers.includes('series_choice')) out.push('같은 이름의 시리즈가 여러 개 있어요');
  if (plan.blockers.includes('id_conflict')) out.push('내부 id 충돌');
  if (plan.blockers.includes('isbn_exists')) out.push('같은 ISBN의 판본이 이미 있어요');
  const created = plan.editions.filter((e) => e.action.kind === 'create');
  if (created.length && !ctx.hasLookupKey) out.push('이 기기에 국립중앙도서관 인증키가 없어요');
  else if (created.some((e) => biblio[e.role]?.kind === 'choose')) out.push('국립중앙도서관 결과가 여러 개예요');
  else if (created.some((e) => biblio[e.role]?.kind === 'none')) out.push('국립중앙도서관에서 찾지 못한 판본이 있어요');
  else if (created.some((e) => biblio[e.role]?.kind === 'failed' || biblio[e.role]?.kind === 'no_key')) out.push('국립중앙도서관에 연결하지 못했어요');
  else if (created.some((e) => !biblio[e.role])) out.push('서지 정보를 아직 찾지 않았어요');
  return out;
}

/** 한 줄 설명: 제목 · 지은이 · 판본 N개 (출판사 권들). 모두 일반 텍스트. */
export function describeBookEntry(p: BookEntryProposal): string {
  const byPublisher = new Map<string, string[]>();
  for (const e of p.editions) byPublisher.set(e.publisher, [...(byPublisher.get(e.publisher) ?? []), ...(e.volume ? [e.volume] : [])]);
  const editions = [...byPublisher].map(([pub, vols]) => (vols.length ? `${pub} ${vols.join('·')}권` : pub)).join(', ');
  return [p.work.title, p.work.author, `판본 ${p.editions.length}개 (${editions})`].join(' · ');
}
