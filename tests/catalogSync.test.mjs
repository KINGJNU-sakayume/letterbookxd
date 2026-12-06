// 카탈로그 추가분 기기 동기화 (S3): /letterbookxd/v1/sync/catalog. 지어낸 데이터만 쓰고, 실제 Life Hub에는 요청하지 않는다.
import './setup.mjs';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  getDb, selectDbForTests, resetDbForTests, setBundledCatalogLoader, setNowForTests, getCatalog, mutateCatalog, replaceCatalogOverride,
  writeAdditions, getAdditionsState, applyIncomingAdditions, additionKey, setSyncEnabled, writeConfig, readConfig,
  runCatalogSyncPass, runLogSyncPass, readCatalogConfig, writeCatalogConfig, createLogSyncController, prepareReview,
  readServerFloor, noteServerTimeForTests, nextStamp, findStaleAdditionRemovals, summarizeAdditionsMerge, onAdditionsChanged,
  buildCatalogRefs, catalogRefs, REF_BODY_MAX, STALE_AFTER_MS, CATALOG_AUTO_MAX_BYTES, MAX_ATTEMPTS,
} from '../.test-dist/app.js';
import { createFakeSyncServer } from './fakeSyncServer.mjs';

const T0 = '2026-01-01T00:00:00.000Z';
const DAY = 86_400_000;
const TOKENS_KEY = 'letterbookxd.lifehub.tokens.v1';
const BUNDLED = {
  version: 1,
  works: [{ id: 'w1', title: '번들 작품', author: '가상 작가', original_excerpt: '', representative_cover_url: null, series_id: null, series_order: null, created_at: T0 }],
  editions: [{ id: 'e1', work_id: 'w1', publisher: '가상출판', isbn: '9780000000002', excerpt: null, cover_url: '', volume_number: '', page_count: 100, created_at: T0 }],
  series: [],
  authors: [],
};
const HUB = { source: { type: 'life_hub', proposalKey: 'claude:fake-key-0001', hubId: 'hub-0001' } };
const W = 'aaaaaaaa-0000-5000-8000-000000000001';
const E = 'aaaaaaaa-0000-5000-8000-000000000002';
const addWork = (id = W, extra = {}) => ({
  kind: 'work', id, meta: HUB,
  row: { id, title: `추가 작품 ${id.slice(-2)}`, author: '가상 작가', original_excerpt: '', representative_cover_url: null, series_id: null, series_order: null, created_at: T0, ...extra },
});
const addEdition = (id = E, work_id = W, extra = {}) => ({
  kind: 'edition', id, meta: { ...HUB, biblio: 'needed' },
  row: { id, work_id, publisher: '가상출판', isbn: '', excerpt: null, cover_url: '', volume_number: '', page_count: 0, created_at: T0, ...extra },
});

let clock;
let server;
let bundled;
const tick = (ms = 60_000) => { clock += ms; };

function memory() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), has: (k) => m.has(k) };
}
function makeDevice(name, { scope = 'letterbookxd:inbox letterbookxd:sync' } = {}) {
  const storage = memory();
  const deps = {
    storage, session: memory(), now: () => clock,
    random: (n) => new Uint8Array(n).fill(1),
    sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()),
    fetch: (url, init) => server.fetch(url, init),
  };
  storage.setItem(TOKENS_KEY, JSON.stringify({ access_token: 'access-synthetic', access_expires_at: clock + 1e12, refresh_token: 'refresh-synthetic', scope }));
  setSyncEnabled(deps, true);
  return { name, deps, storage };
}
/** 이 기기의 IndexedDB로 바꾼다 (카탈로그 캐시도 버린다) */
async function on(dev) {
  selectDbForTests(dev.name);
  setBundledCatalogLoader(async () => structuredClone(bundled));
  return dev;
}
const sync = async (dev, opts) => { await on(dev); return runCatalogSyncPass(dev.deps, opts); };
const keys = async (dev) => { await on(dev); return (await getAdditionsState()).rows.map((r) => r.key).sort(); };
const lastCatalogDoc = () => server.catalog.docs().at(-1);

beforeEach(async () => {
  clock = Date.parse('2026-06-01T00:00:00.000Z');
  setNowForTests(() => clock);
  server = createFakeSyncServer({ now: () => clock });
  bundled = structuredClone(BUNDLED);
  for (const name of ['devA', 'devB', 'letterbookxd']) { selectDbForTests(name); await resetDbForTests(); }
  setBundledCatalogLoader(async () => structuredClone(bundled));
});

test('첫 동기화는 If-None-Match: *, 문서는 app·doc:catalog·version 1·rows·tombstones (logs 없음)', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork(), addEdition()] });
  const r = await sync(a);
  assert.equal(r.status, 'on');
  assert.equal(r.pushed, true);
  assert.equal(server.catalog.puts[0].ifNoneMatch, '*');
  const doc = lastCatalogDoc();
  assert.deepEqual(Object.keys(doc).sort(), ['app', 'doc', 'exportedAt', 'rows', 'tombstones', 'version']);
  assert.equal(doc.app, 'letterbookxd');
  assert.equal(doc.doc, 'catalog');
  assert.equal(doc.version, 1);
  assert.deepEqual(doc.rows.map((row) => row.key).sort(), [additionKey('edition', E), additionKey('work', W)]);
  assert.equal(readCatalogConfig(a.deps).version, 1);
  // 두 번째 패스는 더할 것이 없어 PUT하지 않는다
  assert.equal((await sync(a)).pushed, false);
  assert.equal(server.catalog.puts.length, 1);
});

test('catalog 문서 쓰기가 기록 문서의 version·내용을 바꾸지 않는다, 반대도', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  await sync(a);
  assert.equal(server.versions.length, 0, '기록 문서는 그대로');
  await runLogSyncPass(a.deps);
  assert.equal(server.versions.length, 1);
  assert.equal(server.catalog.versions.length, 1, 'catalog 문서는 그대로');
  assert.ok(!('rows' in server.docs()[0]));
  assert.equal(readConfig(a.deps).version, 1);
  assert.equal(readCatalogConfig(a.deps).version, 1);
});

test('수렴: 한 기기에서 더한 책이 다른 기기에 보이고, 지우면 다른 기기에서도 사라지며 그 책의 기록은 남는다', async () => {
  const a = makeDevice('devA');
  const b = makeDevice('devB');
  await on(a); await writeAdditions({ puts: [addWork(), addEdition()] }); await sync(a);
  tick();
  await sync(b);
  assert.deepEqual(await keys(b), [additionKey('edition', E), additionKey('work', W)]);
  await on(b);
  assert.ok((await getCatalog()).works.some((w) => w.id === W), 'B의 유효 카탈로그에 보인다');
  // A에 이 책의 기록이 있다
  await on(a);
  await getDb().logs.put({ id: 'log-synthetic-1', logType: 'volume', volumeId: `vol-${E}`, editionSetId: `${W}::가상출판`, workId: W, readingState: 'reading' });

  tick();
  await on(b);
  await mutateCatalog((d) => { d.works = d.works.filter((w) => w.id !== W); d.editions = d.editions.filter((e) => e.work_id !== W); });
  await sync(b);
  tick();
  await sync(a);
  assert.deepEqual(await keys(a), []);
  await on(a);
  assert.ok(!(await getCatalog()).works.some((w) => w.id === W));
  assert.equal(await getDb().logs.count(), 1, '기록은 지우지 않는다');
  assert.deepEqual((await getAdditionsState()).tombstones.map((t) => t.reason), ['deleted', 'deleted']);
});

test('오프라인에서 같은 책을 각각 고치면 늦은 쪽이 이기고 두 기기가 같아진다', async () => {
  const a = makeDevice('devA');
  const b = makeDevice('devB');
  await on(a); await writeAdditions({ puts: [addWork()] }); await sync(a);
  await sync(b);
  tick(); await on(a); await writeAdditions({ puts: [addWork(W, { title: '먼저 고친 제목' })] });
  tick(); await on(b); await writeAdditions({ puts: [addWork(W, { title: '나중에 고친 제목' })] });
  await sync(a); await sync(b); await sync(a);
  for (const dev of [a, b]) {
    await on(dev);
    assert.equal((await getAdditionsState()).rows[0].row.title, '나중에 고친 제목');
  }
});

test('서버 문서가 비었거나 다른 문서여도 로컬 추가분을 지우지 않는다', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  server.catalog.commit(JSON.stringify({ app: 'letterbookxd', version: 2, logs: [] }));
  const bad = await sync(a);
  assert.equal(bad.status, 'error');
  assert.deepEqual(await keys(a), [additionKey('work', W)]);
  server.catalog.commit(JSON.stringify({ app: 'letterbookxd', doc: 'catalog', version: 1, exportedAt: T0, rows: [], tombstones: [] }));
  const ok = await sync(a);
  assert.equal(ok.status, 'on');
  assert.deepEqual(await keys(a), [additionKey('work', W)]);
  assert.equal(lastCatalogDoc().rows.length, 1, '빈 서버 문서에 로컬 행을 올린다');
});

test('서버 문서의 잘못된 행은 버리고 개수를 알려 준다', async () => {
  const a = await on(makeDevice('devA'));
  server.catalog.commit(JSON.stringify({ app: 'letterbookxd', doc: 'catalog', version: 1, exportedAt: T0, rows: [{ key: 'work:x' }, 7], tombstones: [{ key: 'q' }] }));
  const r = await sync(a);
  assert.equal(r.status, 'on');
  assert.equal(r.dropped, 3);
  assert.deepEqual(await keys(a), []);
});

test('412: 최대 3회까지만 다시 시도하고 "나중에 재시도", 로컬은 그대로', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  const empty = () => JSON.stringify({ app: 'letterbookxd', doc: 'catalog', version: 1, exportedAt: T0, rows: [], tombstones: [] });
  server.catalog.commit(empty());
  server.catalog.beforePut = (s) => s.commit(empty());
  const r = await sync(a);
  assert.equal(r.status, 'retry_later');
  assert.equal(server.catalog.puts.length, MAX_ATTEMPTS);
  assert.deepEqual(await keys(a), [additionKey('work', W)]);
});

test('응답 유실: 서버 meta의 sha256이 보낸 바이트와 같으면 다시 쓰지 않는다', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  server.catalog.nextPut = 'lose-response';
  const r = await sync(a);
  assert.equal(r.status, 'on');
  assert.equal(server.catalog.versions.length, 1);
  assert.equal(server.catalog.puts.length, 1);
});

test('5xx로 결과를 모르면 meta를 먼저 보고, 반영 안 됐으면 다시 쓴다', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  server.catalog.nextPut = 'status:500';
  const r = await sync(a);
  assert.equal(r.status, 'on');
  assert.equal(server.catalog.versions.length, 1);
  assert.equal(server.catalog.puts.length, 2);
});

test('900 KiB를 넘으면 자동 push를 멈추고 too_large, 로컬 그대로, 「지금 동기화」는 1 MiB까지 시도', async () => {
  const a = await on(makeDevice('devA'));
  const long = '가'.repeat(5000); // 15 KB (UTF-8)
  const puts = Array.from({ length: 62 }, (_, i) => addWork(`work-${String(i).padStart(3, '0')}`, { description: long }));
  await writeAdditions({ puts });
  const r = await sync(a);
  assert.equal(r.status, 'too_large');
  assert.equal(server.catalog.puts.length, 0, '보내지 않는다');
  assert.equal(readCatalogConfig(a.deps).blocked, 'too_large');
  assert.equal((await keys(a)).length, 62);
  assert.equal((await sync(a)).status, 'too_large', '자동으로는 다시 시도하지 않는다');
  assert.equal(server.catalog.puts.length, 0);
  const manual = await sync(a, { manual: true });
  assert.equal(manual.status, 'on', '1 MiB 아래면 수동으로는 올린다');
  assert.ok(Buffer.byteLength(server.catalog.versions[0].body) > CATALOG_AUTO_MAX_BYTES);
  assert.equal(readCatalogConfig(a.deps).blocked, null);
});

test('413: 자동 push를 멈추고 로컬은 그대로', async () => {
  server = createFakeSyncServer({ now: () => clock, catalogMaxBytes: 200 });
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  const r = await sync(a);
  assert.equal(r.status, 'too_large');
  assert.match(r.detail, /책 목록.*413/);
  assert.equal(readCatalogConfig(a.deps).blocked, 'too_large');
  assert.deepEqual(await keys(a), [additionKey('work', W)]);
});

test('insufficient_scope: 토큰을 지우지 않고 "권한 없음"만, 추가분은 이 기기에 그대로', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  server.scopeMode = 'inbox-only';
  const r = await sync(a);
  assert.equal(r.status, 'no_scope');
  assert.ok(a.storage.getItem(TOKENS_KEY), '토큰은 남는다');
  assert.equal(readCatalogConfig(a.deps).blocked, 'no_scope');
  assert.deepEqual(await keys(a), [additionKey('work', W)]);
});

test('네트워크 실패: 로컬 보존, 나중에 재시도', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  server.failNext = 'GET/catalog';
  const r = await sync(a);
  assert.equal(r.status, 'retry_later');
  assert.deepEqual(await keys(a), [additionKey('work', W)]);
});

test('책 목록 문서를 모르는 Life Hub(404)는 확인 필요가 아니라 나중에 재시도, 로컬은 그대로', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  server.catalogEnabled = false;
  const r = await sync(a);
  assert.equal(r.status, 'retry_later');
  assert.match(r.detail, /404/);
  assert.equal(readCatalogConfig(a.deps).blocked, null);
  assert.deepEqual(await keys(a), [additionKey('work', W)]);
  server.catalogEnabled = true;
  assert.equal((await sync(a)).status, 'on');
});

test('번들 승격: 번들에 같은 id가 생기면 promoted 묘비, 오래된 편집본 기기에서는 스냅샷으로 보인다', async () => {
  const a = makeDevice('devA');
  const b = makeDevice('devB');
  await on(a); await writeAdditions({ puts: [addWork(), addEdition()] }); await sync(a);
  await sync(b);
  // B는 승격 전 번들로 만든 편집본을 쓰고 있다 (w1만 있음)
  await on(b);
  await replaceCatalogOverride({ catalog: structuredClone(BUNDLED), baseHash: 'old-bundle', updatedAt: T0 });
  // 새 배포: 추가분 작품·판본이 번들에 들어갔다 (내보내기가 id를 그대로 내보낸다)
  tick();
  bundled.works.push({ ...addWork().row, title: '번들로 들어간 제목' });
  bundled.editions.push(addEdition().row);
  await sync(a);
  await on(a);
  const stateA = await getAdditionsState();
  assert.deepEqual(stateA.rows, []);
  assert.deepEqual(stateA.tombstones.map((t) => [t.key, t.reason]).sort(), [[additionKey('edition', E), 'promoted'], [additionKey('work', W), 'promoted']]);
  assert.equal((await getCatalog()).works.find((w) => w.id === W).title, '번들로 들어간 제목', 'A는 번들 행');
  assert.ok(lastCatalogDoc().tombstones.every((t) => t.reason === 'promoted' && t.row));
  tick();
  await sync(b);
  await on(b);
  assert.deepEqual((await getAdditionsState()).rows, []);
  const seenOnB = (await getCatalog()).works.find((w) => w.id === W);
  assert.ok(seenOnB, '편집본에 없는 승격 행도 사라지지 않는다');
  assert.equal(seenOnB.title, '추가 작품 01');
});

test('ISBN만 같은 번들 판본은 자동 정리하지 않는다', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork(), addEdition(E, W, { isbn: '9780000000002' })] });
  await sync(a);
  assert.deepEqual(await keys(a), [additionKey('edition', E), additionKey('work', W)]);
  assert.deepEqual(lastCatalogDoc().tombstones, []);
});

test('오래된 묘비는 쓰기 직전에만 빠진다', async () => {
  const a = await on(makeDevice('devA'));
  await writeAdditions({ puts: [addWork()] });
  await writeAdditions({ deletes: [{ kind: 'work', id: W }] });
  await sync(a);
  assert.equal(lastCatalogDoc().tombstones.length, 1);
  clock += STALE_AFTER_MS + DAY;
  writeCatalogConfig(a.deps, { lastSuccessAt: new Date(clock).toISOString() });
  await on(a); await writeAdditions({ puts: [addWork('work-new')] });
  await sync(a);
  assert.equal(lastCatalogDoc().tombstones.length, 0);
  assert.equal((await getAdditionsState()).tombstones.length, 0);
});

test('서버 시각은 문서별: catalog 문서의 F는 기록 문서 동기화로 올라가지 않는다', async () => {
  const a = await on(makeDevice('devA'));
  const db = getDb();
  await db.transaction('rw', db.settings, () => noteServerTimeForTests(db, '2026-05-01T00:00:00.000Z'));
  assert.equal(await readServerFloor(db, 'catalog'), null);
  await db.transaction('rw', db.settings, () => noteServerTimeForTests(db, '2026-05-02T00:00:00.000Z', 'catalog'));
  assert.equal(await readServerFloor(db, 'catalog'), Date.parse('2026-05-02T00:00:00.000Z'));
  assert.equal(await readServerFloor(db, 'logs'), Date.parse('2026-05-01T00:00:00.000Z'), '도장을 찍어도 기록 쪽 값은 그대로');
  // 도장은 두 문서 중 늦은 서버 시각보다 늦다
  clock = Date.parse('2026-04-01T00:00:00.000Z');
  const stamp = await db.transaction('rw', db.settings, () => nextStamp(db));
  assert.equal(stamp, '2026-05-02T00:00:00.001Z');
  assert.equal(await readServerFloor(db, 'catalog'), Date.parse('2026-05-02T00:00:00.000Z'), 'nextStamp가 catalogServer를 지우지 않는다');
  void a;
});

test('180일 검토(순수): F 이하이고 서버에 없는 항목만 지울 후보, F 이후 편집은 남긴다, F는 catalog 문서 값만', () => {
  const row = (id, updatedAt) => ({ key: `work:${id}`, kind: 'work', id, updatedAt, meta: HUB, row: { ...addWork(id).row } });
  const local = { rows: [row('old', '2026-01-01T00:00:00.000Z'), row('new', '2026-03-01T00:00:00.000Z'), row('kept', '2026-01-01T00:00:00.000Z')], tombstones: [] };
  const remote = { rows: [row('kept', '2026-01-01T00:00:00.000Z')], tombstones: [] };
  const F = Date.parse('2026-02-01T00:00:00.000Z');
  assert.deepEqual(findStaleAdditionRemovals(local, remote, F).rows.map((r) => r.id), ['old']);
  assert.deepEqual(summarizeAdditionsMerge({ rows: local.rows.filter((r) => r.id !== 'old') }, remote), { added: 0, updated: 0, removed: 0 });
  // 기록 문서의 F(더 늦음)를 썼다면 아직 올라가지 않은 'new'까지 지웠을 것이다
  assert.deepEqual(findStaleAdditionRemovals(local, remote, Date.parse('2026-04-01T00:00:00.000Z')).rows.map((r) => r.id).sort(), ['new', 'old']);
});

test('180일: catalog 문서도 검토를 요구하고, 검토 뒤 지워진 추가분의 기록은 남는다', async () => {
  const a = makeDevice('devA');
  const b = makeDevice('devB');
  await on(a); await writeAdditions({ puts: [addWork(), addWork('work-other')] }); await sync(a);
  await sync(b);
  await on(b);
  await getDb().logs.put({ id: 'log-synthetic-2', logType: 'volume', volumeId: 'vol-x', editionSetId: `${W}::가상출판`, workId: W, readingState: 'reading' });
  // A가 W를 지우고, 그 묘비가 180일 넘게 지나 서버에서 정리된 뒤 B가 돌아온다
  tick(); await on(a); await writeAdditions({ deletes: [{ kind: 'work', id: W }] }); await sync(a);
  clock += STALE_AFTER_MS + 2 * DAY;
  await on(a); await writeAdditions({ puts: [addWork('work-late')] });
  writeCatalogConfig(a.deps, { lastSuccessAt: new Date(clock).toISOString() });
  await sync(a);
  assert.ok(!lastCatalogDoc().tombstones.some((t) => t.id === W), '서버에서 묘비가 정리됐다');

  const r = await sync(b);
  assert.equal(r.status, 'review');
  assert.equal(readCatalogConfig(b.deps).blocked, 'review');
  assert.deepEqual(await keys(b), [additionKey('work', W), additionKey('work', 'work-other')], '검토 전에는 아무것도 바꾸지 않는다');

  await on(b);
  const plan = await prepareReview(b.deps);
  assert.equal(plan.logsInReview, false, '기록 쪽은 검토가 필요 없다');
  assert.deepEqual(plan.catalog.removals.rows.map((x) => x.id), [W]);
  assert.equal(plan.catalog.summary.added, 1);
  await createLogSyncController({ deps: () => b.deps }).completeReview(plan);
  assert.equal(readCatalogConfig(b.deps).blocked, null);
  assert.deepEqual(await keys(b), [additionKey('work', 'work-late'), additionKey('work', 'work-other')]);
  await on(b);
  assert.equal((await getDb().logs.get('log-synthetic-2')).workId, W, '기록은 남는다');
  assert.equal((await getDb().additionTombstones.count()), 0, '검토는 묘비를 남기지 않는다');
});

test('컨트롤러: 한 번의 동기화는 catalog → logs 차례, catalog가 실패해도 기록 패스는 돈다', async () => {
  const a = await on(makeDevice('devA'));
  const order = [];
  const ok = { status: 'on', detail: null, dropped: 0, pushed: false };
  let failCatalog = true;
  const c = createLogSyncController({
    deps: () => a.deps,
    run: async () => { order.push('logs'); return ok; },
    runCatalog: async () => { order.push('catalog'); if (failCatalog) throw new Error('synthetic'); return ok; },
  });
  await c.syncNow();
  assert.deepEqual(order, ['catalog', 'logs']);
  assert.equal(c.snapshot().catalog.status, 'error');
  assert.equal(c.snapshot().status, 'error', '확인이 필요한 쪽이 합친 상태가 된다');
  failCatalog = false;
  order.length = 0;
  await c.pull();
  assert.deepEqual(order, ['catalog', 'logs']);
  assert.equal(c.snapshot().status, 'on');
});

test('컨트롤러: 문서별 dirty — 기록이 바뀌면 기록만, 추가분이 바뀌면 추가분만, 책 등록은 바로', async () => {
  const a = await on(makeDevice('devA'));
  const order = [];
  const ok = { status: 'on', detail: null, dropped: 0, pushed: false };
  const timers = [];
  const c = createLogSyncController({
    deps: () => a.deps,
    run: async () => { order.push('logs'); return ok; },
    runCatalog: async () => { order.push('catalog'); return ok; },
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length - 1; },
    clearTimer: (id) => { timers[id] = { fn: () => {}, ms: -1 }; },
  });
  c.markDirty('logs');
  timers.at(-1).fn();
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.deepEqual(order, ['logs']);
  order.length = 0;
  c.markDirty('catalog');
  await c.flush();
  assert.deepEqual(order, ['catalog']);
  order.length = 0;
  c.markDirty('logs'); c.markDirty('catalog');
  timers.at(-1).fn();
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.deepEqual(order, ['catalog', 'logs'], '기다리는 동안 둘 다 바뀌면 함께, catalog 먼저');
  order.length = 0;
  await c.markDirty('catalog', { immediate: true });
  assert.deepEqual(order, ['catalog']);
});

test('추가분 변경 신호: 로컬 쓰기와 백업 불러오기는 알리고, 동기화 반영은 알리지 않는다', async () => {
  await on(makeDevice('devA'));
  const seen = [];
  const off = onAdditionsChanged((o) => seen.push(o.immediate));
  try {
    await writeAdditions({ puts: [addWork()] });
    await writeAdditions({ puts: [addWork('work-2')] }, { immediate: true });
    await mutateCatalog((d) => { d.works.find((w) => w.id === W).title = '고친 제목'; });
    await mutateCatalog((d) => { d.works.find((w) => w.id === 'w1').title = '번들 작품 고침'; }); // 편집본만: 알리지 않는다
    const row = (await getAdditionsState()).rows[0];
    await applyIncomingAdditions({ rows: [{ ...row, updatedAt: new Date(clock + DAY).toISOString(), row: { ...row.row, title: '서버' } }] }, { fromSync: true });
    await applyIncomingAdditions({ rows: [{ ...row, updatedAt: new Date(clock + 2 * DAY).toISOString(), row: { ...row.row, title: '백업' } }] });
    assert.deepEqual(seen, [false, true, false, false]);
  } finally {
    off();
  }
});

test('refs: 추가분 작품 포함, 제목 200자까지 자르지 않음, 넘는 항목·32,768자 넘는 부분은 건너뛴다', () => {
  const title200 = '가'.repeat(200);
  const works = [
    { id: W, title: title200, author: '가상 작가', editions: [{ id: E, volume_number: null, publisher: '가상출판' }] },
    { id: 'w-long', title: '가'.repeat(201), author: '가상 작가', editions: [] },
    { id: 'w-author', title: '긴 지은이', author: '나'.repeat(101), editions: [] },
  ];
  const refs = buildCatalogRefs(works);
  assert.deepEqual(refs.works.map((w) => w.id), [W]);
  assert.equal(refs.works[0].label, title200, '자르지 않는다');
  assert.equal(refs.usage.skipped, 2);
  assert.deepEqual(catalogRefs(works).works, refs.works);

  // 판본 목록: 본문(revision 포함)이 32,768자를 넘기 전에 멈춘다
  const many = Array.from({ length: 400 }, (_, i) => ({
    id: `aaaaaaaa-0000-5000-8000-${String(i).padStart(12, '0')}`, title: `가상 작품 ${i}`, author: '가상 작가',
    editions: [{ id: `bbbbbbbb-0000-5000-8000-${String(i).padStart(12, '0')}`, volume_number: '1', publisher: '가상출판사' }],
  }));
  const big = buildCatalogRefs(many);
  const body = JSON.stringify({ revision: Date.now(), items: big.editions });
  assert.ok(body.length <= REF_BODY_MAX, `본문 ${body.length}자`);
  assert.ok(big.editions.length < 400 && big.editions.length > 250);
  assert.equal(big.usage.skipped, 400 - big.editions.length);
  assert.ok(big.usage.ratio > 0.99 && big.usage.ratio <= 1);
  const small = buildCatalogRefs(many.slice(0, 100));
  assert.equal(small.usage.skipped, 0);
  assert.ok(small.usage.ratio < 0.7);
});
