import { course, click, fill, active, q, all, textOf, visible } from './steps.js';

const workflow = t => t?.events.find(e => e.id === 'workflow')?.data;
const link = (id, name, help, match) =>
  click(
    'inspect-' + id,
    '.linkage-edge[data-edge="' + id + '"]',
    name,
    help,
    ({ linkage }) =>
      linkage.inspected === id &&
      visible('#linkage-inspector') &&
      match.test(textOf('#linkage-inspector-body'))
  );
const dismiss = id =>
  click(
    'close-' + id,
    '#linkage-inspector-close',
    '收起详情',
    '读完详情后点「关闭详情」，回到联动图看下一条连线。',
    ({ linkage }) => !linkage.inspected && !visible('#linkage-inspector')
  );
const fork = click(
  'fork',
  '#turn-fork',
  '从这里另试',
  '点「从这里另试」，保留 A 的对话，给 B 单独修改条件。',
  () => visible('#trial-dialog[open] [data-kind=input]'),
  { opens: true }
);
const memory = click(
  'edit-memory',
  '[data-kind=memory]',
  '修改记忆',
  '选择「改记忆或策略」，保留原话，只改 B 的执行上下文。',
  () => active('[data-kind=memory]') && visible('[data-tour-id="trial.evidence"]')
);
const compare = (reason, test) =>
  click('compare', '[data-guide=compare]', '运行对比', reason, () => {
    const d = q('.trial-content[data-divergence]')?.dataset;
    return d && test(d) && q('.trial-sides .trial-answer');
  });
const evaluate = click(
  'evaluate',
  '#lab-evaluate',
  '打开评测',
  '点「策略评测」，使用本地样本。',
  () => visible('#trial-dialog[open] [data-guide=sample]'),
  { opens: true }
);
const correctCount = n =>
  all('.trial-matrix tr[data-sample]').length === n && all('.trial-matrix button.pass').length === n * 2;
const trial = (title, icon, intro, finish, steps, opts = {}) =>
  course('strategy', 'dialogue', title, icon, intro, finish, steps, opts);

export function chatCourses(request, order) {
  return {
    'auto-customer': course(
      'planning',
      'evaluation',
      '模拟客户，插问另一单',
      'message',
      '让客户自动说三句话，确认查物流没把退款切到另一单。',
      '客户问的是 A1024 的物流，改的是 A2048 的申请 #2。客户只听公开回复，资料和评分条件不会提前发给客服。',
      [
        click(
          'customer',
          '#lab-simulate',
          '打开模拟客户',
          '点「模拟客户」，查看这次退款的客户资料与开场白。',
          () => visible('#sim-dialog[open] #sim-step-start'),
          { opens: true }
        ),
        click(
          'start-customer',
          '#sim-step-start',
          '单轮开始',
          '保留默认客户卡，点「单轮开始」。客服会要求补照片。',
          ({ turns }) => turns().length === 1 && workflow(turns()[0])?.caseId === 2 && visible('#sim-next')
        ),
        click(
          'ask-shipping',
          '#sim-next',
          '插问另一单物流',
          '点「下一轮」，客户会问 A1024 的包裹。退款仍属于 A2048。',
          ({ turns }) =>
            workflow(turns()[1])?.step === 'shipping' &&
            textOf('#lab-tasks').includes('A2048 #2') &&
            textOf('#lab-tasks').includes('A1024')
        ),
        click(
          'correct-amount',
          '#sim-next',
          '把原申请改到 39 元',
          '再点「下一轮」，看客户回到收纳盒，核对只修改了原申请。',
          ({ turns }) =>
            workflow(turns()[2])?.caseId === 2 &&
            q('#sim-status').dataset.status === 'complete' &&
            textOf('#lab-tasks').includes('修改 A2048 #2')
        ),
        click(
          'profile',
          '#sim-profile',
          '查看客户发言依据',
          '点「客户资料」，对照客户听到的公开回复、独立预期和实际写入。',
          () => visible('#sim-dialog[open] .sim-story') && textOf('.sim-story').includes('修改 A2048 #2'),
          { opens: true }
        ),
      ],
      { result: '.sim-story' }
    ),
    'review-orders': course(
      'strategy',
      'evaluation',
      '复查评测里的错单',
      'classify',
      '查看修复前的错误记录，再按原话重跑。',
      '旧记录第二轮就走错了，第三轮才新增错误申请。重跑结果与原记录分开显示，录制的动作未经核准不会计为通过。',
      [
        evaluate,
        click(
          'review',
          '[data-guide=review]',
          '打开错单复查',
          '点「错单复查」，先看第 2 轮物流查询如何误入退款进度。',
          () => textOf('.trial-issue').includes('第 2 轮') && textOf('.trial-issue').includes('物流')
        ),
        click(
          'writes',
          '[data-guide=review-writes]',
          '只看业务写入',
          '点「只看业务写入」，跳到新增 A1024 #3 的那一轮。',
          () =>
            textOf('.trial-issue').includes('新增 A1024 #3') &&
            textOf('.trial-issue').includes('修改 A2048 #2')
        ),
        click(
          'rerun',
          '[data-guide=review-retry]',
          '按原话重跑',
          '用同样的原话重算，核对本次修改了 A2048 #2。',
          () =>
            textOf('.review-result').includes('通过') && textOf('.review-result').includes('修改 A2048 #2')
        ),
      ],
      { result: '.review-result' }
    ),
    linkage: course(
      'planning',
      'dialogue',
      '三条线看懂自规划',
      'brain',
      '展开写入、读取与反馈，确认规划怎样随对话改变。',
      '规划模型持续更新会话策略。执行模型按轮读取已提交的快照，核验结果又会触发下一次规划。',
      [
        request,
        order,
        click(
          'replay',
          '#linkage-replay',
          '重播信号',
          '点「重播信号」。沿着光点观察写入、读取和工作流反馈的方向。',
          ({ linkage }) => linkage.replaying && linkage.transfers.length > 0,
          { hold: 500 }
        ),
        link('write', '看写入', '点联动图的「写入」。对照改动前后，订单号 A2048 在本轮补入。', /A2048/),
        dismiss('write'),
        link('read', '看读取', '点「读取」，确认执行模型从同一份记忆里读到订单号和首轮的 180 元。', /180/),
        dismiss('read'),
        link(
          'feedback',
          '看重新规划',
          '点「工作流反馈」。确认这次要求补交凭证后，规划模型安排的下一步。',
          /凭证|照片/
        ),
      ],
      { result: '#linkage-inspector' }
    ),
    followup: course(
      'planning',
      'dialogue',
      '补齐凭证，再问进度',
      'message',
      '四轮对话里沿用订单、金额和同一笔模拟申请。',
      '客户后两轮没有重报金额和订单号。会话记忆沿用已确认信息，执行模型依次处理补件与查询。',
      [
        request,
        order,
        click(
          'evidence',
          '[data-example=evidence]',
          '补交凭证',
          '点「补交凭证」。示例用文字声明已上传，等待客服根据前两轮资料继续处理。',
          ({ turns }) => turns().length === 3 && workflow(turns()[2])?.outcome === '已自动通过'
        ),
        click(
          'progress',
          '[data-example=progress]',
          '追问进度',
          '点「追问进度」，检查是否查到刚才那一笔申请。',
          ({ turns }) => {
            const result = workflow(turns()[3]);
            return (
              result?.step === 'progress' && !!result.caseId && result.caseId === workflow(turns()[2])?.caseId
            );
          }
        ),
        click(
          'facts',
          '[data-view=memory]',
          '打开会话记忆',
          '选择「会话记忆」，核对订单号、金额和已提交凭证的来源。',
          () => active('[data-view=memory]') && textOf('#lab-trace-body').includes('A2048')
        ),
      ],
      { result: '#lab-trace-body' }
    ),
    'change-message': trial(
      '换一句客户原话',
      'message',
      '从同一轮起点分支，比较缺少信息与完整申请。',
      'A 还在询问订单号，B 直接进入核验。改动从收到消息前生效，没有带入未来轮次。',
      [
        request,
        fork,
        click(
          'input',
          '[data-kind=input]',
          '改客户原话',
          '选「改客户原话」。接下来只替换 B 的这条消息。',
          () => active('[data-kind=input]') && visible('.trial-form textarea')
        ),
        fill(
          'words',
          '.trial-form textarea',
          '补全申请',
          '把原话替换为「订单 A1024 申请退款 39 元」。',
          '订单 A1024 申请退款 39 元'
        ),
        compare(
          '运行 B，查看第一次业务决定发生变化的步骤。',
          d => d.routeA === 'order' && d.routeB === 'apply'
        ),
      ]
    ),
    'change-memory': trial(
      '同一句话，换一项记忆',
      'database',
      '只改凭证声明，验证工作流会不会走另一个出口。',
      '两侧客户原话完全相同。B 的手动干预改变了凭证核验结果，A 原有记忆仍保留。',
      [
        request,
        order,
        fork,
        memory,
        fill(
          'claim',
          '[data-tour-id="trial.evidence"]',
          '声明已提交',
          '凭证声明选「已声明提交」，保留订单和金额。',
          '已声明提交'
        ),
        compare(
          '点运行对比，在核对凭证声明时查看 B 的人工修改标记。',
          d => d.divergence === 'evidence' && d.routeA === 'else' && d.routeB === 'out'
        ),
      ]
    ),
    'ask-priority': trial(
      '先问订单还是先问金额',
      'classify',
      '同一条消息缺两项资料，只改追问顺序。',
      '事实信息没变。A 先问订单，B 先问金额，分歧从执行模型读取策略时开始。',
      [
        fill(
          'type',
          '#lab-input',
          '输入退款诉求',
          '在输入框填写「我要退款」，暂时不提供订单号和金额。',
          '我要退款'
        ),
        click(
          'send',
          '#lab-send',
          '发送原话',
          '点「发送」，看看默认策略先问什么。',
          ({ turns }) => workflow(turns()[0])?.step === 'order'
        ),
        fork,
        memory,
        fill(
          'priority',
          '[data-tour-id="trial.priority"]',
          '改问金额',
          '追问顺序选择「先问金额」，其他条件不变。',
          'amount'
        ),
        compare(
          '点击运行并对比，在执行模型读取策略处检查两种追问。',
          d => d.divergence === '@read' && d.routeA === 'order' && d.routeB === 'amount'
        ),
      ]
    ),
    faults: course(
      'strategy',
      'evaluation',
      '规划迟到与执行异常',
      'wave',
      '模拟迟到、超时和无效动作，查看如何恢复。',
      '超时和无效动作属于刻意注入的异常。这里的通过表示按样本预期处理，不能据此判断真实模型可用率。',
      [
        evaluate,
        fill(
          'errors',
          '[data-guide=sample]',
          '选择异常演练',
          '在样本范围选「异常演练」，应该只剩三组。',
          'errors',
          () => q('[data-guide=sample]').value === 'errors' && all('.sample-overview').length === 3
        ),
        click('batch', '[data-guide=run-sample]', '运行 3 组', '点击运行，比较 A、B 对三类异常的处理。', () =>
          correctCount(3)
        ),
        click(
          'timeout',
          '[data-sample=timeout] [data-side=B]',
          '看超时重试',
          '点「执行超时与重试」一行的 B 组。确认异常已被记录，展开每一步看重试后的回复。',
          () => visible('.trial-controls') && !!q('.trial-issue')
        ),
      ],
      { result: '.trial-issue' }
    ),
    suite: course(
      'strategy',
      'evaluation',
      '跑完内置样本集',
      'layers',
      '一次跑完整组样本，区分回复措辞变化与路径变化。',
      '回执措辞可以改变，业务路线仍相同。比较文案差异时也要核对实际选路。',
      [
        evaluate,
        click(
          'all',
          '[data-guide=run-sample]',
          '运行全部样本',
          '点「运行全部样本」。核对分组统计和 23 行对照结果。',
          () => correctCount(23),
          { timeout: 30000 }
        ),
        click(
          'template',
          '[data-sample=receipt] [data-side=B]',
          '看回执变化',
          '点击「只改回执文案」一行的 B 组结果，查看实际回放。',
          () => visible('.trial-controls') && textOf('.trial-finding').includes('回执变化')
        ),
      ],
      { result: '.trial-finding' }
    ),
  };
}
