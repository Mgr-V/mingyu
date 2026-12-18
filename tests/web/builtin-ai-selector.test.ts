import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createElement } from 'react';
import { createMemoryStorage, setGlobal } from '../fixtures/browser';
import { createHookRunner, findProps } from './react-harness';
import { mountSingleReading } from './reading-panel-harness';
import { loadStoredSingleReadings } from '../../src/web/workspace/single-reading-storage';
import { WebAiConfigForm } from '../../src/app/components/WebAiConfigForm';
import { BuiltinAiProfileSelect } from '../../src/app/components/shared/BuiltinAiProfileSelect';
import { renderChartReadingHeader } from '../../src/app/components/shared/chart-reading-header';
import {
  activateBuiltinAiProfile, getActiveBuiltinAiProfile, isChatAgentConfigured, readWebAiConfig,
  saveWebAiProfile, setWebAiMode, updateBuiltinAiProfiles,
} from '../../src/web/web-ai';

const first = { id: '1', name: '日常', model: 'model-a', tools: false };
const second = { id: '2', name: '问答', model: 'model-b', tools: true };

function setup(t: TestContext) {
  setGlobal(t, 'window', Object.assign(new EventTarget(), { localStorage: createMemoryStorage() }));
  assert.ok(setWebAiMode('builtin', true));
  updateBuiltinAiProfiles([first, second]);
  const runner = createHookRunner();
  t.after(() => {
    runner.dispose();
    updateBuiltinAiProfiles([]);
  });
  return (options: Parameters<typeof BuiltinAiProfileSelect>[0] = {}) =>
    runner.render(() => BuiltinAiProfileSelect(options));
}

test('站内选择器切换当前方案，生成中禁止切换，切回自定义时保留设备配置', t => {
  const render = setup(t);
  const local = { baseUrl: 'https://local.example/v1', model: 'local-model', apiKey: 'local-key' };
  saveWebAiProfile(local);
  assert.equal(render(), null);
  assert.ok(setWebAiMode('builtin', true));
  const select = () => findProps(render({ fullWidth: true }), props => !!props.onValueChange)!;
  assert.equal(select().value, '1');
  assert.deepEqual(select().options.map((option: { label: string }) => option.label),
    ['日常 · model-a', '问答 · model-b']);
  select().onValueChange('2');
  assert.equal(select().value, '2');
  assert.equal(readWebAiConfig().builtinProfileId, '2');
  const busy = findProps(render({ disabled: true }), props => !!props.onValueChange)!;
  assert.equal(busy.disabled, true);
  busy.onValueChange('1');
  assert.equal(getActiveBuiltinAiProfile()?.id, '2');
  assert.ok(setWebAiMode('custom'));
  assert.equal(render(), null);
  assert.deepEqual(readWebAiConfig(), local);
});

test('工具对话仅提供可使用工具的方案，用户选择前不会自动切到其他模型', t => {
  const render = setup(t);
  const select = findProps(render({ toolsOnly: true }), props => !!props.onValueChange)!;
  assert.equal(select.value, '');
  assert.deepEqual(select.options, [{ value: '2', label: 'model-b · 问答' }]);
  assert.equal(isChatAgentConfigured(), false);
  select.onValueChange('2');
  assert.equal(isChatAgentConfigured(), true);
  select.onValueChange('1');
  assert.equal(getActiveBuiltinAiProfile()?.id, '2');
});

test('方案被移除后展示可操作的提示，即使只剩一个方案也必须主动切换', t => {
  const render = setup(t);
  activateBuiltinAiProfile('2');
  assert.equal(render({ recoveryOnly: true }), null);
  updateBuiltinAiProfiles([first]);
  const recovery = render({ recoveryOnly: true });
  assert.match(findProps(recovery, props => props.role === 'status')?.children, /请重新选择/);
  const select = findProps(recovery, props => !!props.onValueChange)!;
  assert.equal(select.value, '');
  assert.equal(getActiveBuiltinAiProfile(), undefined);
  select.onValueChange('1');
  assert.equal(getActiveBuiltinAiProfile()?.id, '1');
  assert.equal(findProps(render(), props => !!props.onValueChange)?.triggerLabel, first.model);
  assert.equal(render({ recoveryOnly: true }), null);
});

test('单盘与实时解读头部不重复显示模型菜单，内置模式不混入自定义操作', t => {
  setup(t);
  const header = (isResult: boolean) => renderChartReadingHeader({
    isResult, isStreaming: true, ready: true, config: readWebAiConfig(), visible: [],
    headerActions: createElement('span', { title: 'local' }), onRestart() {}, onClear() {},
  });
  for (const isResult of [true, false]) {
    const builtin = header(isResult);
    assert.equal(findProps(builtin, (_, type) => type === BuiltinAiProfileSelect), undefined);
    assert.equal(findProps(builtin, props => props.title === 'local'), undefined);
  }
  assert.ok(setWebAiMode('custom'));
  const custom = header(true);
  assert.ok(findProps(custom, props => props.title === 'local'));
  assert.equal(findProps(custom, (_, type) => type === BuiltinAiProfileSelect), undefined);
});

test('菜单展示完整型号与方案名，按钮区分同名模型，旧菜单不能切换到新供应商', t => {
  const render = setup(t);
  updateBuiltinAiProfiles([{ ...first, model: 'a/GPT-6.3 Astra' }, { ...second, model: 'b/GPT-6.3 Astra' }]);
  const select = () => findProps(render(), props => !!props.onValueChange)!;
  const old = select();
  assert.equal(old.triggerLabel, '1 · GPT-6.3 Astra');
  assert.deepEqual(old.options.map((o: { label: string }) => o.label), ['a/GPT-6.3 Astra · 日常', 'b/GPT-6.3 Astra · 问答']);
  old.onValueChange('2');
  assert.equal(select().triggerLabel, '2 · GPT-6.3 Astra');
  updateBuiltinAiProfiles([first, second]);
  old.onValueChange('1');
  assert.equal(getActiveBuiltinAiProfile()?.id, '2');
});

test('首轮解读和追问使用各自选择的站内方案，已发送的消息保留原方案与模型', async t => {
  const render = setup(t);
  const sent: string[] = [];
  setGlobal(t, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/ai/status') return Response.json({ available: true, profiles: [first, second] });
    assert.equal(url, '/api/ai/chat');
    sent.push(JSON.parse(String(init?.body)).profileId);
    const chunk = { choices: [{ delta: { content: '测试回复' }, finish_reason: 'stop' }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const reading = mountSingleReading(t, '测试命盘');
  reading.start();
  await setImmediate();
  const select = findProps(render(), props => !!props.onValueChange)!;
  select.onValueChange('2');
  reading.ask('继续追问');
  await setImmediate();
  assert.deepEqual(sent, ['1', '2']);
  const messages = loadStoredSingleReadings()[0]?.messages;
  assert.deepEqual(messages?.map(message => message.model), ['日常 · model-a', undefined, '问答 · model-b']);
});

test('内置方案状态迟到时保留正在执行的自定义接口测试', async t => {
  const runner = createHookRunner();
  t.after(runner.dispose);
  setup(t);
  saveWebAiProfile({ baseUrl: 'https://local.example/v1', model: 'local-model', apiKey: 'local-key' });
  const pending = Promise.withResolvers<Response>();
  let signal: AbortSignal | undefined;
  setGlobal(t, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/ai/status') return Response.json({ available: true, profiles: [first] });
    signal = init.signal ?? undefined;
    return pending.promise;
  });
  const render = () => runner.render(() => WebAiConfigForm({}));
  const button = findProps(render(), props => typeof props.onClick === 'function' &&
    !!findProps(props.children, child => child.children === '测试连通'));
  assert.ok(button);
  const task = button.onClick();
  await setImmediate();
  assert.equal(signal?.aborted, false);
  pending.resolve(Response.json({ data: [{ id: 'local-model' }] }));
  await task;
  assert.match(findProps(render(), props => props.role === 'status')?.children, /连通正常/);
});
