import { types } from './graph.js';
import { controlTypes } from './node-types.js';

function scene(columns, links, mobile) {
  const nodes = [];
  columns.forEach((column, rank) =>
    column.forEach(([id, type, label, config], index) => {
      const lane = index - (column.length - 1) / 2;
      nodes.push({
        id,
        type,
        label,
        config,
        x: mobile ? lane * 150 : rank * 242,
        y: mobile ? rank * 112 : lane * 114,
      });
    })
  );
  const edges = links.map(([from, to, fromPort = 'out'], i) => ({
    id: 'demo-link-' + i,
    from,
    to,
    fromPort,
    tone:
      fromPort === 'else'
        ? 'violet'
        : fromPort === 'other'
          ? 'teal'
          : types[nodes.find(n => n.id === from).type].tone,
  }));
  return { nodes, edges };
}
export function childExample(mobile) {
  return scene(
    [
      [['entry', 'message', '接收订单']],
      [['read', 'extract']],
      [['format', 'template', '组装订单摘要', { pattern: '订单 {{order}}，金额 {{amount}} 元' }]],
      [['done', 'reply', '返回摘要']],
    ],
    [
      ['entry', 'read'],
      ['read', 'format'],
      ['format', 'done'],
    ],
    mobile
  );
}
export function labExample(type, mobile) {
  const start = [['start', 'message']],
    focus = [['sample', type]],
    first = ['start', 'sample'];
  if (type === 'join') {
    return scene(
      [
        start,
        [
          ['orders', 'order'],
          ['policy', 'knowledge'],
        ],
        focus,
        [['done', 'reply', '合并回复']],
      ],
      [
        ['start', 'orders'],
        ['start', 'policy'],
        ['orders', 'sample'],
        ['policy', 'sample'],
        ['sample', 'done'],
      ],
      mobile
    );
  }
  const routes = {
    condition: ['人工复核', '自动受理'],
    classifier: ['查询物流', '售后服务', '通用咨询'],
    approval: ['批准退款', '退回补充'],
    http: ['读取订单', '处理缺失'],
  }[type];
  if (routes) {
    const keys = Object.keys(controlTypes[type].outputs);
    return scene(
      [start, focus, routes.map((label, i) => ['end-' + i, 'reply', label])],
      [first, ...keys.map((key, i) => ['sample', 'end-' + i, key])],
      mobile
    );
  }
  const end = [['done', 'reply', type === 'subflow' ? '接收返回值' : '输出结果']];
  if (type === 'assign')
    return scene(
      [
        start,
        focus,
        [['read', 'template', '读取变量', { pattern: '优先级 {{priority}}，经办人 {{owner}}' }]],
        end,
      ],
      [first, ['sample', 'read'], ['read', 'done']],
      mobile
    );
  return scene([start, focus, end], [first, ['sample', 'done']], mobile);
}
