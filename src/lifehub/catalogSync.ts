/**
 * 카탈로그 추가분 기기 동기화 — Life Hub `/letterbookxd/v1/sync/catalog` (design/BOOK_ENTRY.md 9.1, life-hub
 * docs/P3_LETTERBOOKXD_BOOK_ENTRY.md 5절). 기록 문서(logSync.ts)와 따로 버전이 매겨지는 두 번째 문서다.
 *
 * 한 번의 패스(runCatalogSyncPass): GET → 병합(로컬 ∪ 서버) → 승격 정리 → 서버와 같으면 끝 → 묘비 정리 → PUT.
 * 로컬을 바꾸는 길은 병합 결과 반영과 승격 정리뿐이고, 실패(네트워크·5xx·413·형식 오류)는 로컬을 건드리지 않는다.
 * 켜짐 여부·기기 이름은 기록 동기화 설정을 따른다. 결과(마지막 성공, 서버 버전, 멈춘 이유)는 따로 저장한다.
 * 오류 문구에는 상태 코드와 고정 문구만 넣는다. 문서 내용·토큰·응답 본문은 넣지 않는다.
 */
import { getDb } from '../storage/db';
import { noteServerTime } from '../storage/clock';
import {
  applyIncomingAdditions, getAdditionsState, promoteBundledAdditions, pruneStoredAdditionTombstones,
} from '../services/catalogSource';
import { sameAdditions, type AdditionsState } from '../catalog/additions';
import { isConnected, LifeHubError, markBookReceiptsReady, mayHaveSyncScope, syncRequest, type Deps } from './remote';
import {
  fetchMeta, hex, isObj, MAX_ATTEMPTS, normalizeDeviceLabel, putDoc, readConfig, STALE_AFTER_MS, Stop, stop, SYNC_APP, SYNC_MAX_BYTES,
  type LogSyncStatus, type PassResult,
} from './logSync';

export const CATALOG_DOC = 'catalog';
export const CATALOG_DOC_VERSION = 1;
/** 서버 상한(1 MiB)보다 먼저 자동 업로드를 멈추는 크기 (① Q6). 「지금 동기화」는 1 MiB까지 시도한다. */
export const CATALOG_AUTO_MAX_BYTES = 900 * 1024;

/** 이 기기의 catalog 동기화 결과 (localStorage) */
export interface CatalogSyncConfig {
  lastSuccessAt: string | null;
  version: number | null;
  blocked: Extract<LogSyncStatus, 'no_scope' | 'too_large' | 'review'> | null;
}

const CONFIG_KEY = 'letterbookxd.catalogsync.v1';
const DEFAULT_CONFIG: CatalogSyncConfig = { lastSuccessAt: null, version: null, blocked: null };

export function readCatalogConfig(deps: Pick<Deps, 'storage'>): CatalogSyncConfig {
  try {
    const raw = deps.storage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const v = JSON.parse(raw) as Partial<CatalogSyncConfig>;
    return {
      lastSuccessAt: typeof v.lastSuccessAt === 'string' ? v.lastSuccessAt : null,
      version: typeof v.version === 'number' ? v.version : null,
      blocked: v.blocked === 'no_scope' || v.blocked === 'too_large' || v.blocked === 'review' ? v.blocked : null,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}
export function writeCatalogConfig(deps: Pick<Deps, 'storage'>, patch: Partial<CatalogSyncConfig>): CatalogSyncConfig {
  const next = { ...readCatalogConfig(deps), ...patch };
  deps.storage.setItem(CONFIG_KEY, JSON.stringify(next));
  return next;
}

/** 검토 절차가 끝났을 때만: 자동 병합 중지를 풀고 지금부터 다시 센다. */
export function acknowledgeCatalogReview(deps: Pick<Deps, 'storage' | 'now'>): CatalogSyncConfig {
  return writeCatalogConfig(deps, { blocked: null, lastSuccessAt: new Date(deps.now()).toISOString() });
}

export interface CatalogRemoteDoc {
  version: number;
  sha256: string;
  writtenAt: string;
  doc: { rows: unknown[]; tombstones: unknown[] };
}

/** GET /sync/catalog. 404면 null(문서 없음). */
async function fetchRemote(deps: Deps): Promise<CatalogRemoteDoc | null> {
  const response = await syncRequest(deps, 'GET', '/catalog');
  if (response.status === 404) return null;
  if (response.status >= 500 || response.status === 429) throw stop('retry_later', `Life Hub 서버가 바쁘거나 오류예요 (${response.status})`);
  if (!response.ok) throw stop('error', `Life Hub가 책 목록 문서를 주지 않았어요 (${response.status})`);
  const body: unknown = await response.json().catch(() => null);
  if (!isObj(body) || typeof body.version !== 'number' || typeof body.sha256 !== 'string' || typeof body.written_at !== 'string' || !isObj(body.doc))
    throw stop('error', 'Life Hub 응답 형식이 올바르지 않아요.');
  const doc = body.doc;
  if (doc.app !== SYNC_APP || doc.doc !== CATALOG_DOC || doc.version !== CATALOG_DOC_VERSION || !Array.isArray(doc.rows) ||
      (doc.tombstones !== undefined && !Array.isArray(doc.tombstones)))
    throw stop('error', '서버 문서 형식이 책 목록 문서가 아니에요. 이 기기의 책 목록은 그대로예요.');
  return {
    version: body.version, sha256: body.sha256, writtenAt: body.written_at,
    doc: { rows: doc.rows, tombstones: Array.isArray(doc.tombstones) ? doc.tombstones : [] },
  };
}

/** 서버로 보낼 문서. 검증을 통과한 행·묘비만 담는다. `logs` 키는 없다(Hub가 기록 문서와 구별한다). */
export function toCatalogDoc(state: AdditionsState, exportedAt: string) {
  return {
    app: SYNC_APP,
    doc: CATALOG_DOC,
    version: CATALOG_DOC_VERSION,
    exportedAt,
    rows: state.rows,
    tombstones: state.tombstones,
  };
}

/**
 * catalog 패스 하나. 컨트롤러가 기록 패스 앞에, 같은 잠금 안에서 부른다.
 * @param manual 「지금 동기화」: too_large·no_scope로 멈춘 자동 동기화를 한 번 다시 시도한다 (검토 필요는 검토를 마쳐야 풀린다).
 */
export async function runCatalogSyncPass(deps: Deps, opts: { manual?: boolean } = {}): Promise<PassResult> {
  const finish = (r: Partial<PassResult> & Pick<PassResult, 'status'>): PassResult => ({ detail: null, dropped: 0, pushed: false, ...r });
  const sync = readConfig(deps);
  const config = readCatalogConfig(deps);
  if (!sync.enabled) return finish({ status: 'off' });
  if (!isConnected(deps)) return finish({ status: 'error', detail: 'Life Hub에 연결되어 있지 않아요.' });
  if (config.blocked === 'review') return finish({ status: 'review', detail: '책 목록을 오래 동기화하지 않았어요. 서버 문서를 검토해 주세요.' });
  if (!opts.manual && config.blocked) return finish({ status: config.blocked, detail: null });
  if (!mayHaveSyncScope(deps)) {
    writeCatalogConfig(deps, { blocked: 'no_scope' });
    return finish({ status: 'no_scope', detail: '동기화 권한이 없어요. Life Hub를 다시 연결하며 동기화에 체크해 주세요.' });
  }
  if (config.lastSuccessAt && deps.now() - Date.parse(config.lastSuccessAt) > STALE_AFTER_MS) {
    writeCatalogConfig(deps, { blocked: 'review' });
    return finish({ status: 'review', detail: '책 목록을 180일 넘게 동기화하지 않아 자동으로 합치지 않았어요. 서버 문서를 검토해 주세요.' });
  }

  const db = getDb();
  let dropped = 0;
  // 이 시각 전에 적용한 책 등록은 이번 패스가 성공하면 Life Hub에 올라간 것이다 (영수증을 보내도 된다)
  const startedAt = deps.now();
  const done = (version: number, pushed: boolean): PassResult => {
    writeCatalogConfig(deps, { lastSuccessAt: new Date(deps.now()).toISOString(), version, blocked: null });
    markBookReceiptsReady(deps, startedAt);
    return { status: 'on', detail: null, dropped, pushed };
  };
  try {
    let forceCreate = false;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const remote = forceCreate ? null : await fetchRemote(deps);
      forceCreate = false;
      if (remote) await noteServerTime(db, remote.writtenAt, 'catalog');

      // 병합 → 로컬에 반영 (서버 문서가 비었거나 망가져도 로컬은 지우지 않는다)
      const applied = await applyIncomingAdditions(remote?.doc ?? null, { fromSync: true });
      dropped += applied.dropped;
      // 번들에 같은 id가 생긴 행은 promoted 묘비로
      await promoteBundledAdditions();

      const local = await getAdditionsState();
      // 서버 문서에 더할 것이 없으면 쓰지 않는다
      if (remote && sameAdditions(local, remote.doc as AdditionsState)) return done(remote.version, false);

      // 보관 기간이 지난 묘비는 쓰기 직전에만 뺀다 (병합은 지금 시각에 의존하지 않는다)
      await pruneStoredAdditionTombstones(deps.now());
      const state = await getAdditionsState();
      const body = JSON.stringify(toCatalogDoc(state, new Date(deps.now()).toISOString()));
      const bytes = new TextEncoder().encode(body);
      if (bytes.length > SYNC_MAX_BYTES || (!opts.manual && bytes.length > CATALOG_AUTO_MAX_BYTES))
        throw stop('too_large', '책 목록 문서가 너무 커서 자동 동기화를 멈췄어요');
      const sha = hex(await deps.sha256(bytes));

      const label = sync.deviceLabel ? normalizeDeviceLabel(sync.deviceLabel) : null;
      const outcome = await putDoc(deps, body, remote ? remote.version : null, label, '/catalog');
      if (outcome.kind === 'ok') {
        if (outcome.writtenAt) await noteServerTime(db, outcome.writtenAt, 'catalog');
        return done(outcome.version, true);
      }
      // 책 목록 문서를 아직 모르는 Life Hub: 확인 필요로 만들지 않고 다음에 다시 (로컬은 그대로)
      if (outcome.kind === 'not_found')
        return finish({ status: 'retry_later', detail: 'Life Hub가 아직 책 목록 동기화를 받지 않아요 (404). 이 기기의 책 목록은 그대로예요.', dropped });
      if (outcome.kind === 'stale') {
        if (outcome.current?.sha256 === sha) return done(outcome.current.version, true);
        if (outcome.current === null) forceCreate = true;
        continue;
      }
      // 결과를 모른다: 서버 meta의 해시를 먼저 보고, 반영되지 않았다는 것을 확인한 뒤에만 다시 쓴다
      const meta = await fetchMeta(deps, '/catalog');
      if (meta === 'unknown') throw stop('retry_later', '응답을 받지 못했어요. 나중에 다시 시도해요.');
      if (meta && meta.sha256 === sha) return done(meta.version, true);
      if (meta === null) forceCreate = true;
    }
    return finish({ status: 'retry_later', detail: '다른 기기와 동시에 바뀌어 나중에 다시 시도해요 (412)', dropped });
  } catch (error) {
    if (error instanceof Stop) {
      if (error.result.status === 'too_large' || error.result.status === 'no_scope') writeCatalogConfig(deps, { blocked: error.result.status });
      const detail = error.result.status === 'too_large' && error.result.detail?.includes('(413)')
        ? '책 목록 문서가 너무 커서 자동 동기화를 멈췄어요 (413)' : error.result.detail;
      return { ...error.result, detail, dropped };
    }
    if (error instanceof LifeHubError) {
      if (error.kind === 'no_scope') {
        writeCatalogConfig(deps, { blocked: 'no_scope' });
        return finish({ status: 'no_scope', detail: error.message, dropped });
      }
      if (error.kind === 'network') return finish({ status: 'retry_later', detail: error.message, dropped });
      return finish({ status: 'error', detail: error.message, dropped });
    }
    console.error('책 목록 동기화 실패:', error);
    return finish({ status: 'error', detail: '책 목록을 동기화하는 중 오류가 났어요. 이 기기의 책 목록은 그대로예요.', dropped });
  }
}

/** 검토용으로 서버 문서를 읽는다 (GET). 404면 null. 서버 시각(F)은 올리지 않는다. 실패는 LifeHubError로. */
export async function fetchCatalogRemoteDoc(deps: Deps): Promise<CatalogRemoteDoc | null> {
  try {
    return await fetchRemote(deps);
  } catch (error) {
    if (error instanceof Stop) throw new LifeHubError('server', error.result.detail ?? '서버 문서를 가져오지 못했어요.');
    throw error;
  }
}
