import { HistoryCanvas } from '../history/canvas.js';
import { captureScope, when } from '../history/archive.js';
import { childCalls, callSteps } from '../history/child-calls.js';
import { versionName } from '../workflow/subgraphs.js';
import { $, el } from '../shared/dom.js';

const duration = ms =>
  Number.isFinite(ms) ? (ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' 秒') : '';
const scopeKey = path => JSON.stringify(path);
const callKey = (r, c, i) => JSON.stringify([r.id, c.visit ?? i]);
const currentClock = b => (b.refund?.controller ? b.refund.clock : null);

export class SubflowPanel {
  constructor(board, versions) {
    this.b = board;
    this.versions = versions;
    this.dialog = $('subflow-dialog');
    this.chart = new HistoryCanvas($('subflow-svg'), id => {
      this.node = id;
      this.stepVisit = null;
      this.paintSelection();
      $('subflow-data').open = true;
    });
    $('subflow-minus').onclick = () => this.chart.zoom(1 / 1.35);
    $('subflow-plus').onclick = () => this.chart.zoom(1.35);
    $('subflow-fit').onclick = () => this.chart.fit();
    $('subflow-runs-tab').onclick = () => this.tab('runs');
    $('subflow-versions-tab').onclick = () => this.tab('versions');
    $('subflow-close').onclick = () => this.dialog.close();
    $('subflow-pick').onchange = () => {
      this.chosen = $('subflow-pick').value;
      this.clearSelection();
      this.render();
    };
    $('subflow-replay').onclick = () => this.replay();
    $('subflow-live-pause').onclick = () => {
      const clock = currentClock(board);
      if (clock?.mode === 'paused') board.refund.advance('running');
      else clock?.pause();
      this.changed();
    };
    $('subflow-live-step').onclick = () => {
      board.refund.advance('stepping');
      this.changed();
    };
    $('subflow-live-fork').onclick = () => board.refund.forks.create();
    this.dialog.addEventListener('close', () => {
      if (this.dialog.open) return;
      this.token++;
      clearTimeout(this.timer);
      this.timer = null;
      this.raw = null;
      this.ctx = null;
    });
    this.token = 0;
  }
  open(ctx, tab) {
    this.ctx = ctx;
    this.rows = null;
    this.raw = null;
    this.mode = null;
    $('subflow-heading').textContent = ctx.name;
    if (!this.dialog.open) this.dialog.showModal();
    this.tab(tab);
  }
  clearSelection() {
    this.node = null;
    this.stepVisit = null;
    $('subflow-data').open = false;
  }
  tab(mode) {
    if (!this.ctx) return;
    this.mode = mode;
    this.chosen = null;
    this.clearSelection();
    this.display(null);
    $('subflow-pick').parentElement.hidden = true;
    $('subflow-info').textContent = '正在读取…';
    for (const id of ['runs', 'versions'])
      $('subflow-' + id + '-tab').setAttribute('aria-pressed', String(id === mode));
    this.render();
  }
  changed() {
    if (!this.dialog.open || this.mode !== 'runs' || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.render();
    }, 40);
  }
  options(items, empty) {
    const picker = $('subflow-pick'),
      old = this.chosen;
    if (!items.some(i => i.key === old)) this.chosen = items[0]?.key;
    const stamp = JSON.stringify(items.map(i => [i.key, i.label]));
    if (this.optionStamp !== stamp) {
      picker.replaceChildren(...items.map(i => new Option(i.label, i.key)));
      this.optionStamp = stamp;
    }
    picker.disabled = !items.length;
    picker.parentElement.hidden = !items.length;
    if (!items.length) {
      $('subflow-info').textContent = empty;
      return null;
    }
    picker.value = this.chosen;
    return items.find(i => i.key === this.chosen);
  }
  async render() {
    if (!this.ctx || !this.dialog.open) return;
    const ticket = ++this.token,
      ctx = this.ctx,
      versions = this.mode === 'versions';
    $('subflow-pick-label').textContent = versions ? '选择版本' : '选择调用';
    try {
      if (versions) {
        const items = this.versions
          .read(ctx.path)
          .versions.toReversed()
          .map(v => ({
            key: String(v.number),
            label: 'v' + v.number + ' · ' + when({ started: v.at }),
            release: v,
          }));
        const item = this.options(items, '此子流程尚未发布。进入子画布后可以发布第一个本地版本。');
        this.display(null);
        if (item) {
          const v = item.release;
          $('subflow-info').textContent =
            (item === items[0] ? '当前生效' : '历史发布') +
            ' · v' +
            v.number +
            ' · ' +
            v.graph.nodes.length +
            ' 个节点 / ' +
            v.graph.edges.length +
            ' 条连线';
          this.display({ graph: captureScope(v.graph, v.mobile), release: v });
        }
        return;
      }
      const store = this.b.refund.route.store;
      this.rows ??= store.list(false, true);
      const summaries = await this.rows;
      if (ticket !== this.token) return;
      const path = scopeKey(ctx.path.slice(1)),
        workspace = ctx.path[0],
        items = [],
        current = new Map();
      const route = this.b.refund.route,
        lab = this.b.lab;
      for (const [run, live] of [
        [route.record, route.running],
        [lab.record, !!lab.controller && lab.record?.state === 'partial'],
      ]) {
        if (!run || (run.workspace || 'refund') !== workspace) continue;
        current.set(run.id, { run, live });
      }
      const add = (row, calls, live, run) => {
        for (const [i, call] of calls.entries())
          if (call.path === path) {
            const key = callKey(row, call, i),
              time = Number.isFinite(call.begin) ? row.started + call.begin : row.started;
            items.push({
              key,
              time,
              call,
              id: row.id,
              run,
              live,
              label:
                when({ started: time }) +
                ' · ' +
                (row.kind === 'node-test' ? '节点试运行' : row.order || '退款请求') +
                ' · ' +
                versionName(call.version) +
                ' · ' +
                call.status,
            });
          }
      };
      for (const { run, live } of current.values()) {
        add(run, childCalls(run, live), live, run);
        if (ctx.watchId === run.id && !items.some(item => item.id === run.id)) {
          const label = live ? '本次尚未调用' : '本次父流程未经过此子流程';
          items.push({ key: run.id, time: run.started, run, id: run.id, live, label, waiting: true });
        }
      }
      for (const row of summaries)
        if (!current.has(row.id) && (row.workspace || 'refund') === workspace)
          add(row, row.childCalls || [], false, null);
      items.sort((a, b) => b.time - a.time);
      const item = this.options(
        items,
        '暂无调用记录。返回上层后运行父流程，经过此节点时会记录版本与内部步骤。'
      );
      if (!item) {
        this.display(null);
        return;
      }
      if (item.waiting) {
        $('subflow-info').textContent = item.label + ' · ' + versionName(ctx.version);
        ctx.previewScope ??= captureScope(ctx.preview, this.b.mobile);
        this.display({ graph: ctx.previewScope, live: item.live });
        return;
      }
      if (!item.run) {
        if (this.raw?.id !== item.id) this.raw = { id: item.id, promise: store.get(item.id) };
        item.run = await this.raw.promise;
        if (ticket !== this.token) return;
      }
      const run = item.run,
        call = item.call;
      if (!run) throw Error('这条运行的原始快照无法读取。');
      const graph = run.scopes[call.scope],
        steps = callSteps(run, call);
      const parent =
        !call.combined &&
        [...(run.timeline || []), ...Object.values(run.pending || {})].find(s =>
          call.visit != null
            ? s.visit === call.visit
            : s.node === JSON.parse(call.scope).at(-1) &&
              s.scope === scopeKey(JSON.parse(call.scope).slice(0, -1))
        );
      const elapsed = duration((call.end ?? (item.live ? Date.now() - run.started : undefined)) - call.begin);
      $('subflow-info').textContent = [
        call.status,
        versionName(call.version),
        elapsed,
        '已记录 ' + steps.length + ' 个内部步骤',
      ]
        .filter(Boolean)
        .join(' · ');
      this.display({
        graph,
        run,
        call,
        steps,
        parent,
        live: item.live,
        used: call.visit == null ? graph?.used : steps.flatMap(s => s.sent || []),
      });
    } catch (error) {
      if (ticket === this.token) {
        this.rows = null;
        this.display(null);
        $('subflow-pick').parentElement.hidden = true;
        $('subflow-info').textContent = '读取子流程失败 · ' + error.message;
      }
    }
  }
  display(detail) {
    this.detail = detail;
    const graph = detail?.graph;
    const hit = detail?.live && this.b.edgeBreaks?.hit,
      here = hit && JSON.stringify(hit.absolute) === JSON.stringify(this.ctx.path.slice(1));
    $('sub-break-info').hidden = !here;
    if (here) {
      $('sub-break-label').textContent = '连线断点 · ' + hit.label + ' · ' + hit.condition;
      $('sub-break-data').textContent = JSON.stringify(hit.data, null, 2);
    }
    $('subflow-view').hidden = !detail;
    $('subflow-svg').toggleAttribute('hidden', !graph);
    $('subflow-map-tools').hidden = !graph;
    $('subflow-replay').hidden = !detail?.run || !graph || !!detail.live || detail.run.kind === 'node-test';
    const clock = detail?.live && currentClock(this.b);
    $('subflow-live-pause').hidden = !clock;
    $('subflow-live-step').hidden = clock?.mode !== 'paused';
    $('subflow-live-fork').hidden = clock?.mode !== 'paused';
    $('subflow-live-step').disabled = !!this.b.refund.pendingDecisions;
    $('subflow-live-pause').textContent = clock?.mode === 'paused' ? '继续运行' : '暂停';
    if (!detail) return;
    if (graph) {
      const fresh = this.chart.leftNodes !== graph.nodes;
      this.chart.draw({ ...graph, used: detail.used || [] }, null, false, null);
      for (const v of this.chart.paths)
        v.path.classList.toggle('sub-edge-hit', !!here && v.edge.id === hit.edge);
      if (fresh && this.b.mobile && this.chart.el.getScreenCTM()?.a < 0.7) {
        const [x, y, bw, bh] = this.chart.bounds,
          w = this.chart.el.clientWidth / 0.8,
          h = this.chart.el.clientHeight / 0.8;
        this.chart.setView([x + Math.min(0, (bw - w) / 2), y + Math.min(0, (bh - h) / 2), w, h]);
      }
      for (const [id, node] of this.chart.nodeEls)
        node.classList.toggle(
          'subflow-running',
          !!detail.live && detail.steps?.some(s => s.node === id && s.end == null)
        );
    }
    this.paintSelection();
  }
  paintSelection() {
    const d = this.detail;
    if (!d) return;
    const list = $('subflow-steps'),
      data = $('subflow-data');
    list.replaceChildren();
    if (d.release) {
      const node = d.release.graph.nodes.find(n => n.id === this.node),
        label = d.graph.nodes.find(n => n.id === this.node)?.label;
      data.hidden = !node;
      if (node) {
        data.querySelector('summary').textContent = label + '的发布参数';
        $('subflow-values').replaceChildren(el('pre', JSON.stringify(node.config || {}, null, 2)));
        data.open = true;
      }
      list.textContent = node ? label + ' · 已发布快照' : '点内部节点可查看该版本的参数。';
      this.chart.select(this.node);
      return;
    }
    const steps = d.steps || [];
    let selected = this.node ? steps.findLast(s => s.node === this.node) : d.parent;
    if (this.stepVisit != null) selected = steps[this.stepVisit];
    steps.forEach((s, i) => {
      const btn = el(
        'button',
        (d.graph?.nodes.find(n => n.id === s.node)?.label || s.node) +
          ' · ' +
          (s.end == null && !d.live ? '未完成' : s.status)
      );
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(s === selected));
      btn.onclick = () => {
        this.node = s.node;
        this.stepVisit = i;
        this.chart.reveal([s.node]);
        this.paintSelection();
        data.open = true;
      };
      btn.dataset.node = s.node;
      list.append(btn);
    });
    if (d.graph) this.chart.select(this.node);
    data.hidden = !selected && !this.node;
    const values = $('subflow-values');
    values.replaceChildren();
    if (!selected) {
      if (this.node) values.textContent = '本次尚无这个节点的执行快照。';
      return;
    }
    const name = d.graph?.nodes.find(n => n.id === selected.node)?.label;
    data.querySelector('summary').textContent = (name || '本次调用') + '的输入、输出与选路原因';
    for (const [label, value] of [
      ['输入', selected.input],
      ['输出', selected.output],
      ['选路原因', selected.why],
    ]) {
      values.append(
        el('strong', label),
        el(
          'pre',
          value === undefined
            ? '尚未记录'
            : typeof value === 'string'
              ? value
              : JSON.stringify(value, null, 2)
        )
      );
    }
  }
  async replay() {
    const d = this.detail;
    if (!d?.run || !d.call) return;
    this.dialog.close();
    await this.b.refund.route.history.openCall(d.run.id, d.call);
  }
}
