import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createMemoryStorage, setGlobal } from '../fixtures/browser';
import { normalizeAgentProviderOrigin, streamChat } from '../../src/ai';
import family from '../../src/family/worker';
import { runAgentTurn } from '../../src/web/web-agent';
import { TURN_HISTORY_PREFIX } from '../../src/web/web-agent-context';
import {
  activateBuiltinAiProfile, clearWebAiConfig, fetchBuiltinAiStatus, getCachedBuiltinAiModel,
  isWebAiConfigured, readBuiltinAiEffort, readBuiltinAiProfiles, readWebAiConfig, setBuiltinAiEffort, setWebAiMode, updateBuiltinAiProfiles,
  setBuiltinEffortApi, WEB_AI_STORAGE_KEYS,
} from '../../src/web/web-ai';

const first = { id: '1', model: 'daily', name: '日常', tools: false };
const second = { id: '2', model: 'chat', name: '问答', tools: true };

function browser(t: TestContext) {
  const localStorage = createMemoryStorage();
  setGlobal(t, 'window', Object.assign(new EventTarget(), { localStorage }));
  assert.ok(setWebAiMode('builtin', true));
  t.after(() => { clearWebAiConfig(); });
  return localStorage;
}

test('页面重载时保留设备所选 ID，迟到的状态响应不能覆盖新列表或已停用的方案', async t => {
  const storage = browser(t);
  const status = (profiles: unknown[]) => Response.json({ available: true, model: first.model, profiles });
  await fetchBuiltinAiStatus(async () => status([first, { ...second, key: 'ignored', url: 'ignored' }]));
  assert.deepEqual(readBuiltinAiProfiles(), [first, second]);
  assert.equal(getCachedBuiltinAiModel(), 'daily');
  activateBuiltinAiProfile('2');
  assert.equal(getCachedBuiltinAiModel(), 'chat');
  assert.equal(storage.length, 3);
  assert.equal(storage.getItem(WEB_AI_STORAGE_KEYS.builtinProfileId), '2');
  updateBuiltinAiProfiles([]);
  assert.equal(readWebAiConfig().builtinProfileId, '2');
  const pending = Promise.withResolvers<Response>();
  const previous = fetchBuiltinAiStatus(() => pending.promise);
  await fetchBuiltinAiStatus(async () => status([first]));
  pending.resolve(status([first, second]));
  await previous;
  assert.deepEqual(readBuiltinAiProfiles(), [first]);
  assert.equal(isWebAiConfigured(), false);
  assert.equal(getCachedBuiltinAiModel(), undefined);
  assert.throws(() => activateBuiltinAiProfile('2'), /停用/);
  activateBuiltinAiProfile('1');
  assert.ok(isWebAiConfigured());
  assert.ok(clearWebAiConfig());
  assert.equal(storage.getItem(WEB_AI_STORAGE_KEYS.builtinProfileId), null);
});

test('恢复思考偏好前确认型号和支持范围，模型变更或用户清空后使用默认值', async t => {
  const storage = browser(t);
  const load = (model: string) => fetchBuiltinAiStatus(async () => Response.json({
    available: true, profiles: [{ ...first, model, efforts: ['high', 'high', 'default', null, 'bad'] }],
  }));
  await load('gpt-5.4');
  assert.deepEqual(readBuiltinAiProfiles()[0].efforts, ['high']);
  assert.equal(setBuiltinAiEffort('low'), false);
  assert.ok(setBuiltinAiEffort('high'));
  updateBuiltinAiProfiles([]);
  assert.equal(isWebAiConfigured(), false);
  await load('gpt-5.4');
  assert.equal(isWebAiConfigured(), true);
  assert.equal(readWebAiConfig().builtinEffort, 'high');
  await load('deepseek-flash');
  assert.equal(readBuiltinAiEffort(), 'default');
  assert.ok(clearWebAiConfig());
  assert.equal(storage.getItem(WEB_AI_STORAGE_KEYS.builtinEfforts), null);
});

test('工具对话识别 DeepSeek 变体和手动格式，仅在需要时补全历史推理字段', async t => {
  browser(t);
  const sent: Record<string, unknown>[] = [];
  setGlobal(t, 'fetch', async (path: string, init: RequestInit) => {
    assert.equal(path, '/api/ai/chat');
    const body = JSON.parse(String(init.body));
    sent.push(body.messages.find((message: { role: string }) => message.role === 'assistant'));
    return Response.json({ choices: [{ message: { content: '已继续' }, finish_reason: 'stop' }] });
  });
  const previous = { role: 'assistant' as const, content: '上一轮回复' };
  const user = TURN_HISTORY_PREFIX + JSON.stringify({ text: '上一轮问题', attachedCaseIds: [] });
  const turn = () => runAgentTurn({
    userText: '继续', attachedCase: null, callbacks: { onAssistantUpdate() {} },
    priorApiHistory: [{ role: 'user', content: user }, previous],
  });
  updateBuiltinAiProfiles([{ ...second, model: 'gateway/DeepSeek V4 Pro', efforts: ['high', 'none'] }]);
  assert.equal(setBuiltinEffortApi('gpt'), false);
  await turn();
  updateBuiltinAiProfiles([second]);
  assert.ok(setBuiltinEffortApi('deepseek'));
  assert.ok(setBuiltinAiEffort('high'));
  await turn();
  assert.ok(setBuiltinAiEffort('none'));
  await turn();
  assert.ok(setBuiltinEffortApi('gpt'));
  assert.ok(setBuiltinAiEffort('high'));
  await turn();
  const withReasoning = { ...previous, reasoning_content: '' };
  assert.deepEqual(sent, [withReasoning, withReasoning, previous, previous]);
  assert.equal(Object.hasOwn(previous, 'reasoning_content'), false);
});

test('从家庭登录到 GPT 解读和 DeepSeek 工具对话，各轮使用指定方案和思考强度', async t => {
  browser(t);
  const site = 'https://family.example';
  const env = {
    FAMILY_PASSWORD: 'fixture-password', AI_BUILTIN_ENABLED: 'true',
    AI_MODEL: 'GPT-6.3 Astra', AI_BASE_URL: 'https://one.example/v1', AI_API_KEY: 'fixture-one',
    AI_MODEL_2: 'deepseek-flash', AI_BASE_URL_2: 'https://two.example/v1', AI_API_KEY_2: 'fixture-two', AI_TOOLS_2: 'true',
    ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
  };
  const login = await family.fetch(new Request(site + '/_family/login', {
    method: 'POST', headers: { origin: site, 'content-type': 'application/json' },
    body: JSON.stringify({ password: env.FAMILY_PASSWORD }),
  }), env);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const client: Record<string, unknown>[] = [];
  const upstream: Request[] = [];
  setGlobal(t, 'fetch', async (path: string, init: RequestInit) => {
    if (path.startsWith('/api/')) {
      const headers = new Headers(init.headers);
      assert.equal(init.credentials, 'same-origin');
      assert.equal(headers.get('authorization'), null);
      headers.set('cookie', cookie);
      headers.set('origin', site);
      if (init.body) client.push(JSON.parse(String(init.body)));
      return family.fetch(new Request(site + path, { ...init, headers }), env);
    }
    upstream.push(new Request(path, init));
    const callTool = upstream.length === 3 || upstream.length === 5;
    const delta = callTool ? {
      ...(upstream.length === 3 && { reasoning_content: '工具调用推理' }),
      tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'list_methods', arguments: '{}' } }],
    } : { content: '模拟回复' };
    const frame = { choices: [{ delta, finish_reason: callTool ? 'tool_calls' : 'stop' }] };
    return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  });
  assert.equal((await fetchBuiltinAiStatus()).profiles?.length, 2);
  assert.deepEqual(readBuiltinAiProfiles()[0].efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  const ask = () => streamChat(readWebAiConfig(), [{ role: 'user', content: '测试' }], () => {});
  assert.ok(setBuiltinAiEffort('xhigh'));
  await ask();
  const firstOrigin = normalizeAgentProviderOrigin(readWebAiConfig());
  activateBuiltinAiProfile('2');
  assert.ok(setBuiltinAiEffort('high'));
  const secondOrigin = normalizeAgentProviderOrigin(readWebAiConfig());
  assert.notEqual(firstOrigin?.baseUrl, secondOrigin?.baseUrl);
  assert.deepEqual(normalizeAgentProviderOrigin(secondOrigin), secondOrigin);
  await ask();
  const turn = () => runAgentTurn({
    userText: '有哪些方法？', attachedCase: null, priorApiHistory: [],
    callbacks: { onAssistantUpdate() {} },
  });
  for (const effort of ['max', 'none'] as const) {
    assert.ok(setBuiltinAiEffort(effort));
    const result = await turn();
    assert.equal(result.finalContent, '模拟回复');
    assert.equal(result.toolTraces[0].status, 'success');
  }
  assert.deepEqual(client.map(body => body.profileId), ['1', '2', '2', '2', '2', '2']);
  assert.deepEqual(client.map(body => body.effort), ['xhigh', 'high', 'max', 'max', 'none', 'none']);
  assert.doesNotMatch(JSON.stringify(client), /fixture-|one\.example|two\.example|"apiKey"|"model":/);
  assert.equal(upstream.length, 6);
  for (const [i, request] of upstream.entries()) {
    assert.equal(request.url, (i ? env.AI_BASE_URL_2 : env.AI_BASE_URL) + '/chat/completions');
    assert.equal(request.headers.get('authorization'), 'Bearer ' + (i ? env.AI_API_KEY_2 : env.AI_API_KEY));
    const body = await request.json();
    assert.equal(body.model, i ? env.AI_MODEL_2 : env.AI_MODEL);
    assert.equal(body.reasoning_effort, i < 4 ? client[i].effort : undefined);
    if (i === 3 || i === 5) {
      assert.equal(body.messages.at(-1).role, 'tool');
      assert.equal(body.messages.at(-2).reasoning_content, i === 3 ? '工具调用推理' : undefined);
    }
  }
});
