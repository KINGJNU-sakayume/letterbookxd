// 카탈로그 추가분 순수 함수 (S2): 검증·병합·합성·쓰기 나누기·중복 의심. 지어낸 데이터만 쓴다.
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  additionKey, composeCatalog, countAdditions, findDuplicateSuspects, mergeAdditions, nextBiblio, pickCatalogRow,
  pruneAdditionTombstones, routeCatalogChange, sameAdditions, validateAdditionRow, validateAdditionTombstone,
  normalizeCatalog, planAdditionsImport, buildBackup, parseBackup,
} from '../.test-dist/app.js';

const T = '2026-12-01T00:00:00.000Z';
const at = (min) => new Date(Date.parse(T) + min * 60_000).toISOString();
const workRow = (id, title = `가상 작품 ${id}`, extra = {}) => ({
  id, title, author: '가상 작가', original_excerpt: '', representative_cover_url: null, series_id: null, series_order: null, created_at: T, ...extra,
});
const editionRow = (id, work_id, extra = {}) => ({
  id, work_id, publisher: '가상출판사', isbn: '', excerpt: null, cover_url: '', volume_number: '', page_count: 0, created_at: T, ...extra,
});
const row = (kind, r, updatedAt = T, meta = { source: { type: 'life_hub', proposalKey: 'claude:fake-key-0001', hubId: 'hub-1' } }) =>
  ({ key: additionKey(kind, r.id), kind, id: r.id, row: r, updatedAt, meta: kind === 'edition' ? { biblio: 'needed', ...meta } : meta });
const tomb = (kind, id, deletedAt = T, reason = 'deleted', r) =>
  ({ key: additionKey(kind, id), kind, id, deletedAt, reason, ...(r ? { row: r } : {}) });
const base = (works = [], editions = [], authors = []) => normalizeCatalog({ version: 1, works, editions, series: [], authors, flowcharts: [] });

test('번들의 모든 행이 추가분 행 규칙을 통과한다 (내보낸 뒤 승격·되돌리기가 막히지 않게)', () => {
  const bundled = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8'));
  for (const [kind, table] of [['work', 'works'], ['edition', 'editions'], ['series', 'series'], ['author', 'authors']]) {
    for (const r of bundled[table]) assert.ok(pickCatalogRow(kind, r), `${table} ${r.id}`);
  }
});

test('검증: 모르는 필드는 떨구고, kind·열쇠·시각·필수 필드·길이가 틀리면 버린다', () => {
  const ok = validateAdditionRow({ ...row('work', { ...workRow('w-a1'), extra: 'x' }), junk: 1 });
  assert.ok(ok);
  assert.equal('extra' in ok.row, false);
  assert.equal('junk' in ok, false);
  assert.equal(validateAdditionRow({ ...row('work', workRow('w-a1')), key: 'work:other' }), null);
  assert.equal(validateAdditionRow({ ...row('work', workRow('w-a1')), kind: 'flowchart' }), null);
  assert.equal(validateAdditionRow({ ...row('work', workRow('w-a1')), updatedAt: 'nope' }), null);
  assert.equal(validateAdditionRow(row('work', workRow('w-a1', ''))), null);
  assert.equal(validateAdditionRow(row('work', workRow('w-a1', 'ㄱ'.repeat(201)))), null);
  assert.equal(validateAdditionRow(row('edition', editionRow('e-a1', 'w-a1', { page_count: -1 }))), null);
  assert.equal(validateAdditionRow(row('edition', editionRow('bad id!', 'w-a1'))), null);
  assert.equal(validateAdditionRow({ ...row('work', workRow('w-a1')), meta: { source: { type: 'life_hub' } } }), null);
  assert.ok(validateAdditionTombstone(tomb('work', 'w-a1')));
  assert.equal(validateAdditionTombstone({ ...tomb('work', 'w-a1'), reason: 'gone' }), null);
});

test('병합: 열쇠별 늦은 쪽이 이기고, 같은 시각이면 행 > 묘비 > 정규 JSON', () => {
  const a = row('work', workRow('w1', '옛 제목'), at(1));
  const b = row('work', workRow('w1', '새 제목'), at(2));
  assert.equal(mergeAdditions({ rows: [a] }, { rows: [b] }).rows[0].row.title, '새 제목');
  const t = tomb('work', 'w1', at(2));
  const m = mergeAdditions({ rows: [b] }, { tombstones: [t] });
  assert.equal(m.rows.length, 1, '같은 시각이면 행이 묘비를 이긴다');
  assert.equal(m.tombstones.length, 0);
  const later = tomb('work', 'w1', at(3));
  const m2 = mergeAdditions({ rows: [b] }, { tombstones: [later] });
  assert.equal(m2.rows.length, 0);
  assert.equal(m2.tombstones.length, 1);
  // 묘비 뒤 더 늦은 행은 되살아난다
  assert.equal(mergeAdditions({ tombstones: [later] }, { rows: [row('work', workRow('w1'), at(4))] }).rows.length, 1);
  // 같은 시각·다른 내용: 어느 순서로 넣어도 같은 쪽
  const x = row('work', workRow('w2', '가'), at(5));
  const y = row('work', workRow('w2', '나'), at(5));
  assert.deepEqual(mergeAdditions({ rows: [x] }, { rows: [y] }), mergeAdditions({ rows: [y] }, { rows: [x] }));
});

test('병합: 잘못된 행·묘비는 버리고 개수를 돌려준다', () => {
  const m = mergeAdditions({ rows: [row('work', workRow('w1')), { nope: 1 }], tombstones: [{ key: 'x' }] });
  assert.equal(m.rows.length, 1);
  assert.equal(m.dropped, 2);
});

test('병합은 교환·결합·멱등 (시드 고정 2000회)', () => {
  let seed = 7;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const event = () => {
    const id = `w${rand(4)}`;
    const t = at(rand(5));
    return rand(3) === 0 ? { tombstones: [tomb('work', id, t, rand(2) ? 'deleted' : 'promoted')] } : { rows: [row('work', workRow(id, `제목${rand(3)}`), t)] };
  };
  const state = () => {
    const s = { rows: [], tombstones: [] };
    for (let i = rand(4); i > 0; i--) { const e = event(); s.rows.push(...(e.rows ?? [])); s.tombstones.push(...(e.tombstones ?? [])); }
    return s;
  };
  const strip = (m) => ({ rows: m.rows, tombstones: m.tombstones });
  for (let i = 0; i < 2000; i++) {
    const [a, b, c] = [state(), state(), state()];
    assert.deepEqual(strip(mergeAdditions(a, b)), strip(mergeAdditions(b, a)));
    assert.deepEqual(strip(mergeAdditions(mergeAdditions(a, b), c)), strip(mergeAdditions(a, mergeAdditions(b, c))));
    const ab = strip(mergeAdditions(a, b));
    assert.deepEqual(strip(mergeAdditions(ab, ab)), ab);
    assert.equal(sameAdditions(mergeAdditions(a, b), mergeAdditions(b, a)), true);
  }
});

test('180일: pruneAdditionTombstones는 now 인자로만 뺀다', () => {
  const old = tomb('work', 'w1', '2026-01-01T00:00:00.000Z');
  const fresh = tomb('work', 'w2', '2026-11-01T00:00:00.000Z');
  assert.deepEqual(pruneAdditionTombstones([old, fresh], Date.parse('2026-12-01T00:00:00Z')).map((t) => t.id), ['w2']);
});

test('합성: 기반 + 추가분, 같은 id면 기반이 이기고, promoted 묘비의 행은 기반에 없을 때만', () => {
  const b = base([workRow('w-base')]);
  const adds = {
    rows: [row('work', workRow('w-add')), row('work', workRow('w-base', '가려지는 제목'))],
    tombstones: [tomb('work', 'w-promo', T, 'promoted', workRow('w-promo')), tomb('work', 'w-gone')],
  };
  const c = composeCatalog(b, adds);
  assert.deepEqual(c.works.map((w) => w.id), ['w-add', 'w-base', 'w-promo']);
  assert.equal(c.works.find((w) => w.id === 'w-base').title, '가상 작품 w-base');
  assert.deepEqual(composeCatalog(base([workRow('w-promo', '번들 판')]), adds).works.find((w) => w.id === 'w-promo').title, '번들 판');
});

test('합성: 같은 이름 저자는 하나만 (기반 > 늦은 추가분 > 작은 id), 작품 없는 판본은 남는다', () => {
  const author = (id, name, bio = null) => ({ id, name, bio });
  const b = base([], [], [author('a-base', '가상 작가')]);
  const adds = { rows: [
    row('author', author('a-1', '가상 작가')),
    row('author', author('a-2', '다른 작가', '옛')), row('author', author('a-3', '다른 작가', '새'), at(1)),
    row('edition', editionRow('e-orphan', 'w-none')),
  ], tombstones: [] };
  const c = composeCatalog(b, adds);
  assert.deepEqual(c.authors.map((a) => a.id).sort(), ['a-3', 'a-base']);
  assert.deepEqual(c.editions.map((e) => e.id), ['e-orphan']);
});

test('쓰기 나누기: 추가분 작품 고치기는 추가분, 기반 작품 고치기는 편집본, 추가분 작품에 붙인 새 판본은 추가분', () => {
  const b = base([workRow('w-base')], [editionRow('e-base', 'w-base', { isbn: '9780000000002' })]);
  const adds = { rows: [row('work', workRow('w-add')), row('edition', editionRow('e-add', 'w-add'))], tombstones: [] };
  const next = structuredClone(composeCatalog(b, adds));
  next.works.find((w) => w.id === 'w-add').title = '고친 제목';
  next.works.find((w) => w.id === 'w-base').title = '고친 기반';
  next.editions.push(editionRow('e-new-add', 'w-add', { isbn: '9780000000001', page_count: 300, cover_url: 'https://image.aladin.co.kr/x.jpg' }));
  next.editions.push(editionRow('e-new-base', 'w-base'));
  next.works.push(workRow('w-new'));
  const r = routeCatalogChange(b, adds, normalizeCatalog(next));
  assert.deepEqual(r.base.works.map((w) => [w.id, w.title]), [['w-base', '고친 기반'], ['w-new', '가상 작품 w-new']]);
  assert.deepEqual(r.base.editions.map((e) => e.id), ['e-base', 'e-new-base']);
  assert.deepEqual(r.puts.map((p) => [p.kind, p.id]), [['work', 'w-add'], ['edition', 'e-new-add']]);
  assert.equal(r.puts[0].meta.source.type, 'life_hub', 'meta 유지');
  assert.deepEqual(r.puts[1].meta, { source: { type: 'admin' }, biblio: 'done' });
  assert.deepEqual(r.deletes, []);
});

test('쓰기 나누기: 추가분 작품을 지우면 작품·판본 묘비, 편집본은 그대로, 안 바뀐 행은 다시 쓰지 않는다', () => {
  const b = base([workRow('w-base')]);
  const adds = { rows: [row('work', workRow('w-add')), row('edition', editionRow('e-add', 'w-add'))], tombstones: [] };
  const next = structuredClone(composeCatalog(b, adds));
  next.works = next.works.filter((w) => w.id !== 'w-add');
  next.editions = next.editions.filter((e) => e.work_id !== 'w-add');
  const r = routeCatalogChange(b, adds, normalizeCatalog(next));
  assert.deepEqual(r.base, b);
  assert.deepEqual(r.puts, []);
  assert.deepEqual(r.deletes, [{ kind: 'work', id: 'w-add' }, { kind: 'edition', id: 'e-add' }]);
  const same = routeCatalogChange(b, adds, composeCatalog(b, adds));
  assert.deepEqual([same.puts, same.deletes], [[], []]);
});

test('쓰기 나누기: 이름이 겹쳐 가려진 추가분 저자는 지운 것으로 보지 않는다', () => {
  const b = base([], [], [{ id: 'a-base', name: '가상 작가' }]);
  const adds = { rows: [row('author', { id: 'a-dup', name: '가상 작가' })], tombstones: [] };
  const r = routeCatalogChange(b, adds, composeCatalog(b, adds));
  assert.deepEqual(r.deletes, []);
});

test('서지 상태: 다 채우면 done, 비우면 needed, skipped는 유지', () => {
  const full = { isbn: '9780000000001', page_count: 10, cover_url: 'https://image.aladin.co.kr/x.jpg' };
  assert.equal(nextBiblio('needed', full), 'done');
  assert.equal(nextBiblio('done', { ...full, isbn: '' }), 'needed');
  assert.equal(nextBiblio('skipped', { ...full, page_count: 0 }), 'skipped');
  const b = base();
  const adds = { rows: [row('work', workRow('w')), row('edition', editionRow('e1', 'w')), row('edition', editionRow('e2', 'w'), T, { source: { type: 'admin' }, biblio: 'done' })], tombstones: [] };
  assert.deepEqual(countAdditions(b, adds), { works: 1, editions: 2, biblioNeeded: 1 });
});

test('중복 의심: 정규화 제목·작가가 같은 작품, 같은 ISBN 판본 (빈 ISBN 제외)', () => {
  const c = base(
    [workRow('w1', '예시 책'), workRow('w2', '예시책'), workRow('w3', '다른 책')],
    [editionRow('e1', 'w1', { isbn: '978-0-00-000000-1' }), editionRow('e2', 'w3', { isbn: '9780000000001' }), editionRow('e3', 'w2'), editionRow('e4', 'w3')],
  );
  const d = findDuplicateSuspects(c);
  assert.deepEqual(d.works.map((g) => g.ids), [['w1', 'w2']]);
  assert.deepEqual(d.editions, [{ isbn: '9780000000001', ids: ['e1', 'e2'] }]);
});

test('백업: catalogAdditions 왕복, 옛 형식 백업도 읽히고, 버전은 1 그대로', () => {
  const rows = [row('work', workRow('w-add')), row('edition', editionRow('e-add', 'w-add'))];
  const file = buildBackup([], null, new Date(T), rows);
  assert.equal(file.version, 1);
  const parsed = parseBackup(JSON.stringify(file));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.source.additionRows.map((r) => r.key), ['edition:e-add', 'work:w-add']);
  const old = parseBackup(JSON.stringify({ app: 'letterbookxd', version: 1, exportedAt: T, logs: [] }));
  assert.deepEqual(old.source.additionRows, []);
  const broken = parseBackup(JSON.stringify({ ...file, catalogAdditions: { rows: [{ bad: 1 }, ...file.catalogAdditions.rows] } }));
  assert.equal(broken.source.additionRows.length, 2);
  assert.match(broken.source.warnings.join(), /추가분 1개/);
});

test('백업 불러오기 미리보기: 더 새 로컬 행과 로컬 묘비를 이기지 못한다', () => {
  const local = {
    rows: [row('work', workRow('w-same')), row('work', workRow('w-newer', '로컬'), at(5)), row('work', workRow('w-older', '로컬'), at(1))],
    tombstones: [tomb('work', 'w-deleted', at(5))],
  };
  const incoming = [
    row('work', workRow('w-same')), row('work', workRow('w-newer', '파일'), at(2)), row('work', workRow('w-older', '파일'), at(3)),
    row('work', workRow('w-deleted'), at(1)), row('work', workRow('w-fresh')),
  ];
  assert.deepEqual(planAdditionsImport(local, incoming), { added: 1, unchanged: 1, updated: 1, localNewer: 2 });
});
