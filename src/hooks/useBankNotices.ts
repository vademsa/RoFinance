import { useCallback, useEffect, useRef, useState } from 'react';
import type { PendingBankNotice } from '../../shared/bankNotice';
import { bankNoticeApi } from '../lib/bankNoticeApi';

const POLL_MS = 60_000;

/** Entries waiting for review. A failed background check keeps the last list. */
export function useBankNotices(ownerId: string | null) {
  const [notices, setNotices] = useState<PendingBankNotice[]>([]);
  const owner = useRef(ownerId);
  owner.current = ownerId;
  const refresh = useCallback(async () => {
    if (!ownerId) return;
    const next = await bankNoticeApi.pending().catch(() => null);
    if (next && owner.current === ownerId) setNotices(next);
  }, [ownerId]);
  useEffect(() => {
    setNotices([]);
    if (!ownerId) return;
    void refresh();
    const whenVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const timer = window.setInterval(whenVisible, POLL_MS);
    document.addEventListener('visibilitychange', whenVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', whenVisible); };
  }, [ownerId, refresh]);
  const dismiss = useCallback(async (id: string) => {
    await bankNoticeApi.dismiss(id);
    setNotices((current) => current.filter((notice) => notice.id !== id));
  }, []);
  return { notices, refresh, dismiss };
}
