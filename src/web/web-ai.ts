import { clearWebAiValues, commitWebAiValues, WEB_AI_STORAGE_KEYS } from './web-ai-core';
import { clearCachedBuiltinAiModel } from './web-ai-status';

export * from './web-ai-core';
export {
  fetchBuiltinAiStatus,
  formatWebAiModelLabel,
  getCachedBuiltinAiModel,
  type BuiltinAiStatus,
} from './web-ai-status';
export { diagnoseWebAiConnection, type AiConnectionDiagnosis } from './web-ai-diagnosis';
export {
  WebAiProfileLimitError,
  activateWebAiProfile,
  deleteWebAiProfile,
  getActiveWebAiProfileId,
  loadWebAiProfiles,
  saveWebAiProfile,
  type AiConfigProfile,
} from './web-ai-profiles';

export function clearWebAiConfig() {
  const saved = commitWebAiValues(() => [...clearWebAiValues(), [WEB_AI_STORAGE_KEYS.builtinToken, null]]);
  if (saved) clearCachedBuiltinAiModel();
  return saved;
}
