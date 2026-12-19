import { svg } from '../canvas/geometry.js';
import { refundSamples } from '../workflow/refund/flow.js';
import { createInspection } from './inspection.js';
import { $, el } from '../shared/dom.js';
import { features } from './features.js';
import { toolControl, action, message, saved, select } from './controls.js';

const editable = new Set(['route', 'knob', 'group']);
const analysisModes = new Set(['matrix', 'timeline', 'sankey']);
const runModes = new Set(['tokens', 'stream', 'pins', 'rules']);
export class WorkflowStudio {
  /** @type {import('./canvas-tools.js').CanvasTools} */
  canvas;
  /** @type {import('./analysis.js').HistoryTools} */
  analysis;
  constructor(b) {
    this.b = b;
    this.inspection = createInspection(this);
    this.h = b.refund.route.history;
    this.flights = new Map();
    this.gates = new Map();
    this.revision = 0;
    this.pinned = saved(
      this.b,
      'fields',
      ['order', 'amount', 'evidenceDeclared'],
      k => typeof k === 'string'
    );
    this.part = 'input';
    this.stopManual = false;
    this.mode = null;
    const picker = $('studio-picker'),
      cards = $('studio-cards');
    cards.replaceChildren();
    for (const section of new Set(features.map(f => f[3]))) {
      const group = document.createElement('optgroup');
      group.label = section;
      picker.append(group);
      const head = el('h3', section),
        items = el('div', null, 'studio-card-grid');
      cards.append(head, items);
      for (const [id, name, hint] of features.filter(f => f[3] === section)) {
        group.append(new Option(name, id));
        const btn = action('', () => {
          $('play-dialog').close();
          return this.open(id);
        });
        btn.dataset.studio = id;
        btn.append(el('strong', name), el('small', hint));
        items.append(btn);
      }
    }
    picker.onchange = () => this.open(picker.value);
    $('studio-close').onclick = () => {
      this.close();
      $('studio-launch').focus({ preventScroll: true });
    };
    for (const host of [b.canvas, $('archive-svg')]) {
      host.addEventListener('pointerdown', () => this.canvas?.stopFly(), true);
      host.addEventListener('click', e => {
        const id = e.target.closest('.node,.historical-node')?.dataset;
        if (!id) return;
        const node = id.id || id.node;
        if (this.mode === 'fly') this.canvas?.fly(node);
        if (!this.h.opened) this.inspected(node);
      });
    }
    $('archive-svg').addEventListener('click', e => {
      if (!(e.target instanceof Element)) return;
      const edge = e.target.closest('.historical-edge');
      if (this.mode === 'lens' && edge instanceof SVGElement) {
        this.h.replay.stop();
        this.h.inspect(edge.dataset.from);
        if (['evidence', 'risk'].includes(edge.dataset.from)) {
          this.rule = edge.dataset.from;
          this.open('rules');
        }
      }
    });
    window.addEventListener(
      'keydown',
      e => {
        if (
          !b.suspended &&
          this.mode === 'marks' &&
          /^[1-9]$/.test(e.key) &&
          e.target instanceof Element &&
          !e.target.closest('input,textarea,select,[contenteditable=true],dialog')
        ) {
          const target = document.querySelector('[data-bookmark="' + e.key + '"]');
          if (target instanceof HTMLButtonElement) target.click();
        }
      },
      { signal: b.session.signal }
    );
  }
  place() {
    const host = $(this.h.opened ? 'studio-history-home' : 'studio-home');
    if ($('studio-panel').parentNode !== host) {
      host.append($('studio-panel'));
      if (this.mode && !this.exampleJob) this.schedule();
    }
  }
  schedule() {
    clearTimeout(this.renderTimer);
    this.renderTimer = setTimeout(() => this.render(), 0);
  }
  graphChanged() {
    if (this.mode && !this.exampleJob) this.schedule();
  }
  async open(id) {
    if (!features.some(f => f[0] === id)) return;
    this.close();
    this.mode = id;
    if (editable.has(id) && this.h.opened) this.h.close();
    if (this.b.tool === 'play') this.b.setTool('select');
    this.place();
    await this.render();
    if (this.mode !== id) return;
    $('studio-picker').focus({ preventScroll: true });
    const panel = $('studio-panel'),
      box = panel.getBoundingClientRect();
    if (box.top > innerHeight * 0.72 || box.bottom < 0) panel.scrollIntoView({ block: 'start' });
  }
  close() {
    this.mode = null;
    if (this.exampleJob) {
      this.exampleJob = null;
      this.b.refund.stop('已退出批量示例，运行已停止。');
    }
    ++this.revision;
    clearTimeout(this.renderTimer);
    this.canvas?.clean();
    this.clearVisuals();
    this.releaseGates();
    this.stopManual = false;
    $('studio-panel').hidden = true;
    this.b.canvas.classList.remove('with-tokens');
    if (this.studioMulti) {
      this.b.setTool('select');
      this.studioMulti = false;
    }
    for (const n of document.querySelectorAll('.time-current')) n.classList.remove('time-current');
    this.streamKey = null;
  }
  clearVisuals() {
    this.inspection.stopStream();
    this.b.canvas.querySelectorAll('.node-readout,.join-token,.run-token').forEach(e => e.remove());
    $('archive-svg')
      .querySelectorAll('.history-callout,.history-token')
      .forEach(e => e.remove());
  }
  async render() {
    if (!this.mode || this.exampleJob) return;
    const id = this.mode,
      ticket = ++this.revision,
      def = features.find(f => f[0] === id),
      c = $('studio-controls'),
      body = $('studio-content');
    this.canvas?.clean();
    this.clearVisuals();
    this.streamKey = null;
    this.place();
    $('studio-panel').hidden = false;
    $('studio-picker').value = id;
    $('studio-help').textContent = def[2];
    c.replaceChildren();
    body.replaceChildren();
    message('');
    if (editable.has(id) && this.h.opened) {
      c.append(
        action('返回编辑画布', () => {
          this.h.close();
          this.render();
        })
      );
      return;
    }
    const source = $('studio-source');
    source.href = 'https://github.com/' + def[4];
    source.title = def[4] + ' · GitHub';
    const canvasTool = {
      route: 'routes',
      lens: 'lensTool',
      knob: 'knob',
      group: 'grouping',
      marks: 'bookmarks',
      fly: 'flightControls',
    }[id];
    try {
      if (this.h.opened && $('archive-work').hidden && !analysisModes.has(id)) {
        body.textContent = '请先选择一条历史记录。';
        return;
      }
      if (canvasTool) {
        const { CanvasTools } = await import('./canvas-tools.js');
        if (ticket !== this.revision) return;
        this.canvas ??= new CanvasTools(this);
        this.studioMulti = id === 'group';
        this.canvas[canvasTool](c);
        return;
      }
      if (analysisModes.has(id)) {
        const { HistoryTools } = await import('./analysis.js');
        if (ticket !== this.revision) return;
        this.analysis ??= new HistoryTools(this);
        await this.analysis.analysis(c, body, id, ticket);
        return;
      }
    } catch (e) {
      if (ticket === this.revision) message('工具加载失败 · ' + e.message);
      return;
    }
    if (!this.h.opened && !this.b.refund.visible) {
      c.append(
        action('载入退款流程', async () => {
          await this.b.refund.load();
          this.render();
        })
      );
      return;
    }
    if (!this.h.opened) {
      c.append(
        toolControl(
          'run',
          action('运行退款示例', () => this.b.refund.run(false, { text: refundSamples.evidence }), {
            disabled: !!this.b.refund.controller,
          })
        )
      );
      if (!this.b.refund.controller) c.append(action('查看历史', () => this.h.open()));
    }
    if (id === 'tokens') {
      this.b.canvas.classList.add('with-tokens');
      if (!this.h.opened) {
        const toggle = toolControl(
          'manual',
          action('手动放行汇合入边', btn => {
            this.stopManual = !this.stopManual;
            btn.setAttribute('aria-pressed', String(this.stopManual));
            if (!this.stopManual) this.releaseGates();
          })
        );
        toggle.setAttribute('aria-pressed', String(this.stopManual));
        c.append(toggle);
      }
      this.tokenStatus();
      this.b.requestDraw();
    } else if (id === 'rules') {
      c.append(
        toolControl(
          'rule',
          select(
            '规则节点',
            [
              ['evidence', '凭证声明'],
              ['risk', '金额阈值'],
            ],
            this.rule || 'evidence',
            v => {
              this.rule = v;
              this.inspection.showRules();
            }
          )
        )
      );
      if (!this.h.opened)
        c.append(
          toolControl(
            'rules',
            action('运行并对比两种凭证', () => this.runExamples('rules'))
          )
        );
      this.inspection.showRules();
    } else if (id === 'pins') {
      c.append(
        toolControl(
          'direction',
          select(
            '固定字段的数据方向',
            [
              ['input', '节点输入'],
              ['output', '节点输出'],
            ],
            this.part,
            v => {
              this.part = v;
              this.inspection.showPins();
            }
          )
        )
      );
      this.inspection.showPins();
    } else if (id === 'stream') {
      c.append(
        toolControl(
          'preview',
          select(
            '节点内预览',
            [
              ['reply', '回复客户 · 打字回放'],
              ['audit', '逐项核对 · 轮次'],
            ],
            this.streamNode || 'reply',
            v => {
              this.streamNode = v;
              this.round = null;
              this.streamKey = null;
              this.inspection.showStream();
            }
          )
        )
      );
      this.inspection.showStream();
    }
  }
  async runExamples(mode) {
    const session = this.b.refund;
    if (this.exampleJob || session.controller) throw Error('请先完成当前模拟。');
    const job = (this.exampleJob = {}),
      ids = [];
    const samples =
      mode === 'matrix'
        ? [refundSamples.noEvidence, refundSamples.evidence]
        : [refundSamples.evidence, refundSamples.noEvidence];
    const limits = mode === 'matrix' ? [100, 220] : [100];
    try {
      if (!session.visible) await session.load();
      for (const text of samples)
        for (const threshold of limits) {
          if (this.exampleJob !== job) return;
          message('运行本地示例 ' + (ids.length + 1) + ' / ' + samples.length * limits.length);
          const record = await session.run(false, { text, threshold, batch: true });
          if (record?.state !== 'complete') return;
          ids.push(record.id);
        }
      if (this.exampleJob === job && mode === 'rules') {
        this.rule = 'evidence';
        await this.h.compare(ids);
        if (this.exampleJob === job && this.h.replay.breakpoint >= 0)
          this.h.replay.move(this.h.replay.breakpoint);
      }
    } finally {
      if (this.exampleJob === job) {
        this.exampleJob = null;
        await this.render();
      }
    }
  }
  step(r) {
    if (this.b.graph.byId.get(r.node)?.type === 'join' && r.why) {
      const total = this.b.graph.edges.filter(e => e.to === r.node).length;
      this.joinId = r.node;
      this.joinNote =
        r.status === '等待汇合'
          ? r.why
          : r.status === '已完成' || r.why === '所有入边均已送达。'
            ? total + ' / ' + total + ' 已汇合 · 继续执行'
            : r.why;
      this.joinBadge();
    }
    if (!this.h.opened && runModes.has(this.mode) && !this.exampleJob) {
      this.currentNode = r.node;
      this.updateData();
    }
  }
  clearRun() {
    this.flights.clear();
    this.releaseGates();
    this.joinNote = '';
    this.joinId = null;
    this.currentNode = null;
    this.round = null;
    this.clearVisuals();
    this.streamKey = null;
  }
  finished() {
    this.flights.clear();
    this.releaseGates();
    if (!this.exampleJob && this.mode) this.schedule();
  }
  beforeHistoryDraw() {
    this.hadScope = this.h.drawnScope;
  }
  historyDrawn() {
    if (!this.mode) return;
    if (this.hadScope !== this.h.scope || this.runKey !== this.h.left?.id + '|' + this.h.right?.id) {
      this.runKey = this.h.left?.id + '|' + this.h.right?.id;
      if (!this.exampleJob) this.schedule();
    }
    this.canvas?.requestLens();
    this.updateData();
    if (this.mode === 'fly' && this.h.replay.cursor != null) {
      const f = this.h.replay.frames[this.h.replay.cursor];
      if (f) this.canvas?.fly(f.node);
    }
  }
  inspected(id) {
    if (!id) return;
    this.currentNode = id;
    if (this.mode === 'rules' && ['risk', 'evidence'].includes(id)) {
      this.rule = id;
      const s = $('studio-controls').querySelector('select');
      if (s) s.value = id;
    }
    if (this.mode === 'stream' && ['audit', 'reply'].includes(id)) {
      this.streamNode = id;
      const s = $('studio-controls').querySelector('select');
      if (s) s.value = id;
    }
    this.updateData();
  }
  updateData() {
    if (this.mode === 'pins') this.inspection.showPins();
    if (this.mode === 'rules') this.inspection.showRules();
    if (this.mode === 'stream') this.inspection.showStream();
    if (this.mode === 'tokens') this.tokenStatus();
  }
  get liveSteps() {
    return this.b.refund.inspector.records;
  }
  releaseGates() {
    for (const gate of this.gates.values()) gate.finish();
  }
  waitArrival(e, signal, delivery) {
    if (this.mode !== 'tokens' || !this.stopManual || this.b.graph.byId.get(e.to)?.type !== 'join') return;
    return new Promise(resolve => {
      const finish = () => {
        this.gates.delete(delivery);
        signal.removeEventListener('abort', finish);
        this.tokenStatus();
        resolve();
      };
      this.gates.set(delivery, { e, finish });
      signal.addEventListener('abort', finish, { once: true });
      this.tokenStatus();
    });
  }
  clockChanged() {
    for (const f of this.flights.values()) f.time = performance.now();
    this.b.requestDraw();
  }
  depart(e, delivery) {
    for (const [id, f] of this.flights) if (f.parked && f.e.to === e.from) this.removeFlight(id);
    this.flights.set(delivery, {
      e,
      progress: 0,
      time: performance.now(),
      duration: Math.max(1, 300 * (this.b.refund.batchRate ?? Number($('refund-speed').value))),
    });
    this.b.requestDraw();
  }
  removeFlight(id) {
    this.flights.get(id)?.mark?.remove();
    this.flights.delete(id);
  }
  arrive(e, delivery) {
    const f = this.flights.get(delivery);
    if (f && this.b.graph.byId.get(e.to)?.type === 'join') {
      f.parked = true;
      f.progress = 0.92;
      this.b.requestDraw();
    } else this.removeFlight(delivery);
  }
  joinBadge() {
    if (this.mode !== 'tokens' || this.h.opened) return;
    const node = this.b.nodeViews.get(this.joinId || 'barrier');
    if (!node) return;
    let badge = node.querySelector('.join-token');
    if (!badge) {
      badge = el('output', null, 'join-token');
      node.append(badge);
    }
    badge.textContent = this.joinNote || '等待两路输入';
  }
  tokenStatus() {
    if (this.mode !== 'tokens') return;
    const body = $('studio-content');
    body.replaceChildren();
    if (this.h.opened) {
      $('archive-svg')
        .querySelectorAll('.history-token')
        .forEach(n => n.remove());
      const f = this.h.replay.frames[this.h.replay.cursor];
      for (const side of ['a', 'b']) {
        const step = f?.[side];
        if (!step) continue;
        for (const id of step.sent || []) {
          const path = f.scope === this.h.scope && this.h.canvas.paths.find(v => v[side] === id)?.path;
          if (path) {
            const p = path.getPointAtLength(path.getTotalLength() * (side === 'a' ? 0.45 : 0.63));
            $('archive-svg').append(
              svg('circle', { cx: p.x, cy: p.y, r: 7, class: 'history-token side-' + side })
            );
          }
        }
      }
      body.append(el('span', f ? '显示当前步骤实际发出的令牌' : '使用历史回放的下一步查看令牌'));
      return;
    }
    this.joinBadge();
    if (this.gates.size) {
      for (const { e, finish } of this.gates.values())
        body.append(
          toolControl(
            'gate.' + e.from,
            action('放行 · ' + (this.b.graph.byId.get(e.from)?.label || '一路输入'), finish)
          )
        );
    } else body.append(el('span', this.joinNote || '发送退款请求后，沿线跟随订单令牌。'));
  }
  paint(time) {
    if (this.mode !== 'tokens' || this.h.opened) return;
    const b = this.b;
    for (const f of this.flights.values()) {
      const v = b.edgeViews.get(f.e.id);
      if (!v) continue;
      const paused = b.refund.clock?.mode === 'paused';
      if (!paused && !f.parked)
        f.progress = Math.min(0.98, f.progress + Math.max(0, time - f.time) / f.duration);
      f.time = time;
      let g = f.mark;
      if (!g?.isConnected) {
        g = f.mark = svg('g', { class: 'run-token', 'pointer-events': 'none' });
        const text = svg('text', { x: 0, y: -10, 'text-anchor': 'middle' });
        text.textContent = b.refund.route.record?.order || '请求';
        g.append(svg('circle', { r: 6 }), text);
        v.group.append(g);
      }
      const p = v.body.getPointAtLength(v.body.getTotalLength() * f.progress);
      g.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')');
      if (!paused && !f.parked) b.requestDraw();
    }
  }
}
