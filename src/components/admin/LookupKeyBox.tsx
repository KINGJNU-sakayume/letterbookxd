import { useEffect, useState } from 'react';
import { getLookupKey, NLK_KEY_GUIDE_URL, setLookupKey } from '../../services/bookLookup';
import { toast } from '../../store/toastStore';

/** 국립중앙도서관 인증키 입력 (이 브라우저에만). 판본 추가 화면과 같은 문구. */
export function LookupKeyBox({ onChange }: { onChange?: (key: string | null) => void }) {
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    getLookupKey().then((k) => { setKey(k); onChange?.(k); }).catch(() => setKey(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(next: string | null) {
    await setLookupKey(next);
    const saved = await getLookupKey();
    setKey(saved);
    onChange?.(saved);
    setDraft('');
    setEditing(false);
    if (saved) toast('인증키를 이 브라우저에 저장했습니다.');
  }

  if (key === undefined) return null;
  if (key && !editing) {
    return (
      <p className="flex flex-wrap gap-3 text-[12.5px] text-ink-muted">
        국립중앙도서관 인증키 저장됨 (이 브라우저)
        <button type="button" onClick={() => setEditing(true)} className="underline underline-offset-2 hover:text-ink">키 바꾸기</button>
        <button type="button" onClick={() => void save(null)} className="underline underline-offset-2 hover:text-ink">키 지우기</button>
      </p>
    );
  }
  return (
    <div className="rounded-control border border-line bg-paper-sunken px-4 py-3">
      <label htmlFor="nlk-key-biblio" className="field-label">국립중앙도서관 인증키</label>
      <p className="mb-2 text-[12.5px] leading-relaxed text-ink-muted">
        자동 채우기는 국립중앙도서관 ISBN 서지정보 API를 씁니다.{' '}
        <a href={NLK_KEY_GUIDE_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2">인증키 신청</a> 후
        붙여 넣으세요. 키는 이 브라우저에만 저장되고 백업·카탈로그·Life Hub에는 들어가지 않습니다.
      </p>
      <div className="flex gap-2">
        <input
          id="nlk-key-biblio"
          type="password"
          autoComplete="off"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void save(draft))}
          placeholder="cert_key"
          className="field flex-1"
        />
        <button type="button" disabled={!draft.trim()} onClick={() => void save(draft)} className="btn btn-secondary h-auto px-4">저장</button>
        {key && <button type="button" onClick={() => setEditing(false)} className="btn btn-ghost h-auto px-3">취소</button>}
      </div>
    </div>
  );
}
