import type { LetterbookDb } from './db';

// 진행도를 바꾸는 모든 쓰기의 시각 규칙 (life-hub docs/P6_SYNC.md 6절):
// max(지금, 마지막으로 본 서버 written_at + 1ms, 이 기기의 직전 값 + 1ms).
// 값은 이 기기 전용 settings 테이블에 둔다 (백업에 들어가지 않는다).

// 서버 시각은 문서별로 따로 기억한다: server = 기록 문서, catalogServer = 카탈로그 추가분 문서 (design/BOOK_ENTRY.md 2.4).
// 도장은 둘 중 늦은 값을 바닥으로 쓰고(같은 서버 시계), 180일 검토의 F는 각 문서의 값만 쓴다.

const CLOCK_KEY = 'sync.clock';
interface ClockRow { last: string | null; server: string | null; catalogServer: string | null }
export type SyncDocKind = 'logs' | 'catalog';
const FIELD: Record<SyncDocKind, 'server' | 'catalogServer'> = { logs: 'server', catalog: 'catalogServer' };

let nowOverride: (() => number) | null = null;
/** 테스트용: 시계를 고정한다. null이면 되돌린다. */
export function setNowForTests(fn: (() => number) | null): void {
  nowOverride = fn;
}
export const nowMs = () => (nowOverride ? nowOverride() : Date.now());

const parse = (iso: string | null) => (iso ? Date.parse(iso) : NaN);

/** 순수 계산 */
export function computeStamp(now: number, serverWrittenAt: string | null, lastStamp: string | null): string {
  let t = now;
  const s = parse(serverWrittenAt);
  if (Number.isFinite(s)) t = Math.max(t, s + 1);
  const l = parse(lastStamp);
  if (Number.isFinite(l)) t = Math.max(t, l + 1);
  return new Date(t).toISOString();
}

async function readClock(db: LetterbookDb): Promise<ClockRow> {
  const row = await db.settings.get(CLOCK_KEY);
  const v = (row?.value ?? {}) as Partial<ClockRow>;
  const str = (x: unknown) => (typeof x === 'string' ? x : null);
  return { last: str(v.last), server: str(v.server), catalogServer: str(v.catalogServer) };
}

/** 두 문서 중 늦은 서버 시각 */
function laterServer(clock: ClockRow): string | null {
  const a = parse(clock.server);
  const b = parse(clock.catalogServer);
  if (!Number.isFinite(b)) return clock.server;
  if (!Number.isFinite(a)) return clock.catalogServer;
  return a >= b ? clock.server : clock.catalogServer;
}

/** 다음 도장. db.settings를 포함한 읽기/쓰기 트랜잭션 안에서 부른다. */
export async function nextStamp(db: LetterbookDb): Promise<string> {
  const clock = await readClock(db);
  const stamp = computeStamp(nowMs(), laterServer(clock), clock.last);
  await db.settings.put({ key: CLOCK_KEY, value: { ...clock, last: stamp } });
  return stamp;
}

/** 그 문서에서 본 서버 written_at 중 가장 늦은 것을 기억한다. */
export async function noteServerTime(db: LetterbookDb, writtenAt: string, doc: SyncDocKind = 'logs'): Promise<void> {
  if (!Number.isFinite(Date.parse(writtenAt))) return;
  const clock = await readClock(db);
  const field = FIELD[doc];
  const seen = clock[field];
  if (seen && Date.parse(seen) >= Date.parse(writtenAt)) return;
  await db.settings.put({ key: CLOCK_KEY, value: { ...clock, [field]: writtenAt } });
}

/**
 * F: 이 기기가 본 가장 최근 서버 written_at (ms). 아직 서버 시각을 본 적이 없으면 null.
 * 180일 검토 규칙이 "마지막 동기화 이후 바뀌지 않은 항목"을 가리는 기준이다.
 */
export async function readServerFloor(db: LetterbookDb, doc: SyncDocKind = 'logs'): Promise<number | null> {
  const clock = await readClock(db);
  const ms = parse(clock[FIELD[doc]]);
  return Number.isFinite(ms) ? ms : null;
}
