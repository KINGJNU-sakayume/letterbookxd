import { useState } from 'react';
import { Link } from 'react-router-dom';
import { discardCatalogEdits } from '../../services/catalogSource';
import { useCatalogStatus } from '../../hooks/useCatalogStatus';
import { useConfirm } from '../ui/confirm';
import { toast } from '../../store/toastStore';
import { useCatalogStore } from '../../store/catalogStore';
import { exportCatalogFile, formatDateTime } from './catalogFormat';

/** 편집본 상태와 내보내기·버리기. 관리 제목 줄과 설정의 카탈로그 카드에 놓인다. */
export function CatalogEditActions() {
  const { status } = useCatalogStatus();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);

  async function handleExport() {
    try {
      await exportCatalogFile();
      const needed = status?.additions.biblioNeeded ?? 0;
      toast(`catalog.json을 내려받았습니다. src/data/catalog.json에 덮어써 커밋하세요.${needed ? ` 서지 보강이 필요한 판본 ${needed}개가 함께 나갑니다.` : ''}`);
    } catch (err) {
      console.error(err);
      toast('카탈로그를 내보내지 못했습니다.', 'error');
    }
  }

  async function handleDiscard() {
    const ok = await confirm({
      title: '이 기기의 카탈로그 편집본을 버릴까요?',
      description: '내보내지 않은 수정은 사라지고 배포된 catalog.json으로 돌아갑니다. 읽기 기록과 등록한 책(추가분)은 그대로입니다.',
      confirmLabel: '편집본 버리기',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await discardCatalogEdits();
      void useCatalogStore.getState().reload();
      toast('편집본을 버렸습니다.');
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="mr-1.5 flex items-center gap-2 text-[13px] text-ink-soft">
        <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${status.edited ? 'bg-ink' : 'bg-line-strong'}`} />
        {status.edited ? `편집본 사용 중${status.updatedAt ? ` · ${formatDateTime(status.updatedAt)}` : ''}` : '기본 카탈로그 · 편집본 없음'}
      </p>
      <button type="button" onClick={() => void handleExport()} className="btn btn-secondary btn-sm">JSON 내보내기</button>
      {status.edited && (
        <button type="button" disabled={busy} onClick={() => void handleDiscard()} className="btn btn-secondary btn-sm">편집본 버리기</button>
      )}
    </div>
  );
}

/** 편집본·추가분에 대해 알아야 할 것이 있을 때만 나오는 안내 */
export function CatalogNotes({ className = '' }: { className?: string }) {
  const { status } = useCatalogStatus();
  if (!status) return null;
  const { additions, edited, stale } = status;
  const hasAdditions = additions.works + additions.editions > 0;
  if (!edited && !stale && !hasAdditions) return null;
  return (
    <div className={`space-y-1 text-[13px] text-ink-muted ${className}`}>
      {stale && (
        <p role="alert" className="text-seal">
          편집을 시작한 뒤 배포된 catalog.json이 바뀌었습니다. 이 편집본은 예전 카탈로그를 바탕으로 하므로, 내보내기 전에 바뀐 내용을 확인해 주세요.
        </p>
      )}
      {edited && <p>수정은 이 기기에만 있습니다. 내보낸 catalog.json을 src/data/catalog.json에 커밋해 배포하면 다른 기기에도 반영됩니다.</p>}
      {hasAdditions && (
        <p className="tnum">
          등록한 책(추가분) · 작품 {additions.works} · 판본 {additions.editions}
          {additions.biblioNeeded > 0 && (
            <> · <Link to="/admin?tab=biblio" className="text-ink underline decoration-line-strong underline-offset-4">서지 보강 필요 {additions.biblioNeeded}</Link></>
          )}
          . 편집본과 따로 저장되고, 내보내기에는 함께 들어갑니다.
        </p>
      )}
    </div>
  );
}
