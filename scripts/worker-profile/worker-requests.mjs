import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function createWorkerRequests(output, env) {
  const workerPath = join(output, 'worker.js');
  const workerUrl = pathToFileURL(workerPath).href;
  const worker = (await import(workerUrl)).default;
  const FAMILY_PASSWORD = crypto.randomUUID();
  const origin = 'https://local';
  const login = await worker.fetch(new Request(origin + '/_family/login', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ password: FAMILY_PASSWORD }),
  }), { ...env, FAMILY_PASSWORD });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (login.status !== 204 || !cookie) throw new Error('家庭版 Worker 无法登录');
  let freshIndex = 0;

  async function loadFreshWorker(tag) {
    const safeTag = String(tag).replace(/[^a-zA-Z0-9_-]/g, '_');
    const freshPath = join(output, `worker-${++freshIndex}-${safeTag}.mjs`);
    await copyFile(workerPath, freshPath);
    return (await import(pathToFileURL(freshPath).href)).default;
  }

  async function request(path, body, settings = env, target = worker) {
    const headers = { accept: 'application/json, text/event-stream', origin, cookie };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await target.fetch(new Request(origin + path, {
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }), headers,
    }), { ...settings, FAMILY_PASSWORD });
    return { status: response.status, json: await response.json() };
  }

  return { request, loadFreshWorker };
}
