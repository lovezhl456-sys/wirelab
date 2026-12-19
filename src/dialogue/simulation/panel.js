import { $, el } from '../../shared/dom.js';
import { box, select, field, hint } from '../views/controls.js';
import { icon } from '../../shared/icons.js';
import { cards, customerCard, openings } from './customer.js';
import { policies, stops } from './simulation.js';
import { actions, actionOf, changesLabel, evidenceAt, writeLabel } from '../engine/audit.js';
import { threshold } from '../../workflow/refund/binding.js';
import { versionName } from '../../workflow/subgraphs.js';
import { eventData } from '../engine/checkpoint.js';

export function showError(error) {
  if (error.name === 'AbortError') return;
  const area = $('sim-dialog').open ? $('sim-error') : $('lab-storage');
  area.hidden = false;
  area.textContent = error.message || '操作失败，请重试。';
}
export function control(label, fn, cls = '', id = '') {
  const b = el('button', label, 'sim-button ' + cls);
  b.type = 'button';
  if (id) b.id = id;
  b.onclick = async () => {
    if (b.disabled) return;
    try {
      const promise = fn(b);
      if (promise?.then) {
        b.disabled = true;
        await promise;
      }
    } catch (error) {
      showError(error);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
function profile(card) {
  const rows = [['任务订单', card.order]];
  if (card.amount != null) rows.push(['申请金额', card.amount + ' 元']);
  if (card.lines) rows.push(['客户行为', card.tag + ' · 按公开回复推进']);
  if (card.other) rows.push(['插问物流', card.other], ['更正后', card.revision + ' 元']);
  if (card.late)
    rows.push([
      '资料条件',
      { never: '始终没有单号', order: '第二问起有单号', amount: '第二问起有金额' }[card.late],
    ]);
  rows.push(['最多轮数', card.limit + ' 轮']);
  return box(
    'sim-private',
    el('strong', '私有资料 · 仅观察者可见'),
    ...rows.map(([key, value]) => box('', el('span', key), el('strong', value)))
  );
}
export function setupView(content, { id, config, onStart, onCompare }) {
  const menu = box('sim-choices'),
    side = box('sim-preview');
  const choose = select(
    cards.map(c => [c.id, c.name]),
    id
  );
  choose.setAttribute('aria-label', '客户场景');
  choose.className = 'sim-choose';
  const strategy = select(Object.entries(policies), 'adaptive');
  const policy = field('客服策略', strategy);
  const groups = box('lab-segments sim-groups');
  groups.setAttribute('role', 'group');
  groups.setAttribute('aria-label', '客户卡分组');
  for (const [group, label, first] of [
    ['refund', '退款客户 8', 'crossOrder'],
    ['services', '多场景 9', 'logistics'],
  ]) {
    const button = control(
      label,
      () => {
        choose.value = first;
        render();
      },
      '',
      'sim-group-' + group
    );
    button.dataset.group = group;
    groups.append(button);
  }
  const form = box('sim-setup', box('sim-menu', groups, choose, menu), side);
  const foot = box('sim-foot');
  const buttons = cards.map((card, i) => {
    const b = control(
      '',
      () => {
        choose.value = card.id;
        render();
      },
      'sim-card'
    );
    b.dataset.card = card.id;
    const mark = el('i');
    mark.innerHTML = icon(
      card.number
        ? card.number.startsWith('X')
          ? 'cycle'
          : 'layers'
        : ['diagram', 'message', 'cycle', 'orbit', 'spark', 'pause', 'close', 'pause'][i]
    );
    b.append(
      mark,
      box('', el('strong', card.name), el('small', (card.number ? card.number + ' · ' : '') + card.tag))
    );
    menu.append(b);
    return b;
  });
  function render() {
    const id = choose.value;
    const service = !!cards.find(c => c.id === id)?.number;
    for (const b of groups.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.group === (service ? 'services' : 'refund')));
    for (const [index, b] of buttons.entries()) {
      b.hidden = !!cards[index].number !== service;
      b.setAttribute('aria-pressed', String(b.dataset.card === id));
    }
    const variant = select(
      openings.map((o, i) => [i, o]),
      '0'
    );
    const reference = select([
      ['item', '用「刚才收纳盒」指代'],
      ['order', '指明订单 A2048'],
    ]);
    const cap = select([
      ['5', '最多 5 轮'],
      ['3', '最多 3 轮'],
      ['2', '最多 2 轮'],
    ]);
    const details = box('sim-overview');
    const card = () => {
      const c = customerCard(id, { variant: variant.value, explicit: reference.value === 'order' });
      if (id === 'neverOrder') c.limit = +cap.value;
      return c;
    };
    function preview() {
      const c = card();
      details.replaceChildren(
        el('h3', c.name),
        el('p', c.description),
        box('sim-opener', el('small', '开场白'), el('p', c.opening)),
        profile(c)
      );
    }
    variant.onchange = reference.onchange = cap.onchange = preview;
    const options = box('sim-options', policy);
    if (id === 'orderCue') options.append(field('开场措辞', variant));
    if (id === 'crossOrder') options.append(field('回到退款时', reference));
    if (id === 'neverOrder') options.append(field('实验上限', cap));
    side.replaceChildren(details, options);
    preview();
    const model = config.mode === 'model';
    const note = model
      ? '将调用所选模型，可能产生费用。未披露资料只在本机使用。'
      : '本地模拟 · 独立实验，不改动当前对话';
    const start = once => onStart(card(), strategy.value, once);
    const actions = box(
      'sim-actions',
      control('对比三种策略', () => onCompare(card(), false), '', 'sim-batch'),
      control(model ? '调用模型跑一轮' : '单轮开始', () => start(true), '', 'sim-step-start'),
      control(model ? '调用模型开始' : '开始模拟', () => start(false), 'sim-main', 'sim-start')
    );
    if (model) actions.firstChild.textContent = '本地对比策略';
    if (id === 'orderCue')
      actions.prepend(control('对比三种说法', () => onCompare(card(), true), '', 'sim-phrases'));
    foot.replaceChildren(hint(note), actions);
  }
  choose.onchange = render;
  content.append(form, foot);
  render();
}
export function detailView(content, run, round, { retry, trace }) {
  const { sim } = run,
    turn = run.turns[round - 1];
  const info = box('sim-overview', el('h3', sim.card.name), el('p', sim.card.description), profile(sim.card));
  const flow = run.flows[0];
  const child = flow.graph.nodes.find(n => n.config?.refundTask === 'receipt' || n.id === 'receipt');
  const version = flow.bound ? versionName(child?.releaseVersion) : '内置版本';
  const meta = el('details', null, 'sim-meta');
  meta.append(
    el('summary', '查看实验条件'),
    hint('客户规则 ' + sim.card.version + ' · 种子 ' + sim.card.seed),
    hint('策略 ' + sim.strategyVersion + ' · 评测 ' + sim.rulesVersion)
  );
  if (flow.bound) meta.append(hint('画布快照 ' + flow.source));
  if (sim.servicesVersion) meta.append(hint('物流与换货数据 · ' + sim.servicesVersion));
  if (sim.models)
    meta.append(
      hint(
        '规划 ' + (sim.policy === 'adaptive' ? sim.models.planner : '固定') + ' · 执行 ' + sim.models.executor
      )
    );
  info.append(
    hint(
      policies[sim.policy] +
        ' · ' +
        (flow.bound ? '画布快照' : '内置流程') +
        ' · 凭证阈值 ' +
        threshold(flow.graph) +
        ' 元'
    ),
    hint('生成退款回执 · ' + version),
    meta
  );
  if (!turn) {
    content.append(info);
    return;
  }
  const { customer, check } = turn;
  const read = eventData(turn, 'read'),
    e = evidenceAt(run, round - 1);
  const row = (title, text) => box('sim-info', el('small', title), el('p', text));
  const story = box(
    'sim-story',
    el('h3', '第 ' + round + ' 轮 · ' + (customer.source === 'manual' ? '人工接管' : '自动客户')),
    row('听到的客服回复', customer.heard || '会话开始，还没有客服回复。'),
    row('发言依据', customer.reason),
    row('本轮公开发言', turn.input)
  );
  const known = customer.state?.disclosed;
  if (known) {
    const fields = {
      order: '订单',
      amount: '金额',
      item: '商品',
      spec: '规格',
      parcel: '包裹编号',
      other: '插问订单',
      evidence: '凭证',
      paused: '暂停',
    };
    const text = Object.entries(known)
      .map(
        ([k, v]) =>
          fields[k] + ' ' + (typeof v === 'boolean' ? (v ? '是' : '否') : v + (k === 'amount' ? ' 元' : ''))
      )
      .join(' · ');
    story.append(row('截至本轮已披露', text || '尚未披露订单和金额'));
  }
  story.append(
    row(
      '执行读取',
      '记忆 v' +
        read.version +
        ' · 策略 v' +
        read.strategy?.revision +
        ' · ' +
        (actions[e.action] || '未识别')
    )
  );
  if (check)
    story.append(
      row(
        '独立预期 · 不发送给模型',
        actions[check.rule.expect] + ' · ' + writeLabel(check.rule.op, check.rule)
      )
    );
  story.append(row('实际写入', changesLabel(e.writes)));
  if (check?.why) story.append(el('p', check.why, 'trial-issue'));
  content.append(
    box('sim-detail', info, story),
    box(
      'sim-foot',
      control('查看执行链路', () => trace(round)),
      control('从本轮另试', () => retry(round), 'sim-main')
    )
  );
}
export function compareView(content, runs, { compare, replay, variant = false }) {
  const picks = [0, 1],
    rows = [];
  const go = control('同步回放', () => compare(...picks.map(i => runs[i])), 'sim-main', 'sim-sync');
  const buttons = box('sim-actions', go);
  function sync() {
    for (const [index, b] of rows.entries()) {
      const rank = picks.indexOf(index);
      b.setAttribute('aria-pressed', String(rank >= 0));
      b.textContent = rank < 0 ? '选择' : rank ? 'B' : 'A';
    }
    go.disabled = picks.length !== 2;
  }
  const heading = variant ? '只改变开场措辞，三组都用会话自规划。' : '同一客户条件和流程，各组独立运行。';
  content.append(hint(heading + '点轮次查看实际对话，选择两组可同步回放。'));
  runs.forEach((r, i) => {
    const { sim, turns } = r;
    const pick = control(
      '',
      () => {
        const at = picks.indexOf(i);
        if (at >= 0) picks.splice(at, 1);
        else if (picks.length === 2) picks[1] = i;
        else picks.push(i);
        sync();
      },
      'sim-pick'
    );
    pick.setAttribute('aria-label', '选择第 ' + (i + 1) + ' 组');
    rows.push(pick);
    const title = variant ? openings[sim.card.variant] : policies[sim.policy];
    const path = box('sim-path');
    for (const t of turns) {
      const b = control(
        t.round +
          ' ' +
          (t.events.find(e => e.id === 'workflow')?.data.effect?.status || actions[actionOf(t)] || '结束'),
        () => replay(r, t.round)
      );
      b.title = t.input + ' → ' + t.reply;
      path.append(b);
    }
    content.append(
      box(
        'sim-result',
        pick,
        box('sim-result-main', el('strong', title), path),
        box(
          'sim-result-end',
          el('b', turns.length + ' 轮'),
          hint(stops[sim.status]),
          control('重播', () => replay(r))
        )
      )
    );
  });
  sync();
  content.append(box('sim-foot', hint('首问和回复均来自实际执行。已接管的分支不计入自动对照。'), buttons));
}
