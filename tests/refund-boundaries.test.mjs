import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
globalThis.window = { Rete: require('../vendor/rete-2.0.5.min.js') };
const { runNodes } = await import('../src/workflow/runner.js');
const { buildGraph } = await import('../src/workflow/graph.js');
const { refundGraph, refundEntry } = await import('../src/workflow/refund/flow.js');
const { DebugClock } = await import('../src/workflow/debug-clock.js');

function controls(extra = {}) {
  return { steps: 0, check() {}, node() {}, edge() {}, delay: async () => {}, ...extra };
}
const fixtures = JSON.parse(readFileSync(new URL('../fixtures/refund-orders.json', import.meta.url)));
async function refund(text, t) {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => fixtures }));
  const steps = [];
  const data = await runNodes(
    refundGraph(),
    [refundEntry],
    { text },
    controls({
      end(n, s, r) {
        steps.push(n.id);
      },
    })
  );
  return { data, steps };
}
for (const sample of [
  ['等于阈值检查凭证', 'A2048 退款 100 元，已附照片', '已自动通过', 'evidence'],
  ['低于阈值直接放行', 'A2048 退款 99.99 元', '已自动通过', 'risk'],
  ['全额按实付金额', 'A2048 想全额退款，已提供照片', '已自动通过', 'evidence'],
  ['未知订单提示补充', 'A9999 退款 10 元', null, 'correction'],
  ['超过实付金额', 'A2048 退款 268.01 元', null, 'correction'],
  ['负退款金额', 'A2048 退款 -1 元', null, 'correction'],
  ['畸形千位分隔不截成一元', 'A2048 退款 1,20 元', null, 'correction'],
  ['科学记数法不截成一元', 'A2048 退款 1e2 元', null, 'correction'],
  ['不接受精度过高的微额', 'A2048 退款 0.00000001 元', null, 'correction'],
  ['多订单不取第一笔', 'A2048 和 A1024 都退款 80 元', null, 'correction'],
  ['实付不推断为申请金额', 'A2048 实付268元，我想退款', null, 'correction'],
  ['中文小数与全角订单', '订单Ａ２０４８退款一百零二点五元，已附照片', '已自动通过', 'evidence'],
  ['取消请求进入咨询', '订单 A2048 不退款，我问配送', '物流', 'triage'],
  ['补交声明后采用新的凭证状态', 'A2048 退款180元，之前没有照片，现在已经上传照片', '已自动通过', 'evidence'],
]) {
  test(sample[0], async t => {
    const [, text, outcome, last] = sample,
      { data, steps } = await refund(text, t);
    assert.ok(steps.includes(last), steps.join(' → '));
    assert.ok(data.replyText);
    if (last === 'correction') {
      assert.ok(data.issue);
      assert.ok(!steps.includes('risk'));
    } else if (last === 'triage') assert.equal(data.category, outcome);
    else assert.equal(data.decision, outcome);
  });
}
const node = (id, type, config) => ({ id, type, config, x: 0, y: 0 });
const edge = (from, to, fromPort = 'out') => ({ id: from + fromPort + to, from, to, fromPort });
test('并行支路携带的旧字段不会抹掉另一支路的新值', async () => {
  const g = {
    nodes: [
      node('entry', 'message'),
      node('left', 'assign', { key: 'owner', value: '售后' }),
      node('right', 'assign', { key: 'priority', value: '高' }),
      node('gate', 'join'),
      node('done', 'reply'),
    ],
    edges: [
      edge('entry', 'left'),
      edge('entry', 'right'),
      edge('left', 'gate'),
      edge('right', 'gate'),
      edge('gate', 'done'),
    ],
  };
  const r = await runNodes(g, ['entry'], { owner: '旧经办组', priority: '普通' }, controls());
  assert.deepEqual(r, { owner: '售后', priority: '高' });
});
test('两个末端同时修改同一字段时按编排顺序合并', async () => {
  const g = {
    nodes: [
      node('e', 'message'),
      node('long', 'knowledge'),
      node('a', 'assign', { key: 'owner', value: 'A' }),
      node('b', 'assign', { key: 'owner', value: 'B' }),
    ],
    edges: [edge('e', 'long'), edge('long', 'a'), edge('e', 'b')],
  };
  assert.equal((await runNodes(g, ['e'], {}, controls())).owner, 'B');
});
test('重复事件、循环和悬空端口不进入已安装的图', async () => {
  const nodes = [node('a', 'ask'), node('b', 'ask')];
  for (const edges of [
    [edge('a', 'b'), edge('a', 'b')],
    [edge('a', 'b'), edge('b', 'a')],
    [edge('a', 'missing')],
    [edge('a', 'b', 'bad')],
  ]) {
    await assert.rejects(buildGraph({ nodes, edges }));
  }
});
test('暂停中取消会释放计时器和排队事件', async () => {
  const controller = new AbortController(),
    clock = new DebugClock(controller.signal, () => {});
  clock.pause();
  const timer = clock.delay(10000),
    queued = clock.event(() => assert.fail('取消后不应放行'));
  controller.abort();
  await Promise.all([assert.rejects(timer), assert.rejects(queued)]);
  assert.equal(clock.queue.length, 0);
  assert.equal(clock.timers.size, 0);
});
test('等待选择时取消会清理所有按钮，已取消的下一轮不会创建按钮', async () => {
  const { waitForChoice } = await import('../src/workflow/runner.js'),
    controller = new AbortController(),
    removed = [];
  const options = [
    ['out', '通过'],
    ['else', '退回'],
  ];
  const wait = waitForChoice(controller.signal, options, label => () => removed.push(label));
  controller.abort();
  await assert.rejects(wait, { name: 'AbortError' });
  assert.deepEqual(removed, ['通过', '退回']);
  await assert.rejects(
    waitForChoice(controller.signal, options, () => assert.fail('失效按钮')),
    { name: 'AbortError' }
  );
});
test('拒绝缺少标识的节点、连线与无效的转向点', async () => {
  const nodes = [node('a', 'ask'), node('b', 'ask')];
  await assert.rejects(buildGraph({ nodes: [node('', 'ask')], edges: [] }), /标识/);
  for (const extra of [
    { id: '' },
    { points: [null] },
    { points: [{ x: NaN, y: 20 }] },
    { points: 'broken' },
  ]) {
    await assert.rejects(buildGraph({ nodes, edges: [{ ...edge('a', 'b'), ...extra }] }), /无效/);
  }
});

test('手动送达等待两路且只汇合一次', async () => {
  const nodes = [node('L', 'ask'), node('R', 'ask'), node('gate', 'join'), node('done', 'reply')];
  const entered = [],
    waiting = [];
  const io = controls({
    choose: async () => {},
    begin: n => entered.push(n.id),
    partial: (_, __, names) => waiting.push(names),
  });
  const r = await runNodes(
    { nodes, edges: [edge('L', 'gate'), edge('R', 'gate'), edge('gate', 'done')] },
    ['gate'],
    {},
    io,
    [],
    'gate'
  );
  assert.equal(entered.filter(id => id === 'done').length, 1);
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].length, 1);
  assert.deepEqual(r, { L: '已到达', R: '已到达' });
});
test('缺少一路的汇合明确失败，不放行下游', async () => {
  const graph = {
    nodes: [node('a', 'ask'), node('b', 'ask'), node('join', 'join')],
    edges: [edge('a', 'join'), edge('b', 'join')],
  };
  await assert.rejects(runNodes(graph, ['a'], {}, controls()), /1 \/ 2/);
});
test('超过递归深度时停止，空子流程和不存在的入口可诊断', async () => {
  let graph = { nodes: [node('a', 'ask')], edges: [] };
  for (let i = 0; i < 14; i++) graph = { nodes: [{ ...node('s', 'subflow'), child: graph }], edges: [] };
  await assert.rejects(runNodes(graph, ['s'], {}, controls()), /上限/);
  await assert.rejects(runNodes({ nodes: [], edges: [] }, [], {}, controls()), /入口/);
  await assert.rejects(runNodes({ nodes: [], edges: [] }, ['lost'], {}, controls()), /不存在/);
});
test('金额冲突或未支持的金额单位要客户补充', async t => {
  for (const msg of [
    'A2048 退款180元、退款80元',
    'A2048 退款1万元',
    'A2048 退款一百百元',
    'A2048 退款80元或180元',
    'A2048 退款10美元',
    'A2048 退款1元5角',
    'A2048 全额退款80元',
    'A2048 不要求全额退款',
  ]) {
    const { data } = await refund(msg, t);
    assert.ok(data.issue, msg);
    assert.equal(data.decision, undefined);
  }
});
test('明确的中文数位、小数和否定全额保留正确金额', async () => {
  const { requestFields } = await import('../src/workflow/refund/steps.js');
  for (const [text, amount] of [
    ['二百六十八', 268],
    ['两百零一', 201],
    ['十二点五', 12.5],
    ['一千零一十', 1010],
    ['一万零六', 10006],
  ]) {
    assert.equal(requestFields('退款' + text + '元').amount, amount);
  }
  assert.deepEqual(requestFields('A2048 不要全额退款，只退80元'), {
    order: 'A2048',
    amount: 80,
    full: false,
  });
});
test('缓存样本在请求失败后可以重试，停止的调用不会读取缓存', async t => {
  const { readFixture } = await import('../src/workflow/refund/steps.js');
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () =>
    ++requests > 1 ? { ok: true, json: async () => ({ local: 1 }) } : { ok: false }
  );
  await assert.rejects(readFixture('unit-retry'), /样本加载失败/);
  assert.deepEqual(await readFixture('unit-retry'), { local: 1 });
  await readFixture('unit-retry');
  assert.equal(requests, 2);
  await assert.rejects(readFixture('unit-retry', AbortSignal.abort()), { name: 'AbortError' });
});
