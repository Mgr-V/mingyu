import aiProviderPresets from './ai-provider-presets.json';
import { applyStorageChanges, onStorageChange, requireBrowserStorage, setStorageValue, storageChanges } from './browser-storage';
import {
  BUILTIN_AI_BASE_URL, builtinAiTokenHeaders, EFFORTS_BY_API, isBuiltinEffortApi,
  type AiConfig, type BuiltinAiEffort, type BuiltinAiProfile, type BuiltinEffortApi,
} from '../ai';
export type { BuiltinAiEffort, BuiltinAiProfile } from '../ai';
import { warnDev } from '../lib/dev-log';

export type AiProviderPreset = { id: string; label: string; baseUrl: string; modelHint: string };
export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = aiProviderPresets.providers;

export const WEB_AI_STORAGE_KEYS = {
  enabled: 'mingyu.v2.ai.webEnabled',
  mode: 'mingyu.v2.ai.mode',
  builtinToken: 'mingyu.v2.ai.builtinToken',
  builtinProfileId: 'mingyu.v2.ai.builtinProfileId',
  builtinEfforts: 'mingyu.v2.ai.builtinEfforts',
  baseUrl: 'mingyu.v2.ai.baseUrl',
  apiKey: 'mingyu.v2.ai.apiKey',
  credentials: 'mingyu.v2.ai.credentials',
  model: 'mingyu.v2.ai.model',
  profiles: 'mingyu.v2.ai.profiles',
  activeProfileId: 'mingyu.v2.ai.activeProfileId',
} as const;

const WEB_AI_PENDING_WRITE_KEY = 'mingyu.v2.ai.pendingWrite';
export type AiStorageWrite = readonly [key: string, value: string | null];

const AI_PENDING_TIMEOUT_MS = 5000;
type PendingAiWrite = { startedAt: number; previous: AiStorageWrite[] };

function isPendingAiWrite(value: unknown): value is PendingAiWrite {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<PendingAiWrite>;
  return typeof candidate.startedAt === 'number' && Number.isFinite(candidate.startedAt)
    && Array.isArray(candidate.previous)
    && candidate.previous.every((item) => Array.isArray(item) && item.length === 2
      && typeof item[0] === 'string' && (item[1] === null || typeof item[1] === 'string'));
}

function readPendingAiWrite(storage: Storage): { value: PendingAiWrite | null; corrupted: boolean } {
  const pending = storage.getItem(WEB_AI_PENDING_WRITE_KEY);
  if (pending === null) return { value: null, corrupted: false };
  try {
    const parsed: unknown = JSON.parse(pending);
    return isPendingAiWrite(parsed) ? { value: parsed, corrupted: false } : { value: null, corrupted: true };
  } catch {
    return { value: null, corrupted: true };
  }
}

export function readAiValues(): Pick<Storage, 'getItem'> {
  const storage = requireBrowserStorage();
  const previous = new Map(readPendingAiWrite(storage).value?.previous);
  return { getItem: (key) => previous.has(key) ? previous.get(key)! : storage.getItem(key) };
}

function parseProviderUrl(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    throw new Error('请填写有效的模型接口地址。');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('接口须为不含账号、查询参数或片段的 HTTP(S) 地址。');
  }
  if (url.protocol === 'http:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new Error('模型接口请使用 HTTPS。HTTP 仅支持 localhost 或 127.0.0.1。');
  }
  return url;
}

export function normalizeWebAiDraft(config: AiConfig): AiConfig {
  const url = parseProviderUrl(config.baseUrl);
  const apiKey = config.apiKey?.trim() ?? '';
  if (/\s/.test(apiKey)) throw new Error('模型密钥不能包含空白字符。');
  return { baseUrl: url.href.replace(/\/+$/, ''), apiKey, model: config.model.trim() };
}

export function getWebAiProviderOrigin(baseUrl: string): string | null {
  try {
    return parseProviderUrl(baseUrl).origin;
  } catch {
    return null;
  }
}

export function changeWebAiDraftBaseUrl(draft: AiConfig, baseUrl: string): AiConfig {
  const origin = getWebAiProviderOrigin(baseUrl);
  return origin && origin === getWebAiProviderOrigin(draft.baseUrl)
    ? { ...draft, baseUrl }
    : { baseUrl, apiKey: '', model: '' };
}

export type WebAiMode = 'custom' | 'builtin';

export function readAiSetting(key: keyof typeof WEB_AI_STORAGE_KEYS): string | null {
  try {
    return readAiValues().getItem(WEB_AI_STORAGE_KEYS[key]);
  } catch {
    return null;
  }
}

// The family default belongs to this page only. A saved choice always wins,
// including profiles created before the mode key was introduced.
let familyBuiltinAvailable = false;

function savedWebAiMode(): WebAiMode | undefined {
  try {
    const storage = readAiValues();
    const keys = WEB_AI_STORAGE_KEYS;
    const mode = storage.getItem(keys.mode);
    if (mode === 'builtin') return 'builtin';
    if (mode !== null || typeof __MINGYU_FAMILY_MODE__ === 'undefined' || !__MINGYU_FAMILY_MODE__) return 'custom';
    if (storage.getItem(keys.enabled) === 'false') return 'custom';
    if ([keys.baseUrl, keys.model, keys.apiKey, keys.credentials, keys.activeProfileId]
      .some(key => storage.getItem(key)?.trim())) return 'custom';
    const profiles = storage.getItem(keys.profiles)?.trim();
    if (profiles && profiles !== '[]') return 'custom';
    return undefined;
  } catch {
    // A blocked storage read cannot establish that the visitor has no preferences.
    return 'custom';
  }
}

export const getWebAiMode = (): WebAiMode => savedWebAiMode() ?? (familyBuiltinAvailable ? 'builtin' : 'custom');

export function watchFamilyAiDefault(check: (signal: AbortSignal) => Promise<{ builtinEnabled: boolean }>) {
  if (typeof window === 'undefined' || savedWebAiMode() !== undefined) return;
  let pending: AbortController | undefined;
  const refresh = async () => {
    pending?.abort();
    if (savedWebAiMode() !== undefined) return;
    const controller = new AbortController();
    pending = controller;
    const { builtinEnabled } = await check(controller.signal).catch(() => ({ builtinEnabled: false }));
    if (controller.signal.aborted || savedWebAiMode() !== undefined || familyBuiltinAvailable === builtinEnabled) return;
    familyBuiltinAvailable = builtinEnabled;
    notifyWebAiChanged();
  };
  void refresh();
  window.addEventListener('online', refresh);
  return () => {
    pending?.abort();
    window.removeEventListener('online', refresh);
    familyBuiltinAvailable = false;
  };
}

export function isWebAiStorageChange(key: string | null): boolean {
  return key === null || key === WEB_AI_PENDING_WRITE_KEY ||
    Object.values(WEB_AI_STORAGE_KEYS).some((storedKey) => key === storedKey);
}

export class WebAiModeChangedError extends Error {
  constructor() {
    super('AI 模式已在其他页面切换，请确认当前设置后重试。');
  }
}

export function requireCurrentWebAiMode(mode: WebAiMode): void {
  if (mode !== getWebAiMode()) throw new WebAiModeChangedError();
}

export function requireCurrentWebAiModeForConfig(config: Pick<AiConfig, 'baseUrl'>): void {
  requireCurrentWebAiMode(config.baseUrl.trim() === BUILTIN_AI_BASE_URL ? 'builtin' : 'custom');
}

export function setWebAiMode(mode: WebAiMode, enabled?: boolean): boolean {
  return commitWebAiValues(() => [
    [WEB_AI_STORAGE_KEYS.mode, mode],
    ...(enabled === undefined ? [] : [[WEB_AI_STORAGE_KEYS.enabled, String(enabled)] as const]),
  ]);
}

export const readBuiltinAiToken = () => readAiSetting('builtinToken') ?? '';

// The server owns the list. Local choices remain separate from custom credentials.
let builtinProfiles: readonly BuiltinAiProfile[] = [];
export const readBuiltinAiProfiles = () => builtinProfiles;

export function updateBuiltinAiProfiles(profiles: readonly BuiltinAiProfile[]) {
  if (JSON.stringify(profiles) === JSON.stringify(builtinProfiles)) return;
  builtinProfiles = profiles;
  notifyWebAiChanged();
}

export function getActiveBuiltinAiProfile(): BuiltinAiProfile | undefined {
  const id = readAiSetting('builtinProfileId');
  return id === null ? builtinProfiles[0] : builtinProfiles.find(profile => profile.id === id);
}

type EffortChoice = { model: string; effort: BuiltinAiEffort; api?: BuiltinEffortApi };

function effortChoices(): Record<string, EffortChoice> {
  try {
    const choices = JSON.parse(readAiSetting('builtinEfforts') || '{}');
    if (choices && typeof choices === 'object' && !Array.isArray(choices)) return choices;
  } catch { /* Invalid preferences should never block a reading. */ }
  return {};
}

export function readBuiltinEffortSettings() {
  const profile = getWebAiMode() === 'builtin' ? getActiveBuiltinAiProfile() : undefined;
  const choice = profile && effortChoices()[profile.id];
  const saved = choice && choice.model === profile?.model ? choice : undefined;
  // Server-provided capabilities take precedence if an alias becomes recognizable.
  const api = !profile?.efforts?.length && isBuiltinEffortApi(saved?.api) ? saved.api : undefined;
  const levels: readonly BuiltinAiEffort[] | undefined = api ? EFFORTS_BY_API[api] : profile?.efforts;
  const effort = saved && saved.api === api && levels?.includes(saved.effort) ? saved.effort : 'default';
  return { profile, api, levels, effort };
}

export const readBuiltinAiEffort = () => readBuiltinEffortSettings().effort;

function saveEffort(profile: BuiltinAiProfile, effort: BuiltinAiEffort, api?: BuiltinEffortApi) {
  const choices = effortChoices();
  if (effort === 'default' && !api) delete choices[profile.id];
  else choices[profile.id] = { model: profile.model, effort, api };
  return commitWebAiValues(() => [[WEB_AI_STORAGE_KEYS.builtinEfforts,
    Object.keys(choices).length ? JSON.stringify(choices) : null]]);
}

export function setBuiltinEffortApi(next: string): boolean {
  const { profile, api } = readBuiltinEffortSettings();
  if (!profile || profile.efforts?.length || (next !== 'auto' && !isBuiltinEffortApi(next))) return false;
  const format = next === 'auto' ? undefined : next;
  return api === format || saveEffort(profile, 'default', format);
}

export function setBuiltinAiEffort(effort: BuiltinAiEffort): boolean {
  const { profile, api, levels } = readBuiltinEffortSettings();
  if (!profile || (effort !== 'default' && !levels?.includes(effort))) return false;
  return saveEffort(profile, effort, api);
}

export function activateBuiltinAiProfile(id: string): BuiltinAiProfile {
  const selected = builtinProfiles.find(profile => profile.id === id);
  if (!selected) throw new Error('此 AI 方案已停用，请刷新后重新选择。');
  if (!commitWebAiValues(() => [
    [WEB_AI_STORAGE_KEYS.builtinProfileId, selected.id],
    [WEB_AI_STORAGE_KEYS.mode, 'builtin'],
    [WEB_AI_STORAGE_KEYS.enabled, 'true'],
  ])) throw new Error(AI_STORAGE_ERROR);
  return selected;
}

export function setBuiltinAiToken(value: string): boolean {
  const token = builtinAiTokenHeaders(value)['x-mingyu-ai-token'];
  return commitWebAiValues(() => [[WEB_AI_STORAGE_KEYS.builtinToken, token ?? null]]);
}

export function isWebAiEnabled(): boolean {
  try {
    const raw = readAiValues().getItem(WEB_AI_STORAGE_KEYS.enabled);
    if (raw === 'false') return false;
    if (raw === 'true') return true;
    return isWebAiConfigured();
  } catch {
    return false;
  }
}

export function isWebAiConfigured(cfg: AiConfig = readWebAiConfig()): boolean {
  if (getWebAiMode() !== 'builtin') return hasCustomProvider(cfg);
  // Wait for the server to verify a saved model/effort pair before auto-start.
  if (!builtinProfiles.length) return !readAiSetting('builtinEfforts');
  return !!getActiveBuiltinAiProfile();
}

export function isChatAgentConfigured(cfg: AiConfig = readWebAiConfig()): boolean {
  return cfg.baseUrl.trim() === BUILTIN_AI_BASE_URL
    ? !!(cfg.builtinProfileId && cfg.builtinTools)
    : hasCustomProvider(cfg);
}

const hasCustomProvider = (cfg: AiConfig) => Boolean(getWebAiProviderOrigin(cfg.baseUrl) && cfg.model.trim());
export const isChatAgentActive = () => isWebAiEnabled() && isChatAgentConfigured();
export const isBuiltinWebAiActive = (): boolean => isWebAiEnabled() && getWebAiMode() === 'builtin';
export const WEB_AI_CHANGED_EVENT = 'mingyu:web-ai-changed';

export function notifyWebAiChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(WEB_AI_CHANGED_EVENT));
  }
}

export function subscribeWebAiConfig(
  listener: () => void,
  options?: { syncCrossTab?: boolean },
): () => void {
  return onStorageChange(
    options?.syncCrossTab === false ? false : isWebAiStorageChange,
    [WEB_AI_CHANGED_EVENT],
    listener,
  );
}

export const setWebAiEnabled = (enabled: boolean) => commitWebAiValues(() => [[WEB_AI_STORAGE_KEYS.enabled, String(enabled)]]);

export function readWebAiConfig(): AiConfig {
  if (getWebAiMode() !== 'builtin') return readCustomWebAiConfig();
  return resolveWebAiRequestConfig({ baseUrl: BUILTIN_AI_BASE_URL, apiKey: '', model: 'builtin' });
}

export function resolveWebAiRequestConfig(config: Pick<AiConfig, 'baseUrl' | 'apiKey' | 'model'>): AiConfig {
  if (config.baseUrl.trim() !== BUILTIN_AI_BASE_URL) return config;
  const builtinToken = readBuiltinAiToken();
  const selected = getActiveBuiltinAiProfile();
  // Keep sending the explicit ID even before discovery finishes. The Worker
  // rejects stale IDs instead of forwarding a question to the default API.
  const id = selected?.id ?? readAiSetting('builtinProfileId');
  const { effort, api } = readBuiltinEffortSettings();
  return {
    ...config,
    ...(builtinToken ? { builtinToken } : {}),
    ...(id !== null ? { builtinProfileId: id } : {}),
    ...(selected && { model: selected.model, builtinTools: selected.tools }),
    ...(effort !== 'default' && { builtinEffort: effort }),
    ...(api && effort !== 'default' && { builtinEffortApi: api }),
  };
}

export function readCustomWebAiConfig(): AiConfig {
  try {
    const storage = readAiValues();
    const baseUrl = storage.getItem(WEB_AI_STORAGE_KEYS.baseUrl) ?? '';
    const origin = getWebAiProviderOrigin(baseUrl);
    const stored = storage.getItem(WEB_AI_STORAGE_KEYS.credentials);
    let apiKey = '';
    if (origin && stored === null) {
      apiKey = storage.getItem(WEB_AI_STORAGE_KEYS.apiKey) ?? '';
    } else if (origin && stored) {
      const credentials = JSON.parse(stored) as { origin?: string; apiKey?: string } | null;
      if (credentials?.origin === origin && typeof credentials.apiKey === 'string') apiKey = credentials.apiKey;
    }
    return { baseUrl, apiKey, model: storage.getItem(WEB_AI_STORAGE_KEYS.model) ?? '' };
  } catch {
    return { baseUrl: '', apiKey: '', model: '' };
  }
}

export const AI_STORAGE_ERROR = 'AI 配置未保存，请检查浏览器存储空间或权限。';

export function commitWebAiValues(prepare: (storage: Storage) => readonly AiStorageWrite[], notify = true): boolean {
  try {
    const storage = requireBrowserStorage();
    // A pending transaction publishes its previous values until the final commit.
    const { value: pending, corrupted } = readPendingAiWrite(storage);
    if (corrupted) {
      storage.removeItem(WEB_AI_PENDING_WRITE_KEY);
    } else if (pending) {
      if (Date.now() - pending.startedAt < AI_PENDING_TIMEOUT_MS) return false;
      for (const [key, previous] of pending.previous) {
        if (storage.getItem(key) !== previous) setStorageValue(storage, key, previous);
      }
      storage.removeItem(WEB_AI_PENDING_WRITE_KEY);
    }
    const changes = storageChanges(storage, [...new Map(prepare(storage))]);
    const journal = changes.length > 1;
    if (journal) {
      const pendingTx: PendingAiWrite = { startedAt: Date.now(), previous: changes.map(({ key, previous }) => [key, previous]) };
      storage.setItem(WEB_AI_PENDING_WRITE_KEY, JSON.stringify(pendingTx));
    }
    applyStorageChanges(storage, changes, (errors, cause) => {
      warnDev('web-ai', '写入 AI 配置失败，正在尝试恢复原设置', cause instanceof Error ? cause.name : undefined);
      for (const error of errors) {
        warnDev('web-ai', '恢复原 AI 配置失败，保留待恢复的事务', error instanceof Error ? error.name : undefined);
      }
      if (journal && !errors.length) storage.removeItem(WEB_AI_PENDING_WRITE_KEY);
      throw cause;
    }, journal ? () => storage.removeItem(WEB_AI_PENDING_WRITE_KEY) : undefined);
  } catch (error) {
    warnDev('web-ai', '无法提交 AI 配置', error instanceof Error ? error.name : undefined);
    return false;
  }
  if (notify) notifyWebAiChanged();
  return true;
}

export function clearWebAiValues(): AiStorageWrite[] {
  const keys = WEB_AI_STORAGE_KEYS;
  return [[keys.baseUrl, null], [keys.apiKey, null], [keys.credentials, null], [keys.model, null],
    [keys.activeProfileId, null], [keys.builtinProfileId, null], [keys.builtinEfforts, null],
    [keys.enabled, null], [keys.mode, 'custom']];
}

export function configWrites(patch: Partial<AiConfig>, storage: Storage): AiStorageWrite[] {
  const keys = WEB_AI_STORAGE_KEYS;
  const previousUrl = storage.getItem(keys.baseUrl) ?? '';
  const origin = getWebAiProviderOrigin(patch.baseUrl ?? previousUrl);
  const changes: AiStorageWrite[] = [];
  if (patch.baseUrl !== undefined) {
    if (!origin || getWebAiProviderOrigin(previousUrl) !== origin) {
      changes.push([keys.apiKey, null], [keys.credentials, null], [keys.model, null]);
    }
    changes.push([keys.baseUrl, patch.baseUrl]);
  }
  if (patch.apiKey !== undefined && origin) {
    changes.push([keys.credentials, JSON.stringify({ origin, apiKey: patch.apiKey })], [keys.apiKey, null]);
  }
  if (patch.model !== undefined) changes.push([keys.model, patch.model]);
  return changes;
}

export const writeWebAiConfig = (patch: Partial<AiConfig>) => commitWebAiValues((storage) => configWrites(patch, storage));
