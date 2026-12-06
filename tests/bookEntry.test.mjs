// 책 등록(book_entry) 수신·계획·적용·영수증 (S4). 지어낸 데이터만 쓰고, 실제 Life Hub에는 요청하지 않는다.
import './setup.mjs';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  selectDbForTests, resetDbForTests, setBundledCatalogLoader, setNowForTests, getCatalog, getAdditionsState, writeAdditions,
  setSyncEnabled, runCatalogSyncPass, mergeAdditions,
  uuidv5, ADDITIONS_NS, ADDITIONS_NS_URL, NAMESPACE_URL, NAMESPACE_DNS, normAuthor, editionRole, authorIdFor, deriveBookEntryIds,
  parseBookEntry, parseInboxItem, isBookEntry, rememberBookReceipt, markBookReceiptsReady, bookReceipts, onBookReceiptsReady, lifehubSync,
  planBookEntry, chooseBiblio, withBiblio, isbnOwner, bookEntryPuts, planWorkId, autoApplyReasons, describeBookEntry,
  appliedWorkId, applyBookEntry, fillEditions, catalogSyncActive, bookEntryIds, planFor,
} from '../.test-dist/app.js';
import { createFakeSyncServer } from './fakeSyncServer.mjs';

const HUB_ID = '00000000-0000-4000-8000-000000000001';
const KEY = 'claude:mcp-' + 'b'.repeat(40);
const T0 = '2026-01-01T00:00:00.000Z';
const TOKENS_KEY = 'letterbookxd.lifehub.tokens.v1';

const PAYLOAD = {
  work: { title: '가상 소설', author: '가상작가', genre: '소설', published_year: 2020 },
  editions: [{ publisher: '가상출판사', volume: '1' }, { publisher: '가상출판사', volume: '2' }],
  series: { title: '가상 시리즈', order: 1 },
  author_info: { name: '가상작가', country: '가상국' },
};
function item(payload = PAYLOAD, extra = {}, key = KEY) {
  return {
    key, hub_id: HUB_ID, status: 'approved', needs_app_review: false,
    candidate: { schema_version: 1, candidate_type: 'book_entry', source: 'claude', idempotency_key: key.slice(7), created_at: '2026-11-02T01:00:00Z', payload },
    ...extra,
  };
}
const proposal = (payload = PAYLOAD, extra = {}) => {
  const p = parseBookEntry(item(structuredClone(payload), extra));
  assert.ok(p, 'fixture should parse');
  return p;
};
const work = (id, title, author = '가상작가', extra = {}) => ({
  id, title, author, genre: null, lists: null, description: null, ai_translation: null, original_excerpt: '', representative_cover_url: null,
  representative_edition_id: null, series_id: null, series_order: null, published_year: null, created_at: T0, ...extra,
});
const edition = (id, work_id, publisher, volume_number = '', extra = {}) => ({
  id, work_id, publisher, isbn: '', excerpt: null, cover_url: '', volume_number, page_count: 0, created_at: T0, ...extra,
});
const empty = () => ({ works: [], editions: [], series: [], authors: [] });
const cand = (isbn, title, publisher, volume = '', extra = {}) => ({ isbn, title, publisher, cover: '', pageCount: 300, volume, ...extra });
const volumeOf = (c) => c.volume;

/* ---------- UUIDv5 ---------- */

test('UUIDv5: RFC 벡터와 고정 네임스페이스, hubId별 결정적 id', async () => {
  assert.equal(await uuidv5(NAMESPACE_DNS, 'python.org'), '886313e1-3b8a-5372-9b90-0c9aee199e5d');
  assert.equal(await uuidv5(NAMESPACE_URL, ADDITIONS_NS_URL), ADDITIONS_NS);
  const ids = await deriveBookEntryIds(HUB_ID, [{ publisher: '가상출판사', volume: '1' }, { publisher: '가상출판사', volume: '2' }, { publisher: '가상출판사', volume: null }], '가상작가');
  assert.equal(ids.work, '6733540a-0935-5001-bd96-7ad2ebd27022');
  assert.equal(ids.series, '9a946669-1909-56cd-914a-0eddfaedabee');
  assert.deepEqual(ids.editions, {
    'edition:가상출판사/1': '3dd53ea4-72b0-5c4a-8813-4fd53e9f8980',
    'edition:가상출판사/2': '52d37614-463e-5578-8744-0aaaeba5f2e5',
    'edition:가상출판사/': '7aab62f0-d3df-51dd-9bf7-9de2a4c94f90',
  });
  assert.equal(ids.author, '860e521e-2da0-53ae-8f1f-e4aab80384bc');
  for (const id of [ids.work, ids.series, ids.author, ...Object.values(ids.editions)]) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('UUIDv5: 저자 id는 이름 정규화(공백·마침표 제거)로만, 판본 역할은 내용으로', async () => {
  assert.equal(normAuthor('J. R. Doe'), 'jrdoe');
  assert.equal(await authorIdFor('J. R. Doe'), 'f2d275b8-a8fe-55ea-a487-1bc56d377e54');
  assert.equal(await authorIdFor('jr doe'), await authorIdFor('J.R.Doe'));
  assert.notEqual(await authorIdFor('가상·작가'), await authorIdFor('가상작가'));
  assert.equal(editionRole('가상 출판사', ' 1 '), 'edition:가상출판사/1');
  const a = await deriveBookEntryIds(HUB_ID, [{ publisher: 'A', volume: '1' }, { publisher: 'B', volume: null }], 'x');
  const b = await deriveBookEntryIds(HUB_ID, [{ publisher: 'B', volume: null }, { publisher: 'A', volume: '1' }], 'x');
  assert.deepEqual(a, b, '판본 순서를 바꿔도 같은 id');
  const other = await deriveBookEntryIds('00000000-0000-4000-8000-000000000002', [], 'x');
  assert.notEqual(other.work, a.work);
});

/* ---------- 제안 형식 ---------- */

test('parseBookEntry: 정상 항목을 앱 모양으로', () => {
  const p = parseBookEntry(item({ ...PAYLOAD, note: '가상 메모\n둘째 줄' }));
  assert.equal(p.kind, 'book_entry');
  assert.equal(p.hubId, HUB_ID);
  assert.equal(p.status, 'approved');
  assert.equal(p.needsAppReview, false);
  assert.deepEqual(p.work, { title: '가상 소설', author: '가상작가', genre: '소설', description: null, publishedYear: 2020 });
  assert.deepEqual(p.editions, [{ publisher: '가상출판사', volume: '1' }, { publisher: '가상출판사', volume: '2' }]);
  assert.deepEqual(p.series, { title: '가상 시리즈', description: null, genre: null, order: 1 });
  assert.deepEqual(p.authorInfo, { name: '가상작가', birthDeath: null, country: '가상국', bio: null });
  assert.equal(p.note, '가상 메모\n둘째 줄');
  assert.ok(isBookEntry(p));
  assert.equal(describeBookEntry(p), '가상 소설 · 가상작가 · 판본 2개 (가상출판사 1·2권)');
  assert.equal(parseBookEntry(item(PAYLOAD, { status: 'pending', needs_app_review: true })).needsAppReview, true);
  // final_candidate가 있으면 그것
  const finalPayload = { ...PAYLOAD, work: { ...PAYLOAD.work, title: '고친 가상 소설' } };
  const withFinal = item(PAYLOAD, { final_candidate: item(finalPayload).candidate });
  assert.equal(parseBookEntry(withFinal).work.title, '고친 가상 소설');
});

test('parseBookEntry: Hub 어댑터와 같은 규칙으로 거부', () => {
  const bad = (payload, extra = {}) => assert.equal(parseBookEntry(item(payload, extra)), null, JSON.stringify({ extra, payload }).slice(0, 200));
  const w = (patch) => ({ ...PAYLOAD, work: { ...PAYLOAD.work, ...patch } });
  bad(PAYLOAD, { key: 'claude:short' });
  bad(PAYLOAD, { hub_id: 'not-a-uuid' });
  bad(PAYLOAD, { hub_id: 'ABCDEF00-0000-4000-8000-000000000001' });
  bad(PAYLOAD, { status: 'rejected' });
  bad(PAYLOAD, { candidate: { ...item().candidate, source: 'chatgpt' } });
  bad(PAYLOAD, { candidate: { ...item().candidate, idempotency_key: 'other-key-000000' } });
  bad(w({ title: '줄\n바꿈' }));
  bad(w({ title: '주소 https://example.invalid' }));
  bad(w({ description: 'www.example.invalid' }));
  bad(w({ published_year: 2101 }));
  bad(w({ isbn: '9780000000002' }));
  bad({ ...PAYLOAD, extra: 1 });
  bad({ ...PAYLOAD, editions: [] });
  bad({ ...PAYLOAD, editions: [{ publisher: '가상출판사', volume: '1' }, { publisher: '가상 출판사', volume: '1' }] });
  bad({ ...PAYLOAD, editions: [{ publisher: '가상출판사', volume: '1' }, { publisher: '가상출판사' }] });
  bad({ ...PAYLOAD, editions: [{ publisher: '가상출판사', volume: '1', isbn: '9780000000002' }] });
  bad({ ...PAYLOAD, series: { title: '가상 시리즈', order: 0 } });
  bad({ ...PAYLOAD, author_info: { name: '다른 작가', country: '가상국' } });
  bad({ ...PAYLOAD, author_info: { name: '가상작가' } });
  // 판본 출판사가 달라 하나는 권이 있고 하나는 없어도 된다
  assert.ok(parseBookEntry(item({ ...PAYLOAD, editions: [{ publisher: '가상출판사', volume: '1' }, { publisher: '다른출판사' }] })));
});

test('parseInboxItem: 종류별로, 모르는 종류는 버림', () => {
  assert.equal(parseInboxItem(item()).kind, 'book_entry');
  const reading = {
    key: 'claude:mcp-' + 'c'.repeat(40),
    candidate: { schema_version: 1, candidate_type: 'reading_record', source: 'claude', idempotency_key: 'mcp-' + 'c'.repeat(40), created_at: '2026-11-02T01:00:00Z', payload: { title: '가상 소설', state: 'reading', current_page: 10 } },
  };
  const r = parseInboxItem(reading);
  assert.ok(r && !isBookEntry(r));
  assert.equal(parseInboxItem({ ...item(), candidate: { ...item().candidate, candidate_type: 'food_meal' } }), null);
  assert.equal(parseInboxItem(null), null);
});

/* ---------- 계획 ---------- */

test('planBookEntry: 새 작품이면 작품·시리즈·저자·판본을 결정적 id로 만든다', async () => {
  const p = proposal();
  const ids = await bookEntryIds(p);
  const plan = planBookEntry(p, empty(), ids);
  assert.equal(plan.work.kind, 'create');
  assert.equal(plan.work.row.id, ids.work);
  assert.equal(plan.work.row.series_id, ids.series);
  assert.equal(plan.work.row.series_order, 1);
  assert.equal(plan.work.row.created_at, p.createdAt);
  assert.equal(plan.series.kind, 'create');
  assert.equal(plan.author.kind, 'create');
  assert.equal(plan.author.row.id, ids.author);
  assert.deepEqual(plan.editions.map((e) => [e.action.kind, e.action.row.id, e.volume]), [
    ['create', ids.editions['edition:가상출판사/1'], '1'], ['create', ids.editions['edition:가상출판사/2'], '2'],
  ]);
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.nothingToCreate, false);
  assert.equal(planWorkId(plan), ids.work);
  const puts = bookEntryPuts(p, plan);
  assert.deepEqual(puts.map((x) => x.kind), ['work', 'series', 'author', 'edition', 'edition']);
  assert.deepEqual(puts[0].meta.source, { type: 'life_hub', proposalKey: KEY, hubId: HUB_ID });
  assert.equal(puts[3].meta.biblio, 'needed');
});

test('planBookEntry: 같은 제목·지은이 작품이 하나면 재사용하고, 기존 판본은 그대로, 시리즈·저자는 고치지 않는다', async () => {
  const p = proposal();
  const ids = await bookEntryIds(p);
  const cat = empty();
  cat.works.push(work('w-old', '가상  소설!', '가상작가 (지음)', { series_id: 's-old' }));
  cat.series.push({ id: 's-old', title: '옛 시리즈', author: '가상작가', genre: null, description: null, cover_url: null, created_at: T0 });
  cat.editions.push(edition('e-old', 'w-old', '가상 출판사', '1'));
  const plan = planBookEntry(p, cat, ids);
  assert.equal(plan.work.kind, 'reuse');
  assert.equal(plan.work.applied, false);
  assert.equal(plan.series.kind, 'keep');
  assert.equal(plan.series.row.id, 's-old');
  assert.equal(plan.author, null);
  assert.deepEqual(plan.editions.map((e) => e.action.kind), ['reuse', 'create']);
  assert.equal(plan.editions[1].publisher, '가상 출판사', '기존 판본 세트의 출판사 문자열을 쓴다');
  assert.equal(plan.editions[1].action.row.work_id, 'w-old');
  assert.deepEqual(bookEntryPuts(p, plan).map((x) => x.kind), ['edition']);
  assert.equal(planWorkId(plan), 'w-old');
});

test('planBookEntry: 권 없는 판본 하나는 1권과 같다고 보고, 모두 있으면 만들 것 없음', async () => {
  const p = proposal({ ...PAYLOAD, editions: [{ publisher: '가상출판사', volume: '1' }] });
  const ids = await bookEntryIds(p);
  const cat = empty();
  cat.works.push(work('w-old', '가상 소설'));
  cat.editions.push(edition('e-old', 'w-old', '가상출판사', ''));
  const plan = planBookEntry(p, cat, ids);
  assert.equal(plan.editions[0].action.kind, 'reuse');
  assert.equal(plan.nothingToCreate, true);
  assert.deepEqual(bookEntryPuts(p, plan), []);
});

test('planBookEntry: 같은 제목이 둘이면 고르기, 고르면 풀린다', async () => {
  const p = proposal();
  const ids = await bookEntryIds(p);
  const cat = empty();
  cat.works.push(work('w-a', '가상 소설'), work('w-b', '가상 소설'));
  const plan = planBookEntry(p, cat, ids);
  assert.equal(plan.work.kind, 'choose');
  assert.deepEqual(plan.work.options.map((w) => w.id), ['w-a', 'w-b']);
  assert.deepEqual(plan.blockers, ['work_choice']);
  assert.equal(planWorkId(plan), null);
  assert.deepEqual(autoApplyReasons(p, plan, { autoApply: true, catalogFresh: true, hasLookupKey: true }).slice(0, 1), ['같은 제목의 책이 2권 있어요']);
  const picked = planBookEntry(p, cat, ids, { workId: 'w-b' });
  assert.equal(picked.work.kind, 'reuse');
  assert.equal(picked.work.row.id, 'w-b');
  assert.deepEqual(picked.blockers, []);
  const fresh = planBookEntry(p, cat, ids, { workId: 'new' });
  assert.equal(fresh.work.kind, 'create');
  assert.deepEqual(fresh.blockers, []);
});

test('planBookEntry: 비슷한 제목이 있으면 자동 적용을 막고, 「새 책」을 고르면 풀린다', async () => {
  const p = proposal();
  const ids = await bookEntryIds(p);
  const cat = empty();
  cat.works.push(work('w-sim', '가상 소설 외전', '다른작가'), work('w-far', '전혀 다른 책'));
  const plan = planBookEntry(p, cat, ids);
  assert.equal(plan.work.kind, 'create');
  assert.deepEqual(plan.similar.map((w) => w.id), ['w-sim']);
  assert.deepEqual(plan.blockers, ['similar_title']);
  assert.ok(autoApplyReasons(p, plan, { autoApply: true, catalogFresh: true, hasLookupKey: true }).includes('비슷한 제목의 책이 있어요'));
  assert.deepEqual(planBookEntry(p, cat, ids, { workId: 'new' }).blockers, []);
});

test('planBookEntry: 이미 적용된 작품 id는 재사용(applied), 다른 표에 같은 id가 있으면 id 충돌', async () => {
  const p = proposal();
  const ids = await bookEntryIds(p);
  const cat = empty();
  cat.works.push(work(ids.work, '가상 소설'));
  const plan = planBookEntry(p, cat, ids);
  assert.equal(plan.work.kind, 'reuse');
  assert.equal(plan.work.applied, true);

  const clash = empty();
  clash.authors.push({ id: ids.series, name: '엉뚱한 저자', birth_death: null, country: null, awards: null, bio: null, photo_url: null, created_at: T0 });
  assert.ok(planBookEntry(p, clash, ids).blockers.includes('id_conflict'));
});

test('planBookEntry: 같은 이름 시리즈가 하나면 재사용, 저자는 이름이 같으면 재사용', async () => {
  const p = proposal();
  const ids = await bookEntryIds(p);
  const cat = empty();
  cat.series.push({ id: 's-old', title: '가상 시리즈', author: '가상작가', genre: null, description: null, cover_url: null, created_at: T0 });
  cat.authors.push({ id: 'a-old', name: '가상 작가', birth_death: null, country: null, awards: null, bio: null, photo_url: null, created_at: T0 });
  const plan = planBookEntry(p, cat, ids);
  assert.equal(plan.series.kind, 'reuse');
  assert.equal(plan.work.row.series_id, 's-old');
  assert.equal(plan.author.kind, 'reuse');
  assert.equal(plan.author.row.id, 'a-old');
  assert.deepEqual(bookEntryPuts(p, plan).map((x) => x.kind), ['work', 'edition', 'edition']);
});

/* ---------- 서지 ---------- */

test('chooseBiblio: 출판사·권·제목이 모두 맞는 후보가 하나면 auto, 여럿이면 choose, 없으면 none', () => {
  const list = [
    cand('9780000000011', '가상 소설 1', '가상출판사', '1'),
    cand('9780000000012', '가상 소설 2', '가상출판사', '2'),
    cand('9780000000013', '가상 소설 1', '다른출판사', '1'),
    cand('9780000000014', '가상 소설 해설', '가상출판사', '1'),
  ];
  const one = chooseBiblio({ publisher: '가상출판사', volume: '2' }, '가상 소설', list, volumeOf);
  assert.equal(one.kind, 'auto');
  assert.equal(one.pick.isbn, '9780000000012');
  const many = chooseBiblio({ publisher: '가상 출판사', volume: '1' }, '가상 소설', list, volumeOf);
  assert.equal(many.kind, 'choose');
  assert.deepEqual(many.options.map((c) => c.isbn), ['9780000000011', '9780000000014']);
  assert.equal(chooseBiblio({ publisher: '가상출판사', volume: '3' }, '가상 소설', list, volumeOf).kind, 'none');
  // 권 없는 판본은 1권 후보와 맞는다, 같은 ISBN은 한 번만
  const single = chooseBiblio({ publisher: '다른출판사', volume: '' }, '가상 소설', [list[2], list[2]], volumeOf);
  assert.equal(single.kind, 'auto');
});

test('withBiblio·fillEditions·isbnOwner: 고른 서지를 채우고, 다른 판본의 ISBN이면 알린다', async () => {
  const p = proposal();
  const ids = await bookEntryIds(p);
  const plan = planBookEntry(p, empty(), ids);
  const row = plan.editions[0].action.row;
  assert.equal(withBiblio(row, null, null), row);
  const filled = withBiblio(row, cand('9780000000011', '가상 소설 1', '가상출판사', '1', { cover: 'https://example.invalid/a.jpg' }), 'https://example.invalid/k.jpg');
  assert.deepEqual([filled.isbn, filled.page_count, filled.cover_url], ['9780000000011', 300, 'https://example.invalid/k.jpg']);

  const cat = { editions: [edition('e-x', 'w-x', '어딘가', '', { isbn: '978-0-00-000001-1' })] };
  assert.equal(isbnOwner('9780000000011', cat, new Set()).id, 'e-x');
  assert.equal(isbnOwner('9780000000011', cat, new Set(['e-x'])), null);
  assert.equal(isbnOwner('', cat, new Set()), null);

  const picks = { 'edition:가상출판사/1': cand('9780000000011', '가상 소설 1', '가상출판사', '1'), 'edition:가상출판사/2': null };
  const { rows, isbnTaken } = fillEditions(plan, picks, {}, cat);
  assert.equal(rows['edition:가상출판사/1'].isbn, '9780000000011');
  assert.equal(rows['edition:가상출판사/2'].isbn, '');
  assert.deepEqual(isbnTaken.map((x) => [x.role, x.owner.id]), [['edition:가상출판사/1', 'e-x']]);
  // 다 채워진 판본은 done, 아니면 needed
  const done = withBiblio(rows['edition:가상출판사/1'], null, null);
  const puts = bookEntryPuts(p, plan, { ...rows, 'edition:가상출판사/1': { ...done, cover_url: 'https://example.invalid/k.jpg' } });
  assert.deepEqual(puts.filter((x) => x.kind === 'edition').map((x) => x.meta.biblio), ['done', 'needed']);
});

/* ---------- 자동 적용 ---------- */

test('autoApplyReasons: 모두 갖추면 비고, 하나라도 빠지면 그 이유', async () => {
  const p = proposal();
  const ids = await bookEntryIds(p);
  const plan = planBookEntry(p, empty(), ids);
  const ok = { autoApply: true, catalogFresh: true, hasLookupKey: true };
  const auto = (isbn) => ({ kind: 'auto', pick: cand(isbn, '가상 소설', '가상출판사') });
  const allAuto = { 'edition:가상출판사/1': auto('9780000000011'), 'edition:가상출판사/2': auto('9780000000012') };
  assert.deepEqual(autoApplyReasons(p, plan, ok, allAuto), []);
  assert.deepEqual(autoApplyReasons(p, plan, ok), ['서지 정보를 아직 찾지 않았어요']);
  assert.deepEqual(autoApplyReasons(proposal(PAYLOAD, { status: 'pending' }), plan, ok, allAuto), ['Claude 카드에서 아직 승인하지 않았어요']);
  assert.deepEqual(autoApplyReasons(proposal(PAYLOAD, { needs_app_review: true }), plan, ok, allAuto), ['Life Hub가 책장에서 확인하라고 했어요']);
  assert.deepEqual(autoApplyReasons(p, plan, { ...ok, autoApply: false }, allAuto), ['자동 반영이 꺼져 있어요']);
  assert.deepEqual(autoApplyReasons(p, plan, { ...ok, catalogFresh: false }, allAuto), ['다른 기기의 책 목록을 아직 받지 못했어요']);
  assert.deepEqual(autoApplyReasons(p, plan, { ...ok, hasLookupKey: false }, allAuto), ['이 기기에 국립중앙도서관 인증키가 없어요']);
  assert.deepEqual(autoApplyReasons(p, plan, ok, { ...allAuto, 'edition:가상출판사/2': { kind: 'choose', options: [] } }), ['국립중앙도서관 결과가 여러 개예요']);
  assert.deepEqual(autoApplyReasons(p, plan, ok, { ...allAuto, 'edition:가상출판사/2': { kind: 'none' } }), ['국립중앙도서관에서 찾지 못한 판본이 있어요']);
  assert.deepEqual(autoApplyReasons(p, plan, ok, { ...allAuto, 'edition:가상출판사/2': { kind: 'failed' } }), ['국립중앙도서관에 연결하지 못했어요']);
  assert.deepEqual(autoApplyReasons(p, { ...plan, blockers: ['isbn_exists'] }, ok, allAuto), ['같은 ISBN의 판본이 이미 있어요']);
  // 만들 판본이 없으면 키가 없어도 된다
  const cat = empty();
  cat.works.push(work('w-old', '가상 소설'));
  cat.editions.push(edition('e1', 'w-old', '가상출판사', '1'), edition('e2', 'w-old', '가상출판사', '2'));
  assert.deepEqual(autoApplyReasons(p, planBookEntry(p, cat, ids), { ...ok, hasLookupKey: false }), []);
});

/* ---------- 적용 (IndexedDB) ---------- */

let clock;
let server;
const BUNDLED = { version: 1, works: [work('w-bundled', '번들 작품', '다른작가')], editions: [], series: [], authors: [] };

function memory() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function makeDevice(name, { syncOn = true, fetch } = {}) {
  const storage = memory();
  const deps = {
    storage, session: memory(), now: () => clock,
    random: (n) => new Uint8Array(n).fill(1),
    sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()),
    fetch: fetch ?? ((url, init) => server.fetch(url, init)),
  };
  storage.setItem(TOKENS_KEY, JSON.stringify({ access_token: 'access-synthetic', access_expires_at: clock + 1e12, refresh_token: 'refresh-synthetic', scope: 'letterbookxd:inbox letterbookxd:sync' }));
  if (syncOn) setSyncEnabled(deps, true);
  return { name, deps };
}
async function on(dev) {
  selectDbForTests(dev.name);
  setBundledCatalogLoader(async () => structuredClone(BUNDLED));
  return dev;
}
async function applyOn(dev, p) {
  await on(dev);
  const { ids, plan, catalog } = await planFor(p);
  const { rows } = fillEditions(plan, {}, {}, catalog);
  return applyBookEntry(p, ids, plan, rows, dev.deps);
}

beforeEach(async () => {
  clock = Date.parse('2026-11-03T00:00:00.000Z');
  setNowForTests(() => clock);
  server = createFakeSyncServer({ now: () => clock });
  for (const name of ['devA', 'devB', 'letterbookxd']) { selectDbForTests(name); await resetDbForTests(); }
  setBundledCatalogLoader(async () => structuredClone(BUNDLED));
});

test('applyBookEntry: 한 번에 쓰고, 다시 적용해도 행이 늘지 않는다; 동기화가 꺼진 기기는 영수증을 바로 보낼 수 있다', async () => {
  const a = await on(makeDevice('devA', { syncOn: false }));
  assert.equal(catalogSyncActive(a.deps), false);
  const p = proposal();
  const ids = await bookEntryIds(p);
  const first = await applyOn(a, p);
  assert.deepEqual(first, { workId: ids.work, created: 5, biblioNeeded: 2, alreadyApplied: false });
  const cat = await getCatalog();
  assert.ok(cat.works.some((w) => w.id === ids.work && w.title === '가상 소설'));
  assert.equal(cat.editions.filter((e) => e.work_id === ids.work).length, 2);
  assert.equal(await appliedWorkId(p, ids), ids.work);
  assert.deepEqual(bookReceipts(a.deps), [{ key: KEY, workId: ids.work, ready: true }]);

  const before = (await getAdditionsState()).rows.length;
  const again = await applyOn(a, p);
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.workId, ids.work);
  assert.equal((await getAdditionsState()).rows.length, before);
});

test('applyBookEntry: 소유자가 지운 책(묘비)은 되살리지 않는다', async () => {
  const a = await on(makeDevice('devA', { syncOn: false }));
  const p = proposal();
  const ids = await bookEntryIds(p);
  await applyOn(a, p);
  await writeAdditions({ deletes: [{ kind: 'work', id: ids.work }] });
  const r = await applyOn(a, p);
  assert.equal(r.alreadyApplied, true);
  assert.ok(!(await getCatalog()).works.some((w) => w.id === ids.work));
});

test('applyBookEntry: 기존 작품에 붙인 판본만 있어도 이 제안에서 나온 것이면 이미 적용됨', async () => {
  const a = await on(makeDevice('devA', { syncOn: false }));
  BUNDLED.works.push(work('w-old', '가상 소설'));
  try {
    const p = proposal();
    const ids = await bookEntryIds(p);
    const r = await applyOn(a, p);
    assert.equal(r.workId, 'w-old');
    assert.equal(r.created, 2);
    assert.equal(await appliedWorkId(p, ids), 'w-old');
    assert.equal((await applyOn(a, p)).alreadyApplied, true);
  } finally {
    BUNDLED.works.pop();
  }
});

test('영수증: 책 목록을 동기화하는 기기는 업로드가 끝난 뒤에야 보낸다', async () => {
  const a = await on(makeDevice('devA'));
  assert.equal(catalogSyncActive(a.deps), true);
  const p = proposal();
  const ids = await bookEntryIds(p);
  await applyOn(a, p);
  assert.deepEqual(bookReceipts(a.deps), [{ key: KEY, workId: ids.work, ready: false }]);
  let fired = 0;
  const off = onBookReceiptsReady(() => { fired++; });
  try {
    clock += 1000;
    const r = await runCatalogSyncPass(a.deps);
    assert.equal(r.status, 'on');
    assert.equal(r.pushed, true);
    assert.ok(server.catalog.docs().length >= 1, '책 목록 문서를 올렸다');
    assert.deepEqual(bookReceipts(a.deps), [{ key: KEY, workId: ids.work, ready: true }]);
    assert.equal(fired, 1);
    // 업로드가 실패하면 그대로 기다린다
    rememberBookReceipt('claude:mcp-' + 'd'.repeat(40), ids.work, a.deps, false);
    assert.equal(markBookReceiptsReady(a.deps, clock - 10_000), 0, '패스 시작 뒤에 적용한 것은 아직');
    assert.equal(markBookReceiptsReady(a.deps, clock), 1);
  } finally {
    off();
  }
});

test('두 기기가 같은 제안을 각각 적용해도 같은 행으로 수렴한다', async () => {
  const a = makeDevice('devA');
  const b = makeDevice('devB');
  const p = proposal();
  const ids = await bookEntryIds(p);
  await applyOn(a, p);
  clock += 5000;
  await applyOn(b, p);
  await on(a); await runCatalogSyncPass(a.deps);
  clock += 1000;
  await on(b); await runCatalogSyncPass(b.deps);
  clock += 1000;
  await on(a); await runCatalogSyncPass(a.deps);
  await on(a);
  const sa = await getAdditionsState();
  const ca = await getCatalog();
  await on(b);
  const sb = await getAdditionsState();
  const cb = await getCatalog();
  assert.deepEqual(sa.rows.map((r) => r.key).sort(), sb.rows.map((r) => r.key).sort());
  assert.equal(sa.rows.length, 5);
  assert.deepEqual(mergeAdditions(sa).rows, mergeAdditions(sb).rows);
  assert.equal(ca.works.filter((w) => w.title === '가상 소설').length, 1);
  assert.equal(cb.works.filter((w) => w.id === ids.work).length, 1);
});

/* ---------- Life Hub 요청 ---------- */

test('sync(): book_entry도 달라고 요청하고, 준비된 영수증만 book_entry·작품 id로 보낸다', async () => {
  const calls = [];
  const other = 'claude:mcp-' + 'e'.repeat(40);
  const handler = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
    if (String(url).includes('/candidates')) {
      return new Response(JSON.stringify({ candidates: [item(), item(PAYLOAD, {}, other), { key: 'x', candidate: { candidate_type: 'food_meal' } }] }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };
  const dev = makeDevice('devA', { fetch: handler });
  const W = '6733540a-0935-5001-bd96-7ad2ebd27022';
  rememberBookReceipt(KEY, W, dev.deps, false);
  const first = await lifehubSync(dev.deps);
  const list = calls.find((c) => c.url.includes('/candidates'));
  assert.equal(new URL(list.url).searchParams.get('types'), 'reading_record,book_entry');
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0, '업로드 전에는 영수증을 보내지 않는다');
  assert.deepEqual(first.proposals.map((p) => p.key), [other], '적용한 제안은 다시 보이지 않는다');

  calls.length = 0;
  markBookReceiptsReady(dev.deps, clock);
  const second = await lifehubSync(dev.deps);
  const posts = calls.filter((c) => c.method === 'POST');
  assert.deepEqual(posts.map((c) => [new URL(c.url).pathname.split('/').pop(), c.body]), [['receipts', { key: KEY, entity_type: 'book_entry', entity_id: W }]]);
  assert.equal(second.receiptsSent, 1);
  calls.length = 0;
  await lifehubSync(dev.deps);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0, '한 번만 보낸다');
});
