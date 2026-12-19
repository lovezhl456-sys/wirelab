import { runNodes, sampleData } from '../../workflow/runner.js';
import { requestFields } from '../../workflow/refund/steps.js';
import { configFor } from '../../workflow/node-types.js';
import { edgesBy, levelsOf, types } from '../../workflow/graph.js';
import { inspectTemplate } from '../../workflow/receipt-template.js';

const name = n => n.label || types[n.type]?.title || n.id;
const pathKey = ids => JSON.stringify(ids);
const merge = sets => new Set(sets.flatMap(s => [...s]));
// 样本未走到的分支也要检查。按节点沿入边传递可能写出的字段，实际跑到的模板优先使用真正的入参。
const writes = {
  condition: ['amount'],
  classifier: ['category'],
  extract: ['order', 'amount'],
  template: ['text'],
  approval: ['approval'],
  loop: ['rounds', 'checked'],
  http: ['order', 'amount', 'delivery', 'error', 'status'],
  list: ['items'],
  order: ['delivery'],
  knowledge: ['policy'],
};
const refundWrites = {
  intent: ['category', 'intentPhrase', 'evidenceDeclared', 'evidencePhrase'],
  parse: ['order', 'amount', 'full', 'issue'],
  lookup: ['issue', 'amount', 'paid', 'lines'],
  policy: ['policy'],
  items: ['auditItems'],
  audit: ['checked', 'checkedTotal'],
  risk: ['decision', 'nextAction'],
  evidence: ['decision', 'nextAction'],
  review: ['decision', 'nextAction'],
  progress: ['order', 'amount', 'refundStatus', 'replyText'],
  withdraw: ['order', 'amount', 'refundStatus', 'replyText'],
  reply: ['replyText'],
  triage: ['replyText'],
  correction: ['replyText'],
};
function walkFields(graph, entry, ids, names, inspect) {
  const incoming = edgesBy(graph.edges, 'to'),
    outgoing = edgesBy(graph.edges, 'from'),
    output = new Map(),
    ends = [];
  const levels = levelsOf(
    graph.nodes.map(n => n.id),
    graph.edges
  );
  for (const node of [...graph.nodes].sort((a, b) => levels.get(a.id) - levels.get(b.id))) {
    const links = incoming.get(node.id),
      fields = links ? merge(links.map(e => output.get(e.from))) : new Set(entry);
    const path = [...ids, node.id],
      labels = [...names, name(node)];
    inspect(node, fields, path, labels);
    if (node.type === 'subflow' && node.child && !node.releaseError) {
      fields.add('text');
      for (const k of walkFields(node.child, fields, path, labels, inspect)) fields.add(k);
    } else {
      const additions = refundWrites[node.config?.refundTask] || writes[node.type] || [];
      for (const k of additions) fields.add(k);
      if (node.type === 'assign') fields.add(configFor(node).key);
    }
    output.set(node.id, fields);
    if (!outgoing.has(node.id)) ends.push(fields);
  }
  return merge(ends);
}

export async function previewSample(tree, ids, text, mobile, trace) {
  const refund = tree.nodes.find(n => n.config?.refundTask === 'entry');
  const input = refund ? { text } : { ...sampleData(), ...requestFields(text), text };
  const observed = new Map(),
    problems = new Map(),
    entry = new Set(['text']),
    targetKey = pathKey(ids);
  let reached = false,
    reply = '',
    error = '',
    approval = '';
  const io = {
    steps: 0,
    mobile,
    node() {},
    edge() {},
    check() {},
    delay: async () => {},
    action: () => () => {},
    ...trace?.hooks,
    choose: async (n, status, choices) => {
      approval = '样本审批选择了「' + choices[0][1] + '」';
      return choices[0][0];
    },
    begin(n, scope, data, frame, source, delivery) {
      trace?.begin(n, scope, data, frame, delivery);
      const path = [...scope.map(s => s.id), n.id],
        key = pathKey(path);
      if (key === targetKey) {
        reached = true;
        for (const k of Object.keys(data)) entry.add(k);
      }
      if (n.type === 'template') observed.set(key, new Set(Object.keys(data)));
    },
  };
  try {
    if (!text.trim()) throw Error('请填写客户原话。');
    const result = await runNodes(tree, [refund?.id || ids[0]], input, io);
    reply = refund ? result.replyText : result.text;
    if (typeof reply !== 'string' || !reply.trim())
      throw Error('本次样本没有生成回执，请检查返回节点和连线。');
    if (!reached && !trace) throw Error('这笔样本没有经过当前子流程，请换一笔能进入此分支的请求。');
  } catch (failure) {
    error = failure.message;
    reply = '';
    const p = failure.templateProblem;
    if (p) problems.set(pathKey(p.ids), p);
  }
  const runError = error;
  if (reached)
    walkFields(tree, new Set(Object.keys(input)), [], [], (node, fields, path, names) => {
      const key = pathKey(path);
      if (key === targetKey) for (const k of entry) fields.add(k);
      if (node.type !== 'template' || !ids.every((id, i) => path[i] === id) || problems.has(key)) return;
      const pattern = configFor(node).pattern,
        available = observed.get(key) || fields;
      const { issues } = inspectTemplate(pattern, k => available.has(k));
      if (issues.length)
        problems.set(key, {
          ids: path,
          names,
          pattern,
          issues,
          fields: [...available],
          sampled: observed.has(key),
        });
    });
  if (problems.size && !error) error = '草稿中还有未通过检查的模板字段。';
  return { ok: !error, reached, reply, error, runError, approval, problems: [...problems.values()] };
}
