import { course, click, fill, q, all, visible, textOf, anchor } from './steps.js';

const control = id => anchor('studio.' + id);
const tool = ({ board }) => board.studio;
const history = ctx => tool(ctx).h;
const running = ctx => !!ctx.board.refund.controller;
const complete = ctx => !running(ctx) && ctx.board.refund.route.record?.state === 'complete';
const overview = click(
  'open',
  '#studio-launch',
  '打开工作流工具',
  '点画布右上角的「工作流工具」，这里有编辑、导航、调试和分析工具。',
  () => visible('#play-dialog[open] #studio-cards'),
  { opens: true }
);
const demonstration = click(
  'request',
  control('run'),
  '运行退款示例',
  '点「运行退款示例」。本次使用 A2048 的 180 元退款，等待回执生成。',
  complete,
  { timeout: 20000, hold: 230 }
);
const choice = (id, key, value, next, help, test, opts = {}) =>
  fill(id, control(key), next, help, value, test, opts);
function lesson(id, name, icon, intro, finish, steps, options = {}) {
  const flow = !['route', 'lens', 'group', 'marks', 'fly'].includes(id);
  const choose = click(
    'choose',
    '[data-studio=' + id + ']',
    '选' + name,
    '点「' + name + '」，观察画布上方出现的工具栏。',
    ctx => tool(ctx).mode === id && visible('#studio-panel') && !!q('#studio-controls')?.childElementCount,
    { hold: 140 }
  );
  return course('tools', 'tools', name, icon, intro, finish, [overview, choose, ...steps], {
    flow,
    ...options,
  });
}
function changeRoute(id, name) {
  return click(
    'route-' + id,
    '#studio-controls [data-mode=' + id + ']',
    '切换' + name,
    '点「' + name + '」，比较线条转弯和避开卡片的方式。',
    ({ board: b }) =>
      b.options.routing === id &&
      q('#studio-controls [data-mode=' + id + ']').getAttribute('aria-pressed') === 'true'
  );
}

export const toolsCourses = {
  'tool-route': lesson(
    'route',
    '智能绕线',
    'wave',
    '用相同的节点比较软线、直角避障和地铁斜线。',
    '三种走线只改变路径形状，节点间的连接关系保持不变。',
    [changeRoute('soft', '软线'), changeRoute('right', '直角避障'), changeRoute('metro', '地铁斜线')]
  ),
  'tool-lens': lesson(
    'lens',
    '连线透镜',
    'orbit',
    '切换鱼眼放大，调半径并定位一张卡片。',
    '连线标签适合读出口，鱼眼适合看细节。在工作区还可直接移动指针查看不同位置。',
    [
      choice(
        'fish',
        'lens',
        'fish',
        '打开鱼眼',
        '透镜模式选「鱼眼放大」，看透镜里的局部画面。',
        ctx => tool(ctx).canvas?.lensMode === 'fish'
      ),
      choice(
        'radius',
        'radius',
        '120',
        '放大透镜',
        '向右拖半径滑杆，调到 110 以上。',
        ctx => tool(ctx).canvas.radius >= 110
      ),
      click(
        'locate',
        control('locate'),
        '定位节点',
        '点「定位节点」，把透镜移到第一张卡片。',
        ctx => tool(ctx).canvas.lensIndex === 0 && !!q('.studio-lens')
      ),
    ]
  ),
  'tool-knob': lesson(
    'knob',
    '阈值旋钮',
    'sliders',
    '观察 180 元的申请怎样随着核验门槛改变出口。',
    '同一门槛下，只有达到门槛的申请要核对凭证。拖动工具栏滑杆和转动节点旋钮会同步更新。',
    [
      choice(
        'raise',
        'limit',
        '220',
        '调高门槛',
        '将阈值滑杆拖到 200 到 250 之间。注意节点旋钮和高亮出口跟着变化。',
        ({ board }) => {
          const v = board.graph.byId.get('risk').config.limit;
          return v >= 200 && v <= 250 && textOf('#studio-controls output').includes('直接通过');
        }
      ),
      choice(
        'amount',
        'amount',
        '260',
        '试算 260 元',
        '把申请金额改成 260，看预览是否切回核对凭证。',
        () => q(control('amount')).value === '260' && textOf('#studio-controls output').includes('核对凭证')
      ),
    ]
  ),
  'tool-group': lesson(
    'group',
    '封装子图',
    'subflow',
    '选中一组步骤，取名封装，再添加一个独立副本。',
    '原来的输入、输出已接到封装节点。副本保留内部结构，可以独立接线。',
    [
      click(
        'pick',
        control('pick'),
        '选中示例',
        '选中示例中的两个内部节点。也可以在工作区用框选工具自选。',
        ({ board }) => board.edit.multiNodes.size === 2
      ),
      choice('name', 'group', '售后识别', '命名子图', '把子图名称改成「售后识别」。'),
      click(
        'pack',
        control('pack'),
        '封装节点',
        '点「封装选中节点」。两个步骤会折叠成一个可复用的子流程。',
        ({ board: b }) =>
          b.graph.nodes.some(n => n.child?.nodes.length === 2 && n.label === '售后识别') &&
          !!q(control('copy')),
        { hold: 180 }
      ),
      click(
        'copy',
        control('copy'),
        '复用子图',
        '点「添加副本」，检查画布上是否出现第二个同名子图。',
        ({ board: b }) => b.graph.nodes.filter(n => n.label === '售后识别').length === 2
      ),
    ]
  ),
  'tool-marks': lesson(
    'marks',
    '视图书签',
    'layers',
    '保存当前镜头，放大局部，再用书签回到原位。',
    '书签保存了当前画布、位置和缩放。正式工作区还支持用数字键召回视角。',
    [
      choice('name', 'bookmark', '现场', '命名书签', '在书签名称里输入「现场」。'),
      click(
        'save',
        control('save'),
        '保存视图',
        '点「保存视图」，记住当前的镜头。',
        ctx => tool(ctx).canvas.marks[0]?.name === '现场' && !!q('[data-bookmark="1"]')
      ),
      click(
        'zoom',
        '#zoom-in',
        '放大画布',
        '点画布右下角的加号，改变缩放比例。',
        ctx => ctx.board.view.k > tool(ctx).canvas.marks[0].view.k
      ),
      click(
        'restore',
        '#studio-controls [data-bookmark="1"]',
        '回到书签',
        '点工具栏的「1 · 现场」，看看缩放比例是否回到起点。',
        ctx => {
          const saved = tool(ctx).canvas.marks[0];
          // 召回提示占用一行后，画布会随可用高度重新居中。缩放和书签名称不受影响。
          return (
            ctx.board.view.k === saved.view.k && textOf('#studio-status') === '已回到「' + saved.name + '」'
          );
        }
      ),
    ]
  ),
  'tool-fly': lesson(
    'fly',
    '镜头飞行',
    'pointer',
    '聚焦订单查询，顺着连线飞到下游，再返回全图。',
    '镜头会沿选中节点的下游移动。分支很多时，也能用下拉框直接定位。',
    [
      choice(
        'order',
        'camera',
        'order',
        '飞到订单查询',
        '在目标节点里选择「订单查询」，等它移到画布中心。',
        centered('order')
      ),
      click(
        'downstream',
        control('downstream'),
        '沿连线移动',
        '点工具栏里的「下一步」，镜头会沿连线移动到「生成回复」。',
        centered('reply')
      ),
      click(
        'fit',
        control('fit'),
        '返回全图',
        '点工具栏里的「全图」，让所有节点重新出现在画面里。',
        ({ board: b }) => b.fitted === b.view
      ),
    ]
  ),
  'tool-tokens': lesson(
    'tokens',
    '并行令牌',
    'branch',
    '拦住汇合的两路输入，先放一路，看看另一边会不会等。',
    '两路令牌都放行后，汇合才完成。第一条到达时，下游一直在等待第二条。',
    [
      click(
        'manual',
        control('manual'),
        '开启手动放行',
        '点「手动放行汇合入边」，让两个并行步骤在汇合前等你。',
        ctx => tool(ctx).stopManual
      ),
      click(
        'gate',
        control('run'),
        '等待两个令牌',
        '点「运行退款示例」，等两路数据分别停在汇合节点前。',
        ctx => tool(ctx).gates.size === 2,
        { hold: 200, timeout: 20000 }
      ),
      click(
        'first',
        control('gate.policy'),
        '先放行退款规则',
        '只点「放行 · 读取退款规则」，注意汇合还缺一路输入。',
        ctx => running(ctx) && tool(ctx).gates.size === 1,
        { hold: 320 }
      ),
      click(
        'second',
        control('gate.items'),
        '再放行订单明细',
        '放行剩下的订单明细，观察后续核对与回复。',
        ctx => !tool(ctx).gates.size && complete(ctx),
        { timeout: 20000 }
      ),
    ],
    { result: '#canvas' }
  ),
  'tool-stream': lesson(
    'stream',
    '节点内输出',
    'message',
    '看回执逐字出现，再切到循环节点核对小计。',
    '回复节点播放的是已生成的回执。逐项核对则可以按轮次查看商品和累计金额。',
    [
      demonstration,
      choice(
        'audit',
        'preview',
        'audit',
        '切换到逐项核对',
        '在节点内预览中改选「逐项核对 · 轮次」，查看最后一轮的累计金额。',
        ctx => tool(ctx).streamNode === 'audit' && q(control('iteration'))?.options.length > 1
      ),
      choice(
        'round',
        'iteration',
        '0',
        '查看第 1 轮',
        '将核对轮次改成第 1 轮，比较第一笔小计和最后一轮的累计值。',
        ctx => tool(ctx).round === 0 && textOf('.stream-output').includes('累计')
      ),
    ],
    { result: '#studio-content' }
  ),
  'tool-pins': lesson(
    'pins',
    '固定字段',
    'layers',
    '把回执字段钉到表里，跟踪工作流给客户的最终回复。',
    '表内的字段跟随当前步骤更新。字段缺失时会显示「缺失」，不会沿用其他步骤的值。',
    [
      demonstration,
      choice(
        'direction',
        'direction',
        'output',
        '切到节点输出',
        '把数据方向从「节点输入」切到「节点输出」。',
        ctx => tool(ctx).part === 'output'
      ),
      choice(
        'field',
        'field',
        'replyText',
        '选择回复内容',
        '在可固定的字段里选 replyText，这是最终发给客户的回执。'
      ),
      click(
        'pin',
        control('pin'),
        '固定回执字段',
        '点「固定字段」，在表里核对本次 A2048 的回执。',
        ctx => tool(ctx).pinned.includes('replyText') && textOf('#studio-content table').includes('A2048')
      ),
    ],
    { result: '#studio-content' }
  ),
  'tool-rules': lesson(
    'rules',
    '命中规则',
    'classify',
    '并排看两次申请，在金额和凭证判断上分别命中了哪一行。',
    '两笔 180 元申请都要核对凭证。结果不同，是因为一笔声明已提交照片，另一笔需要补件。',
    [
      click(
        'examples',
        control('rules'),
        '生成对照',
        '点「运行并对比两种凭证」，等待两笔运行结束，看凭证声明分别命中的行。',
        ctx =>
          !!history(ctx).right &&
          !tool(ctx).exampleJob &&
          !!q('.rule-hit.side-b') &&
          !q('tr:has(.rule-hit.side-a) .rule-hit.side-b'),
        { timeout: 25000, hold: 480 }
      ),
      choice(
        'rule',
        'rule',
        'risk',
        '对比金额阈值',
        '改选「金额阈值」，看这次两个命中标记是否对齐。',
        ctx => tool(ctx).rule === 'risk' && !!q('tr:has(.rule-hit.side-a) .rule-hit.side-b')
      ),
    ],
    { result: '#studio-content' }
  ),
  'tool-matrix': lesson(
    'matrix',
    '样本矩阵',
    'layers',
    '跑两条原话和两种阈值，把同一句话的两个结果放到一张画布。',
    '两次请求的原话相同。把 100 元和 220 元门槛放在一起，就能定位同一笔 180 元申请在哪一步分流。',
    [
      click(
        'examples',
        control('examples'),
        '运行四组样本',
        '点「运行 2 × 2 示例」。两种凭证声明分别在两个阈值下运行。',
        ctx => !tool(ctx).exampleJob && all('#studio-content [data-record]').length === 4,
        { timeout: 30000, hold: 250 }
      ),
      click(
        'first',
        control('cell.0.0'),
        '选择 A',
        '点第一行左侧结果，选为 A。',
        (_, el) => el.dataset.side === 'A'
      ),
      click(
        'second',
        control('cell.0.1'),
        '选择 B',
        '点同一行的另一个结果，保持客户原话相同，改变阈值。',
        (_, el) => el.dataset.side === 'B'
      ),
      click('compare', control('compare'), '对比两次', '点「对比所选两次」，到历史画布查找分歧。', ctx => {
        const h = history(ctx);
        return (
          !!h.right &&
          h.left.requestText === h.right.requestText &&
          h.left.threshold !== h.right.threshold &&
          h.replay.breakpoint >= 0
        );
      }),
    ],
    { result: '#archive-svg' }
  ),
  'tool-timeline': lesson(
    'timeline',
    '并行时间轴',
    'cycle',
    '选择一个步骤的时间区间，再回到画布上查看当时的运行状态。',
    '时间轴使用本次模拟记录的起止时间。点击步骤会把游标移到它的中点，回放会定位到对应时刻。',
    [
      makeRecords('.time-line'),
      click(
        'moment',
        '#studio-content .time-line[data-node=policy]',
        '定位读取规则的时刻',
        '点时间轴中的「读取退款规则」，看同一时刻还有哪些步骤在执行。',
        (ctx, el) => tool(ctx).analysis.time > 0 && el.classList.contains('active')
      ),
      click(
        'replay',
        control('replay'),
        '回放此刻',
        '点「回放此刻」，到历史画布核对同一段并行过程。',
        ctx => history(ctx).opened && history(ctx).replay.cursor >= 0
      ),
    ],
    { result: '#archive-svg' }
  ),
  'tool-sankey': lesson(
    'sankey',
    '退款流量图',
    'diagram',
    '切换流量图维度，筛出补件分支，打开背后的真实记录。',
    '相同的核对流程可以导向不同处理结果。筛选流量图后可以直接回看命中的那次运行。',
    [
      makeRecords('.flow-results button'),
      choice(
        'view',
        'view',
        'outcomes',
        '按处理结果查看',
        '把视图从「实际连线」切到「处理结果」，看两笔请求的去向。',
        ctx => tool(ctx).analysis.flowView === 'outcomes' && all('.flow-results button').length === 2
      ),
      click(
        'filter',
        '#studio-content [data-outcome=需要补充凭证]',
        '只看待补件',
        '点「需要补充凭证」，筛出没有附照片的申请。',
        () => all('.flow-results button').length === 1 && textOf('.flow-results').includes('需要补充凭证')
      ),
      click(
        'detail',
        '#studio-content .flow-results button',
        '打开这笔记录',
        '点筛出的这条退款记录，查看它经过的节点和连线。',
        ctx => history(ctx).opened && history(ctx).left?.outcome === '需要补充凭证'
      ),
    ],
    { result: '#archive-svg' }
  ),
};

function centered(id) {
  return ({ board: b }) => {
    const p = b.center(b.graph.byId.get(id)),
      { k, x, y } = b.view;
    return (
      Math.abs(p.x * k + x - b.canvas.clientWidth / 2) < 1 &&
      Math.abs(p.y * k + y - b.canvas.clientHeight / 2) < 1
    );
  };
}
function makeRecords(selector) {
  return click(
    'examples',
    control('examples'),
    '生成两条记录',
    '点「生成两条退款记录」，分别模拟附照片和未附照片的申请。',
    ctx => !tool(ctx).exampleJob && visible(selector),
    { timeout: 25000, hold: 200 }
  );
}
