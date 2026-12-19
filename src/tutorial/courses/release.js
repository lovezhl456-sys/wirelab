import { course, click, fill, gesture, field, touchNode, anchor, q, textOf, visible } from './steps.js';

const v1 = '订单 {{order}}：{{decision}}';
const v2 = '退款回执 {{order}}：{{decision}}';
const versions = ({ board: b }) => b.subflows.versions.read(['refund', 'receipt']).versions;
const pattern = graph => graph.nodes.find(n => n.id === 'format').config.pattern;

// 使用与主画布相同的校验和发布路径，仅播种当前练习内的历史版本。
function seed(count, run = false) {
  return async ctx => {
    const b = ctx.board,
      owner = b.graph.byId.get('receipt');
    for (const template of [v1, v2].slice(0, count)) {
      const draft = structuredClone(owner.child);
      draft.nodes.find(n => n.id === 'format').config.pattern = template;
      await b.subflows.versions.publish(['refund', 'receipt'], draft, owner, b.mobile);
      ctx.signal.throwIfAborted();
      owner.child = draft;
    }
    b.subflows.cards();
    if (run) await b.refund.run(false, { text: ctx.refundSamples.evidence, batch: true });
  };
}
const open = gesture(
  'enter',
  '.node[data-id=receipt]',
  '双击子流程',
  '双击「生成退款回执」卡片，触屏可连点两下。进入后顶部会显示返回路径。',
  { kind: 'double' },
  ({ board }) => board.lab.parents.at(-1)?.id === 'receipt' && board.graph.byId.has('format'),
  { grace: 900 }
);
const format = touchNode(
  'format',
  '选中填写回执',
  '点「填写回执」节点，打开它的回复模板参数。',
  ({ board }) => board.lab.node?.id === 'format' && visible(field('pattern'))
);
const write = (id, value, title) =>
  fill(
    id,
    field('pattern'),
    title,
    '把整个模板替换成「' + value + '」。也可以点下一步自动填写。',
    value,
    ({ board }) => board.lab.node?.config.pattern === value
  );
const preview = (id = 'preview', expected = 'ready') =>
  click(
    id,
    '#child-publish',
    '预览回执',
    '点右上角的预览按钮，等待一笔本地退款样本实际跑完。',
    () =>
      q('#release-dialog').open &&
      q('#release-result').dataset.state === expected &&
      (expected === 'error'
        ? q('#release-confirm').disabled && !!q('#release-problems button')
        : !!textOf('#release-reply')),
    { opens: true }
  );
const publish = n =>
  click(
    'publish',
    '#release-confirm',
    '练习发布 v' + n,
    '点「确认发布 v' + n + '」。这里只会写入本课临时版本，不影响工作区。',
    ctx =>
      !q('#release-dialog').open &&
      versions(ctx).length === n &&
      pattern(versions(ctx).at(-1).graph) === (n === 3 ? v1 : v2) &&
      textOf('#child-release-state').includes('v' + n)
  );
const history = click(
  'versions',
  '#child-versions',
  '打开版本记录',
  '点「版本记录」，看哪一版在练习中生效。',
  () =>
    q('#subflow-dialog').open &&
    q('#subflow-pick').options.length >= 2 &&
    textOf('#subflow-info').includes('当前生效'),
  { opens: true }
);
const selectV1 = fill(
  'v1',
  '#subflow-pick',
  '查看 v1',
  '把「选择版本」改为 v1，查看历史发布。单纯切换查看不会更改生效版。',
  '1',
  () => textOf('#subflow-info').includes('历史发布 · v1')
);
const lesson = (title, intro, finish, steps, options = {}) =>
  course('subflow', 'subflow', title, 'subflow', intro, finish, steps, { flow: true, ...options });

export const releaseCourses = {
  'receipt-check': lesson(
    '发现回执里的错字段',
    '先写错金额变量，定位错误，再让一笔退款跑通。',
    '金额变量应写成 {{amount}}。发现未知字段时发布会被拦截，修正后才能得到实际回执。',
    [
      open,
      format,
      write('typo', '退款 {{ammount}} 元', '试填错误字段'),
      preview('invalid', 'error'),
      click(
        'locate',
        anchor('release.fix'),
        '定位并修改',
        '模板里多写了一个 m。点「定位并修改」跳回出错的字段。',
        () => !q('#release-dialog').open && visible(field('pattern'))
      ),
      write('fix', '退款 {{amount}} 元', '修正金额字段'),
      preview(),
      fill('change', '#release-sample', '选小额样本', '切换到 A1024 的 39 元样本。', 'auto'),
      click(
        'again',
        '#release-run',
        '重跑样本',
        '点「运行样本」，确认回执中的金额也变成 39 元。',
        () => q('#release-result').dataset.state === 'ready' && textOf('#release-reply').includes('39')
      ),
    ],
    { result: '#release-reply' }
  ),
  publish: lesson(
    '三笔样本对比后发布',
    '用草稿对比当前生效的 v1，定位第一处变化，发布到练习区。',
    '三笔样本都比较过了。v2 保留在本课，v1 仍能查阅。退出练习不会把新回执发到正式画布。',
    [
      open,
      format,
      write('edit', v2, '改成新版回执'),
      preview(),
      click(
        'batch',
        '#release-all',
        '对比全部样本',
        '点「对比全部样本」，看三笔申请在发布版与草稿中的实际回执。',
        ({ board }) => {
          const p = board.subflows.releaseDialog?.preview;
          return p?.ok && p.rows?.length === 3 && p.rows.some(row => row.changed);
        }
      ),
      click(
        'diff',
        '#batch-rows .batch-row:first-child summary',
        '展开首处差异',
        '展开第一笔退款，找到第一个写出不同结果的内部节点。',
        () => textOf('#batch-rows .batch-detail').includes('填写回执')
      ),
      publish(2),
      history,
      selectV1,
    ],
    { prepare: seed(1), result: '#subflow-info' }
  ),
  rollback: lesson(
    '把回执回退到旧文案',
    '保留 v1、v2，按旧文案再发布一版，不覆盖历史。',
    '回退采用重新发布旧文案的方式。v3 已恢复 v1 的模板，v2 仍保留，可以继续核对。',
    [
      open,
      history,
      selectV1,
      click(
        'close',
        '#subflow-close',
        '回到子画布',
        '本课 v1 的模板是「' + v1 + '」。关闭记录，回到草稿修改它。',
        () => !q('#subflow-dialog').open
      ),
      format,
      write('restore', v1, '恢复旧模板'),
      preview(),
      publish(3),
    ],
    { prepare: seed(2), result: '#child-release-state' }
  ),
  'child-runs': lesson(
    '查看一次真实调用',
    '打开已跑完的本地退款，查看内部步骤和实际使用的版本。',
    '本次调用用的是练习区 v1。运行记录保留当时的输入、输出和选路依据，不受后续编辑影响。',
    [
      open,
      click(
        'runs',
        '#child-runs',
        '查运行记录',
        '点「运行记录」。练习已自动跑过一笔已附凭证的退款。',
        () =>
          q('#subflow-dialog').open && !!q('#subflow-steps button') && textOf('#subflow-info').includes('v1'),
        { opens: true }
      ),
      click(
        'step',
        '#subflow-steps button[data-node=format]',
        '查填写步骤',
        '点「填写回执」这一步，展开当时使用的字段。',
        () => q('#subflow-data').open && textOf('#subflow-values').includes('A2048')
      ),
    ],
    { prepare: seed(1, true), result: '#subflow-values' }
  ),
};
