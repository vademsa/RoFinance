import { apiFetch } from '@platform';
import type { BankNoticeConnection, PendingBankNotice } from '../../shared/bankNotice';

async function request<T>(path: string, method = 'GET'): Promise<T> {
  const response = await apiFetch(`/api/bank-notices${path}`, { method, cache: 'no-store', signal: AbortSignal.timeout(15000),
    ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body: '{}' }) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error('BANK_NOTICE_UNAVAILABLE');
  return data as T;
}

export const bankNoticeApi = {
  pending: () => request<{ notices: PendingBankNotice[] }>('').then((data) => {
    if (!Array.isArray(data.notices)) throw new Error('BANK_NOTICE_UNAVAILABLE');
    return data.notices;
  }),
  dismiss: (id: string) => request(`/${encodeURIComponent(id)}/dismiss`, 'POST'),
  connection: () => request<BankNoticeConnection>('/connection'),
  connect: () => request<BankNoticeConnection>('/connection', 'POST'),
  disconnect: () => request<BankNoticeConnection>('/connection', 'DELETE'),
};
