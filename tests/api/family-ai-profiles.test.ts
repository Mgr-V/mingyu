import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import family from '../../src/family/worker';
import definitions from '../../src/web/agent-tool-definitions.json';

const site = 'https://family.example';
const messages = [{ role: 'user', content: '请解读模拟命盘' }];
const first = { id: '1', name: '常用解读', model: 'first-model', tools: false };
const second = { id: '2', name: '工具对话', model: 'second-model', tools: true };

async function fixture(t: TestContext, failures: number[] = []) {
  const requests: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));
    const status = failures.shift();
    if (status) return new Response('private upstream details', { status });
    return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const env: Parameters<typeof family.fetch>[1] = {
    ASSETS: { fetch: async () => { throw new Error('意外访问静态资源'); } },
    FAMILY_PASSWORD: 'fixture-family-password', AI_BUILTIN_ENABLED: 'true',
    AI_NAME: first.name, AI_MODEL: first.model, AI_BASE_URL: 'https://one.example/v1', AI_API_KEY: 'fixture-key-one',
    AI_NAME_2: second.name, AI_MODEL_2: second.model, AI_BASE_URL_2: 'https://two.example/openai/v1',
    AI_API_KEY_2: 'fixture-key-two', AI_TOOLS_2: 'true',
  };
  const post = (path: string, body: unknown, cookie: string, origin = site) => family.fetch(new Request(site + path, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie }, body: JSON.stringify(body),
  }), env);
  const login = await post('/_family/login', { password: env.FAMILY_PASSWORD }, '');
  assert.equal(login.status, 204);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const status = (session = cookie) => family.fetch(new Request(site + '/api/ai/status', { headers: { cookie: session } }), env);
  const chat = (options: object, session = cookie, origin = site) =>
    post('/api/ai/chat', { messages, ...options }, session, origin);
  return { env, status, chat, cookie, requests };
}

test('家庭方案目录受登录与站点令牌保护，仅向可用会话公开展示字段', async (t) => {
  const { env, status, chat, cookie, requests } = await fixture(t);
  assert.equal((await status('')).status, 401);
  assert.equal((await chat({ profileId: '2' }, '')).status, 401);
  assert.equal((await chat({ profileId: '2' }, cookie, 'https://other.example')).status, 403);
  const response = await status();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  const info = await response.json();
  assert.deepEqual(info.profiles, [first, second]);
  assert.doesNotMatch(JSON.stringify(info), /fixture-|one\.example|two\.example/);
  env.AI_ACCESS_TOKEN = 'fixture-site-token';
  const locked = await status();
  assert.equal(locked.status, 401);
  assert.equal((await locked.json()).profiles, undefined);
  assert.equal((await chat({ profileId: '2' })).status, 401);
  env.AI_ACCESS_TOKEN = undefined;
  env.AI_BUILTIN_ENABLED = 'false';
  const disabled = await (await status()).json();
  assert.equal(disabled.available, false);
  assert.deepEqual(disabled.profiles ?? [], []);
  assert.equal((await chat({ profileId: '2' })).status, 403);
  assert.equal(requests.length, 0);
});

test('未指定方案走默认接口，切换时按服务端方案绑定地址、密钥和模型', async (t) => {
  const { env, chat, requests } = await fixture(t);
  for (const profileId of [undefined, '2', '1']) {
    const response = await chat({ profileId, model: 'untrusted', baseUrl: 'https://other.example', apiKey: 'untrusted' });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /\[DONE\]/);
  }
  assert.equal(requests.length, 3);
  for (const [index, request] of requests.entries()) {
    const selected = index === 1;
    assert.equal(request.url, (selected ? env.AI_BASE_URL_2 : env.AI_BASE_URL) + '/chat/completions');
    assert.equal(request.headers.get('authorization'), 'Bearer ' + (selected ? env.AI_API_KEY_2 : env.AI_API_KEY));
    assert.equal(request.headers.get('cookie'), null);
    const payload = await request.json();
    assert.equal(payload.model, selected ? second.model : first.model);
    assert.deepEqual(payload.messages, messages);
    assert.equal(payload.profileId, undefined);
    assert.doesNotMatch(JSON.stringify(payload), /fixture-|untrusted|other\.example/);
  }
});

test('无效附加方案独立跳过，已删除或畸形 ID 不会把消息改发到默认接口', async (t) => {
  const { env, status, chat, requests } = await fixture(t);
  Object.assign(env, {
    AI_API_KEY_2: '',
    AI_API_KEY_3: 'fixture-key-three', AI_MODEL_3: 'missing-url',
    AI_API_KEY_4: 'fixture-key-four', AI_MODEL_4: 'invalid-url', AI_BASE_URL_4: 'http://unsafe.example',
    AI_API_KEY_5: 'fixture-key-five', AI_BASE_URL_5: 'https://missing-model.example',
    AI_API_KEY_12: 'fixture-key-last', AI_MODEL_12: 'last', AI_BASE_URL_12: 'https://last.example', AI_NAME_12: '末位',
  });
  assert.deepEqual((await (await status()).json()).profiles, [
    first, { id: '12', name: '末位', model: 'last', tools: false },
  ]);
  for (const profileId of ['2', '3', '4', '5', '13', '01', '', null, 1, ['1'], {}, 'unknown']) {
    const response = await chat({ profileId });
    assert.ok(response.status >= 400 && response.status < 500, JSON.stringify(profileId));
  }
  assert.equal(requests.length, 0);
  assert.equal((await chat({ profileId: '12' })).status, 200);
  assert.equal(requests[0].headers.get('authorization'), 'Bearer fixture-key-last');
});

test('第二个接口失败时不会套用第一套的备用模型，也不会泄漏上游错误正文', async (t) => {
  const { env, chat, requests } = await fixture(t, [503]);
  env.AI_FALLBACK_MODEL = 'first-backup';
  const response = await chat({ profileId: '2' });
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /private upstream details|fixture-|two\.example/);
  assert.equal(requests.length, 1);
  assert.equal((await requests[0].json()).model, second.model);
});

test('附加方案限流时只在本接口重试备用模型', async (t) => {
  const { env, chat, requests } = await fixture(t, [429]);
  env.AI_FALLBACK_MODEL_2 = 'second-backup';
  const response = await chat({ profileId: '2' });
  assert.equal(response.status, 200);
  assert.equal(requests.length, 2);
  for (const [index, request] of requests.entries()) {
    assert.equal(request.url, env.AI_BASE_URL_2 + '/chat/completions');
    assert.equal(request.headers.get('authorization'), 'Bearer ' + env.AI_API_KEY_2);
    assert.equal((await request.json()).model, index ? 'second-backup' : second.model);
  }
});

test('工具对话不在中途切换备用模型', async (t) => {
  const { env, chat, requests } = await fixture(t, [503]);
  env.AI_FALLBACK_MODEL_2 = 'second-backup';
  const response = await chat({ profileId: '2', agent: true, enableTools: true });
  assert.equal(response.status, 502);
  assert.equal(requests.length, 1);
  assert.equal((await requests[0].json()).model, second.model);
});

test('工具对话只对明确启用的方案开放，转发内置工具定义且支持最后一轮关闭工具', async (t) => {
  const { chat, requests } = await fixture(t);
  const denied = await chat({ profileId: '1', agent: true, enableTools: true });
  assert.ok(denied.status >= 400 && denied.status < 500);
  assert.equal(requests.length, 0);
  const withToolResult = [
    ...messages,
    { role: 'assistant', content: null, tool_calls: [
      { type: 'function', id: 'list-1', function: { name: 'list_methods', arguments: '{}' } },
    ] },
    { role: 'tool', tool_call_id: 'list-1', content: '["bazi"]' },
  ];
  for (const enableTools of [true, false]) {
    const history = enableTools ? messages : withToolResult;
    const response = await chat({ profileId: '2', agent: true, enableTools, messages: history });
    assert.equal(response.status, 200);
    const payload = await requests.at(-1)!.json();
    assert.equal(payload.model, second.model);
    assert.deepEqual(payload.messages, history);
    assert.equal(payload.tool_choice, enableTools ? 'auto' : undefined);
    assert.deepEqual(payload.tools, enableTools ? Object.entries(definitions.tools).map(([name, definition]) => ({
      type: 'function', function: { name, ...definition },
    })) : undefined);
  }
});
