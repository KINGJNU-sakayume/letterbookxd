/**
 * 결정적 id (design/BOOK_ENTRY.md 3.1): RFC 9562 5.5절 UUIDv5 (SHA-1, 앞 16바이트, version 5, variant 10), 소문자 36자.
 * 같은 Life Hub 제안이면 어느 기기에서든 같은 id가 나와, 두 기기가 같은 제안을 적용해도 중복 행이 생기지 않는다.
 * import 없는 파일이다(테스트가 따로 컴파일할 수 있게).
 */

export const NAMESPACE_URL = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';
export const NAMESPACE_DNS = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
/** UUIDv5(NAMESPACE_URL, ADDITIONS_NS_URL). 상수로 고정하고, 테스트가 다시 계산해 확인한다. */
export const ADDITIONS_NS_URL = 'https://kingjnu-sakayume.github.io/letterbookxd/catalog-additions/v1';
export const ADDITIONS_NS = 'e88f3d9a-262d-53ed-bcc4-f5419b2fc99e';

export type Sha1 = (data: Uint8Array) => Promise<ArrayBuffer | Uint8Array>;
const subtleSha1: Sha1 = (data) => crypto.subtle.digest('SHA-1', data as Uint8Array<ArrayBuffer>);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidBytes(uuid: string): Uint8Array {
  if (!UUID.test(uuid)) throw new Error('UUID 형식이 아닙니다.');
  const hex = uuid.replace(/-/g, '');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function uuidv5(namespace: string, name: string, sha1: Sha1 = subtleSha1): Promise<string> {
  const ns = uuidBytes(namespace);
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(ns.length + nameBytes.length);
  input.set(ns);
  input.set(nameBytes, ns.length);
  const hash = new Uint8Array(await sha1(input));
  const b = hash.slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 책 이름 정규화 (resolve.normalizeTitle, Hub normBook과 같음): NFKC, 소문자, 글자·숫자만 */
export const normBookName = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** 저자 이름 정규화 (결정 2): NFKC, 소문자, 공백과 마침표 제거. 가운뎃점·하이픈은 남긴다. */
export const normAuthor = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s.]+/gu, '');

/** 판본 역할 문자열: 순번이 아니라 내용으로 (카드에서 판본 순서를 바꿔도 같은 id) */
export const editionRole = (publisher: string, volume: string | null) => `edition:${normBookName(publisher)}/${normBookName(volume ?? '')}`;

/** 저자 id: 이름에서만 (hubId와 무관, 다른 제안이 같은 저자를 만들어도 같은 id) */
export const authorIdFor = (name: string, sha1?: Sha1) => uuidv5(ADDITIONS_NS, `author-name|${normAuthor(name)}`, sha1);

/** 제안 하나의 id들: 작품·시리즈와 판본 역할마다 */
export async function deriveBookEntryIds(
  hubId: string, editions: Array<{ publisher: string; volume: string | null }>, authorName: string, sha1?: Sha1,
): Promise<{ work: string; series: string; author: string; editions: Record<string, string> }> {
  const role = (r: string) => uuidv5(ADDITIONS_NS, `${hubId}|${r}`, sha1);
  const out = { work: await role('work'), series: await role('series'), author: await authorIdFor(authorName, sha1), editions: {} as Record<string, string> };
  for (const e of editions) {
    const r = editionRole(e.publisher, e.volume);
    out.editions[r] = await role(r);
  }
  return out;
}
