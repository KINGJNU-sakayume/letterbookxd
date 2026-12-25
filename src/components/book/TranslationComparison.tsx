import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import { SectionHeading } from '../layout/Page';
import type { Translation } from '../../types';
import { josa } from '../../lib/hangul';
import { diffAgainst } from '../../utils/translationDiff';

interface TranslationComparisonProps {
  translations: Translation[];
  /** 지금 보고 있는 판본의 번역: 다른 번역은 이것과 견준다 */
  highlightKey?: string;
  /** 내가 읽은 판본의 번역 */
  readKeys?: string[];
}

/** '민음사 번역' → '민음사', 'AI 번역' → 'AI' */
const shortLabel = (label: string) => label.replace(/\s*번역$/, '');

/** 같은 첫 문단을 번역본마다 하나씩 고르며 읽는다 */
export function TranslationComparison({ translations, highlightKey, readKeys = [] }: TranslationComparisonProps) {
  const uid = useId();
  const listRef = useRef<HTMLDivElement>(null);
  // 보고 있는 판본이 바뀌면 고른 번역도 그 판본으로 돌아온다
  const [picked, setPicked] = useState<{ base?: string; key: string } | null>(null);
  const [showDiff, setShowDiff] = useState(true);

  if (translations.length === 0) return null;

  const base = translations.find((t) => t.key === highlightKey);
  const pickedKey = picked && picked.base === highlightKey ? picked.key : undefined;
  const current = translations.find((t) => t.key === pickedKey) ?? base ?? translations[0];
  const index = translations.indexOf(current);
  const isBase = current === base;
  const single = translations.length === 1;

  const diff = diffAgainst(!isBase && showDiff ? base?.text : null, current.text);
  const prev = translations[(index + translations.length - 1) % translations.length];
  const next = translations[(index + 1) % translations.length];

  function choose(key: string, focus = false) {
    setPicked({ base: highlightKey, key });
    if (focus) {
      requestAnimationFrame(() => {
        listRef.current?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
      });
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    choose((e.key === 'ArrowRight' ? next : prev).key, true);
  }

  return (
    <section aria-labelledby={`${uid}-heading`}>
      <SectionHeading plain id={`${uid}-heading`} title="번역 비교" count={`첫 문단 ${translations.length}종`} />

      <div className="panel overflow-hidden">
        {!single && (
          <div
            ref={listRef}
            role="tablist"
            aria-label="번역 고르기"
            onKeyDown={onKeyDown}
            className="hide-scrollbar flex gap-5 overflow-x-auto border-b border-line bg-paper-sunken px-5"
          >
            {translations.map((t) => {
              const selected = t === current;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  id={`${uid}-tab-${t.key}`}
                  aria-selected={selected}
                  aria-controls={`${uid}-panel`}
                  tabIndex={selected ? 0 : -1}
                  data-key={t.key}
                  onClick={() => choose(t.key)}
                  className={`relative flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap text-[14px] transition-colors focus-visible:outline-offset-[-2px] ${
                    selected ? 'font-semibold text-ink' : 'text-ink-soft hover:text-ink'
                  }`}
                >
                  {shortLabel(t.label)}
                  {readKeys.includes(t.key) && <Check size={13} strokeWidth={2.4} aria-label="읽음" />}
                  <span aria-hidden className={`absolute inset-x-0 bottom-0 h-[1.5px] ${selected ? 'bg-ink' : 'bg-transparent'}`} />
                </button>
              );
            })}
          </div>
        )}

        <div
          role={single ? undefined : 'tabpanel'}
          id={`${uid}-panel`}
          aria-labelledby={single ? undefined : `${uid}-tab-${current.key}`}
          className="px-5 py-4"
        >
          {(single || base) && (
            <p className="mb-2.5 flex min-h-5 flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-ink-muted">
              {single && <span>{current.label}</span>}
              {isBase && !single && <span>지금 보고 있는 판본</span>}
              {!isBase && base && (
                <>
                  {showDiff && (
                    <span className="tnum">
                      {josa(shortLabel(base.label), '과', '와')} 다른 어절 <span className="text-ink">{diff.changed}</span> / {diff.total}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-pressed={showDiff}
                    onClick={() => setShowDiff((v) => !v)}
                    className="underline decoration-line-strong underline-offset-4 hover:text-ink coarse:min-h-11"
                  >
                    {showDiff ? '표시 끄기' : '다른 어절 표시'}
                  </button>
                </>
              )}
            </p>
          )}
          <p className="max-w-[72ch] whitespace-pre-line text-[15px] leading-[1.8] text-ink">
            {diff.pieces.map((p, i) =>
              p.changed ? (
                <mark key={i} className="rounded-[2px] bg-line box-decoration-clone text-ink">
                  {p.text}
                </mark>
              ) : (
                p.text
              ),
            )}
          </p>
        </div>
      </div>
    </section>
  );
}
