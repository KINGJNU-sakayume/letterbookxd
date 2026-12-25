# letterbookxd — 책장 (My Reading Records)

> A personal reading tracker and library management app for Korean book readers, with edition management, reading statistics, and a curated admin panel.

---

## 시작 안내 · Quick start

책을 찾고 실제로 읽은 판본을 확인한 뒤 독서 기록을 남기세요. 다른 기기와의 병합 규칙은 저장소 계층에서 확인할 수 있습니다.

Find a book, check the edition you read and log your progress. The storage layer contains the merge rules for reading records across devices.

- 관련 파일 · Explore — [`src/storage`](src/storage)
- 로컬 실행 · Run locally — `npm ci && npm run dev`

## 1. Project Overview

**letterbookxd** (책장, "bookshelf") is a Korean-focused single-page application for tracking personal reading history. It is a single-owner app with no sign-in: reading records live in the browser (IndexedDB) and the catalogue ships with the site as JSON. It lets the owner catalogue their book collection across multiple publishers and editions, record per-volume reading progress, rate completed works, and visualize reading habits through statistics. The app models the nuances of Korean book publishing — multiple translation editions, volume series (권/상/중/하), and author-centric browsing.

The interface uses a "paper and ink" look: a warm paper background, ink-coloured text, a seal-red (인주) accent taken from 장서인 ownership stamps, Gowun Batang for titles and reading text and Pretendard for the UI. Layouts are fluid and use the full width of desktop monitors (multi-column pages instead of a narrow centred column).

**Core value proposition:** A highly personalized, single-owner reading diary that handles the full complexity of multi-publisher, multi-volume Korean literature — far beyond what a generic shelf app provides.

---

## 2. Tech Stack

| Category | Technology | Version |
|----------|------------|---------|
| Framework | React | 18.3.1 |
| Language | TypeScript | 5.5.3 |
| Build Tool | Vite | 5.4.2 |
| Routing | React Router DOM (`HashRouter`) | 7.13.1 |
| Styling | Tailwind CSS (custom paper/ink tokens) | 3.4.1 |
| Fonts | Pretendard (jsDelivr), Gowun Batang (Google Fonts) | 1.3.9 / — |
| Icons | Lucide React | 0.344.0 |
| State Management | Zustand | 5.0.11 |
| Local storage | Dexie (IndexedDB) | 4.x |
| Catalogue | Bundled JSON (`src/data/catalog.json`) | — |
| Flowcharts | @xyflow/react | 12.10.2 |
| Map Visualization | react-simple-maps | 3.0.0 |
| PostCSS | postcss + autoprefixer | 8.4.35 / 10.4.18 |
| Linting | ESLint 9 + TypeScript plugin | 9.9.1 |

Charts on the stats page are plain HTML/SVG components (`src/components/stats/`); there is no chart library.

**Architectural notes:**
- **SPA** — entirely client-side rendered; no SSR or SSG.
- **Deployed to GitHub Pages** at the `/letterbookxd/` subpath; Vite `base` is set accordingly and routing uses `HashRouter`.
- **No backend for app data.** This device is the owner: there is no sign-in. Reading logs are stored in the browser with IndexedDB (Dexie). The public catalogue (works, editions, series, authors, reading-order flowcharts, translation excerpts) is committed as `src/data/catalog.json` and bundled into the site.
- **Catalogue editing** happens in `/admin` and is saved on this device as an *override* (a full edited copy in IndexedDB). "카탈로그 JSON 내보내기" downloads `catalog.json`; commit it over `src/data/catalog.json` to publish.
- **Catalogue additions**: on top of the bundled file (or the override) sits a row-by-row layer, the *additions* (IndexedDB `additions`), for books registered from Life Hub and editions added to them. Screens read the effective catalogue = base + additions ([`design/BOOK_ENTRY.md`](design/BOOK_ENTRY.md)).
- **Backups**: `/settings` exports and imports `{ app: 'letterbookxd', version: 1, exportedAt, logs, catalogOverrides?, catalogAdditions? }`. An import is previewed first (new / unchanged / conflicts) and only applied after approval.
- **No server at all.** The admin form's auto-fill calls the National Library of Korea ISBN API (국립중앙도서관 ISBN 서지정보, `seoji`) straight from the browser; it allows CORS. The certification key is typed into `/admin` once and stored only in this browser (IndexedDB). It never goes into the repository, the build or backups. All calls go through `src/services/bookLookup.ts`.

---

## 3. File Tree

```
letterbookxd/
├── .github/workflows/            # ci.yml (PR checks), deploy.yml (Pages), refresh-covers.yml (monthly Kakao covers)
├── docs/                         # ⚠️ Generated build output (GitHub Pages source) — do not edit
├── index.html                    # Vite entry; loads Pretendard + Gowun Batang
├── tailwind.config.js            # Design tokens: paper/ink/line/seal/reading/completed/star, fonts, 3xl breakpoint
├── vite.config.ts                # base path, React plugin, docs output
├── board/sample.json             # Example board manifest built from made-up state (tests/board/fixture.mjs)
├── public/                       # favicon, Life Hub client info (lifehub-client.json) and callback page (lifehub/)
├── scripts/refreshCovers.ts      # Monthly Kakao cover re-check (npm run refresh-covers; see Monthly refresh)
├── tests/                        # node:test suites (stats, Hangul, translation diff, Life Hub, logStore, backup, catalogue, book lookup)
│   ├── harness/app.ts            # esbuild entry bundling the store/storage/backup modules for tests
│   └── setup.mjs                 # fake-indexeddb + window shim
│
└── src/
    ├── main.tsx                  # React entry
    ├── App.tsx                   # HashRouter, routes, loads logs once, confirm/toast providers
    ├── index.css                 # Base styles + component classes (.btn, .field, .panel, .book-cover …); styles/ holds tokens.css and base.css
    │
    ├── types/index.ts            # Shared client + flowchart types
    ├── data/catalog.json         # The public catalogue (commit exports here)
    ├── catalog/model.ts          # Catalogue row types, normalize/serialize (stable sort by id), content hash
    ├── catalog/additions.ts      # Additions layer (pure): row validation, row-by-row merge, compose with the base, routeCatalogChange, duplicate suspects
    ├── storage/db.ts             # Dexie database `letterbookxd` (v4): `logs`, `tombstones`, `catalogOverride`, `settings`, `additions`, `additionTombstones`
    ├── lib/
    │   ├── hangul.ts             # 초성 search, match ranking, highlight ranges, 조사(을/를…) helper
    │   └── download.ts           # Save a string as a file
    ├── store/
    │   ├── catalogStore.ts       # Cached catalogue (works+editions, series, authors) for browse/search/shelf/log/stats
    │   ├── bookStore.ts          # Works/editionSets/volumes used by the completion cascade
    │   ├── logStore.ts           # Reading logs (IndexedDB) + CRUD + auto-completion cascade
    │   └── toastStore.ts         # Small toast queue (`toast(message, tone)`)
    ├── services/
    │   ├── catalogSource.ts      # Effective catalogue = (override ?? bundled) + additions; mutateCatalog (routes by id), writeAdditions, applyIncomingAdditions, status, discard
    │   ├── db.ts                 # Catalogue reads and writes
    │   ├── bookLookup.ts         # Book lookup (국립중앙도서관 seoji API) + key stored in this browser
    │   ├── biblioSearch.ts       # Lookup by work title, then series title (shared by book entries and 서지 보강)
    │   ├── biblioFill.ts         # 서지 보강: added editions missing ISBN/pages/cover, bulk lookup, fill empty fields only
    │   └── bookCache.ts          # `ensureWorkLoaded` — loads a work's volumes before changing state outside its page
    ├── hooks/                    # useDocumentTitle, useMediaQuery, useOutsideClick, useLibrary, useCatalogStatus
    ├── domain/
    │   ├── books/identity.ts     # Edition-set / volume id helpers
    │   ├── logs/records.ts       # Stored log record shape, validation, mapping to client logs
    │   ├── logs/cascade.ts       # Pure set/series completion decisions
    │   ├── backup/backup.ts      # Backup format, import plan (conflicts)
    │   ├── sync/                 # Device sync: merge.ts (last-writer-wins + tombstones), staleReview.ts (180-day rule), changeSignal.ts
    │   └── stats/computeStats.ts # Pure statistics calculation (tested)
    ├── lifehub/                  # Life Hub proposals (remote.ts, resolve.ts, apply.ts, LifeHubPanel.tsx; book entries: uuid5.ts, bookEntry.ts, bookEntryApply.ts, BookEntryDialog.tsx) and device sync (logSync.ts, catalogSync.ts, logSyncController.ts, logSyncReview.ts)
    ├── board/                    # Life Board tiles: tiles.ts (pure manifest builder), upload.ts (PUT …/v1/board), start.ts (wiring)
    ├── utils/                    # bookMappers, editionUtils, format, readingState, translationDiff
    │
    ├── pages/
    │   ├── SearchPage.tsx        # /            둘러보기 — filters (view/state/tag/list) in the URL, cover grid
    │   ├── BookDetailPage.tsx    # /book/:id    cover column, editions & volumes, translations, related works
    │   ├── SeriesPage.tsx        # /series/:id  table of contents, selected work's volumes, series rating
    │   ├── AuthorPage.tsx        # /author/:n   portrait & facts, bio, my figures, works, reading-order timeline
    │   ├── BookshelfPage.tsx     # /bookshelf   reading / series in progress / completed (grouped)
    │   ├── ReadingLogPage.tsx    # /reading-log diary table by month, edit & delete dialogs
    │   ├── StatsPage.tsx         # /stats       figures, monthly chart, bars, map, 100-book list
    │   ├── AdminPage.tsx         # /admin       catalogue edit bar, works table, add forms, flowchart editor
    │   ├── SettingsPage.tsx      # /settings    backup export, import preview, catalogue status
    │   └── NotFoundPage.tsx      # *            unknown routes
    │
    └── components/
        ├── layout/               # Navbar (tabs + mobile tab bar), GlobalSearch, AccountMenu (내 서재 menu), Page/PageHeader/SectionHeading/Breadcrumbs, ScrollManager
        ├── ui/                   # BookCover, StarRating, Tabs, Dialog, ConfirmProvider + confirm, Toaster, States, ProgressBar, Portrait, ReadingMark, LikeButton
        ├── book/                 # VolumeRow, SetReviewPanel, TranslationComparison, ReadingCard, ProgressDialog
        ├── stats/                # StatFigure, MonthlyChart (+ table view), BarList, LiteraryMap, mapScale
        ├── flowchart/            # Reading-order sidebar, modal, editor
        └── admin/                # FormControls, CatalogEditBar (override and additions status · export · discard), catalogFormat
```

---

## 4. Page-by-Page Breakdown

Every page shares the same shell: a sticky full-width header (seal logo, section tabs, global search, account menu) and, below `md`, a bottom tab bar. Pages use `Page` (fluid width with responsive side padding) and a `PageHeader`. Detail pages use a three-column grid on `xl` (sticky cover column · main · side panel) that collapses to two columns on `lg` and one column on phones.

| Route | Page | What it shows |
|-------|------|---------------|
| `/` | `SearchPage` (둘러보기) | Continue-reading cards, a filter sidebar (view: 단행본/시리즈/작가, my reading state, 분류 tags, 목록 lists) and an auto-fill cover grid. Filters, sort and the text filter live in the URL so Back returns to the same list. |
| `/book/:workId` | `BookDetailPage` | Breadcrumbs, cover + my record summary, title/author/tags (tags link back to filtered browse), description, publisher tabs with volume rows (state switch, page form, ratings), set review for multi-volume editions, translation comparison and other works by the author or series. |
| `/series/:id` | `SeriesPage` | Series cover with my progress and series rating, a numbered table of contents with reading marks, the selected work's editions and volumes, and a preview panel. |
| `/author/:name` | `AuthorPage` | Portrait (monogram fallback) and facts, bio, my figures (read / average rating / 인생책), works by year, and the reading-order timeline with a full flowchart modal. Works without an `authors` row still render. |
| `/bookshelf` | `BookshelfPage` | Header figures, tabs (전체/읽는 중/완독/이어 읽을 시리즈), reading cards with a page-progress dialog (including "다 읽었어요"), series in progress with the next title, completions grouped by year or rating. |
| `/reading-log` | `ReadingLogPage` | Diary table grouped by month (sticky month labels), filters for year/rating/kind/author/text, edit dialog (date, rating, 인생책) and delete with confirmation. Unread resets are not listed; series completions show the series. |
| `/stats` | `StatsPage` | Year switch, six key figures, monthly completions (hover/focus tooltips + table view), rating/author/tag/publisher bars, a choropleth map with a country list, and progress on the 노벨 연구소 100선 list. |
| `/admin` | `AdminPage` | Catalogue edit bar (override status, 카탈로그 JSON 내보내기, 편집본 버리기, link to 서지 보강), section nav (incl. 「서지 보강」 `?tab=biblio`), a searchable works table with an edit dialog, add forms with live previews, and the flowchart editor. Works from the additions carry a chip (「Claude에서 등록」 / 「다른 기기와 공유」) and a folded 「중복 의심」 line lists works with the same title and author or editions with the same ISBN (never merged automatically). Deleting a work also deletes its logs on every device. |
| `/settings` | `SettingsPage` | 백업 JSON 내보내기, import (backup JSON) with a preview of new / unchanged / conflicting records, and catalogue status. |
| `/login` | — | Redirects to `/` (old links). |
| `*` | `NotFoundPage` | Unknown routes. |

There is no sign-in: personal pages (`/bookshelf`, `/reading-log`, `/stats`) show this browser's records, and editing controls are always available. Someone else opening the deployed site sees the public catalogue and their own (empty) browser storage.

---

## 5. Component Dependency Map

### Shared Components

| Component | Used by | What it does |
|-----------|---------|--------------|
| `Navbar` | `App.tsx` | Header tabs with section-aware active state, `GlobalSearch`, `AccountMenu`, mobile tab bar, skip link |
| `GlobalSearch` | `Navbar` | Quick search over works/series/authors (초성, keyboard, `/` or Ctrl/⌘+K); inline on `lg`, full-screen overlay below |
| `Page`, `PageHeader`, `SectionHeading`, `Breadcrumbs` | all pages | Layout primitives |
| `BookCover` | most pages | Cover with spine shading and fade-in; cloth-bound typographic fallback when there is no image |
| `StarRating` | book, shelf, log, author | Read-only stars (no nested buttons) or an interactive radio group with hover preview |
| `Tabs` | browse, book, shelf, admin | Underline tabs with arrow-key navigation |
| `Dialog`, `ConfirmProvider` / `useConfirm` | log, book, shelf, admin | Accessible modal (focus trap, Esc, stacking) and promise-based confirmation replacing `window.confirm` |
| `Toaster` / `toast()` | `App.tsx`, stores | Save/failure feedback (store write errors surface here) |
| `VolumeRow`, `SetReviewPanel`, `TranslationComparison` | book, series | Reading state per volume, set rating, stacked translation excerpts |
| `ReadingCard`, `ProgressDialog` | browse, shelf | In-progress volume card; page update / mark finished |

### Global State (Zustand)

| Store | Controls | Consumed by |
|-------|----------|-------------|
| `useCatalogStore` | cached works/series/authors | browse, search, shelf, log, stats, related works; `reload()` after admin edits, quiet `refresh()` whenever the effective catalogue changes (`subscribeCatalog`) |
| `useBookStore` | works/editionSets/volumes of opened works | completion cascade in `logStore` |
| `useLogStore` | volume/set/series logs (IndexedDB) + CRUD, `hasLoaded`, backup import/export helpers | all personal views, Life Hub approval |
| `useToastStore` | toast queue | `Toaster` |

---

## 6. API & Data Flow

### Catalogue (`src/services/db.ts` over `catalogSource.ts`)

The catalogue is `src/data/catalog.json` (`{ version: 1, works, editions, series, authors, flowcharts }`, rows use snake_case column names). If this device has an override in IndexedDB, it is used instead. Every admin write goes through `mutateCatalog()`, which edits a copy and saves it as the override. If the result equals the bundled file, the override is removed. The override remembers the hash of the bundled catalogue it started from. When a newer `catalog.json` is deployed, `/admin` warns that the override is stale.

On top of that base sits the **additions** layer (`src/catalog/additions.ts`, pure; tables `additions` and `additionTombstones`): catalogue rows (same snake_case shape) keyed `kind:id` with `updatedAt` and `meta` (source: Life Hub proposal or admin; editions also `biblio: needed | done | skipped`). `getCatalog()` returns `composeCatalog(base, additions)`: base rows win over an addition with the same id (a promoted row), authors are de-duplicated by name, and editions without a work are kept. `mutateCatalog()` edits a copy of that effective catalogue and `routeCatalogChange()` splits the result by id: rows of visible additions are written back to the additions (a deleted one leaves a tombstone), everything else goes to the override as before, and a new edition of an addition work becomes an addition too. The override never receives addition rows, so additions never make it stale. Additions merge row by row (last writer wins per key, a row beats a tombstone at the same time), the same rules the device sync uses (*Device sync* below); a backup import goes through the same merge (`applyIncomingAdditions`). Every change notifies `subscribeCatalog`, and `catalogStore.refresh()` updates the lists without a loading state.

| Function | Purpose |
|----------|---------|
| `fetchCatalogRows()` | Catalogue for browse, search, shelf, log and stats (cached in `catalogStore`) |
| `fetchAllWorks()` / `fetchWorkById()` / `fetchEditionsByWorkId()` | Work and edition lookups |
| `fetchSeriesById()` / `fetchAllSeries()` / `fetchWorksBySeriesId()` | Series |
| `fetchAuthorByName()` / `fetchWorksByAuthor()` / `fetchWorkAuthorNames()` | Author page, flowchart editor |
| `insertWork()` / `updateWork()` / `deleteWork()` / `insertEdition()` / `insertSeries()` / `upsertAuthorByName()` | Admin edits (new ids: `crypto.randomUUID()`) |
| `fetchFlowchartByAuthor()` / `upsertFlowchart()` | Reading-order flowcharts |

### Reading logs (`src/store/logStore.ts` over `src/storage/db.ts`)

Logs are stored in the Dexie table `logs` (indexes: `id, logType, volumeId, editionSetId, workId, seriesId`) as `LogRecord`s (`src/domain/logs/records.ts`):

`id` (`crypto.randomUUID()`, matches `/^[A-Za-z0-9_-]{1,128}$/`), `logType` (`volume` / `set_completion` / `series_completion`), `volumeId`, `editionSetId`, `workId`, `seriesId`, `readingState`, `currentPage`, `liked`, `rating`, `autoGenerated`, `createdAt` (first created; for completion logs this is the completion date), `updatedAt`.

The public API: `loadLogs`, `upsertVolumeLog`, `updateReadingProgress`, `upsertSetCompletionLog`, `upsertSeriesCompletionLog`, `updateLogMetadata`, `deleteLogById`, `get*Log`. plus `deleteLogsByWorkId`, `applyImport`, `exportRecords`.

### External Third-Party Services

| Service | Purpose | Integration point |
|---------|---------|-------------------|
| **국립중앙도서관 ISBN 서지정보 API** (`https://www.nl.go.kr/seoji/SearchApi.do`) | Book search for the admin edition form: ISBN, publisher, cover (`TITLE_URL`), page count (`PAGE`), volume (`VOL`) | `src/services/bookLookup.ts` → `AdminPage.tsx` (`EditionForm`) |

| **카카오(다음) 책 검색** (`https://dapi.kakao.com/v3/search/book?target=isbn`) | Covers: when 국립중앙도서관 has no cover for the chosen ISBN, and the bulk 「표지 바꾸기」 tool | `src/services/kakaoCover.ts`, `src/services/coverMigration.ts` → `AdminPage.tsx` (`EditionForm`, `KakaoCoverPanel`) |

Search by title, or by ISBN when the query is 10/13 digits. The key (`cert_key`) is requested at [nl.go.kr → Open API → 인증키 신청/관리](https://www.nl.go.kr/NL/contents/N31101020000.do), entered in `/admin` → 판본 추가, and stored in this browser's `settings` table. It is not part of backups.

**Covers.** The 알라딘 Open API ended on 2026-10-30; the `image.aladin.co.kr` addresses already in the catalogue still work for now but may stop. New covers come from 카카오 책 검색 (it allows CORS, so the browser calls it directly; header `Authorization: KakaoAK <REST API key>`). Its `thumbnail` is a 120×174 `search1.kakaocdn.net` address whose `fname` holds the original `t1.daumcdn.net/lbook/image/…` (about 400×690). That path is **not documented** and may change; `parseKakaoThumbnail` decodes `fname` (twice when it was double-encoded), switches to https and accepts only `https://t1.daumcdn.net`, otherwise keeps the thumbnail. Only addresses are stored, never images. The REST API key is entered in `/admin` and stored like the 국립중앙도서관 key (this browser's `settings` table; never in the repository, backups or Life Hub).
- **판본 추가**: after picking a 국립중앙도서관 result with no cover, the same ISBN is looked up on Kakao; a failure never blocks adding the edition.
- **표지 바꾸기** (`/admin?tab=covers`): for editions with an ISBN, 「알라딘 표지 → 카카오 원본」 shows the old and new cover side by side and changes only the ones you tick (originals are pre-ticked, thumbnails are not); a work's representative cover that pointed to the old address follows. 「카카오 표지 다시 확인」 looks the Kakao covers up again and updates addresses that changed. Changes land in the on-device catalogue override (covers of added books go to the additions and sync to other devices); export `catalog.json` and commit it. 「결과 내려받기」 saves a Markdown report (changed / not found).
- A cover that fails to load shows the cloth-bound fallback (`BookCover`).
- **서지 보강** (`/admin?tab=biblio`, `src/components/admin/BiblioPanel.tsx`, `src/services/biblioFill.ts`): added editions still marked `biblio: needed` (registered from Life Hub without ISBN, pages or cover). 「한꺼번에 찾기」 asks 국립중앙도서관 by work title and matches each edition by publisher and volume with the same rule as book entries: a single match is pre-ticked, several are a choice, none is 「못 찾음」. For works in a series it also reads the number after the series title (「시리즈 3: 편 제목 1」 = volume 3) and, for editions still missing, searches the series title (`src/services/biblioSearch.ts`); matches that could mean another part are always a choice. An edition without a pick can be looked up by ISBN, and an ISBN another edition already has is flagged and left unticked. 「체크한 N개 적용」 fills only empty fields (cover from 카카오 when 국립중앙도서관 has none) through `mutateCatalog`, so the addition rows get a new stamp and reach other devices with the catalogue sync; an edition becomes `done` once ISBN, pages and cover are all there. 「그대로 두기」 marks it `skipped` (it leaves the list, and still becomes `done` if it is filled later). A device without a 국립중앙도서관 key only shows the list. A folded 「연결이 끊긴 추가분」 lists added editions whose work is not in the catalogue (deleted, or not synced yet); they are kept, and so are their logs. The catalogue edit bar links 「서지 보강 필요 N」 here.
- **Monthly refresh** (`.github/workflows/refresh-covers.yml`, `scripts/refreshCovers.ts`, `npm run refresh-covers`): on the 1st of every month (12:23 KST, or 「Run workflow」 by hand) GitHub Actions looks every Kakao cover in `src/data/catalog.json` up again and commits only addresses that changed (with the built `docs/`). Not-found and failed lookups keep the old address; a wrong key fails the run. Aladin covers are left alone: convert them first in 「표지 바꾸기」 and commit, then the monthly run keeps them fresh. The key is an Actions secret: repository **Settings → Secrets and variables → Actions → New repository secret**, name `KAKAO_REST_API_KEY`. Without it the run does nothing.
- Policy: Kakao's 운영정책 forbids caching data for purposes other than improving the user experience or keeping a cache without refreshing it. Kakao staff answers on DevTalk allow keeping book search results as a cache as long as they are kept up to date (no recommended interval); the monthly refresh is that update. A direct answer for this app is pending. If Kakao says no, covers must be fetched live instead.

### Overall Data Flow

```
src/data/catalog.json ─┐
IndexedDB override ────┴─► catalogSource ─► db.ts ─┬─► catalogStore ──► browse grid, search, shelf, log, stats
                                                   └─► bookStore ────► completion cascade (volumes of opened works)

IndexedDB logs ─► logStore ──► all pages that display reading state
                     │
                     └──► Auto-cascade: all volumes of an edition complete → set_completion
                                        every work in the series has set_completion → series_completion
```

User action → `logStore` method → Dexie write → store state updated in memory → React re-renders.

---

### Life Hub proposals (optional)

Claude can propose reading records through [Life Hub](https://github.com/KINGJNU-sakayume/life-hub) ("데미안 다 읽었어, 별 다섯 개"). On **내 책장** the owner connects once (`Life Hub 연결`; OAuth public client `public/lifehub-client.json` with PKCE, `letterbookxd:inbox` only; Life Hub returns to `public/lifehub/`). Each proposal is matched against the catalogue (`src/lifehub/resolve.ts`): only a single exact title (and author) match, a single publisher and a single volume are preselected; anything else is a choice for the owner, and books missing from the catalogue wait until they are added. Approving writes through `logStore.upsertVolumeLog` (same completion cascade as the UI) and, for a stated completion date, `updateLogMetadata`. Receipts (proposal → log ID) and rejections are kept in localStorage and retried; rejecting changes nothing.

**Claude card approvals.** Claude can show the proposal as a card and the owner can edit and approve it there. 책장 syncs `status=open` (pending + card-approved) and uses the owner's edited version (`final_candidate`) when there is one. It shares its catalogue with Life Hub for the card (`PUT …/refs/works` = work id, title, author; `PUT …/refs/editions` = edition id, publisher, `"<work id>/<volume>"`; public catalogue data only, sent when it changes). A card-approved proposal is recorded on opening (`src/lifehub/apply.ts`, the same path as the review dialog) only when Life Hub saw no need to ask, the setting 「Claude에서 승인된 항목 자동 반영」 (default on, this device, `letterbookxd.lifehub.auto-apply.v1`) is on, and `autoPlan` finds one work, one edition set and one volume; anything else stays in the list as 「Claude에서 승인함 · 확인 필요」. A stated completion date also dates the edition-set completion it creates.

**Book entries.** Claude can also propose a book that is not in the catalogue yet (`book_entry`: one work, 1–30 editions as publisher + volume, optional series and author info; plain text only). 책장 asks for them explicitly (`GET …/candidates?status=open&limit=100&types=reading_record,book_entry`) and re-checks every item with the same rules as Life Hub's adapter (`parseBookEntry`). The plan (`src/lifehub/bookEntry.ts`, pure) reuses what the effective catalogue already has: a work with the same title and author (several → the owner picks), a series of the same name, an author of the same name, an edition with the same publisher and volume; reused rows are never changed. Everything new gets a **deterministic id**, UUIDv5 (RFC 9562) of `"<Life Hub id>|work"`, `"…|series"`, `"…|edition:<publisher>/<volume>"` (authors: `"author-name|<name>"`) in the namespace `e88f3d9a-262d-53ed-bcc4-f5419b2fc99e` (`src/lifehub/uuid5.ts`), so two devices applying the same proposal write the same rows and the additions sync merges them into one. ISBN, page count and cover come from 국립중앙도서관 (one search by title, matched per edition by publisher and volume) with 카카오 for a missing cover; without a key, or when nothing matches, the edition is registered with `biblio: needed` (「서지 없이 등록」) to be filled in later. The review dialog (`BookEntryDialog.tsx`) shows what will be created or reused. A card-approved entry is applied on its own only when Life Hub saw no need to ask, auto-apply is on, this pass got the other devices' catalogue first, no title is similar, nothing needs a choice and every new edition has exactly one 국립중앙도서관 match; a device without a 국립중앙도서관 key never applies one on its own. The rows go to the additions in one transaction (`bookEntryApply.ts`, one at a time across tabs via a Web Lock); a proposal already applied (its work id, a tombstone for it, or rows from it) is not applied again, and a book the owner deleted is not brought back. The receipt (`entity_type: 'book_entry'`, `entity_id` = work id) is sent only after the catalogue document carrying the new rows reached Life Hub, or at once on a device that does not sync the catalogue. A reading proposal waiting for that book is not recorded automatically; once the book exists it is preselected, so one tap records it.

### Device sync (optional, P6)

With Life Hub connected (scope `letterbookxd:sync`, granted together with the inbox scope), the reading logs sync between devices through the document `letterbookxd/v1/sync` ([life-hub `docs/P6_SYNC.md`](https://github.com/KINGJNU-sakayume/life-hub/blob/main/docs/P6_SYNC.md)). One pass (`src/lifehub/logSync.ts`) reads the server document, merges it with the local logs (`src/domain/sync/merge.ts`: last writer wins per target, deletions kept as tombstones so a merge never brings a deleted log back), re-checks the completion cascade and writes back only when the result differs. It runs on app start and when the tab becomes visible again, and pushes 5 seconds after a change and when the tab is hidden (`logSyncController.ts`); there is no polling. A device that was away for more than 180 days asks for a review before its old entries are applied (`src/domain/sync/staleReview.ts`). A failed pass never touches the local logs. The catalogue override is not synced. Settings → Life Hub has *지금 동기화* and the status line.

The **catalogue additions** sync as a second document, `letterbookxd/v1/sync/catalog` (`{ app: 'letterbookxd', doc: 'catalog', version: 1, exportedAt, rows, tombstones }`, no `logs`; [`design/BOOK_ENTRY.md`](design/BOOK_ENTRY.md) 9.1), with its own versions on Life Hub. `src/lifehub/catalogSync.ts` runs the same kind of pass: read, merge row by row (`applyIncomingAdditions`), promote, write back only when it differs, with the same 412 / lost-response / 5xx handling. One sync runs the catalogue pass first and then the log pass, under the same Web Lock, so the completion cascade sees books added on other devices; a failed catalogue pass does not stop the log pass. A log change pushes only the logs and an additions change (admin edit of an added book, backup import) only the catalogue document; applying a server document does not count as a change. Auto-push stops at 900 KiB (`too_large`; *지금 동기화* still tries up to the 1 MiB limit). **Promotion:** when the deployed `catalog.json` has a row with the same kind and id as a live addition, the pass replaces the addition with a `promoted` tombstone that keeps the row, so a device on an older override still shows the book; rows that only share an ISBN or a title are left alone (they show under 「중복 의심」 in /admin). Each document keeps its own last-seen server time (`settings` → `sync.clock`: `server`, `catalogServer`); stamps use the later of the two, and the 180-day review of each document uses only its own. Coming back after 180 days, the review in Settings covers whichever document needs it (both at once if both do); removing an addition never removes the logs that point at it. The settings line 「책 목록 동기화」 shows this document's state; any state that needs attention turns the Life Hub section to 확인 필요. 「지금 동기화」 runs the device sync (catalogue → logs) and then fetches proposals.

The catalogue reference lists for Claude cards follow Life Hub's limits (`buildCatalogRefs`): at most 500 items and 32,768 characters of request body per list, work titles up to 200 and authors up to 100 characters, edition groups up to 40. An item that does not fit is left out, never cut. Settings shows how many were left out, and a notice once a list passes 70% of the body limit.

### 보드 타일 (Life Board)

책장은 [Life Board](https://github.com/KINGJNU-sakayume/board)에 보일 **타일 목록(manifest v1)**만 Life Hub에 올립니다. 독서 기록 자체는 올리지 않습니다(기기 간 기록은 별도의 `letterbookxd:sync` 문서). 모양은 보드가 정하고, 이 저장소는 데이터만 만듭니다.

| id | 이름 | 톤·형태 | 크기 (처음) | 기본 | 데이터 출처 |
|---|---|---|---|---|---|
| `reading` | 책장 · 읽는 중 | sleeve | 1x1 2x1 **2x2** | ✓ | 가장 최근에 손댄 `readingState: 'reading'` 권: 작품명, 출판사·N권, `currentPage / page_count` 진행, `11/5 읽음` 배지, 뒷면에 읽는 중 목록. 읽는 책이 없으면 가장 최근 완독(`11/5 완독`) |
| `series` | 책장 · 시리즈 진행 | type·cells | **2x1** 4x1 | ✓ | 가장 최근에 손댄 진행 중 대상 하나: 여러 권 판본(권 칸, 완독한 권) 또는 카탈로그 시리즈(편 칸, 판본 세트 완독한 작품) |
| `recent` | 책장 · 최근 완독 | strip | 2x1 **4x1** |  | 판본 세트 완독(`set_completion`)을 완독일 순으로, 같은 작품은 한 번, 표지 최대 8개 |
| `next` | 책장 · 이어 읽을 차례 | type·list | 2x1 **2x2** |  | 진행 중인 여러 권 판본의 다음 권, 진행 중인 시리즈의 다음 편 (이미 읽는 중이면 뺌) |

**왜 이 타일인가.** 보드의 원칙은 "이번 주 몇 권" 같은 통계보다 최근 흐름(지금 읽는 것 · 최근 끝낸 것 · 다음 차례)입니다. 처음부터 보이는 것은 지금 읽는 책과 진행 칸 두 개이고, 나머지는 보드의 '위젯 추가'에서 고릅니다. 밑줄·인용 기능이 없어 `quote` 후보는 만들지 않았습니다. 타일 `id`는 바꾸지 않습니다(보드의 배치가 id로 저장됩니다).

**규칙** (`src/board/tiles.ts`, 순수 함수 `buildBoardTiles(source, now)`):
- 표지는 **주소만** 보냅니다. board `js/config.js`의 `imageOrigins`(알라딘·위키미디어·카카오 등) 안의 `https` 주소면 그대로, 아니면 `{mono: '첫 글자'}` 글자 칸. 지금 카탈로그의 판본 표지 68개는 모두 `image.aladin.co.kr`(허용 출처)입니다. 포인트색(`accent`)은 표지에서 뽑을 수단이 없어 보내지 않습니다.
- 글자는 board `js/schema.js`의 최대 길이로 자르고(…), 빈 글자는 필드째 뺍니다. 날짜는 "오늘·어제" 대신 한국 시간 `M/D`(해가 다르면 `YYYY/M/D`).
- 같은 입력이면 같은 출력입니다(무작위·기기 시간대를 쓰지 않음, 기록 순서와 무관).
- 기록이 없으면 타일 0개. `recent`·`series`는 데이터가 없으면 빼고, `next`는 `이어 읽을 책이 없어요`(muted) 한 줄.
- 예시 출력: [`board/sample.json`](board/sample.json) (지어낸 상태 `tests/board/fixture.mjs`로 만든 것). `tests/board.test.mjs`가 board `js/schema.js` 복사본(`tests/board/schema.js`)의 `validateManifest(manifest, policy)`로 `errors`가 비었는지와 타일 수를 확인합니다.

**언제 올리나** (`src/board/upload.ts`, `src/board/start.ts`): `PUT https://life-hub-api.213303.workers.dev/letterbookxd/v1/board`.
- 앱을 열 때, 기록이 바뀔 때, 기기 동기화가 끝날 때, 카탈로그를 편집할 때 목록을 다시 만들고, 마지막으로 성공한 본문과 sha256(`generated_at` 제외)이 다를 때만 보냅니다. **10분에 한 번 이하**(10분 안이면 10분이 차는 때 한 번). 마지막 성공이 하루보다 오래됐으면 내용이 같아도 한 번 보냅니다.
- 못 보낸 채 앱을 닫으면 '보낼 것 있음'이 localStorage(`letterbookxd.board.v1`: sha·시각·표시만)에 남아 다음 실행에서 나갑니다.
- `400`·`413`은 앱 쪽 버그라 같은 내용을 다시 보내지 않고 개발자 콘솔에만 남깁니다. 네트워크 오류·`5xx`는 다음 기회에. 실패해도 다른 기능은 그대로입니다.

**어느 기기에서 올리나.** Life Hub에 연결된 모든 기기가 올리고, Hub는 앱마다 최신 목록 하나만 보관합니다. 옛 상태가 덮어쓰지 않도록, 기기 동기화가 켜진 기기는 **시작 동기화가 성공해 기록을 합친 뒤에만** 올립니다(동기화가 오류·검토 필요 상태면 올리지 않음). 기록이 하나도 없는 기기(새 PC 등)와 미리보기·로컬 주소에서는 올리지 않습니다.

**다시 연결이 필요한 경우.** 업로드에는 스코프 `letterbookxd:board`가 필요합니다. 이 스코프를 추가하기 전에 만든 연결은 첫 업로드가 `403 insufficient_scope`로 거절되며, 이때 **토큰을 지우지 않고**(제안·동기화는 계속) 설정의 Life Hub 섹션에 「보드에 올리려면 Life Hub에 한 번 다시 연결」 안내만 띄웁니다. 다른 `403`이나 토큰 갱신 뒤에도 계속되는 `401`은 기존 규칙대로 연결을 끊습니다.

## 7. Configuration & Backups

There are no environment variables and no secrets in the repository or the build. The only key the app uses (the 국립중앙도서관 `cert_key`) is entered in the browser. **Never commit** backups, tokens or keys. `.gitignore` already excludes `backups/` and `letterbookxd-backup*.json`.

### Publishing catalogue edits

1. Edit in `/admin` (changes are saved on this device).
2. Click **카탈로그 JSON 내보내기** and save the file over `src/data/catalog.json`.
3. Commit and push. After deployment, click **편집본 버리기** so this device follows the deployed file again.

### Backups

`/settings` → **백업 JSON 내보내기** downloads `letterbookxd-backup-YYYY-MM-DD.json` with every log (and the catalogue override and the live addition rows, if any; addition tombstones are not included, and `version` stays 1 so older apps still read the file). **파일 고르기** accepts a backup JSON and shows new / unchanged / conflicting records. A conflict is either the same id with different content, or a different id pointing at the same volume, edition or series. You choose to skip or overwrite conflicts before anything is written. Addition rows in the file are shown as new / same / newer in the file / newer here and are merged (last writer wins), so they never overwrite a newer row or a deletion on this device.

---

## 8. Setup & Local Development

**Prerequisites:**
- Node.js ≥ 18
- npm ≥ 9

```bash
# 1. Clone
git clone https://github.com/kingjnu-sakayume/letterbookxd.git
cd letterbookxd

# 2. Install dependencies
npm install

# 3. Start dev server
npm run dev
# → http://localhost:5173/letterbookxd/

# 4. Type-check
npm run typecheck

# 5. Lint and test (node:test; IndexedDB via fake-indexeddb)
npm run lint
npm test

# 6. Build for production (outputs to /docs)
npm run build

# 7. Preview the production build locally
npm run preview

# 8. Re-check Kakao cover addresses by hand (needs KAKAO_REST_API_KEY; the monthly workflow runs this)
npm run refresh-covers
```

**Deployment** is automated via `.github/workflows/deploy.yml`:
- Push to `main` → GitHub Actions runs `npm ci && npm run build` → commits `/docs` → GitHub Pages serves it.

---

## 9. Key Conventions & Notes for Developers / LLMs

### ID Encoding

- **Work IDs:** UUIDs (`work.id`); new rows use `crypto.randomUUID()`.
- **Log IDs:** `crypto.randomUUID()`. Life Hub receipts use them as `entity_id`.
- **EditionSet IDs:** Composite string `{workId}::{publisher}` — parse with `parseEditionSetId()` by splitting on `::`.
- **Volume IDs:** `vol-{edition.id}` — prefix used to distinguish from other ID types.

### Type System (Two Parallel Layers)

There are two parallel type layers — keep them separate:

| Layer | Types | Location | Used for |
|-------|-------|----------|---------|
| **Client model** | `Work`, `EditionSet`, `Volume`, `VolumeLog`, `SetCompletionLog`, `SeriesCompletionLog` | `src/types/index.ts` | All UI components and stores |
| **Catalogue rows** | `DbWork`, `DbEdition`, `DbSeries`, `DbAuthor`, `DbFlowchart` | `src/catalog/model.ts` | Rows of `catalog.json` |
| **Stored logs** | `LogRecord` | `src/domain/logs/records.ts` | IndexedDB rows and backups |

Conversion happens exclusively in `src/utils/bookMappers.ts`. Never pass raw DB rows to components.

### Storage Access

Catalogue reads and writes go through `src/services/db.ts` (backed by `catalogSource.ts`). Logs are read and written only through `logStore`. Components never touch Dexie directly.

### State Mutation Pattern

```
User action → logStore method → Dexie write → store state updated
```

`logStore` is the single source of truth for reading state.

### Auto-Completion Cascade Logic (`logStore.ts`)

When toggling a volume to `completed`:
1. Check if **all volumes** in the EditionSet are `completed` → auto-create `SetCompletionLog`.
2. New `SetCompletionLog` created → check if **all works** in the series have `SetCompletionLog`s → auto-create `SeriesCompletionLog`.
3. Reverse: changing a volume **from** `completed` to another state → delete the `SetCompletionLog` → delete the `SeriesCompletionLog`, but only completions that are auto-generated and unrated (see below). A catalogue that gained a volume or a series work never deletes a completion by itself.
4. `deleteLogById`: deleting a volume log also deletes its edition's set completion and its series completion; deleting a set completion deletes the series completion. This is the owner's confirmed delete (the dialog says so), not an automatic one.

After a sync merge, `reconcileCompletions` (`src/store/logSyncApply.ts`) re-runs the decisions on this device's catalogue and only **creates** missing completions; it never deletes, so devices with different catalogues do not delete each other's completions.

The decisions themselves are pure functions in `src/domain/logs/cascade.ts`. The series membership comes from the catalogue (`seriesInfoForWork`).

The `autoGenerated: true` flag distinguishes system-created logs from user-created ones. Completions with a rating or 인생책, or with `autoGenerated: false`, are never auto-deleted (`isProtectedCompletion`). Rating a set in the set review does not change `autoGenerated`, so the rating itself is what protects it.

### Korean Volume Parsing

`extractVolumeFromTitle()` in `src/services/db.ts` handles `1권`, `상`, `중`, `하` and trailing numbers. The edition form uses it when the library record has no `VOL`.

### Naming Conventions

| Category | Convention | Example |
|----------|------------|---------|
| Pages | PascalCase + `Page` suffix | `BookDetailPage.tsx` |
| Components | PascalCase | `VolumeRow.tsx` |
| Stores | camelCase + `Store` suffix | `bookStore.ts` |
| Utilities | camelCase | `bookGrouping.ts` |
| DB functions | camelCase verb phrases | `fetchEditionsByWorkId()` |
| CSS classes | Tailwind utilities; shared classes via `@layer` in `index.css` | `btn btn-primary`, `field`, `panel`, `book-cover`, `hide-scrollbar` |

### Design System

Tokens live in `tailwind.config.js`; shared component classes live in `src/index.css`.

| Token | Value | Use |
|-------|-------|-----|
| `paper` / `paper-raised` / `paper-sunken` | `#f4f0e8` / `#fbf9f4` / `#ece6da` | Page, panels, wells |
| `ink` / `ink-soft` / `ink-muted` / `ink-faint` | `#1d1b17` / `#3b3730` / `#665f54` / `#726b5e` | Text. On `paper` / `paper-raised`: muted 5.5:1 / 6.0:1, faint 4.6:1 / 5.0:1. On `paper-sunken` muted is 5.1:1 but faint drops to 4.2:1, so use muted there |
| `line` / `line-strong` / `line-soft` | `#dcd4c4` / `#c5bba7` / `#e7e1d5` | Hairlines and borders |
| `seal` | `#a0312a` | Logo, 인생책 heart, destructive actions, focus ring |
| `reading` | `#2e5d8a` | 읽는 중 |
| `completed` | `#4d7a2e` (text: `completed-dark` `#3b5f22`) | 완독, completion stamps, chart bars |
| `star` | `#b27d17` | Star ratings, rating bars |

- **Type:** `font-serif` (Gowun Batang) for page/book titles, section headings and reading text (descriptions, excerpts); `font-sans` (Pretendard) for everything else, including all numbers in figures and charts. Use `tnum` for numbers that align in columns.
- **Layout:** no fixed max width. `page-x` gives responsive side padding (up to `3xl` = 1920px); grids use `repeat(auto-fill, minmax(…))` so wider screens get more columns; long text is limited to ~68ch inside wide columns.
- **Touch:** the `coarse:` variant (`@media (pointer: coarse)`, defined in `tailwind.config.js`) grows controls to 44px on touch screens while mouse layouts stay compact. `btn`, `btn-sm`, `btn-icon`, `btn-icon-sm`, `chip`, `Tabs`, `StarRating` and `LikeButton` already do this; give any new one-off control a `coarse:` size too.
- **Focus:** links that wrap a cover or portrait use the `tile` class so the seal-coloured focus ring sits around the whole tile. Do not add `outline-none` to links or buttons.
- **Components first:** use `Page`/`PageHeader`/`SectionHeading`, `Tabs`, `Dialog`/`useConfirm`, `toast()`, `BookCover`, `StarRating`, `ReadingMark` rather than one-off markup. Do not use `window.confirm`/`alert`.
- **Copy:** short, plain Korean. Use `josa()` from `src/lib/hangul.ts` when a particle follows dynamic text (`josa(title, '을', '를')`). Avoid emoji and decorative glyphs in the UI.
- **Charts:** one hue per single-series chart, hairline grids, ≤24px bars with 4px rounded ends, values written as text or available in a table view; the map uses the validated 5-step moss ramp in `mapScale.ts`.

### Reading State Color Codes

| State | Token | Value |
|-------|-------|-------|
| `reading` | `reading` | `#2e5d8a` |
| `completed` | `completed` | `#4d7a2e` |
| `unread` | `ink-faint` | `#726b5e` |

### Base Path

The app is deployed at `/letterbookxd/` (Vite `base`). Routing uses `HashRouter`, so app paths look like `/letterbookxd/#/book/<id>`; always navigate with `<Link>`/`navigate()` and route-relative paths.

### Known Limitations

- **Logs are local first.** Reading logs live in this browser's IndexedDB. Once Life Hub is connected they sync between devices (see *Device sync* above); without a connection they stay in one browser, and the catalogue override is never synced (only the additions are). Clearing site data deletes the local copy, so back up regularly (a backup JSON also moves logs by hand).
- **Public catalogue only.** Anything in `src/data/catalog.json` is public, so keep personal notes out of catalogue fields.
- **`docs/` is committed:** The build output lives in `/docs` and is version-controlled for GitHub Pages. Run `npm run build` before committing if deploying manually.
