import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import worker from '../../src/worker';

const site = 'https://family.example';
const messages = [{ role: 'user', content: '请解读模拟命盘' }];
const gpt = ['none', 'low', 'medium', 'high', 'xhigh'];
const deepseek = ['none', 'low', 'high', 'max'];

function fixture(t: TestContext, failures = 0) {
  const requests: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));
    if (requests.length <= failures) return new Response(null, { status: 503 });
    return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const env: Parameters<typeof worker.fetch>[1] = {
    ASSETS: { fetch: async () => { throw new Error('意外访问静态资源'); } },
    AI_BUILTIN_ENABLED: 'true', AI_TRUSTED_ORIGINS: site, AI_MAX_TOKENS: '2048',
    AI_MODEL: 'gpt-5.4', AI_BASE_URL: 'https://one.example/v1', AI_API_KEY: 'fixture-gpt',
    AI_MODEL_2: 'deepseek-flash', AI_BASE_URL_2: 'https://two.example/v1', AI_API_KEY_2: 'fixture-ds', AI_TOOLS_2: 'true',
    AI_MODEL_3: 'deepseek-v4-pro', AI_BASE_URL_3: 'https://three.example/v1', AI_API_KEY_3: 'fixture-pro',
    AI_MODEL_4: 'other-model', AI_BASE_URL_4: 'https://four.example/v1', AI_API_KEY_4: 'fixture-other',
  };
  const status = () => worker.fetch(new Request(site + '/api/ai/status', { headers: { origin: site } }), env);
  const post = (body: object) => worker.fetch(new Request(site + '/api/ai/chat', {
    method: 'POST', headers: { origin: site, 'content-type': 'application/json' },
    body: JSON.stringify({ messages, ...body }),
  }), env);
  const send = async (body: object) => {
    const response = await post(body);
    assert.equal(response.status, 200, await response.text());
    return requests.at(-1)!.clone().json();
  };
  return { env, requests, status, post, send };
}

function assertDefault(payload: Record<string, unknown>) {
  for (const field of ['effort', 'effortApi', 'reasoning_effort', 'reasoning', 'thinking']) {
    assert.equal(Object.hasOwn(payload, field), false, field);
  }
}

test('站内方案只公布模型实际支持的非默认思考档位', async t => {
  const { status, requests } = fixture(t);
  const response = await status();
  assert.equal(response.status, 200);
  const { profiles } = await response.json();
  assert.deepEqual(profiles.map((p: { efforts?: string[] }) => p.efforts), [gpt, deepseek, deepseek, undefined]);
  assert.doesNotMatch(JSON.stringify(profiles), /fixture-|\.example/);
  assert.equal(requests.length, 0);
});

test('识别带空格或其他分隔符的型号，状态和上游请求保留原始模型 ID', async t => {
  const { env, status, post, send } = fixture(t);
  const astra = ['low', 'medium', 'high', 'xhigh', 'max'];
  for (const model of ['GPT-6.3 Astra', 'GPT6.3Astra', 'gPt_6.3__ASTRA', 'openai/GPT‑6.3  Astra-2026-12-01']) {
    env.AI_MODEL = model;
    const { profiles } = await (await status()).json();
    assert.equal(profiles[0].model, model);
    assert.deepEqual(profiles[0].efforts, astra, model);
    assert.equal((await post({ effort: 'none' })).status, 400);
    const payload = await send({ effort: 'max' });
    assert.equal(payload.model, model);
    assert.equal(payload.reasoning_effort, 'max');
    assert.equal(payload.max_completion_tokens, 2048);
  }
  env.AI_MODEL = 'gateway/DeepSeek V4 Pro';
  const { profiles } = await (await status()).json();
  assert.deepEqual(profiles[0].efforts, deepseek);
  const payload = await send({ effort: 'low' });
  assert.equal(payload.model, env.AI_MODEL);
  assert.deepEqual(payload.thinking, { type: 'enabled' });
  assert.equal(payload.reasoning_effort, 'low');
});

test('中转站别名手动选择 GPT 后只使用服务端配置，备用模型独立判断档位', async t => {
  const { env, send, requests } = fixture(t, 3);
  env.AI_MODEL_4 = 'gateway/Fast Tier';
  env.AI_FALLBACK_MODEL_4 = 'alias-b,DeepSeek V4 Pro,GPT-6.3 Astra';
  await send({
    profileId: '4', effortApi: 'gpt', effort: 'high', model: 'client-model',
    baseUrl: 'https://client.example/v1', apiKey: 'client-key', max_tokens: 99999,
  });
  for (const request of requests) {
    assert.equal(request.url, 'https://four.example/v1/chat/completions');
    assert.equal(request.headers.get('authorization'), 'Bearer fixture-other');
  }
  const [primary, other, ds, gptBackup] = await Promise.all(requests.map(r => r.json()));
  assert.deepEqual([primary.model, other.model, ds.model, gptBackup.model],
    ['gateway/Fast Tier', 'alias-b', 'DeepSeek V4 Pro', 'GPT-6.3 Astra']);
  for (const body of [primary, gptBackup]) {
    assert.equal(body.reasoning_effort, 'high');
    assert.equal(body.max_completion_tokens, 2048);
    assert.equal(body.effortApi, undefined);
    assert.equal(body.thinking, undefined);
  }
  for (const body of [other, ds]) {
    assertDefault(body);
    assert.equal(body.max_tokens, 2048);
  }
});

test('仅未知型号可以手动选择协议，空档位、非法协议或不兼容的档位不请求上游', async t => {
  const { post, requests } = fixture(t);
  const manual = { profileId: '4', effortApi: 'deepseek', effort: 'high' };
  for (const body of [
    ...[null, false, 1, {}, ['gpt'], '', 'other', '__proto__'].map(effortApi => ({ ...manual, effortApi })),
    ...[undefined, 'default', 'medium', 'xhigh'].map(effort => ({ ...manual, effort })),
    { ...manual, profileId: '1' }, { ...manual, profileId: '2', effortApi: 'gpt' },
    { ...manual, profileId: '1', effortApi: 'gpt', effort: 'max' },
  ]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(requests.length, 0);
});

test('按实际模型而非展示名识别供应商前缀、快照和各代思考强度', async t => {
  const { status, env } = fixture(t);
  env.AI_NAME = '自定义展示名 GPT-5.4';
  for (const [model, levels] of [
    ['gpt-5', ['minimal', 'low', 'medium', 'high']],
    ['gpt-5-mini', ['minimal', 'low', 'medium', 'high']],
    ['gpt-5.1', ['none', 'low', 'medium', 'high']],
    ['openai/gpt-5.2-2025-12-11', gpt], ['gpt-5.4-nano', gpt], ['gpt-5.5', gpt],
    ['gpt-6-luna', [...gpt, 'max']], ['gpt-6.3-astra', ['low', 'medium', 'high', 'xhigh', 'max']],
    ['deepseek/deepseek-v4-flash', deepseek], ['gpt-4o', undefined],
    ['deepseek-chat', undefined], ['gpt-5.4-unknown', undefined],
  ] as const) {
    env.AI_MODEL = model;
    const { profiles } = await (await status()).json();
    assert.deepEqual(profiles[0].efforts, levels, model);
  }
});

test('兼容的备用模型保留所选强度，显式高档只延长等待时间，输出上限不变', async t => {
  const { send, env } = fixture(t, 1);
  const deadlines: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms);
    return new AbortController().signal;
  });
  env.AI_FALLBACK_MODEL = 'gpt-5.5';
  const backup = await send({ effort: 'high' });
  assert.equal(backup.model, 'gpt-5.5');
  assert.equal(backup.reasoning_effort, 'high');
  assert.equal(backup.max_completion_tokens, 2048);
  await send({ effort: 'default' });
  assert.deepEqual(deadlines, [180_000, 90_000]);
});

test('未选档位和显式默认均使用服务商默认，客户端原生参数不能绕过约束', async t => {
  const { send } = fixture(t);
  for (const profileId of ['1', '2', '3', '4']) {
    for (const effort of [undefined, 'default']) {
      const payload = await send({
        profileId, effort, reasoning_effort: 'xhigh', reasoning: { effort: 'high' },
        thinking: { type: 'enabled' }, max_completion_tokens: 99999,
      });
      assertDefault(payload);
      assert.equal(profileId === '1' ? payload.max_completion_tokens : payload.max_tokens, 2048);
    }
  }
});

test('GPT 各档使用 Chat Completions 的 reasoning_effort，保留站长输出上限', async t => {
  const { send, env } = fixture(t);
  env.AI_TEMPERATURE = '0.35';
  for (const effort of gpt) {
    const payload = await send({ effort, max_tokens: 99999, reasoning_effort: 'invalid', thinking: { type: 'enabled' } });
    assert.equal(payload.model, 'gpt-5.4');
    assert.equal(payload.reasoning_effort, effort);
    assert.equal(payload.max_completion_tokens, 2048);
    assert.equal(payload.max_tokens, undefined);
    assert.equal(payload.effort, undefined);
    assert.equal(payload.thinking, undefined);
    if (effort !== 'none') assert.equal(payload.temperature, undefined);
  }
});

test('DeepSeek 两种模型独立启停思考，开启时传递指定档位', async t => {
  const { send } = fixture(t);
  for (const profileId of ['2', '3']) {
    for (const effort of deepseek) {
      const payload = await send({ profileId, effort, max_tokens: 512, reasoning_effort: 'invalid' });
      assert.deepEqual(payload.thinking, { type: effort === 'none' ? 'disabled' : 'enabled' });
      assert.equal(payload.reasoning_effort, effort === 'none' ? undefined : effort);
      assert.equal(payload.effort, undefined);
      assert.equal(payload.max_tokens, 512);
      assert.equal(payload.max_completion_tokens, undefined);
    }
  }
});

test('拒绝错误类型、未知档位和当前模型不支持的档位，避免向上游发出收费请求', async t => {
  const { post, requests } = fixture(t);
  const invalid = [null, false, 1, {}, ['high'], '', 'other', 'max'];
  for (const body of [
    ...invalid.map(effort => ({ profileId: '1', effort })),
    { profileId: '2', effort: 'medium' }, { profileId: '3', effort: 'xhigh' }, { profileId: '4', effort: 'high' },
  ]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(requests.length, 0);
});

test('同一接口切换到不同协议或不支持所选档位的备用模型时恢复默认，按模型调整输出字段', async t => {
  const { env, send, requests } = fixture(t, 3);
  env.AI_FALLBACK_MODEL = 'deepseek-v4-pro,other-model,gpt-5';
  await send({ effort: 'xhigh', max_tokens: 99999 });
  const [primary, ds, other, older] = await Promise.all(requests.map(r => r.json()));
  assert.equal(primary.reasoning_effort, 'xhigh');
  for (const body of [ds, other, older]) assertDefault(body);
  assert.deepEqual([ds.model, other.model, older.model], ['deepseek-v4-pro', 'other-model', 'gpt-5']);
  for (const body of [ds, other]) {
    assert.equal(body.max_tokens, 2048);
    assert.equal(body.max_completion_tokens, undefined);
  }
  assert.equal(older.max_completion_tokens, 2048);
  assert.equal(older.max_tokens, undefined);
});

test('即使两个协议都有 high 档位，切换协议时也不把首选模型的参数带到备用模型', async t => {
  const { env, send } = fixture(t, 1);
  env.AI_FALLBACK_MODEL_2 = 'gpt-5.4';
  const fallback = await send({ profileId: '2', effort: 'high' });
  assert.equal(fallback.model, 'gpt-5.4');
  assertDefault(fallback);
  assert.equal(fallback.max_completion_tokens, 2048);
});

test('DeepSeek 工具对话关闭思考时去除历史推理，保留成组工具调用和工具结果', async t => {
  const { send, env } = fixture(t);
  const call = { type: 'function', id: 'call-1', function: { name: 'list_methods', arguments: '{}' } };
  const assistant = { role: 'assistant', content: null, tool_calls: [call] };
  const tool = { role: 'tool', tool_call_id: call.id, content: '["bazi"]' };
  const history = [...messages, { ...assistant, reasoning_content: '模拟上一轮的推理' }, tool];
  const body = { profileId: '2', agent: true, enableTools: true, messages: history };
  const enabled = await send({ ...body, effort: 'high' });
  assert.deepEqual(enabled.messages, history);
  assert.equal(enabled.reasoning_effort, 'high');
  const disabled = await send({ ...body, effort: 'none' });
  assert.deepEqual(disabled.messages, [...messages, assistant, tool]);
  assert.deepEqual(disabled.thinking, { type: 'disabled' });
  assert.equal(disabled.reasoning_effort, undefined);
  assert.equal(disabled.tool_choice, 'auto');
  env.AI_MODEL_2 = 'gateway/思考模型';
  for (const [effort, expected] of [['high', enabled], ['none', disabled]] as const) {
    const manual = await send({ ...body, effortApi: 'deepseek', effort });
    assert.deepEqual(manual, { ...expected, model: env.AI_MODEL_2 });
  }
});
