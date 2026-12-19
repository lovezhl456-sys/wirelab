import { readFixture } from '../../workflow/refund/steps.js';
import { el } from '../../shared/dom.js';
import { box, button, input, select, field, hint, notice, caseTableView } from '../views/controls.js';
import { sampleOf, evaluateSide } from './evaluation.js';
import { saveRecord } from '../library.js';
import {
  actions,
  ruleProblem,
  rulesVersion,
  isReviewed,
  reviewEvidence,
  captureEvidence,
  changesLabel,
  writeLabel,
  historicalSample,
  interruptionRules,
} from '../engine/audit.js';

function ruleEditor(row, i, container) {
  const entries = Object.entries(actions);
  const expect = select(entries, row.expect),
    forbid = select([['', '无'], ...entries.slice(1)], row.forbid);
  const text = input(row.text, true);
  const op = select(
    [
      ['', '待确认'],
      ['none', '禁止写入'],
      ['create', '仅新增指定申请'],
      ['update', '仅修改指定申请'],
      ['exchange', '仅创建指定换货单'],
    ],
    row.op
  );
  const order = input(row.order),
    caseId = input(row.caseId),
    amount = input(row.amount);
  const outcome = select(
    [
      '',
      '审核中',
      '需要补充凭证',
      '已自动通过',
      '已撤销',
      '在途',
      '派送中',
      '已签收',
      '请选择包裹',
      '暂无包裹',
      '物流查询超时',
      '等待确认',
      '换货已提交',
      '已有换货单',
      '库存不足',
      '已有退款申请',
      '已结束换货咨询',
    ].map(x => [x, x || '不限']),
    row.outcome
  );
  order.placeholder = '例 A2048';
  caseId.placeholder = '例 2';
  amount.placeholder = '元';
  amount.inputMode = 'decimal';
  caseId.inputMode = 'numeric';
  const fields = box(
    'review-fields',
    field('业务写入', op),
    field('订单号', order),
    field('申请编号', caseId),
    field('金额', amount),
    field('结果状态', outcome)
  );
  const item = input(row.item),
    spec = input(row.spec),
    parcel = select(
      [
        ['', '不限'],
        ['1', '包裹一'],
        ['2', '包裹二'],
      ],
      row.parcel
    );
  item.placeholder = '如 收纳盒';
  spec.placeholder = '如 海盐蓝';
  const service = box(
    'review-fields service-fields',
    field('换货商品', item),
    field('目标规格', spec),
    field('物流包裹', parcel)
  );
  const reveal = () => {
    service.hidden = op.value !== 'exchange' && !['shipping', 'exchange'].includes(expect.value);
  };
  expect.onchange = op.onchange = reveal;
  reveal();
  container.append(
    box(
      'trial-card sample-editor',
      field('第 ' + (i + 1) + ' 轮客户原话', text),
      field('预期动作', expect),
      field('禁止动作', forbid),
      fields,
      service
    )
  );
  return () => {
    const rule = {
      text: text.value.trim(),
      expect: expect.value,
      forbid: forbid.value,
      op: op.value,
      entry: row.entry,
      fault: row.fault,
    };
    if (!service.hidden) {
      if (item.value.trim()) rule.item = item.value.trim();
      if (spec.value.trim()) rule.spec = spec.value.trim();
      if (parcel.value) rule.parcel = +parcel.value;
    }
    const bad = message => {
      throw Error('第 ' + (i + 1) + ' 轮' + message + '。');
    };
    if (!rule.text) bad('缺少原话');
    if (rule.expect === rule.forbid) bad('预期和禁止动作不能相同');
    if (order.value.trim()) {
      rule.order = order.value.trim().toUpperCase();
      if (!/^[A-Z]{0,4}\d{3,}$/.test(rule.order)) bad('订单号不正确');
    }
    if (caseId.value.trim()) {
      const id = caseId.value.trim().replace(/^[#＃]/, '');
      if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(+id)) bad('请填写有效申请编号');
      rule.caseId = +id;
    }
    if (amount.value.trim()) {
      const value = amount.value.trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(value) || !(+value > 0) || !Number.isFinite(+value))
        bad('金额需大于零，最多两位小数');
      rule.amount = +value;
    }
    if (outcome.value) rule.outcome = outcome.value;
    return rule;
  };
}
export function editSample(studio, run, existing, id, onSave) {
  const data = existing || sampleOf(run, run.name);
  const { content } = studio.page('标注对话样本', 'evaluation'),
    name = input(data.name);
  const confirm = el('input');
  confirm.type = 'checkbox';
  const approval = el('label', null, 'review-approve');
  approval.append(confirm, '已逐轮核准预期和业务写入要求');
  content.append(
    field('样本名称', name),
    hint(
      '动作来自录制，仅供参考。核准前不计入通过率。退款写入需核对订单、申请、金额和状态。换货写入需核对订单、商品和目标规格。'
    )
  );
  const rules = data.rows.map((row, i) => ruleEditor(row, i, content));
  if (data.rows.length === 3 && data.rows[0].text.includes('收纳盒') && /包裹|物流/.test(data.rows[1].text)) {
    content.children[1].after(
      box(
        'trial-line',
        button('填入收纳盒案例的验收条件', () =>
          editSample(
            studio,
            null,
            {
              ...data,
              name: name.value,
              rows: rules.map((fn, i) => ({ ...interruptionRules[i], text: fn().text })),
            },
            id,
            onSave
          )
        )
      )
    );
  }
  const save = button(
    '保存测试样本',
    async () => {
      const rows = rules.map(fn => fn());
      if (confirm.checked)
        for (const [i, r] of rows.entries()) {
          const error = ruleProblem(r);
          if (error) throw Error('第 ' + (i + 1) + ' 轮' + error + '。');
        }
      const item = {
        ...data,
        name: name.value,
        rows,
        reviewed: confirm.checked ? rulesVersion : null,
        note: confirm.checked ? '已核准 · 逐轮核对申请' : '待复核 · 不计入通过率',
      };
      const key = await saveRecord(item, 'sample', id);
      await onSave(key);
      notice(
        confirm.checked
          ? '已核准。可复查原记录，或运行所选样本。'
          : '已存为待复核样本。可先试跑，再点「编辑预期」核准。'
      );
    },
    'trial-main'
  );
  content.addEventListener('input', e => {
    if (e.target !== confirm) confirm.checked = false;
  });
  content.append(box('trial-line review-save', approval, save, button('返回评测', studio.evaluate)));
}
export async function showReview(studio, custom) {
  const { content, signal } = studio.page(custom ? '复查原记录' : '错单复查', 'evaluation');
  const cases = custom
    ? [custom]
    : Object.entries(await readFixture('refund-regressions', signal)).map(([key, transcript]) =>
        historicalSample(transcript, key === 'explicitOrder' ? 'R03 · 同单多开申请' : 'R02 · 改错订单')
      );
  if (signal.aborted) return;
  const picker = select(
    cases.map((item, i) => [i, item.name]),
    0
  );
  picker.setAttribute('aria-label', '复查案例');
  picker.hidden = !!custom;
  const view = box('trial-content'),
    rerun = box('trial-content');
  const only = button('只看业务写入', () => {
    filter = !filter;
    display();
  });
  only.dataset.guide = 'review-writes';
  const run = button(
    '按原话重跑',
    async () => {
      const sample = cases[picker.value];
      const result = await evaluateSide(sample, 'B', { signal });
      if (signal.aborted || sample !== cases[picker.value]) return;
      const status = result.violations[0]?.why || (result.pending ? '待复核，未计入通过' : '通过');
      rerun.replaceChildren(
        el('strong', '本次重跑 · 本地自规划 · ' + status),
        ...captureEvidence(result.run).map(e =>
          box(
            'sample-overview',
            el('span', '第 ' + e.round + ' 轮 · ' + actions[e.action]),
            el('span', changesLabel(e.writes))
          )
        )
      );
    },
    'trial-main'
  );
  run.dataset.guide = 'review-retry';
  rerun.classList.add('review-result');
  content.append(
    box('trial-line', picker, only, run, button('返回评测', studio.evaluate)),
    hint(
      custom
        ? '原记录只读，重跑单独计算。'
        : '修复前的本地实测记录 · 2026-12-13。先找到错误路由，再核对具体改动的申请。'
    ),
    view,
    rerun
  );
  let filter = false;
  function display(selected) {
    const sample = cases[picker.value],
      { original, rows } = sample;
    const { violations, missing } = reviewEvidence(original, rows);
    const issues = violations.filter(v => !filter || v.business);
    const focus = selected || issues[0]?.round || 1;
    only.setAttribute('aria-pressed', String(filter));
    view.replaceChildren();
    if (!isReviewed(sample)) view.append(hint('预期待复核，以下差异仅供排查。'));
    if (missing) view.append(hint('原话有变动或业务快照缺失，原记录不能判为通过。'));
    if (!original?.length) return;
    const first = issues[0];
    const issue = first
      ? '首处偏差 · 第 ' + first.round + ' 轮 · ' + (filter ? first.business : first.why)
      : '未发现' + (filter ? '写入' : '已标注的') + '偏差';
    const steps = box('trial-line');
    view.append(el('strong', issue, first ? 'trial-issue' : 'trial-hint'), steps);
    for (const e of original) {
      const bad = issues.some(v => v.round === e.round);
      if (filter && !bad && !e.writes?.length) continue;
      const b = button(
        '第 ' + e.round + ' 轮' + (bad ? ' · 偏差' : ''),
        () => display(e.round),
        bad ? 'fail' : ''
      );
      b.setAttribute('aria-pressed', String(focus === e.round));
      steps.append(b);
    }
    const e = original.find(v => v.round === focus),
      rule = rows[focus - 1];
    if (!e || !rule) return;
    view.append(el('strong', '第 ' + focus + ' 轮 · ' + e.input), hint('客服回复 · ' + e.reply));
    if (e.input !== rule.text) {
      view.append(hint('此轮原话不同，不能直接比对。'));
      return;
    }
    const side = (cls, title, action, write) =>
      box('trial-card ' + cls, hint(title), el('strong', actions[action] || '未记录'), el('span', write));
    view.append(
      box(
        'trial-sides',
        side('trial-a', '预期', rule.expect, writeLabel(rule.op, rule)),
        side('trial-b', '原记录', e.action, changesLabel(e.writes))
      )
    );
    if (e.cases?.length || e.writes?.some(w => w.op === 'exchange')) view.append(caseTableView(e));
  }
  picker.onchange = () => {
    filter = false;
    rerun.replaceChildren();
    display();
  };
  display();
}
