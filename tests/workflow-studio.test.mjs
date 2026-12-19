import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { routedPath } from '../src/canvas/routing.js';

const require = createRequire(import.meta.url);
globalThis.window = { Rete: require('../vendor/rete-2.0.5.min.js') };
const { alignRuns } = await import('../src/history/comparison.js');
const { runNodes } = await import('../src/workflow/runner.js');
const { buildGraph, snapshot } = await import('../src/workflow/graph.js');

test('邻近目标端口的障碍块仍参与直角和斜线路由', () => {
  const boxes = [
    { id: 'source', l: 278, r: 432, t: 205, b: 273 },
    { id: 'target', l: 528, r: 682, t: 77, b: 145 },
    { id: 'obstacle', l: 369, r: 523, t: 105, b: 173 },
  ];
  for (const mode of ['right', 'metro']) {
    const d = routedPath(
      { x: 432, y: 239 },
      { x: 528, y: 111 },
      boxes,
      mode,
      'right',
      'left',
      'source',
      'target'
    );
    const points = [...d.matchAll(/[ML] ([-.\d]+) ([-.\d]+)/g)].map(m => m.slice(1).map(Number));
    assert.deepEqual(points[0], [432, 239]);
    assert.deepEqual(points.at(-1), [528, 111]);
    for (let i = 1; i < points.length; i++) {
      for (let j = 0; j <= 50; j++) {
        const p = points[i].map((end, k) => points[i - 1][k] + ((end - points[i - 1][k]) * j) / 50);
        assert.ok(!(p[0] > 369 && p[0] < 523 && p[1] > 105 && p[1] < 173), '折线进入障碍块');
      }
    }
  }
});

test('子图的两个出口保留独立负载，外部汇合仅放行一次', async () => {
  const node = (id, type, config) => ({ id, type, x: 0, y: 0, config });
  const link = (id, from, to, fromPort = 'out') => ({ id, from, to, fromPort, tone: 'teal' });
  const pack = node('pack', 'subflow', {
    packedPorts: { out: '优先级', branch2: '经办组' },
    packedExits: [
      { key: 'out', node: 'p', inner: 'out' },
      { key: 'branch2', node: 'o', inner: 'out' },
    ],
  });
  pack.child = {
    nodes: [
      node('p', 'assign', { key: 'priority', value: '高' }),
      node('o', 'assign', { key: 'owner', value: '售后' }),
    ],
    edges: [],
  };
  const data = {
    nodes: [node('start', 'message'), pack, node('gate', 'join'), node('done', 'reply')],
    edges: [
      link('a', 'start', 'pack'),
      link('b', 'pack', 'gate'),
      link('c', 'pack', 'gate', 'branch2'),
      link('d', 'gate', 'done'),
    ],
  };
  const graph = snapshot(await buildGraph(data)),
    arrivals = [],
    completed = [];
  const io = {
    steps: 0,
    check() {},
    node() {},
    edge() {},
    delay: async () => {},
    begin(n, scope, input) {
      if (n.id === 'gate') arrivals.push(input);
    },
    end(n) {
      completed.push(n.id);
    },
  };
  const result = await runNodes(graph, ['start'], { text: '一次请求' }, io);
  assert.equal(arrivals.length, 2);
  assert.equal(arrivals.filter(x => x.priority === '高').length, 1);
  assert.equal(arrivals.filter(x => x.owner === '售后').length, 1);
  assert.equal(completed.filter(id => id === 'done').length, 1);
  assert.equal(result.priority, '高');
  assert.equal(result.owner, '售后');
});

test('早期记录仍可重放已有连线，缺失字段保持未知', () => {
  const run = {
    events: [['[]', 'e']],
    scopes: {
      '[]': {
        nodes: [{ id: 'from', type: 'ask' }],
        edges: [{ id: 'e', from: 'from', to: 'to', fromPort: 'out' }],
        choices: {},
      },
    },
  };
  const [frame] = alignRuns(run, null);
  assert.equal(frame.node, 'from');
  assert.deepEqual(frame.a.sent, ['e']);
  assert.equal(frame.a.legacy, true);
  assert.equal(frame.a.input, undefined);
  assert.equal(frame.a.begin, undefined);
});

test('互相独立的并行步骤完成顺序变化不触发首个分歧', () => {
  const edge = (from, to) => ({ id: from + to, from, to, fromPort: 'out' });
  const edges = [edge('start', 'a'), edge('start', 'b'), edge('a', 'join'), edge('b', 'join')];
  const step = node => ({
    scope: '[]',
    node,
    kind: 'node',
    port: 'out',
    sent: edges.filter(e => e.from === node).map(e => e.id),
  });
  const r = {
    state: 'complete',
    timeline: ['start', 'a', 'b', 'join'].map(step),
    scopes: { '[]': { nodes: [], edges, used: edges.map(e => e.id), choices: {} } },
  };
  assert.equal(
    alignRuns(r, { ...r, timeline: ['start', 'b', 'a', 'join'].map(step) }).filter(f => f.split).length,
    0
  );
});
test('停在发线前的运行不误判成分歧，实际发出的不同出口则会停', () => {
  const edges = ['out', 'else'].map(port => ({ id: port, from: 'check', fromPort: port, to: 'reply' }));
  const run = (port, sent) => ({
    scopes: { '[]': { nodes: [], edges, used: sent, choices: {} } },
    timeline: [{ scope: '[]', node: 'check', kind: 'node', port, sent }],
  });
  assert.equal(alignRuns(run('out', ['out']), run('else', []))[0].split, false);
  assert.equal(alignRuns(run('out', ['out']), run('else', ['else']))[0].split, true);
});

test('封装保持原图不变，把共同触发的两条返线接回独立端口', async () => {
  const { packSelection } = await import('../src/workflow/graph.js');
  const nodes = ['a', 'b', 'c', 'j'].map((id, i) => ({ id, type: i === 3 ? 'join' : 'ask', x: i, y: 0 }));
  const edge = (from, to) => ({ id: from + to, from, to, fromPort: 'out' });
  const before = { nodes, edges: [edge('a', 'b'), edge('a', 'c'), edge('b', 'j'), edge('c', 'j')] };
  const copy = structuredClone(before),
    { node, graph } = packSelection(before, new Set(['b', 'c']), '两条支路');
  assert.deepEqual(before, copy);
  assert.equal(node.config.packedExits.length, 2);
  assert.equal(graph.edges.length, 3);
  await buildGraph(graph);
  assert.throws(() => packSelection(before, new Set(['j']), '错误选区'));
  node.child.nodes.pop();
  await assert.rejects(
    runNodes(graph, ['a'], {}, { steps: 0, check() {}, node() {}, edge() {}, delay: async () => {} }),
    /返回节点或端口已移除/
  );
});
