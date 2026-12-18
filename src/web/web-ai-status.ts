import { BUILTIN_AI_BASE_URL, BUILTIN_EFFORTS, builtinAiTokenHeaders, isBuiltinProfileId, type AiConfig } from '../ai';
import { optionalString } from './browser-storage';
import {
  getActiveBuiltinAiProfile, readBuiltinAiProfiles, readBuiltinAiToken,
  updateBuiltinAiProfiles, type BuiltinAiProfile,
} from './web-ai-core';

export interface BuiltinAiStatus {
  builtinEnabled: boolean;
  model?: string;
  profiles?: readonly BuiltinAiProfile[];
  tokenRequired?: boolean;
  reason?: string;
}

let cachedBuiltinAiModel: string | undefined;
let nextRequest = 0;
let lastApplied = 0;

export function getCachedBuiltinAiModel(): string | undefined {
  return readBuiltinAiProfiles().length ? getActiveBuiltinAiProfile()?.model : cachedBuiltinAiModel;
}

export function clearCachedBuiltinAiModel(): void {
  lastApplied = ++nextRequest;
  cachedBuiltinAiModel = undefined;
  updateBuiltinAiProfiles([]);
}

export function formatWebAiModelLabel(
  config: Pick<AiConfig, 'baseUrl' | 'model'>,
  builtinModel?: string,
): string {
  const raw = config.model.trim();
  if (config.baseUrl.trim() === BUILTIN_AI_BASE_URL || raw === 'builtin') {
    return builtinModel?.trim() || getCachedBuiltinAiModel() || '站内模型';
  }
  return raw || 'AI 解读';
}

export async function fetchBuiltinAiStatus(
  fetcher: typeof fetch = fetch,
  token = readBuiltinAiToken(),
  signal?: AbortSignal,
): Promise<BuiltinAiStatus> {
  const sequence = ++nextRequest;
  try {
    const res = await fetcher('/api/ai/status', {
      cache: 'no-store', credentials: 'same-origin', redirect: 'error', headers: builtinAiTokenHeaders(token), signal,
    });
    if (!res.ok && res.status !== 401) return { builtinEnabled: false };
    const data = (await res.json()) as {
      builtinEnabled?: unknown; available?: unknown; model?: unknown; tokenRequired?: unknown; reason?: unknown; profiles?: unknown;
    };
    const model = optionalString(data.model)?.trim();
    const available = res.ok && (data.available ?? data.builtinEnabled) === true;
    const profiles: BuiltinAiProfile[] = [];
    if (available && Array.isArray(data.profiles)) {
      for (const item of data.profiles) {
        const id: unknown = item?.id;
        const model = optionalString(item?.model)?.trim();
        if (!isBuiltinProfileId(id) || !model || profiles.some(p => p.id === id)) continue;
        const efforts = BUILTIN_EFFORTS.filter(level => Array.isArray(item.efforts) && item.efforts.includes(level));
        profiles.push({
          id, name: optionalString(item.name)?.trim() || model, model, tools: item.tools === true,
          ...(efforts.length && { efforts }),
        });
      }
    }
    if (!signal?.aborted && sequence > lastApplied && token === readBuiltinAiToken()) {
      lastApplied = sequence;
      cachedBuiltinAiModel = available && model ? model : undefined;
      updateBuiltinAiProfiles(profiles);
    }
    return {
      builtinEnabled: available,
      ...(available && model && { model }),
      ...(profiles.length && { profiles }),
      ...(data.tokenRequired === true ? { tokenRequired: true } : {}),
      ...(typeof data.reason === 'string' ? { reason: data.reason } : {}),
    };
  } catch {
    return { builtinEnabled: false };
  }
}
