import { ArchiveStore, PracticeArchive, captureScope } from '../history/archive.js';
import { RefundHistory } from '../history/panel.js';
import { refundEntry, riskNodes } from '../workflow/refund/flow.js';

const storageKey = 'wirelab.refund-route.v1';
const rootKey = '[]';
const scopeKey = scope => JSON.stringify(scope.map(node => node.id));
function topology(graph) {
  // 同起终点的「通过」和「退回」是两条线。移动节点不改变链路，改接出口会改变。
  return JSON.stringify(
    graph.edges.map(e => [e.id, e.from, e.fromPort || 'out', e.to]).sort(([a], [b]) => a.localeCompare(b))
  );
}
function loadLast(localStore) {
  try {
    const last = JSON.parse(localStore().getItem(storageKey));
    if (
      last &&
      ['complete', 'partial'].includes(last.state) &&
      last.scopes?.[rootKey] &&
      Object.values(last.scopes).every(
        s =>
          s &&
          typeof s.topology === 'string' &&
          Array.isArray(s.used) &&
          s.used.every(id => typeof id === 'string')
      )
    )
      return last;
  } catch {}
  return null;
}

export class RefundRoute {
  constructor(board) {
    this.board = board;
    this.last = loadLast(board.session.local);
    this.restored = !!this.last;
    this.store = board.session.course
      ? new PracticeArchive()
      : new ArchiveStore(this.last, message => {
          const el = document.getElementById('archive-notice');
          el.textContent = message;
          el.hidden = false;
        });
    this.history = new RefundHistory(this.store, board);
    this.enabled = false;
    this.filtering = false;
    this.running = false;
    this.used = new Set();
    this.control = document.getElementById('route-control');
    this.button = document.getElementById('route-toggle');
    this.count = document.getElementById('route-count');
    this.button.onclick = () => {
      this.enabled = !this.enabled;
      this.syncView();
    };
    if (!board.session.course)
      window.addEventListener('pagehide', () => {
        if (this.running) this.save();
      });
  }
  save() {
    try {
      this.board.session.local().setItem(storageKey, JSON.stringify(this.last));
    } catch {}
  }
  enterGraph(graph, scope) {
    const key = scopeKey(scope);
    if (!scope.length) {
      const id = crypto.randomUUID();
      this.record = {
        id,
        started: Date.now(),
        state: 'partial',
        scopes: {},
        events: [],
        timeline: [],
        pending: {},
      };
      this.stepByFrame = new Map();
      this.record.threshold = riskNodes(graph)[0]?.config.limit;
      this.record.requestText = this.board.refund?.currentText;
      const fork = this.board.refund?.forks.active;
      if (fork)
        Object.assign(this.record, {
          sourceId: fork.sourceId,
          checkpointId: fork.id,
          workspace: 'fork/' + fork.id,
        });
      this.last = { archiveId: id, state: 'partial', scopes: {} };
      this.running = true;
      this.restored = false;
    }
    this.record.scopes[key] ??= captureScope(graph, this.board.mobile);
    this.store.save(this.record);
    this.last.scopes[key] ??= { topology: topology(graph), used: this.record.scopes[key].used };
    if (!scope.length) this.syncView();
  }
  capture(r) {
    if (!this.running) return;
    const step = {
      scope: r.scope,
      node: r.node,
      visit: r.visit,
      call: r.call,
      status: r.status,
      kind: r.round ? 'round' : r.status === '等待汇合' ? 'arrival' : 'node',
      begin: r.began - this.record.started,
      end: ['已完成', '等待汇合', '执行失败'].includes(r.status)
        ? Date.now() - this.record.started
        : undefined,
      round: r.roundNumber,
      source: r.source,
      input: r.input,
      output: r.output,
      port: r.port,
      ports: r.ports,
      why: r.why,
      sent: [],
    };
    if (['已完成', '等待汇合', '执行失败'].includes(r.status)) {
      delete this.record.pending[r.index];
      this.record.timeline.push(step);
      this.stepByFrame.set(r.index, step);
    } else this.record.pending[r.index] = step;
    this.store.save(this.record);
    this.board.subflows?.changed();
  }
  traverse(edge, scope, index) {
    const key = scopeKey(scope),
      record = this.last.scopes[key];
    const step = this.stepByFrame.get(index);
    if (step) step.sent.push(edge.id);
    if (!record.used.includes(edge.id)) {
      record.used.push(edge.id);
      this.record.events.push([key, edge.id]);
      if (key === this.viewKey) {
        this.used.add(edge.id);
        this.board.edgeViews.get(edge.id)?.group.classList.add('route-used');
        this.updateCount();
        if (this.filtering) this.board.requestDraw();
      }
    }
    this.store.save(this.record);
  }
  note(n, scope, result) {
    if (!this.running) return;
    const section = this.record.scopes[scopeKey(scope)];
    const choice = (section.choices[n.id] ??= { ports: [] });
    for (const port of result.ports || [result.port])
      if (!choice.ports.includes(port)) choice.ports.push(port);
    const task = n.config?.refundTask,
      data = result.data;
    if (['risk', 'review', 'evidence', 'intent', 'lookup'].includes(task))
      choice.reason = result.reason || result.summary;
    if (task === 'parse' || task === 'lookup') {
      this.record.order = data.order;
      this.record.amount = data.amount;
    }
    if (task === 'risk' || task === 'review' || task === 'evidence') this.record.outcome = data.decision;
    if (task === 'correction') this.record.outcome = '待补充订单信息';
    if (task === 'triage')
      this.record.outcome = data.category.endsWith('咨询') ? data.category : data.category + '咨询';
    if (task === 'progress' || task === 'withdraw') {
      this.record.order = data.order;
      this.record.amount = data.amount;
      this.record.outcome =
        (task === 'progress' ? '查进度' : '撤销退款') + ' · ' + (data.refundStatus || '待核对订单');
    }
    this.store.save(this.record);
  }
  finish(partial, failed) {
    if (!this.running) return;
    this.record.state = failed ? 'error' : partial ? 'stopped' : 'complete';
    this.record.ended = Date.now();
    this.store.save(this.record, true);
    this.board.subflows?.changed();
    this.running = false;
    this.last.state = partial ? 'partial' : 'complete';
    this.save();
    this.updateCount();
  }
  muted(id) {
    return this.filtering && !this.used.has(id);
  }
  syncView() {
    const b = this.board,
      parents = b.lab?.parents || [];
    const root = parents[0]?.graph || b.graph;
    const refund = root?.nodes.some(n => n.id === refundEntry && n.config?.refundTask === 'entry');
    this.control.hidden = !refund;
    this.viewKey = scopeKey(parents);
    const section = this.last?.scopes[this.viewKey];
    const matches =
      refund &&
      this.last?.scopes[rootKey].topology === topology(root) &&
      (!section || section.topology === topology(b.graph));
    this.matched = !!matches;
    this.filtering = this.enabled && this.matched;
    this.used = new Set(matches ? section?.used : []);
    if (refund) {
      const host = document.getElementById(parents.length ? 'child-crumb' : 'route-slot');
      if (this.control.parentElement !== host) host.append(this.control);
    }
    this.button.setAttribute('aria-pressed', String(this.enabled));
    b.canvas.classList.toggle('route-filtered', this.filtering);
    for (const [id, view] of b.edgeViews) view.group.classList.toggle('route-used', this.used.has(id));
    this.updateCount();
    b.requestDraw();
  }
  updateCount() {
    this.count.hidden = !this.enabled;
    if (!this.enabled) {
      this.count.textContent = '';
      return;
    }
    if (!this.matched) {
      this.count.textContent = this.last ? '连线已变更，请重新运行' : '运行后显示经过的连线';
      return;
    }
    const label = this.restored ? '上次模拟' : '本次模拟';
    const state = !this.running && this.last.state === 'partial' ? '（未完成）' : '';
    this.count.textContent =
      label + state + ' · 已走 ' + this.used.size + ' / ' + this.board.edgeViews.size + ' 条';
  }
}
