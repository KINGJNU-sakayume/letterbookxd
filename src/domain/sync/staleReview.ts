import { validateLogRecord, type LogRecord } from '../logs/records';
import { canonicalJson, mergeStates, safeTargetKey, validateTombstone, type Tombstone } from './merge';
import {
  mergeAdditions, validateAdditionRow, validateAdditionTombstone, type AdditionRow, type AdditionTombstone,
} from '../../catalog/additions';

// 180일 넘게 쉰 기기의 검토 규칙 (life-hub docs/P6_SYNC.md 7절 "Coming back after 180 days").
// 저장소를 건드리지 않는 순수 함수만 둔다.
//
// 성공한 동기화는 로컬 항목을 모두 서버에 남긴다. 그러니 "마지막 동기화 이후 바뀐 적 없고(시각 ≤ F)
// 서버에 지금 없는(같은 id도, 같은 targetKey도 없는)" 항목은 다른 기기에서 지워졌고 그 묘비는 180일이 지나 정리된 것이다.
// F = 이 기기가 본 가장 최근 서버 written_at (settings의 sync.clock.server).

export interface RawState {
  logs: unknown[];
  tombstones?: unknown[];
}

export interface StaleRemovals {
  logs: LogRecord[];
  tombstones: Tombstone[];
}

/**
 * 검토에서 묘비 없이 지울 로컬 항목.
 * - 기록: updatedAt ≤ F 이고, 서버 문서에 같은 id의 기록·묘비가 없고, 같은 targetKey의 기록·묘비도 없다.
 * - 묘비: deletedAt ≤ F 이고, 서버 문서에 같은 id·같은 targetKey가 모두 없다.
 * 시각 > F 인 항목(오프라인 편집)과 검증을 통과하지 못한 로컬 행은 지우지 않는다.
 * 서버 문서의 잘못된 항목은 "있다"로 세지 않는다 (병합이 어차피 버린다).
 */
export function findStaleRemovals(local: RawState, remote: RawState, floorMs: number): StaleRemovals {
  const remoteIds = new Set<string>();
  const remoteTargets = new Set<string>();
  for (const row of remote.logs ?? []) {
    if (validateLogRecord(row) !== null) continue;
    const key = safeTargetKey(row as LogRecord);
    if (key === null) continue;
    remoteIds.add((row as LogRecord).id);
    remoteTargets.add(key);
  }
  for (const row of remote.tombstones ?? []) {
    const t = validateTombstone(row);
    if (!t) continue;
    remoteIds.add(t.id);
    remoteTargets.add(t.targetKey);
  }

  const logs: LogRecord[] = [];
  for (const row of local.logs ?? []) {
    if (validateLogRecord(row) !== null) continue;
    const record = row as LogRecord;
    const key = safeTargetKey(record);
    if (key === null) continue;
    if (Date.parse(record.updatedAt) <= floorMs && !remoteIds.has(record.id) && !remoteTargets.has(key)) logs.push(record);
  }
  const tombstones: Tombstone[] = [];
  for (const row of local.tombstones ?? []) {
    const t = validateTombstone(row);
    if (!t) continue;
    if (Date.parse(t.deletedAt) <= floorMs && !remoteIds.has(t.id) && !remoteTargets.has(t.targetKey)) tombstones.push(t);
  }
  return { logs, tombstones };
}

export interface MergeSummary {
  /** 이 기기에 없던 기록이 들어온다 */
  added: number;
  /** 같은 id의 기록 내용이 바뀐다 */
  updated: number;
  /** 서버의 묘비나 더 늦은 기록에 밀려 이 기기에서 사라진다 */
  removed: number;
}

/** 지울 것을 뺀 로컬과 서버 문서를 병합하면 이 기기의 기록이 어떻게 바뀌는지 센다 */
export function summarizeMerge(localAfterRemoval: RawState, remote: RawState): MergeSummary {
  const local = new Map<string, string>();
  for (const row of localAfterRemoval.logs ?? []) {
    if (validateLogRecord(row) === null) local.set((row as LogRecord).id, JSON.stringify(mergeStates({ logs: [row] }).logs[0]));
  }
  const merged = mergeStates(localAfterRemoval, remote);
  const after = new Map(merged.logs.map((r) => [r.id, JSON.stringify(r)]));
  let added = 0;
  let updated = 0;
  for (const [id, json] of after) {
    if (!local.has(id)) added++;
    else if (local.get(id) !== json) updated++;
  }
  let removed = 0;
  for (const id of local.keys()) if (!after.has(id)) removed++;
  return { added, updated, removed };
}

/* ---------- 카탈로그 추가분 (design/BOOK_ENTRY.md 2.6) ---------- */

export interface AdditionStaleRemovals {
  rows: AdditionRow[];
  tombstones: AdditionTombstone[];
}

/**
 * 검토에서 묘비 없이 지울 로컬 추가분. 같은 규칙: 시각(updatedAt·deletedAt) ≤ F 이고 서버 문서에 같은 열쇠(kind:id)의
 * 행·묘비가 모두 없다. F는 catalog 문서의 바닥값만 쓴다(기록 문서의 F로는 아직 올라가지 않은 행을 지울 수 있다).
 * 검증을 통과하지 못한 로컬 행은 지우지 않는다.
 */
export function findStaleAdditionRemovals(
  local: { rows?: unknown[]; tombstones?: unknown[] }, remote: { rows?: unknown[]; tombstones?: unknown[] }, floorMs: number,
): AdditionStaleRemovals {
  const remoteKeys = new Set<string>();
  for (const raw of remote.rows ?? []) {
    const r = validateAdditionRow(raw);
    if (r) remoteKeys.add(r.key);
  }
  for (const raw of remote.tombstones ?? []) {
    const t = validateAdditionTombstone(raw);
    if (t) remoteKeys.add(t.key);
  }
  const rows: AdditionRow[] = [];
  for (const raw of local.rows ?? []) {
    const r = validateAdditionRow(raw);
    if (r && Date.parse(r.updatedAt) <= floorMs && !remoteKeys.has(r.key)) rows.push(r);
  }
  const tombstones: AdditionTombstone[] = [];
  for (const raw of local.tombstones ?? []) {
    const t = validateAdditionTombstone(raw);
    if (t && Date.parse(t.deletedAt) <= floorMs && !remoteKeys.has(t.key)) tombstones.push(t);
  }
  return { rows, tombstones };
}

/** 지울 것을 뺀 로컬 추가분과 서버 문서를 병합하면 이 기기의 책 목록 행이 어떻게 바뀌는지 센다 */
export function summarizeAdditionsMerge(
  localAfterRemoval: { rows?: unknown[]; tombstones?: unknown[] }, remote: { rows?: unknown[]; tombstones?: unknown[] },
): MergeSummary {
  const before = new Map(mergeAdditions({ rows: localAfterRemoval.rows ?? [] }).rows.map((r) => [r.key, canonicalJson(r)]));
  const after = new Map(mergeAdditions(localAfterRemoval, remote).rows.map((r) => [r.key, canonicalJson(r)]));
  let added = 0;
  let updated = 0;
  let removed = 0;
  for (const [key, json] of after) {
    if (!before.has(key)) added++;
    else if (before.get(key) !== json) updated++;
  }
  for (const key of before.keys()) if (!after.has(key)) removed++;
  return { added, updated, removed };
}
