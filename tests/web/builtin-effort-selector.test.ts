import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createMemoryStorage, setGlobal } from '../fixtures/browser';
import { createHookRunner, findProps } from './react-harness';
import { mountSingleReading } from './reading-panel-harness';
import { WebAiConfigForm } from '../../src/app/components/WebAiConfigForm';
import {
  BuiltinAiControls, BuiltinAiEffortSelect, BuiltinAiProfileSelect,
} from '../../src/app/components/shared/BuiltinAiProfileSelect';
import {
  activateBuiltinAiProfile, readBuiltinAiEffort, setWebAiMode, updateBuiltinAiProfiles,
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

const select = (tree: unknown) => {
  const props = findProps(tree, props => props['aria-label'] === '思考强度');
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

test('仅在当前模型有可选档位且符合对话能力时显示思考强度', t => {
  const render = setup(t);
  assert.ok(render({ toolsOnly: true }));
  activateBuiltinAiProfile('2');
  assert.equal(render({ toolsOnly: true }), null);
  assert.ok(render());
  updateBuiltinAiProfiles([gpt]);
  assert.equal(render(), null);
  updateBuiltinAiProfiles([{ ...deepseek, efforts: [] }]);
  assert.equal(render(), null);
  updateBuiltinAiProfiles([deepseek]);
  assert.ok(setWebAiMode('custom'));
  assert.equal(render(), null);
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
  const control = () => {
    const composer = findProps(reading.view(), p => p.inputId === 'ai-question');
    return findProps(composer?.leftAction, (_, type) => type === BuiltinAiEffortSelect);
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
