import { IconLabelButton } from '../components/shared/IconLabelButton';
import { listenForPopoverDismiss } from '../components/shared/popover-dismiss';
import { ArrowUp, Check, ChevronDown, LayoutGrid, Loader2, Settings2, Square, UserCheck, UserRoundX } from 'lucide-react';
import type { AgentChatPanelProps } from '../components/AgentChatPanel';
import type { PersonalCase } from '../../web/workspace/cases-store';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/input';
import * as React from 'react';
import { cn } from '../../lib/utils';

const AiComposerControls = React.lazy(() => import('../components/shared/AiComposerControls')
  .then(({ AiComposerControls }) => ({ default: AiComposerControls })));

function ComposerCasePicker({
  cases,
  attachedCaseId,
  onSelect,
  compact,
}: {
  cases: readonly PersonalCase[];
  attachedCaseId: string | null | undefined;
  onSelect: (caseId: string | null) => void;
  compact: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [openUp, setOpenUp] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  const activeCase = React.useMemo(
    () => (attachedCaseId ? cases.find((c) => c.id === attachedCaseId) ?? null : null),
    [attachedCaseId, cases],
  );

  React.useEffect(() => {
    if (!open) return;
    return listenForPopoverDismiss(document, (target) => !rootRef.current || rootRef.current.contains(target as Node),
      () => setOpen(false));
  }, [open]);

  const handleToggle = () => {
    if (!open && triggerRef.current && typeof window !== 'undefined') {
      const rect = triggerRef.current.getBoundingClientRect();
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      setOpenUp(viewportHeight - rect.bottom < 220 && rect.top > 180);
    }
    setOpen((prev) => !prev);
  };

  return (
    <div ref={rootRef} className="relative inline-flex">
      <Button variant={null} size={null}
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="关联命造档案"
        title={activeCase?.name || '关联命造档案'}
        onClick={handleToggle}
        className={cn(
          'inline-flex h-8 items-center justify-center gap-1.5 rounded-full border px-2.5 text-[12px] font-semibold leading-none transition-colors cursor-pointer active:scale-[0.98]',
          compact && !activeCase && 'max-[679px]:w-8 max-[679px]:px-0',
          activeCase
            ? 'border-[color-mix(in_srgb,var(--accent)_32%,var(--border-soft))] bg-[var(--state-selected-surface)] text-[var(--state-selected-text)]'
            : 'border-[var(--border-soft)] bg-[var(--surface-soft)] text-[var(--text-strong)] hover:border-[var(--border-contrast)] hover:bg-[var(--state-hover-surface)]',
        )}
      >
        <UserCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
        <span className={cn('max-w-[92px] min-[680px]:max-w-[120px] truncate leading-none',
          compact && (activeCase ? 'max-[679px]:max-w-14' : 'max-[679px]:sr-only'))}>
          {activeCase ? activeCase.name : '不选档案'}
        </span>
        <ChevronDown
          className={cn(
            'h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform duration-150',
            compact && 'max-[679px]:hidden',
            open && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </Button>

      {open ? (
        <div
          role="listbox"
          aria-label="关联命造档案列表"
          className={cn(
            `ws-popover-in absolute [transform-origin:top_right]
              [animation:ws-popover-in_var(--motion-fast)_var(--ease-enter)_backwards] z-[1100] w-[220px]
              max-w-[calc(100vw-32px)] overflow-hidden rounded-xl border border-[var(--border-soft)]
              bg-[var(--surface-elevated-strong)] p-1.5 shadow-[0_14px_36px_rgba(28,22,38,0.16)]`,
            compact ? 'right-0' : 'left-0',
            openUp
              ? 'bottom-[calc(100%+6px)] origin-bottom-left'
              : 'top-[calc(100%+6px)] origin-top-left',
          )}
        >
          <div className="grid max-h-[220px] gap-0.5 overflow-y-auto">
            {[null, ...cases].map((profile) => {
              const id = profile?.id ?? null;
              const selected = (activeCase?.id ?? null) === id;
              const name = profile ? profile.name?.trim() || '未命名' : '不选档案';
              return <Button key={id ?? 'no-case'} variant={null} size={null}
                role="option" aria-selected={selected} onClick={() => {
                  setOpen(false);
                  onSelect(id);
                }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg border-0 px-2.5 py-2 text-left cursor-pointer transition-colors',
                  selected
                    ? 'bg-[var(--state-selected-surface)] text-[var(--state-selected-text)]'
                    : 'bg-transparent text-[var(--text-primary)] hover:bg-[var(--state-hover-surface)]',
                )}>
                <span aria-hidden="true" className={cn(
                  'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md',
                  profile ? 'bg-[var(--accent-soft)] text-[11px] font-extrabold text-[var(--accent-strong)]'
                    : 'bg-[var(--surface-soft)] text-[var(--text-muted)]',
                )}>
                  {profile ? name.slice(0, 1) : <UserRoundX className="h-3.5 w-3.5" aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1 grid gap-0.5">
                  <strong className="truncate text-[12px] font-bold">{name}</strong>
                  {profile?.birthText && <small className="truncate text-[10.5px] font-normal text-[var(--text-muted)]">
                    {profile.birthText}
                  </small>}
                </span>
                {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />}
              </Button>;
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AgentChatComposer({
  isHomeHero, isMobileViewport, keyboardOpen, visualBottomY, composerRef, draft, useLocalRouter, isLocalRouting, configured, isBuiltinMode, setComposerFocused, setDraft, handleSubmit, hasMessages, cases, session, onSelectAttachedCase, onOpenMobileTools, onOpenConnect, localRoutingNotice, isRunning, statusText, onStop,
}: Pick<AgentChatPanelProps,
  'cases' | 'session' | 'onSelectAttachedCase' | 'onOpenMobileTools' | 'onOpenConnect' | 'isRunning' | 'statusText' | 'onStop'
> & {
  isHomeHero: boolean;
  isMobileViewport: boolean;
  keyboardOpen: boolean;
  visualBottomY: number;
  composerRef: React.RefObject<HTMLTextAreaElement | null>;
  draft: string;
  useLocalRouter: boolean;
  isLocalRouting: boolean;
  configured: boolean;
  isBuiltinMode: boolean;
  setComposerFocused: React.Dispatch<React.SetStateAction<boolean>>;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  handleSubmit: (textOverride?: string) => Promise<void>;
  hasMessages: boolean;
  localRoutingNotice: string;
}) {
  const submit = () => {
    if (composerRef.current) composerRef.current.style.height = '';
    void handleSubmit();
  };
  const mobileHome = isMobileViewport && isHomeHero;
  const showModels = isBuiltinMode || configured;
  const disabled = useLocalRouter ? isLocalRouting : !configured;
  const placeholder = useLocalRouter ? '输入想问的事，或贴入生辰…'
    : configured ? '输入想问的事…'
    : isBuiltinMode ? '请切换到支持工具调用的站内方案，或配置自定义接口'
    : '请先在「设置 → AI 模型」配置模型后使用';
  const tools = <>
    {cases.length > 0 && (
      <ComposerCasePicker cases={cases} attachedCaseId={session.attachedCaseId}
        onSelect={onSelectAttachedCase} compact={showModels} />
    )}
    {isHomeHero && onOpenMobileTools && (
      <IconLabelButton icon={LayoutGrid} decorative variant={null} size={null}
        aria-label="更多工具" title="更多工具" onClick={onOpenMobileTools}
        className={cn('inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-content-secondary hover:bg-hover',
          showModels && 'max-[679px]:w-8 max-[679px]:px-0 max-[679px]:[&_span]:sr-only')}>
        更多工具
      </IconLabelButton>
    )}
  </>;

  return (
    <div
      data-testid={isHomeHero ? 'home-ai-composer-dock' : 'full-ai-composer-dock'}
      style={
        isMobileViewport && isHomeHero
          ? keyboardOpen
            ? {
                top: `${visualBottomY}px`,
                bottom: 'auto',
                transform: 'translate3d(0, -100%, 0)',
              }
            : {
                bottom: 'calc(52px + env(safe-area-inset-bottom, 0px))',
              }
          : undefined
      }
      className={cn(
        isHomeHero
          ? cn(
              'fixed inset-x-0 z-40 px-3 bg-gradient-to-t from-[var(--surface-base)] via-[var(--surface-base)]/95 to-transparent min-[680px]:static min-[680px]:inset-auto min-[680px]:z-auto min-[680px]:bg-none min-[680px]:p-0',
              isMobileViewport && keyboardOpen ? 'py-1.5' : 'pt-2 pb-2.5',
            )
          : 'min-[680px]:max-lg:pr-[58px]',
      )}
    >
      <div
        className={cn(
          'mx-auto w-full max-w-[780px] border border-[var(--border-soft)] bg-[var(--surface-elevated-strong)] transition-[border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] focus-within:border-[var(--border-contrast)] focus-within:shadow-[0_12px_32px_var(--accent-soft)]',
          isHomeHero
            ? 'rounded-[24px] px-4 pt-3.5 pb-2.5 shadow-[0_8px_24px_rgba(28,25,23,0.08)] min-[680px]:rounded-3xl min-[680px]:p-4 min-[680px]:shadow-[0_10px_28px_rgba(28,25,23,0.06)]'
            : 'rounded-2xl min-[680px]:rounded-3xl p-2.5 min-[680px]:p-4 shadow-[0_8px_24px_rgba(28,25,23,0.06)]',
        )}
      >
        <div className="flex min-w-0 items-start gap-1.5">
          <Textarea
            ref={composerRef}
            rows={2}
            value={draft}
            disabled={disabled}
            placeholder={placeholder}
            aria-label="输入想问的事"
            onFocus={() => setComposerFocused(true)}
            onBlur={() => setComposerFocused(false)}
            onChange={(e) => {
              setDraft(e.target.value);
              e.currentTarget.style.height = 'auto';
              const maxH = mobileHome ? 144 : 180;
              e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, maxH)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            className={cn(
              'flex-1 resize-none border-0 bg-transparent px-0 text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-0 disabled:cursor-not-allowed disabled:opacity-60',
              isHomeHero
                ? isMobileViewport && keyboardOpen
                  ? 'min-h-[48px] max-h-[144px] text-[16px] leading-[1.45] min-[680px]:min-h-[78px] min-[680px]:max-h-[180px] min-[680px]:text-[14.5px] min-[680px]:leading-relaxed'
                  : !hasMessages
                    ? 'min-h-[56px] max-h-[144px] text-[16px] leading-[1.5] min-[680px]:min-h-[78px] min-[680px]:max-h-[180px] min-[680px]:text-[14.5px] min-[680px]:leading-relaxed'
                    : 'min-h-[56px] max-h-[144px] text-[16px] leading-[1.5] min-[680px]:min-h-[68px] min-[680px]:max-h-[180px] min-[680px]:text-[14.5px] min-[680px]:leading-relaxed'
                : 'min-h-[68px] max-h-[180px] text-[14.5px] leading-relaxed',
            )}
          />
          {showModels && tools}
        </div>
        {useLocalRouter && localRoutingNotice ? (
          <p role="status" className="m-0 text-xs text-muted-foreground">{localRoutingNotice}</p>
        ) : isRunning && statusText ? (
          <p role="status" className="m-0 truncate text-xs text-muted-foreground">{statusText}</p>
        ) : null}

        <div className="mt-2 flex min-w-0 items-center gap-1.5">
          {showModels ? (
            <React.Suspense fallback={null}>
              <AiComposerControls toolsOnly={!useLocalRouter} disabled={isRunning || isLocalRouting} />
            </React.Suspense>
          ) : tools}
          {!configured && !useLocalRouter && (
            <IconLabelButton icon={Settings2} variant="secondary" size="xs" className="shrink-0 rounded-full"
              onClick={onOpenConnect}>配置 AI</IconLabelButton>
          )}
          {isRunning ? (
            <Button variant="secondary" size="icon" className="ml-auto size-8 shrink-0 rounded-full"
              aria-label="停止生成" onClick={onStop}>
              <Square className="size-3.5" aria-hidden="true" />
            </Button>
          ) : (
            <Button
              variant="primary"
              size="icon"
              className="ml-auto size-8 shrink-0 rounded-full"
              aria-label={isLocalRouting ? '生成中' : '发送'}
              disabled={disabled || !draft.trim()}
              onClick={submit}
            >
              {isLocalRouting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                : <ArrowUp className="size-4" aria-hidden="true" />}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
