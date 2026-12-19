// 节点与端口共用这份定义，示例、拖线和执行按同一个端口键选路。
const dify = 'https://docs.dify.ai/en/cloud/use-dify/nodes/';
const n8n = 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.';
const flowise = 'https://docs.flowiseai.com/using-flowise/agentflowv2';
export const controlTypes = {
  condition: {
    title: '条件分支',
    role: '金额 ≥ 阈值',
    icon: 'branch',
    tone: 'amber',
    outputs: { out: '是', else: '否' },
    source: dify + 'ifelse',
    fields: [
      ['amount', '试算金额', 'number', 180, 0, 100000],
      ['origin', '金额来源', 'select', 'manual', { manual: '使用试算金额', flow: '读取上游 amount' }],
      ['limit', '复核阈值', 'number', 100, 0, 100000],
    ],
  },
  join: {
    title: '并行汇合',
    role: '等待所有输入',
    icon: 'join',
    tone: 'blue',
    source: n8n + 'merge/',
    fields: [],
  },
  loop: {
    title: '循环',
    role: '逐轮核对记录',
    icon: 'cycle',
    tone: 'violet',
    source: dify + 'loop',
    fields: [['rounds', '最多核对几轮', 'number', 3, 1, 8]],
  },
  subflow: {
    title: '子流程',
    role: '调用订单摘要',
    icon: 'subflow',
    tone: 'teal',
    source: n8n + 'executeworkflow/',
    fields: [['text', '传入的原话', 'text', '订单 A1024 需要退款 86 元']],
  },
  classifier: {
    title: '问题分类器',
    role: '物流 / 售后 / 其他',
    icon: 'classify',
    tone: 'violet',
    outputs: { out: '物流', service: '售后', other: '其他' },
    source: dify + 'question-classifier',
    fields: [['text', '客户问题', 'text', '我的快递到哪了？']],
  },
  extract: {
    title: '参数提取',
    role: '文本 → 字段',
    icon: 'extract',
    tone: 'blue',
    source: dify + 'parameter-extractor',
    fields: [['text', '客户原话', 'text', '订单 A1024 需要退款 86 元']],
  },
  template: {
    title: '模板转换',
    role: '变量 → 回复',
    icon: 'template',
    tone: 'amber',
    source: dify + 'template',
    fields: [['pattern', '回复模板', 'text', '订单 {{order}} 已受理，处理金额 {{amount}} 元。']],
  },
  assign: {
    title: '变量赋值',
    role: '写入流程变量',
    icon: 'assign',
    tone: 'teal',
    source: dify + 'variable-assigner',
    fields: [
      ['key', '变量名', 'select', 'priority', { priority: 'priority · 优先级', owner: 'owner · 经办人' }],
      ['value', '写入值', 'text', '优先跟进'],
    ],
  },
  http: {
    title: 'HTTP 请求',
    role: '本地响应回放',
    icon: 'http',
    tone: 'blue',
    outputs: { out: '成功', else: '失败' },
    source: n8n + 'httprequest/',
    fields: [['order', '查询订单', 'select', 'A1024', { A1024: 'A1024 · 存在', A9999: 'A9999 · 缺失' }]],
  },
  list: {
    title: '列表操作',
    role: '筛选与排序',
    icon: 'list',
    tone: 'amber',
    source: dify + 'list-operator',
    fields: [
      ['items', '金额列表（逗号分隔）', 'text', '16, 86, 120, 86'],
      ['op', '处理方式', 'select', 'unique', { unique: '去重', sort: '金额降序', filter: '筛出 ≥ 80' }],
    ],
  },
  approval: {
    title: '人工审批',
    role: '暂停，等待决定',
    icon: 'approve',
    tone: 'violet',
    outputs: { out: '通过', else: '退回' },
    source: flowise,
    fields: [],
  },
};
export function configFor(n) {
  return {
    ...Object.fromEntries(controlTypes[n.type].fields.map(([key, , , value]) => [key, value])),
    ...n.config,
  };
}
export const outputSlots = node =>
  node?.config?.packedPorts ||
  node?.config?.outputs ||
  controlTypes[node?.type || node]?.outputs || { out: '输出' };
export function slotFraction(type, key = 'out') {
  const keys = Object.keys(outputSlots(type));
  return keys.length === 1 ? 0.5 : (Math.max(0, keys.indexOf(key)) + 0.5) / keys.length;
}
