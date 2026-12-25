import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStats } from '../.test-dist/computeStats.js';

const base = {
  works: [{ id:'w1', title:'책', author:'작가', genre:'한국, 고전', lists:[], representative_edition_id:'e1' }],
  editions: [
    { id:'e1', work_id:'w1', publisher:'출판사', cover_url:'', page_count:100 },
    { id:'e2', work_id:'w1', publisher:'출판사', cover_url:'', page_count:120 },
  ],
  seriesTotal: 2,
};

test('reading 상태는 완독 통계에 포함하지 않는다', () => {
  const stats = computeStats({ ...base, logs:[{ log_type:'volume', volume_id:'vol-e1', reading_state:'reading', created_at:'2026-01-01T00:00:00Z' }] }, 'all');
  assert.equal(stats.totalWorks, 0);
  assert.equal(stats.totalPages, 0);
});

test('전체 월별 완독은 한 번만 집계한다', () => {
  const logs=[{ log_type:'set_completion', work_id:'w1', edition_set_id:'w1::출판사', rating:5, liked:true, created_at:'2026-03-15T00:00:00Z' }];
  const stats=computeStats({ ...base, logs }, 'all');
  assert.equal(stats.monthlyDist[2].count, 1);
});

test('시리즈 완주 분모와 분자를 구분한다', () => {
  const logs=[{ log_type:'series_completion', created_at:'2026-03-15T00:00:00Z' }];
  const stats=computeStats({ ...base, logs }, 'all');
  assert.equal(stats.seriesCompletedCount,1);
  assert.equal(stats.seriesTotalCount,2);
});

test('한 권짜리 판본의 별점과 인생책은 권 기록에서 가져온다', () => {
  const data = {
    works: [{ id:'w2', title:'단권', author:'작가', genre:'한국', lists:[], representative_edition_id:'e3' }],
    editions: [{ id:'e3', work_id:'w2', publisher:'출판사', cover_url:'', page_count:200 }],
    seriesTotal: 0,
    logs: [
      { log_type:'volume', work_id:'w2', volume_id:'vol-e3', edition_set_id:'w2::출판사', reading_state:'completed', rating:4, liked:true, created_at:'2026-03-15T00:00:00Z' },
      { log_type:'set_completion', work_id:'w2', edition_set_id:'w2::출판사', rating:null, liked:false, created_at:'2026-03-15T00:00:00Z' },
    ],
  };
  const stats = computeStats(data, 'all');
  assert.equal(stats.avgRating, '4.0');
  assert.equal(stats.ratingDist[3].count, 1);
  assert.equal(stats.lifeBookCount, 1);
});

test('여러 권짜리 판본은 권별 별점이 아니라 세트 별점을 쓴다', () => {
  const logs = [
    { log_type:'volume', work_id:'w1', volume_id:'vol-e1', edition_set_id:'w1::출판사', reading_state:'completed', rating:5, liked:true, created_at:'2026-03-01T00:00:00Z' },
    { log_type:'volume', work_id:'w1', volume_id:'vol-e2', edition_set_id:'w1::출판사', reading_state:'completed', rating:5, liked:false, created_at:'2026-03-10T00:00:00Z' },
    { log_type:'set_completion', work_id:'w1', edition_set_id:'w1::출판사', rating:3, liked:false, created_at:'2026-03-10T00:00:00Z' },
  ];
  const stats = computeStats({ ...base, logs }, 'all');
  assert.equal(stats.avgRating, '3.0');
  assert.equal(stats.lifeBookCount, 0);
});

test('다른 나라 이름을 품은 나라는 긴 이름으로 묶는다', () => {
  const data = {
    works: [{ id:'w9', title:'책', author:'작가', genre:'인도네시아, 현대', lists:[], representative_edition_id:'e9' }],
    editions: [{ id:'e9', work_id:'w9', publisher:'출판사', cover_url:'', page_count:100 }],
    seriesTotal: 0,
    logs: [{ log_type:'set_completion', work_id:'w9', edition_set_id:'w9::출판사', created_at:'2026-01-01T00:00:00Z' }],
  };
  const stats = computeStats(data, 'all');
  assert.ok(stats.countryDataMap['인도네시아']);
  assert.equal(stats.countryDataMap['인도'], undefined);
});

test('카탈로그에 없는 책: 완독 수에는 들어가고 따로 센다, 평균 쪽수는 쪽수를 아는 책만으로 (H7, H8)', () => {
  const logs = [
    { log_type:'volume', work_id:'w1', volume_id:'vol-e1', edition_set_id:'w1::출판사', reading_state:'completed', created_at:'2026-03-01T00:00:00Z' },
    { log_type:'volume', work_id:'w1', volume_id:'vol-e2', edition_set_id:'w1::출판사', reading_state:'completed', created_at:'2026-03-02T00:00:00Z' },
    { log_type:'set_completion', work_id:'w1', edition_set_id:'w1::출판사', created_at:'2026-03-02T00:00:00Z' },
    { log_type:'volume', work_id:'gone', volume_id:'vol-gone', edition_set_id:'gone::가상', reading_state:'completed', created_at:'2026-03-05T00:00:00Z' },
    { log_type:'set_completion', work_id:'gone', edition_set_id:'gone::가상', created_at:'2026-03-05T00:00:00Z' },
  ];
  const stats = computeStats({ ...base, logs }, 'all');
  assert.equal(stats.totalWorks, 2);
  assert.equal(stats.missingWorkCount, 1);
  assert.equal(stats.pagesKnownWorkCount, 1);
  assert.equal(stats.avgPagesPerBook, 220);
  assert.equal(stats.totalPages, 220);
});

test('쪽수 0인 판본은 평균의 분모에 들어가지 않는다', () => {
  const data = {
    works: [...base.works, { id:'w0', title:'쪽수 없음', author:'작가', genre:null, lists:[] }],
    editions: [...base.editions, { id:'e0', work_id:'w0', publisher:'출판사', cover_url:'', page_count:0 }],
    seriesTotal: 0,
    logs: [
      { log_type:'volume', work_id:'w1', volume_id:'vol-e1', edition_set_id:'w1::출판사', reading_state:'completed', created_at:'2026-03-01T00:00:00Z' },
      { log_type:'volume', work_id:'w1', volume_id:'vol-e2', edition_set_id:'w1::출판사', reading_state:'completed', created_at:'2026-03-01T00:00:00Z' },
      { log_type:'set_completion', work_id:'w1', edition_set_id:'w1::출판사', created_at:'2026-03-01T00:00:00Z' },
      { log_type:'volume', work_id:'w0', volume_id:'vol-e0', edition_set_id:'w0::출판사', reading_state:'completed', created_at:'2026-03-01T00:00:00Z' },
      { log_type:'set_completion', work_id:'w0', edition_set_id:'w0::출판사', created_at:'2026-03-01T00:00:00Z' },
    ],
  };
  const stats = computeStats(data, 'all');
  assert.equal(stats.totalWorks, 2);
  assert.equal(stats.avgPagesPerBook, 220);
  assert.equal(stats.pagesKnownWorkCount, 1);
});

test('카탈로그에 없는 한 권짜리의 별점은 권 기록에서 가져온다 (H9)', () => {
  const logs = [
    { log_type:'volume', work_id:'gone', volume_id:'vol-gone', edition_set_id:'gone::가상', reading_state:'completed', rating:4, liked:true, created_at:'2026-03-05T00:00:00Z' },
    { log_type:'set_completion', work_id:'gone', edition_set_id:'gone::가상', rating:null, liked:false, created_at:'2026-03-05T00:00:00Z' },
  ];
  const stats = computeStats({ ...base, logs }, 'all');
  assert.equal(stats.avgRating, '4.0');
  assert.equal(stats.lifeBookCount, 1);
});

test('출판사가 빈 한 권짜리 판본도 권 기록의 별점을 이어 받는다 (세트 열쇠가 기록과 같다)', () => {
  const data = {
    works: [{ id:'w9', title:'빈 출판사', author:'작가', genre:null, lists:[] }],
    editions: [{ id:'e9', work_id:'w9', publisher:'', cover_url:'', page_count:100 }],
    seriesTotal: 0,
    logs: [
      { log_type:'volume', work_id:'w9', volume_id:'vol-e9', edition_set_id:'w9::', reading_state:'completed', rating:3, created_at:'2026-03-05T00:00:00Z' },
      { log_type:'set_completion', work_id:'w9', edition_set_id:'w9::', rating:null, created_at:'2026-03-05T00:00:00Z' },
    ],
  };
  assert.equal(computeStats(data, 'all').avgRating, '3.0');
});

test('시리즈 완주는 카탈로그 시리즈로 한정하고 같은 시리즈는 한 번 (100%를 넘지 않음, H10)', () => {
  const logs = [
    { log_type:'series_completion', series_id:'s1', created_at:'2026-03-15T00:00:00Z' },
    { log_type:'series_completion', series_id:'s1', created_at:'2026-03-16T00:00:00Z' },
    { log_type:'series_completion', series_id:'gone', created_at:'2026-03-15T00:00:00Z' },
    { log_type:'series_completion', series_id:'gone2', created_at:'2026-03-15T00:00:00Z' },
  ];
  const stats = computeStats({ ...base, seriesTotal: 2, seriesIds: ['s1', 's2'], logs }, 'all');
  assert.equal(stats.seriesCompletedCount, 1);
  assert.equal(stats.seriesCompletionRate, 50);
});

// ── 완주한 시리즈 · 벽돌책 · 문학상 ──

/** 작품 하나와 판본들. volumes는 [출판사, 쪽수] 목록 */
const shelf = (id, author, volumes) => ({
  work: { id, title:`제목 ${id}`, author, genre:null, lists:[] },
  editions: volumes.map(([publisher, page_count], i) => ({ id:`${id}-${i}`, work_id:id, publisher, page_count, cover_url:`https://x/${id}-${i}.jpg` })),
});
/** 한 출판사 판본을 다 읽은 기록 (권마다 하나 + 세트 하나) */
const readSet = (item, publisher, date = '2026-03-10T00:00:00Z') => [
  ...item.editions.filter(e => e.publisher === publisher).map(e => ({
    log_type:'volume', work_id:item.work.id, volume_id:`vol-${e.id}`, edition_set_id:`${item.work.id}::${publisher}`, reading_state:'completed', created_at:date,
  })),
  { log_type:'set_completion', work_id:item.work.id, edition_set_id:`${item.work.id}::${publisher}`, created_at:date },
];
const rawOf = (items, logs, extra = {}) => ({
  works: items.map(i => i.work), editions: items.flatMap(i => i.editions), seriesTotal: extra.series?.length ?? 0, logs, ...extra,
});

test('시리즈 컬렉션: 완주를 먼저, 임박은 남은 권수가 적은 순으로 두 개까지', () => {
  const items = Array.from({ length: 14 }, (_, i) => shelf(`w${i}`, '작가', [['가', 100]]));
  const series = [
    { id:'far', title:'셋 남음', author:'작가', workIds:['w0','w1','w2','w3'] },
    { id:'near', title:'하나 남음', author:'작가', workIds:['w4','w5'] },
    { id:'mid', title:'둘 남음', author:'작가', workIds:['w6','w7','w8'] },
    { id:'done', title:'완주', author:'작가', workIds:['w9','w10'] },
    { id:'none', title:'안 읽음', author:'작가', workIds:['w11'] },
    { id:'empty', title:'작품 없음', author:'작가', workIds:[] },
  ];
  const logs = ['w0','w4','w6','w9','w10'].flatMap(id => readSet(items.find(i => i.work.id === id), '가'));
  const { seriesCollections } = computeStats(rawOf(items, logs, { series }), 'all');
  assert.deepEqual(seriesCollections.map(s => s.id), ['done', 'near', 'mid']);
  assert.deepEqual(seriesCollections.map(s => [s.done, s.total, s.complete]), [[2,2,true],[1,2,false],[1,3,false]]);
  assert.deepEqual(seriesCollections[1].works.map(w => w.read), [true, false]);
  assert.equal(seriesCollections[1].works[0].cover, 'https://x/w4-0.jpg');
});

test('시리즈 쪽수는 완독한 판본만 더하고, 연도를 골라도 전체 기간으로 센다', () => {
  const a = shelf('a', '작가', [['가', 300], ['가', 200], ['나', 900]]);
  const series = [{ id:'s', title:'시리즈', author:'작가', workIds:['a'] }];
  const raw = rawOf([a], readSet(a, '가', '2025-05-05T00:00:00Z'), { series });
  assert.equal(computeStats(raw, 'all').seriesCollections[0].totalPages, 500);
  assert.equal(computeStats(raw, 2026).seriesCollections[0].totalPages, 500);
});

test('시리즈에 이 기기 카탈로그에 없는 작품이 섞여도 죽지 않는다', () => {
  const a = shelf('a', '작가', [['가', 300]]);
  const { seriesCollections } = computeStats(rawOf([a], readSet(a, '가'), { series:[{ id:'s', title:'시리즈', author:'작가', workIds:['a','gone'] }] }), 'all');
  assert.deepEqual([seriesCollections[0].done, seriesCollections[0].total], [1, 1]);
});

test('벽돌책: 쪽수 내림차순 상위 6권, 쪽수를 모르는 책은 뺀다', () => {
  const items = [100,700,300,500,0,200,600,400].map((p, i) => shelf(`b${i}`, '작가', [['가', p]]));
  const { thickestBooks } = computeStats(rawOf(items, items.flatMap(i => readSet(i, '가'))), 'all');
  assert.deepEqual(thickestBooks.map(b => b.pages), [700,600,500,400,300,200]);
  assert.equal(thickestBooks[0].workId, 'b1');
  assert.equal(thickestBooks[0].publisher, '가');
});

test('벽돌책: 여러 권은 합치고, 같은 작품은 가장 두꺼운 판본 하나만, 일부만 읽은 판본은 뺀다', () => {
  const both = shelf('both', '작가', [['가', 300], ['가', 300], ['나', 500]]);
  const part = shelf('part', '작가', [['가', 900], ['가', 900]]);
  const logs = [...readSet(both, '가'), ...readSet(both, '나'), readSet(part, '가')[0]];
  const { thickestBooks } = computeStats(rawOf([both, part], logs), 'all');
  assert.deepEqual(thickestBooks.map(b => [b.workId, b.publisher, b.pages]), [['both', '가', 600]]);
});

test('벽돌책과 누적 높이는 고른 연도를 따른다', () => {
  const old = shelf('old', '작가', [['가', 1000]]);
  const now = shelf('now', '작가', [['가', 400]]);
  const raw = rawOf([old, now], [...readSet(old, '가', '2025-05-05T00:00:00Z'), ...readSet(now, '가')]);
  assert.deepEqual(computeStats(raw, 2026).thickestBooks.map(b => b.workId), ['now']);
  assert.equal(computeStats(raw, 2026).heightMeters.toFixed(3), '0.022');
  assert.equal(computeStats(raw, 'all').heightMeters.toFixed(3), '0.077');
});

test('벽돌책: 책등 이미지는 한 권짜리 판본에서만 쓴다', () => {
  const one = shelf('one', '작가', [['가', 500]]);
  const two = shelf('two', '작가', [['가', 100], ['가', 100]]);
  [...one.editions, ...two.editions].forEach(e => { e.spine_url = `https://x/spine-${e.id}.jpg`; });
  const { thickestBooks } = computeStats(rawOf([one, two], [...readSet(one, '가'), ...readSet(two, '가')]), 'all');
  assert.deepEqual(thickestBooks.map(b => b.spineUrl), ['https://x/spine-one-0.jpg', null]);
});

test('문학상: 수상 작가를 상마다 세고, 문학상이 아닌 값은 빼고, 다른 상은 뒤에 붙인다', () => {
  const items = [shelf('h1','한강',[['가',1]]), shelf('h2','한강',[['가',1]]), shelf('k1','가와바타',[['가',1]]), shelf('d1','도스토옙스키',[['가',1]])];
  const authors = [
    { name:'한강', awards:['노벨문학상 수상 작가', '인터내셔널 부커상 수상 작가'] },
    { name:'가와바타', awards:['노벨문학상 수상 작가'] },
    { name:'도스토옙스키', awards:['BBC 선정 위대한 작가', '아쿠타가와상'] },
    { name:'기록 없음', awards:null },
  ];
  const logs = [...readSet(items[0],'가'), ...readSet(items[1],'가')];
  const stats = computeStats(rawOf(items, logs, { authors }), 'all');
  const by = Object.fromEntries(stats.literaryHonors.map(h => [h.nameKo, h]));
  assert.deepEqual(stats.literaryHonors.map(h => h.nameKo), ['노벨문학상','부커상','공쿠르상','퓰리처상','이상문학상','아쿠타가와상']);
  assert.deepEqual([by['노벨문학상'].authorCount, by['노벨문학상'].registeredCount, by['노벨문학상'].workCount, by['노벨문학상'].progress], [1, 2, 2, 50]);
  assert.deepEqual([by['공쿠르상'].authorCount, by['공쿠르상'].registeredCount, by['공쿠르상'].progress], [0, 0, 0]);
  assert.deepEqual(by['노벨문학상'].works.map(w => [w.id, w.read]), [['h1',true],['h2',true],['k1',false]]);
  assert.equal(by['아쿠타가와상'].authorCount, 0);
  // 한강은 두 상을 받았지만 한 명
  assert.equal(stats.honoredAuthorCount, 1);
});

test('문학상 대표 작품은 서로 다른 작가를 먼저 고르고 세 권까지', () => {
  const items = [shelf('a1','가',[['x',1]]), shelf('a2','가',[['x',1]]), shelf('a3','가',[['x',1]]), shelf('b1','나',[['x',1]])];
  const authors = ['가','나'].map(name => ({ name, awards:['노벨문학상'] }));
  const { literaryHonors } = computeStats(rawOf(items, items.flatMap(i => readSet(i,'x')), { authors }), 'all');
  assert.deepEqual(literaryHonors[0].sampleWorks.map(w => w.id), ['a1','b1','a2']);
});
