import { EFFORTS_BY_API, isBuiltinEffortApi, type BuiltinAiEffort, type BuiltinEffortApi } from '../ai';
import { inputError } from '../core/domain-error-base';
import { builtinModelKey, isDeepSeekEffortModel } from '../lib/builtin-model';

type Level = Exclude<BuiltinAiEffort, 'default'>;
interface ReasoningPolicy {
  api: BuiltinEffortApi;
  efforts: readonly Level[];
}

// Match the actual model ID, never the editable display name. Gateways can
// prepend a provider path, and OpenAI snapshots have a dated suffix.
export function reasoningPolicy(model: string): ReasoningPolicy | undefined {
  const id = builtinModelKey(model);
  if (isDeepSeekEffortModel(id)) {
    return { api: 'deepseek', efforts: EFFORTS_BY_API.deepseek };
  }
  if (/^gpt-?5(?:-?(?:mini|nano))?$/.test(id)) {
    return { api: 'gpt', efforts: ['minimal', 'low', 'medium', 'high'] };
  }
  if (/^gpt-?5[.-]1$/.test(id)) return { api: 'gpt', efforts: ['none', 'low', 'medium', 'high'] };
  if (/^gpt-?5[.-](?:2|4(?:-?(?:mini|nano))?|5)$/.test(id)) {
    return { api: 'gpt', efforts: ['none', 'low', 'medium', 'high', 'xhigh'] };
  }
  if (/^gpt-?6(?:[.-][123])?-?astra$/.test(id)) {
    return { api: 'gpt', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] };
  }
  if (/^gpt-?6(?:[.-]1)?-?(?:luna|terra)$/.test(id)) {
    return { api: 'gpt', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] };
  }
}

export function selectedReasoning(model: string, requested: unknown, api: unknown) {
  let policy = reasoningPolicy(model);
  const useDefault = requested === undefined || requested === 'default';
  if (api !== undefined) {
    // A manual format only describes an explicit effort for an unknown alias.
    if (policy || useDefault || !isBuiltinEffortApi(api)) {
      throw inputError('思考参数格式无效，请刷新后重新选择。', 'effortApi');
    }
    policy = { api, efforts: EFFORTS_BY_API[api] };
  }
  if (useDefault) return { policy, effort: undefined };
  const effort = policy?.efforts.find(value => value === requested);
  if (!effort) throw inputError('当前模型不支持此思考强度，请刷新后重新选择。', 'effort');
  return { policy, effort };
}

// Fallback models have their own protocol and limits. Never translate a level
// to a stronger, potentially more expensive setting on another model.
export function completionOptions(
  primary: ReasoningPolicy | undefined, candidate: ReasoningPolicy | undefined,
  requested: Level | undefined, limit: number, temperature?: number,
) {
  const level = requested && candidate?.api === primary?.api && candidate?.efforts.includes(requested)
    ? requested : undefined;
  if (candidate?.api === 'gpt') {
    return {
      max_completion_tokens: limit,
      ...(level && { reasoning_effort: level }),
      ...(temperature !== undefined && level === 'none' && { temperature }),
    };
  }
  return {
    max_tokens: limit,
    ...(temperature !== undefined && { temperature }),
    ...(level === 'none' ? { thinking: { type: 'disabled' } }
      : level && { thinking: { type: 'enabled' }, reasoning_effort: level }),
  };
}
