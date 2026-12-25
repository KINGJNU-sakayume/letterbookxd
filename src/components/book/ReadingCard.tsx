import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BookCover } from '../ui/BookCover';
import { ProgressBar } from '../ui/ProgressBar';
import type { ReadingItem } from '../../hooks/useLibrary';
import { progressPercent } from '../../utils/format';

/** 이어 읽기·이어 읽을 시리즈 카드가 놓이는 격자 */
export const PROGRESS_GRID = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-4';

interface ProgressCardProps {
  /** 갈 화면이 없으면 null: 링크 없이 보인다 */
  to: string | null;
  title: string;
  subtitle: string;
  cover: string | null;
  /** 진행 막대. 알 수 없으면 null */
  percent: number | null;
  percentLabel: string;
  footer: ReactNode;
  action?: ReactNode;
}

/** 표지, 제목, 진행 막대가 든 카드 */
export function ProgressCard({ to, title, subtitle, cover, percent, percentLabel, footer, action }: ProgressCardProps) {
  const image = <BookCover src={cover} alt="" title={title} className="w-[50px]" />;
  return (
    <article className="panel flex h-full items-center gap-3.5 p-3">
      {to ? <Link to={to} tabIndex={-1} aria-hidden className="shrink-0">{image}</Link> : <span className="shrink-0">{image}</span>}
      <div className="flex min-w-0 flex-1 flex-col">
        {to ? (
          <Link to={to} className="truncate text-[14px] font-semibold text-ink decoration-line-strong underline-offset-4 hover:underline">{title}</Link>
        ) : (
          <p className="truncate text-[14px] font-semibold text-ink">{title}</p>
        )}
        <p className="truncate text-[13px] text-ink-muted">{subtitle}</p>
        {percent !== null ? <ProgressBar value={percent} label={percentLabel} className="mt-2" /> : <div aria-hidden className="mt-2 h-1" />}
        <div className="mt-1.5 flex min-h-7 items-center justify-between gap-3 text-[13px]">
          <div className="tnum min-w-0 truncate text-ink-muted">{footer}</div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      </div>
    </article>
  );
}

/** 읽는 중인 한 권. '쪽수 적기'는 부르는 화면이 연 대화상자로 이어진다. */
export function ReadingCard({ item, onEdit }: { item: ReadingItem; onEdit: (item: ReadingItem) => void }) {
  const { log, work, edition, title, author, publisher, volume } = item;
  const total = edition?.page_count || null;
  const editionText = volume ? `${publisher} ${volume}` : work ? '' : publisher;
  return (
    <ProgressCard
      to={work ? `/book/${work.id}` : null}
      title={title}
      subtitle={[author, editionText].filter(Boolean).join(' · ')}
      cover={edition?.cover_url || work?.cover || null}
      percent={progressPercent(log.currentPage, total)}
      percentLabel={`${title} 읽은 비율`}
      footer={
        log.currentPage ? (
          <>
            <span className="font-medium text-ink">{log.currentPage}</span>
            {total ? ` / ${total}쪽` : '쪽'}
          </>
        ) : (
          '쪽수 미입력'
        )
      }
      action={
        <button type="button" className="btn btn-secondary h-7 px-2 text-[12.5px]" aria-label={`${title} 쪽수 적기`} onClick={() => onEdit(item)}>
          쪽수 적기
        </button>
      }
    />
  );
}
