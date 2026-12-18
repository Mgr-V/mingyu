import { Select } from '../../../components/ui/select';
import { toast } from '../../../components/ui/toast';
import {
  activateBuiltinAiProfile, getActiveBuiltinAiProfile, getWebAiMode, readBuiltinAiProfiles,
  readBuiltinEffortSettings, setBuiltinAiEffort, setBuiltinEffortApi, type BuiltinAiEffort,
} from '../../../web/web-ai';
import { useWebAiSettings } from './useStreamingChartReading';

export function readBuiltinAiChoice() {
  if (getWebAiMode() !== 'builtin') return;
  const profiles = readBuiltinAiProfiles();
  const active = getActiveBuiltinAiProfile();
  // A removed choice needs an explicit replacement even if just one profile remains.
  if (!profiles.length || (profiles.length === 1 && active)) return;
  return { profiles, active };
}

interface BuiltinAiProfileSelectProps {
  disabled?: boolean;
  toolsOnly?: boolean;
  fullWidth?: boolean;
  recoveryOnly?: boolean;
}

type BuiltinControlProps = Omit<BuiltinAiProfileSelectProps, 'recoveryOnly'>;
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
  const format = fullWidth && !profile.efforts?.length ? (
    <div className="grid min-w-0 gap-1 text-xs text-content-secondary">
      <span className="font-semibold">思考参数格式</span>
      <Select
        aria-label="思考参数格式"
        size="sm"
        className="w-full"
        disabled={disabled}
        value={api ?? 'auto'}
        options={[
          { value: 'auto', label: '自动（跟随服务商）' },
          { value: 'gpt', label: 'GPT 兼容' },
          { value: 'deepseek', label: 'DeepSeek 兼容' },
        ]}
        onValueChange={next => {
          if (canChange() && !setBuiltinEffortApi(next)) toast.error('思考参数格式未保存，请重新选择。');
        }}
      />
      <span>未识别此模型。按服务商支持的格式手动选择后，可调节思考强度。若请求失败，请改回自动。</span>
    </div>
  ) : null;
  if (!available?.length) return format;
  const levels: BuiltinAiEffort[] = ['default', ...available];
  const select = (
    <Select
      aria-label="思考强度"
      size="sm"
      className={fullWidth ? 'w-full' : 'w-auto font-semibold'}
      disabled={disabled}
      value={levels.includes(effort) ? effort : 'default'}
      options={levels.map(value => ({
        value,
        label: fullWidth ? effortLabels[value] : `思考 · ${effortLabels[value]}`,
      }))}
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
  const eligible = toolsOnly ? profiles.filter(profile => profile.tools) : profiles;
  if (!eligible.length) return null;
  const value = toolsOnly && !active?.tools ? undefined : active;
  const select = (
    <Select
      aria-label={toolsOnly ? '切换工具对话方案' : '切换站内 AI 方案'}
      aria-invalid={!active || undefined}
      size="sm"
      className={fullWidth ? 'w-full' : 'w-auto max-w-40 font-semibold'}
      disabled={disabled}
      value={value?.id ?? ''}
      placeholder={active ? '选择对话方案' : '请重选方案'}
      title={value ? value.model : '请选择可用的站内 AI 方案'}
      options={eligible.map(({ id, name, model }) => {
        const suffix = eligible.some(p => p.id !== id && p.name === name) ? `（方案 ${id}）` : '';
        return { value: id, label: (fullWidth && model !== name ? `${name} · ${model}` : name) + suffix };
      })}
      onValueChange={id => {
        if (disabled || !eligible.some(profile => profile.id === id)) return;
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
