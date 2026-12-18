import {
  BUILTIN_CHAT_REQUEST_BYTES, BuiltinChatSizeError,
  type AgentApiMessage, type AgentToolCall, type AgentToolDefinition,
} from '../ai';
import { inputError } from '../core/domain-error-base';
import {
  isJsonObject, MAX_AGENT_TOOL_CALLS_PER_ROUND, sanitizeToolCallExtraContent,
} from '../lib/ai-completion-tool-data';
import definitions from '../web/agent-tool-definitions.json';

// The Worker advertises only the tools implemented by the local web agent.
const tools: AgentToolDefinition[] = Object.entries(definitions.tools).map(([name, definition]) => ({
  type: 'function', function: { name, ...definition },
}));

function readCall(value: unknown, path: string): AgentToolCall {
  if (!isJsonObject(value) || value.type !== 'function' || typeof value.id !== 'string' ||
    !value.id.trim() || value.id.length > 256 || !isJsonObject(value.function)) {
    throw inputError('工具调用格式无效。', path);
  }
  const { name, arguments: args } = value.function;
  if (typeof name !== 'string' || !Object.hasOwn(definitions.tools, name)) {
    throw inputError('工具名称无效。', path);
  }
  if (typeof args !== 'string' || args.length > 256 * 1024) {
    throw inputError('工具参数格式或长度无效。', path);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(args); } catch { /* Report a validation error without exposing arguments. */ }
  if (!isJsonObject(parsed)) throw inputError('工具参数必须为 JSON 对象。', path);
  const extra = sanitizeToolCallExtraContent(value.extra_content);
  return {
    id: value.id, type: 'function', function: { name, arguments: args },
    ...(extra && { extra_content: extra }),
  };
}

export function prepareBuiltinAgent(messages: unknown[], prefix: string, useTools: boolean, keepReasoning = true) {
  const system = prefix.trim() ? [prefix.trim()] : [];
  const history: AgentApiMessage[] = [];
  const pending = new Map<string, string>();

  for (const [index, message] of messages.entries()) {
    const path = `messages[${index}]`;
    if (!isJsonObject(message)) throw inputError('对话消息格式无效。', path);
    const { role, content, tool_calls, tool_call_id, name, reasoning_content } = message;
    if (role === 'tool') {
      const expected = typeof tool_call_id === 'string' && pending.get(tool_call_id);
      if (!expected || (name !== undefined && name !== expected) || typeof content !== 'string') {
        throw inputError('工具结果与本轮调用不匹配。', path);
      }
      pending.delete(tool_call_id);
      history.push({ role, content, tool_call_id, ...(name !== undefined && { name: expected }) });
      continue;
    }
    if (pending.size) throw inputError('上轮工具调用缺少结果。', path);
    if (role === 'system' || role === 'user') {
      if (typeof content !== 'string' || !content.trim()) throw inputError('对话内容不能为空。', path);
      if (role === 'system') {
        if (history.length) throw inputError('系统消息只能放在对话开头。', path);
        system.push(content);
      } else {
        history.push({ role, content });
      }
      continue;
    }
    if (role !== 'assistant' || !history.length || (content !== null && typeof content !== 'string') ||
      (reasoning_content !== undefined && typeof reasoning_content !== 'string')) {
      throw inputError('对话消息的角色、顺序或内容无效。', path);
    }
    const assistant: Extract<AgentApiMessage, { role: 'assistant' }> = { role, content };
    if (keepReasoning && reasoning_content !== undefined) assistant.reasoning_content = reasoning_content;
    if (tool_calls !== undefined) {
      if (!Array.isArray(tool_calls) || !tool_calls.length || tool_calls.length > MAX_AGENT_TOOL_CALLS_PER_ROUND) {
        throw inputError('单轮工具调用数量无效。', path);
      }
      assistant.tool_calls = tool_calls.map((raw, i) => {
        const call = readCall(raw, `${path}.tool_calls[${i}]`);
        if (pending.has(call.id)) throw inputError('单轮工具调用标识重复。', path);
        pending.set(call.id, call.function.name);
        return call;
      });
    } else if (!content?.trim() && !reasoning_content?.trim()) {
      throw inputError('助手消息缺少内容或工具调用。', path);
    } else if (!keepReasoning && !content?.trim()) {
      continue;
    }
    history.push(assistant);
  }
  if (!history.length) throw inputError('对话缺少用户消息。', 'messages');
  if (pending.size) throw inputError('工具调用缺少结果。', 'messages');
  if (system.length) history.unshift({ role: 'system', content: system.join('\n\n') });

  // The final summary keeps prior tool results but must not trigger new calls.
  const request = { messages: history, ...(useTools && { tools, tool_choice: 'auto' as const }) };
  if (new TextEncoder().encode(JSON.stringify(request)).byteLength > BUILTIN_CHAT_REQUEST_BYTES) {
    throw new BuiltinChatSizeError('工具对话超出 1 MiB 限制，请缩短后重试。');
  }
  return request;
}
