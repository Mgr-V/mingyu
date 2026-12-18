import { Select } from '../../../components/ui/select';
import { toast } from '../../../components/ui/toast';
import {
  activateWebAiProfile, getActiveWebAiProfileId, getWebAiMode, loadWebAiProfiles, readCustomWebAiConfig,
} from '../../../web/web-ai';
import { BuiltinAiControls, modelPill, shortModelName } from './BuiltinAiProfileSelect';
import { useWebAiSettings } from './useStreamingChartReading';

function readCustomChoice() {
  if (getWebAiMode() === 'builtin') return;
  const model = readCustomWebAiConfig().model.trim();
  const options = loadWebAiProfiles().map(({ id, model, name }) => ({
    value: id, label: name.includes(model) ? name : `${model} · ${name}`,
  }));
  const active = getActiveWebAiProfileId();
  return { model, options, active };
}

// Keep the two controls together when space is tight. Only the model caption
// shrinks, and opening the menu always reveals the complete model ID.
export function AiComposerControls({ disabled, toolsOnly }: { disabled?: boolean; toolsOnly?: boolean }) {
  const custom = useWebAiSettings(readCustomChoice);
  if (custom && !custom.model && !custom.options.length) return null;
  return (
    <div role="group" aria-label="模型设置" className="flex min-w-0 max-w-full items-center gap-1.5 empty:hidden">
      {!custom ? <BuiltinAiControls disabled={disabled} toolsOnly={toolsOnly} /> : (
        <Select
          aria-label="切换模型配置"
          size="sm"
          className={modelPill}
          disabled={disabled}
          title={custom.model}
          value={custom.active ?? ''}
          placeholder={custom.model || '选择模型'}
          triggerLabel={shortModelName(custom.model) || undefined}
          options={custom.options}
          onValueChange={id => {
            if (disabled || getWebAiMode() !== 'custom') return;
            try {
              const profile = activateWebAiProfile(id);
              if (profile) toast.success(`已切换至方案「${profile.name}」。`);
            } catch (error) {
              toast.error(error instanceof Error ? error.message : '切换模型配置失败，请检查浏览器存储。');
            }
          }}
        />
      )}
    </div>
  );
}
