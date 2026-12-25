export type YearFilter = 'all' | number;

export interface WorkWithCover {
  id: string;
  title: string;
  author: string;
  displayCover: string;
  genre: string | null;
  lists: string[] | null;
  published_year?: number;
  representative_edition_id?: string | null;
}

export interface SeriesCollection {
  id: string;
  title: string;
  author: string;
  total: number;
  done: number;
  complete: boolean;
  /** 완독한 판본의 쪽수 합 */
  totalPages: number;
  works: { id: string; title: string; cover: string; read: boolean }[];
}

export interface ThickBook {
  workId: string;
  title: string;
  author: string;
  publisher: string;
  pages: number;
  coverUrl: string;
  /** 실제 책등 사진. 여러 권짜리 판본에는 쓰지 않는다. */
  spineUrl: string | null;
}

export interface HonorWork {
  id: string;
  title: string;
  author: string;
  cover: string;
  read: boolean;
}

export interface LiteraryHonor {
  key: string;
  nameKo: string;
  nameEn: string;
  /** 한 작품이라도 완독한 수상 작가 수 */
  authorCount: number;
  /** 카탈로그에 있는 수상 작가 수 */
  registeredCount: number;
  workCount: number;
  /** 등록된 수상 작가 가운데 완독한 작가의 비율 (0~100) */
  progress: number;
  sampleWorks: HonorWork[];
  /** 수상 작가의 모든 작품. 완독한 것이 먼저 온다. */
  works: HonorWork[];
}

export interface StatsData {
  totalWorks: number;
  annualAvg: number;
  totalPages: number;
  /** 쪽수를 아는 완독 작품만으로 낸 평균 */
  avgPagesPerBook: number;
  /** 평균 쪽수의 바탕이 된 작품 수 */
  pagesKnownWorkCount: number;
  /** 완독 수(totalWorks)에 들어 있지만 이 기기 카탈로그에 없는 작품 수. 작가·장르·나라 분포에서는 빠진다. */
  missingWorkCount: number;
  avgRating: string;
  lifeBookCount: number;
  seriesCompletionRate: number;
  seriesCompletedCount: number;
  seriesTotalCount: number;
  ratingDist: { rating: string; count: number }[];
  monthlyDist: { month: string; count: number }[];
  authorDist: { name: string; count: number }[];
  genreDist: { genre: string; count: number; percent: number }[];
  publisherDist: { publisher: string; count: number }[];
  countryDataMap: Record<string, { works: WorkWithCover[] }>;
  nobelBestBooks: WorkWithCover[];
  readWorkIds: Set<string>;
  challenge: { read: number; total: number; percent: number };
  allCompletedWorks: WorkWithCover[];
  completionYears: number[];
  /** 완주한 시리즈와 완주가 가까운 시리즈 (전체 기간) */
  seriesCollections: SeriesCollection[];
  /** 고른 기간에 완독한 가장 두꺼운 책 */
  thickestBooks: ThickBook[];
  /** 읽은 쪽수를 쌓은 높이(m) */
  heightMeters: number;
  /** 문학상별 완독 (전체 기간) */
  literaryHonors: LiteraryHonor[];
  /** 완독한 수상 작가 수. 여러 상을 받은 작가도 한 번만 센다. */
  honoredAuthorCount: number;
}

interface StatsLog {
  id?: string;
  log_type: string;
  work_id?: string | null;
  series_id?: string | null;
  volume_id?: string | null;
  edition_set_id?: string | null;
  reading_state?: 'unread' | 'reading' | 'completed' | null;
  rating?: number | null;
  liked?: boolean | null;
  created_at: string;
}

interface StatsWork {
  id: string;
  title: string;
  author: string;
  genre: string | null;
  lists: string[] | null;
  representative_edition_id?: string | null;
  published_year?: number;
}

interface StatsEdition {
  id: string;
  work_id: string;
  publisher: string | null;
  cover_url?: string | null;
  page_count?: number | null;
  spine_url?: string | null;
}

export interface RawStatsData {
  logs: StatsLog[];
  works: StatsWork[];
  editions: StatsEdition[];
  seriesTotal: number;
  /** 카탈로그의 시리즈 id. 주면 시리즈 완주 수를 이 시리즈들로 한정한다(분자·분모를 같은 범위로). */
  seriesIds?: string[];
  series?: { id: string; title: string; author: string; workIds: string[] }[];
  authors?: { name: string; awards: string[] | null }[];
}

export const COUNTRY_MAPPING: Record<string, string> = {
  '한국': 'South Korea', '일본': 'Japan', '러시아': 'Russia', '미국': 'United States of America',
  '영국': 'United Kingdom', '프랑스': 'France', '독일': 'Germany', '중국': 'China',
  '이탈리아': 'Italy', '스페인': 'Spain', '그리스': 'Greece', '오스트리아': 'Austria',
  '브라질': 'Brazil', '인도': 'India', '캐나다': 'Canada', '노르웨이': 'Norway', '스웨덴': 'Sweden',
  '콜롬비아': 'Colombia', '체코': 'Czechia', '아일랜드': 'Ireland', '포르투갈': 'Portugal', '아르헨티나': 'Argentina',
  '칠레': 'Chile', '멕시코': 'Mexico', '페루': 'Peru', '쿠바': 'Cuba', '폴란드': 'Poland', '헝가리': 'Hungary',
  '루마니아': 'Romania', '우크라이나': 'Ukraine', '튀르키예': 'Turkey', '터키': 'Turkey',
  '네덜란드': 'Netherlands', '벨기에': 'Belgium', '스위스': 'Switzerland', '덴마크': 'Denmark', '핀란드': 'Finland',
  '아이슬란드': 'Iceland', '알바니아': 'Albania', '이스라엘': 'Israel', '이란': 'Iran', '이집트': 'Egypt',
  '나이지리아': 'Nigeria', '남아프리카': 'South Africa', '호주': 'Australia', '뉴질랜드': 'New Zealand',
  '베트남': 'Vietnam', '대만': 'Taiwan', '인도네시아': 'Indonesia',
};

/** 분류 태그에서 나라를 찾는다. '인도네시아'처럼 다른 이름을 품은 경우 긴 이름을 쓴다. */
export function findCountry(tags: string[]): string | undefined {
  const hits = Object.keys(COUNTRY_MAPPING).filter(k => tags.some(t => t.includes(k)));
  return hits.find(k => !hits.some(other => other !== k && other.includes(k)));
}

/** 늘 자리를 두는 문학상. 카탈로그의 수상 문구에 match가 들어 있으면 그 상으로 센다. */
const MAJOR_HONORS = [
  { nameKo: '노벨문학상', nameEn: 'Nobel Prize in Literature', match: '노벨문학상' },
  { nameKo: '부커상', nameEn: 'The Booker Prize', match: '부커' },
  { nameKo: '공쿠르상', nameEn: 'Prix Goncourt', match: '공쿠르' },
  { nameKo: '퓰리처상', nameEn: 'Pulitzer Prize', match: '퓰리처' },
  { nameKo: '이상문학상', nameEn: 'Yi Sang Literary Award', match: '이상문학상' },
];

/** 100쪽을 0.55cm로 본 한 쪽의 두께(m) */
const METERS_PER_PAGE = 0.000055;
const MAX_THICK_BOOKS = 6;
const MAX_NEARLY_DONE = 2;

const KOR_MONTHS = ['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];

export function computeStats(rawData: RawStatsData, yearFilter: YearFilter): StatsData {
  const { logs, works, editions, seriesTotal, seriesIds } = rawData;
  const editionMap = new Map(editions.map(e => [e.id, e]));

  const workWithCoverLookup = works.reduce<Record<string, WorkWithCover>>((acc, w) => {
    const repEdition = editions.find(e => e.id === w.representative_edition_id);
    const firstEdition = editions.find(e => e.work_id === w.id);
    acc[w.id] = { ...w, displayCover: repEdition?.cover_url || firstEdition?.cover_url || '' };
    return acc;
  }, {});

  const filterByYear = (log: StatsLog) =>
    yearFilter === 'all' || new Date(log.created_at).getFullYear() === yearFilter;

  const completionLogs = logs.filter(l => l.log_type === 'set_completion');
  const completionLogsForPeriod = completionLogs.filter(filterByYear);

  const editionSetTotalCounts: Record<string, number> = {};
  // 열쇠는 기록의 edition_set_id와 같은 모양(`<작품 id>::<출판사>`, 출판사가 비면 빈 문자열)
  editions.forEach(e => {
    const setKey = `${e.work_id}::${e.publisher ?? ''}`;
    editionSetTotalCounts[setKey] = (editionSetTotalCounts[setKey] || 0) + 1;
  });

  const completedVolumesPerSet: Record<string, Set<string>> = {};
  const completedEditionIds = new Set<string>();

  logs.forEach(log => {
    if (log.log_type !== 'volume' || log.reading_state !== 'completed' || !log.volume_id) return;
    const editionId = log.volume_id.replace('vol-', '');
    const edition = editionMap.get(editionId);
    if (!edition) return;
    completedEditionIds.add(editionId);
    const setKey = `${edition.work_id}::${edition.publisher ?? ''}`;
    if (!completedVolumesPerSet[setKey]) completedVolumesPerSet[setKey] = new Set();
    completedVolumesPerSet[setKey].add(editionId);
  });

  const allReadWorkIds = new Set<string>();
  Object.entries(completedVolumesPerSet).forEach(([setKey, editionIds]) => {
    if (editionIds.size === editionSetTotalCounts[setKey]) allReadWorkIds.add(setKey.split('::')[0]);
  });
  completionLogs.forEach(log => { if (log.work_id) allReadWorkIds.add(log.work_id); });

  const periodReadWorkIds = yearFilter === 'all'
    ? allReadWorkIds
    : new Set(completionLogsForPeriod.map(l => l.work_id).filter((id): id is string => Boolean(id)));

  const totalWorks = periodReadWorkIds.size;
  const completionYears = Array.from(new Set(
    completionLogs.map(l => new Date(l.created_at).getFullYear())
  ));

  const periodCompletedEditionIds = yearFilter === 'all'
    ? completedEditionIds
    : new Set<string>(
        logs
          .filter(l => l.log_type === 'volume' && l.reading_state === 'completed' && filterByYear(l) && l.volume_id)
          .map(l => l.volume_id!.replace('vol-', ''))
      );

  const totalPages = Array.from(periodCompletedEditionIds).reduce(
    (acc, id) => acc + (editionMap.get(id)?.page_count || 0), 0
  );
  const yearsWithData = completionYears.length || 1;
  const annualAvg = yearFilter === 'all' ? Number((totalWorks / yearsWithData).toFixed(1)) : totalWorks;

  // 평균 쪽수: 쪽수를 아는 완독 작품만으로 낸다. 카탈로그에 없는 책·쪽수 0인 판본이 분모에만 들어가 평균이 낮아지지 않게.
  const pagesByWork = new Map<string, number>();
  periodCompletedEditionIds.forEach(id => {
    const e = editionMap.get(id);
    if (e && (e.page_count ?? 0) > 0) pagesByWork.set(e.work_id, (pagesByWork.get(e.work_id) ?? 0) + (e.page_count ?? 0));
  });
  let knownPages = 0;
  let pagesKnownWorkCount = 0;
  periodReadWorkIds.forEach(id => {
    const pages = pagesByWork.get(id);
    if (pages) { knownPages += pages; pagesKnownWorkCount += 1; }
  });
  const avgPagesPerBook = pagesKnownWorkCount > 0 ? Math.round(knownPages / pagesKnownWorkCount) : 0;
  const missingWorkCount = Array.from(periodReadWorkIds).filter(id => !workWithCoverLookup[id]).length;

  // 한 권짜리 판본은 별점·인생책을 권 기록에 남긴다(자동 생성된 세트 기록은 비어 있음)
  const volumeReviewBySet = new Map<string, { rating: number | null; liked: boolean }>();
  const completedVolumeCountBySet = new Map<string, number>();
  logs.forEach(log => {
    if (log.log_type !== 'volume' || log.reading_state !== 'completed' || !log.edition_set_id) return;
    volumeReviewBySet.set(log.edition_set_id, { rating: log.rating ?? null, liked: !!log.liked });
    completedVolumeCountBySet.set(log.edition_set_id, (completedVolumeCountBySet.get(log.edition_set_id) ?? 0) + 1);
  });
  const reviewOf = (log: StatsLog) => {
    const own = { rating: log.rating ?? null, liked: !!log.liked };
    if (!log.edition_set_id) return own;
    // 권 수를 모르는 판본(카탈로그에 없는 책)은 완독한 권 기록이 하나뿐일 때 한 권짜리로 보고 그 별점을 이어 받는다
    const count = editionSetTotalCounts[log.edition_set_id] ?? completedVolumeCountBySet.get(log.edition_set_id);
    if (count !== 1) return own;
    const vol = volumeReviewBySet.get(log.edition_set_id);
    return vol ? { rating: own.rating ?? vol.rating, liked: own.liked || vol.liked } : own;
  };
  const periodReviews = completionLogsForPeriod.map(reviewOf);

  const validRatings = periodReviews.map(r => r.rating ?? 0).filter(r => r > 0);
  const avgRating = validRatings.length
    ? (validRatings.reduce((sum, r) => sum + r, 0) / validRatings.length).toFixed(1)
    : '0.0';
  const lifeBookCount = periodReviews.filter(r => r.liked).length;

  // 시리즈 완주: 카탈로그 시리즈 id를 받으면 그 시리즈만, 같은 시리즈는 한 번 (분모와 같은 범위라 100%를 넘지 않는다)
  const seriesLogsForPeriod = logs.filter(l => l.log_type === 'series_completion' && filterByYear(l));
  const seriesCompletedCount = seriesIds
    ? new Set(seriesLogsForPeriod.map(l => l.series_id).filter((id): id is string => !!id && seriesIds.includes(id))).size
    : seriesLogsForPeriod.length;
  const seriesCompletionRate = seriesTotal > 0 ? Math.round((seriesCompletedCount / seriesTotal) * 100) : 0;

  const ratingDist = [1,2,3,4,5].map(r => ({
    rating: `${r}점`,
    count: validRatings.filter(v => Math.floor(v) === r).length,
  }));

  const monthCounts: Record<number, number> = {};
  completionLogsForPeriod.forEach(l => {
    const month = new Date(l.created_at).getMonth();
    monthCounts[month] = (monthCounts[month] || 0) + 1;
  });
  const monthlyDist = KOR_MONTHS.map((month, index) => ({ month, count: monthCounts[index] || 0 }));

  const authorCounts: Record<string, number> = {};
  periodReadWorkIds.forEach(id => {
    const w = workWithCoverLookup[id];
    if (w?.author) authorCounts[w.author] = (authorCounts[w.author] || 0) + 1;
  });
  const authorDist = Object.entries(authorCounts).map(([name,count]) => ({name,count})).sort((a,b)=>b.count-a.count);

  const genreCounts: Record<string, number> = {};
  periodReadWorkIds.forEach(id => {
    const genre = workWithCoverLookup[id]?.genre;
    if (!genre) return;
    genre.split(',').map(t=>t.trim()).filter(Boolean).forEach(tag => {
      genreCounts[tag] = (genreCounts[tag] || 0) + 1;
    });
  });
  const totalGenreEntries = Object.values(genreCounts).reduce((s,n)=>s+n,0) || 1;
  const genreDist = Object.entries(genreCounts)
    .map(([genre,count]) => ({genre,count,percent:Math.round((count/totalGenreEntries)*100)}))
    .sort((a,b)=>b.count-a.count);

  const publisherCounts: Record<string, number> = {};
  completionLogsForPeriod.forEach(l => {
    const pub = (l.edition_set_id || '').split('::')[1] || '';
    if (pub) publisherCounts[pub] = (publisherCounts[pub] || 0) + 1;
  });
  const publisherDist = Object.entries(publisherCounts).map(([publisher,count])=>({publisher,count})).sort((a,b)=>b.count-a.count);

  const countryDataMap: Record<string, { works: WorkWithCover[] }> = {};
  periodReadWorkIds.forEach(id => {
    const w = workWithCoverLookup[id];
    if (!w) return;
    const tags = (w.genre || '').split(',').map(t=>t.trim());
    const found = findCountry(tags) || '미분류';
    (countryDataMap[found] ??= { works: [] }).works.push(w);
  });

  const targetTitle = '노벨 연구소 선정 최고의 책';
  const nobelBestBooks = works
    .filter(w => Array.isArray(w.lists) ? w.lists.includes(targetTitle) : false)
    .map(w => ({ ...workWithCoverLookup[w.id], ...w, displayCover: workWithCoverLookup[w.id]?.displayCover || '' }));
  const readNobelCount = nobelBestBooks.filter(w => allReadWorkIds.has(w.id)).length;
  const challengeTotal = nobelBestBooks.length || 100;

  const seriesCollections = collectSeries(rawData, allReadWorkIds, completedEditionIds, workWithCoverLookup);

  // 벽돌책: 다 읽은 판본(세트)마다 쪽수를 더하고, 작품마다 가장 두꺼운 판본 하나만 남긴다
  const finishedSetKeys = new Set(completionLogsForPeriod.map(l => l.edition_set_id).filter((k): k is string => !!k));
  if (yearFilter === 'all') {
    Object.entries(completedVolumesPerSet).forEach(([setKey, ids]) => {
      if (ids.size === editionSetTotalCounts[setKey]) finishedSetKeys.add(setKey);
    });
  }
  const thickestByWork = new Map<string, ThickBook>();
  editionsBySet(editions).forEach((members, setKey) => {
    if (!finishedSetKeys.has(setKey)) return;
    const work = workWithCoverLookup[members[0].work_id];
    const pages = members.reduce((sum, e) => sum + (e.page_count || 0), 0);
    if (!work || pages <= 0 || pages <= (thickestByWork.get(work.id)?.pages ?? 0)) return;
    thickestByWork.set(work.id, {
      workId: work.id, title: work.title, author: work.author, publisher: members[0].publisher ?? '', pages,
      coverUrl: members.find(e => e.cover_url)?.cover_url || work.displayCover,
      spineUrl: members.length === 1 ? members[0].spine_url || null : null,
    });
  });
  const thickestBooks = [...thickestByWork.values()].sort((a, b) => b.pages - a.pages).slice(0, MAX_THICK_BOOKS);

  const { literaryHonors, honoredAuthorCount } = collectHonors(rawData, allReadWorkIds, workWithCoverLookup);

  return {
    seriesCollections, thickestBooks, heightMeters: totalPages * METERS_PER_PAGE, literaryHonors, honoredAuthorCount,
    totalWorks, annualAvg, totalPages, avgPagesPerBook, pagesKnownWorkCount, missingWorkCount, avgRating, lifeBookCount,
    seriesCompletionRate, seriesCompletedCount, seriesTotalCount: seriesTotal,
    ratingDist, monthlyDist, authorDist, genreDist, publisherDist, countryDataMap,
    nobelBestBooks, readWorkIds: allReadWorkIds,
    challenge: { read: readNobelCount, total: challengeTotal, percent: Math.round((readNobelCount/challengeTotal)*100) },
    allCompletedWorks: Array.from(allReadWorkIds).map(id=>workWithCoverLookup[id]).filter((w): w is WorkWithCover => Boolean(w)),
    completionYears,
  };
}

/** 판본을 세트 열쇠(`<작품 id>::<출판사>`)로 묶는다 */
function editionsBySet(editions: StatsEdition[]): Map<string, StatsEdition[]> {
  const sets = new Map<string, StatsEdition[]>();
  editions.forEach(e => {
    const key = `${e.work_id}::${e.publisher ?? ''}`;
    const members = sets.get(key);
    if (members) members.push(e);
    else sets.set(key, [e]);
  });
  return sets;
}

function collectSeries(
  { series = [], editions }: RawStatsData,
  readWorkIds: Set<string>,
  completedEditionIds: Set<string>,
  lookup: Record<string, WorkWithCover>,
): SeriesCollection[] {
  const pagesByWork = new Map<string, number>();
  editions.forEach(e => {
    if (completedEditionIds.has(e.id)) pagesByWork.set(e.work_id, (pagesByWork.get(e.work_id) ?? 0) + (e.page_count || 0));
  });
  const all = series.map(s => {
    const works = s.workIds.map(id => lookup[id]).filter(Boolean)
      .map(w => ({ id: w.id, title: w.title, cover: w.displayCover, read: readWorkIds.has(w.id) }));
    const done = works.filter(w => w.read).length;
    return {
      id: s.id, title: s.title, author: s.author, total: works.length, done,
      complete: works.length > 0 && done === works.length,
      totalPages: works.reduce((sum, w) => sum + (pagesByWork.get(w.id) ?? 0), 0),
      works,
    };
  });
  const nearlyDone = all
    .filter(s => s.done > 0 && !s.complete)
    .sort((a, b) => (a.total - a.done) - (b.total - b.done))
    .slice(0, MAX_NEARLY_DONE);
  return [...all.filter(s => s.complete), ...nearlyDone];
}

function collectHonors(
  { authors = [], works }: RawStatsData,
  readWorkIds: Set<string>,
  lookup: Record<string, WorkWithCover>,
): { literaryHonors: LiteraryHonor[]; honoredAuthorCount: number } {
  // '노벨문학상 수상 작가'와 '노벨문학상'을 같은 상으로 본다
  const awardsOf = (a: { awards: string[] | null }) => (a.awards ?? []).map(x => x.replace(/\s*수상(\s*작가)?$/, '').trim());
  const isMajor = (award: string) => MAJOR_HONORS.some(h => award.includes(h.match));
  // 'BBC 선정 위대한 작가'처럼 상이 아닌 문구는 세지 않는다
  const others = [...new Set(authors.flatMap(awardsOf).filter(x => x.endsWith('상') && !isMajor(x)))];
  const honoredAuthors = new Set<string>();

  const literaryHonors = [
    ...MAJOR_HONORS.map(h => ({ ...h, has: (award: string) => award.includes(h.match) })),
    ...others.map(name => ({ nameKo: name, nameEn: '', has: (award: string) => award === name })),
  ].map(({ nameKo, nameEn, has }) => {
    const winners = new Set(authors.filter(a => awardsOf(a).some(has)).map(a => a.name));
    const all = works.filter(w => winners.has(w.author)).map(w => ({
      id: w.id, title: w.title, author: w.author, cover: lookup[w.id].displayCover, read: readWorkIds.has(w.id),
    }));
    const read = all.filter(w => w.read);
    const readAuthors = new Set(read.map(w => w.author));
    readAuthors.forEach(name => honoredAuthors.add(name));
    // 대표 작품은 작가마다 한 권씩 먼저 고르고, 모자라면 같은 작가의 다른 책으로 채운다
    const firsts = [...readAuthors].map(name => read.find(w => w.author === name)!);
    return {
      key: nameKo, nameKo, nameEn,
      authorCount: readAuthors.size, registeredCount: winners.size, workCount: read.length,
      progress: winners.size > 0 ? Math.round((readAuthors.size / winners.size) * 100) : 0,
      sampleWorks: [...firsts, ...read.filter(w => !firsts.includes(w))].slice(0, 3),
      works: [...read, ...all.filter(w => !w.read)],
    };
  });
  return { literaryHonors, honoredAuthorCount: honoredAuthors.size };
}
