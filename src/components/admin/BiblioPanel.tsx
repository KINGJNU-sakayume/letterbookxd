import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { DbEdition } from '../../catalog/model';
import { getBiblioSources, mutateCatalog, setAdditionBiblio } from '../../services/catalogSource';
import {
  applyBiblioFills, BIBLIO_FIELD_LABEL, biblioTargets, findBiblio, type BiblioFill, type BiblioTarget,
} from '../../services/biblioFill';
import { isbnOwner, type BiblioCandidate, type BiblioResult } from '../../lifehub/bookEntry';
import { asIsbn, searchBooks } from '../../services/bookLookup';
import { bestKakaoCover, KakaoKeyMissingError, lookupKakaoCover } from '../../services/kakaoCover';
import { useCatalogStore } from '../../store/catalogStore';
import { toast } from '../../store/toastStore';
import { BookCover } from '../ui/BookCover';
import { Spinner } from '../ui/States';
import { StatusDisplay, type StatusMsg } from './FormControls';
import { KakaoKeyBox } from './KakaoCoverPanel';
import { LookupKeyBox } from './LookupKeyBox';

interface Found {
  result: BiblioResult;
  /** 적용할 후보 (auto면 처음부터, choose면 고른 뒤) */
  pick: BiblioCandidate | null;
  checked: boolean;
  /** 고른 ISBN이 다른 판본에 이미 있다 */
  taken: DbEdition | null;
}

const RESULT_TEXT: Partial<Record<BiblioResult['kind'], string>> = {
  none: '못 찾음',
  failed: '조회 실패',
  no_key: '인증키 없음',
};

const candidateLine = (c: BiblioCandidate) =>
  [c.title, c.publisher, c.volume ? `${c.volume}권` : null, c.pageCount ? `${c.pageCount}쪽` : null, c.isbn || null].filter(Boolean).join(' · ');

function Chip({ warn, children }: { warn?: boolean; children: string }) {
  return <span className={`shrink-0 rounded bg-paper-sunken px-1.5 py-0.5 text-[12px] ${warn ? 'text-seal' : 'text-ink-muted'}`}>{children}</span>;
}

/** 자동으로 못 고른 판본: 책 뒤표지의 ISBN으로 직접 찾기 */
function IsbnForm({ label, disabled, onFind }: { label: string; disabled: boolean; onFind: (isbn: string) => void }) {
  const [value, setValue] = useState('');
  const isbn = asIsbn(value);
  return (
    <form className="ml-[52px] flex gap-2" onSubmit={(e) => { e.preventDefault(); if (isbn && !disabled) onFind(isbn); }}>
      <input className="field min-w-0 max-w-[220px] flex-1" value={value} onChange={(e) => setValue(e.target.value)} placeholder="ISBN으로 찾기" aria-label={`${label} ISBN`} inputMode="numeric" />
      <button type="submit" className="btn btn-secondary btn-sm shrink-0" disabled={disabled || !isbn}>찾기</button>
    </form>
  );
}

/**
 * 관리 화면 「서지 보강」 (design/BOOK_ENTRY.md 6절): 책 등록으로 ISBN·쪽수·표지 없이 들어온 판본을 한꺼번에 채운다.
 * 적용은 mutateCatalog를 거쳐 추가분 행을 고치므로 책 목록 동기화로 다른 기기에도 퍼진다.
 */
export function BiblioPanel() {
  const [targets, setTargets] = useState<BiblioTarget[] | null>(null);
  const [orphans, setOrphans] = useState<DbEdition[]>([]);
  const [found, setFound] = useState<Record<string, Found>>({});
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<StatusMsg | null>(null);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const editions = useRef<DbEdition[]>([]);

  const load = useCallback(async () => {
    const s = await getBiblioSources();
    const t = biblioTargets(s.catalog, s.additions, s.baseEditionIds);
    editions.current = s.catalog.editions;
    setTargets(t.needed);
    setOrphans(t.orphans);
    setFound((f) => Object.fromEntries(Object.entries(f).filter(([id]) => t.needed.some((x) => x.edition.id === id))));
  }, []);
  useEffect(() => { void load(); }, [load]);

  const ownIds = useMemo(() => new Set((targets ?? []).map((t) => t.edition.id)), [targets]);
  const withPick = (result: BiblioResult, pick: BiblioCandidate | null): Found => {
    const taken = pick?.isbn ? isbnOwner(pick.isbn, { editions: editions.current }, ownIds) : null;
    return { result, pick, taken, checked: !!pick && !taken };
  };

  async function run() {
    if (!targets?.length) return;
    setRunning(true);
    setStatus(null);
    setFound({});
    setProgress(0);
    try {
      const results = await findBiblio(targets, undefined, (done) => setProgress(done));
      const next: Record<string, Found> = {};
      for (const [id, r] of Object.entries(results)) next[id] = withPick(r, r.kind === 'auto' ? r.pick : null);
      setFound(next);
      if (Object.values(results).some((r) => r.kind === 'no_key')) {
        setStatus({ type: 'error', text: '이 기기에 국립중앙도서관 인증키가 없어요. 키를 넣거나, 키가 있는 기기에서 채워 주세요.' });
      }
    } finally {
      setRunning(false);
    }
  }

  function choose(id: string, pick: BiblioCandidate) {
    setFound((f) => ({ ...f, [id]: withPick(f[id].result, pick) }));
  }

  async function findByIsbn(id: string, isbn: string) {
    setBusy(true);
    setStatus(null);
    try {
      const hit = (await searchBooks(isbn)).find((c) => c.isbn === isbn) ?? null;
      if (hit) setFound((f) => ({ ...f, [id]: withPick({ kind: 'auto', pick: hit }, hit) }));
      else setStatus({ type: 'error', text: `국립중앙도서관에 ISBN ${isbn}인 책이 없어요. 번호를 다시 확인해 주세요.` });
    } catch (err) {
      setStatus({ type: 'error', text: err instanceof Error ? err.message : '찾지 못했습니다.' });
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    const chosen = Object.entries(found).filter(([, f]) => f.checked && f.pick);
    if (!chosen.length) return;
    setBusy(true);
    setStatus(null);
    try {
      let coverMissing = 0;
      const fills: BiblioFill[] = [];
      for (const [editionId, f] of chosen) {
        const pick = f.pick!;
        let cover = pick.cover;
        const target = targets?.find((t) => t.edition.id === editionId);
        if (!cover && pick.isbn && target?.missing.includes('cover')) {
          try {
            cover = bestKakaoCover(await lookupKakaoCover(pick.isbn)) ?? '';
          } catch (err) {
            if (!(err instanceof KakaoKeyMissingError)) console.error('카카오 표지 조회 실패:', err);
          }
          if (!cover) coverMissing++;
        }
        fills.push({ editionId, isbn: pick.isbn, pageCount: pick.pageCount, cover });
      }
      const n = await mutateCatalog((draft) => applyBiblioFills(draft, fills));
      void useCatalogStore.getState().reload();
      await load();
      const tail = coverMissing ? ` 표지를 찾지 못한 판본 ${coverMissing}개는 계속 보강 필요로 남습니다.` : '';
      setStatus({ type: 'success', text: `판본 ${n}개를 채웠습니다. 책 목록 동기화로 다른 기기에도 반영됩니다.${tail}` });
    } catch (err) {
      setStatus({ type: 'error', text: err instanceof Error ? err.message : '채우지 못했습니다.' });
    } finally {
      setBusy(false);
    }
  }

  async function skip(id: string) {
    setBusy(true);
    try {
      await setAdditionBiblio([id], 'skipped');
      await load();
      toast('이 판본은 서지 보강 목록에서 뺐습니다.');
    } catch (err) {
      setStatus({ type: 'error', text: err instanceof Error ? err.message : '바꾸지 못했습니다.' });
    } finally {
      setBusy(false);
    }
  }

  if (targets === null) return <p className="text-[13.5px] text-ink-muted"><Spinner /> 불러오는 중…</p>;

  const checkedCount = Object.values(found).filter((f) => f.checked && f.pick).length;

  return (
    <div className="space-y-5">
      <LookupKeyBox onChange={(k) => setHasKey(!!k)} />
      <KakaoKeyBox />
      {hasKey === false && targets.length > 0 && (
        <p className="text-[13px] text-ink-muted">이 기기에는 국립중앙도서관 인증키가 없어 목록만 보여요. 키가 있는 기기에서 채우면 이 기기에도 반영됩니다.</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="tnum mr-auto text-[13px] text-ink-muted">보강 필요 판본 {targets.length}개</span>
        <button type="button" className="btn btn-primary" disabled={!hasKey || running || busy || targets.length === 0} onClick={() => void run()}>
          {running ? <><Spinner /> 찾는 중 ({progress}/{targets.length})</> : <><Search size={15} aria-hidden /> 한꺼번에 찾기</>}
        </button>
        <button type="button" className="btn btn-secondary" disabled={running || busy || checkedCount === 0} onClick={() => void apply()}>
          체크한 {checkedCount}개 적용
        </button>
      </div>
      <StatusDisplay status={status} />

      {targets.length === 0 ? (
        <p className="text-[13.5px] text-ink-muted">보강이 필요한 판본이 없어요.</p>
      ) : (
        <ul className="panel divide-y divide-line-soft" aria-label="서지 보강 필요 판본">
          {targets.map((t) => {
            const f = found[t.edition.id];
            const options = f?.result.kind === 'choose' ? f.result.options : null;
            const label = `${t.work.title} ${t.edition.publisher}${t.edition.volume_number ? ` ${t.edition.volume_number}권` : ''}`;
            return (
              <li key={t.edition.id} className="space-y-2 px-3 py-2.5">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    aria-label={`${label} 적용`}
                    checked={!!f?.checked}
                    disabled={!f?.pick || running || busy}
                    onChange={(e) => setFound((all) => ({ ...all, [t.edition.id]: { ...all[t.edition.id], checked: e.target.checked } }))}
                  />
                  <BookCover src={f?.pick?.cover || t.edition.cover_url || null} alt="" title={t.work.title} className="w-10 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-ink">{t.work.title}</span>
                    <span className="block truncate text-[12.5px] text-ink-muted">
                      {[t.edition.publisher, t.edition.volume_number && `${t.edition.volume_number}권`, `${t.missing.map((m) => BIBLIO_FIELD_LABEL[m]).join('·')} 없음`].filter(Boolean).join(' · ')}
                    </span>
                    {f?.pick && <span className="block truncate text-[12.5px] text-ink-soft">→ {candidateLine(f.pick)}</span>}
                    {f?.taken && <span className="block text-[12.5px] text-seal">같은 ISBN의 판본이 이미 있어요 ({f.taken.publisher}). 확인한 뒤에만 체크하세요.</span>}
                  </span>
                  {f && !f.pick && RESULT_TEXT[f.result.kind] && <Chip warn>{RESULT_TEXT[f.result.kind]!}</Chip>}
                  {options && !f.pick && <Chip warn>{`후보 ${options.length}개`}</Chip>}
                  <button type="button" className="btn btn-ghost btn-sm shrink-0" disabled={running || busy} onClick={() => void skip(t.edition.id)}>그대로 두기</button>
                </div>
                {options && (
                  <fieldset className="ml-[52px] space-y-1 text-[13px]">
                    <legend className="sr-only">{label} 후보</legend>
                    {options.map((c) => (
                      <label key={c.isbn || c.title} className="flex items-start gap-2">
                        <input type="radio" name={`biblio-${t.edition.id}`} checked={f.pick === c} disabled={running || busy} onChange={() => choose(t.edition.id, c)} className="mt-1" />
                        <span className="min-w-0 text-ink-soft">{candidateLine(c)}</span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {hasKey && f && !f.pick && <IsbnForm label={label} disabled={running || busy} onFind={(isbn) => void findByIsbn(t.edition.id, isbn)} />}
              </li>
            );
          })}
        </ul>
      )}

      <p className="text-[12.5px] leading-relaxed text-ink-muted">
        비어 있는 칸만 채우고 이미 있는 값은 바꾸지 않습니다. 표지는 국립중앙도서관에 없으면 카카오 책 검색에서 찾습니다.
        「그대로 두기」는 이 판본을 목록에서 빼기만 하고, 나중에 ISBN·쪽수·표지가 모두 채워지면 저절로 완료로 바뀝니다.
      </p>

      {orphans.length > 0 && (
        <details className="rounded-control border border-line px-4 py-3 text-[13px]">
          <summary className="cursor-pointer text-ink-soft">연결이 끊긴 추가분 <span className="tnum">{orphans.length}</span></summary>
          <p className="mt-2 text-[12.5px] leading-relaxed text-ink-muted">
            작품이 지워졌거나 아직 다른 기기에서 오지 않은 판본입니다. 화면에는 보이지 않지만 지우지 않았고, 이 판본의 읽기 기록도 그대로입니다.
          </p>
          <ul className="mt-2 space-y-1">
            {orphans.map((e) => (
              <li key={e.id} className="text-ink-soft">
                {[e.publisher, e.volume_number && `${e.volume_number}권`, e.isbn].filter(Boolean).join(' · ')}
                <span className="text-ink-faint"> · 작품 id {e.work_id}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
