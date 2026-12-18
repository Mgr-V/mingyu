import * as React from 'react';
import type { SynastryRelationship } from '../../systems/focus-presets';
import type { InspirationContextMode, InspirationMethod } from '../../web/workspace/inspiration-library-data';
import type { ChartFollowUp } from './shared/AiReadingBlocks';
import { ChartAiReadingPanel, type ChartReadingCopyAction, type ChartReadingExpandAction } from './shared/ChartAiReadingPanel';
import {
  buildChartReadingMarkdown,
  buildRecordReadingKey,
  clearChartReadingMemory,
  exportChartReadingMarkdown,
  hashReadingFingerprint,
  readChartReadingMemoryWithFallback,
  saveChartReadingMemory,
} from './shared/chart-reading-persistence';

export type SingleChartFollowUpItem = ChartFollowUp;

export { buildChartReadingMarkdown as buildMarkdownExport };

export interface SingleChartAiPanelProps {
  prompt: string;
  recordId?: string;
  followUps?: readonly SingleChartFollowUpItem[];
  method: InspirationMethod;
  mode?: InspirationContextMode;
  compatRelationship?: SynastryRelationship;
  onConfigure: () => void;
  onBackToBoard?: () => void;
  copyPrompt?: ChartReadingCopyAction;
  expandControl?: ChartReadingExpandAction;
  initialQuestion?: string;
  autoStartToken?: number;
  autoStartPending?: boolean;
  onAutoStartConsumed?: (token: number) => void;
  children?: React.ReactNode;
}

export function SingleChartAiPanel({
  prompt, recordId, followUps, method, mode, compatRelationship, onConfigure,
  onBackToBoard, copyPrompt, expandControl,
  initialQuestion, autoStartToken, autoStartPending, onAutoStartConsumed,
  children,
}: SingleChartAiPanelProps) {
  const promptKey = prompt ? hashReadingFingerprint(prompt) : '';
  const [stableSignature, setStableSignature] = React.useState(promptKey);
  React.useEffect(() => {
    if (promptKey) setStableSignature(promptKey);
  }, [promptKey]);
  const recordKey = buildRecordReadingKey(recordId);
  const readingKey = recordKey || promptKey;
  const memory = React.useMemo(
    () => readChartReadingMemoryWithFallback(recordKey, promptKey),
    [promptKey, recordKey],
  );

  return (
    <ChartAiReadingPanel
      variant="result"
      readingKey={readingKey}
      boardSignature={stableSignature || undefined}
      prompt={prompt}
      followUps={followUps}
      initialReading={memory}
      onConfigure={onConfigure}
      onBackToBoard={onBackToBoard}
      copyPrompt={copyPrompt}
      expandControl={expandControl}
      initialQuestion={initialQuestion}
      autoStartToken={autoStartToken}
      autoStartPending={autoStartPending}
      onAutoStartConsumed={onAutoStartConsumed}
      inspiration={{ method, mode, compatRelationship }}
      onClear={(clearKey) => {
        const res = clearChartReadingMemory(clearKey ?? readingKey);
        if (recordKey && promptKey && recordKey !== promptKey) {
          void clearChartReadingMemory(promptKey);
        }
        return res;
      }}
      onSave={(savedMemory, saveKey) => saveChartReadingMemory(saveKey ?? readingKey, savedMemory)}
      onExport={exportChartReadingMarkdown}
    >
      {children}
    </ChartAiReadingPanel>
  );
}
