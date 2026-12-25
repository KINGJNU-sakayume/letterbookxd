// 서지 보강 (S5): 추가분 판본의 ISBN·쪽수·표지 채우기. 지어낸 데이터만 쓰고, 실제 서비스에는 요청하지 않는다.
import './setup.mjs';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  selectDbForTests, resetDbForTests, setBundledCatalogLoader, setNowForTests, getCatalog, getCatalogOverride, getAdditionsState,
  writeAdditions, mutateCatalog, setSyncEnabled, runCatalogSyncPass, onAdditionsChanged, LookupKeyMissingError,
  applyBiblioFills, biblioTargets, findBiblio, missingBiblio, getBiblioSources, setAdditionBiblio, BiblioPanel,
  coverTargets, applyCoverChanges, lookupBiblio, planFor, setLookupKey,
} from '../.test-dist/app.js';
import { createFakeSyncServer } from './fakeSyncServer.mjs';

const T0 = '2026-01-01T00:00:00.000Z';
const TOKENS_KEY = 'letterbookxd.lifehub.tokens.v1';
const HUB = { source: { type: 'life_hub', proposalKey: 'claude:fake-key-0001', hubId: '00000000-0000-4000-8000-000000000001' } };
const W = 'bbbbbbbb-0000-5000-8000-000000000001';
const E1 = 'bbbbbbbb-0000-5000-8000-000000000011';
const E2 = 'bbbbbbbb-0000-5000-8000-000000000012';
const E3 = 'bbbbbbbb-0000-5000-8000-000000000013';
const ORPHAN = 'bbbbbbbb-0000-5000-8000-000000000019';
const KAKAO = 'https://t1.daumcdn.net/lbook/image/0000000?timestamp=1';

const work = (id, title, extra = {}) => ({
  id, title, author: '가상작가', original_excerpt: '', representative_cover_url: null, series_id: null, series_order: null, created_at: T0, ...extra,
});
const edition = (id, work_id, volume_number, extra = {}) => ({
  id, work_id, publisher: '가상출판사', isbn: '', excerpt: null, cover_url: '', volume_number, page_count: 0, created_at: T0, ...extra,
});
const addWork = (id, title) => ({ kind: 'work', id, meta: HUB, row: work(id, title) });
const addEdition = (row, biblio = 'needed') => ({ kind: 'edition', id: row.id, meta: { ...HUB, biblio }, row });
const cand = (isbn, title, volume, extra = {}) => ({ isbn, title, publisher: '가상출판사', cover: '', pageCount: 320, volume, ...extra });

const BUNDLED = {
  version: 1,
  works: [work('w-base', '번들 작품')],
  editions: [edition('e-base', 'w-base', '', { isbn: '9780000000002', page_count: 100 })],
  series: [], authors: [],
};

let clock;
let server;
function memory() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function makeDevice(name) {
  const storage = memory();
  const deps = {
    storage, session: memory(), now: () => clock,
    random: (n) => new Uint8Array(n).fill(1),
    sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()),
    fetch: (url, init) => server.fetch(url, init),
  };
  storage.setItem(TOKENS_KEY, JSON.stringify({ access_token: 'access-synthetic', access_expires_at: clock + 1e12, refresh_token: 'refresh-synthetic', scope: 'letterbookxd:inbox letterbookxd:sync' }));
  setSyncEnabled(deps, true);
  return { name, deps };
}
async function on(dev) {
  selectDbForTests(dev.name);
  setBundledCatalogLoader(async () => structuredClone(BUNDLED));
  return dev;
}
async function seed() {
  await writeAdditions({
    puts: [
      addWork(W, '가상 소설'),
      addEdition(edition(E2, W, '2')),
      addEdition(edition(E1, W, '1', { page_count: 300 })),
      addEdition(edition(E3, W, '3', { isbn: '9780000000033', page_count: 280, cover_url: KAKAO }), 'done'),
      addEdition(edition(ORPHAN, 'bbbbbbbb-0000-5000-8000-0000000000ff', '1')),
    ],
  });
}

beforeEach(async () => {
  clock = Date.parse('2026-11-10T00:00:00.000Z');
  setNowForTests(() => clock);
  server = createFakeSyncServer({ now: () => clock });
  for (const name of ['devA', 'devB', 'letterbookxd']) { selectDbForTests(name); await resetDbForTests(); }
  setBundledCatalogLoader(async () => structuredClone(BUNDLED));
});

test('missingBiblio: 빈 ISBN, 쪽수 0, 빈 표지', () => {
  assert.deepEqual(missingBiblio({ isbn: '', page_count: 0, cover_url: '' }), ['isbn', 'page_count', 'cover']);
  assert.deepEqual(missingBiblio({ isbn: '9780000000002', page_count: 10, cover_url: KAKAO }), []);
});

test('biblioTargets: 보이는 추가분 판본 중 needed만, 작품 없는 판본은 연결이 끊긴 추가분, 기반이 가린 행은 뺀다', async () => {
  await on(makeDevice('devA'));
  await seed();
  // 번들과 같은 id의 추가분 판본은 기반이 이긴다
  await writeAdditions({ puts: [addEdition(edition('e-base', 'w-base', ''))] });
  const s = await getBiblioSources();
  const t = biblioTargets(s.catalog, s.additions, s.baseEditionIds);
  assert.deepEqual(t.needed.map((x) => x.edition.id), [E1, E2], '권 순서로');
  assert.deepEqual(t.needed[0].missing, ['isbn', 'cover']);
  assert.equal(t.needed[0].work.title, '가상 소설');
  assert.deepEqual(t.orphans.map((e) => e.id), [ORPHAN]);
});

test('findBiblio: 작품 제목마다 한 번 묻고 판본마다 고른다, 키가 없으면 나머지는 no_key, 실패는 failed', async () => {
  const targets = [
    { edition: edition(E1, W, '1'), work: work(W, '가상 소설'), missing: [] },
    { edition: edition(E2, W, '2'), work: work(W, '가상 소설'), missing: [] },
    { edition: edition(E3, W, '3'), work: work(W, '가상 소설'), missing: [] },
    { edition: edition('x1', 'wx', ''), work: work('wx', '다른 가상 책'), missing: [] },
  ];
  const asked = [];
  const progress = [];
  const results = await findBiblio(targets, async (title) => {
    asked.push(title);
    if (title === '다른 가상 책') throw new Error('synthetic');
    return [cand('9780000000011', '가상 소설 1', '1'), cand('9780000000021', '가상 소설 2', '2'), cand('9780000000022', '가상 소설 2 (개정판)', '2')];
  }, (done, total) => progress.push(`${done}/${total}`));
  assert.deepEqual(asked, ['가상 소설', '다른 가상 책']);
  assert.deepEqual(progress, ['3/4', '4/4']);
  assert.equal(results[E1].kind, 'auto');
  assert.equal(results[E1].pick.isbn, '9780000000011');
  assert.equal(results[E2].kind, 'choose');
  assert.equal(results[E3].kind, 'none');
  assert.equal(results.x1.kind, 'failed');

  const noKey = await findBiblio(targets, async () => { throw new LookupKeyMissingError(); });
  assert.deepEqual(Object.values(noKey).map((r) => r.kind), ['no_key', 'no_key', 'no_key', 'no_key']);
});

test('applyBiblioFills: 빈 칸만 채우고 있는 값은 그대로', () => {
  const draft = { works: [], editions: [edition(E1, W, '1', { page_count: 300 }), edition(E2, W, '2', { isbn: '9780000000099' })], series: [], authors: [], flowcharts: [] };
  const n = applyBiblioFills(draft, [
    { editionId: E1, isbn: '9780000000011', pageCount: 999, cover: KAKAO },
    { editionId: E2, isbn: '9780000000021', pageCount: 210, cover: '' },
    { editionId: 'nope', isbn: '9780000000031', pageCount: 1, cover: '' },
  ]);
  assert.equal(n, 2);
  assert.deepEqual([draft.editions[0].isbn, draft.editions[0].page_count, draft.editions[0].cover_url], ['9780000000011', 300, KAKAO]);
  assert.deepEqual([draft.editions[1].isbn, draft.editions[1].page_count, draft.editions[1].cover_url], ['9780000000099', 210, '']);
  assert.equal(applyBiblioFills(draft, [{ editionId: E1, isbn: '9780000000011', pageCount: 300, cover: KAKAO }]), 0);
});

test('보강 적용은 추가분 행을 새 도장으로 고치고(편집본 아님), 다 채우면 done, 다른 기기에도 퍼진다', async () => {
  const a = await on(makeDevice('devA'));
  const b = makeDevice('devB');
  await seed();
  await runCatalogSyncPass(a.deps);
  clock += 60_000;
  await on(b); await runCatalogSyncPass(b.deps);

  clock += 60_000;
  await on(a);
  const before = (await getAdditionsState()).rows.find((r) => r.id === E1);
  let signals = 0;
  const off = onAdditionsChanged(() => { signals++; });
  try {
    const n = await mutateCatalog((draft) => applyBiblioFills(draft, [
      { editionId: E1, isbn: '9780000000011', pageCount: 320, cover: KAKAO },
      { editionId: E2, isbn: '9780000000021', pageCount: 210, cover: '' },
    ]));
    assert.equal(n, 2);
  } finally {
    off();
  }
  assert.ok(signals >= 1, '추가분이 바뀌었다고 알린다');
  assert.equal(await getCatalogOverride(), null, '편집본은 만들지 않는다');
  const rows = (await getAdditionsState()).rows;
  const e1 = rows.find((r) => r.id === E1);
  const e2 = rows.find((r) => r.id === E2);
  assert.ok(Date.parse(e1.updatedAt) > Date.parse(before.updatedAt));
  assert.equal(e1.meta.biblio, 'done');
  assert.deepEqual(e1.meta.source, HUB.source, '출처는 그대로');
  assert.equal(e2.meta.biblio, 'needed', '표지가 없으면 계속 보강 필요');
  const s = await getBiblioSources();
  assert.deepEqual(biblioTargets(s.catalog, s.additions, s.baseEditionIds).needed.map((x) => x.edition.id), [E2]);

  clock += 60_000;
  await runCatalogSyncPass(a.deps);
  clock += 60_000;
  await on(b); await runCatalogSyncPass(b.deps);
  await on(b);
  const cb = await getCatalog();
  assert.equal(cb.editions.find((e) => e.id === E1).isbn, '9780000000011');
  assert.equal(cb.editions.find((e) => e.id === E1).page_count, 300, '있던 쪽수는 그대로');
  assert.equal((await getAdditionsState()).rows.find((r) => r.id === E1).meta.biblio, 'done');
});

test('그대로 두기: skipped로 바꿔 목록에서 빠지고 다른 기기에도 퍼지며, 나중에 다 채우면 done', async () => {
  const a = await on(makeDevice('devA'));
  const b = makeDevice('devB');
  await seed();
  let signals = 0;
  const off = onAdditionsChanged(() => { signals++; });
  try {
    assert.equal(await setAdditionBiblio([E2, 'no-such-edition'], 'skipped'), 1);
    assert.equal(await setAdditionBiblio([E2], 'skipped'), 0, '이미 그 상태면 쓰지 않는다');
  } finally {
    off();
  }
  assert.equal(signals, 1);
  const row = (await getAdditionsState()).rows.find((r) => r.id === E2);
  assert.equal(row.meta.biblio, 'skipped');
  assert.deepEqual(row.row, edition(E2, W, '2'), '행은 그대로');
  let s = await getBiblioSources();
  assert.deepEqual(biblioTargets(s.catalog, s.additions, s.baseEditionIds).needed.map((x) => x.edition.id), [E1]);

  await runCatalogSyncPass(a.deps);
  clock += 60_000;
  await on(b); await runCatalogSyncPass(b.deps);
  await on(b);
  assert.equal((await getAdditionsState()).rows.find((r) => r.id === E2).meta.biblio, 'skipped');

  await on(a);
  await mutateCatalog((draft) => applyBiblioFills(draft, [{ editionId: E2, isbn: '9780000000021', pageCount: 210, cover: KAKAO }]));
  assert.equal((await getAdditionsState()).rows.find((r) => r.id === E2).meta.biblio, 'done');
  s = await getBiblioSources();
  assert.equal(biblioTargets(s.catalog, s.additions, s.baseEditionIds).needed.length, 1);
});

test('표지 바꾸기 「다시 확인」은 추가분 판본도 대상이고, 결과는 추가분에 쓴다', async () => {
  await on(makeDevice('devA'));
  await seed();
  const targets = coverTargets(await getCatalog(), 'recheck');
  assert.ok(targets.some((t) => t.editionId === E3));
  const next = 'https://t1.daumcdn.net/lbook/image/0000001?timestamp=2';
  const n = await mutateCatalog((draft) => applyCoverChanges(draft, [{ editionId: E3, oldUrl: KAKAO, newUrl: next }]));
  assert.equal(n, 1);
  assert.equal(await getCatalogOverride(), null);
  const row = (await getAdditionsState()).rows.find((r) => r.id === E3);
  assert.equal(row.row.cover_url, next);
  assert.equal(row.meta.biblio, 'done');
});

test('BiblioPanel: 서버 렌더에서 깨지지 않는다 (불러오는 중)', () => {
  const html = renderToStaticMarkup(h(MemoryRouter, null, h(BiblioPanel)));
  assert.match(html, /불러오는 중/);
});

// --- 시리즈로 나뉜 책: 판본 권 번호가 시리즈 전체를 잇는다 (가상 시리즈 / 첫째 편 1·2권, 둘째 편 3·4권) ---
const SERIES = { id: 's1', title: '가상 대하 시리즈', author: '가상작가', created_at: T0 };
const seriesTarget = (id, title, order, volume) => ({
  edition: edition(id, `w-${order}`, volume), work: work(`w-${order}`, title, { series_id: 's1', series_order: order }), missing: [],
  series: { title: SERIES.title, order },
});

test('시리즈: 「시리즈 3: 둘째 편 1」은 3권으로 읽는다', async () => {
  const r = await findBiblio([seriesTarget('v3', '둘째 편 이야기', 2, '3'), seriesTarget('v4', '둘째 편 이야기', 2, '4')], async () => [
    cand('9780000000103', '가상 대하 시리즈 3: 둘째 편 이야기 1', ''),
    cand('9780000000104', '가상 대하 시리즈. 4, 둘째 편 이야기 2', ''),
  ]);
  assert.equal(r.v3.kind, 'auto');
  assert.equal(r.v3.pick.isbn, '9780000000103');
  assert.equal(r.v4.pick.isbn, '9780000000104');
});

test('시리즈: 편 번호일 수도 있는 숫자는 자동으로 고르지 않고 묻는다', async () => {
  // 둘째 편의 '2권'을 찾는데 「시리즈 2: 둘째 편 1」뿐: 2는 편 순서일 수 있다
  const r = await findBiblio([seriesTarget('v2', '둘째 편 이야기', 2, '2')], async () => [cand('9780000000105', '가상 대하 시리즈 2: 둘째 편 이야기 1', '')]);
  assert.equal(r.v2.kind, 'choose');
});

test('시리즈: 편 제목이 맞는 기존 규칙이 먼저다', async () => {
  const r = await findBiblio([seriesTarget('v1', '첫째 편 이야기', 1, '1')], async () => [
    cand('9780000000106', '가상 대하 시리즈 1: 첫째 편 이야기 1', ''), cand('9780000000107', '가상 대하 시리즈 1: 첫째 편 이야기 2', ''),
  ]);
  assert.equal(r.v1.kind, 'auto');
  assert.equal(r.v1.pick.isbn, '9780000000106');
});

test('시리즈: 편 제목으로 못 찾으면 시리즈 제목으로 한 번만 묻고, 편 제목이 없는 후보는 소유자가 고른다', async () => {
  const asked = [];
  const r = await findBiblio([seriesTarget('v1', '첫째 편 이야기', 1, '1'), seriesTarget('v3', '둘째 편 이야기', 2, '3'), seriesTarget('v5', '셋째 편 이야기', 3, '5')], async (title, page) => {
    asked.push(`${title}/${page}`);
    if (title !== SERIES.title) return [];
    if (page === 1) return [cand('9780000000111', SERIES.title, '1'), cand('9780000000199', `${SERIES.title} 1~6권 세트`, '')];
    if (page === 2) return [cand('9780000000113', `${SERIES.title} 3`, '')];
    return [];
  });
  assert.deepEqual(r.v1, { kind: 'choose', options: [cand('9780000000111', SERIES.title, '1')] });
  assert.equal(r.v3.options[0].isbn, '9780000000113');
  assert.equal(r.v5.kind, 'none');
  assert.equal(new Set(asked).size, asked.length, '같은 조회를 되풀이하지 않는다');
});

test('시리즈 조회만 실패하면 찾은 것은 두고 못 찾은 것만 failed', async () => {
  const r = await findBiblio([seriesTarget('v1', '첫째 편 이야기', 1, '1'), seriesTarget('v2', '첫째 편 이야기', 1, '2')], async (title) => {
    if (title === SERIES.title) throw new Error('synthetic');
    return [cand('9780000000121', '첫째 편 이야기 1', '1')];
  });
  assert.equal(r.v1.kind, 'auto');
  assert.equal(r.v2.kind, 'failed');
});

test('biblioTargets: 작품의 시리즈 제목과 순서를 함께 준다', () => {
  const w = work(W, '첫째 편 이야기', { series_id: 's1', series_order: 1 });
  const e = edition(E1, W, '1');
  const t = biblioTargets({ works: [w], editions: [e], series: [SERIES] }, { rows: [{ ...addEdition(e), key: `edition:${E1}`, updatedAt: T0 }], tombstones: [] }, new Set());
  assert.deepEqual(t.needed[0].series, { title: SERIES.title, order: 1 });
});

test('책 등록의 서지 찾기도 시리즈 규칙을 쓴다', async () => {
  await on(makeDevice('devA'));
  await setLookupKey('synthetic-key');
  const p = {
    key: 'claude:fake-key-0002', hubId: '00000000-0000-4000-8000-000000000002', createdAt: T0,
    work: { title: '둘째 편 이야기', author: '가상작가', genre: null, description: null, publishedYear: null },
    series: { title: SERIES.title, order: 2, genre: null, description: null }, authorInfo: null,
    editions: [{ publisher: '가상출판사', volume: '3' }],
  };
  const { plan } = await planFor(p);
  const fetcher = async () => new Response(JSON.stringify({ docs: [{ EA_ISBN: '9780000000103', TITLE: '가상 대하 시리즈 3: 둘째 편 이야기 1', PUBLISHER: '가상출판사', TITLE_URL: KAKAO, PAGE: '320', VOL: '' }] }));
  const r = await lookupBiblio(p, plan, { fetcher });
  assert.deepEqual(Object.values(r.results).map((x) => x.kind), ['auto']);
});
