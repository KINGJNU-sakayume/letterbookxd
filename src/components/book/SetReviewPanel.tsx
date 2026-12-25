import { StarRating } from '../ui/StarRating';
import { LikeButton } from '../ui/LikeButton';
import { useLogStore } from '../../store/logStore';

interface SetReviewPanelProps {
  editionSetId: string;
  workId: string;
  publisher: string;
  title?: string;
  isSinglePublisher?: boolean;
}

/** 여러 권짜리 판본을 모두 읽은 뒤 세트 전체에 남기는 별점 */
export function SetReviewPanel({ editionSetId, workId, publisher, title, isSinglePublisher }: SetReviewPanelProps) {
  const { getSetCompletionLog, upsertSetCompletionLog } = useLogStore();
  const log = getSetCompletionLog(editionSetId);

  if (!log) return null;

  function handleRating(rating: number | null) {
    upsertSetCompletionLog({ editionSetId, workId, liked: log!.liked, rating });
  }

  function toggleLiked() {
    upsertSetCompletionLog({ editionSetId, workId, liked: !log!.liked, rating: log!.rating });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
      <p className="min-w-0 flex-1 basis-40 truncate text-[14px] font-medium text-ink">
        {isSinglePublisher && title ? `${title} 전체` : `${publisher} 판 전체`}
        <span className="font-normal text-ink-muted"> · 세트 평가</span>
      </p>
      <div className="flex w-[236px] shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-between">
        <StarRating rating={log.rating} onChange={handleRating} size="sm" label="세트 별점" />
        <LikeButton liked={log.liked} onToggle={toggleLiked} compact />
      </div>
    </div>
  );
}
