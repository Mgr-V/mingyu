// Only the expiry is read by the UI. The signed credential stays in the HttpOnly cookie.
export const logoutKey = 'mingyu-family-logout';
let locked = false;

export function lock() {
  if (locked) return;
  locked = true;
  document.documentElement.hidden = true;
  location.replace('/_family/login');
}

export function watchFamilySession() {
  let deadline = 0;
  let timer: number | undefined;
  let checking = false;
  const check = async () => {
    if (locked || checking) return;
    checking = true;
    try {
      const response = await fetch('/_family/session', {
        cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401 || response.status === 503) return lock();
      if (!response.ok) return;
      const { expiresAt } = await response.json();
      if (!Number.isSafeInteger(expiresAt)) return;
      deadline = expiresAt;
      window.clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) return lock();
      // A 30-day session exceeds the maximum delay supported by setTimeout.
      timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
    } catch {
      // The service worker can still open a previously authenticated offline shell.
      if (deadline && Date.now() >= deadline) lock();
    } finally {
      checking = false;
    }
  };
  window.addEventListener('storage', e => { if (e.key === logoutKey) lock(); });
  window.addEventListener('pageshow', e => { if (e.persisted) void check(); });
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
  void check();
}
