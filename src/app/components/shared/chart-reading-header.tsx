import * as React from 'react';
import { Check, Copy, Maximize2, Minimize2, RotateCcw, Settings2 } from 'lucide-react';
import { BUILTIN_AI_BASE_URL, type AiConfig } from '../../../ai';
import { Button, CopyButton } from '../../../components/ui/index';
import { cn } from '../../../lib/utils';
import { formatWebAiModelLabel } from '../../../web/web-ai';
import type { AiChatMessage } from './AiReadingBlocks';
import { BuiltinAiProfileSelect, readBuiltinAiChoice } from './BuiltinAiProfileSelect';
import { MOBILE_TOPBAR_LEFT_CLASS, MOBILE_TOPBAR_TITLE_CLASS, MobileBackButton } from './MobileTopBar';
import type { ChartReadingCopyAction, ChartReadingExpandAction } from './ChartAiReadingPanel';

export interface ChartReadingHeaderParams {
  isResult: boolean;
  isStreaming: boolean;
  ready: boolean;
  visible: AiChatMessage[];
  config: AiConfig;
  builtinModel?: string;
  headerActions?: React.ReactNode;
  copyPrompt?: ChartReadingCopyAction;
  expandControl?: ChartReadingExpandAction;
  onBackToBoard?: () => void;
  onRestart: () => void;
  onExport?: (turns: AiChatMessage[]) => void;
  onClear: () => void;
  onConfigure?: () => void;
}

/**
 * 盘面 AI 对话面板顶部操作栏：以普通渲染函数返回扁平元素树，保持既有渲染契约。
 */
export function renderChartReadingHeader({
  isResult,
  isStreaming,
  ready,
  visible,
  config,
  builtinModel,
  headerActions,
  copyPrompt,
  expandControl,
  onBackToBoard,
  onRestart,
  onExport,
  onClear,
  onConfigure,
}: ChartReadingHeaderParams): React.ReactNode {
  const builtin = config.baseUrl === BUILTIN_AI_BASE_URL;
  const showChoice = builtin && !!readBuiltinAiChoice();
  const profileControl = builtin
    ? showChoice && <BuiltinAiProfileSelect disabled={isStreaming} />
    : headerActions;
  return (
    <div className="ai-chat-headbar @container flex min-h-9 shrink-0 items-center justify-between gap-2 border-b border-border/70 pb-1.5">
      <div className={MOBILE_TOPBAR_LEFT_CLASS}>
        {onBackToBoard ? (
          <MobileBackButton
            ariaLabel="返回盘面"
            onClick={onBackToBoard}
            className="min-[680px]:hidden"
          />
        ) : null}
        {onBackToBoard && !profileControl ? (
          <strong className={cn(MOBILE_TOPBAR_TITLE_CLASS, 'min-[680px]:hidden')}>AI 解读</strong>
        ) : null}
        {!showChoice && <span className={cn(
          'ai-chat-model-badge truncate text-xs font-bold text-foreground',
          onBackToBoard && 'max-[679px]:hidden',
        )}>
          {formatWebAiModelLabel(config, builtinModel)}
        </span>}
        {profileControl}
      </div>
      <div className={cn('ai-headbar-actions inline-flex shrink-0 flex-nowrap items-center gap-1',
        showChoice && '@max-[440px]:gap-0.5 @max-[440px]:[&_button]:px-1')}>
        {!isStreaming && visible.length > 0 ? (
          <>
            <Button
              id={isResult ? 'ai-start' : undefined}
              type="button"
              variant="ghost"
              size="xs"
              disabled={!ready}
              title="重新解读"
              onClick={onRestart}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span className={showChoice ? '@max-[440px]:sr-only' : undefined}>重解</span>
            </Button>
            {onExport ? (
              <Button type="button" variant="ghost" size="xs" onClick={() => onExport(visible)}>导出</Button>
            ) : null}
            <Button type="button" variant="ghost" size="xs" onClick={onClear}>清空</Button>
          </>
        ) : null}
        {copyPrompt ? (
          copyPrompt.onCopy ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label="复制提示词"
              title="复制提示词"
              disabled={copyPrompt.disabled}
              onClick={copyPrompt.onCopy}
            >
              {copyPrompt.copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
              <span className="max-[679px]:hidden @max-[440px]:hidden">{copyPrompt.copied ? '已复制' : '提示词'}</span>
            </Button>
          ) : (
            <CopyButton
              variant="ghost"
              size="xs"
              text={copyPrompt.text}
              label="提示词"
              copiedLabel="已复制"
              toastSuccess="已复制提示词"
              aria-label="复制提示词"
              disabled={copyPrompt.disabled}
              onCopied={copyPrompt.onCopied}
              className="[&_span]:max-[679px]:hidden @max-[440px]:[&_span]:hidden"
            />
          )
        ) : null}
        {onConfigure ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="配置 AI"
            title="配置 AI"
            onClick={onConfigure}
          >
            <Settings2 className="size-3.5" aria-hidden="true" />
          </Button>
        ) : null}
        {expandControl ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="live-dock-expand-btn max-[679px]:hidden"
            aria-label={expandControl.expanded ? '还原分栏' : '放大对话'}
            aria-pressed={expandControl.expanded}
            onClick={expandControl.onToggle}
          >
            {expandControl.expanded ? <Minimize2 className="size-3.5" aria-hidden="true" /> : <Maximize2 className="size-3.5" aria-hidden="true" />}
            <span className="@max-[440px]:sr-only">{expandControl.expanded ? '还原' : '放大'}</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
