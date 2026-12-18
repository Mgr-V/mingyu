import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createMemoryStorage, setGlobal } from '../fixtures/browser';
import { streamAgentCompletion, streamChat } from '../../src/ai';
import { createHookRunner, findProps } from './react-harness';
import { mountSingleReading } from './reading-panel-harness';
import { WebAiConfigForm } from '../../src/app/components/WebAiConfigForm';
import { AiComposerControls } from '../../src/app/components/shared/AiComposerControls';
import { AiFollowupComposer } from '../../src/app/components/shared/AiReadingBlocks';
import {
  BuiltinAiControls, BuiltinAiEffortSelect, BuiltinAiProfileSelect,
} from '../../src/app/components/shared/BuiltinAiProfileSelect';
import {
  activateBuiltinAiProfile, readBuiltinAiEffort, readWebAiConfig, setWebAiMode, updateBuiltinAiProfiles,
  type BuiltinAiProfile,
} from '../../src/web/web-ai';

const gpt: BuiltinAiProfile = {
  id: '1', name: 'GPT', model: 'gpt-5.4', tools: true, efforts: ['none', 'low', 'medium', 'high', 'xhigh'],
};
const deepseek: BuiltinAiProfile = {
  id: '2', name: 'DeepSeek', model: 'deepseek-v4-pro', tools: false, efforts: ['none', 'high', 'max'],
};

function setup(t: TestContext, profiles: BuiltinAiProfile[] = [gpt, deepseek]) {
  setGlobal(t, 'window', Object.assign(new EventTarget(), { localStorage: createMemoryStorage() }));
  assert.ok(setWebAiMode('builtin', true));
  updateBuiltinAiProfiles(profiles);
  const runner = createHookRunner();
  t.after(() => {
    runner.dispose();
    updateBuiltinAiProfiles([]);
  });
  return (props: Parameters<typeof BuiltinAiEffortSelect>[0] = {}) =>
    runner.render(() => BuiltinAiEffortSelect(props));
}

const select = (tree: unknown, label = '思考强度') => {
  const props = findProps(tree, props => props['aria-label'] === label);
  assert.ok(props);
  return props;
};

test('单方案在设置中也提供思考强度，明确提示时间和费用', async t => {
  const form = createHookRunner();
  t.after(form.dispose);
  const render = setup(t, [gpt]);
  setGlobal(t, 'fetch', async () => Response.json({ available: true, profiles: [gpt] }));
  const settings = () => form.render(() => WebAiConfigForm({}));
  settings();
  await setImmediate();
  const props = findProps(settings(), (_, type) => type === BuiltinAiControls);
  assert.ok(props?.fullWidth);
  const controls = BuiltinAiControls({ fullWidth: true });
  const profile = createHookRunner();
  t.after(profile.dispose);
  assert.equal(profile.render(() => BuiltinAiProfileSelect({ fullWidth: true })), null);
  const field = render(findProps(controls, (_, type) => type === BuiltinAiEffortSelect));
  assert.equal(select(field).value, 'default');
  assert.deepEqual(select(field).options.map((item: { label: string }) => item.label),
    ['默认', '关闭', '低', '中', '高', '超高']);
  assert.ok(findProps(field, p => typeof p.children === 'string' && /时间.*费用/.test(p.children)));
});

test('思考强度随方案切换，禁用、过期及不支持的选择均不写入', t => {
  const render = setup(t);
  const first = select(render());
  first.onValueChange('xhigh');
  assert.equal(readBuiltinAiEffort(), 'xhigh');
  const busy = select(render({ disabled: true }));
  assert.ok(busy.disabled);
  busy.onValueChange('low');
  assert.equal(readBuiltinAiEffort(), 'xhigh');
  activateBuiltinAiProfile('2');
  const second = select(render());
  assert.deepEqual(second.options.map((item: { value: string }) => item.value), ['default', 'none', 'high', 'max']);
  assert.equal(second.value, 'default');
  first.onValueChange('high');
  second.onValueChange('low');
  assert.equal(readBuiltinAiEffort(), 'default');
  second.onValueChange('max');
  assert.equal(select(render()).value, 'max');
  activateBuiltinAiProfile('1');
  assert.equal(select(render()).value, 'xhigh');
  select(render()).onValueChange('default');
  assert.equal(readBuiltinAiEffort(), 'default');
});

test('不支持工具对话时隐藏强度，未知型号仅提供思考参数格式', t => {
  const render = setup(t);
  assert.ok(render({ toolsOnly: true }));
  activateBuiltinAiProfile('2');
  assert.equal(render({ toolsOnly: true }), null);
  assert.ok(render());
  updateBuiltinAiProfiles([gpt]);
  assert.equal(render(), null);
  updateBuiltinAiProfiles([{ ...deepseek, efforts: [] }]);
  assert.equal(findProps(render(), p => p['aria-label'] === '思考强度'), undefined);
  assert.equal(select(render(), '思考参数格式').triggerLabel, '思考 · 自动');
  updateBuiltinAiProfiles([deepseek]);
  assert.ok(setWebAiMode('custom'));
  assert.equal(render(), null);
});

test('中转别名手动选格式后可随时调档，默认不传参数，解读和工具对话都带上所选格式', async t => {
  const render = setup(t, [{ id: '1', name: '日常', model: 'gateway/Custom AI', tools: true }]);
  const format = () => select(render({ fullWidth: true }), '思考参数格式');
  const levels = () => select(render()).options.map((item: { value: string }) => item.value);
  const sent: Record<string, unknown>[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, '/api/ai/chat');
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ choices: [{ message: { content: '模拟回复' }, finish_reason: 'stop' }] });
  };
  const messages = [{ role: 'user' as const, content: '测试' }];
  const ask = () => streamChat(readWebAiConfig(), messages, () => {}, undefined, fetcher);
  assert.equal(format().value, 'auto');
  select(render(), '思考参数格式').onValueChange('gpt');
  assert.equal(format().value, 'gpt');
  assert.deepEqual(levels(), ['default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  await ask();
  select(render()).onValueChange('xhigh');
  assert.equal(readWebAiConfig().builtinEffortApi, 'gpt');
  await ask();
  format().onValueChange('deepseek');
  assert.deepEqual(levels(), ['default', 'none', 'low', 'high', 'max']);
  assert.equal(select(render()).value, 'default');
  select(render({ toolsOnly: true })).onValueChange('none');
  await streamAgentCompletion(readWebAiConfig(), messages, [], {}, undefined, fetcher);
  format().onValueChange('auto');
  assert.equal(select(render(), '思考参数格式').value, 'auto');
  await ask();
  assert.deepEqual(sent.map(({ effortApi, effort, agent }) => [effortApi, effort, agent]), [
    [undefined, undefined, undefined], ['gpt', 'xhigh', undefined],
    ['deepseek', 'none', true], [undefined, undefined, undefined],
  ]);
  assert.ok(sent.every(body => body.profileId === '1' && !Object.hasOwn(body, 'model')));
});

test('手动格式按方案和原始型号隔离，禁用或已过期的选择不能覆盖新设置', t => {
  const alias = { id: '2', name: '中转', model: 'model-a', tools: false };
  const render = setup(t, [gpt, alias, { ...alias, id: '3' }]);
  const format = (disabled = false) => select(render({ fullWidth: true, disabled }), '思考参数格式');
  assert.equal(findProps(render({ fullWidth: true }), p => p['aria-label'] === '思考参数格式'), undefined);
  activateBuiltinAiProfile('2');
  format(true).onValueChange('deepseek');
  assert.equal(format().value, 'auto');
  format().onValueChange('gpt');
  select(render()).onValueChange('high');
  assert.equal(render({ toolsOnly: true }), null);
  activateBuiltinAiProfile('3');
  assert.equal(format().value, 'auto');
  activateBuiltinAiProfile('2');
  assert.equal(format().value, 'gpt');
  assert.equal(select(render()).value, 'high');
  const previous = format();
  updateBuiltinAiProfiles([{ ...alias, model: 'model-b' }]);
  previous.onValueChange('deepseek');
  assert.equal(format().value, 'auto');
  assert.equal(readBuiltinAiEffort(), 'default');
  assert.equal(readWebAiConfig().builtinEffortApi, undefined);
});

test('单盘首次解读默认不指定强度，追问读取刚切换的等级，生成时禁用选择', async t => {
  const render = setup(t, [gpt]);
  const sent: Record<string, unknown>[] = [];
  setGlobal(t, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/ai/status') return Response.json({ available: true, profiles: [gpt] });
    assert.equal(url, '/api/ai/chat');
    sent.push(JSON.parse(String(init.body)));
    const frame = { choices: [{ delta: { content: '模拟解读' }, finish_reason: 'stop' }] };
    return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const reading = mountSingleReading(t, '模拟盘面');
  const input = createHookRunner();
  t.after(input.dispose);
  const control = () => {
    const composer = findProps(reading.view(), p => p.inputId === 'ai-question')!;
    const tree = input.render(() => AiFollowupComposer(composer as Parameters<typeof AiFollowupComposer>[0]));
    return findProps(tree, (_, type) => type === AiComposerControls);
  };
  reading.start();
  assert.equal(control()?.disabled, true);
  await setImmediate();
  assert.equal(control()?.disabled, false);
  select(render()).onValueChange('high');
  reading.ask('继续解读');
  await setImmediate();
  assert.equal(sent.length, 2);
  assert.ok(!Object.hasOwn(sent[0], 'effort'));
  assert.equal(sent[1].effort, 'high');
});
