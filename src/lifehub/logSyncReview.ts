/**
 * 180일 넘게 쉰 기기의 검토 (life-hub docs/P6_SYNC.md 7절 "Coming back after 180 days").
 *
 * prepareReview: 서버 문서를 읽고 지울 기록과 나머지 병합 결과를 계산한다. 아무것도 쓰지 않는다 (취소하면 상태 그대로).
 * applyReview: 확인을 받은 뒤에만 부른다. ① 지울 항목을 묘비 없이 지운다 ② 나머지를 병합한다 ③ 완독 연쇄를 다시 판정한다.
 * 검토 상태를 푸는 것과 바로 한 번 동기화하는 것은 컨트롤러의 completeReview가 한다.
 * 서버 문서가 없거나(404) F를 모르면 아무것도 지우지 않는다.
 *
 * 책 목록(카탈로그 추가분) 문서도 같은 규칙으로 검토한다(design/BOOK_ENTRY.md 2.6). 검토가 필요한 문서만 계획에 들어가고,
 * 둘 다면 한 화면에서 한 번에 확인한다. 책 목록의 F는 catalog 문서의 바닥값만 쓴다.
 * 추가분 행이 지워져도 그 책을 가리키는 독서 기록은 지우지 않는다.
 */
import { getDb } from '../storage/db';
import { readServerFloor } from '../storage/clock';
import { applyRemoteState, reconcileCompletions, reloadLogStore } from '../store/logSyncApply';
import {
  findStaleAdditionRemovals, findStaleRemovals, summarizeAdditionsMerge, summarizeMerge,
  type AdditionStaleRemovals, type MergeSummary, type StaleRemovals,
} from '../domain/sync/staleReview';
import { applyIncomingAdditions, removeStaleAdditions } from '../services/catalogSource';
import { fetchRemoteDoc, readConfig, type RemoteDoc } from './logSync';
import { fetchCatalogRemoteDoc, readCatalogConfig, type CatalogRemoteDoc } from './catalogSync';
import type { Deps } from './remote';

export type ReviewSkipReason = 'no-server-doc' | 'no-floor';

/** 책 목록(추가분) 문서의 검토 */
export interface CatalogReviewPlan {
  remote: CatalogRemoteDoc | null;
  floorMs: number | null;
  skipped: ReviewSkipReason | null;
  removals: AdditionStaleRemovals;
  /** 책 목록 행이 어떻게 바뀌는지 */
  summary: MergeSummary;
}

export interface ReviewPlan {
  /** 기록 문서도 검토하는지. false면 아래 기록 쪽 값은 비어 있고 적용하지 않는다. */
  logsInReview: boolean;
  /** 책 목록 문서도 검토하면 그 계획 */
  catalog: CatalogReviewPlan | null;
  remote: RemoteDoc | null;
  /** F (ms). 모르면 null */
  floorMs: number | null;
  /** 규칙이 적용되지 않으면 이유. 이때 removals는 비어 있다. */
  skipped: ReviewSkipReason | null;
  removals: StaleRemovals;
  summary: MergeSummary;
}

const EMPTY: StaleRemovals = { logs: [], tombstones: [] };
const NO_CHANGE: MergeSummary = { added: 0, updated: 0, removed: 0 };

/**
 * 검토가 필요한 문서(설정에 'review'로 멈춘 것)를 읽어 계획을 만든다. 아무것도 쓰지 않는다.
 * 둘 다 멈춰 있지 않으면(화면을 직접 연 경우) 기록 문서만 검토한다(예전과 같다).
 */
export async function prepareReview(deps: Deps): Promise<ReviewPlan> {
  const catalogInReview = readCatalogConfig(deps).blocked === 'review';
  const logsInReview = readConfig(deps).blocked === 'review' || !catalogInReview;
  const catalog = catalogInReview ? await prepareCatalogReview(deps) : null;
  if (!logsInReview) return { logsInReview, catalog, remote: null, floorMs: null, skipped: null, removals: EMPTY, summary: NO_CHANGE };

  const remote = await fetchRemoteDoc(deps);
  const db = getDb();
  const floorMs = await readServerFloor(db, 'logs');
  const local = { logs: await db.logs.toArray(), tombstones: await db.tombstones.toArray() };
  if (!remote || floorMs === null) {
    return {
      logsInReview, catalog, remote, floorMs, skipped: remote ? 'no-floor' : 'no-server-doc', removals: EMPTY,
      summary: summarizeMerge(local, remote?.doc ?? { logs: [] }),
    };
  }
  const removals = findStaleRemovals(local, remote.doc, floorMs);
  const gone = new Set(removals.logs.map((r) => r.id));
  const goneTombs = new Set(removals.tombstones.map((t) => t.id));
  const rest = { logs: local.logs.filter((r) => !gone.has(r.id)), tombstones: local.tombstones.filter((t) => !goneTombs.has(t.id)) };
  return { logsInReview, catalog, remote, floorMs, skipped: null, removals, summary: summarizeMerge(rest, remote.doc) };
}

async function prepareCatalogReview(deps: Deps): Promise<CatalogReviewPlan> {
  const remote = await fetchCatalogRemoteDoc(deps);
  const db = getDb();
  const floorMs = await readServerFloor(db, 'catalog');
  const local = { rows: await db.additions.toArray(), tombstones: await db.additionTombstones.toArray() };
  const none: AdditionStaleRemovals = { rows: [], tombstones: [] };
  if (!remote || floorMs === null) {
    return {
      remote, floorMs, skipped: remote ? 'no-floor' : 'no-server-doc', removals: none,
      summary: summarizeAdditionsMerge(local, remote?.doc ?? {}),
    };
  }
  const removals = findStaleAdditionRemovals(local, remote.doc, floorMs);
  const goneRows = new Set(removals.rows.map((r) => r.key));
  const goneTombs = new Set(removals.tombstones.map((t) => t.key));
  const rest = {
    rows: local.rows.filter((r) => !goneRows.has(r.key)),
    tombstones: local.tombstones.filter((t) => !goneTombs.has(t.key)),
  };
  return { remote, floorMs, skipped: null, removals, summary: summarizeAdditionsMerge(rest, remote.doc) };
}

/**
 * 확인된 계획을 적용한다. 지울 목록은 미리보기 때의 것을 쓰지 않고 지금의 로컬로 다시 계산한다:
 * 미리보기 뒤에 생긴 편집(시각 > F)은 지우지 않는다. 새 묘비는 남기지 않는다.
 */
export async function applyReview(plan: ReviewPlan): Promise<void> {
  // 책 목록 먼저: 기록 쪽의 완독 판정이 반영된 책 목록을 보게
  if (plan.catalog) {
    const { remote, floorMs } = plan.catalog;
    if (remote && floorMs !== null) await removeStaleAdditions(remote.doc, floorMs);
    await applyIncomingAdditions(remote?.doc ?? null, { fromSync: true });
  }
  if (plan.logsInReview === false) return;
  const db = getDb();
  if (plan.remote && plan.floorMs !== null) {
    const { remote, floorMs } = { remote: plan.remote, floorMs: plan.floorMs };
    await db.transaction('rw', db.logs, db.tombstones, async () => {
      const removals = findStaleRemovals(
        { logs: await db.logs.toArray(), tombstones: await db.tombstones.toArray() }, remote.doc, floorMs,
      );
      if (removals.logs.length) await db.logs.bulkDelete(removals.logs.map((r) => r.id));
      if (removals.tombstones.length) await db.tombstones.bulkDelete(removals.tombstones.map((t) => t.id));
    });
  }
  await applyRemoteState(plan.remote?.doc ?? null);
  await reconcileCompletions();
  await reloadLogStore();
}
