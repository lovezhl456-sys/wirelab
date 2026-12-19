import { course, click, active, anchor, textOf, visible, q, all } from './steps.js';

const result = (api, i) => api.turns()[i]?.events.find(e => e.id === 'workflow')?.data;
const data = (api, i) => result(api, i)?.effect;
export const sceneCourses = {
  'scene-parcel': course(
    'planning',
    'dialogue',
    '查物流，选第二个包裹',
    'layers',
    '用指定入口查到拆分发货的两个包裹，核对派送时间。',
    '包裹二是文件夹和标签纸。物流只读取包裹记录，不会创建或修改退款申请。',
    [
      click(
        'shipping-entry',
        '[data-scene=shipping]',
        '指定物流入口',
        '点「物流」，这次只运行物流查询。',
        () => active('[data-scene=shipping]') && visible('[data-service=shipping-1]')
      ),
      click(
        'two-parcels',
        '[data-service=shipping-1]',
        '查 A2048',
        '点「查 A2048」，查看两件包裹的状态。',
        api => data(api, 0)?.parcels?.length === 2
      ),
      click(
        'choose-two',
        anchor('service.parcel.2'),
        '选择包裹二',
        '点「包裹 2 · 派送中」，只查看这件包裹的进度。',
        api => data(api, 1)?.parcel?.number === 2 && !!data(api, 1)?.parcel?.updated
      ),
      click(
        'parcel-task',
        '[data-view=tasks]',
        '打开任务',
        '选择「任务」，核对物流卡上的订单、包裹和更新时间。',
        () => active('[data-view=tasks]') && /派送中/.test(textOf('.task-card[data-kind=shipping]'))
      ),
    ],
    { result: '.task-card[data-kind=shipping]' }
  ),
  'scene-exchange': course(
    'planning',
    'dialogue',
    '确认一次换货',
    'cycle',
    '在本地订单里选商品、核对库存，再提交一次换货。',
    '收纳盒换为海盐蓝，换货单 EX-001 对应库存从 3 件变成 2 件。确认前没有扣减库存。',
    [
      click(
        'open-swap',
        '[data-start=exchange]',
        '提出换货',
        '点「收纳盒想换个颜色」，从订单 A2048 开始。',
        api => data(api, 0)?.code === 'item'
      ),
      click(
        'pick-box',
        anchor('service.item.A2048-1'),
        '选收纳盒',
        '在客服给出的商品中选「收纳盒」。',
        api => data(api, 1)?.code === 'spec'
      ),
      click(
        'pick-blue',
        anchor('service.spec.海盐蓝'),
        '选海盐蓝',
        '点「海盐蓝」，看看确认前的可用数量。',
        api => data(api, 2)?.code === 'offer' && data(api, 2).available === 3
      ),
      click(
        'confirm-trade',
        anchor('service.confirm'),
        '确认换货',
        '核对原规格和新颜色，再点「确认换货」。本次只使用练习库存。',
        api => data(api, 3)?.record?.remaining === 2 && api.turns()[3].after.tasks.exchanges?.length === 1
      ),
      click(
        'inspect-trade',
        '.lab-exchange[data-round="4"] .lab-link-button',
        '追踪换货写入',
        '查看第 4 轮链路，找到「提交换货单」节点。',
        () => visible('.path-map [data-node=submit]')
      ),
    ],
    { result: '.path-map' }
  ),
  'scene-conflict': course(
    'strategy',
    'dialogue',
    '同一件商品退还是换',
    'branch',
    '已有待补件退款时，再试一次换货，观察冲突保护。',
    '在客户明确撤销以前，原退款 #2 保留待补件状态。换货没有提交，也没有消耗库存。',
    [
      click(
        'refund-box',
        '[data-start=refund]',
        '提出收纳盒退款',
        '点「收纳盒破损，申请退款」，先建立一笔待补件申请。',
        api => result(api, 0)?.caseId === 2 && result(api, 0)?.outcome === '需要补充凭证'
      ),
      click(
        'exchange-entry',
        '[data-scene=exchange]',
        '切换到换货',
        '选择「换货」，切换场景不会自动撤销退款。',
        () => active('[data-scene=exchange]')
      ),
      click(
        'try-exchange',
        '[data-service=exchange-1]',
        '尝试换同一件商品',
        '点「收纳盒」，让工作流核对已有售后。',
        api => data(api, 1)?.conflictId === 2
      ),
      click(
        'keep-refund',
        anchor('service.keep-refund'),
        '保留退款',
        '点「保留退款」，结束换货咨询。',
        api =>
          data(api, 2)?.code === 'ended' &&
          api.turns()[2].after.fields.caseId?.value === 2 &&
          !api.turns()[2].after.tasks.exchanges?.length
      ),
      click(
        'view-tasks',
        '[data-view=tasks]',
        '查看两个任务',
        '点「任务」，核对原申请和换货状态。',
        () =>
          /需要补充凭证/.test(textOf('.task-card[data-kind=refund]')) &&
          /已结束/.test(textOf('.task-card[data-kind=exchange]'))
      ),
    ],
    { result: '.task-list' }
  ),
  'scene-compare': course(
    'strategy',
    'evaluation',
    '按任务阶段对齐回放',
    'classify',
    '同一位客户分别跑三种策略，选择两次记录对照。',
    '任务对齐保留两侧真实轮次，未发生的阶段留空。选路差异、首次违规和最终状态可以分别核对。',
    [
      click(
        'start-demo',
        '#lab-simulate',
        '打开模拟客户',
        '点「模拟客户」，查看新一组跨场景演练。',
        () => visible('#sim-group-services'),
        { opens: true }
      ),
      click(
        'choose-service',
        '#sim-group-services',
        '切到多场景',
        '点「多场景 9」，本课使用两种入口查物流。',
        () => active('#sim-group-services') && /两种入口/.test(textOf('.sim-preview'))
      ),
      click(
        'run-three',
        '#sim-batch',
        '对比三种策略',
        '一键独立运行三组本地客户。',
        () => all('.sim-result').length === 3 && visible('#sim-sync')
      ),
      click(
        'pair-demo',
        '#sim-sync',
        '同步回放',
        '保留默认选择的 A、B 两组，点「同步回放」。',
        () => visible('[data-align=task]'),
        { opens: true }
      ),
      click(
        'match-stage',
        '[data-align=task]',
        '按任务阶段',
        '点「按任务阶段」，查看两侧物流查询的原始轮号。',
        () =>
          active('[data-align=task]') && q('.trial-final') && textOf('.trial-content').includes('A 第 1 轮')
      ),
    ],
    { result: '.alignment-row' }
  ),
};
