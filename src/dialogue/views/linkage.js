import { icon } from '../../shared/icons.js';
import { serviceFields } from '../scenarios/routes.js';
import { DialogueRails } from './rails.js';

const version = (type, n) => (Number.isInteger(n) ? type + ' v' + n : '');
const roundText = round => (round ? '第 ' + round + ' 轮' : '会话开始');
const names = {
  write: '写入记忆',
  read: '读取快照',
  feedback: '工作流反馈',
  workflow: '工作流完成',
  delivery: '物流返回',
  reply: '已回复',
  error: '执行失败',
};
const wireKinds = new Set(['write', 'read', 'feedback']);

export function linkageDetails({ turns, planLog, round }, edge) {
  const target = round ?? turns.at(-1)?.round ?? 0;
  const turn = turns.find(item => item.round === target);
  const entries = planLog.filter(entry => entry.round === target);
  let records = [];
  if (edge === 'write') {
    records = entries.filter(entry => entry.kind === 'facts' || (entry.kind === 'strategy' && entry.updated));
    for (const event of turn?.events || []) {
      if (
        event.id === 'write' &&
        !records.some(
          entry =>
            entry.kind === 'facts' &&
            (event.data.writeId != null
              ? entry.id === event.data.writeId
              : entry.version === event.data.version ||
                JSON.stringify(entry.delta) === JSON.stringify(event.data.delta))
        )
      ) {
        records.push({
          id: 'execution-write',
          kind: 'facts',
          reason: event.title + '（执行记录）',
          ...event.data,
        });
      }
    }
    records.sort((a, b) => b.version - a.version);
  } else if (edge === 'read') {
    const read = turn?.events.find(event => event.id === 'read');
    if (read)
      records.push({
        ...read,
        input: turn.input,
        options: turn.events.find(event => event.id === 'workflow')?.data.options,
      });
  } else {
    records = entries
      .filter(entry => entry.kind === 'feedback')
      .reverse()
      .map(entry => {
        const plan = planLog.findLast(item => item.feedbackIds?.includes(entry.id));
        return {
          ...entry,
          plan: plan && {
            kind: plan.kind,
            updated: plan.updated,
            revision: plan.strategy?.revision,
            message: plan.message,
          },
        };
      });
  }
  return { title: names[edge], scope: roundText(target), round: target, records };
}

export function planningTransfer(entry) {
  if (entry.kind === 'strategy' && entry.updated)
    return {
      edge: 'write',
      title: '写入会话策略',
      detail: [version('策略', entry.strategy?.revision), version('记忆', entry.version)]
        .filter(Boolean)
        .join(' · '),
      round: entry.round,
      at: entry.at,
    };
  if (entry.kind === 'facts')
    return {
      edge: 'write',
      detail: entry.delta.length + ' 项事实 · ' + version('记忆', entry.version),
      round: entry.round,
      at: entry.at,
    };
  if (entry.kind === 'feedback')
    return {
      edge: 'feedback',
      detail: entry.summary,
      round: entry.round,
      at: entry.at,
    };
  return null;
}

export function executionTransfer(event, round) {
  if (event.id === 'read')
    return {
      edge: 'read',
      detail: [version('记忆', event.data.version), version('策略', event.data.strategy?.revision)]
        .filter(Boolean)
        .join(' · '),
      round,
      at: event.at,
    };
  if (['workflow', 'reply', 'delivery', 'error'].includes(event.id))
    return {
      edge: event.id,
      detail: event.summary,
      round,
      at: event.at,
    };
  return null;
}

export function linkageSnapshot({ memory, turns, planLog, round, pending, plannerBusy, mode }) {
  const historical = round !== null;
  const turn = historical ? turns.find(item => item.round === round) : turns.at(-1);
  const read = turn?.events.find(event => event.id === 'read')?.data;
  const shown = historical ? read || { fields: {} } : memory;
  const strategy = shown.strategy;
  const events = [
    ...planLog.filter(entry => !historical || entry.round === round).map(planningTransfer),
    ...(historical ? (turn ? [turn] : []) : turns).flatMap(item =>
      item.events.map(event => executionTransfer(event, item.round))
    ),
  ]
    .filter(Boolean)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || b.round - a.round);
  const executing = !historical && !!pending;
  const planning = !historical && !!plannerBusy;
  const committed = version('策略', strategy?.revision) || '策略未记录';
  const readVersion = read ? version('记忆', read.version) : '';
  const strategyVersion = read?.strategy ? version('策略', read.strategy.revision) : '';
  const details = [readVersion, strategyVersion].filter(Boolean).join(' · ');
  const currentRound = historical ? round : turn?.round ?? 0;
  const transfers = events
    .filter(event => event.round === currentRound && wireKinds.has(event.edge))
    .reverse();
  return {
    historical,
    transfers,
    events: historical ? events : events.slice(0, 7),
    mode: historical ? turn?.mode : mode,
    round: currentRound,
    planner: {
      busy: planning,
      status: planning ? committed + ' · 更新中' : committed,
      detail: strategy?.focus || (historical ? '此轮没有策略快照' : '等待提交策略'),
    },
    memory: {
      status: version('记忆', shown.version) || '未读取',
      detail:
        Object.keys(shown.fields).length +
        Object.keys(serviceFields(historical ? turn?.memory?.tasks : memory.tasks)).length +
        ' 项事实' +
        (historical ? ' · 当轮快照' : ''),
    },
    executor: {
      busy: executing,
      status: executing
        ? turn?.events.some(e => e.id === 'workflow')
          ? '正在生成回复'
          : '工作流运行中'
        : turn?.failed
          ? '本轮执行失败'
          : turn?.reply
            ? '第 ' + turn.round + ' 轮已回复'
            : '等待客户消息',
      detail: details ? '读取 ' + details : historical ? '此轮未读取快照' : '每轮读取已提交快照',
    },
  };
}

export class DialogueLinkage {
  constructor(root, onSelect, onInspect, signal) {
    this.root = root;
    const elements = data =>
      new Map([...root.querySelectorAll('[data-' + data + ']')].map(node => [node.dataset[data], node]));
    this.nodes = elements('node');
    this.edges = elements('edge');
    this.queue = [];
    this.events = root.querySelector('#linkage-events');
    this.mode = root.querySelector('#linkage-mode');
    this.runMode = root.querySelector('#linkage-run-mode');
    this.replay = root.querySelector('#linkage-replay');
    this.replayLabel = this.replay.querySelector('span');
    this.inspector = root.querySelector('#linkage-inspector');
    this.inspectorTitle = root.querySelector('#linkage-inspector-title');
    this.onInspect = onInspect;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.rails = new DialogueRails(
      root.querySelector('.linkage-rails'),
      this.nodes,
      this.edges,
      id => this.toggleDetails(id),
      signal
    );
    for (const [id, node] of this.nodes) node.onclick = () => onSelect(id);
    for (const [id, edge] of this.edges) edge.onclick = () => this.toggleDetails(id);
    this.replay.onclick = () => this.toggleReplay();
    root.querySelector('#linkage-inspector-close').onclick = () => this.closeDetails();
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.inspected) {
        event.preventDefault();
        this.closeDetails();
      }
    });
    for (const glyph of root.querySelectorAll('[data-icon]')) glyph.innerHTML = icon(glyph.dataset.icon);
  }
  toggleDetails(id) {
    if (id === this.inspected) {
      this.closeDetails();
      return;
    }
    this.edges.get(this.inspected)?.setAttribute('aria-expanded', 'false');
    this.inspected = id;
    this.edges.get(id).setAttribute('aria-expanded', 'true');
    this.rails.drawSoon();
    this.inspector.hidden = false;
    this.onInspect(id);
    this.inspectorTitle.focus({ preventScroll: true });
    this.inspectorTitle.scrollIntoView({ block: 'nearest' });
  }
  closeDetails(restoreFocus = true) {
    const edge = this.edges.get(this.inspected);
    edge?.setAttribute('aria-expanded', 'false');
    this.inspected = null;
    this.inspector.hidden = true;
    this.rails.drawSoon();
    if (restoreFocus) edge?.focus();
  }
  reset() {
    clearTimeout(this.timer);
    this.timer = null;
    this.active?.classList.remove('is-moving');
    this.active = null;
    this.queue = [];
    this.rails.end();
    this.replaying = false;
    this.renderReplay();
  }
  renderReplay() {
    this.replay.disabled = !this.transfers?.length;
    this.replay.dataset.replaying = String(!!this.replaying);
    this.replayLabel.textContent = this.replaying ? '停止重播' : '重播信号';
  }
  toggleReplay() {
    const alreadyPlaying = this.replaying;
    this.reset();
    if (alreadyPlaying || !this.transfers?.length) return;
    this.replaying = true;
    this.queue = this.transfers.slice(-12).map(event => this.edges.get(event.edge));
    this.renderReplay();
    this.playNext();
  }
  pulse(transfer) {
    if (!transfer || this.root.hidden || this.root.dataset.live !== 'true') return;
    const wire = this.edges.get(transfer.edge);
    if (!wire) return;
    if (this.replaying) this.reset();
    this.queue.push(wire);
    if (this.queue.length > 8) this.queue.shift();
    if (!this.timer) this.playNext();
  }
  playNext() {
    this.active?.classList.remove('is-moving');
    this.active = this.queue.shift();
    if (!this.active) {
      this.timer = null;
      this.rails.end();
      this.replaying = false;
      this.renderReplay();
      return;
    }
    this.active.classList.add('is-moving');
    const reduced = this.reduced.matches,
      duration = reduced ? 220 : 800;
    this.rails.begin(this.active.dataset.edge, duration, reduced);
    this.timer = setTimeout(() => this.playNext(), duration);
  }
  render(snapshot) {
    const live = String(!snapshot.historical);
    const scope = snapshot.historical ? snapshot.round : 'live';
    if (this.scope !== scope) this.reset();
    this.scope = scope;
    this.root.dataset.live = live;
    this.mode.textContent = snapshot.historical ? '回看 · ' + roundText(snapshot.round) : '实时联动';
    this.runMode.textContent = snapshot.mode === 'model' ? '模型工作流' : '本地模拟';
    this.transfers = snapshot.transfers.filter(event => Number.isFinite(event.at));
    this.renderReplay();
    for (const [key, edge] of this.edges)
      edge.dataset.observed = String(snapshot.transfers.some(event => event.edge === key));
    for (const [key, node] of this.nodes) {
      const { status, detail, busy } = snapshot[key];
      node.dataset.busy = String(!!busy);
      node.querySelector('[data-part=status]').textContent = status;
      node.querySelector('[data-part=detail]').textContent = detail;
    }
    this.rails.drawSoon();
    if (this.inspected) this.onInspect(this.inspected);
    const signature = JSON.stringify(snapshot.events);
    if (signature === this.signature) return;
    this.signature = signature;
    this.events.replaceChildren();
    this.events.closest('.linkage-activity').hidden = !snapshot.events.length;
    for (const event of snapshot.events) {
      const row = document.createElement('li'),
        meta = document.createElement('small'),
        message = document.createElement('strong'),
        detail = document.createElement('span');
      row.dataset.kind = event.edge;
      meta.textContent = roundText(event.round);
      message.textContent = event.title || names[event.edge];
      detail.textContent = event.detail;
      row.append(meta, message, detail);
      this.events.append(row);
    }
  }
}
