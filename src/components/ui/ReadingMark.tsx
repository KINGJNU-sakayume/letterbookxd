import { Heart, Star } from 'lucide-react';
import type { ReadingState } from '../../utils/readingState';

/** 인생책 하트. 화면에서 유일하게 색이 있는 표시다. */
export function LikedHeart({ size = 12, className = '' }: { size?: number; className?: string }) {
  return <Heart size={size} className={`shrink-0 fill-heart text-heart ${className}`} aria-label="인생책" role="img" />;
}

/** '★ 4' */
export function RatingText({ rating }: { rating: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1" role="img" aria-label={`별점 ${rating}점`}>
      <Star size={12} className="fill-ink-soft text-ink-soft" aria-hidden />
      <span className="tnum">{rating}</span>
    </span>
  );
}

interface ReadingMarkProps {
  state: ReadingState;
  percent?: number | null;
  rating?: number | null;
  liked?: boolean;
  /** 별점이나 비율이 있어도 '완독'·'읽는 중'을 함께 적는다 */
  full?: boolean;
  className?: string;
}

/** 제목 아래 한 줄에 글자로 붙는 읽기 상태. 안 읽은 책은 비워 둔다. */
export function ReadingMark({ state, percent, rating, liked, full = false, className = '' }: ReadingMarkProps) {
  if (state === 'unread') return null;
  if (state === 'reading') {
    return (
      <span className={`shrink-0 ${className}`}>
        {(full || percent == null) && '읽는 중'}
        {percent != null && <span className="tnum" aria-label={`${percent}% 읽음`}>{full ? ' ' : ''}{percent}%</span>}
      </span>
    );
  }
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 ${className}`}>
      {(full || !rating) && '완독'}
      {rating ? <RatingText rating={rating} /> : null}
      {liked && <LikedHeart />}
    </span>
  );
}
