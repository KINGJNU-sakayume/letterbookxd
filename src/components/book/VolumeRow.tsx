import { useState, type FormEvent } from 'react';
import { StarRating } from '../ui/StarRating';
import { LikeButton } from '../ui/LikeButton';
import { useConfirm } from '../ui/confirm';
import { useLogStore } from '../../store/logStore';
import type { Volume } from '../../types';
import { volumeLabel } from '../../utils/format';
import { READING_STATE_LABEL, type ReadingState } from '../../utils/readingState';

interface VolumeRowProps {
  volume: Volume;
  /** 권 표시 ('상', '1' …) */
  volumeMark?: string;
  /** 조작부의 접근성 이름에 쓰는 전체 이름 */
  label: string;
  workId: string;
  editionSetId: string;
  isSingleVolume?: boolean;
  totalPages?: number;
}

const STATES: ReadingState[] = ['unread', 'reading', 'completed'];

/** 한 권의 한 줄: 권·쪽수, 읽기 상태, 그리고 완독이면 별점, 읽는 중이면 지금 쪽 */
export function VolumeRow({ volume, volumeMark, label, workId, editionSetId, isSingleVolume = false, totalPages }: VolumeRowProps) {
  const { getVolumeLog, upsertVolumeLog } = useLogStore();
  const confirm = useConfirm();
  const log = getVolumeLog(volume.id);

  const readingState: ReadingState = log?.readingState ?? 'unread';
  const liked = log?.liked ?? false;
  const rating = log?.rating ?? null;
  const currentPage = log?.currentPage ?? null;

  const isReading = readingState === 'reading';
  const isCompleted = readingState === 'completed';

  async function setReadingState(next: ReadingState) {
    if (next === readingState) return;
    if (readingState === 'completed' && next === 'unread') {
      const ok = await confirm({
        title: '완독 표시를 지울까요?',
        description: '이 권에 남긴 별점과 인생책 표시도 함께 지워집니다.',
        confirmLabel: '지우기',
        tone: 'danger',
      });
      if (!ok) return;
    }
    await upsertVolumeLog({
      volumeId: volume.id,
      editionSetId,
      workId,
      logType: 'volume',
      readingState: next,
      currentPage: next === 'unread' ? null : (log?.currentPage ?? null),
      liked: next === 'unread' ? false : liked,
      rating: next === 'unread' ? null : rating,
    });
  }

  function handleRating(newRating: number | null) {
    if (!isCompleted) return;
    void upsertVolumeLog({
      volumeId: volume.id,
      editionSetId,
      workId,
      logType: 'volume',
      readingState,
      currentPage: log?.currentPage ?? null,
      liked,
      rating: newRating,
    });
  }

  function handleLiked() {
    if (!isCompleted) return;
    void upsertVolumeLog({
      volumeId: volume.id,
      editionSetId,
      workId,
      logType: 'volume',
      readingState,
      currentPage: log?.currentPage ?? null,
      liked: !liked,
      rating,
    });
  }

  const name = isSingleVolume ? '한 권' : volumeLabel(volumeMark) || `${volume.volumeNumber}권`;

  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2.5 py-3">
      <p className="tnum min-w-0 flex-1 basis-28 truncate text-[14px] text-ink">
        {name}
        {totalPages ? ` · ${totalPages.toLocaleString()}쪽` : ''}
      </p>

      <div role="group" aria-label={`${label} 읽기 상태`} className="flex shrink-0 max-sm:w-full">
        {STATES.map((state) => {
          const active = readingState === state;
          return (
            <button
              key={state}
              type="button"
              onClick={() => void setReadingState(state)}
              aria-pressed={active}
              className={`relative -ml-px h-8 border px-3 text-[13px] transition-colors first:ml-0 first:rounded-l-control last:rounded-r-control focus-visible:z-20 max-sm:flex-1 coarse:h-11 coarse:text-[14px] ${
                !active
                  ? 'border-line text-ink-muted hover:bg-paper-sunken hover:text-ink'
                  : state === 'unread'
                    ? 'z-10 border-ink-faint font-medium text-ink'
                    : 'z-10 border-ink bg-ink font-medium text-paper'
              }`}
            >
              {READING_STATE_LABEL[state]}
            </button>
          );
        })}
      </div>

      <div className={`flex w-[236px] shrink-0 items-center max-sm:w-full ${readingState === 'unread' ? 'max-sm:hidden' : ''}`}>
        {isCompleted && (
          <div className="flex items-center gap-1 max-sm:w-full max-sm:justify-between">
            <StarRating rating={rating} onChange={handleRating} size="sm" label={`${label} 별점`} />
            <LikeButton liked={liked} onToggle={handleLiked} compact />
          </div>
        )}
        {isReading && (
          <PageForm key={currentPage ?? 'none'} label={label} volumeId={volume.id} workId={workId} editionSetId={editionSetId} initialPage={currentPage} totalPages={totalPages} />
        )}
      </div>
    </li>
  );
}

function PageForm({
  label, volumeId, workId, editionSetId, initialPage, totalPages,
}: {
  label: string;
  volumeId: string;
  workId: string;
  editionSetId: string;
  initialPage: number | null;
  totalPages?: number;
}) {
  const { getVolumeLog, upsertVolumeLog, updateReadingProgress } = useLogStore();
  const [value, setValue] = useState(initialPage?.toString() ?? '');
  const [saving, setSaving] = useState(false);
  const invalid = value !== '' && (Number.isNaN(Number(value)) || Number(value) < 0 || (!!totalPages && Number(value) > totalPages));

  async function save(e: FormEvent) {
    e.preventDefault();
    const page = parseInt(value, 10);
    if (isNaN(page) || page < 0 || invalid) return;
    setSaving(true);
    if (getVolumeLog(volumeId)) {
      await updateReadingProgress(volumeId, page);
    } else {
      await upsertVolumeLog({
        volumeId,
        editionSetId,
        workId,
        logType: 'volume',
        readingState: 'reading',
        currentPage: page,
        liked: false,
        rating: null,
      });
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} className="flex w-full flex-wrap items-center gap-2">
      <div className="field-shell flex h-8 min-w-0 flex-1 items-center gap-1 border-line px-2.5 text-[13px] coarse:h-11">
        <input
          id={`page-${volumeId}`}
          type="number"
          inputMode="numeric"
          min={0}
          max={totalPages}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={`${label} 지금 읽는 쪽`}
          aria-invalid={invalid}
          aria-describedby={invalid ? `page-${volumeId}-error` : undefined}
          placeholder="쪽"
          className="tnum h-full w-full min-w-0 bg-transparent text-ink outline-none placeholder:text-ink-faint coarse:text-[16px]"
        />
        <span className="tnum shrink-0 text-ink-muted">{totalPages ? `/ ${totalPages}쪽` : '쪽'}</span>
      </div>
      <button type="submit" disabled={saving || value === '' || invalid} className="btn btn-primary btn-sm">
        {saving ? '저장 중' : '저장'}
      </button>
      {invalid && (
        <span id={`page-${volumeId}-error`} role="alert" className="basis-full text-[12.5px] text-seal">
          {totalPages ? `0~${totalPages} 사이로 적어 주세요` : '0 이상으로 적어 주세요'}
        </span>
      )}
    </form>
  );
}
