import { apiFetch, phoneApp } from '@platform';
import type { StorageStatus } from '../../shared/financeStorage';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await apiFetch(`/api/storage${path}`, { cache: 'no-store', signal: AbortSignal.timeout(90_000),
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.error || 'Không kết nối được máy chủ. Thử lại sau.'), { code: data?.code });
  return data as T;
}
export const storageApi = {
  status: () => request<StorageStatus>(''),
  /** Opens unsent entries sealed in this browser. */
  deviceKey: () => request<{ key: string }>('/device-key').then((result) => result.key),
  /** The address of Google's own permission page. */
  authorize: (language: 'vi' | 'en') => request<{ url: string; attempt?: string }>('/google', { language, app: phoneApp }),
  /** How a request finished in the phone's browser ended; null while it is still open. */
  outcome: (attempt: string) => request<{ result: string | null }>(`/google/result?attempt=${encodeURIComponent(attempt)}`).then((answer) => answer.result),
  useApp: (replacement: { data?: unknown; empty?: true } = {}) => request<{ success: true }>('/app', replacement),
};
