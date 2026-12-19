import { active, q } from './steps.js';

// 操作完成后检查业务结果，点击或发出请求本身不能通过本步。
function decisionIs(divergence, routeA, routeB) {
  const decision = q('.trial-content[data-divergence]')?.dataset;
  return decision?.divergence === divergence && decision.routeA === routeA && decision.routeB === routeB;
}
const expectedValue = value => ({ value, test: (_api, target) => target?.value === value });

export function connected(graph) {
  return graph.edges.some(e => e.from === 'ask' && e.to === 'order' && (e.fromPort || 'out') === 'out');
}
export function validReply(turn, index) {
  const workflow = turn?.events?.find(e => e.id === 'workflow')?.data;
  if (!workflow || turn.failed || turn.round !== index + 1 || !Array.isArray(workflow.nodes)) return false;
  if (index === 0) return workflow.step === 'order' && !workflow.nodes.length;
  const fields = turn.memory?.fields || {};
  return (
    fields.amount?.value === 180 &&
    fields.amount.round === 1 &&
    fields.order?.value === 'A2048' &&
    fields.order.round === 2 &&
    workflow.outcome === '需要补充凭证' &&
    workflow.nodes.some(n => n.task === 'evidence' && n.port === 'else')
  );
}

export const request = {
  id: 'request',
  test: ({ turns }) => validReply(turns()[0], 0),
  next: '提出退款',
  target: '[data-example=request]',
  title: '先提出退款',
  help: '点「提出退款」。客户说了金额，还没说订单号，看看客服会怎么问。',
};
export const order = {
  id: 'order',
  test: ({ turns }) => validReply(turns()[1], 1),
  next: '补订单号',
  target: '[data-example=order]',
  title: '再补充订单号',
  help: '点「补充订单号」。客服会沿用第一轮的 180 元，核对是否需要照片。',
};

export const starterCourses = {
  wire: {
    topic: 'cables',
    layout: 'wire',
    title: '亲手连一条线',
    icon: 'magnet',
    color: 'teal',
    time: '30 秒',
    intro: '试试端口吸附、握手和撤销。',
    finish: '你连通了两个端口，又把它们还原了。正式画布上的撤销历史保持不变。',
    steps: [
      {
        id: 'snap',
        test: ({ board }) => board.options.mode === 'snap',
        next: '启用吸附',
        target: '[data-mode=snap]',
        title: '选中「端口吸附」',
        help: '先切换交互模式。拉线靠近可连接的端口时，线头会自动靠过去。',
      },
      {
        id: 'wire',
        test: ({ board }) => connected(board.graph),
        next: '连接端口',
        target: '.node[data-id=ask] .port[data-dir=out]',
        end: '.node[data-id=order] .port[data-dir=in]',
        title: '把「追问订单号」接到「订单查询」',
        help: '从 ① 拖到 ②，看到握手后松开。也可以依次点两个端口。',
      },
      {
        id: 'undo',
        test: ({ board }, _target, original) =>
          !board.back.length && JSON.stringify(board.graph.edges) === original,
        next: '撤销连线',
        target: '#undo',
        title: '接好了！现在试试撤销',
        help: '点高亮的撤销箭头。刚才添加的那条线会消失，原来的 5 条线保留。',
      },
    ],
  },
  refund: {
    topic: 'strategy',
    layout: 'dialogue',
    title: '同一笔退款，两种结果',
    icon: 'branch',
    color: 'violet',
    time: '90 秒',
    intro: '只改一个数字，看两条路线在哪里分开。',
    finish: '同样申请 180 元，A 达到 100 元门槛，要补照片。B 的门槛是 220 元，直接模拟通过。',
    steps: [
      request,
      order,
      {
        id: 'fork',
        test: () => q('#trial-dialog[open] [data-kind=flow]'),
        opens: true,
        next: '另试一版',
        target: '#turn-fork',
        title: '保留原会话，另试一版',
        help: '第二轮要求补照片。点「从这里另试」，用同一条消息试另一种处理方式。',
      },
      {
        id: 'flow',
        test: () => active('[data-kind=flow]') && q('[data-guide=limit]')?.value === '100',
        next: '换流程版本',
        target: '[data-kind=flow]',
        title: '选择「换流程版本」',
        help: '保持客户说的话和会话记忆不变，只调整 B 的核验规则。',
      },
      {
        id: 'limit',
        next: '填入 220',
        target: '[data-guide=limit]',
        ...expectedValue('220'),
        title: '把核验阈值改成 220',
        help: '选中原来的 100，输入 220。客户申请的金额仍然是 180 元。',
      },
      {
        id: 'compare',
        test: () => decisionIs('risk', 'out', 'else') && q('.trial-map'),
        next: '运行对比',
        target: '[data-guide=compare]',
        title: '运行 B 并对比',
        help: '点「运行 B 并对比」。画布将停在第一个业务决定不同的节点。',
      },
    ],
  },
  memory: {
    topic: 'planning',
    layout: 'dialogue',
    title: '追踪 180 元从哪来',
    icon: 'database',
    color: 'blue',
    time: '45 秒',
    intro: '从客服回复回到原话，查看真实的记忆快照。',
    finish: '180 元来自第一轮。第二轮只补充了订单号，工作流从已提交的记忆里读到了金额。',
    steps: [
      request,
      order,
      {
        id: 'trace',
        test: () => q('.path-field[data-field=amount]'),
        next: '打开链路',
        target: '.lab-exchange[data-round="2"] .lab-link-button',
        title: '打开第二轮链路',
        help: '点客服回复下面的「查看第 2 轮链路」，展开本轮实际走过的节点。',
      },
      {
        id: 'amount',
        test: ({ turns }) =>
          active('.path-field[data-field=amount]') &&
          q('.lab-exchange[data-round="1"].is-origin') &&
          q('.path-source blockquote')?.textContent === turns()[0].input &&
          q('.path-map [data-node=risk].inspected'),
        next: '追溯金额',
        target: '.path-field[data-field=amount]',
        title: '点「180 元」查来源',
        help: '沿着字段查回写入它的那句话，再看看本轮用的核验门槛。',
      },
    ],
  },
  strategy: {
    topic: 'strategy',
    layout: 'evaluation',
    title: '让两种客服策略比赛',
    icon: 'layers',
    color: 'amber',
    time: '60 秒',
    intro: '让同一位客户按需回答，看看谁少追问一次。',
    finish:
      '这个客户起初找不到订单号。A 固定先问订单号，用了 4 轮。B 先问金额，用了 3 轮。这个结果只代表本次模拟。',
    steps: [
      {
        id: 'evaluate',
        test: () => q('#trial-dialog[open] [data-guide=sample]'),
        opens: true,
        next: '打开评测',
        target: '#lab-evaluate',
        title: '打开「策略评测」',
        help: '在本地模拟里比较固定顺序和会话自规划。练习不调用真实模型。',
      },
      {
        id: 'sample',
        next: '选用本课样本',
        target: '[data-guide=sample]',
        ...expectedValue('priority'),
        title: '选一位客户做对比',
        help: '在「样本范围」中选「客户按所问字段回答」，或点「下一步」自动选择。',
      },
      {
        id: 'run',
        test: () =>
          q('[data-sample=priority] .pass[data-side=A][data-rounds="4"]') &&
          q('[data-sample=priority] .pass[data-side=B][data-rounds="3"]'),
        next: '运行 1 组',
        target: '[data-guide=run-sample]',
        title: '运行所选样本',
        help: '已选「客户按所问字段回答」。点「运行所选 · 1 组」，让两组客服接待同一位客户。',
      },
      {
        id: 'result',
        test: () => decisionIs('@read', 'order', 'amount'),
        next: '查看 B 组',
        target: '[data-sample=priority] [data-side=B]',
        title: '点 B 组的「通过」',
        help: '打开同步回放，看两组客服从哪一步开始问了不同的问题。',
      },
    ],
  },
};
