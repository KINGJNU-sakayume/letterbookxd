import { useLogStore } from '../store/logStore';
import type { CatalogEdition, CatalogWork } from '../store/catalogStore';
import { ensureWorkLoaded } from '../services/bookCache';
import { createEditionSetRef, createVolumeRef } from '../domain/books/identity';
import { dayToIso } from './resolve';
import { browserDeps, rememberReceipt } from './remote';

export interface RecordForm { state: 'reading' | 'completed'; page: number | null; rating: number | null; liked: boolean; date: string | null }

export const pageLimit = (edition: CatalogEdition | null) => {
  const total = edition?.page_count;
  return total && total > 0 ? Math.min(total, 20000) : 20000;
};

/**
 * Records one approved proposal on a volume through the log store (the same completion cascade as the UI) and
 * keeps the receipt for Life Hub. Used by the review dialog and by auto-apply of Claude-card approvals.
 * Never issue a receipt for invalid progress or an unsuccessful transaction.
 */
export async function recordProposal(key: string, work: CatalogWork, publisher: string, edition: CatalogEdition, form: RecordForm): Promise<boolean> {
  if (form.state === 'reading' && form.page !== null &&
    (!Number.isInteger(form.page) || form.page < 1 || form.page > pageLimit(edition))) return false;
  if (!await ensureWorkLoaded(work.id)) return false;
  const volumeId = createVolumeRef(edition.id);
  const editionSetId = createEditionSetRef(work.id, publisher);
  const store = useLogStore.getState();
  const before = store.getVolumeLog(volumeId);
  const completedAt = form.state === 'completed' && form.date ? dayToIso(form.date) : undefined;
  const currentPage = form.state === 'reading' ? form.page ?? before?.currentPage ?? null : before?.currentPage ?? null;
  const committed = await store.upsertVolumeLog({
    volumeId, editionSetId, workId: work.id, logType: 'volume',
    readingState: form.state, currentPage,
    liked: form.state === 'completed' ? form.liked || (before?.liked ?? false) : before?.liked ?? false,
    rating: form.state === 'completed' ? form.rating ?? before?.rating ?? null : before?.rating ?? null,
  }, completedAt);
  if (!committed) return false;
  const saved = useLogStore.getState().getVolumeLog(volumeId);
  if (!saved || saved.readingState !== form.state || saved.currentPage !== currentPage) return false;
  rememberReceipt(key, saved.id, browserDeps());
  return true;
}
