// 로컬 기록이 바뀌었음을 동기화 컨트롤러에 알리는 작은 신호 (logStore ↔ 컨트롤러 순환 의존을 피한다).
const listeners = new Set<() => void>();

export function onLogsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function notifyLogsChanged(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* 동기화 신호 실패가 기록 저장을 막지 않는다 */ }
  }
}

// 카탈로그 추가분이 이 기기에서 바뀌었음(관리 화면 편집, 책 등록, 백업 불러오기)을 알린다.
// 동기화가 서버 문서를 반영한 것은 알리지 않는다(다시 올릴 것이 없으므로).
const additionListeners = new Set<(opts: { immediate: boolean }) => void>();

export function onAdditionsChanged(fn: (opts: { immediate: boolean }) => void): () => void {
  additionListeners.add(fn);
  return () => { additionListeners.delete(fn); };
}

/** @param immediate 책 등록처럼 디바운스 없이 바로 올릴 때 */
export function notifyAdditionsChanged(immediate = false): void {
  for (const fn of additionListeners) {
    try { fn({ immediate }); } catch { /* 동기화 신호 실패가 저장을 막지 않는다 */ }
  }
}
