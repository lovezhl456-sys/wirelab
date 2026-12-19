import { scenes, stages } from '../scenarios/routes.js';
import { compareTrials } from './diff.js';
import { compactLayout } from '../views/inspector.js';
import { HistoryCanvas } from '../../history/canvas.js';
import { svg } from '../../canvas/geometry.js';
import { eventData, workflowOf } from '../engine/checkpoint.js';
import { fieldNames, strategyFields } from '../engine/planner.js';
import { runTurn } from './trials.js';
import { saveRecord } from '../library.js';
import { el } from '../../shared/dom.js';
import {
  box,
  button,
  hint,
  notice,
  select,
  field,
  input,
  dataView,
  disclosure,
  memoryValues,
} from '../views/controls.js';

function side(label, turn, record, cls, run) {
  const card = box('trial-card ' + cls, el('strong', label));
  if (!turn) {
    card.append(hint('— 本侧没有这一轮'));
    return card;
  }
  const info = eventData(turn, 'read'),
    work = workflowOf(turn);
  const action = eventData(turn, 'reply')?.action;
  const option = work.options?.find(o => o.id === action);
  const delayed = run.planLog.some(e => e.round === turn.round && e.kind === 'superseded');
  card.append(
    el('p', '客户 · ' + turn.input),
    hint(
      info
        ? '记忆 v' +
            info.version +
            ' · ' +
            info.step +
            ' · ' +
            (info.strategy?.askPriority === 'amount' ? '金额优先' : '订单优先')
        : '无读取记录'
    )
  );
  if (delayed) card.append(el('p', '较早规划迟到，已丢弃。执行快照保持不变。', 'trial-manual'));
  if (turn.intervention)
    card.append(
      el(
        'p',
        '手动干预 · ' +
          turn.intervention
            .map(
              d =>
                (fieldNames[d.key] || strategyFields[d.key] || d.key) +
                ' ' +
                (d.before ?? '空') +
                ' → ' +
                (d.after ?? '空')
            )
            .join('、'),
        'trial-manual'
      )
    );
  card.append(
    el('p', record?.why || '— 本侧没有这个步骤', 'trial-why'),
    hint('动作 · ' + (option?.label || '未完成') + (work.outcome ? '　结果 · ' + work.outcome : '')),
    el('p', turn.reply, 'trial-answer')
  );
  return card;
}

/** @param {{
 *   single?:boolean, back?:()=>void, continueB?:boolean, issue?:string,
 *   focusRound?:number, focusEvent?:string, labels?:string[], sampleSide?:string, alignment?:string
 * }} [options] */
export function showComparison(studio, a, b, from, options = {}) {
  const {
    single = false,
    back,
    continueB = false,
    issue,
    focusRound,
    focusEvent = 'reply',
    labels,
    sampleSide = 'B',
    alignment = 'round',
  } = options;
  const { content, signal } = studio.page(single ? '会话回看' : '同步回放', 'compare');
  const { frames, first, summary, markers } = compareTrials(a, b, from, alignment);
  const aligned = alignment === 'task';
  const pairText = p =>
    aligned
      ? (scenes[p.kind]?.name || '会话') +
        ' · ' +
        stages[p.phase] +
        ' · A ' +
        (p.left ? '第 ' + p.left.round + ' 轮' : '—') +
        ' / B ' +
        (p.right ? '第 ' + p.right.round + ' 轮' : '—')
      : '第 ' + p.round + ' 轮';
  const both = labels || ['A · ' + a.name, 'B · ' + b.name];
  if (!frames.length) {
    content.append(hint('没有可回看的步骤。'));
    return;
  }
  const decision = frames[first.decision];
  if (decision) {
    content.dataset.divergence = decision.node;
    content.dataset.routeA = decision.a?.port || decision.a?.output?.step || '';
    content.dataset.routeB = decision.b?.port || decision.b?.output?.step || '';
  }
  const stops = [
    ['decision', '首个业务分歧'],
    ['field', '首个字段变化'],
    ['wording', '首个文案变化'],
  ];
  if (aligned) {
    first.route = markers.route;
    stops.unshift(['route', '首个选路差异']);
  }
  const target = select(stops);
  target.setAttribute('aria-label', '自动暂停位置');
  const start =
    aligned && markers.route >= 0
      ? markers.route
      : first.decision >= 0
        ? first.decision
        : first.wording >= 0
          ? first.wording
          : first.field;
  let index = focusRound
    ? frames.findIndex(
        f =>
          (sampleSide === 'A' ? f.pair.left : f.pair.right)?.round === focusRound &&
          (sampleSide === 'A' ? f.a : f.b)?.kind === focusEvent
      )
    : Math.max(0, start);
  if (index < 0) index = 0;
  if (!single) target.value = stops.find(([id]) => first[id] >= 0)?.[0] || 'decision';
  const label = el('strong'),
    finding = el('span', single ? a.name : summary, 'trial-finding');
  const head = box(
    'trial-line',
    button('‹ 返回', back),
    finding,
    button('存为样本', () => studio.sample(sampleSide === 'A' ? a : b))
  );
  const retryB = button('另试 B', () => studio.fork(b, frames[index].pair.right.round));
  if (!single) head.append(retryB);
  content.append(head);
  if (issue) content.append(el('p', issue, 'trial-issue'));
  if (!single) {
    const switcher = box('trial-line trial-alignment');
    switcher.setAttribute('role', 'group');
    switcher.setAttribute('aria-label', '回放对齐方式');
    for (const [key, title] of [
      ['round', '按真实轮次'],
      ['task', '按任务阶段'],
    ]) {
      const change = button(title, () =>
        studio.compare(a, b, from, {
          single,
          back,
          continueB,
          issue,
          focusRound,
          focusEvent,
          labels,
          sampleSide,
          alignment: key,
        })
      );
      change.dataset.align = key;
      change.setAttribute('aria-pressed', String(key === alignment));
      switcher.append(change);
    }
    const route = button(markers.route < 0 ? '选路相同' : '首个选路差异 ↗', () => jump(markers.route));
    route.disabled = markers.route < 0;
    const violation = button(
      markers.violation >= 0 ? '首次违规 ↗' : markers.checked ? '未发现违规' : '未完整标注',
      () => jump(markers.violation)
    );
    violation.disabled = markers.violation < 0;
    const summaryState = disclosure(
      markers.finalChanged ? '最终状态有差异' : '最终状态一致',
      dataView(markers.finalA, markers.finalB, ['A 结束时', 'B 结束时'])
    );
    summaryState.classList.add('trial-final');
    const marks = box('trial-line trial-markers', route, violation);
    const row = box('alignment-row', switcher, marks);
    content.append(row);
    if (aligned) content.append(hint('按场景、订单和任务阶段对齐。A、B 显示原轮次，未经过的阶段留空。'));
    if (markers.why && !issue) content.append(el('p', markers.why, 'trial-issue'));
    content.append(summaryState);
  }
  if (labels) head.append(hint('存样本 · ' + sampleSide + ' 组'));
  if (continueB) notice('已独立保存 B。回放只读取记录，继续发送才会运行下一轮。');
  let progress = false;
  const play = button(
    '▶ 播放',
    () => {
      if (timer) {
        pause();
        return;
      }
      progress = true;
      if (index === frames.length - 1) move(0);
      play.textContent = '暂停';
      timer = setInterval(() => {
        if (index < frames.length - 1) move(index + 1);
        if (index === first[target.value] || index === frames.length - 1) pause();
      }, 500);
    },
    'trial-main'
  );
  const position = el('input');
  position.type = 'range';
  position.min = '0';
  position.max = String(frames.length - 1);
  position.step = '1';
  position.setAttribute('aria-label', '同步回放进度');
  position.oninput = () => jump(+position.value);
  const prev = button('上一步', () => jump(index - 1)),
    next = button('下一步', () => jump(index + 1));
  const locator = button('定位', () => jump(first[target.value]));
  const steps = select(frames.map((f, i) => [i, pairText(f.pair) + ' · ' + f.name]));
  steps.setAttribute('aria-label', '定位回放步骤');
  steps.onchange = () => jump(+steps.value);
  const controls = box(
    'trial-line trial-controls',
    button('回到起点', () => jump(0)),
    prev,
    play,
    next,
    steps
  );
  if (!single) controls.append(target, locator);
  const status = el('span', null, 'trial-hint');
  const heading = box('trial-line', label, status);
  const map = svg('svg', { class: 'trial-map', role: 'group', 'aria-label': '实际路径对照图' });
  const card = box('trial-canvas', map);
  const rightMap = svg('svg', { class: 'trial-map', role: 'group', 'aria-label': 'B 实际路径' });
  const rightCard = box('trial-canvas', rightMap);
  const titleA = el('strong', null, 'map-title trial-a'),
    titleB = el('strong', null, 'map-title trial-b');
  const legend = box(
    'trial-legend',
    el('span', '共同路径'),
    el('span', 'A 独有', 'trial-a'),
    el('span', 'B 独有', 'trial-b')
  );
  const chart = box('trial-chart', card, legend),
    rail = box('trial-side');
  const panels = box('trial-sides'),
    details = box('trial-details');
  const grid = box('trial-grid', chart, rail);
  content.append(controls, position, heading, grid, details);
  rail.append(panels);
  if (single) legend.hidden = true;
  let timer = 0;
  function pause() {
    clearInterval(timer);
    timer = 0;
    play.textContent = '▶ 播放';
  }
  signal.addEventListener('abort', pause, { once: true });
  function jump(i) {
    pause();
    progress = true;
    move(i);
  }
  target.onchange = () => jump(first[target.value] >= 0 ? first[target.value] : index);
  function selectNode(id) {
    const current = frames[index];
    const found = frames.findIndex(
      f =>
        f.pair === current.pair && f.scope === current.scope && f.node === id && (f.a || f.b).kind === 'node'
    );
    if (found >= 0) jump(found);
  }
  function openChild(id) {
    const current = frames[index];
    const scope = JSON.stringify([...JSON.parse(current.scope), id]);
    const nested = frames.findIndex(f => f.pair === current.pair && f.scope === scope);
    if (nested >= 0) jump(nested);
  }
  const canvas = new HistoryCanvas(map, selectNode, openChild);
  const secondary = new HistoryCanvas(rightMap, selectNode, openChild);
  let group;
  function mount(pair, scope) {
    const matches = frames.filter(f => f.pair === pair && f.scope === scope);
    const visited = new Set(matches.map(f => f.node));
    // 不同场景没有公共坐标系。真实轮次同步，单独布局各自的图，避免同位置的节点互相遮挡。
    const kind = t => t?.received?.route?.kind || 'refund';
    const left = kind(pair.left),
      right = kind(pair.right);
    const split = !!(left !== right && pair.A.scopes[scope] && pair.B.scopes[scope]);
    grid.classList.toggle('split-scenes', split);
    legend.hidden = single || split;
    if (split) {
      titleA.textContent = 'A · ' + scenes[left].name;
      titleB.textContent = 'B · ' + scenes[right].name;
      card.prepend(titleA);
      rightCard.prepend(titleB);
      chart.append(rightCard);
    } else {
      titleA.remove();
      rightCard.remove();
    }
    function build(data) {
      const g = data.scopes[scope];
      if (!g) return;
      const nodes = structuredClone(g.nodes.filter(n => visited.has(n.id)));
      const edges = g.edges.filter(e => visited.has(e.from) && visited.has(e.to));
      const shown = { ...g, nodes, edges };
      if (scope === '[]')
        compactLayout(shown, matchMedia(split ? '(max-width: 1060px)' : '(max-width: 540px)').matches);
      return shown;
    }
    group = { pair, scope, matches, split, A: build(pair.A), B: build(pair.B) };
  }
  function move(i) {
    index = Math.max(0, Math.min(frames.length - 1, i));
    const f = frames[index],
      pair = f.pair;
    steps.value = String(index);
    position.value = String(index);
    locator.disabled = first[target.value] < 0;
    prev.disabled = !index;
    next.disabled = index === frames.length - 1;
    label.textContent = pairText(pair) + ' · ' + f.name;
    retryB.disabled = !pair.right;
    status.textContent =
      index +
      1 +
      ' / ' +
      frames.length +
      (single
        ? ''
        : index === first[target.value]
          ? ' · ' + target.selectedOptions[0].text
          : locator.disabled
            ? ' · 无此差异'
            : '');
    if (group?.pair !== pair || group.scope !== f.scope) mount(pair, f.scope);
    const { A: gA, B: gB, matches } = group;
    chart.hidden = !gA && !gB;
    grid.classList.toggle('no-map', chart.hidden);
    if (!chart.hidden) {
      const partial = progress ? matches.slice(0, matches.indexOf(f) + 1) : matches;
      if (gA) gA.used = partial.flatMap(step => step.a?.sent || []);
      if (gB) gB.used = partial.flatMap(step => step.b?.sent || []);
      const visible = new Set(partial.map(step => step.node));
      const paint = (view, left, right) => {
        view.draw(left, right, !single, null);
        view.select(f.node);
        for (const [id, node] of view.nodeEls) node.classList.toggle('not-used', !visible.has(id));
      };
      paint(canvas, gA, single || group.split ? null : gB);
      if (group.split) paint(secondary, null, gB);
    }
    panels.replaceChildren(side(both[0], pair.left, f.a, 'trial-a', a));
    if (!single) panels.append(side(both[1], pair.right, f.b, 'trial-b', b));
    const result = dataView(
      f.a?.output,
      single ? undefined : f.b?.output,
      single ? ['记录', ''] : ['A', 'B']
    );
    const memory = disclosure(
      '执行读取的记忆与策略',
      dataView(memoryValues(pair.left?.memory), single ? undefined : memoryValues(pair.right?.memory))
    );
    memory.open = (f.a || f.b).kind === 'read' && !!f.field;
    const io = disclosure(
      '查看当前步骤输入与输出',
      el('h4', '输入'),
      dataView(f.a?.input, single ? undefined : f.b?.input),
      el('h4', '输出'),
      result
    );
    io.open = (f.a || f.b).kind === 'business' || (!!f[target.value] && !single);
    details.replaceChildren(memory, io);
    if (!single && first.wording === index && pair.left && pair.right) {
      details.prepend(
        hint(
          pair.left.reply === pair.right.reply
            ? '模板回执有变化，最终对客回复相同。'
            : '最终对客回复发生变化。'
        )
      );
    }
  }
  if (continueB) {
    const msg = input('', false);
    msg.placeholder = '继续向 B 发送一句客户消息';
    msg.maxLength = 600;
    const send = button(
      '继续 B',
      async () => {
        const text = msg.value.trim();
        if (!text) throw Error('请填写下一句客户消息。');
        const copy = structuredClone(b),
          t = await runTurn(copy, text, { signal });
        copy.name = b.name.replace(/ · 续到第 \d+ 轮$/, '') + ' · 续到第 ' + t.round + ' 轮';
        await saveRecord(copy);
        if (!signal.aborted)
          await studio.compare(a, copy, from, { continueB: true, back, focusRound: t.round, alignment });
      },
      'trial-main'
    );
    msg.onkeydown = e => {
      if (e.key === 'Enter' && !e.isComposing) send.click();
    };
    content.insertBefore(box('trial-line trial-continue', field('B 的下一轮', msg), send), details);
  }
  move(index);
}
