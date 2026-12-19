import { serviceFields } from '../scenarios/routes.js';
import { routeInfo, taskView } from './scenarios.js';
import { evidenceAt } from '../engine/audit.js';
import { intents } from '../engine/planner.js';
import { linkageSnapshot } from './linkage.js';
import { el as element, setSegment } from '../../shared/dom.js';
import { renderEvent, renderPlanning } from './events.js';
import { roundLabel, memoryTable, strategyCard } from './fields.js';

function renderTasks(bar, turn, state, ordinary) {
  const pos = state.turns.findIndex(t => t === turn);
  const query = turn?.received?.query;
  const fields = (turn?.after || turn?.memory || state.memory).fields;
  let last;
  for (let i = pos < 0 ? state.turns.length - 1 : pos; i >= 0; i--) {
    const writes = evidenceAt(state, i).writes;
    if (writes?.length) {
      last = writes.at(-1);
      break;
    }
  }
  bar.hidden = !turn || (!ordinary && !query && !last && !turn.received?.route);
  if (bar.hidden) return;
  const label = (key, value) => {
    const n = element('span', key);
    n.append(element('strong', value || '—'));
    return n;
  };
  const target = fields.order?.value;
  const item = last?.after || last?.before;
  const route = turn?.received?.route,
    trade = (turn?.after || turn?.memory)?.tasks?.exchange;
  const exchange = route?.kind === 'exchange';
  const recent =
    item &&
    (item.line
      ? '换货 ' + item.order + ' ' + item.id
      : (last.op === 'create' ? '新增 ' : '修改 ') + item.order + ' #' + item.id);
  const inquiry = query || turn?.received?.intent === 'progress';
  bar.replaceChildren(
    label(
      exchange ? '本轮换货' : inquiry ? '本轮查询' : '本轮任务',
      exchange
        ? [route.order, route.item].filter(Boolean).join(' ') || '等待订单号'
        : query
          ? (query.kind === 'shipping' ? '物流' : intents[query.kind] || '咨询') + ' ' + (query.order || '')
          : inquiry
            ? '退款 ' + (target || '')
            : route
              ? '退款 ' + route.taskId
              : '退款'
    ),
    label(
      fields.paused?.value ? '已暂停' : '退款目标',
      target && target + (fields.caseId ? ' #' + fields.caseId.value : '')
    ),
    label(exchange ? '换货进度' : '最近写入', exchange ? trade?.record?.id || trade?.status : recent)
  );
}
export function renderTracePanel(
  { $, linkage, selectRound, highlight, renderStrip },
  { state, turns, pending, planner, mode, view, binding, traceFocus, linkageRound, selected, ordinary }
) {
  const turn = turns.find(item => item.round === selected) || turns.at(-1);
  const list = $('lab-trace-body'),
    picker = $('lab-round');
  const showLinkage = view === 'linkage';
  renderTasks(
    $('lab-tasks'),
    showLinkage ? turns.find(t => t.round === linkageRound) || turns.at(-1) : turn,
    state,
    ordinary
  );
  renderStrip(showLinkage ? linkageRound ?? (turns.at(-1)?.round || 0) : turn?.round);
  const graph = $('lab-linkage');
  if (!showLinkage && !graph.hidden) linkage.reset();
  graph.hidden = !showLinkage;
  list.hidden = showLinkage;
  setSegment($('lab-view'), 'view', view);
  $('lab-round-field').hidden = !showLinkage && view !== 'trace';
  if (showLinkage || view === 'trace') {
    const key = view + ':' + turns.map(t => t.round).join(',');
    if (picker.dataset.key !== key) {
      const options = turns
        .slice()
        .reverse()
        .map(t => new Option(roundLabel(t.round), t.round));
      if (showLinkage) options.unshift(new Option('实时联动', ''));
      if (!options.length) options.push(new Option('尚未运行', ''));
      picker.replaceChildren(...options);
      picker.dataset.key = key;
    }
    picker.disabled = !turns.length;
    picker.value = (showLinkage ? linkageRound : turn?.round) ?? '';
  }
  if (showLinkage) {
    const snapshot = linkageSnapshot({
      memory: state.memory,
      turns,
      planLog: state.planLog,
      round: linkageRound,
      pending,
      plannerBusy: planner?.busy,
      mode,
    });
    $('lab-version').textContent = snapshot.memory.status;
    $('lab-trace-caption').textContent = snapshot.historical
      ? '点击连线查看本轮记录'
      : '点击连线查看写入、读取和反馈';
    linkage.render(snapshot);
    return;
  }
  const key = view + ':' + (view === 'trace' ? turn?.round : '');
  const opened = new Map(
    list.dataset.key === key
      ? [...list.querySelectorAll('details')].map(item => [item.dataset.key || item.dataset.stage, item.open])
      : []
  );
  list.dataset.key = key;
  const memory = view === 'trace' && turn ? turn.memory : state.memory;
  $('lab-version').textContent = '记忆 v' + memory.version;
  $('lab-trace-caption').textContent =
    view === 'trace' && turn
      ? roundLabel(turn.round) + ' · ' + (turn.mode === 'model' ? '模型工作流' : '本地模拟') + ' · 执行快照'
      : planner?.busy
        ? '会话规划更新中'
        : '会话策略随资料和工作流反馈更新';
  list.replaceChildren();
  if (view === 'tasks') {
    taskView(list, state, selectRound);
    return;
  }
  if (view === 'strategy') {
    renderPlanning(list, opened, state, planner);
    return;
  }
  if (view === 'memory') {
    if (memory.strategy) list.append(strategyCard(memory.strategy, true));
    list.append(memoryTable({ ...memory.fields, ...serviceFields(memory.tasks) }));
    return;
  }
  if (!turn) {
    list.append(
      element('p', '客户发来消息后，这里会显示工作流读取的策略版本、事实和运行结果。', 'lab-muted')
    );
    return;
  }
  if (turn.received?.route) list.append(routeInfo(turn.received.route));
  const mount = element('div');
  list.append(mount);
  if (turn.events.some(e => e.id === 'workflow' || (e.id === 'error' && e.data.nodes?.length))) {
    import('./inspector.js')
      .then(({ renderInspector }) => {
        if (mount.isConnected)
          renderInspector({
            list: mount,
            turn,
            turns,
            graph: turn.events.find(e => e.id === 'workflow')?.data.graph || binding.graph,
            focus: traceFocus,
            highlight,
          });
      })
      .catch(error => {
        mount.textContent = '无法显示路径 · ' + error.message;
      });
  }
  const tracks = element('div', null, 'lab-timeline');
  for (const event of turn.events) {
    const item = renderEvent(event, turn.round, selectRound);
    if (opened.has(event.id)) item.open = opened.get(event.id);
    tracks.append(item);
  }
  if (turn === pending) tracks.append(element('p', '本轮工作流执行中…', 'lab-pending'));
  list.append(tracks);
}
