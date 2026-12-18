import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import family from '../../src/family/worker';

const site = 'https://family.example';
const password = 'test-family-password-2026';
const apiKey = 'test-model-secret';
const lifetime = 30 * 24 * 60 * 60;
const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
const question = { messages: [{ role: 'user', content: '请解释四柱' }] };

function assertPrivate(response: Response) {
  const cache = response.headers.get('cache-control') ?? '';
  assert.match(cache, /\bprivate\b/i);
  assert.match(cache, /\bno-store\b/i);
  assert.doesNotMatch(cache, /\bpublic\b/i);
}

function fixture(t: TestContext) {
  const upstream: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    upstream.push(new Request(input, init));
    return new Response('data: {"choices":[{"delta":{"content":"模拟解读"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const assets = t.mock.fn(async (request: Request) => {
    const path = new URL(request.url).pathname;
    return new Response('asset:' + path, {
      headers: { 'cache-control': 'public, max-age=86400', 'content-type': path === '/' ? 'text/html' : 'text/javascript' },
    });
  });
  const env: Parameters<typeof family.fetch>[1] = {
    ASSETS: { fetch: assets }, FAMILY_PASSWORD: password,
    AI_BUILTIN_ENABLED: 'true', AI_API_KEY: apiKey, AI_MODEL: 'family-model', AI_BASE_URL: 'https://model.example/v1',
  };
  const get = (path: string, cookie = '', accept = 'application/json') => family.fetch(
    new Request(site + path, { headers: { accept, ...(cookie && { cookie }) } }), env,
  );
  const post = (path: string, body: unknown, cookie = '', origin = site) => family.fetch(new Request(site + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { origin, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(cookie && { cookie }) },
  }), env);
  async function login() {
    const response = await post('/_family/login', { password });
    assert.equal(response.status, 204);
    assertPrivate(response);
    const header = response.headers.get('set-cookie') ?? '';
    assert.match(header, /^__Host-mingyu-family=[^;]+;/);
    for (const attribute of ['path=/', 'secure', 'httponly', 'samesite=lax', 'max-age=' + lifetime]) {
      assert.ok(header.toLowerCase().split(/;\s*/).includes(attribute), attribute);
    }
    assert.doesNotMatch(header, /;\s*domain=/i);
    assert.ok(!header.includes(password));
    return header.split(';')[0];
  }
  return { env, get, post, login, assets, upstream };
}

test('家庭版未登录只展示登录页，静态资源、API、MCP 与模型都受保护', async (t) => {
  const { get, post, assets, upstream } = fixture(t);
  const page = await get('/', '', 'text/html');
  assert.equal(page.status, 401);
  assertPrivate(page);
  assert.match(page.headers.get('content-type') ?? '', /text\/html/);
  const html = await page.text();
  assert.match(html, /家庭登录/);
  assert.match(html, /type="password"/i);
  assert.ok(!html.includes(password) && !html.includes(apiKey));
  for (const path of ['/assets/app.js', '/manifest.webmanifest', '/_family/session', '/api/health', '/api/ai/status', '/mcp']) {
    assert.equal((await get(path)).status, 401, path);
  }
  assert.equal((await post('/mcp', ping)).status, 401);
  assert.equal((await post('/api/ai/chat', question)).status, 401);
  assert.equal(assets.mock.callCount(), 0);
  assert.equal(upstream.length, 0);
});

test('家庭密码错误、跨站登录和未配置密码不签发会话', async (t) => {
  const { env, get, post } = fixture(t);
  const wrong = await post('/_family/login', { password: 'wrong' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('set-cookie'), null);
  const crossSite = await post('/_family/login', { password }, '', 'https://other.example');
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.headers.get('set-cookie'), null);
  env.FAMILY_PASSWORD = undefined;
  assert.equal((await get('/', '', 'text/html')).status, 503);
  assert.equal((await post('/_family/login', { password })).status, 503);
});

test('同一家庭会话可访问网页、静态资源、API 与 MCP，响应不进入共享缓存', async (t) => {
  const { login, get, post, assets } = fixture(t);
  const cookie = await login();
  const { expiresAt } = await (await get('/_family/session', cookie)).json();
  for (const path of ['/', '/assets/app.js']) {
    const response = await get(path, cookie, path === '/' ? 'text/html' : '*/*');
    assert.equal(response.status, 200);
    assertPrivate(response);
    assert.equal(await response.text(), 'asset:' + path);
    if (path === '/') assert.equal(response.headers.get('x-mingyu-session-until'), String(expiresAt));
  }
  for (const call of assets.mock.calls) assert.equal(call.arguments[0].headers.get('cookie'), null);
  const health = await get('/api/health', cookie);
  assert.equal(health.status, 200);
  assertPrivate(health);
  assert.equal((await health.json()).status, 'ok');
  const rpc = await post('/mcp', ping, cookie);
  assert.equal(rpc.status, 200);
  assertPrivate(rpc);
  assert.deepEqual((await rpc.json()).result, {});
  const logout = await post('/_family/logout', {}, cookie);
  assert.equal(logout.status, 204);
  const cleared = logout.headers.get('set-cookie') ?? '';
  assert.match(cleared, /^__Host-mingyu-family=;/);
  assert.match(cleared, /;\s*max-age=0(?:;|$)/i);
  assert.equal((await get('/_family/session', cleared.split(';')[0])).status, 401);
});

test('更换家庭密码后原会话失效', async (t) => {
  const { env, login, get } = fixture(t);
  const cookie = await login();
  env.FAMILY_PASSWORD = 'another-test-password';
  assert.equal((await get('/_family/session', cookie)).status, 401);
  assert.equal((await get('/api/ai/status', cookie)).status, 401);
});

test('家庭会话返回毫秒过期时间，失效后重新登录', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const { login, get } = fixture(t);
  const cookie = await login();
  const session = await get('/_family/session', cookie);
  assert.equal(session.status, 200);
  assertPrivate(session);
  assert.equal((await session.json()).expiresAt, Date.now() + lifetime * 1000);
  t.mock.timers.tick(lifetime * 1000 + 1);
  assert.equal((await get('/_family/session', cookie)).status, 401);
  assert.equal((await get('/api/health', cookie)).status, 401);
  assert.equal((await get('/api/health', await login())).status, 200);
});

test('已登录即可使用内置 AI，模型密钥与家庭 Cookie 不跨边界传递', async (t) => {
  const { login, get, post, upstream } = fixture(t);
  const cookie = await login();
  const status = await get('/api/ai/status', cookie);
  assert.equal(status.status, 200);
  const info = await status.json();
  assert.equal(info.available, true);
  assert.equal(info.model, 'family-model');
  assert.ok(!JSON.stringify(info).includes(apiKey));
  assert.equal((await post('/api/ai/chat', question, cookie, 'https://other.example')).status, 403);
  assert.equal(upstream.length, 0);
  const response = await post('/api/ai/chat', question, cookie);
  assert.equal(response.status, 200);
  assertPrivate(response);
  const text = await response.text();
  assert.match(text, /模拟解读/);
  assert.ok(!text.includes(apiKey) && !JSON.stringify([...response.headers]).includes(apiKey));
  assert.equal(upstream.length, 1);
  const [request] = upstream;
  assert.equal(request.url, 'https://model.example/v1/chat/completions');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('authorization'), 'Bearer ' + apiKey);
  assert.equal(request.headers.get('cookie'), null);
  const payload = await request.json();
  assert.equal(payload.model, 'family-model');
  assert.deepEqual(payload.messages, question.messages);
  assert.ok(!JSON.stringify(payload).includes(cookie));
});
