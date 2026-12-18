// For capability checks only. Requests and history must keep the gateway's ID.
export function builtinModelKey(model: string): string {
  return model.normalize('NFKC').split('/').at(-1)!.trim().toLowerCase()
    .replace(/[\s_\p{Dash_Punctuation}\u2212]+/gu, '-')
    .replace(/-\d{4}-\d{2}-\d{2}$/, '');
}

export function isDeepSeekEffortModel(key: string): boolean {
  return /^deep-?seek-?(?:flash|v-?4-?(?:pro|flash(?:-?vision-?exp)?))$/.test(key);
}
