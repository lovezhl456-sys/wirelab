import { edgesBy, levelsOf, types } from '../graph.js';
import { refundGraph } from './flow.js';
import { checkExits } from '../subgraphs.js';

export const builtIn = () => ({ id: '', graph: refundGraph() });
export const task = (graph, key) => graph.nodes.find(n => n.config?.refundTask === key);
export const threshold = graph => Number(task(graph, 'risk')?.config.limit ?? 100);
export const versionKey = id => 'wirelab.dialogue.graph.' + id;

function validateNodes(graph) {
  levelsOf(
    graph.nodes.map(n => n.id),
    graph.edges
  );
  for (const n of graph.nodes) {
    if (n.releaseError) throw Error(n.releaseError);
    if (n.type === 'approval') throw Error('「' + n.label + '」需要人工审批，请使用自动退款流程。');
    if (n.type === 'subflow') {
      if (!n.child?.nodes?.length) throw Error('「' + n.label + '」缺少内部流程。');
      checkExits(n, n.child);
      validateNodes(n.child);
    }
  }
}

// 多轮会话从核对订单、查询或撤销直接进入；不让缺失出口的图悄悄切回内置版本。
export function validateDialogueGraph(graph) {
  validateNodes(graph);
  const required = {
    entry: '收到客户消息',
    intent: 'AI 理解消息',
    parse: '提取订单与金额',
    lookup: '核对订单',
    risk: '需核对凭证？',
    evidence: '核对凭证声明',
    receipt: '生成退款回执',
    reply: '回复客户',
    correction: '回复待补信息',
    progress: '查询退款进度',
    withdraw: '撤销退款申请',
  };
  for (const [key, label] of Object.entries(required)) {
    if (graph.nodes.filter(n => n.config?.refundTask === key).length !== 1)
      throw Error('请检查「' + label + '」，主图需要一个此节点。');
  }
  if (!Number.isFinite(threshold(graph)) || threshold(graph) < 0) throw Error('「需核对凭证？」阈值无效。');
  const connected = (g, from, to, port) => {
    const outgoing = edgesBy(g.edges, 'from'),
      seen = new Set();
    function reaches(id) {
      if (id === to.id) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return (outgoing.get(id) || []).some(
        e => (id !== from.id || !port || (e.fromPort || 'out') === port) && reaches(e.to)
      );
    }
    if (!reaches(from.id)) throw Error('请检查「' + from.label + '」到「' + to.label + '」的连线。');
  };
  for (const [a, b, port] of [
    ['entry', 'intent'],
    ['intent', 'progress', 'progress'],
    ['intent', 'withdraw', 'withdraw'],
    ['intent', 'parse', 'service'],
    ['parse', 'lookup'],
    ['lookup', 'risk', 'out'],
    ['lookup', 'correction', 'else'],
    ['risk', 'evidence', 'out'],
    ['risk', 'receipt', 'else'],
    ['evidence', 'receipt', 'out'],
    ['evidence', 'receipt', 'else'],
    ['receipt', 'reply'],
  ])
    connected(graph, task(graph, a), task(graph, b), port);
  const child = task(graph, 'receipt').child;
  const start = child?.nodes.find(n => n.type === 'message'),
    end = child?.nodes.find(n => n.type === 'reply');
  if (!start || !end) throw Error('请检查「生成退款回执」内部的接收与返回节点。');
  connected(child, start, end);
}

// 每次访问各自保留实参和发送的边，未走过的出口只用作视觉提示。
export function dialogueTrace(nodes) {
  return {
    begin(n, scope, input, frame) {
      frame.input = input;
      frame.node = n;
      frame.scope = scope;
    },
    failed(frame, error) {
      const n = frame.node;
      nodes.push({
        id: n.id,
        visit: frame.visit,
        scope: frame.scope.map(s => s.id),
        parent: frame.scope.at(-1)?.visit,
        name: n.label || types[n.type].title,
        input: frame.input,
        failed: true,
        reason: error.message,
        sent: [],
      });
    },
    merged(frame, data) {
      frame.input = data;
    },
    iteration(frame, index, total, input, output) {
      (frame.iterations ??= []).push({ index, total, input, output });
    },
    end(n, scope, value, frame) {
      const record = {
        id: n.id,
        visit: frame.visit,
        scope: scope.map(s => s.id),
        parent: scope.at(-1)?.visit,
        name: [...scope, n].map(s => s.label || types[s.type]?.title || s.id).join(' › '),
        task: n.config?.refundTask || n.config?.sceneStep,
        iterations: frame.iterations,
        input: frame.input,
        output: value.data,
        result: value.summary,
        reason: value.reason || value.summary,
        port: value.port,
        sent: [],
        version: n.releaseVersion,
      };
      nodes.push(record);
      frame.record = record;
    },
    edge(edge, scope, frame) {
      frame.record.sent.push(edge.id);
    },
  };
}
