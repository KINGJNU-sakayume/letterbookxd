import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ThickBook } from '../../domain/stats/computeStats';
import { SectionHeading } from '../layout/Page';
import { hashText, paletteFor, spinePaint, useSpineColor } from './spineColor';

const PX_PER_PAGE = 0.042;
const MAX_WIDTH = 78;
/** 세로 글자가 들어가는 가장 얇은 책등 */
const MIN_WIDTH = 20;
/** 책등의 저자·출판사 글자 크기 */
const SMALL = 9;

interface BrickBooksArchiveProps {
  books: ThickBook[];
  avgPages: number;
  totalPages: number;
  heightMeters: number;
}

export function BrickBooksArchive({ books, avgPages, totalPages, heightMeters }: BrickBooksArchiveProps) {
  if (books.length === 0) return null;
  // 두께는 쪽수에 그대로 비례한다. 가장 두꺼운 책이 넘칠 때만 모두를 같은 비율로 줄인다.
  const scale = Math.min(PX_PER_PAGE, MAX_WIDTH / books[0].pages);
  const widthOf = (pages: number) => Math.max(MIN_WIDTH, Math.round(pages * scale));
  const fallbacks = paletteFor(books.map((b) => b.title));

  return (
    <section className="mt-10 border-t border-line pt-8" aria-labelledby="stats-bricks">
      <SectionHeading plain id="stats-bricks" title="벽돌책 아카이브" />
      <ul
        className="mt-5 grid grid-cols-4 gap-y-7 md:grid-cols-[repeat(var(--slots),minmax(0,1fr))]"
        style={{ '--slots': books.length + 1 } as React.CSSProperties}
      >
        {books.map((b, i) => (
          <li key={b.workId} className="min-w-0">
            <Link to={`/book/${b.workId}`} className="tile group" title={`${b.title} · ${b.author} · ${b.publisher}`}>
              <Stand>
                <Spine book={b} width={widthOf(b.pages)} fallback={fallbacks[i]} />
              </Stand>
              <Caption title={b.title} pages={b.pages} />
            </Link>
          </li>
        ))}
        <li className="min-w-0">
          <Stand>
            <span
              aria-hidden
              className="flex h-[200px] items-center justify-center rounded-t-[2px] border border-b-0 border-dashed border-line-strong bg-paper-sunken text-[11px] text-ink-muted [writing-mode:vertical-rl]"
              style={{ width: widthOf(avgPages) }}
            >
              평균 단행본
            </span>
          </Stand>
          <Caption title="평균 단행본" pages={avgPages} />
        </li>
      </ul>

      <Ruler />
      <p className="tnum mt-1.5 flex items-center gap-3 text-[13.5px] text-ink">
        <DimensionLine from="left" />
        <span>
          누적 {totalPages.toLocaleString()}쪽 ≈ 약 {heightMeters.toFixed(2)}m
        </span>
        <DimensionLine from="right" />
      </p>
    </section>
  );
}

/** 책등이 서는 바닥선. 칸 사이에 틈이 없어 한 줄로 이어진다. */
function Stand({ children }: { children: React.ReactNode }) {
  return <span className="flex h-[212px] items-end justify-center border-b border-line-strong">{children}</span>;
}

function Caption({ title, pages }: { title: string; pages: number }) {
  return (
    <span className="mt-2.5 block px-1.5 text-center">
      <span className="line-clamp-2 text-[13.5px] font-medium leading-snug text-ink decoration-line-strong underline-offset-4 group-hover:underline">{title}</span>
      <span className="tnum mt-0.5 block text-[13px] text-ink-muted">{pages.toLocaleString()}쪽</span>
    </span>
  );
}

function Spine({ book, width, fallback }: { book: ThickBook; width: number; fallback: ReturnType<typeof paletteFor>[number] }) {
  const [failed, setFailed] = useState(false);
  const photo = !failed && book.spineUrl;
  const paint = spinePaint(useSpineColor(photo ? '' : book.coverUrl, fallback));
  // 판형 차이만큼만 키가 다르다
  const height = 198 + (hashText(book.title) % 4) * 4;

  if (photo) {
    return <img src={photo} alt="" onError={() => setFailed(true)} className="rounded-t-[2px] object-cover" style={{ width, height }} />;
  }

  const vertical = 'overflow-hidden text-ellipsis whitespace-nowrap [writing-mode:vertical-rl]';
  const flatPublisher = book.publisher.length * 8.5 <= width - 4;
  // 저자와 출판사 자리를 뺀 나머지에 제목이 들어가는 크기 (세로쓰기 한 글자는 글자 크기의 약 1.25배를 차지한다)
  const room = height - (flatPublisher ? 46 : 78) - Math.min(60, book.author.length * SMALL);
  const titleSize = Math.max(10, Math.min(15, width * 0.6, room / (book.title.length * 1.25)));
  return (
    <span
      aria-hidden
      className="flex flex-col items-center rounded-t-[2px] pb-2 pt-3 leading-none"
      style={{
        ...paint,
        width,
        height,
        // 양쪽 제본선의 옅은 음영과, 흰 바탕에서 밝은 책등이 묻히지 않게 하는 테두리
        boxShadow: 'inset 0 0 0 1px rgb(24 24 27 / 0.1), inset 3px 0 2px -2px rgb(24 24 27 / 0.28), inset -3px 0 2px -2px rgb(24 24 27 / 0.28)',
      }}
    >
      <span className={`shrink-0 font-semibold ${vertical}`} style={{ fontSize: titleSize, maxHeight: '72%' }}>
        {book.title}
      </span>
      <span className={`mt-2 min-h-0 flex-1 text-[9px] ${vertical}`}>{book.author}</span>
      <span className={`mt-1.5 shrink-0 text-[9px] font-medium ${flatPublisher ? '' : `max-h-10 ${vertical}`}`}>{book.publisher}</span>
    </span>
  );
}

function Ruler() {
  return (
    <svg className="mt-6 block h-3.5 w-full text-line-strong" aria-hidden>
      <defs>
        <pattern id="brick-ruler" width="60" height="14" patternUnits="userSpaceOnUse">
          <path d="M.5 0v13M12.5 0v7M24.5 0v7M36.5 0v7M48.5 0v7" stroke="currentColor" />
        </pattern>
      </defs>
      <rect width="100%" height="14" fill="url(#brick-ruler)" />
    </svg>
  );
}

/** 치수선: 바깥 끝에 세로 마감선과 화살촉 */
function DimensionLine({ from }: { from: 'left' | 'right' }) {
  return (
    <span aria-hidden className={`relative h-3 flex-1 border-line-strong ${from === 'left' ? 'border-l' : 'border-r'}`}>
      <span className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
      <span
        className={`absolute top-1/2 h-[7px] w-[7px] border-line-strong ${from === 'left' ? 'left-0.5 border-b border-l' : 'right-0.5 border-r border-t'}`}
        style={{ transform: 'translateY(-45%) rotate(45deg)' }}
      />
    </span>
  );
}
