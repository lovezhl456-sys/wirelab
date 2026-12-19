import { types } from '../graph.js';

export const refundSamples = {
  evidence: '订单 A2048 的收纳盒有裂痕，已附破损照片，想退款 180 元。',
  noEvidence: '订单 A2048 的收纳盒有裂痕，还没提供照片，想退款 180 元。',
  auto: '订单 A1024 想退 39 元，请帮我处理。',
  missing: '我想申请退款 50 元，应该怎么处理？',
  progress: '订单 A2048，我之前申请退款 180 元，已提供照片，现在想查退款进度。',
  withdraw: '订单 A2048，我之前申请了退款，现在请撤销这笔退款申请。',
};
export const refundEntry = 'refund-message';
export const releaseSamples = [
  { id: 'evidence', label: 'A2048 · 180 元 · 已附凭证' },
  { id: 'noEvidence', label: 'A2048 · 180 元 · 未附凭证' },
  { id: 'auto', label: 'A1024 · 39 元 · 小额退款' },
];
export const refundHints = {
  route: ['申请 · 查询 · 撤销', '按本次留言的诉求选路。新退款进入金额核对，进度查询和撤销各有独立出口。'],
  parse: [
    '订单号与申请金额',
    '读取原话中的订单号和退款金额。客户明确要求全额退款时，查询订单后以实付金额补全。',
  ],
  lookup: ['校验本地订单', '从本地样本查询提取到的订单号，检查申请金额与实付金额。信息有误时走失败出口。'],
  policy: ['取得售后规则', '与商品明细并行，读取退款规则并将结果发往汇合节点。'],
  items: ['逐行整理商品', '与退款规则并行，读取本单的商品名称和金额，将清单发往汇合节点。'],
  barrier: ['等待两路到齐', '订单明细和退款规则都到达后，合并两路变量并继续。'],
  audit: ['遍历本单商品', '每次核对一项商品，累计金额并与本单实付金额核对。轮数由订单明细决定。'],
  risk: ['申请金额 ≥ 阈值', '达到阈值时检查本条消息中的凭证说明，低于阈值则自动通过。'],
  evidence: [
    '本次消息中的凭证声明',
    '按入口提取的声明自动选路。客户明确说明已提供凭证则通过，否则在此次回复中请求补充。',
  ],
  review: ['等待通过或退回', '从头运行至此后暂停。用客户留言下方的按钮决定是否通过。'],
  receipt: ['调用回执子流程', '父流程将订单、金额和审批决定传给内层模板。可进入子流程修改回执。'],
};
export function refundGraph(legacy = false) {
  const nodes = [],
    edges = [];
  function add(id, type, label, x, y, docks, config = {}) {
    nodes.push({
      id,
      type,
      label,
      x: Math.round(x * 222),
      y: Math.round(y * 119),
      config: { ...config, docks, caption: refundHints[id]?.[0] },
    });
  }
  function wire(from, to, fromPort = 'out') {
    const src = nodes.find(n => n.id === from);
    edges.push({
      id: 'rf-' + from + '-' + fromPort + '-' + to,
      from,
      to,
      fromPort,
      tone: fromPort === 'else' ? 'violet' : types[src.type].tone,
    });
  }
  add(
    refundEntry,
    'message',
    legacy ? '客户留言' : '收到客户消息',
    0,
    0,
    { out: 'right' },
    { refundTask: 'entry' }
  );
  add(
    'route',
    'classifier',
    legacy ? '识别退款诉求' : 'AI 理解消息',
    1,
    0,
    { in: 'left', out: 'bottom', service: 'right', other: 'bottom' },
    { refundTask: 'intent', portLabels: { service: '退款' } }
  );
  if (!legacy) {
    const route = nodes.at(-1).config;
    route.outputs = { progress: '查进度', out: '物流', service: '新申请', other: '其他', withdraw: '撤销' };
    route.portLabels = route.outputs;
    Object.assign(route.docks, { progress: 'top', withdraw: 'top' });
    add('progress', 'reply', '查询退款进度', 0.28, -0.95, { in: 'bottom' }, { refundTask: 'progress' });
    add('withdraw', 'reply', '撤销退款申请', 1.82, -0.95, { in: 'bottom' }, { refundTask: 'withdraw' });
    wire('route', 'progress', 'progress');
    wire('route', 'withdraw', 'withdraw');
  }
  add('parse', 'extract', '提取订单与金额', 2, 0, { in: 'left', out: 'right' }, { refundTask: 'parse' });
  add(
    'lookup',
    'http',
    '核对订单',
    3,
    0,
    { in: 'left', out: 'bottom', else: 'right' },
    { refundTask: 'lookup' }
  );
  add('correction', 'reply', '回复待补信息', 4, 0, { in: 'left' }, { refundTask: 'correction' });
  add('triage', 'reply', '回复其他咨询', 1, 1.12, { in: 'top' }, { refundTask: 'triage' });
  add(
    'policy',
    'knowledge',
    '读取退款规则',
    2.44,
    1.18,
    { in: 'top', out: 'bottom' },
    { refundTask: 'policy' }
  );
  add('items', 'list', '整理订单明细', 3.56, 1.18, { in: 'top', out: 'bottom' }, { refundTask: 'items' });
  add('barrier', 'join', '等待两路结果', 3, 2.35, { in: 'top', out: 'left' });
  add('audit', 'loop', '逐项核对明细', 1.63, 2.35, { in: 'right', out: 'left' }, { refundTask: 'audit' });
  add(
    'risk',
    'condition',
    legacy ? '金额需要复核？' : '需核对凭证？',
    0.3,
    2.35,
    { in: 'right', out: 'bottom', else: 'bottom' },
    { origin: 'flow', limit: 100, refundTask: 'risk' }
  );
  if (legacy)
    add(
      'review',
      'approval',
      '人工审批',
      0,
      3.62,
      { in: 'top', out: 'right', else: 'right' },
      { refundTask: 'review' }
    );
  else
    add(
      'evidence',
      'condition',
      '核对凭证声明',
      0,
      3.62,
      { in: 'top', out: 'right', else: 'right' },
      { refundTask: 'evidence', portLabels: { out: '已提供', else: '待补充' } }
    );
  add(
    'receipt',
    'subflow',
    '生成退款回执',
    1.65,
    3.62,
    { in: 'left', out: 'right' },
    { refundTask: 'receipt' }
  );
  add('reply', 'reply', '回复客户', 3, 3.62, { in: 'left' }, { refundTask: 'reply' });
  // 用实际子图生成回执；在画布里进入子流程后可修改模板。
  nodes.find(n => n.id === 'receipt').child = {
    nodes: [
      { id: 'receive', type: 'message', label: '接收审核结果', x: 0, y: 0 },
      {
        id: 'case',
        type: 'assign',
        label: '指定经办组',
        x: 216,
        y: 0,
        config: { key: 'owner', value: '售后客服组' },
      },
      {
        id: 'format',
        type: 'template',
        label: '填写回执',
        x: 432,
        y: 0,
        config: {
          pattern: '订单 {{order}} 的 {{amount}} 元退款申请{{decision}}。{{nextAction}} —— {{owner}}',
        },
      },
      { id: 'return', type: 'reply', label: '返回回执', x: 648, y: 0 },
    ],
    edges: [
      ['receive', 'case'],
      ['case', 'format'],
      ['format', 'return'],
    ].map(([from, to], i) => ({ id: 'receipt-' + i, from, to, tone: 'teal' })),
  };
  wire(refundEntry, 'route');
  wire('route', 'parse', 'service');
  wire('route', 'triage', 'out');
  wire('route', 'triage', 'other');
  wire('parse', 'lookup');
  wire('lookup', 'correction', 'else');
  wire('lookup', 'policy');
  wire('lookup', 'items');
  wire('policy', 'barrier');
  wire('items', 'barrier');
  wire('barrier', 'audit');
  wire('audit', 'risk');
  const check = legacy ? 'review' : 'evidence';
  wire('risk', check);
  wire('risk', 'receipt', 'else');
  wire(check, 'receipt');
  wire(check, 'receipt', 'else');
  wire('receipt', 'reply');
  return { nodes, edges };
}

export function riskNodes(graph) {
  return graph.nodes.flatMap(node => [
    ...(node.config?.refundTask === 'risk' ? [node] : []),
    ...(node.child ? riskNodes(node.child) : []),
  ]);
}
