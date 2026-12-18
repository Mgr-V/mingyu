import { BUILTIN_AI_SLOT_COUNT, type BuiltinAiProfile } from '../ai';
import { resolveBuiltinChatUrl, resolveBuiltinModels, type BuiltinAiEnvironment } from './builtin-ai-policy';
import { reasoningPolicy } from './builtin-ai-effort';

interface Provider {
  profile: BuiltinAiProfile;
  url: string;
  key: string;
  models: string[];
}

// Only expose profile. Credentials and the endpoint always come from the same
// server-side slot, never from request fields or a neighbouring provider.
export function builtinProviders(env: BuiltinAiEnvironment, primaryUrl: string): Provider[] {
  const providers: Provider[] = [];
  for (let i = 1; i <= BUILTIN_AI_SLOT_COUNT; i++) {
    const primary = i === 1;
    const key = (primary ? env.AI_API_KEY : env[`AI_API_KEY_${i}`])?.trim();
    if (!key) continue;
    const model = primary ? env.AI_MODEL : env[`AI_MODEL_${i}`];
    let url = primaryUrl;
    if (!primary) {
      const base = env[`AI_BASE_URL_${i}`]?.trim();
      // Do not apply the legacy DeepSeek defaults to partially configured slots.
      if (!base || !model?.trim() || /\s/.test(key)) continue;
      try {
        url = resolveBuiltinChatUrl(base, false);
        if (!url.startsWith('https://')) continue;
      } catch { continue; }
    }
    const name = (primary ? env.AI_NAME : env[`AI_NAME_${i}`])?.trim();
    const tools = (primary ? env.AI_TOOLS : env[`AI_TOOLS_${i}`])?.trim().toLowerCase() === 'true';
    const models = resolveBuiltinModels({
      AI_MODEL: model,
      AI_FALLBACK_MODEL: primary ? env.AI_FALLBACK_MODEL : env[`AI_FALLBACK_MODEL_${i}`],
    });
    const efforts = reasoningPolicy(models[0])?.efforts;
    providers.push({
      profile: { id: String(i), name: name || models[0], model: models[0], tools, ...(efforts && { efforts }) },
      url, key, models,
    });
  }
  return providers;
}
