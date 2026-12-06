// 카탈로그 추가분 저장소 (S2): Dexie v4, 합성, 관리 화면 쓰기 나누기, 백업 반영, 조용한 갱신. 지어낸 데이터만 쓴다.
import './setup.mjs';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import Dexie from 'dexie';
import {
  resetDbForTests, closeDbForTests, getDb, setBundledCatalogLoader, getCatalog, getCatalogStatus, getCatalogOverride,
  replaceCatalogOverride, discardCatalogEdits, seriesInfoForWork, updateWork, deleteWork, insertEdition, insertWork, mutateCatalog,
  writeAdditions, applyIncomingAdditions, getAdditionsState, getAdditionWorkSources, additionKey, useCatalogStore, DB_NAME, LetterbookDb,
  serializeCatalog,
} from '../.test-dist/app.js';

const T = '2026-01-01T00:00:00.000Z';
const BUNDLED = {
  version: 1,
  works: [{ id: 'w1', title: '가 작품', author: '가상 작가', original_excerpt: '', representative_cover_url: null, series_id: 's1', series_order: 1, created_at: T }],
  editions: [{ id: 'e1', work_id: 'w1', publisher: '가상출판', isbn: '9780000000002', excerpt: null, cover_url: '', volume_number: '', page_count: 100, created_at: T }],
  series: [{ id: 's1', title: '가상 시리즈', author: '가상 작가', created_at: T }],
  authors: [],
};
const HUB = { source: { type: 'life_hub', proposalKey: 'claude:fake-key-0001', hubId: 'hub-0001' } };
const addWork = (id, extra = {}) => ({
  kind: 'work', id, meta: HUB,
  row: { id, title: `추가 작품 ${id}`, author: '가상 작가', original_excerpt: '', representative_cover_url: null, series_id: 's1', series_order: 2, created_at: T, ...extra },
});
const addEdition = (id, work_id) => ({
  kind: 'edition', id, meta: { ...HUB, biblio: 'needed' },
  row: { id, work_id, publisher: '가상출판', isbn: '', excerpt: null, cover_url: '', volume_number: '', page_count: 0, created_at: T },
});

beforeEach(async () => {
  await resetDbForTests();
  setBundledCatalogLoader(async () => structuredClone(BUNDLED));
});

test('Dexie v3 → v4 업그레이드: 기록·묘비·설정·편집본은 그대로, 빈 추가분 테이블이 생긴다', async () => {
  closeDbForTests();
  await Dexie.delete(DB_NAME);
  const v3 = new Dexie(DB_NAME);
  v3.version(1).stores({ logs: 'id, logType, volumeId, editionSetId, workId, seriesId', catalogOverride: 'key' });
  v3.version(2).stores({ settings: 'key' });
  v3.version(3).stores({ tombstones: 'id, targetKey' });
  await v3.open();
  await v3.table('logs').put({ id: 'log-1', logType: 'volume', volumeId: 'v1' });
  await v3.table('tombstones').put({ id: 't-1', targetKey: 'volume:v9', deletedAt: T, supersededBy: null });
  await v3.table('settings').put({ key: 'k', value: 1 });
  await v3.table('catalogOverride').put({ key: 'current', catalog: BUNDLED, baseHash: 'h', updatedAt: T });
  v3.close();

  const db = getDb();
  await db.open();
  assert.equal(db.verno, 4);
  assert.equal((await db.logs.get('log-1')).volumeId, 'v1');
  assert.equal(await db.tombstones.count(), 1);
  assert.equal((await db.settings.get('k')).value, 1);
  assert.equal((await db.catalogOverride.get('current')).baseHash, 'h');
  assert.equal(await db.additions.count(), 0);
  assert.equal(await db.additionTombstones.count(), 0);
});

test('v3 코드로 v4 DB 열기 (되돌리기): 열리고 기록을 읽는다', async () => {
  const db = getDb();
  await db.logs.put({ id: 'log-1', logType: 'volume', volumeId: 'v1' });
  await writeAdditions({ puts: [addWork('w-add')] });
  closeDbForTests();
  const v3 = new Dexie(DB_NAME);
  v3.version(1).stores({ logs: 'id, logType, volumeId, editionSetId, workId, seriesId', catalogOverride: 'key' });
  v3.version(2).stores({ settings: 'key' });
  v3.version(3).stores({ tombstones: 'id, targetKey' });
  await v3.open();
  assert.equal((await v3.table('logs').get('log-1')).volumeId, 'v1');
  v3.close();
  assert.equal((await new LetterbookDb(DB_NAME).additions.count()), 1, '다시 새 코드로 열면 추가분이 그대로');
});

test('추가분 쓰기 뒤 getCatalog·seriesInfoForWork·내보내기가 새 행을 보고, 편집본은 생기지 않는다', async () => {
  await writeAdditions({ puts: [addWork('w-add'), addEdition('e-add', 'w-add')] });
  const c = await getCatalog();
  assert.deepEqual(c.works.map((w) => w.id), ['w-add', 'w1']);
  assert.deepEqual(c.editions.map((e) => e.id), ['e-add', 'e1']);
  assert.deepEqual((await seriesInfoForWork('w1')).workIds.sort(), ['w-add', 'w1']);
  assert.match(serializeCatalog(c), /추가 작품 w-add/);
  assert.equal(await getCatalogOverride(), null);
  const st = await getCatalogStatus();
  assert.equal(st.edited, false);
  assert.deepEqual(st.additions, { works: 1, editions: 1, biblioNeeded: 1 });
  assert.equal((await getAdditionWorkSources()).get('w-add'), 'life_hub');
  const row = await getDb().additions.get('work:w-add');
  assert.ok(Date.parse(row.updatedAt) > 0, '도장이 찍힌다');
});

test('편집본이 있어도 추가분이 보이고, 편집본을 버려도 추가분은 남는다. stale은 추가분으로 켜지지 않는다', async () => {
  await updateWork('w1', { title: '고친 가 작품' });
  await writeAdditions({ puts: [addWork('w-add')] });
  assert.equal((await getCatalogStatus()).edited, true);
  assert.equal((await getCatalogStatus()).stale, false);
  assert.deepEqual((await getCatalog()).works.map((w) => w.title).sort(), ['고친 가 작품', '추가 작품 w-add']);
  assert.equal((await getCatalogOverride()).catalog.works.some((w) => w.id === 'w-add'), false, '편집본에 추가분이 복사되지 않는다');
  await discardCatalogEdits();
  assert.deepEqual((await getCatalog()).works.map((w) => w.id), ['w-add', 'w1']);
});

test('관리 화면 라우팅: 추가분 작품 고치기는 추가분 행, 기반은 편집본, 같아지면 편집본 삭제', async () => {
  await writeAdditions({ puts: [addWork('w-add'), addEdition('e-add', 'w-add')] });
  await updateWork('w-add', { title: '고친 추가 작품', genre: null });
  assert.equal(await getCatalogOverride(), null, '추가분만 고치면 편집본이 생기지 않는다');
  const r = await getDb().additions.get('work:w-add');
  assert.equal(r.row.title, '고친 추가 작품');
  assert.deepEqual(r.meta, HUB, 'meta 유지');

  await updateWork('w1', { title: '잠깐 고침' });
  assert.ok(await getCatalogOverride());
  await updateWork('w1', { title: '가 작품' });
  assert.equal(await getCatalogOverride(), null, '번들과 같아지면 편집본이 지워진다');
});

test('관리 화면 라우팅: 추가분 작품에 붙인 판본은 추가분(admin), 기반 작품에 붙인 판본·새 작품은 편집본', async () => {
  await writeAdditions({ puts: [addWork('w-add')] });
  const e1 = await insertEdition({ work_id: 'w-add', publisher: '가상출판', isbn: '9780000000003', excerpt: null, cover_url: '', volume_number: '2', page_count: 10 });
  const r = await getDb().additions.get(additionKey('edition', e1.id));
  assert.deepEqual(r.meta, { source: { type: 'admin' }, biblio: 'needed' });
  const e2 = await insertEdition({ work_id: 'w1', publisher: '가상출판', isbn: '9780000000004', excerpt: null, cover_url: '', volume_number: '2', page_count: 10 });
  assert.equal(await getDb().additions.get(additionKey('edition', e2.id)), undefined);
  assert.ok((await getCatalogOverride()).catalog.editions.some((e) => e.id === e2.id));
  const w = await insertWork({ title: '새 작품', author: '가상 작가' });
  assert.ok((await getCatalogOverride()).catalog.works.some((x) => x.id === w.id));
});

test('관리 화면 라우팅: 추가분 작품 삭제는 작품·판본 묘비, 편집본에는 아무것도 복사되지 않는다', async () => {
  await writeAdditions({ puts: [addWork('w-add'), addEdition('e-add', 'w-add')] });
  await deleteWork('w-add');
  assert.equal(await getDb().additions.count(), 0);
  assert.deepEqual((await getDb().additionTombstones.toArray()).map((t) => [t.key, t.reason]), [['edition:e-add', 'deleted'], ['work:w-add', 'deleted']]);
  assert.equal(await getCatalogOverride(), null);
  assert.deepEqual((await getCatalog()).works.map((w) => w.id), ['w1']);
});

test('라우팅: 추가분 행이 규칙에 맞지 않게 고쳐지면 아무것도 저장하지 않는다', async () => {
  await writeAdditions({ puts: [addWork('w-add')] });
  await assert.rejects(updateWork('w-add', { title: 'ㄱ'.repeat(201) }));
  assert.equal((await getDb().additions.get('work:w-add')).row.title, '추가 작품 w-add');
});

test('번들에 같은 id가 생기면 기반이 이긴다 (승격)', async () => {
  await writeAdditions({ puts: [addWork('w-add')] });
  setBundledCatalogLoader(async () => ({ ...structuredClone(BUNDLED), works: [...BUNDLED.works, { ...addWork('w-add').row, title: '번들 판' }] }));
  assert.equal((await getCatalog()).works.find((w) => w.id === 'w-add').title, '번들 판');
  assert.deepEqual((await getCatalogStatus()).additions, { works: 0, editions: 0, biblioNeeded: 0 });
});

test('들어온 추가분 반영: 늦은 쪽이 이기고, 로컬 묘비·더 새 행을 이기지 못하며, 비어 있어도 로컬을 지우지 않는다', async () => {
  await writeAdditions({ puts: [addWork('w-keep'), addWork('w-del')] });
  await deleteWork('w-del');
  const local = await getAdditionsState();
  const keep = local.rows.find((r) => r.id === 'w-keep');
  const older = { ...keep, updatedAt: '2025-01-01T00:00:00.000Z', row: { ...keep.row, title: '옛 제목' } };
  const revive = { key: 'work:w-del', kind: 'work', id: 'w-del', updatedAt: '2025-01-01T00:00:00.000Z', row: addWork('w-del').row, meta: HUB };
  const fresh = { key: 'work:w-new', kind: 'work', id: 'w-new', updatedAt: T, row: addWork('w-new').row, meta: HUB };
  const r = await applyIncomingAdditions({ rows: [older, revive, fresh, { junk: true }] });
  assert.deepEqual(r, { dropped: 1, changed: true });
  const ids = (await getCatalog()).works.map((w) => w.id);
  assert.deepEqual(ids, ['w-keep', 'w-new', 'w1']);
  assert.equal((await getCatalog()).works.find((w) => w.id === 'w-keep').title, '추가 작품 w-keep');
  assert.deepEqual(await applyIncomingAdditions(null), { dropped: 0, changed: false });
  assert.deepEqual(await applyIncomingAdditions({ rows: [], tombstones: [] }), { dropped: 0, changed: false });
  assert.equal(await getDb().additions.count(), 2);
});

test('검증을 통과하지 못한 로컬 행은 화면에서 빠지되 지워지지 않는다', async () => {
  await getDb().additions.put({ key: 'work:broken', kind: 'work', id: 'broken', row: { id: 'broken' }, updatedAt: T, meta: HUB });
  assert.deepEqual((await getCatalog()).works.map((w) => w.id), ['w1']);
  await applyIncomingAdditions({ rows: [] });
  assert.ok(await getDb().additions.get('work:broken'));
});

test('catalogStore.refresh는 status를 바꾸지 않고 works를 바꾸며, 카탈로그가 바뀌면 저절로 불린다', async () => {
  useCatalogStore.setState({ status: 'idle', works: [], series: [], authors: [] });
  await useCatalogStore.getState().load();
  assert.equal(useCatalogStore.getState().works.length, 1);
  const seen = [];
  const off = useCatalogStore.subscribe((s) => seen.push(s.status));
  await writeAdditions({ puts: [addWork('w-add')] });
  await new Promise((r) => setTimeout(r, 20));
  await useCatalogStore.getState().refresh();
  off();
  assert.equal(useCatalogStore.getState().works.length, 2);
  assert.ok(seen.every((s) => s === 'ready'), '깜빡이지 않는다');
  assert.equal(useCatalogStore.getState().series[0].workIds.length, 2);
});

test('편집본 불러오기(replaceCatalogOverride)는 추가분을 건드리지 않는다', async () => {
  await writeAdditions({ puts: [addWork('w-add')] });
  await replaceCatalogOverride({ catalog: { ...BUNDLED, works: [] }, baseHash: 'x', updatedAt: T });
  assert.deepEqual((await getCatalog()).works.map((w) => w.id), ['w-add']);
  await mutateCatalog(() => {});
  assert.equal(await getDb().additions.count(), 1);
});
