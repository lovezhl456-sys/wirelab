import { course, click, fill, field, anchor, q, textOf } from './steps.js';

const example = type => [
  fill('choose', '#lab-type', '选择节点', '在「节点实验台」下拉框里选择「' + type.title + '」。', type.id),
  click(
    'load',
    '#lab-load',
    '载入示例',
    '点「载入示例」，看看输入、当前节点和下游如何连接。',
    ({ board }) => board.lab.node?.type === type.id && board.lab.node.id === 'sample'
  ),
];
function finished(test) {
  return ({ board }) => {
    const log = q('#lab-log .lab-json');
    return !board.lab.controller && log && test(JSON.parse(log.textContent), textOf('#lab-log'));
  };
}
function run(test, help = '点「运行节点」。跟着高亮看数据流向，结果会出现在运行记录里。', id = 'run') {
  return click(id, '#lab-run', '运行节点', help, finished(test), {
    pending: '正在执行节点，等待输出写入运行记录…',
  });
}
const change = (key, label, help, value) => fill('set-' + key, field(key), label, help, value);
const reply = (id, next, help, test) => click('reply-' + next, anchor('node.' + id), next, help, test);
const definitions = [
  [
    'condition',
    '条件分支',
    'branch',
    '只改金额，在同一张图走出「是」和「否」。',
    '阈值保持在 100 元。第一次 180 元进入人工复核，第二次 60 元走自动受理。',
    [
      run(
        (v, log) => v.amount === 180 && log.includes('人工复核'),
        '先用默认的 180 元运行一次，观察阈值为 100 时走哪条分支。'
      ),
      change('amount', '调低金额', '把「试算金额」改成 60，阈值不动。', '60'),
      run(
        (v, log) => v.amount === 60 && log.includes('自动受理'),
        '再点「运行节点」，确认高亮从「是」换到「否」。',
        'again'
      ),
    ],
  ],
  [
    'join',
    '并行汇合',
    'join',
    '亲自送达两路数据，让等待中的节点放行。',
    '第一路资料到达时汇合节点等待。第二路到达后，下游才收到了两路数据。',
    [
      click(
        'manual',
        '#lab-special',
        '逐路送达',
        '点「逐路送达」，分别控制订单与知识两路输入。',
        () => document.querySelectorAll('#lab-replies button').length === 2
      ),
      reply(
        'orders',
        '送达订单',
        '先送达订单查询。观察汇合节点只收到一路，尚未生成回复。',
        () =>
          document.querySelectorAll('#lab-replies button').length === 1 &&
          /1\s*\/\s*2/.test(textOf('#lab-log'))
      ),
      reply(
        'policy',
        '送达知识',
        '再送达知识检索，等待汇合后生成最终输出。',
        finished(v => v.orders === '已到达' && v.policy === '已到达')
      ),
    ],
  ],
  [
    'loop',
    '循环',
    'cycle',
    '设定轮数，观察逐条核对的累计结果。',
    '循环执行了两轮。checked 中保留两条记录，rounds 记录了实际轮数。',
    [
      change('rounds', '设为两轮', '把「最多核对几轮」设为 2。', '2'),
      run(v => v.rounds === 2 && v.checked?.length === 2, '运行后观察第一轮和第二轮。课内会等两轮都完成。'),
    ],
  ],
  [
    'subflow',
    '子流程',
    'subflow',
    '把订单原话传进子流程，再读回订单摘要。',
    '父流程收到了子流程返回的摘要。进入「子流程管理」还可以编辑、对比、发布和回退。',
    [
      change('text', '改传入原话', '将「传入的原话」替换为「A2048 退 80 元」。', 'A2048 退 80 元'),
      run(
        v => v.order === 'A2048' && v.amount === 80 && v.text?.includes('80'),
        '点「调用子流程」。留意记录中的内部步骤和最后返回的订单号、金额。'
      ),
    ],
  ],
  [
    'classifier',
    '问题分类器',
    'classify',
    '把物流咨询换成退款诉求，确认命中的出口。',
    '示例按本地关键词把退款归到「售后」出口，同一句话中的其他词不会重写这次选路。',
    [
      change('text', '改成售后问题', '把客户问题替换成「我要退款」。', '我要退款'),
      run(v => v.category === '售后'),
    ],
  ],
  [
    'extract',
    '参数提取',
    'extract',
    '从一句客户原话提取订单号和退款金额。',
    '输出把原句拆成订单号 A2048 和数字金额 90，后续节点可以分别读取。',
    [
      change(
        'text',
        '填写订单原话',
        '输入「订单 A2048 退 90 元」，观察如何抽取两个字段。',
        '订单 A2048 退 90 元'
      ),
      run(v => v.order === 'A2048' && v.amount === 90),
    ],
  ],
  [
    'template',
    '模板转换',
    'template',
    '把上游字段插进一条可读的回复。',
    '模板中的订单号和金额已经替换为示例数据 A1024 和 86。',
    [
      change(
        'pattern',
        '填写模板',
        '把回复模板替换成「{{order}} 退款 {{amount}} 元」，保留双花括号。',
        '{{order}} 退款 {{amount}} 元'
      ),
      run(v => v.text === 'A1024 退款 86 元'),
    ],
  ],
  [
    'assign',
    '变量赋值',
    'assign',
    '写入一个新值，验证下游模板读到了它。',
    '优先级变成了「加急」。下游模板也用到了同一个值。',
    [
      change('value', '写入优先级', '保留优先级变量，把写入值改成「加急」。', '加急'),
      run(v => v.priority === '加急' && v.text?.includes('加急')),
    ],
  ],
  [
    'http',
    'HTTP 请求',
    'http',
    '切换本地订单响应，比较 200 和 404 出口。',
    '已回放成功与缺失两种响应。404 走失败出口，没有向真实订单系统发请求。',
    [
      run(v => v.status === 200, '用默认的 A1024 运行，确认成功出口返回运输状态。'),
      change('order', '改查缺失订单', '切换成「A9999 · 缺失」。', 'A9999'),
      run(v => v.status === 404 && !!v.error, '再次运行，看 404 如何进入处理缺失的出口。', 'again'),
    ],
  ],
  [
    'list',
    '列表操作',
    'list',
    '对同一组金额做去重、降序和筛选。',
    '去重去掉重复的 86。降序保留重复值，筛选只留下大于或等于 80 的金额。',
    [
      run(v => v.items?.join(',') === '16,86,120', '先按默认的去重规则运行，查看重复的 86 是否只出现一次。'),
      change('op', '切换降序', '操作选「金额降序」。', 'sort'),
      run(v => v.items?.join(',') === '120,86,86,16', '再运行一次，查看最大金额在前，重复项仍保留。', 'sort'),
      fill('filter', field('op'), '切换筛选', '选择「筛出 ≥ 80」。', 'filter'),
      run(v => v.items?.join(',') === '86,120,86', '运行筛选，验证 16 已被过滤掉。', 'filtered'),
    ],
  ],
  [
    'approval',
    '人工审批',
    'approve',
    '在独立示例中暂停，再亲手退回或通过。',
    '退回和通过分别走两个出口。这里是独立审批示例，AI 退款主流程仍自动执行。',
    [
      click(
        'ask',
        '#lab-run',
        '发起审批',
        '运行节点，等它停在「等待人工决定」。',
        () => document.querySelectorAll('#lab-replies button').length === 2
      ),
      reply(
        'sample.else',
        '退回申请',
        '点「退回」，观察下游进入退回补充分支。',
        finished(v => v.approval === '退回')
      ),
      click(
        'repeat',
        '#lab-run',
        '重新审批',
        '再次运行同一示例，换一个决定。',
        () => document.querySelectorAll('#lab-replies button').length === 2
      ),
      reply(
        'sample.out',
        '批准申请',
        '这次点「通过」，比较两次不同的出口。',
        finished(v => v.approval === '通过')
      ),
    ],
  ],
];
export const nodesCourses = Object.fromEntries(
  definitions.map(([id, title, icon, intro, finish, steps]) => [
    'node-' + id,
    course('nodes', 'nodes', title, icon, intro, finish, [...example({ id, title }), ...steps], {
      result: '#lab-log',
      prepare: () => {
        const placeholder = new Option('请选择练习节点', '', true, true);
        placeholder.disabled = true;
        q('#lab-type').prepend(placeholder);
      },
    }),
  ])
);
