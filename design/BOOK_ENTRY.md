# 책 등록 (`book_entry`) — 책장 쪽 설계

> **상태: 설계 초안 (2026-12-06). 코드 없음.** 소유자가 이 문서를 승인한 뒤 12절의 단계로 따로 구현합니다.
> Life Hub 쪽 설계는 life-hub 저장소의 [`docs/P3_LETTERBOOKXD_BOOK_ENTRY.md`](https://github.com/KINGJNU-sakayume/life-hub/blob/main/docs/P3_LETTERBOOKXD_BOOK_ENTRY.md)
> (이하 **①**, 2026-12-06 확정, Hub 단계 H1·H2 구현됨)와 [`docs/P6_SYNC.md`](https://github.com/KINGJNU-sakayume/life-hub/blob/main/docs/P6_SYNC.md) 12절입니다.
> 이 문서(**②**)는 책장이 맡는 부분만 정합니다. 둘이 어긋나면 ①이 기준이고, 어긋나는 곳은 14절에 모았습니다.
> 이 문서의 모든 예시는 가상 데이터입니다. 인증키·토큰·실제 독서 기록은 없습니다.

## 0. 목표, 범위, 용어

Claude 채팅에서 "이 책 등록해 줘" → Claude가 Life Hub에 `book_entry` 제안 → 소유자가 Claude 카드(또는 책장)에서 승인 →
책장이 국립중앙도서관 ISBN(International Standard Book Number, 국제표준도서번호) 서지정보 API(Application Programming
Interface, 응용 프로그램 인터페이스)로 ISBN·쪽수·표지를 채워 **카탈로그 추가분**에 넣고 → 영수증을 보내 `confirmed`.

| 용어 | 뜻 |
| --- | --- |
| 번들 | 배포된 `src/data/catalog.json` |
| 편집본 | 이 기기의 `catalogOverride` (번들의 전체 사본, 기기 밖으로 나가지 않음) |
| 기반(base) | 편집본이 있으면 편집본, 없으면 번들 |
| 추가분(additions) | 이 문서가 새로 만드는 층. 행 단위로 기기 간 동기화됨 |
| 유효 카탈로그 | 기반 + 추가분. 앱의 모든 화면이 읽는 카탈로그 |
| 제안 키 | Hub 목록 항목의 `key` = `<source>:<idempotency_key>` (영수증·거절의 열쇠) |
| `hub_id` | Hub 목록 항목의 `hub_id` = MCP 결과의 `candidate_id` (UUID) |

바꾸지 않는 것: `reading_record` 계약과 처리, 독서 기록 동기화 문서 v2(`/letterbookxd/v1/sync`)의 형식과 병합 규칙,
번들 `catalog.json`의 행 모양(snake_case), 편집본의 `baseHash` 흐름.

동기화 통로는 ①이 **(나) 두 번째 문서 `/letterbookxd/v1/sync/catalog`**로 확정했습니다(① 5절). 그래서 이 문서는 그 안 하나만
씁니다. (첫 번째 안이었다면 바뀌었을 곳은 9.1절 끝에 한 줄로 남깁니다.)

---

## 1. 데이터 모델

### 1.1 저장 위치 (Dexie v4)

`src/storage/db.ts`에 버전 4를 더합니다. **새 테이블만** 만들고 기존 테이블·데이터는 건드리지 않습니다(v3 묘비 추가와 같은 방식).

```ts
// v4: 카탈로그 추가분과 그 묘비만 더한다. logs·tombstones·settings·catalogOverride는 그대로.
this.version(4).stores({
  additions: 'key, kind',          // key = `${kind}:${id}`
  additionTombstones: 'key, kind',
});
```

| 테이블 | 열쇠 | 내용 | 백업 | 동기화 |
| --- | --- | --- | --- | --- |
| `additions` | `kind:id` | 살아 있는 추가분 행 | 들어감(8.1) | `catalog` 문서 |
| `additionTombstones` | `kind:id` | 지운 추가분 행의 흔적 | 안 들어감 | `catalog` 문서 |
| `settings` `sync.clock` | — | `catalogServer` 필드 하나를 더함(2.4) | 안 들어감 | — |

- 업그레이드 영향: 빈 테이블 두 개가 생길 뿐입니다. 테스트 「Dexie v3 → v4 업그레이드」로 기존 기록·설정·편집본·묘비가 그대로인지 확인합니다.
- 되돌리기(옛 앱이 v4 DB를 여는 경우): Dexie 4는 설치된 버전이 선언보다 높을 때의 동작을 버전마다 다르게 다룹니다.
  1단계(S2) 구현 때 "v3 코드로 v4 DB 열기" 테스트를 먼저 써서 확인하고, 열리지 않으면 되돌리기 절차에 "새 테이블이 빈 v4를
  그대로 둔 채 v4 선언만 남기는 되돌리기 PR"을 적습니다(데이터를 지우는 되돌리기는 하지 않음).

### 1.2 행 모양

```ts
type AdditionKind = 'work' | 'edition' | 'series' | 'author';

interface AdditionRow {
  key: string;                 // `${kind}:${id}`
  kind: AdditionKind;
  id: string;                  // 카탈로그 행 id와 같다
  row: DbWork | DbEdition | DbSeries | DbAuthor;   // catalog.json 행 그대로 (snake_case, id 포함)
  updatedAt: string;           // ISO, 시각 규칙(2.4)으로 찍은 도장
  meta: {
    source: { type: 'life_hub'; proposalKey: string; hubId: string } | { type: 'admin' };
    /** 판본만: 서지 보강 상태 */
    biblio?: 'needed' | 'done' | 'skipped';
  };
}

interface AdditionTombstone {
  key: string;
  kind: AdditionKind;
  id: string;
  deletedAt: string;
  reason: 'deleted' | 'promoted';
  /** reason === 'promoted'일 때만: 지우기 직전의 행 (8.3) */
  row?: DbWork | DbEdition | DbSeries | DbAuthor;
}
```

- `row`는 번들 행과 **같은 모양**이라 내보내기(8.2)와 합성(1.3)이 변환 없이 됩니다. `row.id === id`, 판본은 `row.work_id`가 있어야 합니다(검증).
- 빈 서지정보는 지금 관리 화면이 쓰는 표기를 그대로 씁니다: `isbn: ''`, `page_count: 0`, `cover_url: ''`. 타입은 바뀌지 않습니다.
- **"서지 보강 필요"** = `meta.biblio === 'needed'`. 처음 만들 때 `isbn && page_count > 0 && cover_url`이면 `'done'`, 아니면
  `'needed'`. 관리 화면에서 세 값이 모두 채워지면 자동으로 `'done'`, 소유자가 「그대로 두기」를 누르면 `'skipped'`(더 묻지 않음).
  `meta`도 행의 일부라 함께 동기화됩니다. 내보내기에는 들어가지 않습니다.
- 출처 제안 키: `meta.source.proposalKey`·`hubId`. "이 제안은 이미 적용됨" 판정(4.6)과 관리 화면의 "Claude에서 등록" 표시에 씁니다.
  제안의 메모(`note`)·Claude가 쓴 다른 글은 저장하지 않습니다(카탈로그 행에 들어간 제목·소개 등만 남음).

검증 함수 `validateAdditionRow(v)` / `validateAdditionTombstone(v)`(순수, `src/catalog/additions.ts`):
kind가 넷 중 하나, `key === kind + ':' + id`, id가 `^[A-Za-z0-9_-]{1,64}$`(① 6절: refs와 영수증 형식을 둘 다 만족),
시각이 `Date.parse` 가능, `row`가 kind별 필수 필드(작품: `title`·`author` 문자열, 판본: `work_id`·`publisher` 문자열과
`isbn`·`cover_url` 문자열·`page_count` 0 이상 정수, 시리즈: `title`·`author`, 저자: `name`)를 가짐, 문자열 길이 상한(제목 200,
소개 2,000 등, 구현 때 표로 고정). 통과 못 한 행은 병합이 버리고 개수만 알립니다(로그 동기화의 `dropped`와 같음).

### 1.3 유효 카탈로그 합성 (순수 함수)

`src/catalog/additions.ts`:

```ts
interface AdditionsState { rows: AdditionRow[]; tombstones: AdditionTombstone[] }

/** 기반 + 추가분. 같은 입력이면 같은 출력(정렬은 normalizeCatalog). */
export function composeCatalog(base: CatalogData, additions: AdditionsState): CatalogData;
```

규칙:

1. 기반의 모든 행을 넣습니다.
2. 살아 있는 추가분 행을 kind별로 넣되, **기반에 같은 kind·id가 있으면 넣지 않습니다**(기반이 이김 = 승격된 행, 8.3).
3. `reason: 'promoted'` 묘비에 `row`가 있고 기반에 그 id가 없으면 그 `row`를 넣습니다(오래된 편집본을 쓰는 기기에서 승격된 책이 사라지지 않게).
4. 저자 이름 중복: 앱은 작품의 `author` 문자열로 저자 행을 찾으므로(`fetchAuthorByName`), 같은 `name`이 둘 이상이면 하나만 남깁니다.
   우선순위: 기반 행 > 추가분 중 `updatedAt`이 가장 늦은 행 > id가 작은 행.
5. 작품이 없는 판본(작품이 기반에서 지워졌거나 아직 안 온 경우)은 그대로 둡니다. 화면은 작품 단위로 묶으므로 보이지 않을 뿐이고,
   관리 화면 「서지 보강」 탭 아래 "연결이 끊긴 추가분"에 보입니다.
6. 결과는 `normalizeCatalog`로 정렬합니다.

### 1.4 `catalogSource.ts`와 `catalogStore.ts`의 변경

`catalogSource.ts` 스냅샷:

```ts
interface Snapshot {
  bundled: CatalogData;
  bundledHash: string;
  override: CatalogOverride | null;
  base: CatalogData;            // override?.catalog ?? bundled
  additions: AdditionsState;    // 병합(2절)으로 정리된, 검증 통과 행만
  catalog: CatalogData;         // composeCatalog(base, additions)
}
```

| 함수 | 지금 | 바뀐 뒤 |
| --- | --- | --- |
| `getCatalog()` | 기반 | 유효 카탈로그 (모든 화면·`seriesInfoForWork`·내보내기가 자동으로 추가분을 봄) |
| `getCatalogStatus()` | 편집본·stale·개수 | 그대로 + `additions: { works, editions, biblioNeeded }`. 개수는 유효 카탈로그 기준 |
| `mutateCatalog(fn)` | 기반 사본을 고쳐 편집본에 저장 | 유효 카탈로그 사본을 고친 뒤 **id 기준으로 나눠 쓰기**(7.1). 관리 화면 코드는 그대로 |
| 새 `getAdditionsState()` | — | 동기화·백업용 |
| 새 `writeAdditions(change)` | — | 행 넣기·고치기·묘비를 한 Dexie 트랜잭션(`additions`, `additionTombstones`, `settings`)으로. 도장은 `nextStamp` |
| 새 `applyRemoteAdditions(doc)` | — | 동기화 병합 결과 반영(2.5) |
| `subscribeCatalog` | 편집본 쓰기 뒤 알림 | 추가분 쓰기·동기화 반영·백업 불러오기 뒤에도 알림 |

캐시 무효화: 추가분이 바뀌는 모든 길(`writeAdditions`, `applyRemoteAdditions`, 백업 불러오기)은 `mutateCatalog`와 같은
`queue`에 줄을 서고, 끝나면 `snapshot = null`(또는 새 스냅샷) + `notify()`. 편집본 쓰기와 추가분 쓰기가 섞여 순서가 꼬이지 않습니다.

`catalogStore.ts`: 지금은 관리 화면이 `reload()`를 직접 부릅니다(상태가 `idle → loading → ready`로 바뀌어 화면이 깜빡임).
동기화로 들어온 추가분은 어느 화면에서든 생기므로 **조용한 갱신** `refresh()`를 더합니다.

- `refresh()`: `status === 'ready'`일 때만, `fetchCatalog()` 결과로 `works/series/authors`만 바꿉니다. `status`는 그대로입니다.
  진행 중인 `refresh`가 있으면 끝난 뒤 한 번 더(합치기).
- 모듈 수준에서 `subscribeCatalog(() => useCatalogStore.getState().refresh())`.
- 기존 `reload()`는 관리 화면용으로 남깁니다.

이것으로 결정 6("새로고침 없이 다시 맞춰짐")의 화면 쪽은 됩니다: `ReviewDialog`는 `useCatalogStore((s) => s.works)`를 읽으므로
새 책이 들어오면 다시 그려집니다. 자동 반영 쪽은 4.7절.

---

## 2. 병합 규칙 (기기 간)

### 2.1 규칙

`mergeAdditions(...states)`(순수, `src/catalog/additions.ts`). 각 행과 묘비는 그 열쇠(`kind:id`)의 **이벤트**입니다.
행의 시각은 `updatedAt`, 묘비의 시각은 `deletedAt`.

1. 검증을 통과하지 못한 행·묘비는 버리고 `dropped`로 셉니다.
2. 열쇠마다 이벤트 전체 중 **가장 큰 것 하나**가 승자입니다. 순서: 시각이 늦은 쪽 → 같으면 행이 묘비를 이김(로그 규칙과 같이
   "더하는 쪽이 덜 해롭다") → 같으면 정규 JSON(`canonicalJson`) 문자열이 큰 쪽.
3. 승자가 행이면 그 행이 살아 있고, 그 열쇠의 묘비는 남기지 않습니다. 승자가 묘비면 행은 없고 그 묘비 하나만 남습니다.
4. 결과를 열쇠 순으로 정렬합니다.

독서 기록과 달리 "같은 대상(targetKey)의 다른 id" 개념이 없습니다. 카탈로그 행은 id가 곧 대상이기 때문입니다.
같은 책이 다른 id로 두 번 생기는 경우는 결정적 id(3절)와 재사용 우선(4.3)으로 줄이고, 남는 경우는 관리 화면의 "중복 의심"으로
소유자에게 보입니다(7.4). 이름·제목으로 자동 합치는 일은 기록이 가리키는 id를 바꿔야 해서 하지 않습니다.

### 2.2 교환·결합·멱등

이벤트 사이의 순서 ≺ = (시각, 종류[묘비 < 행], 정규 JSON)의 사전식 순서입니다. 정규 JSON은 이벤트 내용 전체(`kind`, `id`,
시각, `row`, `meta`, `reason`)를 담으므로, 두 이벤트가 ≺로 같으면 내용도 같습니다. 그래서 ≺는 서로 다른 이벤트 위의 **전순서**입니다.

`merge(S₁,…,Sₙ)`는 "합집합 ∪Sᵢ의 이벤트를 열쇠별로 묶고 각 묶음의 ≺-최댓값을 고른 것"입니다.

- 교환: 합집합은 순서와 무관하다.
- 결합: `merge(merge(A,B),C)`의 입력 `merge(A,B)`는 A∪B의 열쇠별 최댓값만 남긴 것인데, 버려진 이벤트는 같은 열쇠의 더 큰
  이벤트에 이미 지므로 C와 합쳐도 최댓값은 `max(A∪B∪C)`와 같다.
- 멱등: `merge(A,A) = merge(A)`, `merge(merge(A)) = merge(A)`(최댓값만 남은 집합의 최댓값은 그대로).

반례 검토:

| 걱정 | 결론 |
| --- | --- |
| 시각 문자열을 못 읽는 행 (`NaN` 비교는 전순서를 깨뜨림) | 1단계 검증에서 버린다 → 순서는 유효한 이벤트에서만 정의 |
| 같은 시각·같은 내용의 행이 두 기기에서 옴 | ≺로 같음 = 같은 이벤트. 하나만 남아도 결과가 같다 |
| 묘비 보관(180일)이 지금 시각에 의존 | 병합 안에서 하지 않고 쓰기 직전에만 `pruneAdditionTombstones(now)` (로그와 같음) |
| 묘비가 시간이 지나 사라진 뒤 옛 기기가 행을 되살림 | 병합 규칙으로는 막을 수 없다 → 180일 검토(2.6) |
| `meta`만 다른 같은 시각의 행 | 정규 JSON이 큰 쪽이 결정적으로 이긴다(어느 기기든 같은 결과) |
| 기반에 같은 id가 있는 행 | 병합은 기반을 모른다(순수). 합성(1.3)에서 기반이 이긴다. 병합 결과에는 영향 없음 |

### 2.3 기존 코드 재사용

| 기존 (`src/domain/sync/`) | 쓰임 |
| --- | --- |
| `canonicalJson` (merge.ts) | 그대로 가져다 씀 (동률 깨기, `sameAdditions` 비교) |
| `TOMBSTONE_KEEP_MS`, `pruneTombstones` | 보관 기간은 같은 상수. `pruneTombstones`를 `<T extends { deletedAt: string }>` 제네릭으로 넓혀 두 묘비에 씀(동작 불변) |
| `compareEvents`/`mergeStates`의 틀 | 내보내지 않는 내부 함수라 재사용하지 않고, 같은 모양을 `additions.ts`에 짧게 새로 씀(로그 병합을 건드리지 않기 위해) |
| `findStaleRemovals`, `summarizeMerge` (staleReview.ts) | 로그 전용(targetKey). 같은 규칙의 추가분판 `findStaleAdditionRemovals`, `summarizeAdditionsMerge`를 새로 씀 |
| `computeStamp`, `nextStamp`, `noteServerTime` (storage/clock.ts) | 도장은 같은 시계. 서버 바닥값만 문서별로 나눔(2.4) |
| `changeSignal.ts` | 추가분용 `onAdditionsChanged`/`notifyAdditionsChanged`를 같은 파일에 더함 |

### 2.4 시각 규칙과 문서별 바닥값(F)

- 도장: 추가분 행·묘비의 `updatedAt`·`deletedAt`도 `nextStamp(db)`로 찍습니다. 규칙은
  `max(지금, max(server, catalogServer) + 1ms, 직전 도장 + 1ms)`입니다. 두 문서는 같은 서버 시계를 쓰므로 둘 중 늦은 값을 쓰면 됩니다.
- 바닥값: `sync.clock` 행에 `catalogServer`(이 기기가 본 **catalog 문서**의 가장 늦은 `written_at`)를 더합니다.
  180일 검토(2.6)의 F는 **catalogServer만** 씁니다.
  반례(기록 문서의 F를 쓰면 생기는 일): 기록 동기화는 어제 성공했고 catalog 동기화는 한 달째 실패 중인 기기에서, 한 달 전에
  만든 추가분 행은 `updatedAt ≤ F(기록)`이고 서버 catalog 문서에는 없습니다. 기록 문서의 F로 판정하면 이 행을 "다른 기기에서
  지워졌다"고 보고 지웁니다. 아직 한 번도 올라가지 않은 책이 사라집니다.

### 2.5 동기화 반영 (`applyRemoteAdditions`)

`logSyncApply.applyRemoteState`와 같은 원칙입니다.

- 읽기와 쓰기를 한 트랜잭션(`additions`, `additionTombstones`)에서: 병합 중 들어온 로컬 쓰기를 덮어쓰지 않습니다.
- 반영은 `merge(로컬, 서버)`의 결과로만: 서버 문서가 비었거나 망가져도 로컬 행을 지우지 않습니다(병합은 이벤트를 더하기만 함).
- 검증을 통과하지 못한 **로컬** 행은 병합에서 빼고 그대로 둡니다(동기화가 지우지 않음).
- 끝나면 `invalidate + notify` → `catalogStore.refresh()` → 보드 업로드 신호(`subscribeCatalog`에 이미 붙어 있음).

### 2.6 180일 검토

로그와 같은 규칙(P6_SYNC.md 7절 "Coming back after 180 days")을 추가분에도 씁니다.

- catalog 동기화의 `lastSuccessAt`이 180일보다 오래됐으면 catalog 패스는 자동 병합하지 않고 `review` 상태가 됩니다.
- 지울 후보 = `updatedAt`(묘비는 `deletedAt`) ≤ F(catalogServer)이고 서버 문서에 같은 열쇠의 행·묘비가 모두 없는 로컬 항목.
  묘비 없이 지웁니다. F 이후에 바뀐 항목(오프라인 편집)은 지우지 않습니다.
- 화면은 기존 검토 화면(`logSyncReview`)에 "책 목록(추가분)" 줄을 더해 한 번에 확인합니다. 기록 쪽만 검토가 필요하면 기록만,
  둘 다면 둘 다 보입니다. 검토를 마치면 둘 다 풀립니다.
- 추가분 행이 지워져도 그 책을 가리키는 **기록은 지우지 않습니다**(10절). 화면에는 "카탈로그에 없는 책"으로 남습니다.

---

## 3. 결정적 id

### 3.1 명세

```text
NS   = UUIDv5(NAMESPACE_URL, "https://kingjnu-sakayume.github.io/letterbookxd/catalog-additions/v1")
     = e88f3d9a-262d-53ed-bcc4-f5419b2fc99e        (상수로 코드에 고정; 이 줄의 계산은 테스트로 다시 확인)
id   = UUIDv5(NS, hubId + "|" + role)              (RFC 9562 5.5절: SHA-1, 앞 16바이트, version 5, variant 10)
     → 소문자 36자 "xxxxxxxx-xxxx-5xxx-[89ab]xxx-xxxxxxxxxxxx"
```

| 역할(role) | 문자열 | 비고 |
| --- | --- | --- |
| 작품 | `work` | |
| 시리즈 | `series` | |
| 저자 | `author-name|` + `normAuthor(name)` (**hubId를 앞에 붙이지 않음**) | 결정 2: 이름에서 만듦. 다른 제안이 같은 저자를 만들어도 같은 id |
| 판본 | `edition:` + `norm(publisher)` + `/` + `norm(volume ?? "")` | 순번이 아니라 내용으로: 카드에서 판본 순서를 바꿔도 같은 id |

- `hubId`: Hub 목록 항목의 `hub_id`(= MCP의 `candidate_id`, 소문자 UUID). 결정 3대로 제안마다 다르고, 같은 제안이면 어느 기기에서든 같습니다.
- `norm`: `src/lifehub/resolve.ts`의 `normalizeTitle`(NFKC → 소문자 → 글자·숫자 외 제거). Hub 어댑터의 `normBook`과 같은 식이라
  ① 1.4의 "판본 중복 금지" 규칙과 일치하고, 그 규칙 덕분에 한 제안 안에서 판본 역할 문자열은 겹치지 않습니다.
- 입력은 UTF-8 바이트. SHA-1은 `crypto.subtle.digest('SHA-1', …)`(브라우저와 Node 20 이상에 모두 있음, 테스트 환경은 Node 22)로 계산하고, 순수 함수가 비동기가 되지
  않게 **id를 먼저 계산해 계획 함수에 넘깁니다**: `deriveBookEntryIds(hubId, roles): Promise<Record<role, string>>`.
- 형식은 refs(`^[A-Za-z0-9_.:-]{1,64}$`)와 영수증 `entity_id`(`^[A-Za-z0-9_-]{1,128}$`)를 모두 만족하고, 번들의 기존 id(UUID v4)와 모양이 같습니다.
- 무작위 UUID는 쓰지 않습니다. 관리 화면이 만드는 새 행은 지금처럼 `crypto.randomUUID()`입니다(한 기기에서 한 번만 생기므로).

- `normAuthor`(저자 전용, 결정 2): NFKC → 소문자 → 공백(`\s`)과 마침표(`.`) 제거. 전각 마침표 `．`는 NFKC가 `.`로 바꾸므로 함께 빠집니다.
  가운뎃점(`·`)·하이픈은 남깁니다(이름의 일부일 수 있음). 저자 id만 `UUIDv5(NS, "author-name|" + normAuthor(name))`이고 hubId가 들어가지 않습니다.

가상 테스트 벡터 (hubId = `00000000-0000-4000-8000-000000000001`):

| role | id |
| --- | --- |
| `work` | `6733540a-0935-5001-bd96-7ad2ebd27022` |
| `series` | `9a946669-1909-56cd-914a-0eddfaedabee` |
| `edition:가상출판사/1` | `3dd53ea4-72b0-5c4a-8813-4fd53e9f8980` |
| `edition:가상출판사/2` | `52d37614-463e-5578-8744-0aaaeba5f2e5` |
| `edition:가상출판사/` | `7aab62f0-d3df-51dd-9bf7-9de2a4c94f90` |

저자 가상 벡터 (hubId와 무관):

| 이름 | `normAuthor` | id |
| --- | --- | --- |
| `가상 작가`, `가상작가` | `가상작가` | `860e521e-2da0-53ae-8f1f-e4aab80384bc` |
| `J. R. Doe`, `j.r.doe`, `Ｊ．Ｒ． ＤＯＥ` | `jrdoe` | `f2d275b8-a8fe-55ea-a487-1bc56d377e54` |

구현 검증용 공식 벡터: `UUIDv5(NAMESPACE_DNS, "python.org") = 886313e1-3b8a-5372-9b90-0c9aee199e5d`.

### 3.2 같은 결과를 만드는 나머지 규칙

id만 같고 내용이 다르면 병합이 한쪽을 고르므로 수렴은 하지만, 내용까지 같으면 더 좋습니다. 그래서 만드는 행의 값도 기기에
의존하지 않게 정합니다.

- `created_at` = 후보의 `created_at`(제안 시각). 지금 시각을 쓰지 않습니다.
- 판본 `publisher` = 제안의 출판사 문자열(앞뒤 공백 제거). 국립중앙도서관 응답의 출판사("(주)가상출판사")로 바꾸지 않습니다.
  판본 세트 id가 `<workId>::<publisher>` 문자열이라, 기기마다 출판사 표기가 다르면 기록이 다른 세트를 가리키게 되기 때문입니다.
  이미 있는 작품에 붙일 때 그 작품에 정규화가 같은 출판사가 있으면 **그 출판사 문자열을 그대로** 씁니다(같은 세트로 묶임).
- `volume_number` = 제안의 `volume`, 없으면 `''`(번들의 한 권짜리 표기와 같음).
- 작품 `lists`·`ai_translation`·`representative_*`는 `null`, `original_excerpt: ''`, 판본 `excerpt: null` (① 1.3: Claude가 채우지 않음).
- 서지정보(ISBN·쪽수·표지)는 조회 결과에 따라 기기마다 다를 수 있습니다(4.4). 이것은 병합(LWW)에 맡깁니다.

### 3.3 충돌 처리

| 경우 | 처리 |
| --- | --- |
| 만들 id가 유효 카탈로그에 다른 kind로 있음 | 일어날 수 없는 일(UUID 공간 분리)이지만 검사. 있으면 적용 중단, 「확인 필요」에 "내부 id 충돌" |
| 만들 id가 같은 kind로 이미 있고 `meta.source.hubId`가 같음 | 이미 적용된 제안 → 다시 만들지 않음(4.6) |
| 같은 kind·id가 있는데 출처가 다름(또는 기반 행) | 적용 중단, 「확인 필요」. 기반 행을 덮어쓰지 않음. **저자는 예외**: 이름에서 만든 id라 다른 제안이 같은 저자를 만든 것이므로 그 행을 reuse |
| 같은 id의 묘비가 있음(소유자가 지운 책) | 이미 적용된 제안으로 봄. 되살리지 않음(4.6) |

---

## 4. 적용 흐름

### 4.1 받기: `parseProposal`을 넓히는 방식

`src/lifehub/remote.ts`(import 없는 파일 원칙 유지):

```ts
export type Proposal = ReadingProposal | BookEntryProposal;   // ReadingProposal에 kind: 'reading_record'를 더함

export interface BookEntryProposal {
  kind: 'book_entry';
  key: string; hubId: string; createdAt: string;
  status: 'pending' | 'approved'; needsAppReview: boolean;
  work: { title: string; author: string; genre: string | null; description: string | null; publishedYear: number | null };
  editions: Array<{ publisher: string; volume: string | null }>;          // 1–30개
  series: { title: string; description: string | null; genre: string | null; order: number | null } | null;
  authorInfo: { name: string; birthDeath: string | null; country: string | null; bio: string | null } | null;
  note: string | null;
}

export function parseInboxItem(item: unknown): Proposal | null;   // candidate_type으로 갈라 parseProposal / parseBookEntry
export function parseProposal(item: unknown): ReadingProposal | null;   // 그대로 (테스트 호환)
export function parseBookEntry(item: unknown): BookEntryProposal | null;
```

- `parseBookEntry`는 ① 1.2–1.4의 규칙을 그대로 다시 검사합니다(허용 목록, 길이, 한 줄/여러 줄, 주소 문자열 금지, 판본 중복·권 표기
  혼재 금지, `author_info.name` 일치, 빈 객체 금지, `source === 'claude'`). Hub를 믿지 않고 한 번 더 막는 것은 `reading_record`와 같습니다.
  `hub_id`가 `^[0-9a-f-]{36}$`가 아니면 `null`(id의 씨앗이므로 필수).
- `final_candidate ?? candidate`를 쓰는 것도 같습니다.
- `sync()`는 `GET /candidates?status=open&limit=100&types=reading_record,book_entry`로 요청합니다(① 8절의 목록 보호: 이 매개변수가 없는
  옛 책장은 `book_entry`를 받지 않음). 결과는 `proposals: Proposal[]`.
- 화면의 글은 모두 일반 텍스트로만 넣습니다(React 텍스트 노드). 링크·마크다운으로 해석하지 않습니다. 결정 "후보 안의 글은 데이터".

### 4.2 계획: 순수 함수

`src/lifehub/bookEntry.ts`(이 파일도 import 없이 구조 타입만 써서 테스트가 따로 컴파일할 수 있게):

```ts
type Choice<T> =
  | { kind: 'reuse'; row: T }
  | { kind: 'create'; row: T }
  | { kind: 'choose'; options: T[]; create: T | null };   // create: "새로 만들기"도 고를 수 있을 때

interface EditionPlan {
  role: string;                       // 'edition:<norm pub>/<norm vol>'
  publisher: string; volume: string;  // 저장할 문자열 (3.2)
  action: { kind: 'reuse'; row: DbEdition } | { kind: 'create'; row: DbEdition };
}

interface BookEntryPlan {
  work: Choice<DbWork>;
  series: Choice<DbSeries> | null;               // 제안에 시리즈가 없으면 null
  author: { kind: 'reuse'; row: DbAuthor } | { kind: 'create'; row: DbAuthor } | null;
  editions: EditionPlan[];                      // 작품을 고르기 전이면 '새 작품' 기준
  similar: DbWork[];                            // 정확히 같지는 않은 비슷한 제목 (경고용)
  blockers: Blocker[];                          // 자동 적용을 막는 이유 (4.5)
}

export function planBookEntry(p: BookEntryProposal, catalog: CatalogLike, ids: BookEntryIds, pick?: PlanPicks): BookEntryPlan;
```

`pick`은 검토 화면에서 소유자가 고른 것(작품 id 또는 "새로 만들기", 시리즈 id)입니다. 고르면 그 기준으로 판본 재사용을 다시 계산합니다.

### 4.3 재사용 먼저

| 대상 | 찾는 법 (유효 카탈로그에서) | 결과 |
| --- | --- | --- |
| 작품 | `findWorks({title, author})`와 같은 정규화(제목 같음 + 지은이 포함 관계) | 1개 → reuse, 2개 이상 → choose(자동 적용 안 함, 결정 4), 0개 → create. 정확히 같지 않은 근접 후보는 `similar` |
| 시리즈 | 정규화 제목이 같고 지은이 포함 관계 | 1개 → reuse, 2개 이상 → choose, 0개 → create. 재사용한 작품에 이미 `series_id`가 있으면 그 시리즈를 유지하고 제안 시리즈는 무시(기반 행을 고치지 않음, 화면에 알림) |
| 저자 | 이름이 정확히 같은 저자 행, 없으면 정규화가 같은 행 | 있으면 reuse(기존 정보 유지, 제안 정보는 화면에만 "기존 정보를 유지해요"), 없고 `author_info`가 있으면 create, 없으면 null(앱이 작품에서 저자를 만들어 보임) |
| 판본 | 재사용한 작품의 판본 중 정규화 출판사가 같고 권이 같은 것(`''`과 `'1'`은 그 세트가 한 권일 때만 같게 봄) | 있으면 reuse(아무것도 안 만듦), 없으면 create |

- 새로 만드는 작품: `title`·`author`·`genre`·`description`·`published_year`는 제안 값, `series_id`·`series_order`는 시리즈 결과와
  `series.order`. 재사용한 작품은 **고치지 않습니다**(소개문·장르가 달라도). 결정 1(추가분은 기반을 고치지 않음).
- 모든 판본이 reuse이고 작품도 reuse면 만들 것이 없습니다. 이 경우 바로 영수증(작품 id)만 보내고 "이미 책장에 있는 책이에요"를 알립니다.
- 국립중앙도서관 결과의 ISBN이 유효 카탈로그의 다른 판본과 같으면(4.4) blocker `isbn_exists`: 이미 다른 이름으로 있는 책일 수 있어
  소유자가 고릅니다(① 2.2 "표기 차이"의 책장 몫).

### 4.4 서지정보 채우기

비동기 `lookupBiblio(plan, deps)` → 판본별 `BiblioResult`, 그다음 순수 `chooseBiblio(edition, title, candidates)`.

1. 조회는 **(작품 제목, 출판사)마다 한 번**: `searchBooks(title, { pageSize: 30 })`. 같은 출판사의 여러 권은 한 번의 결과에서 권으로 고릅니다
   (30권짜리라도 출판사 수만큼만 호출). 국립중앙도서관 API에 출판사 매개변수가 있으면 함께 보내고(구현 때 API 안내서로 확인),
   없으면 앱에서 거릅니다. 호출 사이에 300ms 간격.
2. 후보 거르기: 정규화 출판사가 서로 포함 관계("가상출판사" ⊂ "(주)가상출판사") **그리고** 권이 같음(`c.volume || extractVolumeFromTitle(c.title)`,
   한 권짜리는 `''`/`'1'`) **그리고** 정규화 후보 제목이 작품 제목을 포함.
3. 결과:

| 남은 후보 | 판정 | 판본 행 |
| --- | --- | --- |
| 정확히 1개 | `auto` | ISBN·쪽수(`pageCount ?? 0`)·표지 채움 |
| 2개 이상 | `choose` | 검토 화면에서 소유자가 고름. 「비워 두기」도 가능 |
| 0개 | `none` | 빈 값, `biblio: 'needed'` |
| 키 없음 (`LookupKeyMissingError`) | `no_key` | 빈 값, `'needed'` |
| 네트워크·서버 오류 (`LookupError`) | `failed` | 빈 값, `'needed'` |

4. 표지: 고른 후보에 표지가 없고 ISBN이 있으면 지금처럼 `lookupKakaoCover(isbn)` → `bestKakaoCover`. 카카오 키가 없거나 실패해도
   막지 않고 표지만 비웁니다(`'needed'`).
5. 등록은 키가 없어도, 조회가 실패해도 막지 않습니다(결정 5). 다만 **자동** 적용은 하지 않습니다(4.5).
6. 키는 이 브라우저의 `settings`에만 있고, 조회 결과 중 카탈로그에 들어가는 것은 ISBN·쪽수·표지 주소뿐입니다.

### 4.5 자동 적용 조건과 「확인 필요」

자동 적용(소유자에게 묻지 않고 추가분에 넣기)은 **아래를 모두 만족할 때만**입니다.

| 조건 | 근거 |
| --- | --- |
| `status === 'approved'` (Claude 카드에서 승인) | ① 4.4 |
| `needsAppReview === false` (Hub가 refs에서 같은 작품을 보지 못함) | ① Q2 |
| 설정 「Claude에서 승인된 항목 자동 반영」 켜짐 (`autoApplyEnabled`) | 기존 설정 그대로 |
| 이번 패스의 catalog pull이 성공(또는 이 기기에 동기화 권한이 없어 catalog 동기화가 꺼짐) | 다른 기기가 이미 넣은 책을 모른 채 새로 만들지 않게 |
| `work`·`series`가 `choose`가 아님, `similar`가 비었음 | 결정 4 |
| 새로 만드는 판본마다 서지 판정이 `auto` | ① Q2 "정확히 하나로 정해질 때만" |
| `blockers`가 비었음 (id 충돌, `isbn_exists` 등) | 3.3, 4.3 |

하나라도 어기면 제안은 목록에 「Claude에서 승인함 · 확인 필요」로 남고, 이유를 한 줄로 보여 줍니다
(예: "같은 제목의 책이 2권 있어요", "국립중앙도서관 결과가 여러 개예요", "이 기기에 국립중앙도서관 인증키가 없어요").
`pending`(카드 승인 전) 제안은 늘 검토 화면에서만 적용합니다.

### 4.6 적용, 영수증, 거절

적용(`applyBookEntry(proposal, plan, choices)`):

1. Web Lock `letterbookxd-book-entry`(없으면 바로)를 잡습니다. 같은 기기의 여러 탭이 같은 제안을 두 번 적용하지 않게.
2. **이미 적용됨** 판정: 추가분 행이나 묘비 중 `meta.source.hubId === proposal.hubId`인 것이 있거나 같은 결정적 id가 있으면(3.3) 새로 만들지 않고 3단계로.
   (소유자가 지운 책은 되살리지 않습니다.)
3. 만들 행을 `writeAdditions`로 한 트랜잭션에 씁니다(작품·시리즈·저자·판본 모두 또는 아무것도). 실패하면 아무것도 바뀌지 않고 오류 알림.
4. 영수증을 대기열에 둡니다: 새 저장 키 `letterbookxd.lifehub.book-receipts.v1` = `{ [proposalKey]: { workId, appliedAt } }`.
   `entity_type: 'book_entry'`, `entity_id`: 새로 만든 작품 또는 **재사용한 작품의 id**(① 1.6).
5. **영수증을 보내는 때**: catalog 동기화가 켜져 있으면, `appliedAt` 이후에 catalog 패스가 성공(push 완료 또는 "보낼 것 없음")한 뒤.
   꺼져 있으면(동기화 권한 없는 연결) 바로. 이유: `confirmed`는 "다른 기기도 이 책을 받을 수 있다"는 뜻이어야 하고, 영수증이 가면
   그 제안이 목록에서 빠져 다른 기기는 다시 적용할 기회가 없어집니다.
6. 기존 `sync()`가 영수증 대기열을 보내고 결과를 `outcomes`에 적습니다(지금 구조 그대로, 저장 키만 하나 더 읽음).

거절: 기존 `rejectLocally(key)` → `POST /rejections`. 추가분은 바뀌지 않습니다. 이미 적용한 제안(영수증 대기 중)은 거절 버튼을 숨깁니다.

### 4.7 두 기기가 같은 제안을 동시에 적용할 때

| 상황 | 결과 |
| --- | --- |
| 두 기기 모두 새로 만들기 | id가 같음(3절). catalog 병합에서 행 단위 LWW → 수렴, 중복 없음. 영수증 `entity_id`도 같아 둘 다 200(Hub의 `confirmCandidateByKey`는 같은 id면 멱등) |
| 서지 조회 결과가 달라 ISBN이 다름 | 같은 id라 늦게 쓴 쪽 하나로 수렴(중복 없음) |
| 한 기기는 재사용, 다른 기기는 새로 만듦 (기반·편집본이 기기마다 다름) | 작품이 둘이 됨. 늦게 보낸 영수증은 `409 Candidate is confirmed as a different record` → `outcomes`에 `conflict`, 관리 화면 "중복 의심"(7.4)에 보임. 편집본이 기기에만 있는 지금 구조의 한계로 명시 |
| 한 기기가 적용·push 후 다른 기기가 열림 | 그 기기의 catalog pull이 먼저 돌아 행을 받고, 제안은 이미 `confirmed`라 목록에 없음 |

### 4.8 대기 중인 `reading_record`

책이 추가분에 들어오면(어느 기기에서 왔든) `catalogStore.refresh()` 뒤에 **네트워크 없이** 대기 중 제안을 다시 맞춥니다:
`hubStore`에 `reresolveProposals()`를 더해, 이미 받아 둔 `proposals`에 대해 `autoPlan`만 다시 돌리고 기록이 생겼으면 영수증을 위해
`runProposalSync()`를 한 번 부릅니다. 지금은 `catalogStore`의 `status`가 `ready`로 **바뀔 때만** 다시 돌리므로, 조용한 갱신에는
`works` 배열이 바뀐 것을 구독합니다.

Claude가 `propose_book_entry` 뒤에 보낸 독서 기록은 Hub가 `needs_app_review: true`로 승인했으므로(① 4.5) `autoPlan`은 여전히
자동으로 기록하지 않습니다(결정 7). 대신 검토 대화상자를 열면 **새로 등록된 책이 미리 골라져 있어** 「기록하기」 한 번으로 끝납니다:
제안의 `title`(과 `author`·`publisher`·`volume`)이 그 책 등록 제안으로 만든 작품·판본에 맞으면 작품·출판사·권을 그것으로 채웁니다
(맞는 작품이 그 하나뿐일 때만, 여러 개면 지금처럼 고르게 함). 목록 줄에는 "책이 등록됐어요"를 붙입니다.

---

## 5. 검토 화면

### 5.1 목록 (`ProposalStrip`)

띠는 그대로 "Claude가 제안한 기록 N건" → 문구를 "Claude 제안 N건"으로 바꾸고, 항목은 유형별로:

```text
[책 등록] 예시 책(가상) · 가상 작가 · 판본 2개 (가상출판사 1·2권)        [검토] [거절]
[Claude에서 승인함 · 확인 필요] [책 등록] 예시 책(가상) · 국립중앙도서관 결과가 여러 개예요   [검토] [거절]
데미안 · 완독 · 별 5개 …  (기존 독서 기록 줄)
```

### 5.2 `BookEntryDialog` (기존 `Dialog size="lg"`, `FormControls`, 종이·잉크 토큰만)

데스크톱(`lg` 이상):

```text
┌ Claude가 제안한 책 등록 ───────────────────────────────────────────────┐
│ 예시 책(가상) · 가상 작가 · 2001 · 한국 소설                               │
│ “1, 2권을 함께 등록”   (메모: paper-sunken 상자, 일반 텍스트)                │
│                                                                        │
│ 작품   (●) 새로 만들기   ( ) 비슷한 책: 예시 책 2(가상) · 가상 작가          │
│ 시리즈  가상 시리즈 · 1번째        [새로 만듦]                              │
│ 작가   가상 작가 · 1970 — · 한국   [기존 정보 유지]                         │
│                                                                        │
│ 판본                                                                    │
│ ┌──────────────┬──────┬──────────────────────────────┬────────────┐    │
│ │ 출판사        │ 권    │ 서지정보                        │ 상태        │    │
│ ├──────────────┼──────┼──────────────────────────────┼────────────┤    │
│ │ 가상출판사     │ 1    │ [표지] 978-0-00-000000-1 · 320쪽 │ 새로 만듦    │    │
│ │ 가상출판사     │ 2    │ 후보 3개 ▾ (라디오 목록 펼침)      │ 고르기 필요   │    │
│ │ 다른가상출판사  │ —    │ 이미 있는 판본                   │ 그대로 사용   │    │
│ └──────────────┴──────┴──────────────────────────────┴────────────┘    │
│ ⓘ 이 기기에 국립중앙도서관 인증키가 없어 ISBN·쪽수·표지를 채우지 못했어요. …  │
│                                              [취소] [거절] [등록]       │
└────────────────────────────────────────────────────────────────────────┘
```

| 영역 | 보이는 것 | 소유자가 하는 일 |
| --- | --- | --- |
| 머리 | 제목, 지은이·연도·장르, 소개(접힘), 메모 | — |
| 작품 | `reuse`: "이미 있는 작품에 붙여요" + 링크 / `create`: "새로 만들어요" / `choose`: 라디오(후보들 + 새로 만들기) | `choose`일 때 하나 고르기 |
| 시리즈·작가 | 새로 만듦 / 기존 사용 / 고르기 | 시리즈 `choose`일 때 고르기 |
| 판본 표 | 행마다 출판사·권·서지·상태 칩 | 후보 여럿이면 라디오(표지 썸네일, 제목, 출판사, 권, 쪽수, ISBN) + 「비워 두기(나중에 보강)」 |
| 안내 줄 | 키 없음·네트워크·카카오 키 없음 문구 (5.3) | — |
| 버튼 | 취소 · 거절 · 등록(고를 것을 다 고르면 켜짐) | |
| 키 없음·조회 실패일 때 버튼 | 「등록」 자리에 「서지 없이 등록」(결정 5). 누르면 ISBN·쪽수·표지를 비운 채 등록하고 판본은 「보강 필요」 | 직접 눌러야만 등록됨(자동 반영 없음) |

상태 칩 문구: 「새로 만듦」 「그대로 사용」 「고르기 필요」 「보강 필요」. 색은 기존 토큰만(`ink-muted` 글자, `paper-sunken` 바탕,
경고만 `seal`). 새 색·새 라이브러리 없음.

모바일(`md` 미만): 한 열. 판본 표는 행마다 카드로 바뀌고(출판사·권 한 줄, 서지 한 줄, 상태 칩), 후보 목록은 카드 안에서 펼침.
버튼은 `Dialog` 바닥에 고정, 터치 크기는 기존 `coarse:` 규칙(44px).

### 5.3 문구

| 경우 | 문구 |
| --- | --- |
| 국립중앙도서관 키 없음 | 이 기기에 국립중앙도서관 인증키가 없어 ISBN·쪽수·표지를 채우지 못했어요. 등록하면 ‘서지 보강 필요’로 표시되고, 키가 있는 기기에서 나중에 채울 수 있어요. |
| 국립중앙도서관 연결·서버 실패 | 국립중앙도서관에 연결하지 못했어요. 등록은 할 수 있고, 서지 정보는 나중에 채워요. |
| 결과 없음 | 국립중앙도서관에서 이 판본을 찾지 못했어요. 비워 두고 나중에 채울 수 있어요. |
| 카카오 키 없음·실패 | 표지는 카카오 키가 있는 기기에서 나중에 채워요. |
| 이미 있는 책 (ISBN 일치) | 같은 ISBN의 판본이 이미 있어요: 「…」. 그 책에 붙일지 골라 주세요. |
| 모두 이미 있음 | 이미 책장에 있는 책이에요. 새로 만들 것이 없어 등록 확인만 보냈어요. |
| 등록 성공 토스트 | 「예시 책(가상)」을 책장에 등록했습니다. 서지 보강이 필요한 판본 1개. |

---

## 6. 서지 보강

- **어디:** 관리 화면에 탭 「서지 보강」(`/admin?tab=biblio`)을 더합니다. `CatalogEditBar`에 "서지 보강 필요 N"이 있으면 그 탭으로 가는 링크.
- **목록:** 유효 카탈로그의 추가분 판본 중 `biblio === 'needed'`. 열: 작품·출판사·권·없는 것(ISBN/쪽수/표지). 아래에 접힌 "연결이 끊긴 추가분"(1.3-5).
- **한 번에 처리 (「한꺼번에 찾기」):** `KakaoCoverPanel`과 같은 흐름. 출판사별로 4.4의 조회 → 판본마다 `auto`면 미리 체크, `choose`면
  고르기, `none`이면 "못 찾음". 「체크한 것 적용」이 `mutateCatalog`를 한 번 부르고, 라우팅(7.1)이 추가분 행 갱신(새 도장)으로 씁니다
  → catalog 문서로 다른 기기에 퍼집니다. 「그대로 두기」는 `biblio: 'skipped'`.
- **시리즈 (2026-12-25 추가):** 작품 제목으로 못 찾으면 시리즈 제목으로도 찾고, 「시리즈 3: 편 제목 1」은 3권으로 읽습니다. 시리즈 순서와 구별되지 않거나
  편 제목이 없는 후보는 자동으로 고르지 않습니다. 고르지 못한 판본은 그 자리에서 ISBN으로 찾을 수 있습니다.
- 한 판본만 고칠 때는 작품 화면의 판본 고치기(7.3)에서 ISBN 찾기를 다시 씁니다.
- 키가 없는 기기에서는 탭이 목록만 보이고 "키가 있는 기기에서 채워요"를 알립니다(키 입력 상자는 판본 추가 탭과 같은 것을 재사용).
- **표지 갱신 정책:** 월간 카카오 갱신(`scripts/refreshCovers.ts`)은 번들만 봅니다. 카카오 정책상 저장한 표지 주소는 갱신해야 하므로,
  「표지 바꾸기 → 카카오 표지 다시 확인」이 유효 카탈로그(추가분 포함)를 대상으로 하는지 확인하고(지금 `getCatalog()`를 쓰므로 S2 뒤 자동),
  결과 적용도 라우팅으로 추가분에 씁니다. 승격(8.3) 뒤에는 월간 작업이 맡습니다.

---

## 7. 관리 화면 상호작용

### 7.1 쓰기 라우팅 (`mutateCatalog`)

관리 화면의 함수(`insertWork`, `updateWork`, `deleteWork`, `insertEdition`, `upsertAuthorByName`, `upsertFlowchart`, 표지 바꾸기)는
그대로 두고, `mutateCatalog`만 바꿉니다.

```text
draft = clone(유효 카탈로그); fn(draft); next = normalize(draft)
kind별로 id를 비교:
  · 추가분에 살아 있는 id   → 바뀌었으면 추가분 행 갱신(새 도장, meta 유지, 판본은 biblio 재계산) / 사라졌으면 추가분 묘비(reason 'deleted')
  · 기반에 있는 id          → 기반 변경(편집본)
  · 새 id                   → 기반 변경(편집본, 지금과 같음). 단 판본의 work_id가 추가분 작품이면 추가분(meta.source = admin)
한 Dexie 트랜잭션: catalogOverride + additions + additionTombstones + settings
편집본 쪽은 지금 규칙 그대로(번들과 같아지면 편집본 삭제, baseHash 유지)
```

- 이것으로 "추가분 행은 추가분 층에 쓰고 지울 때 묘비를 남김"과 "편집본과 구분"이 저절로 됩니다. 편집본에는 추가분 행이 복사되지 않습니다.
- 관리 화면의 새 작품·판본(기반 작품에 붙는 것)은 이번에는 편집본에 둡니다(결정 4). 추가분 작품에 붙는 판본만 추가분.
- 작품 목록 표에 출처 칩: 「Claude에서 등록」(추가분, Life Hub 출처) · 「다른 기기와 공유」(추가분, 관리 화면 출처) · 칩 없음(기반).

### 7.2 작품 삭제와 기록

지금 「지우기」는 `deleteLogsByWorkId`(묘비 → 동기화로 모든 기기에서 사라짐) 뒤에 `deleteWork`입니다. 추가분 작품도 같은 흐름이고,
라우팅이 작품과 그 판본에 추가분 묘비를 남겨 다른 기기에서도 사라집니다. 확인 문구를 정확히 고칩니다:
"이 작품의 판본과 **모든 기기의** 읽기 기록이 함께 지워지며 되돌릴 수 없습니다."(지금 문구는 "이 기기의"라 실제 동작과 다름).
이 삭제는 소유자가 확인한 경우뿐이고, 동기화·승격·검토가 기록을 지우는 길은 만들지 않습니다(10절).

### 7.3 stale 경고, 필수 규칙

- `baseHash` stale 경고는 **번들 기준 그대로**입니다. 추가분은 편집본에 들어가지 않으므로 추가분이 늘어도 stale이 되지 않습니다.
  다만 「카탈로그 JSON 내보내기」로 추가분을 커밋·배포하면 번들 해시가 바뀌어 편집본이 있는 기기는 stale이 됩니다(기존 절차 3단계
  "배포 뒤 편집본 버리기"로 해결, 8.3).
- 「판본 추가」 폼의 "출판사·ISBN 필수"는 **새 판본을 손으로 추가할 때만** 유지합니다. 빈 ISBN 판본은 책 등록으로만 생깁니다.
- 판본을 고치는 대화상자(지금은 없음. 「서지 보강」과 작품 화면에 새로 둠)는 빈 ISBN을 허용하고 쪽수 빈칸을 0으로 둡니다.
- 판본 추가 폼의 성공 문구 "(0쪽)"은 쪽수가 없으면 "(쪽수 없음)"으로 고칩니다.

### 7.4 중복 의심

관리 화면 「작품 목록」 위에 접힌 줄 "중복 의심 N": 유효 카탈로그에서 (정규화 제목, 지은이)가 같은 작품 묶음, 같은 ISBN의 판본 묶음.
고치는 것은 소유자(지우거나 그대로 두기). 자동 합치기는 기록 이전이 필요해 이번 범위 밖입니다(결정 3).

### 7.5 빈 ISBN·쪽수 0·빈 표지 판본의 동작 (코드 조사)

| 위치 | 지금 동작 | 판정 | 고칠 것 |
| --- | --- | --- | --- |
| `computeStats.ts:156-161` 총 쪽수·평균 | 0쪽을 더하고 완독 수로 나눔(0 나누기는 막혀 있음) | 평균이 낮게 나옴, 빈 책만 있으면 "0쪽" | 쪽수를 아는 완독 판본만으로 평균, 화면에 "쪽수를 아는 N권 기준" |
| `computeStats.ts:100-105` 대표 표지 | `''` → 표지 없음 → `BookCover` 천 표지 | OK | — |
| `board/tiles.ts:206-210` 진행 막대 | `page_count > 0`일 때만 막대 | OK | — |
| `board/tiles.ts:99-111` 표지 | `''`는 허용 출처가 아니므로 글자 칸(`mono`) | OK | — |
| `ProgressDialog.tsx:32` | `page_count || null` → 최대값·% 없음, "쪽"만 | OK | — |
| `useLibrary.ts:29`, `format.ts:24-27` `progressPercent` | 전체가 0이면 null → % 없음 | OK | — |
| `BookDetailPage.tsx:285-395`, `SeriesPage.tsx:273-318` | 전체 쪽수가 0이면 숨김, `VolumeRow`에 undefined | OK | — |
| `BookCover.tsx:35` | `!!src`가 거짓이면 천 표지 | OK | — |
| `coverMigration.ts:29-35`, `KakaoCoverPanel` | ISBN이 없으면 대상에서 뺌 | OK (보강 뒤 대상이 됨) | — |
| `GlobalSearch.tsx` | 표지만 씀(null → 천 표지) | OK | — |
| `AdminPage.tsx:603` 판본 추가 성공 문구 | "(0쪽)" | 문구 | 7.3 |

---

## 8. 백업·내보내기·승격

### 8.1 백업

- 형식은 `version: 1` **그대로** 두고 선택 필드 `catalogAdditions`를 더합니다:
  `{ app, version: 1, exportedAt, logs, catalogOverrides?, catalogAdditions?: { rows: AdditionRow[] } }`.
  옛 앱의 `parseBackup`은 모르는 필드를 무시하므로 새 백업도 읽히고(추가분만 빠짐), 새 앱은 옛 백업을 그대로 읽습니다. `version`을 올리면
  옛 앱이 새 백업 전체를 거부하므로 올리지 않습니다.
- 묘비는 넣지 않습니다(기록 묘비와 같은 원칙). 살아 있는 행만.
- 가져오기 미리보기에 줄 하나: "책 목록(추가분): 새 N · 같음 M · 이 기기 쪽이 더 새로움 K" + 체크 「추가분도 불러오기」(기본 켬).
  적용은 `mergeAdditions(로컬, 파일)` → `applyRemoteAdditions`와 같은 길(LWW). 더 새 로컬 행이나 로컬 묘비를 이기지 못하므로 덮어쓰기 위험이 없고,
  새로 들어온 행은 다음 catalog 패스에서 서버로 올라갑니다.
- 인증키·토큰은 지금처럼 백업에 없습니다.

### 8.2 「카탈로그 JSON 내보내기」

`exportCatalogFile()`은 지금도 `getCatalog()`를 내보내므로, S2 뒤에는 **유효 카탈로그(기반 + 살아 있는 추가분)**가 그대로 나갑니다.
`meta`는 행 밖이라 나가지 않고 id는 그대로입니다. 내보내기 토스트에 "서지 보강이 필요한 판본 N개가 함께 나갑니다"를 덧붙입니다
(빈 ISBN이 번들에 들어가도 월간 표지 갱신은 ISBN 없는 판본을 건너뛰므로 안전).

### 8.3 승격 (번들에 같은 행이 생겼을 때)

- **id 기준만 자동:** 번들(편집본이 아니라 번들)에 같은 kind·id가 있는 추가분 행은 승격된 것입니다.
  - 합성(1.3)에서는 언제나 기반이 이기므로 화면은 바로 번들 행을 씁니다.
  - 정리: catalog 동기화 패스에서 PUT 직전에, 번들에 있는 id의 살아 있는 추가분 행마다 `reason: 'promoted'` 묘비(지우기 직전 행을 `row`에
    담음)를 씁니다. 묘비라 180일 뒤 사라지고 문서가 가벼워집니다.
  - 이 기기가 오래된 편집본을 써서 기반에 그 행이 없으면, 묘비의 `row`로 계속 보입니다(1.3-3). 편집본을 버리면 번들 행으로 바뀝니다.
  - 정리 시점: 동기화가 켜진 기기의 다음 catalog 패스(앱 시작, 탭이 다시 보일 때). 동기화가 없는 기기는 합성에서 가려질 뿐 행은 남습니다(해 없음).
- **ISBN만 같고 id가 다른 경우(번들에 같은 책이 다른 id로 들어감):** 자동으로 정리하지 **않습니다**. 이 기기·다른 기기의 기록이
  `vol-<추가분 판본 id>`, `<추가분 작품 id>::<출판사>`를 가리키고 있을 수 있어, 추가분 행을 지우면 그 기록이 카탈로그에 없는 책이 됩니다.
  관리 화면 "중복 의심"(7.4)에 보이기만 하고, 기록을 옮기는 「합치기」는 별도 작업으로 둡니다. 소유자가 결정 8의 "판본은 같은 ISBN"을 철회했습니다(2026-12-06, 결정 3).
- 정상 경로에서는 내보내기가 id를 그대로 내보내므로 승격은 늘 id 기준으로 일어납니다.

---

## 9. Life Hub 연동

### 9.1 동기화 패스와 순서

`src/lifehub/catalogSync.ts`: `runLogSyncPass`와 같은 모양의 `runCatalogSyncPass(deps, opts)`.

| 항목 | 값 |
| --- | --- |
| 경로 | `GET/PUT /letterbookxd/v1/sync/catalog`, `GET …/sync/catalog/meta` (`syncRequest`의 `path`에 `'/catalog'`, `'/catalog/meta'` 추가) |
| 문서 | `{ app: 'letterbookxd', doc: 'catalog', version: 1, exportedAt, rows: [...], tombstones: [...] }` — `logs` 키 없음(① Q10, Hub `checks.js`) |
| 읽기 검증 | `app`·`doc`·`version`이 다르거나 `rows`가 배열이 아니면 오류, 로컬 불변 |
| 쓰기 | 병합 → 반영 → 승격 정리(8.3) → 서버와 같으면 PUT 안 함 → 묘비 prune → **900 KiB 넘으면 자동 push 멈춤**(`too_large`, ① Q6) → `If-Match`/`If-None-Match: *` |
| 412·응답 유실·5xx·413·400·403 | `runLogSyncPass`와 같은 처리(3회 재시도, sha256 비교, meta 확인, insufficient_scope면 토큰 유지) |
| 설정·결과 | 새 localStorage 키 `letterbookxd.catalogsync.v1` (`lastSuccessAt`, `version`, `blocked`). 켜짐 여부는 기록 동기화 설정을 따름 |

순서: 한 번의 "동기화"는 **추가분 → 기록 → 제안(자동 적용)** 차례로, 같은 Web Lock(`letterbookxd-log-sync`) 안에서 돕니다.

- 추가분이 먼저인 이유: 기록 패스 뒤의 `reconcileCompletions`가 시리즈 구성·권 목록을 카탈로그에서 읽으므로, 다른 기기가 더한 권·작품을
  먼저 받아 두면 잘못된 완독 판정(10절 H1)이 줄어듭니다. 제안 자동 적용도 최신 추가분을 보고 재사용을 판단해야 합니다(4.5).
- 추가분 패스가 실패해도 기록 패스는 돕니다(서로 다른 문서). 실패는 상태 줄에만.
- 언제: 앱 시작·탭이 다시 보일 때 둘 다 pull. 기록이 바뀌면 기록만 5초 디바운스 push(지금 그대로). 추가분이 바뀌면 추가분만 push
  (책 등록 직후에는 디바운스 없이 바로, 관리 화면 편집은 5초 디바운스). 탭이 숨겨질 때 둘 다 flush.
- 구현: `logSyncController`의 `run`을 "catalog 패스 → log 패스"를 부르는 함수로 바꾸고, `markDirty`를 문서별로(`markDirty('logs' | 'catalog')`). 패스 결과는 둘 다 스냅샷에 담습니다.
- 설정 「Life Hub」 섹션 상태 줄 아래에 한 줄: "책 목록 동기화: 켜짐 · 마지막 12월 6일 10:00" / "너무 커서 멈춤" 등. `too_large`·`review`·`no_scope`·오류는 기존처럼 상태 C(확인 필요).
- 보드 업로드(`board/start.ts`)는 "시작 동기화가 끝난 뒤"를 기록 패스 기준으로 그대로 둡니다(추가분은 카탈로그 신호로 이미 다시 올림).

(첫 번째 안 — 기록 문서에 함께 담기 — 였다면 바뀌었을 곳: 9.1 전체가 `logSync.ts`의 `toDoc`·`fetchRemote` 확장이 되고, 2.4의 문서별 F가
필요 없음. ①이 택하지 않았고, 지금 `toDoc`은 모르는 필드를 떨어뜨려 옛 기기가 추가분을 지울 수 있어 이 문서도 택하지 않습니다.)

### 9.2 실패해도 로컬을 건드리지 않음

logSync와 같은 원칙: 로컬을 바꾸는 길은 병합 결과 반영뿐이고, 네트워크·5xx·413·형식 오류·검증 실패는 로컬을 바꾸지 않습니다.
오류 문구에는 상태 코드와 고정 문구만 넣고 문서 내용·토큰·응답 본문은 넣지 않습니다.

### 9.3 권한

새 권한이 없습니다. catalog 문서는 기존 `letterbookxd:sync`, 제안·영수증은 `letterbookxd:inbox`로 됩니다(① 1.6, 5.2).
2026-11-04 이후 연결은 둘 다 있어 **다시 연결할 필요가 없습니다.** 그 전의 인박스 전용 연결은 기록 동기화와 똑같이 `no_scope`
안내를 받고, 그동안 책 등록은 이 기기에만 저장된 채 영수증은 바로 보냅니다(4.6-5).

### 9.4 카드용 refs

- `catalogRefs(works)`는 `catalogStore.works`(S2 뒤 유효 카탈로그)를 받으므로 추가분이 자동으로 포함됩니다. 그래야 카드의 "이미 있는 책" 경고와
  `bookMatch`가 새 책을 압니다(① 6절).
- 길이: ① H2가 letterbookxd `works`의 상한을 `label 200 / group 100`으로 올렸습니다. 지금 코드는 제목 80·지은이 40으로 **자르므로**,
  긴 제목은 잘린 이름으로 올라가 카드의 제목 일치가 깨집니다. 이를 200/100으로 바꾸고, 그래도 넘는 항목은 자르지 말고 **건너뜁니다**(① Q3).
  `editions`는 지금처럼 80/40, `group`(`<작품 id>/<권>`)이 40자를 넘으면 건너뜀.
- 개수·크기 예산: 항목 500개와 본문 32,768자(문자 수). 지금 코드는 개수만 셉니다. 본문 길이도 세어 넘기 전에 멈추고, 넘친 항목은 건너뜁니다
  (한 항목 때문에 목록 전체가 400으로 실패하지 않게). 순서는 지금처럼 제목 순.
- 측정(① Q11이 ②에 맡긴 것, 2026-12-06 번들 기준): 작품 21, 판본 68. refs 본문 길이 works 1,723자, editions 7,464자(판본 항목 하나 약
  110자: id가 UUID 36자이고 `group`에도 작품 id 36자가 들어감). 그래서 editions는 **약 295개에서 32,768자가 먼저 찹니다**(500개보다 먼저).
  ① Q11의 기준(350개)보다 바이트 기준이 먼저 걸리므로, "editions 본문이 70%(약 22,900자, 판본 약 200개)를 넘으면 상향"을 기준에 더합니다
  (소유자 수락, 2026-12-06). 앱은 refs를 올릴 때 본문 길이가 32,768자의 70%를 넘으면 설정 Life Hub 상태 줄에 "카드용 책 목록이 커지고 있어요"를 한 줄 보이고
  (건너뛰기는 100%에서만), 이 값을 Hub 쪽 `refLimits` 상향 시점으로 씁니다. ① Q11 문구에 70% 조건을 더하는 것은 life-hub 쪽 작업입니다(14절).

---

## 10. 기록 안전성 점검

원칙(결정 7): 독서 기록은 카탈로그에 없는 책을 가리켜도 지우지 않고, 숨기지 않고, 화면을 깨뜨리지 않습니다.
조사 범위: `src/` 전체에서 `useLogStore`·`volumeLogs`·`setCompletionLogs`·`seriesCompletionLogs`·`getDb().logs`를 쓰는 곳.

### 10.1 지우는 곳

| # | 파일·함수 | 지금 동작 | 위험 | 바꿀 것 |
| --- | --- | --- | --- | --- |
| H1 | `logSyncApply.ts:107-124` `reconcileCompletions`, `logStore.ts:120-177` `upsertVolumeLog` | 세트 완독은 이 기기 `bookStore`의 권 목록, 시리즈 완독은 이 기기 카탈로그의 시리즈 작품으로 판정. 판정이 "전부 완독 아님"이면 완독 기록을 **묘비와 함께 지움**(별점·인생책 포함) | 기기마다 카탈로그가 다르면(한 기기만 3권이나 시리즈 새 작품을 받음) 한 기기는 만들고 다른 기기는 지우는 **왕복**이 생기고 묘비가 쌓임. 책 등록으로 이미 완독한 세트에 권이 하나 늘거나 시리즈에 작품이 늘면, 소유자가 아무것도 안 했는데 **별점 달린 완독 기록이 사라짐** | 결정 9: ① 별점·인생책이 있거나 `autoGenerated=false`인 완독 기록은 **자동으로 지우지 않음**(README와 같게). ② 자동 생성·무평가 기록만, 그 권의 상태가 완독에서 다른 상태로 **바뀔 때** `upsertVolumeLog`가 지움. ③ `reconcileCompletions`(동기화 뒤 재판정)는 **만들기만**. 카탈로그가 늘었다는 이유로는 지우지 않음. 소유자가 확인하고 지우는 `deleteLogById`의 연쇄(확인 문구에 적혀 있음)는 그대로 |
| H2 | `AdminPage.tsx:232` → `logStore.deleteLogsByWorkId` | 작품 삭제 때 그 작품의 기록을 묘비와 함께 지움 → 모든 기기로 전파 | 의도된 동작(확인 필요). 문구가 "이 기기의"라 실제와 다름 | 확인 문구를 "모든 기기의 기록"으로 수정(7.2, 결정). 동기화·승격·180일 검토가 이 함수를 부르지 않음을 테스트로 고정 |
| — | `logStore.deleteLogById`, `applyImport` | 소유자 행동일 때만 | OK | — |
| — | `logSync.ts`, `merge.ts`, `applyRemoteState`, `staleReview.ts` | 카탈로그를 읽지 않음. 고아 기록도 그대로 동기화 | OK | catalog 패스가 이 함수들을 부르지 않게 유지 |

확인 결과(소유자 요청): 세트 리뷰(`SetReviewPanel` → `upsertSetCompletionLog`)에서 별점·인생책을 달아도 `autoGenerated`는 **바뀌지 않습니다**(`true` 그대로).
기록 일지의 날짜·별점 수정(`updateLogMetadata`)도 같습니다. 시리즈 평가(`upsertSeriesCompletionLog`)는 이전 값을 그대로 둡니다. 그래서 보호 조건은
`autoGenerated`만으로는 부족하고 **별점·인생책을 직접 봐야** 합니다(결정 9의 ①이 그렇게 되어 있음). `autoGenerated` 값 자체는 바꾸지 않습니다(동기화 문서 v2 형식 불변).

### 10.2 숨기는 곳

| # | 파일:줄 | 지금 동작 | 바꿀 것 |
| --- | --- | --- | --- |
| H3 | `ReadingLogPage.tsx:101-104` 세트 완독 | 작품이 없으면 판본 수 0 → `<= 1`이라 **세트 완독 줄을 건너뜀**(목록과 개수에서 빠짐) | 작품이 없으면 "카탈로그에 아직 없는 책"으로 보이기(권·시리즈 줄이 이미 쓰는 '알 수 없는 작품'과 같은 표기) |
| H4 | `BookshelfPage.tsx:78-79` 완독 목록·개수 | `if (!work) return null` → 완독·올해 완독 수에서 빠짐. 고아만 있으면 "아직 기록한 책이 없습니다" | 고아 항목을 "카탈로그에 아직 없는 책" 카드(천 표지, 링크 없음)로 |
| H5 | `useLibrary.ts:55-56` 읽는 중 목록 | 작품이 없으면 null → 책장·둘러보기의 "이어 읽기"에서 빠짐 | 같은 처리 |
| H6 | `board/tiles.ts:191-202` reading·recent 타일 | 작품·판본이 없으면 뺌 (판본만 없어도 뺌) | 작품이 있으면 판본 없이도 보이기. 작품이 없으면 빼되(보드는 공개 표시) 다음 타일 후보로 넘어감. 순수 함수라 테스트로 고정 |

### 10.3 잘못 세는 곳

| # | 파일:줄 | 지금 동작 | 바꿀 것 |
| --- | --- | --- | --- |
| H7 | `computeStats.ts:137-143` 완독 수 | 세트 완독의 `work_id`를 그대로 세어 고아도 포함, 그런데 작가·장르·나라 분포(:198-232)는 고아를 뺌 → 합이 안 맞음 | 고아는 "카탈로그에 없는 책 N권"으로 따로 표시 |
| H8 | `computeStats.ts:156-161` 평균 쪽수 | 고아·쪽수 0이 분모에만 들어감 | 쪽수를 아는 판본만으로 평균(7.5) |
| H9 | `computeStats.ts:171` `reviewOf` | 고아 세트는 권 수를 몰라 한 권짜리의 별점이 빠짐 | 권 수를 모르면 권 기록의 별점을 그대로 씀 |
| H10 | `computeStats.ts:183-184`, `StatsPage.tsx:147-148` 시리즈 완주율 | 고아 시리즈 완독도 세고 분모는 카탈로그 시리즈 수 → "3 / 2", 100% 초과 가능 | 분자를 카탈로그에 있는 시리즈로 한정 |
| H11 | `SeriesPage.tsx:96-100` | `completedCount`는 이 기기에 없는 출판사의 완독도 세고 `isSeriesComplete`는 안 셈 → "N / N 완독"인데 완주 표시 없음 | 둘 다 작품 id 기준 같은 규칙으로 |

### 10.4 오류·크래시

없음. `!` 단언은 모두 앞의 거르기로 보호돼 있고(`tiles.ts:176, 343`, `SetReviewPanel.tsx:20-27`), 고아 작품 화면은 "찾을 수 없습니다"로,
`ProgressDialog`는 쪽수 없이 동작합니다. 기록 일지의 고아 줄 링크는 "찾을 수 없음" 화면으로 가는 죽은 링크라, H3과 함께 링크를 뺍니다.

### 10.5 덧붙임 (책 등록과 무관하지만 찾은 것)

- README 9절 "User-created logs (rating, liked) are never auto-deleted"는 실제 코드와 다릅니다. 별점을 단 세트·시리즈 완독도 연쇄로 지워집니다(H1). H1을 고칠 때 README도 맞춥니다.
- `computeStats.ts:115,128,171,220`은 출판사가 빈 판본을 `'unknown'` 세트로 묶는데 기록의 세트 id는 `"<workId>::"`라 어긋납니다.

---

## 11. 테스트 목록

순수 함수는 `node:test`(지금처럼 `tsc`로 따로 컴파일하거나 `tests/harness/app.ts`에서 내보냄), 저장소·동기화는 `tests/harness` + 확장한
`fakeSyncServer`(경로 `''`·`/catalog` 두 문서를 각각 버전으로 흉내 내고, catalog 문서 검사는 Hub `checks.js`와 같게). 데이터는 모두 가상.

**`tests/bookEntryIds.test.mjs` (결정적 id)**
- `UUIDv5: RFC 9562 벡터(NAMESPACE_DNS, python.org)와 일치`
- `네임스페이스 상수는 URL 네임스페이스에서 계산한 값과 같다`
- `같은 hubId·역할이면 같은 id, 판본 순서를 바꿔도 같은 id`
- `판본 역할은 정규화(공백·대소문자·전각) 뒤 같으면 같은 id`
- `저자 id는 hubId와 무관하고 normAuthor(NFKC·공백·마침표·대소문자) 뒤 같으면 같다 (3.1 저자 벡터)`
- `id는 refs·영수증 형식을 만족한다 (36자, [0-9a-f-])`
- `3.1 표의 가상 벡터와 일치`

**`tests/additionsMerge.test.mjs` (병합, 순수)**
- `열쇠별 늦은 쪽이 이기고 동률은 행 > 묘비 > 정규 JSON`
- `병합은 교환·결합·멱등 (속성 테스트, 시드 고정 2000회)`
- `잘못된 시각·kind·id의 행과 묘비는 버리고 개수를 돌려준다`
- `묘비: 지운 행은 더 오래된 같은 행이 와도 되살아나지 않는다`
- `묘비 뒤 더 늦은 행은 되살아난다`
- `180일: pruneAdditionTombstones는 now 인자로만 뺀다 (병합은 now에 의존하지 않음)`
- `180일 검토: F 이하이고 서버에 없는 항목만 지울 후보, F 이후 편집은 남긴다`
- `180일 검토의 F는 catalog 문서 바닥값만 쓴다 (기록 문서 F로는 미전송 행을 지우지 않음)`

**`tests/composeCatalog.test.mjs` (합성, 순수)**
- `편집본이 있어도 추가분이 보인다`
- `편집본이 없으면 번들 + 추가분`
- `같은 id면 기반이 이긴다 (승격)`
- `promoted 묘비의 row는 기반에 없을 때만 쓰인다`
- `같은 이름 저자는 하나만, 기반 > 늦은 추가분 > 작은 id`
- `작품이 없는 판본은 남아 있고 작품 목록에는 안 보인다`

**`tests/bookEntryPlan.test.mjs` (계획·서지 선택, 순수)**
- `parseBookEntry: ① 1.2–1.4 규칙 (허용 목록, 금지 필드, 주소, 판본 중복, 권 표기 혼재, 저자 불일치, claude 외 출처)`
- `parseInboxItem: 모르는 candidate_type은 null, reading_record는 기존과 같은 결과`
- `새 책: 작품·시리즈·저자·판본을 모두 새로 만든다 (created_at = 후보 시각)`
- `작품 중복: 같은 제목·저자 작품이 둘이면 choose, 자동 적용 안 함`
- `기존 작품 재사용: 같은 출판사·권 판본은 reuse, 새 권만 create, 출판사 문자열은 기존 것`
- `모두 이미 있음: 만들 것이 없고 재사용 작품 id로 영수증`
- `시리즈: 재사용 작품에 시리즈가 있으면 바꾸지 않는다`
- `비슷한 제목만 있으면 create + similar (자동 적용 막음)`
- `서지: 후보 정확히 하나면 auto, 출판사·권이 다르면 걸러진다`
- `서지: 후보 여러 개면 choose`
- `서지: 키 없음 → 등록 가능, biblio needed, 자동 적용 안 함`
- `서지: 네트워크 실패 → 같은 처리`
- `ISBN이 이미 다른 판본에 있으면 isbn_exists blocker`
- `자동 적용 조건 표(4.5)의 각 항목을 하나씩 어기면 확인 필요`

**`tests/catalogAdditions.test.mjs` (harness, 저장소)**
- `Dexie v3 → v4 업그레이드: 기록·묘비·설정·편집본은 그대로, 빈 추가분 테이블이 생긴다`
- `v3 코드로 v4 DB 열기 (되돌리기 확인)`
- `mutateCatalog 라우팅: 추가분 작품 고치기는 추가분 행, 기반 작품 고치기는 편집본`
- `라우팅: 추가분 작품 삭제는 작품·판본 묘비, 편집본에는 추가분 행이 복사되지 않는다`
- `라우팅: 추가분 작품에 붙인 새 판본은 추가분, 기반 작품에 붙인 새 판본은 편집본`
- `편집본이 번들과 같아지면 지워지고 추가분은 그대로`
- `stale 경고는 추가분이 늘어도 켜지지 않는다`
- `추가분 쓰기 뒤 getCatalog·seriesInfoForWork·내보내기가 새 행을 본다`
- `catalogStore.refresh는 status를 바꾸지 않고 works를 바꾼다`
- `백업: catalogAdditions 왕복, 옛 형식 백업도 읽힌다, 옛 parseBackup은 새 백업을 받아들인다`
- `백업 불러오기는 더 새 로컬 행과 로컬 묘비를 이기지 못한다`

**`tests/catalogSync.test.mjs` (harness + fakeSyncServer)**
- `같은 제안 두 기기 적용 → 동기화 뒤 중복 없음, 영수증 entity_id 같음`
- `첫 동기화는 If-None-Match: *, 문서는 app·doc:catalog·version 1·rows·tombstones (logs 없음)`
- `catalog 문서 쓰기가 기록 문서의 version·내용을 바꾸지 않는다, 반대도`
- `수렴: 한 기기에서 추가분 작품을 지우면 다른 기기에서도 사라지고, 그 책의 기록은 남는다`
- `서버 문서가 비었거나 다른 문서여도 로컬 추가분을 지우지 않는다`
- `412 3회·응답 유실·5xx·meta 확인 (logSync와 같은 표)`
- `900 KiB를 넘으면 자동 push를 멈추고 too_large, 로컬 그대로`
- `insufficient_scope: 토큰 유지, 책 등록은 이 기기에 저장되고 영수증은 바로`
- `패스 순서: 추가분 → 기록 → 제안, 추가분 실패해도 기록 패스는 돈다`
- `번들 승격: 번들에 같은 id가 생기면 promoted 묘비, 오래된 편집본 기기에서는 스냅샷으로 보인다`
- `ISBN만 같은 번들 판본은 자동 정리하지 않는다`
- `180일: catalog 문서도 검토를 요구하고, 검토 뒤 지워진 추가분의 기록은 남는다`
- `영수증은 적용 뒤 catalog push가 성공한 다음에 나간다`

**`tests/lifehub.test.mjs` 추가**
- `목록 요청에 types=reading_record,book_entry가 붙는다`
- `book_entry 영수증은 entity_type book_entry, 이미 적용된 제안은 다시 만들지 않는다`
- `refs: 추가분 작품 포함, 제목 200자까지 자르지 않음, 넘는 항목·32,768자 넘는 부분은 건너뛴다`
- `책이 추가분에 들어오면 대기 중 reading_record를 네트워크 없이 다시 맞춘다`

**기록 보존 (`tests/orphanLogs.test.mjs`)**
- `기록 보존: 카탈로그에 없는 작품·판본을 가리키는 기록은 동기화·승격·검토 뒤에도 남는다`
- `카탈로그가 늘어도 별점 달린 세트·시리즈 완독은 지워지지 않는다 (H1)`
- `별점·인생책이 있거나 autoGenerated=false인 완독은 권 상태를 되돌려도 남는다 (결정 9)`
- `세트 리뷰에서 별점을 달아도 autoGenerated는 true 그대로다 (확인 결과 고정)`
- `reconcileCompletions는 만들기만 하고 지우지 않는다`
- `권 상태를 완독에서 되돌리면 자동 생성·무평가 세트 완독은 지금처럼 지워진다 (H1 경계)`
- `기록 일지·책장·통계가 고아 기록을 '카탈로그에 아직 없는 책'으로 보여 준다 (H3–H5, H7)`
- `보드 타일: 판본만 없으면 작품으로 보이고, 작품이 없으면 다음 후보 (H6)`

**UI (`tests/lifehubUi.test.mjs` 추가, 서버 렌더)**
- `ProposalStrip: 책 등록 줄은 일반 텍스트로만 (소개문의 <b>가 태그가 되지 않음)`
- `BookEntryDialog: 고를 것이 남으면 등록 버튼이 꺼져 있다`
- `키 없음 문구가 보인다`

---

## 12. 구현 단계

S1은 소유자 결정(2026-12-06)에 따라 **이 설계 PR과 별개로 먼저** 구현 PR로 진행합니다. S2–S5는 이 설계 PR 승인 뒤입니다.

각 단계는 앞 단계만으로 앱이 정상 동작하고, 단계마다 `npm run typecheck && npm run lint && npm test && npm run build`를 통과합니다.
①의 L1 = S2+S3, L2 = S4(+S5)입니다.

| 단계 | 변경 파일 (주요) | 사용자에게 보이는 변화 | 되돌리는 법 | 완료 판정 |
| --- | --- | --- | --- | --- |
| **S1 기록 안전성** | `store/logSyncApply.ts`, `store/logStore.ts`, `pages/ReadingLogPage.tsx`, `pages/BookshelfPage.tsx`, `hooks/useLibrary.ts`, `board/tiles.ts`, `domain/stats/computeStats.ts`, `pages/SeriesPage.tsx`, `pages/AdminPage.tsx`(삭제 문구), 테스트 | 카탈로그에 없는 책의 기록이 "카탈로그에 아직 없는 책"으로 보임, 통계가 맞음, 별점 달린 완독이 카탈로그 변화로 사라지지 않음 | PR 되돌리기(데이터 형식 변화 없음) | `orphanLogs` 테스트 통과, H1–H11 해결 |
| **S2 추가분 층 (로컬)** | `storage/db.ts`(v4), 새 `catalog/additions.ts`, `services/catalogSource.ts`(합성·라우팅), `store/catalogStore.ts`(`refresh`), `domain/backup/backup.ts`, `pages/SettingsPage.tsx`, `components/admin/CatalogEditBar.tsx`, `pages/AdminPage.tsx`(출처 칩, 중복 의심), 테스트 | 관리 화면 출처 칩·중복 의심 줄, 백업에 추가분 줄. 추가분이 비어 있어 그 밖에는 그대로 | PR 되돌리기. 빈 v4 테이블은 남아도 해 없음(1.1 확인 결과에 따라) | `composeCatalog`·라우팅·백업 테스트, 편집본 있어도 추가분 보임 |
| **S3 추가분 동기화** | 새 `lifehub/catalogSync.ts`, `lifehub/remote.ts`(`syncRequest` 경로, refs 예산·길이), `lifehub/logSyncController.ts`(순서·문서별 dirty), `lifehub/logSyncReview.ts`, `storage/clock.ts`(`catalogServer`), `lifehub/LifeHubSection.tsx`, `tests/fakeSyncServer.mjs`, 테스트 | 설정에 "책 목록 동기화" 줄. 관리 화면에서 추가분 작품을 고치면 다른 기기에도 반영 | 컨트롤러에서 catalog 패스를 빼는 되돌리기. 서버 문서는 Hub `DELETE /sync/catalog`로 따로 지울 수 있음(기록 문서와 무관) | 두 기기 수렴·412·413·900KiB·승격 테스트, Hub H2 배포 확인 |
| **S4 책 등록 받기·적용** | `lifehub/remote.ts`(`parseInboxItem`, `types=`, 영수증 대기열), 새 `lifehub/bookEntry.ts`(계획·id·서지 선택), 새 `lifehub/BookEntryDialog.tsx`, `lifehub/LifeHubPanel.tsx`, `lifehub/hubStore.ts`(자동 적용, 다시 맞추기), `services/bookLookup.ts`(필요하면 출판사 매개변수), 테스트 | 「Claude 제안」에 책 등록이 보이고, 카드 승인된 깔끔한 책은 자동 등록, 나머지는 검토 화면 | `types=` 요청을 빼면 Hub가 `book_entry`를 보내지 않음(① 8절) → 기존 동작. 이미 만든 추가분은 남음 | 같은 제안 두 기기·작품 중복·키 없음·후보 여러 개 테스트, 실제 Hub에서 가상 책 하나로 왕복 확인 |
| **S5 서지 보강·마무리** | `pages/AdminPage.tsx`(「서지 보강」 탭), 새 `components/admin/BiblioPanel.tsx`, `components/admin/KakaoCoverPanel.tsx`(추가분 포함 확인), 문구 정리 | 보강 필요 판본을 한 번에 채움, 결과가 다른 기기에 퍼짐 | 탭만 빼는 되돌리기 | 보강 → 다른 기기 반영 테스트 |

**README에서 구현 때 고칠 절** (이번에는 고치지 않음):
1절 아키텍처 노트(카탈로그 = 기반 + 추가분), 3절 파일 트리(`design/`, `catalog/additions.ts`, `lifehub/catalogSync.ts`, `lifehub/bookEntry.ts`,
`BookEntryDialog`, `BiblioPanel`, `storage/db.ts` 테이블 목록), 4절 `/admin` 행(서지 보강 탭, 출처 칩, 삭제 문구), 5절 `useCatalogStore`(`refresh`),
6절 Catalogue(합성·라우팅·함수 표), Life Hub proposals(book_entry, `types=`, 영수증), Device sync("catalogue override is not synced" 문장과 catalog 문서),
보드 타일(고아 처리), 7절 Backups(`catalogAdditions`), Publishing catalogue edits(추가분도 내보내기에 포함, 승격), 9절 ID Encoding(UUIDv5 추가분 id),
Auto-Completion Cascade(H1 변경과 "never auto-deleted" 문장), Known Limitations(편집본만 기기에 남음, 재사용 판단이 기기마다 다를 수 있음).

---

## 13. 결정 (2026-12-06 소유자 답변)

1. **추가분 id 형식** — UUIDv5 36자(3절).
2. **저자 id** — 이름에서 만듦: `UUIDv5(NS, "author-name|" + normAuthor(name))`, `normAuthor` = NFKC·공백·마침표·대소문자 정규화(3.1).
3. **ISBN만 같은 번들 판본** — 자동 정리하지 않고 "중복 의심" 표시만(8.3, 7.4). 결정 8의 ISBN 조건은 철회.
4. **관리 화면의 새 작품·판본** — 추가분 작품에 붙는 판본만 추가분(동기화), 나머지는 지금처럼 편집본(7.1).
5. **키 없는 기기** — 자동 반영 안 함. 검토 화면에서 「서지 없이 등록」은 수동으로 가능(4.5, 5.2).
6. **영수증 시점** — 추가분 업로드(catalog push) 성공 뒤(4.6).
7. **대기 중 `reading_record`** — 자동 기록 안 함. 검토 화면에서 새로 등록된 책을 미리 골라 한 번 탭으로 끝나게(4.8).
8. **비슷한 제목** — 자동 반영 막음(4.5).
9. **완독 기록 보호** — 별점·인생책이 있거나 `autoGenerated=false`인 완독 기록은 자동 삭제하지 않음(README와 같게). 자동 생성·무평가 기록만
   권 상태가 완독에서 바뀔 때 삭제. 동기화 뒤 재판정은 만들기만(10.1 H1). 세트 리뷰의 별점은 `autoGenerated`를 바꾸지 않음(10.1 확인 결과).
10. **180일 검토** — 추가분 검토를 기존 독서 기록 검토에 합침(2.6).

그 밖에: H2 확인 문구는 "모든 기기의 기록"으로 고침. S1(H1, H2, H1 뒤에도 남는 표시 오류 H3–H11)은 별도 구현 PR로 먼저.
refs 본문 70% 기준 수락(9.4).

## 14. ①과 다른 점

| ① | ②(이 문서) | 처리 |
| --- | --- | --- |
| 6절: 추가분 id는 "예: 12자 안팎" | UUIDv5 36자 | 결정 1. ① 6절 문구는 예시라 계약 위반은 아님 |
| Q11: works·editions **350개**를 넘으면 refs 상향 | 실제로는 editions 본문 32,768자가 **약 295개**에서 먼저 참(측정, 9.4) | "본문 70%" 기준 수락. ① 문구 반영은 life-hub 쪽 |
| 2.2: "표기 차이는 책장이 ISBN 결과로 같은 책을 알아보고 **합침**" | ISBN이 겹치면 자동 합치지 않고 소유자가 고름(`isbn_exists`) | 기록 id를 지키기 위해. 결정 3 |
| P6 §6 letterbookxd: catalog 문서는 "Life Hub **또는 앱에서** 더한 책" | 우선 Life Hub 출처 + 추가분 작품에 붙는 판본·추가분 행 편집만 | 결정 4 |
| 1.6 / 4.4: 승인 → 책장이 넣고 영수증 | 영수증은 catalog push 성공 뒤 | ①보다 엄격할 뿐 계약 안. 결정 6 |
| 2.2: "두 기기 동시 추가 → 추가분 병합 규칙" | 같은 제안이면 결정적 id로 수렴. **다른** 제안(예: 1권·2권 따로)이 동기화 전 두 기기에서 각각 적용되면 작품이 둘 생길 수 있음 → "중복 의심" | 한계로 명시(4.7, 7.4) |

소유자의 결정 8("같은 id, 또는 판본은 같은 ISBN"이면 정리)의 ISBN 조건은 2026-12-06에 철회되어, 정리는 id 기준만 자동입니다(8.3, 결정 3).
