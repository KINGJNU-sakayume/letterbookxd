import { getDb, type LetterbookDb } from '../storage/db';
import { nextStamp } from '../storage/clock';
import {
  hashCatalog,
  normalizeCatalog,
  type CatalogData,
  type CatalogOverride,
} from '../catalog/model';
import {
  additionKey,
  composeCatalog,
  countAdditions,
  emptyAdditions,
  KIND_TABLE,
  mergeAdditions,
  pruneAdditionTombstones,
  routeCatalogChange,
  validateAdditionRow,
  validateAdditionTombstone,
  type AdditionKind,
  type AdditionPut,
  type AdditionRow,
  type AdditionTombstone,
  type AdditionsState,
  type BiblioState,
  type CatalogRow,
} from '../catalog/additions';
import { notifyAdditionsChanged } from '../domain/sync/changeSignal';
import { findStaleAdditionRemovals } from '../domain/sync/staleReview';

/**
 * 카탈로그 = 기반 + 추가분
 *   기반   = repo에 번들된 src/data/catalog.json, 또는 이 기기에서 고친 편집본(IndexedDB, 통째로 덮어씀, 기기 밖으로 나가지 않음)
 *   추가분 = 행 단위 층(IndexedDB additions). Life Hub 책 등록과 추가분 작품의 판본. 기기 간 동기화된다(design/BOOK_ENTRY.md).
 *
 * 관리 화면의 쓰기(mutateCatalog)는 id를 보고 나뉜다: 추가분 행은 추가분에, 그 밖은 편집본에.
 * "카탈로그 JSON 내보내기"는 유효 카탈로그(기반 + 추가분)를 내보내고, 그 파일을 커밋하면 배포본에 반영된다.
 */

type Loader = () => Promise<unknown>;

interface Snapshot {
  bundledHash: string;
  override: CatalogOverride | null;
  /** override?.catalog ?? 번들 */
  base: CatalogData;
  /** 검증을 통과한 추가분 행·묘비 */
  additions: AdditionsState;
  /** 유효 카탈로그 = composeCatalog(base, additions) */
  catalog: CatalogData;
}

let loadBundled: Loader = () => import('../data/catalog.json').then((m) => m.default);
let snapshot: Promise<Snapshot> | null = null;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

/** 저장된 추가분을 읽는다. 검증을 통과하지 못한 행은 상태에서 빼되 저장소에서 지우지는 않는다. */
async function readAdditions(db: LetterbookDb): Promise<AdditionsState> {
  const rows = (await db.additions.toArray()).map(validateAdditionRow).filter((r): r is AdditionRow => !!r);
  const tombstones = (await db.additionTombstones.toArray()).map(validateAdditionTombstone).filter((t): t is AdditionTombstone => !!t);
  return { rows, tombstones };
}

async function readSnapshot(): Promise<Snapshot> {
  const bundled = normalizeCatalog(await loadBundled());
  const bundledHash = hashCatalog(bundled);
  let override: CatalogOverride | null = null;
  let additions = emptyAdditions();
  try {
    const row = await getDb().catalogOverride.get('current');
    if (row) override = { catalog: normalizeCatalog(row.catalog), baseHash: row.baseHash, updatedAt: row.updatedAt };
  } catch (err) {
    console.error('카탈로그 편집본을 읽지 못했습니다:', err);
  }
  try {
    additions = await readAdditions(getDb());
  } catch (err) {
    console.error('카탈로그 추가분을 읽지 못했습니다:', err);
  }
  const base = override?.catalog ?? bundled;
  return { bundledHash, override, base, additions, catalog: composeCatalog(base, additions) };
}

function current(): Promise<Snapshot> {
  if (!snapshot) {
    snapshot = readSnapshot();
    snapshot.catch(() => { snapshot = null; });
  }
  return snapshot;
}

function notify() {
  for (const l of listeners) l();
}

/** 쓰기를 한 줄로 세운다: 편집본·추가분 쓰기가 섞여도 순서가 꼬이지 않는다. 끝나면 캐시를 버리고 알린다. */
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => undefined);
  return run.finally(() => {
    snapshot = null;
    notify();
  });
}

/** 번들 카탈로그를 다른 것으로 바꾼다 (테스트용) */
export function setBundledCatalogLoader(loader: Loader): void {
  loadBundled = loader;
  snapshot = null;
}

/** 캐시를 버리고 다음 호출에서 다시 읽는다 */
export function invalidateCatalog(): void {
  snapshot = null;
}

/** 카탈로그(편집본·추가분)가 바뀌면 불린다 */
export function subscribeCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 유효 카탈로그 (기반 + 추가분). 모든 화면이 읽는다. */
export async function getCatalog(): Promise<CatalogData> {
  return (await current()).catalog;
}

/** 번들 카탈로그 (승격 판정용) */
export async function getBundledCatalog(): Promise<CatalogData> {
  return normalizeCatalog(await loadBundled());
}

/** 동기화·백업용: 검증을 통과한 추가분 */
export async function getAdditionsState(): Promise<AdditionsState> {
  const s = await current();
  return { rows: [...s.additions.rows], tombstones: [...s.additions.tombstones] };
}

/** 화면에 보이는 추가분 작품의 출처: 작품 id → 'life_hub'(Claude에서 등록) | 'admin'(관리 화면, 다른 기기와 공유) */
export async function getAdditionWorkSources(): Promise<Map<string, 'life_hub' | 'admin'>> {
  const s = await current();
  const baseIds = new Set(s.base.works.map((w) => w.id));
  const out = new Map<string, 'life_hub' | 'admin'>();
  for (const r of s.additions.rows) if (r.kind === 'work' && !baseIds.has(r.id)) out.set(r.id, r.meta.source.type);
  return out;
}

export interface CatalogStatus {
  /** 이 기기에 편집본이 있는지 */
  edited: boolean;
  updatedAt: string | null;
  /** 편집을 시작한 뒤 배포된 catalog.json이 바뀌었는지 */
  stale: boolean;
  /** 유효 카탈로그 기준 개수 */
  counts: { works: number; editions: number; series: number; authors: number; flowcharts: number };
  /** 화면에 보이는 추가분 개수와 서지 보강이 필요한 판본 수 */
  additions: { works: number; editions: number; biblioNeeded: number };
}

export async function getCatalogStatus(): Promise<CatalogStatus> {
  const s = await current();
  const c = s.catalog;
  return {
    edited: !!s.override,
    updatedAt: s.override?.updatedAt ?? null,
    stale: !!s.override && s.override.baseHash !== s.bundledHash,
    counts: { works: c.works.length, editions: c.editions.length, series: c.series.length, authors: c.authors.length, flowcharts: c.flowcharts.length },
    additions: countAdditions(s.base, s.additions),
  };
}

export async function getCatalogOverride(): Promise<CatalogOverride | null> {
  return (await current()).override;
}

/** 추가분 행 넣기·고치기와 묘비. 호출한 쪽이 additions·additionTombstones·settings 트랜잭션을 열어 둔다. */
async function writeAdditionChanges(
  db: LetterbookDb,
  puts: AdditionPut[],
  deletes: Array<{ kind: AdditionKind; id: string; reason?: 'deleted' | 'promoted'; row?: CatalogRow }>,
): Promise<void> {
  for (const p of puts) {
    const key = additionKey(p.kind, p.id);
    const row: AdditionRow = { key, kind: p.kind, id: p.id, row: p.row, updatedAt: await nextStamp(db), meta: p.meta };
    if (!validateAdditionRow(row)) throw new Error('추가분 행의 형식이 맞지 않아 저장하지 않았습니다.');
    await db.additions.put(row);
    await db.additionTombstones.delete(key);
  }
  for (const d of deletes) {
    const key = additionKey(d.kind, d.id);
    const reason = d.reason ?? 'deleted';
    const tomb: AdditionTombstone = { key, kind: d.kind, id: d.id, deletedAt: await nextStamp(db), reason };
    if (reason === 'promoted' && d.row) tomb.row = d.row;
    await db.additions.delete(key);
    await db.additionTombstones.put(tomb);
  }
}

/** 유효 카탈로그 사본을 고쳐 저장한다: 추가분 행은 추가분에, 그 밖은 편집본에. 한 번에 하나씩 차례로 처리한다. */
export function mutateCatalog<T>(fn: (draft: CatalogData) => T): Promise<T> {
  return enqueue(async () => {
    const s = await current();
    const draft = structuredClone(s.catalog);
    const result = fn(draft);
    const change = routeCatalogChange(s.base, s.additions, normalizeCatalog(draft));
    const db = getDb();
    const baseChanged = hashCatalog(change.base) !== hashCatalog(s.base);
    await db.transaction('rw', [db.catalogOverride, db.additions, db.additionTombstones, db.settings], async () => {
      if (baseChanged) {
        if (hashCatalog(change.base) === s.bundledHash) {
          // 번들과 같아졌으면 편집본이 필요 없다
          await db.catalogOverride.delete('current');
        } else {
          await db.catalogOverride.put({
            key: 'current',
            catalog: change.base,
            baseHash: s.override?.baseHash ?? s.bundledHash,
            updatedAt: new Date().toISOString(),
          });
        }
      }
      await writeAdditionChanges(db, change.puts, change.deletes);
    });
    if (change.puts.length || change.deletes.length) notifyAdditionsChanged();
    return result;
  });
}

/**
 * 추가분에 행을 넣거나 고치고(puts), 지운다(deletes, 묘비). 책 등록·승격 정리용.
 * 한 트랜잭션: 모두 되거나 아무것도 안 된다.
 */
export function writeAdditions(
  change: {
    puts?: AdditionPut[];
    deletes?: Array<{ kind: AdditionKind; id: string; reason?: 'deleted' | 'promoted'; row?: CatalogRow }>;
  },
  /** immediate: 동기화를 디바운스 없이 바로 (책 등록) */
  opts: { immediate?: boolean } = {},
): Promise<void> {
  return enqueue(async () => {
    const db = getDb();
    await db.transaction('rw', [db.additions, db.additionTombstones, db.settings], () =>
      writeAdditionChanges(db, change.puts ?? [], change.deletes ?? []),
    );
    if (change.puts?.length || change.deletes?.length) notifyAdditionsChanged(opts.immediate === true);
  });
}

/** 서지 보강 화면용: 유효 카탈로그, 추가분, 기반(번들·편집본) 판본 id */
export async function getBiblioSources(): Promise<{ catalog: CatalogData; additions: AdditionsState; baseEditionIds: Set<string> }> {
  const s = await current();
  return { catalog: s.catalog, additions: s.additions, baseEditionIds: new Set(s.base.editions.map((e) => e.id)) };
}

/**
 * 추가분 판본의 서지 상태만 바꾼다 (「그대로 두기」 = skipped). 행은 그대로, 새 도장으로 써서 다른 기기에도 퍼진다.
 * @returns 바꾼 판본 수
 */
export function setAdditionBiblio(editionIds: string[], biblio: BiblioState): Promise<number> {
  return enqueue(async () => {
    const db = getDb();
    let n = 0;
    await db.transaction('rw', [db.additions, db.additionTombstones, db.settings], async () => {
      const puts: AdditionPut[] = [];
      for (const id of editionIds) {
        const row = await db.additions.get(additionKey('edition', id));
        if (!row || !validateAdditionRow(row) || row.meta.biblio === biblio) continue;
        puts.push({ kind: 'edition', id, row: row.row, meta: { ...row.meta, biblio } });
      }
      await writeAdditionChanges(db, puts, []);
      n = puts.length;
    });
    if (n) notifyAdditionsChanged();
    return n;
  });
}

/**
 * 다른 곳(서버 문서, 백업 파일)에서 온 추가분을 로컬과 병합해 반영한다 (열쇠별 마지막 쓰기 우선).
 * 읽기와 쓰기가 한 트랜잭션이라 병합 중에 들어온 로컬 쓰기를 덮어쓰지 않는다.
 * 반영은 병합 결과로만 바꾼다: 들어온 것이 비었거나 망가져도 로컬을 지우지 않는다.
 * 검증을 통과하지 못한 로컬 행은 병합에서 빼고 그대로 둔다.
 * @returns dropped: 들어온 것 중 버린 항목 수, changed: 로컬이 바뀌었는지
 */
export function applyIncomingAdditions(
  incoming: { rows?: unknown[]; tombstones?: unknown[] } | null,
  /** fromSync: 서버 문서를 반영하는 것이라 다시 올리라고 알리지 않는다 (백업 불러오기는 알린다) */
  opts: { fromSync?: boolean } = {},
): Promise<{ dropped: number; changed: boolean }> {
  return enqueue(async () => {
    const db = getDb();
    let result = { dropped: 0, changed: false };
    await db.transaction('rw', [db.additions, db.additionTombstones], async () => {
      const localRows = await db.additions.toArray();
      const localTombs = await db.additionTombstones.toArray();
      const validRows = localRows.filter((r) => validateAdditionRow(r));
      const validTombs = localTombs.filter((t) => validateAdditionTombstone(t));
      const incomingMerge = mergeAdditions({ rows: incoming?.rows ?? [], tombstones: incoming?.tombstones ?? [] });
      const merged = mergeAdditions({ rows: validRows, tombstones: validTombs }, incomingMerge);

      const keepRows = new Set(merged.rows.map((r) => r.key));
      const keepTombs = new Set(merged.tombstones.map((t) => t.key));
      const beforeRows = new Map(localRows.map((r) => [r.key, JSON.stringify(r)]));
      const beforeTombs = new Map(localTombs.map((t) => [t.key, JSON.stringify(t)]));
      const dropRows = validRows.filter((r) => !keepRows.has(r.key)).map((r) => r.key);
      const dropTombs = validTombs.filter((t) => !keepTombs.has(t.key)).map((t) => t.key);
      const putRows = merged.rows.filter((r) => beforeRows.get(r.key) !== JSON.stringify(r));
      const putTombs = merged.tombstones.filter((t) => beforeTombs.get(t.key) !== JSON.stringify(t));

      if (dropRows.length) await db.additions.bulkDelete(dropRows);
      if (putRows.length) await db.additions.bulkPut(putRows);
      if (dropTombs.length) await db.additionTombstones.bulkDelete(dropTombs);
      if (putTombs.length) await db.additionTombstones.bulkPut(putTombs);
      result = { dropped: incomingMerge.dropped, changed: !!(dropRows.length || putRows.length || dropTombs.length || putTombs.length) };
    });
    if (result.changed && !opts.fromSync) notifyAdditionsChanged();
    return result;
  });
}

/**
 * 승격 정리 (design/BOOK_ENTRY.md 8.3): 번들(편집본이 아니라 배포된 catalog.json)에 같은 kind·id가 있는 살아 있는 추가분 행을
 * 'promoted' 묘비(지우기 직전 행을 담음)로 바꾼다. id가 같을 때만. ISBN·제목만 같은 행은 건드리지 않는다.
 * catalog 동기화 패스가 업로드 직전에 부른다. @returns 정리한 행 수
 */
export function promoteBundledAdditions(): Promise<number> {
  return enqueue(async () => {
    const bundled = normalizeCatalog(await loadBundled());
    const ids = {
      works: new Set(bundled.works.map((r) => r.id)),
      editions: new Set(bundled.editions.map((r) => r.id)),
      series: new Set(bundled.series.map((r) => r.id)),
      authors: new Set(bundled.authors.map((r) => r.id)),
    };
    const db = getDb();
    let count = 0;
    await db.transaction('rw', [db.additions, db.additionTombstones, db.settings], async () => {
      const rows = (await db.additions.toArray()).map(validateAdditionRow).filter((r): r is AdditionRow => !!r);
      const promoted = rows.filter((r) => ids[KIND_TABLE[r.kind]].has(r.id));
      count = promoted.length;
      await writeAdditionChanges(db, [], promoted.map((r) => ({ kind: r.kind, id: r.id, reason: 'promoted' as const, row: r.row })));
    });
    return count;
  });
}

/** 보관 기간(180일)이 지난 추가분 묘비를 지운다. 업로드 직전에만 부른다. @returns 지운 수 */
export function pruneStoredAdditionTombstones(nowMs: number): Promise<number> {
  return enqueue(async () => {
    const db = getDb();
    let count = 0;
    await db.transaction('rw', db.additionTombstones, async () => {
      const all = (await db.additionTombstones.toArray()).map(validateAdditionTombstone).filter((t): t is AdditionTombstone => !!t);
      const keep = new Set(pruneAdditionTombstones(all, nowMs).map((t) => t.key));
      const gone = all.filter((t) => !keep.has(t.key)).map((t) => t.key);
      count = gone.length;
      if (gone.length) await db.additionTombstones.bulkDelete(gone);
    });
    return count;
  });
}

/**
 * 180일 검토를 확인한 뒤에만: 지금의 로컬로 지울 목록을 다시 계산해(미리보기 뒤 편집은 남는다) 묘비 없이 지운다.
 * 그 책을 가리키는 독서 기록은 건드리지 않는다.
 */
export function removeStaleAdditions(remote: { rows?: unknown[]; tombstones?: unknown[] }, floorMs: number): Promise<number> {
  return enqueue(async () => {
    const db = getDb();
    let count = 0;
    await db.transaction('rw', [db.additions, db.additionTombstones], async () => {
      const removals = findStaleAdditionRemovals(
        { rows: await db.additions.toArray(), tombstones: await db.additionTombstones.toArray() }, remote, floorMs,
      );
      count = removals.rows.length + removals.tombstones.length;
      if (removals.rows.length) await db.additions.bulkDelete(removals.rows.map((r) => r.key));
      if (removals.tombstones.length) await db.additionTombstones.bulkDelete(removals.tombstones.map((t) => t.key));
    });
    return count;
  });
}

/** 백업에서 불러온 편집본으로 바꾸거나(null이면) 편집본을 버린다. 추가분은 그대로 둔다. */
export function replaceCatalogOverride(override: CatalogOverride | null): Promise<void> {
  return enqueue(async () => {
    const db = getDb();
    if (override) {
      const catalog = normalizeCatalog(override.catalog);
      await db.catalogOverride.put({ key: 'current', catalog, baseHash: override.baseHash, updatedAt: override.updatedAt });
    } else {
      await db.catalogOverride.delete('current');
    }
  });
}

/** 편집본을 버린다 (추가분은 남는다) */
export function discardCatalogEdits(): Promise<void> {
  return replaceCatalogOverride(null);
}

/** 작품이 속한 시리즈와 그 시리즈의 작품 id들 (완독 연쇄 판정용) */
export async function seriesInfoForWork(workId: string): Promise<{ seriesId: string; workIds: string[] } | null> {
  const { works } = await getCatalog();
  const seriesId = works.find((w) => w.id === workId)?.series_id;
  if (!seriesId) return null;
  return { seriesId, workIds: works.filter((w) => w.series_id === seriesId).map((w) => w.id) };
}

/** 시리즈에 속한 작품 id들 (완독 연쇄를 다시 판정할 때 쓴다). 카탈로그에 없으면 null. */
export async function seriesWorkIds(seriesId: string): Promise<string[] | null> {
  const { works } = await getCatalog();
  const ids = works.filter((w) => w.series_id === seriesId).map((w) => w.id);
  return ids.length ? ids : null;
}

/** 작품의 한 출판사 판본이 몇 권인지. 카탈로그에 없는 작품이면 null. */
export async function editionSetSize(workId: string, publisher: string): Promise<number | null> {
  const { works, editions } = await getCatalog();
  if (!works.some((w) => w.id === workId)) return null;
  return editions.filter((e) => e.work_id === workId && (e.publisher ?? '') === publisher).length;
}
