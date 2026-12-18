import { toast } from '../components/ui/toast';
import { lock, logoutKey } from './session';

export async function logoutFamily() {
  try {
    const response = await fetch('/_family/logout', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (response.status !== 204) throw new Error();
  } catch {
    toast.error('退出未完成，请联网后重试。');
    return;
  }
  try { localStorage.setItem(logoutKey, String(Date.now())); } catch { /* Storage blocked. */ }
  lock();
}
