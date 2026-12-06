import { normalizeCatalog, type CatalogOverride } from '../../catalog/model';
import { pickLogRecord, targetKey, validateLogRecord, type LogRecord } from '../logs/records';
import { mergeAdditions, validateAdditionRow, type AdditionRow } from '../../catalog/additions';
import { canonicalJson } from '../sync/merge';

// 백업 파일 형식과 불러오기 계획. 저장소를 건드리지 않는 순수 함수만 둔다.

export const BACKUP_APP = 'letterbookxd';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  logs: LogRecord[];
  catalogOverrides?: CatalogOverride;
  /**
   * 카탈로그 추가분의 살아 있는 행 (묘비는 넣지 않는다). 선택 필드라 version은 1 그대로:
   * 옛 앱은 이 필드를 모른 채 나머지를 읽고, 새 앱은 옛 백업을 그대로 읽는다.
   */
  catalogAdditions?: { rows: AdditionRow[] };
}

export function buildBackup(
  logs: LogRecord[],
  catalogOverride: CatalogOverride | null,
  now = new Date(),
  additionRows: AdditionRow[] = [],
): BackupFile {
  const sorted = logs.map(pickLogRecord).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const file: BackupFile = { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: now.toISOString(), logs: sorted };
  if (catalogOverride) file.catalogOverrides = catalogOverride;
  if (additionRows.length) file.catalogAdditions = { rows: mergeAdditions({ rows: additionRows }).rows };
  return file;
}

export function backupFileName(now = new Date()): string {
  const d = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  return `letterbookxd-backup-${d}.json`;
}

/** 불러올 수 있게 정리된 내용 */
export interface ImportSource {
  kind: 'backup';
  logs: LogRecord[];
  catalogOverride: CatalogOverride | null;
  /** 카탈로그 추가분 행 (검증을 통과한 것만) */
  additionRows: AdditionRow[];
  /** 건너뛴 행과 주의할 점 */
  warnings: string[];
  exportedAt: string | null;
}

export type ParseResult = { ok: true; source: ImportSource } | { ok: false; error: string };

export function parseBackup(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'JSON 파일을 읽지 못했습니다.' };
  }
  if (!data || typeof data !== 'object') return { ok: false, error: '백업 파일 형식이 아닙니다.' };
  const d = data as Record<string, unknown>;
  if (d.app !== BACKUP_APP) return { ok: false, error: '책장(letterbookxd) 백업 파일이 아닙니다.' };
  if (d.version !== BACKUP_VERSION) return { ok: false, error: `지원하지 않는 백업 버전입니다 (${String(d.version)}).` };
  if (!Array.isArray(d.logs)) return { ok: false, error: '백업 파일에 기록 목록(logs)이 없습니다.' };

  const warnings: string[] = [];
  const logs: LogRecord[] = [];
  d.logs.forEach((row, i) => {
    const problem = validateLogRecord(row);
    if (problem) warnings.push(`${i + 1}번째 기록을 건너뜁니다: ${problem}`);
    else logs.push(pickLogRecord(row as LogRecord));
  });

  let catalogOverride: CatalogOverride | null = null;
  if (d.catalogOverrides !== undefined && d.catalogOverrides !== null) {
    const o = d.catalogOverrides as Partial<CatalogOverride>;
    try {
      if (typeof o.baseHash !== 'string' || typeof o.updatedAt !== 'string') throw new Error('baseHash·updatedAt이 없습니다.');
      catalogOverride = { catalog: normalizeCatalog(o.catalog), baseHash: o.baseHash, updatedAt: o.updatedAt };
    } catch (err) {
      warnings.push(`카탈로그 편집본을 건너뜁니다: ${err instanceof Error ? err.message : '형식 오류'}`);
    }
  }

  const additionRows: AdditionRow[] = [];
  const add = d.catalogAdditions as { rows?: unknown } | undefined | null;
  if (add !== undefined && add !== null) {
    if (!add || typeof add !== 'object' || !Array.isArray(add.rows)) {
      warnings.push('카탈로그 추가분을 건너뜁니다: 형식 오류');
    } else {
      let skipped = 0;
      for (const row of add.rows) {
        const ok = validateAdditionRow(row);
        if (ok) additionRows.push(ok);
        else skipped++;
      }
      if (skipped) warnings.push(`카탈로그 추가분 ${skipped}개를 건너뜁니다: 형식 오류`);
    }
  }

  return {
    ok: true,
    source: {
      kind: 'backup',
      logs,
      catalogOverride,
      additionRows,
      warnings,
      exportedAt: typeof d.exportedAt === 'string' ? d.exportedAt : null,
    },
  };
}

/** 파일 내용(BOM·앞 공백 허용)을 백업으로 읽는다 */
export function parseImportFile(text: string): ParseResult {
  return parseBackup(text.replace(/^\uFEFF/, '').trimStart());
}

// --- 불러오기 계획 ---

export interface ImportConflict {
  existing: LogRecord;
  incoming: LogRecord;
  /** same-id: 같은 id인데 내용이 다름, same-target: 다른 id로 같은 권·세트·시리즈를 가리킴 */
  reason: 'same-id' | 'same-target';
}

export interface ImportPlan {
  added: LogRecord[];
  unchanged: LogRecord[];
  conflicts: ImportConflict[];
}

function sameContent(a: LogRecord, b: LogRecord): boolean {
  return JSON.stringify(pickLogRecord(a)) === JSON.stringify(pickLogRecord(b));
}

export function planImport(existing: LogRecord[], incoming: LogRecord[]): ImportPlan {
  const byId = new Map(existing.map((r) => [r.id, r]));
  const byTarget = new Map(existing.map((r) => [targetKey(r), r]));
  const plan: ImportPlan = { added: [], unchanged: [], conflicts: [] };
  const seenTargets = new Set<string>();

  for (const r of incoming) {
    const key = targetKey(r);
    if (seenTargets.has(key)) continue; // 같은 파일 안 중복은 처음 것만
    seenTargets.add(key);
    const sameId = byId.get(r.id);
    if (sameId) {
      if (sameContent(sameId, r)) plan.unchanged.push(r);
      else plan.conflicts.push({ existing: sameId, incoming: r, reason: 'same-id' });
      continue;
    }
    const sameTarget = byTarget.get(key);
    if (sameTarget) plan.conflicts.push({ existing: sameTarget, incoming: r, reason: 'same-target' });
    else plan.added.push(r);
  }
  return plan;
}

/** skip: 충돌은 지금 기록을 유지, overwrite: 들어온 기록으로 바꿈 */
export function resolvePlan(plan: ImportPlan, mode: 'skip' | 'overwrite'): { put: LogRecord[]; deleteIds: string[] } {
  if (mode === 'skip') return { put: plan.added, deleteIds: [] };
  return {
    put: [...plan.added, ...plan.conflicts.map((c) => c.incoming)],
    deleteIds: plan.conflicts.filter((c) => c.reason === 'same-target').map((c) => c.existing.id),
  };
}

// --- 추가분 불러오기 미리보기 ---

export interface AdditionsImportPlan {
  /** 이 기기에 없는 행 (묘비도 없음) */
  added: number;
  /** 이 기기와 같은 행 */
  unchanged: number;
  /** 파일 쪽이 더 새로워 바뀔 행 */
  updated: number;
  /** 이 기기 쪽이 더 새롭거나 이 기기에서 지운 행 (불러와도 바뀌지 않음) */
  localNewer: number;
}

/** 파일의 추가분을 병합(열쇠별 마지막 쓰기 우선)하면 어떻게 되는지 센다. 실제 반영은 catalogSource.applyIncomingAdditions. */
export function planAdditionsImport(local: { rows: AdditionRow[]; tombstones: unknown[] }, incoming: AdditionRow[]): AdditionsImportPlan {
  const merged = mergeAdditions(local, { rows: incoming });
  const localByKey = new Map(local.rows.map((r) => [r.key, canonicalJson(r)]));
  const mergedByKey = new Map(merged.rows.map((r) => [r.key, canonicalJson(r)]));
  const plan: AdditionsImportPlan = { added: 0, unchanged: 0, updated: 0, localNewer: 0 };
  for (const r of mergeAdditions({ rows: incoming }).rows) {
    const mine = localByKey.get(r.key);
    const won = mergedByKey.get(r.key) === canonicalJson(r);
    if (mine === canonicalJson(r)) plan.unchanged++;
    else if (!won) plan.localNewer++;
    else if (mine === undefined) plan.added++;
    else plan.updated++;
  }
  return plan;
}
