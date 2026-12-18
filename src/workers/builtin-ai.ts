import { BUILTIN_CHAT_MAX_RAW_MESSAGES, BUILTIN_CHAT_REQUEST_BYTES, BuiltinChatSizeError, extendedReasoning, fitBuiltinChatMessages, type AiMessage } from '../ai';
import { DomainError } from '../core/domain-error-base';
import { readStreamWithLimit } from '../lib/limited-stream';
import {
  builtinAiAvailability,
  builtinMaxTokens,
  builtinTemperature,
  hasValidJsonCompletion,
  isBuiltinAiConfigured,
  mergeLeadingSystemMessages,
  parseHttpOrigin,
  resolveBuiltinStreamMode,
  type BuiltinAiEnvironment,
} from './builtin-ai-policy';
import { MAX_AI_STREAM_BYTES, proxyEventStream } from './builtin-ai-stream';
import { builtinProviders } from './builtin-ai-profiles';
import { prepareBuiltinAgent } from './builtin-ai-agent';
import { completionOptions, reasoningPolicy, selectedReasoning } from './builtin-ai-effort';

export { isBuiltinAiConfigured, parseHttpOrigin, type BuiltinAiEnvironment };

const TOTAL_AI_DEADLINE_MS = 90_000;
const PRIMARY_ATTEMPT_TIMEOUT_MS = 40_000;
const PRIMARY_NONSTREAM_TIMEOUT_MS = 28_000;

function prepareReading(raw: unknown[], prefix: string) {
  const messages = raw.filter((m): m is AiMessage => {
    if (!m || typeof m !== 'object' || !('role' in m) || !('content' in m)) return false;
    return (m.role === 'system' || m.role === 'user' || m.role === 'assistant')
      && typeof m.content === 'string' && !!m.content.trim();
  }).map(({ role, content }) => ({ role, content }));
  if (!messages.length) throw new DomainError('INPUT_VALIDATION_ERROR', '对话消息不能为空。');
  if (prefix) messages.unshift({ role: 'system', content: prefix });
  return { messages: fitBuiltinChatMessages(mergeLeadingSystemMessages(messages), BUILTIN_CHAT_REQUEST_BYTES) };
}

export async function handleBuiltinAi(
  request: Request,
  env: BuiltinAiEnvironment,
  tokenValidated: boolean,
  statusOnly: boolean,
  { json, error: respondError, readBody }: {
    json: (data: unknown, status: number, headers?: HeadersInit) => Response;
    error: (error: unknown) => Response;
    readBody: (request: Request) => Promise<unknown>;
  },
): Promise<Response> {
  const { configured, error, upstreamUrl } = builtinAiAvailability(request, env, tokenValidated);
  const providers = upstreamUrl ? builtinProviders(env, upstreamUrl) : [];
  if (statusOnly) {
    const fallbackModel = providers[0]?.models[1];
    return json({
      builtinEnabled: configured,
      configured,
      available: !error,
      ...(configured && tokenValidated ? { tokenRequired: true } : {}),
      ...(error ? { reason: error.message } : {}),
      ...(configured && env.AI_MODEL?.trim() ? { model: env.AI_MODEL.trim() } : {}),
      ...(providers.length ? { profiles: providers.map(p => p.profile) } : {}),
      ...(fallbackModel ? { fallbackModel } : {}),
    }, 200, { vary: 'Origin, Sec-Fetch-Site' });
  }
  if (error) return respondError(error);
  try {
    const body = (await readBody(request)) as {
      messages?: unknown; max_tokens?: unknown; profileId?: unknown; agent?: unknown; enableTools?: unknown;
      effort?: unknown; effortApi?: unknown;
    };
    const rawMessages = body?.messages;
    if (!Array.isArray(rawMessages)) {
      throw new DomainError('INPUT_VALIDATION_ERROR', '对话消息不能为空。');
    }
    if (rawMessages.length > BUILTIN_CHAT_MAX_RAW_MESSAGES) {
      throw new BuiltinChatSizeError(`内置 AI 单次请求最多接收 ${BUILTIN_CHAT_MAX_RAW_MESSAGES} 条对话消息。`);
    }
    const profileId = body.profileId === undefined ? '1' : body.profileId;
    const provider = providers.find(p => p.profile.id === profileId);
    if (!provider) {
      throw new DomainError('INPUT_VALIDATION_ERROR', '内置 AI 方案不可用，请刷新后重新选择。', { path: 'profileId' });
    }
    const agent = body.agent === true;
    if (agent && !provider.profile.tools) throw new DomainError('FORBIDDEN', '此方案未开启工具对话。');
    const { policy, effort } = selectedReasoning(provider.profile.model, body.effort, body.effortApi);
    const prefix = env.AI_SYSTEM_PROMPT?.trim() ?? '';
    const outbound = agent
      ? prepareBuiltinAgent(rawMessages, prefix, body.enableTools === true, effort !== 'none' && policy?.api !== 'gpt')
      : prepareReading(rawMessages, prefix);
    const maxTokens = builtinMaxTokens(body.max_tokens, env.AI_MAX_TOKENS);
    // Tool conversations carry model-specific signatures and must stay on one model.
    const candidates = agent ? [provider.profile.model] : provider.models;
    const streamMode = agent ? 'stream' : resolveBuiltinStreamMode(env.AI_STREAM_MODE);
    // Validate AI_TEMPERATURE up front so invalid configuration returns 500 immediately.
    builtinTemperature(env.AI_TEMPERATURE, candidates[0]);

    // More time for explicitly selected deep reasoning, without raising the token cap.
    const multiplier = extendedReasoning(effort) ? 2 : 1;
    const deadlineAt = Date.now() + TOTAL_AI_DEADLINE_MS * multiplier;
    const deadline = AbortSignal.timeout(TOTAL_AI_DEADLINE_MS * multiplier);
    const overallSignal = AbortSignal.any([request.signal, deadline]);
    let lastError: DomainError | undefined;

    for (let index = 0; index < candidates.length; index++) {
      if (request.signal.aborted) {
        return respondError(new DomainError('UPSTREAM_ERROR', '内置 AI 上游连接失败。'));
      }
      const remainingMs = deadlineAt - Date.now();
      if (deadline.aborted || remainingMs <= 0) break;

      const candidateModel = candidates[index];
      const candidatePolicy = index === 0 ? policy : reasoningPolicy(candidateModel);
      const hasNext = index < candidates.length - 1;
      const useStream = streamMode === 'stream' || (streamMode === 'fallback-stream' && !hasNext);
      const attemptTimeoutMs = (useStream ? PRIMARY_ATTEMPT_TIMEOUT_MS : PRIMARY_NONSTREAM_TIMEOUT_MS) * multiplier;
      const attemptController = hasNext ? new AbortController() : undefined;
      const attemptTimer = attemptController
        ? setTimeout(
            () => attemptController.abort(new DOMException('attempt timed out', 'TimeoutError')),
            Math.min(remainingMs, attemptTimeoutMs),
          )
        : undefined;
      const attemptSignal = attemptController
        ? AbortSignal.any([overallSignal, attemptController.signal])
        : overallSignal;
      const temperature = builtinTemperature(env.AI_TEMPERATURE, candidateModel);

      try {
        let upstream: Response;
        try {
          upstream = await fetch(provider.url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${provider.key}`,
            },
            body: JSON.stringify({
              model: candidateModel,
              ...outbound,
              stream: useStream,
              ...completionOptions(policy, candidatePolicy, effort, maxTokens, temperature),
            }),
            redirect: 'manual',
            signal: attemptSignal,
          });
          if (useStream && attemptTimer !== undefined) {
            // Clear the pre-header attempt timer once fetch settles so healthy SSE streams are not killed mid-stream.
            clearTimeout(attemptTimer);
          }
          const contentType = upstream.headers.get('content-type');
          const mime = contentType?.split(';')[0].trim().toLowerCase();
          if (useStream) {
            if (upstream.ok && upstream.body && mime === 'text/event-stream') {
              return new Response(proxyEventStream(upstream.body, overallSignal), { headers: { 'content-type': contentType! } });
            }
            void upstream.body?.cancel().catch(() => undefined);
            lastError = new DomainError('UPSTREAM_ERROR', '内置 AI 上游未返回有效的 SSE 流。');
          } else {
            if (upstream.ok && upstream.body && mime?.includes('json')) {
              const bytes = await readStreamWithLimit(
                upstream.body,
                MAX_AI_STREAM_BYTES,
                () => new DomainError('UPSTREAM_ERROR', '内置 AI 上游响应超过 2 MiB 限制。'),
                attemptSignal,
              );
              let parsed: unknown;
              try {
                parsed = JSON.parse(new TextDecoder().decode(bytes));
              } catch {
                parsed = undefined;
              }
              if (hasValidJsonCompletion(parsed)) {
                return json(parsed, 200);
              }
            } else {
              void upstream.body?.cancel().catch(() => undefined);
            }
            lastError = new DomainError('UPSTREAM_ERROR', '内置 AI 上游未返回有效的完成响应。');
          }
        } finally {
          if (attemptTimer !== undefined) clearTimeout(attemptTimer);
        }
        if (!hasNext || request.signal.aborted || deadline.aborted || upstream.status === 401 || upstream.status === 403) {
          return respondError(lastError);
        }
      } catch {
        if (request.signal.aborted) {
          return respondError(new DomainError('UPSTREAM_ERROR', '内置 AI 上游连接失败。'));
        }
        if (deadline.aborted) {
          return respondError(new DomainError('UPSTREAM_TIMEOUT', '内置 AI 上游请求超时。'));
        }
        lastError = attemptController?.signal.aborted
          ? new DomainError('UPSTREAM_TIMEOUT', '内置 AI 上游请求超时。')
          : new DomainError('UPSTREAM_ERROR', '内置 AI 上游连接失败。');
        if (!hasNext) {
          return respondError(lastError);
        }
      }
    }

    return respondError(
      deadline.aborted
        ? new DomainError('UPSTREAM_TIMEOUT', '内置 AI 上游请求超时。')
        : lastError ?? new DomainError('UPSTREAM_TIMEOUT', '内置 AI 上游请求超时。'),
    );
  } catch (error) {
    return respondError(error);
  }
}
