/// <reference path="../../types/browser.d.ts" />
import { controlTypes, outputSlots } from './node-types.js';
export const types = {
  ...controlTypes,
  message: { title: '客户消息', role: '对话入口', icon: 'message', tone: 'teal' },
  intent: { title: '意图识别', role: '大模型', icon: 'brain', tone: 'violet' },
  knowledge: { title: '知识检索', role: '知识库', icon: 'book', tone: 'blue' },
  order: { title: '订单查询', role: '业务工具', icon: 'database', tone: 'amber' },
  reply: { title: '生成回复', role: '对话输出', icon: 'send', tone: 'teal' },
  ask: { title: '追问订单号', role: '问答节点', icon: 'question', tone: 'amber' },
};

const seeds = [
  ['message', 'message', 36, 210, 16, 15],
  ['intent', 'intent', 278, 205, 16, 115],
  ['knowledge', 'knowledge', 528, 77, 16, 231],
  ['order', 'order', 528, 308, 212, 231],
  ['reply', 'reply', 790, 205, 113, 351],
  ['ask', 'ask', 280, 450, 212, 42],
];
export function example(mobile) {
  return {
    nodes: seeds.map(([id, type, x, y, mx, my]) => ({ id, type, x: mobile ? mx : x, y: mobile ? my : y })),
    edges: [
      ['message', 'intent', 'teal'],
      ['intent', 'knowledge', 'violet'],
      ['intent', 'order', 'amber'],
      ['knowledge', 'reply', 'blue'],
      ['order', 'reply', 'teal'],
    ].map(([from, to, tone], i) => ({ id: 'link-' + i, from, to, tone })),
  };
}
export const uid = prefix => prefix + '-' + crypto.randomUUID();
export function edgesBy(edges, field) {
  const groups = new Map();
  for (const edge of edges) {
    if (!groups.has(edge[field])) groups.set(edge[field], []);
    groups.get(edge[field]).push(edge);
  }
  return groups;
}
// 验证拓扑，并返回每个节点距入口的最长层数。编辑、布局和历史流量共用这一个定义。
export function levelsOf(ids, edges) {
  const degree = new Map(Array.from(ids, id => [id, 0])),
    outgoing = edgesBy(edges, 'from'),
    levels = new Map();
  for (const e of edges) {
    if (!degree.has(e.from) || !degree.has(e.to)) throw Error('连线指向不存在的节点');
    degree.set(e.to, degree.get(e.to) + 1);
  }
  const queue = [];
  for (const [id, n] of degree)
    if (!n) {
      queue.push(id);
      levels.set(id, 0);
    }
  for (const id of queue)
    for (const e of outgoing.get(id) || []) {
      levels.set(e.to, Math.max(levels.get(e.to) || 0, levels.get(id) + 1));
      const n = degree.get(e.to) - 1;
      degree.set(e.to, n);
      if (!n) queue.push(e.to);
    }
  if (queue.length !== degree.size) throw Error('连接会形成环路');
  return levels;
}
function validPorts(a, b, key) {
  return (
    a && b && a !== b && a.type !== 'reply' && b.type !== 'message' && Object.hasOwn(outputSlots(a), key)
  );
}
export function connectionIssue(nodes, edges, from, to, key = 'out') {
  if (from === to) return { reason: '环路', message: '同一节点不能连回自己，会形成环路。' };
  if (
    !validPorts(
      nodes.find(n => n.id === from),
      nodes.find(n => n.id === to),
      key
    )
  )
    return { reason: '端口', message: '该端口已失效或不能接收此连接。' };
  const outgoing = edgesBy(edges, 'from');
  const existing = outgoing.get(from)?.find(e => e.to === to && (e.fromPort || 'out') === key);
  if (existing) return { reason: '重复', message: '这两个端口已经连接。', edge: existing.id };
  const stack = [to],
    seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === from) return { reason: '环路', message: '这条线会形成环路，请选择其他下游节点。' };
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of outgoing.get(id) || []) stack.push(e.to);
  }
  return null;
}
export const canConnect = (nodes, edges, from, to, key = 'out') =>
  !connectionIssue(nodes, edges, from, to, key);
// 用一个暂存的 Rete NodeEditor 组装完整变更，成功后再把新图交给界面。
export async function buildGraph(data) {
  const { NodeEditor, ClassicPreset } = window.Rete;
  const socket = new ClassicPreset.Socket('客服流程');
  const editor = new NodeEditor();
  const records = new Map();
  for (const item of data.nodes) {
    if (
      typeof item?.id !== 'string' ||
      !item.id ||
      records.has(item.id) ||
      !Object.hasOwn(types, item.type) ||
      !Number.isFinite(item.x) ||
      !Number.isFinite(item.y)
    )
      throw Error('节点标识、类型或坐标无效');
    const definition = types[item.type];
    const n = new ClassicPreset.Node(definition.title);
    Object.assign(n, item);
    if (n.type !== 'message') n.addInput('in', new ClassicPreset.Input(socket, '输入', true));
    if (n.type !== 'reply')
      for (const [key, label] of Object.entries(outputSlots(n)))
        n.addOutput(key, new ClassicPreset.Output(socket, label, true));
    await editor.addNode(n);
    records.set(n.id, n);
  }
  levelsOf(records.keys(), data.edges);
  const seen = new Set(),
    ids = new Set();
  for (const e of data.edges) {
    const key = JSON.stringify([e.from, e.fromPort || 'out', e.to]);
    if (
      typeof e.id !== 'string' ||
      !e.id ||
      !validPorts(records.get(e.from), records.get(e.to), e.fromPort || 'out') ||
      seen.has(key) ||
      ids.has(e.id)
    )
      throw Error('连线标识、端口无效或连线重复');
    if (
      e.points &&
      (!Array.isArray(e.points) || !e.points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y)))
    )
      throw Error('转向点坐标无效');
    seen.add(key);
    ids.add(e.id);
    const link = new ClassicPreset.Connection(
      records.get(e.from),
      e.fromPort || 'out',
      records.get(e.to),
      'in'
    );
    link.id = e.id;
    link.tone = e.tone;
    link.points = structuredClone(e.points || []);
    await editor.addConnection(link);
  }
  const nodes = editor.getNodes();
  const edges = editor.getConnections().map(e => ({
    id: e.id,
    from: e.source,
    fromPort: e.sourceOutput,
    to: e.target,
    tone: e.tone,
    points: e.points,
  }));
  return { editor, nodes, edges, byId: records };
}
export function snapshot(graph) {
  return structuredClone({
    nodes: graph.nodes.map(({ id, type, x, y, label, config, child }) => ({
      id,
      type,
      x,
      y,
      label,
      config,
      child,
    })),
    edges: graph.edges,
  });
}
export function splitEdge(next, edgeId, nodeId, segment = 0) {
  const e = next.edges.find(edge => edge.id === edgeId);
  const n = next.nodes.find(node => node.id === nodeId);
  if (
    !e ||
    !n ||
    n.type === 'message' ||
    n.type === 'reply' ||
    next.edges.some(link => link.from === nodeId || link.to === nodeId)
  )
    return false;
  next.edges = next.edges.filter(link => link.id !== edgeId);
  next.edges.push(
    {
      id: uid('link'),
      from: e.from,
      fromPort: e.fromPort,
      to: nodeId,
      tone: e.tone,
      points: e.points?.slice(0, segment),
    },
    { id: uid('link'), from: nodeId, to: e.to, tone: e.tone, points: e.points?.slice(segment) }
  );
  return true;
}

// 把选区收为可独立执行的子图。相同的上游触发一次，每种内部返回保留独立出口。
export function packSelection(before, ids, label) {
  const nodes = before.nodes.filter(n => ids.has(n.id));
  if (nodes.length < 2) throw Error('请选择至少两个节点，或点「选中示例」。');
  if (!label.trim()) throw Error('请给子图起一个名字。');
  if (nodes.some(n => n.type === 'message' || n.type === 'reply'))
    throw Error('请保留主流程的入口和回复节点。');
  const inner = [],
    outside = [],
    incoming = [],
    outgoing = [];
  for (const e of before.edges) {
    const from = ids.has(e.from),
      to = ids.has(e.to);
    (from ? (to ? inner : outgoing) : to ? incoming : outside).push(e);
  }
  const internalInputs = new Set(inner.map(e => e.to)),
    entries = nodes.filter(n => !internalInputs.has(n.id)),
    roots = new Set(entries.map(n => n.id));
  const sourceKey = e => JSON.stringify([e.from, e.fromPort || 'out']);
  const sources = new Map(incoming.map(e => [sourceKey(e), e]));
  if (
    incoming.some(e => !roots.has(e.to)) ||
    entries.some(n => n.type === 'join') ||
    (roots.size > 1 && sources.size > 1)
  )
    throw Error('这组节点有独立的外部输入，请将共同上游或汇合节点一起选入。');
  if (incoming.length && entries.some(n => !incoming.some(e => e.to === n.id)))
    throw Error('包含未接入的独立入口，请调整选区。');
  const id = uid('subflow'),
    child = { nodes, edges: inner },
    ports = {},
    bindings = new Map(),
    edges = [...outside];
  for (const e of sources.values()) edges.push({ ...e, to: id, points: [] });
  for (const e of outgoing) {
    const source = sourceKey(e),
      inner = e.fromPort || 'out';
    if (!bindings.has(source)) {
      const n = nodes.find(n => n.id === e.from),
        key = bindings.size ? 'branch' + (bindings.size + 1) : 'out';
      bindings.set(source, { key, node: n.id, inner });
      ports[key] =
        (n.label || types[n.type].title) + ' · ' + (n.config?.portLabels?.[inner] || outputSlots(n)[inner]);
    }
    edges.push({ ...e, from: id, fromPort: bindings.get(source).key, points: [] });
  }
  const config = { caption: nodes.length + ' 个内部节点' };
  if (bindings.size) Object.assign(config, { packedExits: [...bindings.values()], packedPorts: ports });
  const node = { id, type: 'subflow', label: label.trim(), x: nodes[0].x, y: nodes[0].y, child, config };
  return { node, graph: { nodes: [...before.nodes.filter(n => !ids.has(n.id)), node], edges } };
}
