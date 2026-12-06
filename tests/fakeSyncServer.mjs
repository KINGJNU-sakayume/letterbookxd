// Life Hub의 /letterbookxd/v1/sync를 메모리에서 흉내 낸다 (life-hub src/sync/api.js 대로: version, 412, sha256, 413, 415, 428).
// 문서는 둘이다: 기록 문서(경로 '')와 카탈로그 추가분 문서(경로 '/catalog'). 버전은 문서마다 따로 매겨진다.
// 문서 모양 검사는 life-hub src/sync/checks.js와 같다.
// Synthetic data only; no real requests.
import { createHash } from 'node:crypto';

const META = (row) => ({ version: row.version, sha256: row.sha256, size_bytes: row.size_bytes, written_at: row.written_at, device: row.device ?? null });
const json = (status, value, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

const CHECKS = {
  logs: (d) => d.app === 'letterbookxd' && d.version === 2 && Array.isArray(d.logs) && (d.tombstones === undefined || Array.isArray(d.tombstones)),
  catalog: (d) => d.app === 'letterbookxd' && d.doc === 'catalog' && d.version === 1 && !Object.hasOwn(d, 'logs'),
};

/** 문서 하나의 버전들과 시험용 훅 */
function docStore(now, target = {}) {
  const versions = [];
  return Object.assign(target, {
    versions,
    puts: [],
    gets: 0,
    /** PUT 처리 전에 부르는 훅 (다른 기기의 끼어든 쓰기를 흉내 낸다) */
    beforePut: null,
    /** 한 번만: 'lose-response' 쓰기는 반영되지만 응답이 유실됨, 'stale-after-commit' 반영되고 412로 답함, 'status:500' */
    nextPut: null,
    current: () => versions.at(-1) ?? null,
    docs: () => versions.map((v) => JSON.parse(v.body)),
    deleteAll: () => { versions.length = 0; },
    commit(body, device = null) {
      const bytes = Buffer.from(body, 'utf8');
      const row = {
        version: (versions.at(-1)?.version ?? 0) + 1, body, size_bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'), device, written_at: new Date(now()).toISOString(),
      };
      versions.push(row);
      return row;
    },
  });
}

export function createFakeSyncServer({ now, maxBytes = 1048576, catalogMaxBytes = 1048576 } = {}) {
  // 기록 문서는 예전처럼 server 자체에 (server.versions, server.puts, server.nextPut …)
  const server = docStore(now, {
    /** 'inbox-only'이면 동기화 경로가 insufficient_scope 403, 'other'면 일반 403 (두 문서 모두) */
    scopeMode: 'ok',
    /** 한 번만 네트워크 오류로 만들 요청 종류 ('GET', 'PUT', 'GET/meta', 'GET/catalog', 'PUT/catalog' …) */
    failNext: null,
    /** false면 /catalog 경로가 없는 옛 Hub처럼 404 */
    catalogEnabled: true,
  });
  server.catalog = docStore(now);
  const stores = { '': [server, CHECKS.logs, () => maxBytes], '/catalog': [server.catalog, CHECKS.catalog, () => catalogMaxBytes] };

  server.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.pathname === '/oauth/token') return json(200, { access_token: 'access-synthetic', refresh_token: 'refresh-synthetic', token_type: 'Bearer', expires_in: 3600 });
    const method = init.method ?? 'GET';
    const rest = u.pathname.replace('/letterbookxd/v1/sync', '');
    if (server.failNext && (server.failNext === method || server.failNext === `${method}${rest}`)) {
      server.failNext = null;
      throw new TypeError('network down');
    }
    if (server.scopeMode === 'inbox-only') return json(403, { error: 'insufficient_scope' }, { 'WWW-Authenticate': 'Bearer error="insufficient_scope", scope="letterbookxd:sync"' });
    if (server.scopeMode === 'other') return json(403, { error: 'Token is not valid for this Life Hub' });
    const docPath = rest.endsWith('/meta') ? rest.slice(0, -'/meta'.length) : rest;
    const entry = stores[docPath];
    if (!entry || (docPath === '/catalog' && !server.catalogEnabled)) return json(404, { error: 'Not found' });
    const [store, check, limit] = entry;
    if (rest === docPath && method === 'GET') {
      store.gets++;
      const row = store.current();
      return row ? json(200, { ...META(row), doc: JSON.parse(row.body) }) : json(404, { error: 'No document yet' });
    }
    if (rest !== docPath && method === 'GET') {
      const row = store.current();
      return row ? json(200, META(row)) : json(404, { error: 'No document yet' });
    }
    if (rest === docPath && method === 'PUT') return put(store, check, limit(), init);
    return json(405, { error: 'Method not allowed' });
  };
  server.put = (init) => put(server, CHECKS.logs, maxBytes, init);
  return server;
}

async function put(store, check, maxBytes, init) {
  const h = new Headers(init.headers);
  const body = String(init.body ?? '');
  store.puts.push({ ifMatch: h.get('If-Match'), ifNoneMatch: h.get('If-None-Match'), device: h.get('X-Device-Label'), body });
  if (store.beforePut) { const hook = store.beforePut; hook(store); }
  const ifMatch = h.get('If-Match');
  const ifNoneMatch = h.get('If-None-Match');
  if (ifMatch === null && ifNoneMatch === null) return json(428, { error: 'If-Match is required' });
  if (!/^application\/json/i.test(h.get('Content-Type') ?? '')) return json(415, { error: 'application/json required' });
  if (Buffer.byteLength(body, 'utf8') > maxBytes) return json(413, { error: 'Document too large' });
  let doc;
  try { doc = JSON.parse(body); } catch { return json(400, { error: 'Invalid JSON' }); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !check(doc)) return json(400, { error: 'Invalid document' });
  const label = h.get('X-Device-Label');
  if (label !== null && !/^[\x20-\x7e]{1,40}$/.test(label.trim())) return json(400, { error: 'Invalid X-Device-Label' });
  const base = ifNoneMatch !== null ? 0 : Number(/\d+/.exec(ifMatch)?.[0]);
  const cur = store.current();
  if ((cur?.version ?? 0) !== base) return json(412, { error: 'Precondition failed', current: cur ? META(cur) : null });
  const mode = store.nextPut;
  store.nextPut = null;
  if (mode === 'status:500') return json(500, { error: 'Internal error' });
  const row = store.commit(body, label?.trim() ?? null);
  if (mode === 'lose-response') throw new TypeError('response lost');
  if (mode === 'stale-after-commit') return json(412, { error: 'Precondition failed', current: META(row) });
  return json(200, { version: row.version, sha256: row.sha256, written_at: row.written_at });
}
