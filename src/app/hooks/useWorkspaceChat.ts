import * as React from 'react';
import {
  fetchBuiltinAiStatus, isWebAiConfigured, isWebAiEnabled, readAiSetting, readBuiltinAiToken,
  subscribeWebAiConfig, watchFamilyAiDefault,
} from '../../web/web-ai';
import { useAgentChat } from './useAgentChat';
import type { useWorkspaceRouteState } from './useWorkspaceRouteState';
import type { useCasesStore } from './useCasesStore';

const readWebAiReady = () => isWebAiEnabled() && isWebAiConfigured();

export function useWorkspaceChat(
  route: Pick<ReturnType<typeof useWorkspaceRouteState>,
    'initialLocation' | 'activeRoute' | 'activeDomainHint'
  >,
  casesStore: Pick<ReturnType<typeof useCasesStore>,
    'personalCases'
  >,
) {
  const { initialLocation, activeRoute, activeDomainHint } = route;
  const { personalCases } = casesStore;

  const [webAiReady, setWebAiReady] = React.useState<boolean>(readWebAiReady);

  React.useEffect(() => {
    const syncWebAiReady = () => setWebAiReady(readWebAiReady());
    return subscribeWebAiConfig(syncWebAiReady);
  }, []);
  React.useEffect(() => {
    // Discovery for new visitors is separate from refreshing an existing
    // choice, which must work after a reload and after switching tabs.
    const stopDefault = watchFamilyAiDefault(signal => fetchBuiltinAiStatus(fetch, undefined, signal));
    let checkedToken: string | undefined;
    let pending: AbortController | undefined;
    const sync = () => {
      const token = readAiSetting('mode') === 'builtin' && readAiSetting('enabled') !== 'false' ? readBuiltinAiToken() : undefined;
      if (token === checkedToken) return;
      checkedToken = token;
      pending?.abort();
      if (token === undefined) return;
      pending = new AbortController();
      void fetchBuiltinAiStatus(fetch, token, pending.signal);
    };
    const online = () => { checkedToken = undefined; sync(); };
    const unsubscribe = subscribeWebAiConfig(sync);
    sync();
    window.addEventListener('online', online);
    return () => {
      pending?.abort();
      unsubscribe();
      stopDefault?.();
      window.removeEventListener('online', online);
    };
  }, []);
  const chat = useAgentChat({
    initialChatSessionId: initialLocation.chatSessionId,
    activeRoute,
    activeDomainHint,
    personalCases,
    onlineAiActive: false,
  });

  return { webAiReady, ...chat };
}
