import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog } from '../components/ui/Dialog';
import { toast } from '../store/toastStore';
import { useCatalogStore } from '../store/catalogStore';
import { bestKakaoCover, lookupKakaoCover } from '../services/kakaoCover';
import type { CatalogData, DbWork } from '../catalog/model';
import type { BiblioCandidate, BiblioResult, BookEntryIds, BookEntryPlan, PlanPicks } from './bookEntry';
import { applyBookEntry, fillEditions, lookupBiblio, planFor, type BiblioLookup } from './bookEntryApply';
import { browserDeps, type BookEntryProposal } from './remote';

const NOTICE = {
  no_key: '이 기기에 국립중앙도서관 인증키가 없어 ISBN·쪽수·표지를 채우지 못했어요. 등록하면 ‘서지 보강 필요’로 표시되고, 키가 있는 기기에서 나중에 채울 수 있어요.',
  failed: '국립중앙도서관에 연결하지 못했어요. 등록은 할 수 있고, 서지 정보는 나중에 채워요.',
  none: '국립중앙도서관에서 찾지 못한 판본이 있어요. 비워 두고 나중에 채울 수 있어요.',
  cover: '표지는 카카오 키가 있는 기기에서 나중에 채워요.',
} as const;

function Chip({ warn, children }: { warn?: boolean; children: string }) {
  return <span className={`shrink-0 rounded bg-paper-sunken px-1.5 py-0.5 text-[12px] ${warn ? 'text-seal' : 'text-ink-muted'}`}>{children}</span>;
}

const candidateLine = (c: BiblioCandidate) =>
  [c.title, c.publisher, c.volume ? `${c.volume}권` : null, c.pageCount ? `${c.pageCount}쪽` : null, c.isbn || null].filter(Boolean).join(' · ');

/**
 * Claude가 제안한 책 등록 검토 (design/BOOK_ENTRY.md 5.2). 재사용·새로 만들기·고르기를 보여 주고, 고를 것을 다 고르면 등록이 켜진다.
 * 국립중앙도서관 키가 없거나 조회가 실패해도 「서지 없이 등록」으로 직접 등록할 수 있다(자동 반영은 하지 않음).
 */
export function BookEntryDialog({ proposal, onClose, onSaved, onReject }: {
  proposal: BookEntryProposal;
  onClose: () => void;
  onSaved: (key: string) => void;
  onReject: (p: BookEntryProposal) => void;
}) {
  const uid = useId();
  const works = useCatalogStore((s) => s.works);
  const [picks, setPicks] = useState<PlanPicks>({});
  const [planned, setPlanned] = useState<{ ids: BookEntryIds; plan: BookEntryPlan; catalog: CatalogData } | null>(null);
  /** 처음 계획의 고를 거리 (고른 뒤에도 바꿀 수 있게) */
  const [workOptions, setWorkOptions] = useState<{ options: DbWork[]; mustChoose: boolean } | null>(null);
  const [biblio, setBiblio] = useState<{ sig: string; lookup: BiblioLookup } | null>(null);
  const [biblioPick, setBiblioPick] = useState<Record<string, number | 'blank'>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    planFor(proposal, picks).then((r) => {
      if (!live) return;
      setPlanned(r);
      setWorkOptions((prev) => prev ?? (r.plan.work.kind === 'choose'
        ? { options: r.plan.work.options, mustChoose: true }
        : { options: r.plan.work.kind === 'create' ? r.plan.similar : [], mustChoose: false }));
    }).catch((e: unknown) => { console.error(e); if (live) setError('책 목록을 읽지 못했어요.'); });
    return () => { live = false; };
  }, [proposal, picks, works]);

  const plan = planned?.plan ?? null;
  const created = useMemo(() => plan?.editions.filter((e) => e.action.kind === 'create') ?? [], [plan]);
  const sig = created.map((e) => e.role).join('|');
  useEffect(() => {
    if (!plan || !sig || biblio?.sig === sig) return;
    let live = true;
    lookupBiblio(proposal, plan).then((lookup) => { if (live) setBiblio({ sig, lookup }); }).catch(() => undefined);
    return () => { live = false; };
  }, [plan, sig, biblio?.sig, proposal]);

  const lookup = biblio?.sig === sig ? biblio.lookup : null;
  const resultOf = (role: string): BiblioResult | null => lookup?.results[role] ?? null;
  const chosen = (role: string): BiblioCandidate | null | undefined => {
    const r = resultOf(role);
    if (!r) return undefined;
    if (r.kind === 'auto') return r.pick;
    if (r.kind === 'choose') {
      const pick = biblioPick[role];
      return pick === undefined ? undefined : pick === 'blank' ? null : r.options[pick] ?? undefined;
    }
    return null;
  };
  const filled = useMemo(() => {
    if (!plan || !planned) return null;
    const picksByRole = Object.fromEntries(created.map((e) => [e.role, chosen(e.role) ?? null]));
    return fillEditions(plan, picksByRole, lookup?.covers ?? {}, planned.catalog);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, planned, created, lookup, biblioPick]);

  const kinds = new Set(created.map((e) => resultOf(e.role)?.kind));
  const lookupDone = created.length === 0 || created.every((e) => resultOf(e.role));
  const unresolved = created.some((e) => resultOf(e.role)?.kind === 'choose' && chosen(e.role) === undefined);
  const noBiblio = created.length > 0 && lookupDone && created.every((e) => ['no_key', 'failed'].includes(resultOf(e.role)?.kind ?? ''));
  const canRegister = !!plan && plan.work.kind !== 'choose' && plan.series?.kind !== 'choose' && !plan.blockers.includes('id_conflict') && lookupDone && !unresolved && !busy;

  async function register() {
    if (!plan || !planned || !filled || !canRegister) return;
    setBusy(true);
    setError('');
    try {
      // 여럿 중 고른 후보에 표지가 없으면 카카오에서 (실패해도 등록은 한다)
      const rows = { ...filled.rows };
      for (const e of created) {
        const c = chosen(e.role);
        if (c && !c.cover && c.isbn && !rows[e.role].cover_url) {
          const cover = await lookupKakaoCover(c.isbn).then(bestKakaoCover).catch(() => null);
          if (cover) rows[e.role] = { ...rows[e.role], cover_url: cover };
        }
      }
      const result = await applyBookEntry(proposal, planned.ids, plan, rows, browserDeps());
      toast(result.alreadyApplied || result.created === 0
        ? '이미 책장에 있는 책이에요. 새로 만들 것이 없어 등록 확인만 보냈어요.'
        : `「${proposal.work.title}」을 책장에 등록했습니다.${result.biblioNeeded ? ` 서지 보강이 필요한 판본 ${result.biblioNeeded}개.` : ''}`);
      onSaved(proposal.key);
    } catch (e) {
      console.error('책 등록 실패:', e);
      setError(e instanceof Error ? e.message : '등록하지 못했어요.');
    } finally {
      setBusy(false);
    }
  }

  const w = proposal.work;
  const head = [w.author, w.publishedYear ? String(w.publishedYear) : null, w.genre].filter(Boolean).join(' · ');
  const workRadio = workOptions && (workOptions.options.length > 0) && !(plan?.work.kind === 'reuse' && plan.work.applied);

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={proposal.status === 'approved' ? 'Claude에서 승인한 책 등록' : 'Claude가 제안한 책 등록'}
      description={`${w.title}${head ? ` · ${head}` : ''}`}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onReject(proposal)}>거절</button>
          <button type="button" className="btn btn-primary" disabled={!canRegister} onClick={() => void register()}>
            {busy ? '등록 중' : noBiblio ? '서지 없이 등록' : '등록'}
          </button>
        </div>
      }
    >
      <div className="space-y-5 text-[14.5px]">
        {w.description && <p className="text-[13.5px] leading-relaxed text-ink-soft">{w.description}</p>}
        {proposal.note && <p className="rounded-md bg-paper-sunken px-3 py-2 text-ink-muted">“{proposal.note}”</p>}
        {!plan && !error && <p className="text-ink-muted">책 목록과 맞춰 보는 중…</p>}

        {plan && (
          <>
            <fieldset>
              <legend className="field-label">작품</legend>
              {plan.work.kind === 'reuse' && (
                <p className="text-ink-soft">
                  {plan.work.applied ? '이미 등록된 책이에요: ' : '이미 있는 작품에 붙여요: '}
                  <Link to={`/book/${plan.work.row.id}`} className="underline underline-offset-2">{plan.work.row.title}</Link>
                  <span className="text-ink-muted"> · {plan.work.row.author}</span>
                </p>
              )}
              {plan.work.kind === 'create' && !workRadio && <p className="text-ink-soft">새로 만들어요</p>}
              {workOptions && workRadio && (
                <ul className="mt-1 space-y-1">
                  {workOptions.mustChoose && <li className="text-[13px] text-seal">같은 제목·지은이의 책이 {workOptions.options.length}권 있어요. 붙일 책을 골라 주세요.</li>}
                  <li>
                    <label className="flex items-center gap-2">
                      <input type="radio" name={`${uid}-work`} checked={plan.work.kind === 'create' && (!workOptions.mustChoose || picks.workId === 'new')} onChange={() => setPicks((x) => ({ ...x, workId: 'new' }))} />
                      새로 만들기
                    </label>
                  </li>
                  {workOptions.options.map((o) => (
                    <li key={o.id}>
                      <label className="flex items-center gap-2">
                        <input type="radio" name={`${uid}-work`} checked={plan.work.kind === 'reuse' && plan.work.row.id === o.id} onChange={() => setPicks((x) => ({ ...x, workId: o.id }))} />
                        <span>{workOptions.mustChoose ? '' : '비슷한 책: '}{o.title} <span className="text-ink-muted">· {o.author}</span></span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </fieldset>

            {plan.series && (
              <div>
                <span className="field-label">시리즈</span>
                {plan.series.kind === 'keep' && <p className="text-ink-soft">{plan.series.row ? `기존 작품의 시리즈를 그대로 둬요: ${plan.series.row.title}` : '기존 작품을 고치지 않아요(시리즈 없음)'}</p>}
                {plan.series.kind === 'reuse' && <p className="text-ink-soft">{plan.series.row.title} <Chip>기존 시리즈 사용</Chip></p>}
                {plan.series.kind === 'create' && <p className="text-ink-soft">{plan.series.row.title}{proposal.series?.order ? ` · ${proposal.series.order}번째` : ''} <Chip>새로 만듦</Chip></p>}
                {plan.series.kind === 'choose' && (
                  <ul className="mt-1 space-y-1">
                    {[...plan.series.options, null].map((o) => (
                      <li key={o?.id ?? 'new'}>
                        <label className="flex items-center gap-2">
                          <input type="radio" name={`${uid}-series`} checked={false} onChange={() => setPicks((x) => ({ ...x, seriesId: o?.id ?? 'new' }))} />
                          {o ? `${o.title} · ${o.author}` : '새로 만들기'}
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {plan.author && (
              <div>
                <span className="field-label">작가</span>
                <p className="text-ink-soft">
                  {plan.author.row.name}
                  {proposal.authorInfo?.birthDeath ? ` · ${proposal.authorInfo.birthDeath}` : ''}
                  {proposal.authorInfo?.country ? ` · ${proposal.authorInfo.country}` : ''}{' '}
                  <Chip>{plan.author.kind === 'reuse' ? '기존 정보 유지' : '새로 만듦'}</Chip>
                </p>
              </div>
            )}

            <div>
              <span className="field-label">판본</span>
              <ul className="divide-y divide-line-soft rounded-control border border-line">
                {plan.editions.map((e) => {
                  const r = e.action.kind === 'create' ? resultOf(e.role) : null;
                  const row = filled?.rows[e.role];
                  const taken = filled?.isbnTaken.find((t) => t.role === e.role);
                  return (
                    <li key={e.role} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="text-ink">{e.publisher || '출판사 없음'}</span>
                        <span className="text-ink-muted"> · {e.volume ? `${e.volume}권` : '한 권'}</span>
                        <span className="block text-[13px] text-ink-muted">
                          {e.action.kind === 'reuse' ? '이미 있는 판본' : !r ? '서지 정보를 찾는 중…'
                            : r.kind === 'auto' || (r.kind === 'choose' && chosen(e.role)) ? [row?.isbn, row?.page_count ? `${row.page_count}쪽` : null].filter(Boolean).join(' · ') || '서지 정보 일부만 찾음'
                            : r.kind === 'choose' ? `후보 ${r.options.length}개에서 골라 주세요`
                            : r.kind === 'none' ? '찾지 못했어요' : '서지 없이 등록돼요'}
                        </span>
                        {taken && <span className="block text-[13px] text-seal">같은 ISBN의 판본이 이미 있어요: 「{planned?.catalog.works.find((x) => x.id === taken.owner.work_id)?.title ?? taken.owner.work_id}」</span>}
                        {r?.kind === 'choose' && (
                          <ul className="mt-1 space-y-1 text-[13px]">
                            {r.options.map((c, i) => (
                              <li key={`${c.isbn}-${i}`}>
                                <label className="flex items-start gap-2">
                                  <input type="radio" className="mt-1" name={`${uid}-${e.role}`} checked={biblioPick[e.role] === i} onChange={() => setBiblioPick((x) => ({ ...x, [e.role]: i }))} />
                                  <span>{candidateLine(c)}</span>
                                </label>
                              </li>
                            ))}
                            <li>
                              <label className="flex items-center gap-2">
                                <input type="radio" name={`${uid}-${e.role}`} checked={biblioPick[e.role] === 'blank'} onChange={() => setBiblioPick((x) => ({ ...x, [e.role]: 'blank' }))} />
                                비워 두기(나중에 보강)
                              </label>
                            </li>
                          </ul>
                        )}
                      </span>
                      {e.action.kind === 'reuse' ? <Chip>그대로 사용</Chip>
                        : r?.kind === 'choose' && chosen(e.role) === undefined ? <Chip warn>고르기 필요</Chip>
                        : row && row.isbn && row.page_count > 0 && row.cover_url ? <Chip>새로 만듦</Chip>
                        : r ? <Chip warn>보강 필요</Chip> : <Chip>새로 만듦</Chip>}
                    </li>
                  );
                })}
              </ul>
            </div>

            {(kinds.has('no_key') || kinds.has('failed') || kinds.has('none') || lookup?.coverMissing) && (
              <div className="space-y-1 text-[13px] text-ink-muted">
                {kinds.has('no_key') && <p>{NOTICE.no_key}</p>}
                {kinds.has('failed') && <p>{NOTICE.failed}</p>}
                {kinds.has('none') && <p>{NOTICE.none}</p>}
                {lookup?.coverMissing && <p>{NOTICE.cover}</p>}
              </div>
            )}
            {plan.nothingToCreate && <p className="text-[13px] text-ink-muted">이미 책장에 있는 책이에요. 등록하면 새로 만들 것 없이 등록 확인만 보내요.</p>}
            {plan.blockers.includes('id_conflict') && <p role="alert" className="text-[13px] text-seal">내부 id 충돌로 등록할 수 없어요.</p>}
          </>
        )}
        {error && <p role="alert" className="text-[13px] text-seal">{error}</p>}
      </div>
    </Dialog>
  );
}
