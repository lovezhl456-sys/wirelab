import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
globalThis.window = { Rete: require('../vendor/rete-2.0.5.min.js') };
test.beforeEach(t =>
  t.mock.method(globalThis, 'fetch', async file => ({
    ok: true,
    json: async () => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8')),
  }))
);
const { versionName } = await import('../src/workflow/subgraphs.js');
const { SubflowVersions } = await import('../src/subflow/versions.js');
const { childCalls, callSteps } = await import('../src/history/child-calls.js');
const { refundGraph } = await import('../src/workflow/refund/flow.js');
const { runNodes } = await import('../src/workflow/runner.js');
const path = ['refund', 'receipt'];
function storage() {
  const m = new Map();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
}
function catalog() {
  const source = storage();
  return new SubflowVersions(() => source, null);
}
const receipt = g => g.nodes.find(n => n.id === 'receipt');
const format = g => g.nodes.find(n => n.id === 'format').config;
const controls = () => ({ steps: 0, node() {}, edge() {}, check() {}, delay: async () => {} });

test('草稿可试跑，发布后父流程固定调用已发布版本，刷新恢复独立草稿', async () => {
  const source = storage(),
    v = new SubflowVersions(() => source, null),
    g = refundGraph(),
    owner = receipt(g);
  const draft = structuredClone(owner.child);
  format(draft).pattern = 'V1 {{order}}';
  const first = await v.publish(path, draft, owner);
  assert.equal(first.number, 1);
  format(draft).pattern = 'V2 {{order}}';
  await v.saveDraft(path, draft);
  const reopened = new SubflowVersions(() => source, null);
  const editor = reopened.restore(refundGraph(), ['refund']);
  assert.equal(format(receipt(editor).child).pattern, 'V2 {{order}}');
  const oldRun = reopened.resolve(structuredClone(editor), ['refund']);
  const fresh = await reopened.publish(path, draft, owner);
  assert.equal(fresh.number, 2);
  assert.equal((await reopened.publish(path, draft, owner)).number, 2);
  const newRun = reopened.resolve(structuredClone(editor), ['refund']);
  const run = graph => runNodes(graph, ['receipt'], { order: 'A2048' }, controls());
  assert.equal((await run(oldRun)).text, 'V1 A2048');
  assert.equal((await run(newRun)).text, 'V2 A2048');
  assert.equal(receipt(oldRun).releaseVersion, 1);
  assert.equal(format(first.graph).pattern, 'V1 {{order}}');
  assert.equal(versionName(undefined), '版本未记录');
  assert.equal(versionName(0), '草稿');
});
test('父发布快照固定嵌套子版本，同名实验台不会串用退款版本', async () => {
  const v = catalog(),
    owner = receipt(refundGraph());
  const inner = { ...structuredClone(owner), id: 'nested' };
  const wrapper = { nodes: [inner], edges: [] };
  await v.publish([...path, inner.id], inner.child, inner);
  await v.publish(path, wrapper, owner);
  format(inner.child).pattern = '第二版';
  await v.publish([...path, inner.id], inner.child, inner);
  const first = v.resolve(refundGraph(), ['refund']);
  assert.equal(receipt(first).child.nodes[0].releaseVersion, 1);
  await v.publish(path, wrapper, owner);
  assert.equal(receipt(v.resolve(refundGraph(), ['refund'])).child.nodes[0].releaseVersion, 2);
  assert.equal(receipt(v.resolve(refundGraph(), ['lab/subflow'])).releaseVersion, 0);
});
test('空图、失效出口或写入失败不会生成发布版本', async () => {
  const v = catalog(),
    owner = receipt(refundGraph());
  await assert.rejects(v.publish(path, { nodes: [], edges: [] }, owner), /空/);
  await assert.rejects(
    v.publish(path, owner.child, { config: { packedExits: [{ node: 'lost', inner: 'out' }] } }),
    /返回节点/
  );
  assert.equal(v.read(path).versions.length, 0);
  const disabled = new SubflowVersions(
    () => ({
      getItem: () => null,
      setItem() {
        throw Error('quota');
      },
    }),
    null
  );
  await assert.rejects(disabled.publish(path, owner.child, owner), /未能保存/);
});
test('同一子流程的并行调用可区分，已完成子流程不继承父流程失败状态', () => {
  const owner = { id: 'receipt', type: 'subflow', releaseVersion: 1 };
  const graph = { nodes: [owner], edges: [], used: [] },
    inner = { nodes: [{ id: 'format', type: 'template' }], edges: [], used: [] };
  const scope = '["receipt"]',
    run = {
      state: 'error',
      scopes: { '[]': graph, [scope]: inner },
      timeline: [
        { scope: '[]', node: 'receipt', visit: 11, begin: 0, end: 8, status: '已完成' },
        { scope, node: 'format', visit: 12, call: 11, begin: 1, end: 5, status: '已完成', output: '第一份' },
        { scope, node: 'format', visit: 15, call: 14, begin: 2, end: 6, status: '已完成', output: '第二份' },
      ],
      pending: { 14: { scope: '[]', node: 'receipt', visit: 14, begin: 1, status: '执行中' } },
    };
  const [finished, interrupted] = childCalls(run);
  assert.equal(finished.status, '已完成');
  assert.equal(interrupted.status, '执行中断');
  assert.equal(callSteps(run, finished)[0].output, '第一份');
  assert.equal(callSteps(run, interrupted)[0].output, '第二份');
  const old = childCalls({ scopes: run.scopes, events: [[scope, 'old-link']] });
  assert.equal(old[0].status, '已记录内部链路');
  assert.equal(old[0].version, undefined);
});
test('损坏发布记录不覆盖原件，未调用该子流程的分支仍可执行', async () => {
  const v = new SubflowVersions(
    () => ({
      getItem: () => '{',
      setItem() {
        assert.fail('不可覆盖原数据');
      },
    }),
    null
  );
  const graph = v.resolve(v.restore(refundGraph(), ['refund']), ['refund']);
  assert.match(receipt(graph).releaseError, /格式异常/);
  await assert.rejects(runNodes(graph, ['receipt'], {}, controls()), /格式异常/);
  const data = await runNodes(graph, ['correction'], { issue: '请核对订单' }, controls());
  assert.equal(data.replyText, '请核对订单');
  await assert.rejects(v.publish(path, receipt(graph).child, receipt(graph)), /格式异常/);
});
test('早期多次调用没有访问序号时只显示合并的内部记录', () => {
  const scope = '["sub"]',
    run = {
      scopes: { '[]': { nodes: [{ id: 'sub', type: 'subflow' }] }, [scope]: { nodes: [] } },
      timeline: [
        { scope: '[]', node: 'sub', begin: 0, end: 3, status: '已完成' },
        { scope: '[]', node: 'sub', begin: 5, end: 8, status: '已完成' },
      ],
    };
  const calls = childCalls(run);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].combined, 2);
  assert.equal(calls[0].end, undefined);
});
test('发布校验期间保存的新草稿不会被较早的发布操作覆盖', async () => {
  const v = catalog(),
    owner = receipt(refundGraph()),
    newDraft = structuredClone(owner.child);
  format(newDraft).pattern = '并发保存的新草稿';
  const publishing = v.publish(path, owner.child, owner);
  await v.saveDraft(path, newDraft);
  await publishing;
  const saved = v.read(path);
  assert.equal(saved.versions.length, 1);
  assert.equal(format(saved.draft).pattern, '并发保存的新草稿');
  assert.notEqual(format(saved.versions[0].graph).pattern, format(saved.draft).pattern);
});

test('退款预览走真实父流程，分别显示通过和补件，预览及未经过样本都不写版本', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root);
  for (const [text, expected] of [
    ['A2048 已上传照片，申请退款180元', '已自动通过'],
    ['A2048 申请退款180元', '需要补充凭证'],
  ]) {
    const result = await v.preview(path, owner.child, owner, false, { root, text });
    assert.ok(result.ok, result.error);
    assert.match(result.reply, /A2048.*180/);
    assert.ok(result.reply.includes(expected) && result.reply.includes('售后客服组'));
    const live = await runNodes(
      root,
      ['refund-message'],
      { text },
      { ...controls(), action: () => () => {} }
    );
    assert.equal(result.reply, live.replyText);
  }
  const result = await v.preview(path, owner.child, owner, false, { root, text: 'A2048 查退款进度' });
  assert.match(result.error, /没有经过/);
  assert.equal(result.reply, '');
  assert.equal(v.read(path).versions.length, 0);
});
test('错误占位符带节点和文本位置，发布失败保留旧版，真实执行也会拦截', async () => {
  const v = catalog(),
    owner = receipt(refundGraph());
  await v.publish(path, owner.child, owner);
  format(owner.child).pattern = '退款 {{amunt}} 元，订单 {{ order }}，{{ }}';
  const draft = owner.child,
    result = await v.preview(path, draft, owner);
  assert.ok(!result.ok);
  const p = result.problems[0];
  assert.deepEqual(p.ids, ['receipt', 'format']);
  assert.deepEqual(
    p.issues.map(e => p.pattern.slice(e.start, e.end)),
    ['{{amunt}}', '{{ }}']
  );
  assert.ok(p.fields.includes('amount'));
  await assert.rejects(v.publish(path, draft, owner, false, { preview: result }), /amunt/);
  assert.equal(v.read(path).versions.length, 1);
  await assert.rejects(runNodes(draft, ['receive'], { order: 'A2048', amount: 0 }, controls()), /amunt/);
});
test('同一份样本会检查未走出口中的嵌套模板，不接受来自下游的字段', async () => {
  const node = (id, type, config = {}) => ({ id, type, config, x: 0, y: 0 });
  const v = catalog(),
    owner = receipt(refundGraph()),
    nested = {
      ...owner,
      id: 'nested',
      child: {
        nodes: [
          node('bad', 'template', { pattern: '{{later}}' }),
          node('set', 'assign', { key: 'later', value: '字段在后面才生成' }),
        ],
        edges: [{ id: 'inside', from: 'bad', to: 'set' }],
      },
    };
  const draft = {
    nodes: [
      node('gate', 'condition', { origin: 'flow', limit: 100 }),
      node('yes', 'template', { pattern: '正常回执 {{amount}}' }),
      nested,
    ],
    edges: [
      { id: 'y', from: 'gate', to: 'yes' },
      { id: 'n', from: 'gate', fromPort: 'else', to: 'nested' },
    ],
  };
  const result = await v.preview(path, draft, owner);
  assert.equal(result.reply, '正常回执 180');
  assert.equal(result.ok, false);
  assert.deepEqual(result.problems[0].ids, ['receipt', 'nested', 'bad']);
  assert.ok(!result.problems[0].fields.includes('later'));
  await assert.rejects(v.publish(path, draft, owner), /未通过/);
});
test('草稿、上游阈值、样本或已发布版本变化后不能使用旧预览确认', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root),
    draft = owner.child,
    opt = { root, text: 'A2048 申请退款180元' };
  const preview = await v.preview(path, draft, owner, false, opt);
  assert.ok(preview.ok);
  const publish = () => v.publish(path, draft, owner, false, { ...opt, preview });
  const previous = format(draft).pattern;
  format(draft).pattern = '其他';
  await assert.rejects(publish(), /重新预览/);
  format(draft).pattern = previous;
  root.nodes.find(n => n.id === 'risk').config.limit = 220;
  await assert.rejects(publish(), /重新预览/);
  root.nodes.find(n => n.id === 'risk').config.limit = 100;
  await assert.rejects(
    v.publish(path, draft, owner, false, { root, text: 'A1024 退款39元', preview }),
    /预览/
  );
  await publish();
  await assert.rejects(publish(), /重新预览/);
  assert.equal(v.read(path).versions.length, 1);
});
test('模板括号不完整时指出具体位置，0、false、空字符串及变量里的花括号保留原值', async () => {
  const { renderTemplate, inspectTemplate } = await import('../src/workflow/receipt-template.js'),
    n = { id: 'format', label: '回执' };
  assert.equal(
    renderTemplate('{{x}} {{y}} {{z}}{{txt}}', { x: 0, y: false, z: '', txt: '{{用户原文}}' }, n, []),
    '0 false {{用户原文}}'
  );
  for (const pattern of ['{{amount', 'amount}}', '{{}}', '{{amount.x}}', '{{{{amount}}'])
    assert.ok(inspectTemplate(pattern, () => true).issues.length, pattern);
  assert.throws(() => renderTemplate('{{constructor}}', {}, n, []), /constructor/);
  assert.throws(() => renderTemplate('{{amount}}', { amount: null }, n, []), /amount 为空/);
});
test('未走到的内层出口可引用上游另一条有效分支产生的字段', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root);
  const node = (id, type, config) => ({ id, type, config, x: 0, y: 0 });
  root.nodes.push(node('custom', 'assign', { key: 'evidenceTicket', value: '已登记' }));
  const link = root.edges.find(e => e.from === 'risk' && e.fromPort === 'else');
  link.to = 'custom';
  root.edges.push({ id: 'custom-receipt', from: 'custom', to: 'receipt' });
  owner.child = {
    nodes: [
      node('condition', 'condition', { origin: 'flow', limit: 100 }),
      node('selected', 'template', { pattern: '通过' }),
      node('other', 'template', { pattern: '{{evidenceTicket}}' }),
    ],
    edges: [
      { id: 'above', from: 'condition', to: 'selected' },
      { id: 'below', from: 'condition', fromPort: 'else', to: 'other' },
    ],
  };
  const r = await v.preview(path, owner.child, owner, false, { root });
  assert.ok(r.ok, r.error);
  assert.equal(r.reply, '通过');
  const other = await v.preview(path, owner.child, owner, false, { root, text: '订单 A1024 退款39元' });
  assert.ok(other.ok, other.error);
  assert.equal(other.reply, '已登记');
});
test('内层草稿可预览，已发布祖先固定当时的回执，直至重新发布祖先', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root),
    inner = { ...structuredClone(owner), id: 'nested', label: '内层回执' };
  owner.child = { nodes: [inner], edges: [] };
  format(inner.child).pattern = '上层已发布的回执';
  await v.publish(path, owner.child, owner, false, { root });
  format(inner.child).pattern = '内层的新回执';
  const innerPath = [...path, 'nested'],
    preview = await v.preview(innerPath, inner.child, inner, false, { root });
  assert.equal(preview.reply, '内层的新回执');
  assert.deepEqual(preview.ancestors, ['生成退款回执 v1']);
  await v.publish(innerPath, inner.child, inner, false, { root, preview });
  const live = await runNodes(
    v.resolve(structuredClone(root), ['refund']),
    ['refund-message'],
    { text: 'A2048 申请退款180元' },
    controls()
  );
  assert.equal(live.replyText, '上层已发布的回执');
});

function tieredReceipts() {
  const node = (id, type, label, config) => ({ id, type, label, config, x: 0, y: 0 });
  return {
    nodes: [
      node('gate', 'condition', '判断申请金额', { origin: 'flow', limit: 100 }),
      node('high', 'template', '大额回执', { pattern: '{{order}}：{{decision}}' }),
      node('low', 'template', '小额回执', { pattern: '小额 {{amount}} 元' }),
    ],
    edges: [
      { id: 'over', from: 'gate', fromPort: 'out', to: 'high' },
      { id: 'under', from: 'gate', fromPort: 'else', to: 'low' },
    ],
  };
}
test('首发时只跑三个真实草稿，可从批量结果发布，随后两侧相同', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root),
    draft = owner.child;
  const first = await v.compare(path, draft, owner, false, { root });
  assert.ok(first.ok, first.error);
  assert.equal(first.base, 0);
  assert.equal(v.read(path).versions.length, 0);
  assert.deepEqual(
    first.rows.map(r => r.id),
    ['evidence', 'noEvidence', 'auto']
  );
  assert.ok(first.rows.every(r => r.before === undefined && !r.diff && !r.changed));
  assert.match(first.rows[0].after.reply, /180.*已自动通过/);
  assert.match(first.rows[1].after.reply, /180.*需要补充凭证/);
  assert.match(first.rows[2].after.reply, /39.*已自动通过/);
  await v.publish(path, draft, owner, false, { root, preview: first });
  const pair = await v.compare(path, draft, owner, false, { root });
  assert.equal(pair.base, 1);
  assert.ok(pair.same && pair.rows.every(r => r.before.reply === r.after.reply && !r.diff));
});
test('只改低金额模板，仅一笔回执高亮并定位到内层节点的 text 字段', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root);
  owner.child = tieredReceipts();
  await v.publish(path, owner.child, owner, false, { root });
  owner.child.nodes[2].config.pattern = '新版小额 {{amount}} 元';
  const result = await v.compare(path, owner.child, owner, false, { root });
  assert.ok(result.ok, result.error);
  assert.deepEqual(
    result.rows.map(r => r.changed),
    [false, false, true]
  );
  const low = result.rows[2];
  assert.equal(low.before.reply, '小额 39 元');
  assert.equal(low.after.reply, '新版小额 39 元');
  assert.deepEqual(low.diff.names, ['生成退款回执', '小额回执']);
  assert.equal(low.diff.reason, '节点输出变化');
  assert.deepEqual(
    low.diff.fields.map(f => f.label),
    ['text']
  );
  assert.equal(low.diff.a.input.order, 'A1024');
  owner.child.nodes[2].config.pattern = '又改一次';
  await assert.rejects(v.publish(path, owner.child, owner, false, { root, preview: result }), /重新预览/);
});
test('选路改了但回执相同，定位不同出口；某一路执行失败也保留其余两笔回执', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root);
  owner.child = tieredReceipts();
  const [gate, high, low] = owner.child.nodes;
  high.config.pattern = low.config.pattern = '已受理';
  await v.publish(path, owner.child, owner, false, { root });
  gate.config.limit = 35;
  const reroute = await v.compare(path, owner.child, owner, false, { root });
  assert.ok(reroute.rows.every(r => !r.changed));
  assert.equal(reroute.rows[2].diff.reason, '选路变化');
  assert.deepEqual(reroute.rows[2].diff.names, ['生成退款回执', '判断申请金额']);
  gate.config.limit = 100;
  low.config.pattern = '{{amunt}}';
  const bad = await v.compare(path, owner.child, owner, false, { root });
  assert.ok(!bad.ok);
  assert.match(bad.error, /1 笔运行失败/);
  assert.equal(bad.rows[0].after.reply, '已受理');
  assert.equal(bad.rows[0].after.runError, '');
  const failure = bad.rows[2];
  assert.equal(failure.before.reply, '已受理');
  assert.equal(failure.after.reply, '');
  assert.equal(failure.diff.reason, '执行结果变化');
  assert.deepEqual(failure.diff.names, ['生成退款回执', '小额回执']);
  await assert.rejects(v.publish(path, owner.child, owner, false, { root, preview: bad }), /运行失败/);
});
test('发布版比较使用当时固定的内层版本，返回回执变化能追溯到先改变输出的赋值节点', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root),
    inner = { ...structuredClone(owner), id: 'inner', label: '内部回执' };
  owner.child = { nodes: [inner], edges: [] };
  const innerPath = [...path, inner.id];
  await v.publish(innerPath, inner.child, inner, false, { root });
  await v.publish(path, owner.child, owner, false, { root });
  inner.child.nodes.find(n => n.id === 'case').config.value = '二线组';
  await v.publish(innerPath, inner.child, inner, false, { root });
  const result = await v.compare(path, owner.child, owner, false, { root });
  const row = result.rows[0];
  assert.match(row.before.reply, /售后客服组/);
  assert.match(row.after.reply, /二线组/);
  assert.deepEqual(row.diff.names, ['生成退款回执', '内部回执', '指定经办组']);
  assert.equal(row.diff.fields[0].label, 'owner');
});
test('样本全都绕过目标时保留实际客户回复，提示覆盖不足，批量结果不能发布', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root);
  root.edges = [{ id: 'bypass', from: 'refund-message', to: 'reply' }];
  const result = await v.compare(path, owner.child, owner, false, { root });
  assert.ok(result.rows.every(r => r.after.ok && !r.after.reached && r.after.reply === r.text));
  assert.match(result.error, /均未经过/);
  await assert.rejects(v.publish(path, owner.child, owner, false, { root, preview: result }), /均未经过/);
});
test('结构损坏的草稿仍可对照已发布回执，之前通过的批量预览在另一次发布后失效', async () => {
  const v = catalog(),
    root = refundGraph(),
    owner = receipt(root);
  await v.publish(path, owner.child, owner, false, { root });
  const invalid = await v.compare(path, { nodes: [], edges: [] }, owner, false, { root });
  assert.ok(
    invalid.rows.every(r => r.before.ok && r.before.reply && r.after.runError.includes('空子流程') && !r.diff)
  );
  format(owner.child).pattern = '新回执';
  const preview = await v.compare(path, owner.child, owner, false, { root });
  await v.publish(path, owner.child, owner, false, { root });
  await assert.rejects(v.publish(path, owner.child, owner, false, { root, preview }), /重新预览/);
});
test('同一节点的并行两次调用乱序时按来路配对，变化字段仍归属正确调用', async () => {
  const { firstTraceDifference } = await import('../src/subflow/release/comparison.js');
  const step = (source, amount) => ({
    scope: '[]',
    node: 'format',
    names: ['填写回执'],
    kind: 'node',
    lineage: [['entry'], ['out', source], ['out', 'format']],
    port: 'out',
    sent: [],
    routes: [],
    input: { source },
    output: { amount },
  });
  const run = timeline => ({ timeline, scopes: { '[]': { edges: [] } } });
  const a = run([step('A', 30), step('B', 80)]),
    b = run([step('B', 80), step('A', 30)]);
  assert.equal(firstTraceDifference(a, b), null);
  b.timeline[1].output.amount = 35;
  const diff = firstTraceDifference(a, b);
  assert.equal(diff.a.input.source, 'A');
  assert.equal(diff.b.input.source, 'A');
  assert.equal(diff.fields[0].b, '35');
});
