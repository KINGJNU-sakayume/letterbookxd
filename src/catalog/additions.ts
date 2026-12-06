import { canonicalJson, TOMBSTONE_KEEP_MS } from '../domain/sync/merge';
import { normalizeCatalog, type CatalogData, type DbAuthor, type DbEdition, type DbSeries, type DbWork } from './model';

// 카탈로그 추가분: 번들·편집본(기반) 위에 얹는 행 단위 층 (design/BOOK_ENTRY.md 1–2절).
// 저장소를 건드리지 않는 순수 함수만 둔다. 병합은 열쇠(kind:id)별 마지막 쓰기 우선이라 교환·결합·멱등이다.

export type AdditionKind = 'work' | 'edition' | 'series' | 'author';
export const ADDITION_KINDS: readonly AdditionKind[] = ['work', 'edition', 'series', 'author'];

/** 추가분 kind → 카탈로그 표 */
export const KIND_TABLE = { work: 'works', edition: 'editions', series: 'series', author: 'authors' } as const;
export type AdditionTable = (typeof KIND_TABLE)[AdditionKind];

export type AdditionSource = { type: 'life_hub'; proposalKey: string; hubId: string } | { type: 'admin' };
export type BiblioState = 'needed' | 'done' | 'skipped';

export interface AdditionMeta {
  source: AdditionSource;
  /** 판본만: 서지 보강 상태 */
  biblio?: BiblioState;
}

export type CatalogRow = DbWork | DbEdition | DbSeries | DbAuthor;

export interface AdditionRow {
  /** `${kind}:${id}` */
  key: string;
  kind: AdditionKind;
  id: string;
  /** catalog.json 행 그대로 (snake_case, id 포함) */
  row: CatalogRow;
  updatedAt: string;
  meta: AdditionMeta;
}

export interface AdditionTombstone {
  key: string;
  kind: AdditionKind;
  id: string;
  deletedAt: string;
  reason: 'deleted' | 'promoted';
  /** reason === 'promoted'일 때만: 지우기 직전의 행 */
  row?: CatalogRow;
}

export interface AdditionsState {
  rows: AdditionRow[];
  tombstones: AdditionTombstone[];
}

export interface AdditionsMergeResult extends AdditionsState {
  /** 검증을 통과하지 못해 버린 행·묘비 수 */
  dropped: number;
}

export const ADDITION_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const additionKey = (kind: AdditionKind, id: string) => `${kind}:${id}`;
export const emptyAdditions = (): AdditionsState => ({ rows: [], tombstones: [] });

/* ---------- 검증 ---------- */

const isTime = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isKind = (v: unknown): v is AdditionKind => typeof v === 'string' && (ADDITION_KINDS as readonly string[]).includes(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

type FieldRule =
  | { t: 'str'; max: number; required?: boolean }
  | { t: 'nstr'; max: number }
  | { t: 'nint'; min: number; max: number }
  | { t: 'int'; min: number; max: number }
  | { t: 'nlist'; max: number; each: number }
  | { t: 'id' }
  | { t: 'nid' }
  | { t: 'time'; optional?: boolean };

/**
 * kind별 허용 필드와 상한. 알 수 없는 필드는 떨군다(다른 기기에서 온 행이라 저장 전에 모양을 고정한다).
 * 상한은 번들의 실제 값보다 넉넉하게 잡았다(Life Hub 계약 ①의 상한과 같거나 크다).
 */
const RULES: Record<AdditionKind, Record<string, FieldRule>> = {
  work: {
    id: { t: 'id' },
    title: { t: 'str', max: 200, required: true },
    author: { t: 'str', max: 100, required: true },
    genre: { t: 'nstr', max: 200 },
    lists: { t: 'nlist', max: 20, each: 100 },
    description: { t: 'nstr', max: 5000 },
    ai_translation: { t: 'nstr', max: 20000 },
    original_excerpt: { t: 'nstr', max: 20000 },
    representative_cover_url: { t: 'nstr', max: 600 },
    representative_edition_id: { t: 'nid' },
    series_id: { t: 'nid' },
    series_order: { t: 'nint', min: 0, max: 1000 },
    published_year: { t: 'nint', min: -3000, max: 3000 },
    created_at: { t: 'time' },
  },
  edition: {
    id: { t: 'id' },
    work_id: { t: 'id' },
    publisher: { t: 'str', max: 100 },
    isbn: { t: 'str', max: 20 },
    excerpt: { t: 'nstr', max: 20000 },
    cover_url: { t: 'str', max: 600 },
    volume_number: { t: 'str', max: 20 },
    page_count: { t: 'int', min: 0, max: 20000 },
    created_at: { t: 'time' },
  },
  series: {
    id: { t: 'id' },
    title: { t: 'str', max: 200, required: true },
    author: { t: 'str', max: 100, required: true },
    genre: { t: 'nstr', max: 200 },
    description: { t: 'nstr', max: 5000 },
    cover_url: { t: 'nstr', max: 600 },
    created_at: { t: 'time' },
  },
  author: {
    id: { t: 'id' },
    name: { t: 'str', max: 100, required: true },
    birth_death: { t: 'nstr', max: 100 },
    country: { t: 'nstr', max: 100 },
    awards: { t: 'nlist', max: 50, each: 200 },
    bio: { t: 'nstr', max: 5000 },
    photo_url: { t: 'nstr', max: 600 },
    created_at: { t: 'time', optional: true },
  },
};

/** 행 하나를 kind 규칙으로 검사하고 허용 필드만 남긴 사본을 돌려준다. 문제가 있으면 null. */
export function pickCatalogRow(kind: AdditionKind, v: unknown): CatalogRow | null {
  if (!isObj(v)) return null;
  const out: Record<string, unknown> = {};
  for (const [field, rule] of Object.entries(RULES[kind])) {
    const x = v[field];
    switch (rule.t) {
      case 'id':
        if (typeof x !== 'string' || !ADDITION_ID.test(x)) return null;
        out[field] = x;
        break;
      case 'nid':
        if (x === undefined) break;
        if (x !== null && (typeof x !== 'string' || !ADDITION_ID.test(x))) return null;
        out[field] = x;
        break;
      case 'str':
        if (typeof x !== 'string' || x.length > rule.max || (rule.required && !x.trim())) return null;
        out[field] = x;
        break;
      case 'nstr':
        if (x === undefined) break;
        if (x !== null && (typeof x !== 'string' || x.length > rule.max)) return null;
        out[field] = x;
        break;
      case 'int':
        if (!Number.isInteger(x) || (x as number) < rule.min || (x as number) > rule.max) return null;
        out[field] = x;
        break;
      case 'nint':
        if (x === undefined) break;
        if (x !== null && (!Number.isInteger(x) || (x as number) < rule.min || (x as number) > rule.max)) return null;
        out[field] = x;
        break;
      case 'nlist':
        if (x === undefined) break;
        if (x !== null && (!Array.isArray(x) || x.length > rule.max || x.some((s) => typeof s !== 'string' || s.length > rule.each))) return null;
        out[field] = x === null ? null : [...(x as string[])];
        break;
      case 'time':
        if (x === undefined && rule.optional) break;
        if (!isTime(x)) return null;
        out[field] = x;
        break;
    }
  }
  return out as unknown as CatalogRow;
}

function pickMeta(kind: AdditionKind, v: unknown): AdditionMeta | null {
  if (!isObj(v) || !isObj(v.source)) return null;
  const s = v.source;
  let source: AdditionSource;
  if (s.type === 'admin') source = { type: 'admin' };
  else if (
    s.type === 'life_hub' && typeof s.proposalKey === 'string' && s.proposalKey.length <= 140 && s.proposalKey.length > 0 &&
    typeof s.hubId === 'string' && ADDITION_ID.test(s.hubId)
  ) source = { type: 'life_hub', proposalKey: s.proposalKey, hubId: s.hubId };
  else return null;
  const meta: AdditionMeta = { source };
  if (kind === 'edition' && v.biblio !== undefined) {
    if (v.biblio !== 'needed' && v.biblio !== 'done' && v.biblio !== 'skipped') return null;
    meta.biblio = v.biblio;
  }
  return meta;
}

/** 추가분 행 검사. 통과하면 알 수 없는 필드를 떨군 사본, 아니면 null. */
export function validateAdditionRow(v: unknown): AdditionRow | null {
  if (!isObj(v) || !isKind(v.kind) || typeof v.id !== 'string' || !ADDITION_ID.test(v.id)) return null;
  if (v.key !== additionKey(v.kind, v.id) || !isTime(v.updatedAt)) return null;
  const row = pickCatalogRow(v.kind, v.row);
  if (!row || row.id !== v.id) return null;
  const meta = pickMeta(v.kind, v.meta);
  if (!meta) return null;
  return { key: v.key, kind: v.kind, id: v.id, row, updatedAt: v.updatedAt, meta };
}

export function validateAdditionTombstone(v: unknown): AdditionTombstone | null {
  if (!isObj(v) || !isKind(v.kind) || typeof v.id !== 'string' || !ADDITION_ID.test(v.id)) return null;
  if (v.key !== additionKey(v.kind, v.id) || !isTime(v.deletedAt)) return null;
  if (v.reason !== 'deleted' && v.reason !== 'promoted') return null;
  const t: AdditionTombstone = { key: v.key, kind: v.kind, id: v.id, deletedAt: v.deletedAt, reason: v.reason };
  if (v.reason === 'promoted' && v.row !== undefined && v.row !== null) {
    const row = pickCatalogRow(v.kind, v.row);
    if (!row || row.id !== v.id) return null;
    t.row = row;
  }
  return t;
}

/* ---------- 병합 ---------- */

type Event =
  | { type: 'row'; time: number; canon: string; row: AdditionRow }
  | { type: 'tombstone'; time: number; canon: string; tombstone: AdditionTombstone };

/** a가 b를 이기면 양수: 늦은 시각 → 같으면 행 > 묘비 → 같으면 정규 JSON이 큰 쪽 */
function compareEvents(a: Event, b: Event): number {
  if (a.time !== b.time) return a.time - b.time;
  if (a.type !== b.type) return a.type === 'row' ? 1 : -1;
  return a.canon === b.canon ? 0 : a.canon > b.canon ? 1 : -1;
}

const byKey = <T extends { key: string }>(a: T, b: T) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/**
 * 여러 상태(로컬·서버·백업 파일)를 하나로 합친다. 열쇠마다 모든 이벤트 중 가장 큰 것 하나가 남는다.
 * 지금 시각에 의존하지 않는다(묘비 보관 기간은 pruneAdditionTombstones가 쓰기 직전에만).
 */
export function mergeAdditions(...states: Array<{ rows?: unknown[]; tombstones?: unknown[] }>): AdditionsMergeResult {
  let dropped = 0;
  const best = new Map<string, Event>();
  const offer = (e: Event, key: string) => {
    const prev = best.get(key);
    if (!prev || compareEvents(e, prev) > 0) best.set(key, e);
  };
  for (const s of states) {
    for (const raw of s.rows ?? []) {
      const row = validateAdditionRow(raw);
      if (!row) { dropped++; continue; }
      offer({ type: 'row', time: Date.parse(row.updatedAt), canon: canonicalJson(row), row }, row.key);
    }
    for (const raw of s.tombstones ?? []) {
      const tombstone = validateAdditionTombstone(raw);
      if (!tombstone) { dropped++; continue; }
      offer({ type: 'tombstone', time: Date.parse(tombstone.deletedAt), canon: canonicalJson(tombstone), tombstone }, tombstone.key);
    }
  }
  const rows: AdditionRow[] = [];
  const tombstones: AdditionTombstone[] = [];
  for (const e of best.values()) {
    if (e.type === 'row') rows.push(e.row);
    else tombstones.push(e.tombstone);
  }
  return { rows: rows.sort(byKey), tombstones: tombstones.sort(byKey), dropped };
}

/** 두 상태가 같은 내용인지 (순서 무관) */
export function sameAdditions(a: AdditionsState, b: AdditionsState): boolean {
  const ma = mergeAdditions(a);
  const mb = mergeAdditions(b);
  return canonicalJson({ r: ma.rows, t: ma.tombstones }) === canonicalJson({ r: mb.rows, t: mb.tombstones });
}

/** 보관 기간(180일, 기록 묘비와 같음)이 지난 묘비를 뺀다. 쓰기(업로드) 직전에만 부른다. */
export function pruneAdditionTombstones(tombstones: AdditionTombstone[], nowMs: number): AdditionTombstone[] {
  return tombstones.filter((t) => nowMs - Date.parse(t.deletedAt) <= TOMBSTONE_KEEP_MS);
}

/* ---------- 합성 ---------- */

/**
 * 유효 카탈로그 = 기반 + 추가분.
 * 1) 기반의 모든 행. 2) 살아 있는 추가분 행 — 기반에 같은 kind·id가 있으면 넣지 않는다(승격된 행, 기반이 이김).
 * 3) 'promoted' 묘비의 행 — 기반에 그 id가 없을 때만(오래된 편집본 기기에서 승격된 책이 사라지지 않게).
 * 4) 저자는 이름이 겹치면 하나만: 기반 > 늦은 추가분 > 작은 id. 5) 작품이 없는 판본도 그대로 둔다.
 */
export function composeCatalog(base: CatalogData, additions: AdditionsState): CatalogData {
  const out: CatalogData = {
    version: 1,
    works: [...base.works],
    editions: [...base.editions],
    series: [...base.series],
    authors: [...base.authors],
    flowcharts: [...base.flowcharts],
  };
  const taken: Record<AdditionTable, Set<string>> = {
    works: new Set(base.works.map((r) => r.id)),
    editions: new Set(base.editions.map((r) => r.id)),
    series: new Set(base.series.map((r) => r.id)),
    authors: new Set(base.authors.map((r) => r.id)),
  };
  // 저자 후보는 이름 중복을 가려야 하므로 따로 모은다
  const authorCandidates: Array<{ row: DbAuthor; at: string }> = [];
  const add = (kind: AdditionKind, row: CatalogRow, at: string) => {
    const table = KIND_TABLE[kind];
    if (taken[table].has(row.id)) return;
    taken[table].add(row.id);
    if (kind === 'author') authorCandidates.push({ row: row as DbAuthor, at });
    else (out[table] as CatalogRow[]).push(row);
  };
  for (const r of [...additions.rows].sort(byKey)) add(r.kind, r.row, r.updatedAt);
  for (const t of [...additions.tombstones].sort(byKey)) if (t.reason === 'promoted' && t.row) add(t.kind, t.row, t.deletedAt);

  const names = new Set(base.authors.map((a) => a.name));
  authorCandidates.sort((a, b) => (a.at !== b.at ? (a.at > b.at ? -1 : 1) : a.row.id < b.row.id ? -1 : 1));
  for (const { row } of authorCandidates) {
    if (names.has(row.name)) continue;
    names.add(row.name);
    out.authors.push(row);
  }
  return normalizeCatalog(out);
}

/* ---------- 서지 상태 ---------- */

/** ISBN·쪽수·표지가 모두 있으면 서지 완료 */
export const biblioComplete = (e: Pick<DbEdition, 'isbn' | 'page_count' | 'cover_url'>) =>
  !!e.isbn && e.page_count > 0 && !!e.cover_url;

/** 판본 행이 바뀐 뒤의 서지 상태: 다 채워지면 done, 아니면 이전 값('done'이었으면 needed로) */
export function nextBiblio(prev: BiblioState | undefined, e: Pick<DbEdition, 'isbn' | 'page_count' | 'cover_url'>): BiblioState {
  if (biblioComplete(e)) return 'done';
  if (prev === 'skipped') return 'skipped';
  return 'needed';
}

/** 살아 있는 추가분 중 화면에 보이는 것(기반에 가려지지 않은 것)의 개수 */
export function countAdditions(base: CatalogData, additions: AdditionsState) {
  const baseIds = {
    work: new Set(base.works.map((r) => r.id)),
    edition: new Set(base.editions.map((r) => r.id)),
    series: new Set(base.series.map((r) => r.id)),
    author: new Set(base.authors.map((r) => r.id)),
  };
  const live = additions.rows.filter((r) => !baseIds[r.kind].has(r.id));
  return {
    works: live.filter((r) => r.kind === 'work').length,
    editions: live.filter((r) => r.kind === 'edition').length,
    biblioNeeded: live.filter((r) => r.kind === 'edition' && r.meta.biblio === 'needed').length,
  };
}

/* ---------- 관리 화면 쓰기 나누기 ---------- */

export interface AdditionPut {
  kind: AdditionKind;
  id: string;
  row: CatalogRow;
  meta: AdditionMeta;
}

export interface RoutedChange {
  /** 기반(편집본)에 쓸 카탈로그 */
  base: CatalogData;
  /** 추가분에 넣거나 고칠 행 (도장은 저장할 때 찍는다) */
  puts: AdditionPut[];
  /** 추가분에서 지울 행 (묘비 reason 'deleted') */
  deletes: Array<{ kind: AdditionKind; id: string }>;
}

/**
 * 관리 화면이 유효 카탈로그 사본을 고친 결과(next)를 id 기준으로 나눈다 (design 7.1).
 * - 기반에 있는 id → 기반(편집본). 지금과 같다.
 * - 화면에 보이던 추가분 id → 바뀌었으면 추가분 행 갱신(meta 유지, 판본은 서지 상태 다시 계산), 사라졌으면 추가분 묘비.
 * - 새 id → 기반. 단 판본의 work_id가 추가분 작품이면 추가분(출처 admin).
 * 편집본에는 추가분 행이 복사되지 않는다.
 */
export function routeCatalogChange(base: CatalogData, additions: AdditionsState, next: CatalogData): RoutedChange {
  const visible = composeCatalog(base, additions);
  const live = new Map(additions.rows.map((r) => [r.key, r]));
  const promoted = new Map(additions.tombstones.filter((t) => t.reason === 'promoted' && t.row).map((t) => [t.key, t]));
  const out: RoutedChange = {
    base: { version: 1, works: [], editions: [], series: [], authors: [], flowcharts: next.flowcharts },
    puts: [],
    deletes: [],
  };
  const additionWorkIds = new Set<string>();

  // 작품을 먼저 나눠야 판본이 추가분 작품에 붙는지 안다
  for (const kind of ['work', 'series', 'author', 'edition'] as const) {
    const table = KIND_TABLE[kind];
    const baseIds = new Set((base[table] as CatalogRow[]).map((r) => r.id));
    const visibleIds = new Set((visible[table] as CatalogRow[]).map((r) => r.id));
    const nextRows = next[table] as CatalogRow[];
    const nextIds = new Set(nextRows.map((r) => r.id));

    for (const row of nextRows) {
      const key = additionKey(kind, row.id);
      const own = live.get(key);
      if (baseIds.has(row.id)) {
        (out.base[table] as CatalogRow[]).push(row);
      } else if (own && visibleIds.has(row.id)) {
        if (kind === 'work') additionWorkIds.add(row.id);
        const picked = pickCatalogRow(kind, row);
        if (!picked) throw new Error('추가분 행의 형식이 맞지 않아 저장하지 않았습니다.');
        if (canonicalJson(picked) === canonicalJson(own.row)) continue;
        const meta: AdditionMeta = { source: own.meta.source };
        if (kind === 'edition') meta.biblio = nextBiblio(own.meta.biblio, picked as DbEdition);
        out.puts.push({ kind, id: row.id, row: picked, meta });
      } else if (kind === 'edition' && !promoted.has(key) && additionWorkIds.has((row as DbEdition).work_id)) {
        const picked = pickCatalogRow(kind, row);
        if (!picked) throw new Error('판본의 형식이 맞지 않아 저장하지 않았습니다.');
        out.puts.push({ kind, id: row.id, row: picked, meta: { source: { type: 'admin' }, biblio: nextBiblio(undefined, picked as DbEdition) } });
      } else {
        (out.base[table] as CatalogRow[]).push(row);
      }
    }
    for (const id of visibleIds) {
      if (nextIds.has(id) || baseIds.has(id)) continue;
      const key = additionKey(kind, id);
      if (live.has(key) || promoted.has(key)) out.deletes.push({ kind, id });
    }
  }
  out.base = normalizeCatalog(out.base);
  return out;
}

/* ---------- 중복 의심 ---------- */

/** 제목·이름 비교용 정규화 (lifehub/resolve.normalizeTitle, Hub normBook과 같은 식) */
export const normBook = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export interface DuplicateSuspects {
  /** (정규화 제목, 정규화 지은이)가 같은 작품 묶음 */
  works: Array<{ title: string; author: string; ids: string[] }>;
  /** 같은 ISBN의 판본 묶음 (빈 ISBN 제외) */
  editions: Array<{ isbn: string; ids: string[] }>;
}

/** 유효 카탈로그에서 같은 책일지 모르는 행들. 고치는 것은 소유자(자동으로 합치지 않는다). */
export function findDuplicateSuspects(catalog: CatalogData): DuplicateSuspects {
  const works = new Map<string, { title: string; author: string; ids: string[] }>();
  for (const w of catalog.works) {
    const k = `${normBook(w.title)}\u0000${normBook(w.author)}`;
    const g = works.get(k) ?? { title: w.title, author: w.author, ids: [] };
    g.ids.push(w.id);
    works.set(k, g);
  }
  const editions = new Map<string, string[]>();
  for (const e of catalog.editions) {
    const isbn = (e.isbn ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();
    if (!isbn) continue;
    editions.set(isbn, [...(editions.get(isbn) ?? []), e.id]);
  }
  return {
    works: [...works.values()].filter((g) => g.ids.length > 1),
    editions: [...editions.entries()].filter(([, ids]) => ids.length > 1).map(([isbn, ids]) => ({ isbn, ids })),
  };
}
