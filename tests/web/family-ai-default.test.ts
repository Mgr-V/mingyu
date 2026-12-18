import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { BUILTIN_AI_BASE_URL } from '../../src/ai';
import {
  getWebAiMode, isWebAiEnabled, readWebAiConfig, setWebAiMode, subscribeWebAiConfig,
  watchFamilyAiDefault, WEB_AI_STORAGE_KEYS as keys,
} from '../../src/web/web-ai';

function browser(t: TestContext, family = true) {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  for (const [key, value] of Object.entries({
    window: Object.assign(new EventTarget(), { localStorage }),
    __MINGYU_FAMILY_MODE__: family,
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return values;
}

test('家庭版新设备确认内置 AI 可用后自动选择，保留手动切换能力', async (t) => {
  const values = browser(t);
  const changed = t.mock.fn();
  const unsubscribe = subscribeWebAiConfig(changed);
  const stop = watchFamilyAiDefault(async () => ({ builtinEnabled: true }));
  try {
    assert.equal(isWebAiEnabled(), false);
    await setImmediate();
    assert.equal(getWebAiMode(), 'builtin');
    assert.equal(readWebAiConfig().baseUrl, BUILTIN_AI_BASE_URL);
    assert.equal(isWebAiEnabled(), true);
    assert.equal(values.size, 0);
    assert.equal(changed.mock.callCount(), 1);
    assert.equal(setWebAiMode('custom'), true);
    assert.equal(getWebAiMode(), 'custom');
    assert.equal(isWebAiEnabled(), false);
  } finally {
    unsubscribe();
    stop?.();
  }
});

test('内置 AI 不可用时保留普通提示词，重新联网后再次检测', async (t) => {
  browser(t);
  let available = false;
  const stop = watchFamilyAiDefault(async () => ({ builtinEnabled: available }));
  try {
    await setImmediate();
    assert.equal(isWebAiEnabled(), false);
    available = true;
    window.dispatchEvent(new Event('online'));
    await setImmediate();
    assert.equal(isWebAiEnabled(), true);
  } finally {
    stop?.();
  }
});

test('普通版新设备不检测或默认启用站内 AI', (t) => {
  browser(t, false);
  const check = t.mock.fn(async () => ({ builtinEnabled: true }));
  assert.equal(watchFamilyAiDefault(check), undefined);
  assert.equal(check.mock.callCount(), 0);
  assert.equal(getWebAiMode(), 'custom');
});

test('家庭版尊重现有选择、旧版方案和关闭记录，无法读取偏好时也不启用', (t) => {
  const values = browser(t);
  const check = t.mock.fn(async () => ({ builtinEnabled: true }));
  for (const [key, value] of [
    [keys.mode, 'custom'], [keys.mode, 'builtin'], [keys.enabled, 'false'],
    [keys.baseUrl, 'https://example.com/v1'], [keys.model, 'legacy'], [keys.apiKey, 'legacy-key'],
    [keys.credentials, '{}'], [keys.profiles, '[{"id":"old"}]'], [keys.activeProfileId, 'old'],
  ]) {
    values.clear();
    values.set(key, value);
    assert.equal(watchFamilyAiDefault(check), undefined);
    assert.equal(getWebAiMode(), value === 'builtin' ? 'builtin' : 'custom');
    assert.deepEqual([...values], [[key, value]]);
  }
  Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  assert.equal(watchFamilyAiDefault(check), undefined);
  assert.equal(isWebAiEnabled(), false);
  assert.equal(check.mock.callCount(), 0);
});

test('状态请求期间选择自定义接口后，迟到的响应不能覆盖选择', async (t) => {
  browser(t);
  const stop = watchFamilyAiDefault(async () => ({ builtinEnabled: true }));
  try {
    assert.equal(setWebAiMode('custom'), true);
    await setImmediate();
    assert.equal(getWebAiMode(), 'custom');
  } finally {
    stop?.();
  }
});

test('离线启动和组件卸载后的响应都不会误开启内置 AI', async (t) => {
  browser(t);
  let online = false;
  const stop = watchFamilyAiDefault(async () => {
    if (!online) throw new TypeError('offline');
    return { builtinEnabled: true };
  });
  await setImmediate();
  assert.equal(isWebAiEnabled(), false);
  online = true;
  window.dispatchEvent(new Event('online'));
  stop?.();
  await setImmediate();
  assert.equal(isWebAiEnabled(), false);
});
