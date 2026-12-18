import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUILTIN_CHAT_REQUEST_BYTES, MAX_AGENT_TOOL_CALLS_PER_ROUND } from '../../src/ai';
import { DomainError } from '../../src/core/domain-error-base';
import definitions from '../../src/web/agent-tool-definitions.json';
import { prepareBuiltinAgent } from '../../src/workers/builtin-ai-agent';

const user = { role: 'user', content: '查询当前时间和历法' };
const call = {
  id: 't1', type: 'function', function: { name: 'get_current_time', arguments: '{}' },
  extra_content: { google: { thought_signature: 'signature' } },
};
const assistant = { role: 'assistant', content: null, reasoning_content: '查询时间', tool_calls: [call] };
const reply = { role: 'tool', tool_call_id: 't1', name: 'get_current_time', content: '{"hour":10}' };
const invalid = (error: unknown) => error instanceof DomainError && error.code === 'INPUT_VALIDATION_ERROR';

test('合并前置系统提示，保留并行工具、签名和推理内容，工具定义只来自站内目录', () => {
  const other = { id: 't2', type: 'function', function: { name: 'list_methods', arguments: '{"category":"mingli"}' } };
  const parallel = { ...assistant, tool_calls: [call, other] };
  const unnamed = { role: 'tool', tool_call_id: 't2', content: '[]' };
  const messages = [
    { role: 'system', content: '本地规则' }, { role: 'system', content: '本地时间' },
    { ...user, tools: ['other'], model: 'ignored' },
    { ...parallel, metadata: 'ignored', tool_calls: [{ ...call, url: 'ignored' }, other] },
    unnamed, reply,
  ];
  const result = prepareBuiltinAgent(messages, '站点规则', true);
  assert.deepEqual(result.messages, [
    { role: 'system', content: '站点规则\n\n本地规则\n\n本地时间' }, user, parallel, unnamed, reply,
  ]);
  assert.equal(result.tool_choice, 'auto');
  assert.deepEqual(result.tools, Object.entries(definitions.tools).map(([name, definition]) => ({
    type: 'function', function: { name, ...definition },
  })));
});

test('最终总结无需新工具，保留超过 32 条的历史及每一轮完整工具组', () => {
  const messages = [
    ...Array.from({ length: 12 }, () => [user, assistant, reply]).flat(),
    { role: 'assistant', content: '好的', reasoning_content: '' },
    { role: 'user', content: '请总结' },
  ];
  assert.deepEqual(prepareBuiltinAgent(messages, '', false), { messages });
});

test('不转发不合法的工具签名内容，保留完整调用和响应', () => {
  const { extra_content: _, ...bare } = call;
  const withInvalidExtra = { ...assistant, tool_calls: [{ ...call, extra_content: { bad: 'x'.repeat(256 * 1024) } }] };
  const result = prepareBuiltinAgent([user, withInvalidExtra, reply], '', true);
  assert.deepEqual(result.messages, [user, { ...assistant, tool_calls: [bare] }, reply]);
});

test('拒绝缺失、重复、错配和被其他消息打断的工具组', () => {
  for (const group of [
    [reply], [assistant], [assistant, reply, reply], [assistant, user, reply],
    [assistant, { ...reply, tool_call_id: 'other' }],
    [assistant, { ...reply, name: 'list_methods' }],
    [assistant, { ...reply, content: 123 }],
    [{ ...assistant, tool_calls: [call, call] }, reply, reply],
    [{ ...assistant, tool_calls: [call, { ...call, id: 't2' }] }, reply],
  ]) {
    assert.throws(() => prepareBuiltinAgent([user, ...group], '', true), invalid);
  }
});

test('拒绝目录外工具、格式错误的调用、参数和超限批次', () => {
  const unnamedReply = { role: 'tool', tool_call_id: call.id, content: '{}' };
  for (const bad of [
    null, { ...call, type: 'custom' }, { ...call, id: '' }, { ...call, function: null },
    ...['other', '__proto__', 'constructor'].map(name => ({ ...call, function: { name, arguments: '{}' } })),
    ...['[]', 'null', 'bad-json', {}].map(args => ({ ...call, function: { ...call.function, arguments: args } })),
  ]) {
    assert.throws(() => prepareBuiltinAgent([user, { ...assistant, tool_calls: [bad] }, unnamedReply], '', true), invalid);
  }
  const ids = Array.from({ length: MAX_AGENT_TOOL_CALLS_PER_ROUND + 1 }, (_, i) => `call-${i}`);
  const calls = ids.map(id => ({ ...call, id }));
  const replies = ids.map(tool_call_id => ({ ...reply, tool_call_id }));
  assert.throws(() => prepareBuiltinAgent([user, { ...assistant, tool_calls: calls }, ...replies], '', true), invalid);
});

test('无效角色、空对话和无效内容返回参数错误', () => {
  for (const messages of [
    [], [null], [{ role: 'system', content: '规则' }], [{ ...user, content: ' ' }],
    [user, { role: 'system', content: '插入规则' }], [user, { role: 'unknown', content: '文本' }],
    [user, { role: 'assistant', content: null }], [user, { ...assistant, reasoning_content: false }, reply],
  ]) {
    assert.throws(() => prepareBuiltinAgent(messages, '规则', false), invalid);
  }
});

test('按 UTF-8 字节限制系统提示和完整工具请求，超限返回 413 且不截断历史', () => {
  const tooLarge = (error: unknown) => error instanceof DomainError && error.status === 413;
  const large = '甲'.repeat(Math.ceil(BUILTIN_CHAT_REQUEST_BYTES / 3));
  assert.throws(() => prepareBuiltinAgent([user], large, false), tooLarge);
  assert.throws(() => prepareBuiltinAgent([user, assistant, { ...reply, content: large }], '', true), tooLarge);
  const nearLimit = [{ ...user, content: 'x'.repeat(BUILTIN_CHAT_REQUEST_BYTES - 100) }];
  assert.deepEqual(prepareBuiltinAgent(nearLimit, '', false), { messages: nearLimit });
  assert.throws(() => prepareBuiltinAgent(nearLimit, '', true), tooLarge);
});
