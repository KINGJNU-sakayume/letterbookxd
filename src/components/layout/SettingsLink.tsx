import { Link } from 'react-router-dom';
import { Settings } from 'lucide-react';
import { useLifeHubAttention } from '../../lifehub/hubStore';

/** 상단 오른쪽의 설정 아이콘. Life Hub가 상태 C(확인 필요)이면 오른쪽 위에 점을 찍는다. */
export function SettingsLink({ current = false }: { current?: boolean }) {
  const attention = useLifeHubAttention();
  return (
    <Link
      to="/settings"
      aria-label={`설정 · 백업${attention ? ' (확인 필요)' : ''}`}
      aria-current={current ? 'page' : undefined}
      title="설정 · 백업"
      className={`btn-icon relative ${current ? 'bg-paper-deep text-ink' : 'text-ink-soft'}`}
    >
      <Settings size={17} strokeWidth={1.75} aria-hidden />
      {attention && <span aria-hidden data-attention-dot className="absolute right-1 top-1 h-2 w-2 rounded-full bg-seal ring-2 ring-paper" />}
    </Link>
  );
}
