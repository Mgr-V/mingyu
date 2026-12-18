import mingyu from '../worker';
import { readStreamWithLimit } from '../lib/limited-stream';
import { familyLoginPage } from '../workers/family-login-page';

type AppArgs = Parameters<typeof mingyu.fetch>;
type FamilyEnv = AppArgs[1] & { FAMILY_PASSWORD?: string };

const COOKIE = '__Host-mingyu-family';
const LIFETIME = 30 * 24 * 60 * 60;
const LIMIT = 4096;
const encode = (text: string) => new TextEncoder().encode(text);
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function cookie(value: string, age: number) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
}

function reply(status: number, message: string) {
  return Response.json({ message }, { status, headers: privateHeaders });
}

function loginScreen(configured: boolean) {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  return new Response(familyLoginPage(nonce), {
    status: configured ? 401 : 503,
    headers: {
      ...privateHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'X-Mingyu-Locked': '1',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    },
  });
}

// Bind the session to this host and password. A password change invalidates old cookies.
async function signingKey(secret: string) {
  return crypto.subtle.importKey('raw', encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function signedBytes(origin: string, payload: string) {
  return encode(`mingyu.family.v1\n${origin}\n${payload}`);
}

async function sessionExpiry(request: Request, secret: string, origin: string): Promise<number> {
  const raw = request.headers.get('cookie')?.split(';').map(item => item.trim())
    .find(item => item.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  const parts = raw?.match(/^(\d{13})\.([a-f0-9]{32})\.([a-f0-9]{64})$/);
  if (!parts) return 0;
  const expiresAt = Number(parts[1]);
  const now = Date.now();
  if (expiresAt <= now || expiresAt > now + LIFETIME * 1000) return 0;
  const signature = Uint8Array.from(parts[3].match(/../g)!, value => parseInt(value, 16));
  const ok = await crypto.subtle.verify('HMAC', await signingKey(secret), signature,
    signedBytes(origin, parts[1] + '.' + parts[2]));
  return ok ? expiresAt : 0;
}

async function login(request: Request, secret: string, origin: string) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return reply(415, '请使用 JSON 提交。');
  }
  if (!request.body) return reply(400, '请填写家庭密码。');
  let password: unknown;
  try {
    const data = await readStreamWithLimit(request.body, LIMIT, () => new RangeError());
    password = JSON.parse(new TextDecoder().decode(data))?.password;
  } catch (error) {
    return reply(error instanceof RangeError ? 413 : 400, '请检查输入。');
  }
  if (typeof password !== 'string' || !password) return reply(400, '请填写家庭密码。');
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encode(s)));
  const [expected, actual] = await Promise.all([digest(secret), digest(password)]);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i];
  if (diff !== 0) return reply(401, '家庭密码不正确。');
  const payload = (Date.now() + LIFETIME * 1000) + '.' + hex(crypto.getRandomValues(new Uint8Array(16)));
  const mac = await crypto.subtle.sign('HMAC', await signingKey(secret), signedBytes(origin, payload));
  return new Response(null, {
    status: 204,
    headers: { ...privateHeaders, 'Set-Cookie': cookie(payload + '.' + hex(new Uint8Array(mac)), LIFETIME) },
  });
}

export default {
  async fetch(request: Request, env: FamilyEnv, ctx?: AppArgs[2]): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    const read = request.method === 'GET' || request.method === 'HEAD';
    const source = request.headers.get('origin');
    // SameSite cookies alone don't distinguish sibling origins. Require a local
    // Origin on writes and never proxy authenticated API calls from other sites.
    if ((!read || source !== null) && source !== origin) return reply(403, '请从本站访问。');
    if (pathname === '/_family/logout') {
      if (request.method !== 'POST') return reply(405, '请使用 POST。');
      return new Response(null, { status: 204, headers: { ...privateHeaders, 'Set-Cookie': cookie('', 0) } });
    }
    const { FAMILY_PASSWORD: secret, ...appEnv } = env;
    const configured = !!secret?.trim();
    if (pathname === '/_family/login' && request.method === 'POST') {
      return configured ? login(request, secret!, origin) : reply(503, '尚未设置家庭密码。');
    }
    const expiresAt = configured ? await sessionExpiry(request, secret!, origin) : 0;
    if (!expiresAt) {
      const page = request.method === 'GET' && !/^\/(?:api|mcp)(?:\/|$)/.test(pathname)
        && (pathname === '/' || pathname === '/_family/login' || request.headers.get('accept')?.includes('text/html'));
      if (page) return loginScreen(configured);
      return reply(configured ? 401 : 503, configured ? '请先登录。' : '尚未设置家庭密码。');
    }
    if (pathname === '/_family/session') return Response.json({ expiresAt }, { headers: privateHeaders });
    if (pathname === '/_family/login') return Response.redirect(origin + '/', 303);
    if (pathname.startsWith('/_family/')) return reply(404, '无此接口。');

    // Let the built-in AI accept this site's authenticated browser. Existing
    // explicit service-token and allowed-origin settings remain authoritative.
    const ai = pathname === '/api/ai/status' || pathname === '/api/ai/chat';
    if (ai && !appEnv.AI_TRUSTED_ORIGINS?.trim()) appEnv.AI_TRUSTED_ORIGINS = origin;
    const headers = new Headers(request.headers);
    headers.delete('cookie');
    if (ai && read && !source) headers.set('origin', origin);
    const result = await mingyu.fetch(new Request(request, { headers }), appEnv, ctx);
    const responseHeaders = new Headers(result.headers);
    responseHeaders.set('Cache-Control', privateHeaders['Cache-Control']);
    responseHeaders.delete('Access-Control-Allow-Origin');
    if (result.ok && result.headers.get('content-type')?.includes('text/html')) {
      responseHeaders.set('X-Mingyu-Session-Until', String(expiresAt));
    }
    return new Response(result.body, { status: result.status, statusText: result.statusText, headers: responseHeaders });
  },
};
