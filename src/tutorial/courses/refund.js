import { course, click, fill, q, visible, active, textOf, touchNode, touchEdge } from './steps.js';

const sampleLabels = {
  evidence: '已附凭证',
  noEvidence: '未附凭证',
  auto: '小额退款',
  progress: '查进度',
  withdraw: '撤销申请',
};
const pick = key =>
  click(
    'pick-' + key,
    '[data-refund-sample=' + key + ']',
    '选' + sampleLabels[key],
    '点「' + sampleLabels[key] + '」把客户原话放进输入框。先看这句话提供了哪些信息。',
    ctx => q('#refund-input').value === ctx.refundSamples[key]
  );
const routeOf = ({ board }) => board.refund.route;
const historyOf = ctx => routeOf(ctx).history;
const atNode = (ctx, id) => routeOf(ctx).record?.timeline.findLast(t => t.node === id && t.kind === 'node');
const ended = ctx => !ctx.board.refund.controller && routeOf(ctx).record?.state === 'complete';
const send = (key, help, verify) =>
  click(
    'send-' + key,
    '#refund-start',
    '发送并运行',
    help,
    ctx => ended(ctx) && routeOf(ctx).record.requestText === ctx.refundSamples[key] && verify(ctx),
    {
      pending: '画布正在执行。发光的是当前节点，经过的连线会被记到本次运行。',
      timeout: 20000,
    }
  );
const inspect = (id, title, help) =>
  touchNode(
    id,
    title,
    help,
    ({ board: b }) => b.refund.inspector.record?.node === id && b.refund.inspector.open
  );
const recordTab = (id, part, help) =>
  click(
    id,
    '#rd-' + part,
    part === 'input' ? '看输入' : '看输出',
    help,
    ({ board: b }) =>
      b.refund.inspector.tab === part && active('#rd-' + part) && !!b.refund.inspector.record?.[part]
  );
const route = click(
  'route-used',
  '#route-toggle',
  '看运行链路',
  '点「运行链路」。本次实际走过的连线保留颜色，其余路径变暗。',
  ctx =>
    routeOf(ctx).filtering &&
    routeOf(ctx).used.size > 0 &&
    routeOf(ctx).used.size < ctx.board.graph.edges.length
);
const resume = click(
  'resume',
  '#rd-resume',
  '连续运行',
  '点「连续运行」走到结尾，观察各节点如何按顺序交接。',
  ended,
  { timeout: 20000 }
);
const start = click(
  'start',
  '#rd-start',
  '单步发送',
  '点「单步发送」。这笔申请先停在入口，尚未走完后续节点。',
  ({ board: b }) => b.refund.clock?.mode === 'paused' && b.refund.inspector.record?.node === 'refund-message'
);
const oneStep = (id, name) =>
  click(
    id,
    '#rd-next',
    '执行一步',
    '点画布工具栏里的「下一步」，等待「' + name + '」提交一个结果后再次暂停。',
    ({ board: b, data }) =>
      b.refund.clock?.mode === 'paused' && b.refund.route.record.timeline.length > data.before,
    {
      prepare: ({ board: b, data }) => {
        data.before = b.refund.route.record.timeline.length;
      },
    }
  );
const refund = (topic, layout, title, icon, intro, finish, steps, options = {}) =>
  course(topic, layout, title, icon, intro, finish, steps, { flow: true, ...options });

// 模拟一次尚未返回的意图识别。给学员足够时间按暂停，恢复与单步仍由真实调试时钟控制。
function waitForPause({ board: { refund } }) {
  refund.practiceWait = signal => {
    if (!refund.active.has('route')) return;
    refund.practiceWait = null;
    return new Promise(resolve => {
      q('#rd-pause').addEventListener('click', resolve, { once: true, signal });
      signal.addEventListener('abort', resolve, { once: true });
    });
  };
}

export const refundCourses = {
  'refund-flow': refund(
    'flow',
    'refund',
    '跑通一笔 AI 退款',
    'diagram',
    '从未附照片的申请开始，依次定位并行、循环与分支。',
    '这笔 180 元申请达到核验门槛。两路数据已经汇合，三行商品都已核对，因为缺少照片，回执会要求补交凭证。',
    [
      pick('noEvidence'),
      send(
        'noEvidence',
        '点「发送并运行」，看 AI 怎样核对 A2048 的订单和凭证。',
        ctx => atNode(ctx, 'evidence')?.port === 'else' && routeOf(ctx).record.outcome === '需要补充凭证'
      ),
      route,
      inspect(
        'barrier',
        '查看并行汇合',
        '点「等待两路结果」。输入来自退款规则和订单明细，两路到齐后才放行。'
      ),
      recordTab('merged', 'input', '点「输入」，看规则和商品明细怎样进入同一个节点。'),
      inspect('audit', '查看循环', '点「逐项核对明细」。这个订单里有 3 行商品，每行对应一轮。'),
      fill(
        'iteration',
        '#rd-visit',
        '看第一轮',
        '在节点快照下拉框选择「第 1 / 3 轮」，查看这一轮的商品与累计值。',
        ({ board: b }) =>
          String(b.refund.inspector.records.find(r => r.root === 'audit' && r.roundNumber === 1).index),
        ({ board: b }) => b.refund.inspector.record?.roundNumber === 1
      ),
      inspect('risk', '看分支依据', '点「需核对凭证？」。核对本次金额、阈值和下方的选路依据。'),
      recordTab('outcome', 'output', '点「输出」。180 元达到门槛，流程接下来会检查这次消息里的凭证。'),
    ],
    { result: '#rd-why' }
  ),
  'refund-intents': refund(
    'flow',
    'refund',
    '一笔订单的三种诉求',
    'message',
    '试试查进度、撤销申请和小额退款的短路径。',
    '进度与撤销从意图节点直接分流。39 元申请低于 100 元门槛，跳过凭证检查。这三条示例各自独立。',
    [
      pick('progress'),
      send(
        'progress',
        '发送查询。注意它从 AI 理解消息直接走到进度查询。',
        ctx => atNode(ctx, 'route')?.port === 'progress'
      ),
      pick('withdraw'),
      send(
        'withdraw',
        '发送撤销请求，看它与查询经过的出口有何不同。',
        ctx => atNode(ctx, 'route')?.port === 'withdraw'
      ),
      pick('auto'),
      send(
        'auto',
        '再发一笔 39 元的新申请。查看这次还需不需要补照片。',
        ctx => atNode(ctx, 'risk')?.port === 'else' && !atNode(ctx, 'evidence')
      ),
      route,
    ],
    { result: '#canvas' }
  ),
  pause: refund(
    'debug',
    'debug',
    '暂停运行，检查现场',
    'cycle',
    '运行中按暂停，查看客户输入，再让同一笔申请继续。',
    '暂停时你看到了已收到的原话。继续运行沿用同一次请求，最终生成了一条退款回执。',
    [
      pick('evidence'),
      click(
        'send',
        '#refund-start',
        '发送并运行',
        '点「发送并运行」。本课会让「AI 理解消息」多等一会儿，留出操作时间。',
        ({ board: { refund: r } }) => r.clock?.mode === 'running' && r.active.has('route'),
        { prepare: waitForPause }
      ),
      click(
        'pause',
        '#rd-pause',
        '暂停工作流',
        '点画布上方的「暂停」，先别让 AI 提交结果。教程本身会继续。',
        ({ board: { refund: r } }) => r.clock?.mode === 'paused' && r.active.has('route')
      ),
      inspect('refund-message', '检查收到的消息', '点「收到客户消息」，固定刚执行完的入口快照。'),
      recordTab('input', 'input', '打开「输入」，确认这是那条包含订单 A2048 的消息。'),
      resume,
    ],
    { result: '#refund-live' }
  ),
  'step-debug': refund(
    'debug',
    'debug',
    '单步追到意图分支',
    'pointer',
    '在提交结果后暂停，读出节点输入、输出和选路依据。',
    '单步会在节点完成后停下。刚才查看了本次客户原话和 AI 选中的「新申请」出口，现在已继续运行到回复。',
    [
      pick('evidence'),
      start,
      oneStep('step-entry', '收到客户消息'),
      oneStep('step-route', 'AI 理解消息'),
      inspect('route', '选中意图节点', '点「AI 理解消息」，把快照固定在这一步。'),
      recordTab('input', 'input', '打开「输入」，核对进入意图节点的客户原话。'),
      recordTab('output', 'output', '再看「输出」以及下方的选路依据，找到这次选择的出口。'),
      resume,
      route,
    ],
    { result: '#canvas' }
  ),
  breakpoint: refund(
    'debug',
    'debug',
    '用条件断点拦住 180 元',
    'branch',
    '在入边上设置条件，检查传递的数据，再放行申请。',
    'amount 为 180，满足设定条件，数据在核对订单前停下。放行后使用原始数据继续执行。',
    [
      touchEdge(
        'parse',
        'lookup',
        '选中核对前的线',
        '点「提取订单与金额」到「核对订单」之间标出的连线。',
        ({ board: b }) => b.edit.edge?.from === 'parse' && b.edit.edge?.to === 'lookup'
      ),
      click(
        'break',
        '#edge-break',
        '打开连线断点',
        '点编辑工具栏的「连线断点」。',
        () => visible('#break-dialog[open]'),
        { opens: true }
      ),
      fill(
        'condition',
        '#break-mode',
        '设置条件',
        '把暂停时机改为「满足条件时」，字段保留 amount。',
        'condition'
      ),
      fill(
        'threshold',
        '#break-value',
        '设置 150 元',
        '把断点阈值从 100 改成 150，保持大于等于。只有符合条件的请求才停。',
        '150'
      ),
      click(
        'save',
        '#break-form [type=submit]',
        '保存断点',
        '确认条件为 amount ≥ 150，再保存。',
        ({ board: b }) => !q('#break-dialog').open && b.edgeBreaks.rules.size === 1
      ),
      pick('evidence'),
      click(
        'hit',
        '#refund-start',
        '运行到断点',
        '发送 180 元申请，在核对订单之前截住这笔输入。',
        ({ board: b }) => b.edgeBreaks.hit?.data.amount === 180 && b.refund.clock?.mode === 'paused'
      ),
      click(
        'inspect',
        '#break-inspect summary',
        '看线上数据',
        '点开「查看传递的数据」，核对订单号和 180 元金额。',
        () => q('#break-inspect').open && textOf('#break-payload').includes('180')
      ),
      click(
        'release',
        '#break-release',
        '放行这笔',
        '点「放行这笔」，让同一笔请求继续跑完。',
        ctx => ended(ctx) && !!routeOf(ctx).record.edgeHits?.[0]?.released,
        { timeout: 20000 }
      ),
    ],
    { result: '#refund-live' }
  ),
  replay: refund(
    'history',
    'history',
    '从回复回放一笔申请',
    'cycle',
    '从对话里的回执进入画布，前进、后退，看当时的节点快照。',
    '回放读取这一次的运行记录。往回走不会再次发起退款，节点快照会随播放位置切换。',
    [
      pick('auto'),
      send(
        'auto',
        '先发一笔 39 元退款。回复下方会出现「查看本次流程」。',
        ctx => atNode(ctx, 'risk')?.port === 'else'
      ),
      click(
        'open',
        '.chat-open-run',
        '查看本次流程',
        '点回复下的「查看本次流程」，右边会自动回放这笔申请。',
        ctx => {
          const h = historyOf(ctx);
          return h.opened && h.left?.id === routeOf(ctx).record.id && !h.right && h.replay.cursor !== null;
        },
        { hold: 700 }
      ),
      click(
        'reset',
        '#replay-reset',
        '回到起点',
        '点回放栏的「从头」，此刻还没有节点执行。',
        ctx => historyOf(ctx).replay.cursor === -1
      ),
      click(
        'first',
        '#replay-next',
        '走到第一步',
        '点回放栏里的「下一步」，看「收到客户消息」的输入。',
        ctx => historyOf(ctx).replay.pair?.node === 'refund-message'
      ),
      click(
        'second',
        '#replay-next',
        '走到第二步',
        '再走一步，看看 AI 如何判断这次诉求。',
        ctx => historyOf(ctx).replay.pair?.node === 'route'
      ),
      click(
        'back',
        '#replay-prev',
        '退回上一步',
        '点「上一步」，画布会回到收到消息的时刻。',
        ctx => historyOf(ctx).replay.cursor === 0 && historyOf(ctx).replay.pair?.node === 'refund-message'
      ),
      click(
        'output',
        '#diff-output',
        '查看输出',
        '点节点快照的「输出」，核对当时发给下一节点的原话。',
        ctx => historyOf(ctx).replay.tab === 'output' && textOf('#diff-body').includes('39')
      ),
    ],
    { result: '#archive-fields' }
  ),
  history: refund(
    'history',
    'history',
    '两次运行，找到首次分歧',
    'cycle',
    '同笔退款各跑一次，历史中选两条记录并同步回放。',
    '两次申请的金额和订单相同。不同的凭证声明让两笔请求在「核对凭证声明」走向不同出口。',
    [
      pick('evidence'),
      send(
        'evidence',
        '发送第一笔。A2048 已附照片，模拟核验会通过。',
        ctx => atNode(ctx, 'evidence')?.port === 'out'
      ),
      pick('noEvidence'),
      send(
        'noEvidence',
        '金额不变，这次没有照片。等第二条回执生成。',
        ctx => atNode(ctx, 'evidence')?.port === 'else'
      ),
      click(
        'history',
        '#tab-history',
        '打开运行历史',
        '点左侧的「历史记录」，查看本课刚刚产生的两次运行。',
        ctx => historyOf(ctx).rows.length === 2 && visible('#archive-list')
      ),
      click(
        'compare',
        '#archive-compare',
        '切换双次对比',
        '切换到对比模式，接下来先选 A，再选 B。',
        ctx => historyOf(ctx).comparing
      ),
      click(
        'a',
        '#archive-list [data-run]:nth-child(2)',
        '选通过的 A',
        '先选较早的「已自动通过」，标为 A。',
        ctx => historyOf(ctx).picks.length === 1
      ),
      click(
        'b',
        '#archive-list [data-run]:first-child',
        '选补件的 B',
        '再选「需要补充凭证」，两条记录会共用同一张画布。',
        ctx => !!historyOf(ctx).right && historyOf(ctx).replay.breakpoint >= 0
      ),
      click(
        'reset',
        '#replay-reset',
        '回到起点',
        '点「从头」，让两笔请求从同一位置出发。',
        ctx => historyOf(ctx).replay.cursor === -1
      ),
      click(
        'next',
        '#replay-next',
        '同步走一步',
        '点回放栏的「下一步」，两边将一起移动一格。',
        ctx => historyOf(ctx).replay.cursor === 0
      ),
      click(
        'play',
        '#replay-play',
        '同步播放',
        '点「同步播放」。等待两边自动停在首次选路分歧。',
        ctx => {
          const r = historyOf(ctx).replay;
          return !r.timer && r.cursor === r.breakpoint && r.breakpoint >= 0;
        },
        { pending: '正在沿实际记录同步回放，遇到首次分歧时会停下。', timeout: 25000 }
      ),
      click(
        'output',
        '#diff-output',
        '比较输出',
        '选「输出」，并排核对决定和变动字段。',
        ctx => historyOf(ctx).replay.tab === 'output' && !!q('#diff-body tr')
      ),
    ],
    { result: '#archive-fields' }
  ),
};
