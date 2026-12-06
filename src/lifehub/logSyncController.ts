/**
 * 기기 동기화를 언제 돌릴지 (life-hub docs/P6_SYNC.md 7절, design/BOOK_ENTRY.md 9.1):
 * - 문서가 둘이다: 카탈로그 추가분(catalog)과 독서 기록(logs). 한 번의 동기화는 같은 잠금 안에서 catalog → logs 차례로 돈다
 *   (기록 패스 뒤의 완독 판정이 최신 책 목록을 보게). catalog 패스가 실패해도 기록 패스는 돈다.
 * - 앱 시작과 탭이 다시 보일 때 둘 다 pull. 폴링은 하지 않는다.
 * - 기록이 바뀌면 기록만, 추가분이 바뀌면 추가분만 5초 디바운스 뒤 push(책 등록은 바로). 탭이 숨겨질 때 기다리던 것을 push.
 * - 패스는 한 번에 하나만 돈다. 도는 중에 요청이 오면 끝난 뒤 한 번 더 돈다. 병합 중에는 push하지 않는다(한 패스 안에서 순서대로).
 * - 같은 브라우저의 여러 탭은 (가능하면) Web Locks로 차례를 서고, 아니어도 서버의 412 처리로 안전하다.
 */
import { browserDeps, isConnected, mayHaveSyncScope, type Deps } from './remote';
import {
  readConfig, runLogSyncPass, setSyncEnabled, writeConfig, acknowledgeReview, STATUS_LABEL,
  type LogSyncStatus, type PassResult,
} from './logSync';
import { acknowledgeCatalogReview, readCatalogConfig, runCatalogSyncPass } from './catalogSync';
import { onAdditionsChanged, onLogsChanged } from '../domain/sync/changeSignal';
import { applyReview, type ReviewPlan } from './logSyncReview';

export type SyncDoc = 'logs' | 'catalog';
const BOTH: readonly SyncDoc[] = ['catalog', 'logs'];

export const DEBOUNCE_MS = 5000;

export interface CatalogSyncSnapshot {
  status: LogSyncStatus;
  statusLabel: string;
  detail: string | null;
  lastSuccessAt: string | null;
}

export interface LogSyncSnapshot {
  enabled: boolean;
  /** 두 문서를 합친 상태: 어느 쪽이든 확인이 필요하면(권한·검토·너무 큼·오류) 그것, 아니면 기록 문서의 상태 */
  status: LogSyncStatus;
  statusLabel: string;
  /** 상태 코드나 고정 문구 (문서·토큰·응답 본문은 없다) */
  detail: string | null;
  lastSuccessAt: string | null;
  deviceLabel: string;
  /** 책 목록(추가분) 문서만의 상태 */
  catalog: CatalogSyncSnapshot;
}

/** 확인이 필요한 상태 (설정의 Life Hub 섹션이 C가 된다), 앞일수록 먼저 보인다 */
const ATTENTION: readonly LogSyncStatus[] = ['no_scope', 'review', 'too_large', 'error'];

export interface ControllerOptions {
  deps: () => Deps;
  /** 기록 패스 */
  run?: (deps: Deps, opts: { manual?: boolean }) => Promise<PassResult>;
  /** 책 목록(추가분) 패스 */
  runCatalog?: (deps: Deps, opts: { manual?: boolean }) => Promise<PassResult>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  /** 탭 사이 차례. 없으면 바로 실행한다. */
  withLock?: <T>(fn: () => Promise<T>) => Promise<T>;
  debounceMs?: number;
}

export function createLogSyncController(options: ControllerOptions) {
  const run = options.run ?? runLogSyncPass;
  const runCatalog = options.runCatalog ?? runCatalogSyncPass;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const withLock = options.withLock ?? (<T>(fn: () => Promise<T>) => fn());
  const debounceMs = options.debounceMs ?? DEBOUNCE_MS;

  type Request = { manual: boolean; docs: Set<SyncDoc> };
  let running = false;
  let again: Request | null = null;
  let timer: unknown = null;
  /** 디바운스 타이머가 올릴 문서 */
  const pending = new Set<SyncDoc>();
  let last: { status: LogSyncStatus; detail: string | null } | null = null;
  let lastCatalog: { status: LogSyncStatus; detail: string | null } | null = null;
  const listeners = new Set<() => void>();
  let cached: LogSyncSnapshot | null = null;
  /** 지금 도는 패스(와 그 뒤에 이어 도는 것)가 모두 끝나면 풀린다 */
  let idleWaiters: Array<() => void> = [];
  const whenIdle = () => (running ? new Promise<void>((resolve) => idleWaiters.push(resolve)) : Promise.resolve());

  const compute = (): LogSyncSnapshot => {
    const deps = options.deps();
    const config = readConfig(deps);
    const catalogConfig = readCatalogConfig(deps);
    const stateOf = (result: typeof last, blocked: LogSyncStatus | null) => {
      if (!config.enabled) return { status: 'off' as LogSyncStatus, detail: null };
      if (running) return { status: 'syncing' as LogSyncStatus, detail: null };
      if (result && result.status !== 'on' && result.status !== 'off') return result;
      return { status: blocked ?? 'on', detail: null };
    };
    const logs = stateOf(last, config.blocked);
    const catalog = stateOf(lastCatalog, catalogConfig.blocked);
    const rank = (s: LogSyncStatus) => (ATTENTION.includes(s) ? ATTENTION.indexOf(s) : ATTENTION.length);
    const { status, detail } = rank(catalog.status) < rank(logs.status) ? catalog : logs;
    return {
      enabled: config.enabled, status, statusLabel: STATUS_LABEL[status], detail, lastSuccessAt: config.lastSuccessAt, deviceLabel: config.deviceLabel,
      catalog: { status: catalog.status, statusLabel: STATUS_LABEL[catalog.status], detail: catalog.detail, lastSuccessAt: catalogConfig.lastSuccessAt },
    };
  };
  const emit = () => {
    const next = compute();
    if (!cached || JSON.stringify(cached) !== JSON.stringify(next)) {
      cached = next;
      for (const l of listeners) l();
    }
  };

  /** 문서 하나의 패스. catalog 패스의 실패는 여기서 끝내고 기록 패스로 넘어간다. */
  async function runCatalogSafely(manual: boolean): Promise<void> {
    try {
      const result = await runCatalog(options.deps(), { manual });
      lastCatalog = { status: result.status, detail: result.detail };
    } catch (error) {
      console.error('책 목록 동기화 실패:', error);
      lastCatalog = { status: 'error', detail: '책 목록을 동기화하는 중 오류가 났어요. 이 기기의 책 목록은 그대로예요.' };
    }
  }

  async function trigger(manual: boolean, docs: Iterable<SyncDoc>): Promise<void> {
    if (running) {
      const merged = new Set([...(again?.docs ?? []), ...docs]);
      again = { manual: manual || (again?.manual ?? false), docs: merged };
      return;
    }
    running = true;
    emit();
    try {
      let guard = 0;
      let next: Request | null = { manual, docs: new Set(docs) };
      while (next && guard++ < 3) {
        again = null;
        const req: Request = next;
        await withLock(async () => {
          if (req.docs.has('catalog')) await runCatalogSafely(req.manual);
          if (req.docs.has('logs')) {
            const result = await run(options.deps(), { manual: req.manual });
            last = { status: result.status, detail: result.detail };
          }
        });
        next = again;
      }
    } catch (error) {
      console.error('기록 동기화 실패:', error);
      last = { status: 'error', detail: '동기화하는 중 오류가 났어요. 로컬 기록은 그대로예요.' };
    } finally {
      running = false;
      emit();
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const w of waiters) w();
    }
  }

  const clearPending = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    pending.clear();
  };
  /** 기다리던 문서를 꺼내고 타이머를 멈춘다 */
  const takePending = (): SyncDoc[] => {
    const docs = [...pending];
    clearPending();
    return docs;
  };

  return {
    snapshot(): LogSyncSnapshot {
      return (cached ??= compute());
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** 앱 시작·탭이 다시 보일 때: 두 문서 모두 */
    pull(): Promise<void> {
      if (!readConfig(options.deps()).enabled) return Promise.resolve();
      return trigger(false, [...new Set([...takePending(), ...BOTH])]);
    },
    /**
     * 로컬이 바뀌었다: 그 문서를 5초 뒤 push. immediate면 기다리지 않는다(책 등록).
     * 기다리는 동안 다른 문서가 바뀌면 함께 올린다.
     */
    markDirty(doc: SyncDoc = 'logs', opts: { immediate?: boolean } = {}): Promise<void> {
      if (!readConfig(options.deps()).enabled) return Promise.resolve();
      const docs = new Set([...pending, doc]);
      if (opts.immediate) {
        clearPending();
        return trigger(false, docs);
      }
      clearPending();
      for (const d of docs) pending.add(d);
      timer = setTimer(() => {
        timer = null;
        const due = [...pending];
        pending.clear();
        void trigger(false, due);
      }, debounceMs);
      return Promise.resolve();
    },
    /** 탭이 숨겨진다: 기다리던 push가 있으면 지금 한다 */
    flush(): Promise<void> {
      if (timer === null) return Promise.resolve();
      return trigger(false, takePending());
    },
    /**
     * 책 목록만 지금 받아 온다 (책 등록 자동 반영 전에: 다른 기기가 이미 넣은 책을 모른 채 새로 만들지 않게).
     * 받아 왔으면, 또는 이 기기가 책 목록을 동기화하지 않으면 true.
     */
    async pullCatalog(): Promise<boolean> {
      const deps = options.deps();
      if (!readConfig(deps).enabled) return true;
      await trigger(false, ['catalog']);
      await whenIdle();
      if (readCatalogConfig(deps).blocked === 'no_scope') return true;
      return lastCatalog?.status === 'on';
    },
    /** 「지금 동기화」: 두 문서 모두 */
    syncNow(): Promise<void> {
      clearPending();
      return trigger(true, BOTH);
    },
    setEnabled(enabled: boolean): void {
      setSyncEnabled(options.deps(), enabled);
      last = null;
      lastCatalog = null;
      if (!enabled) clearPending();
      emit();
      if (enabled) void trigger(true, BOTH);
    },
    setDeviceLabel(label: string): void {
      writeConfig(options.deps(), { deviceLabel: label });
      emit();
    },
    /**
     * 오래 쉰 기기의 검토(기록·책 목록 중 검토가 필요한 것)를 확인된 계획대로 적용하고, 검토 상태를 풀고, 바로 한 번 동기화한다.
     * 검토 상태를 푸는 길은 이것뿐이다. 적용이 실패하면 상태를 그대로 두고 오류를 던진다.
     */
    async completeReview(plan: ReviewPlan): Promise<void> {
      clearPending();
      await withLock(() => applyReview(plan));
      if (plan.logsInReview !== false) acknowledgeReview(options.deps());
      if (plan.catalog) acknowledgeCatalogReview(options.deps());
      last = null;
      lastCatalog = null;
      emit();
      await trigger(true, BOTH);
    },
    stop(): void {
      clearPending();
    },
  };
}

export type LogSyncController = ReturnType<typeof createLogSyncController>;

let singleton: LogSyncController | null = null;
export function getLogSyncController(): LogSyncController {
  if (!singleton) {
    singleton = createLogSyncController({
      deps: browserDeps,
      withLock: <T,>(fn: () => Promise<T>): Promise<T> => {
        const locks = (typeof navigator !== 'undefined' ? navigator.locks : undefined) as LockManager | undefined;
        return locks ? (locks.request('letterbookxd-log-sync', fn) as Promise<T>) : fn();
      },
    });
  }
  return singleton;
}

/**
 * 연결되어 있고 토큰에 동기화 권한이 있으면(또는 있을 수 있으면) 기기 동기화는 항상 켜져 있다.
 * 예전 저장값에 「꺼짐」이 남아 있으면 켬으로 바꾼다. 켰으면 true.
 */
export function ensureSyncOn(deps: Pick<Deps, 'storage'>): boolean {
  if (!isConnected(deps) || !mayHaveSyncScope(deps) || readConfig(deps).enabled) return false;
  setSyncEnabled(deps, true);
  return true;
}

let started = false;
/** 앱 시작 시 한 번: 시작 pull, 탭 보임/숨김, 기록 변경 신호를 연결한다 */
export function startLogSync(): void {
  if (started || typeof document === 'undefined') return;
  started = true;
  ensureSyncOn(browserDeps());
  const controller = getLogSyncController();
  onLogsChanged(() => void controller.markDirty('logs'));
  onAdditionsChanged(({ immediate }) => void controller.markDirty('catalog', { immediate }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void controller.pull();
    else void controller.flush();
  });
  void controller.pull();
}
