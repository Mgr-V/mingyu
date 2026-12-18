import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { createMemoryStorage, setGlobal } from '../fixtures/browser';
import { AgentChatPanel } from '../../src/app/components/AgentChatPanel';
import { FortuneAiReportSection } from '../../src/app/components/fortune/FortuneAiReportSection';
import { ChartAiReadingPanel } from '../../src/app/components/shared/ChartAiReadingPanel';
import { TimeReverseResultPanel } from '../../src/app/components/time-reverse/TimeReverseResultPanel';
import { createEmptyAgentSession } from '../../src/web/web-agent-storage';
import {
  activateBuiltinAiProfile, getActiveBuiltinAiProfile, saveWebAiProfile, setBuiltinAiEffort, setWebAiMode,
  updateBuiltinAiProfiles, type BuiltinAiProfile,
} from '../../src/web/web-ai';
import { createEmptyTimeReverseDraft } from '../../src/web/workspace/time-reverse';

const noop = () => {};
const gpt: BuiltinAiProfile = {
  id: '1', name: '日常', model: 'GPT-6.3 Astra', tools: false, efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
};
const ds: BuiltinAiProfile = {
  id: '2', name: '对话', model: 'DeepSeek V4 Pro', tools: true, efforts: ['none', 'low', 'high', 'max'],
};

function setup(t: TestContext, profiles: BuiltinAiProfile[]) {
  setGlobal(t, 'window', Object.assign(new EventTarget(), {
    innerWidth: 390, innerHeight: 844, matchMedia: () => ({ matches: true }), localStorage: createMemoryStorage(),
  }));
  assert.ok(setWebAiMode('builtin', true));
  updateBuiltinAiProfiles(profiles);
  assert.ok(setBuiltinAiEffort('high'));
  t.after(() => updateBuiltinAiProfiles([]));
}

function checkToolbar(html: string, model: string, disabled = false, toolsOnly = false) {
  const [before, footer] = html.split('</textarea>');
  assert.ok(footer);
  assert.match(footer, /aria-label="模型设置"/);
  assert.doesNotMatch(before, /aria-label="(?:切换模型|切换对话模型|思考强度)"/);
  const controls = footer.match(/<button\b[^>]*role="combobox"[^>]*>.*?<\/button>/gs) ?? [];
  assert.equal(controls.length, 2);
  assert.ok(controls[0].includes(toolsOnly ? 'aria-label="切换对话模型"' : 'aria-label="切换模型"'));
  assert.ok(controls[0].replace(/<[^>]+>/g, '').includes(model), model);
  assert.ok(controls[1].includes('aria-label="思考强度"'));
  for (const button of controls) assert.equal(button.includes('disabled=""'), disabled, button);
  return controls[1];
}

test('单一内置模型在单盘和实时解读的输入框内显示真实型号与已选强度', t => {
  setup(t, [gpt]);
  for (const variant of ['result', 'dock'] as const) {
    const html = renderToStaticMarkup(createElement(ChartAiReadingPanel, { variant, prompt: '模拟排盘' }));
    assert.match(checkToolbar(html, gpt.model), /思考\s*·\s*高/);
  }
});

test('运势和时辰逆推追问框均能切换模型，计算或生成中锁定两个菜单', t => {
  setup(t, [gpt, ds]);
  const common = { followupDraft: '', onChangeFollowupDraft: noop, onStopStreaming: noop, onSendFollowup: noop, aiStatus: '' };
  const messages = [{ role: 'assistant' as const, content: '模拟回复' }];
  for (const busy of [false, true]) {
    const fortune = renderToStaticMarkup(createElement(FortuneAiReportSection, {
      ...common, aiReady: true, promptText: '运势', computing: busy, aiStreaming: false,
      aiMessages: messages, onGenerateReport: noop, onClearReport: noop,
    }));
    const reverse = renderToStaticMarkup(createElement(TimeReverseResultPanel, {
      ...common, outputSectionRef: { current: null }, generatedPrompt: '逆推', webAiEnabled: true, aiConfigured: true,
      aiModelName: gpt.model, isStreaming: busy, isComputing: false, visibleMessages: messages, streamingContent: '',
      onStartAiFromPrompt: noop, onApplyShichen: noop, candidatesResult: null, draftKnown: createEmptyTimeReverseDraft().known,
    }));
    for (const html of [fortune, reverse]) checkToolbar(html, gpt.model, busy);
  }
});

test('首页和独立对话在输入框内加载菜单，独立对话不会自动改用其他工具模型', async t => {
  setup(t, [gpt, ds]);
  const render = async (variant: 'home-hero' | 'full-page', isRunning = false) => {
    const stream = await renderToReadableStream(createElement(AgentChatPanel, {
      variant, session: createEmptyAgentSession(), cases: [], isRunning, statusText: '',
      onSendMessage: noop, onStop: noop, onNewChat: noop, onSelectAttachedCase: noop,
      onOpenConnect: noop, onOpenVisualResult: noop, onApplyLocalAgentRecommendation: noop,
    }));
    await stream.allReady;
    return new Response(stream).text();
  };
  checkToolbar(await render('home-hero'), gpt.model);
  const unavailable = await render('full-page');
  assert.match(unavailable, /aria-label="切换对话模型"/);
  assert.doesNotMatch(unavailable, /aria-label="思考强度"/);
  assert.equal(getActiveBuiltinAiProfile()?.id, gpt.id);
  activateBuiltinAiProfile(ds.id);
  assert.match(checkToolbar(await render('full-page'), ds.model, false, true), /思考\s*·\s*默认/);
  checkToolbar(await render('full-page', true), ds.model, true, true);

  saveWebAiProfile({ baseUrl: 'https://example.invalid/v1', model: 'custom-model', apiKey: 'fixture-key' });
  const custom = await render('full-page');
  assert.match(custom.split('</textarea>')[1], /aria-label="切换模型配置"/);
  assert.doesNotMatch(custom, /思考强度|fixture-key/);
});
