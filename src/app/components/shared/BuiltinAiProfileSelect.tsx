import { Select } from '../../../components/ui/select';
import { toast } from '../../../components/ui/toast';
import { cn } from '../../../lib/utils';
import {
  activateBuiltinAiProfile, getActiveBuiltinAiProfile, getWebAiMode, readBuiltinAiProfiles,
  readBuiltinEffortSettings, setBuiltinAiEffort, setBuiltinEffortApi, type BuiltinAiEffort,
} from '../../../web/web-ai';
import { useWebAiSettings } from './useStreamingChartReading';

function readBuiltinAiChoice() {
  if (getWebAiMode() !== 'builtin') return;
  const profiles = readBuiltinAiProfiles();
  const active = getActiveBuiltinAiProfile();
  if (!profiles.length) return;
  return { profiles, active };
}

interface BuiltinAiProfileSelectProps {
  disabled?: boolean;
  toolsOnly?: boolean;
  fullWidth?: boolean;
  recoveryOnly?: boolean;
}

type BuiltinControlProps = Omit<BuiltinAiProfileSelectProps, 'recoveryOnly'>;
const pill = 'h-8 w-auto min-w-0 gap-1 rounded-full px-2.5 text-xs font-semibold transition-colors';
export const modelPill = cn(pill, 'max-w-52 border-border bg-muted text-foreground hover:bg-hover');
const effortPill = cn(pill, 'shrink-0 border-transparent bg-accent text-accent-foreground hover:border-border-contrast');

export function shortModelName(model: string) {
  return model.split('/').at(-1)?.trim() || model;
}

const effortLabels: Record<BuiltinAiEffort, string> = {
  default: '默认', none: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高',
};

export function BuiltinAiEffortSelect({ disabled, toolsOnly, fullWidth }: BuiltinControlProps) {
  const { profile, effort, api, levels: available } = useWebAiSettings(readBuiltinEffortSettings);
  if (!profile || (toolsOnly && !profile.tools)) return null;
  const canChange = () => {
    const current = readBuiltinEffortSettings();
    return !disabled && current.profile === profile && current.api === api;
  };
  // An unrecognized gateway alias needs an explicit protocol before it can
  // offer levels. Selecting a format by itself never enables reasoning.
  const protocol = !profile.efforts?.length && (fullWidth || !api) ? (
    <Select
      aria-label="思考参数格式"
      size="sm"
      className={fullWidth ? 'w-full' : effortPill}
      disabled={disabled}
      value={api ?? 'auto'}
      triggerLabel={fullWidth ? undefined : '思考 · 自动'}
      options={[
        { value: 'auto', label: '自动（跟随服务商）' },
        { value: 'gpt', label: 'GPT 兼容' },
        { value: 'deepseek', label: 'DeepSeek 兼容' },
      ]}
      onValueChange={next => {
        if (!canChange()) return;
        if (!setBuiltinEffortApi(next)) toast.error('思考参数格式未保存，请重新选择。');
        else if (!fullWidth) toast.success('已选格式，再点「思考」可调节强度。');
      }}
    />
  ) : null;
  const format = fullWidth && protocol ? (
    <div className="grid min-w-0 gap-1 text-xs text-content-secondary">
      <span className="font-semibold">思考参数格式</span>
      {protocol}
      <span>未识别此模型。按服务商支持的格式手动选择后，可调节思考强度。若请求失败，请改回自动。</span>
    </div>
  ) : protocol;
  if (!available?.length) return format;
  const levels: BuiltinAiEffort[] = ['default', ...available];
  const select = (
    <Select
      aria-label="思考强度"
      size="sm"
      className={fullWidth ? 'w-full' : effortPill}
      disabled={disabled}
      value={levels.includes(effort) ? effort : 'default'}
      triggerLabel={fullWidth ? undefined : `思考 · ${effortLabels[effort]}`}
      options={levels.map(value => ({ value, label: effortLabels[value] }))}
      onValueChange={next => {
        const level = levels.find(value => value === next);
        if (!level || !canChange()) return;
        if (!setBuiltinAiEffort(level)) toast.error('思考强度未保存，请重新选择。');
      }}
    />
  );
  if (!fullWidth) return select;
  return <>
    {format}
    <div className="grid min-w-0 gap-1 text-xs text-content-secondary">
      <span className="font-semibold">思考强度</span>
      {select}
      <span>默认跟随模型设置。较高的思考强度可能增加等待时间和费用。</span>
    </div>
  </>;
}

export function BuiltinAiControls(props: BuiltinControlProps) {
  return <>
    <BuiltinAiProfileSelect {...props} />
    <BuiltinAiEffortSelect {...props} />
  </>;
}

export function BuiltinAiProfileSelect({ disabled, toolsOnly, fullWidth, recoveryOnly }: BuiltinAiProfileSelectProps) {
  const choice = useWebAiSettings(readBuiltinAiChoice);
  if (!choice || (recoveryOnly && choice.active)) return null;
  const { active, profiles } = choice;
  // Settings already describe the single model. In a composer always show it.
  if (fullWidth && profiles.length === 1 && active) return null;
  const eligible = toolsOnly ? profiles.filter(profile => profile.tools) : profiles;
  if (!eligible.length) return active && toolsOnly ? (
    <span className="truncate text-xs text-muted-foreground" title={active.model}>
      {shortModelName(active.model)} · 未开启工具
    </span>
  ) : null;
  const value = toolsOnly && !active?.tools ? undefined : active;
  const compact = !fullWidth && !recoveryOnly;
  const shortName = value && shortModelName(value.model);
  const repeated = value && eligible.some(p => p.id !== value.id && shortModelName(p.model) === shortName);
  const select = (
    <Select
      aria-label={compact ? (toolsOnly ? '切换对话模型' : '切换模型') : '切换站内 AI 方案'}
      aria-invalid={!active || undefined}
      size="sm"
      className={fullWidth ? 'w-full' : modelPill}
      disabled={disabled}
      value={value?.id ?? ''}
      placeholder={active ? '选择对话模型' : '请重选模型'}
      triggerLabel={compact && value ? (repeated ? `${value.id} · ${shortName}` : shortName) : undefined}
      title={value ? value.model : '请选择可用的站内 AI 方案'}
      options={eligible.map(({ id, name, model }) => {
        const suffix = eligible.some(p => p.id !== id && p.name === name && p.model === model) ? `（方案 ${id}）` : '';
        const label = model === name ? name : compact ? `${model} · ${name}` : `${name} · ${model}`;
        return { value: id, label: label + suffix };
      })}
      onValueChange={id => {
        if (disabled || getWebAiMode() !== 'builtin' || profiles !== readBuiltinAiProfiles()
          || !eligible.some(profile => profile.id === id)) return;
        try {
          const profile = activateBuiltinAiProfile(id);
          toast.success(`已切换至方案「${profile.name}」。`);
        } catch (error) {
          toast.error(error instanceof Error ? error.message : '切换站内 AI 方案失败。');
        }
      }}
    />
  );
  if (!recoveryOnly) return select;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-content-secondary">
      <span role="status">原来的站内 AI 方案已停用，请重新选择。</span>
      {select}
    </div>
  );
}
