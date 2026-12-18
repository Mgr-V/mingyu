import { mountWorkspaceReactApp } from './app/mount';
import { triggerSafeChunkReload } from './app/components/WorkspaceSkeleton';
import { initPwaLifecycle } from './lib/pwa';
import { initScrollFadeFallback } from './lib/scroll-fade-fallback';

const isProd = Boolean((import.meta as ImportMeta & { env?: { PROD?: boolean } }).env?.PROD);

if (typeof __MINGYU_FAMILY_MODE__ !== 'undefined' && __MINGYU_FAMILY_MODE__) {
  // Initial navigation has already been authenticated by the Worker.
  void import('./family/session').then(({ watchFamilySession }) => watchFamilySession())
    .catch(() => { /* An offline shell can open before optional chunks finish caching. */ });
}
initPwaLifecycle({ isProd });
initScrollFadeFallback();

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (triggerSafeChunkReload()) {
      event.preventDefault();
    }
  });
}

mountWorkspaceReactApp();
