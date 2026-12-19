import { $, closestControl } from '../shared/dom.js';
import { snapshot, types } from '../workflow/graph.js';
import { DebugClock } from '../workflow/debug-clock.js';
import { RefundRoute } from './route.js';
import { RefundInspector } from './inspector.js';
import { runNodes, waitForChoice } from '../workflow/runner.js';
import { refundEntry, refundGraph, refundSamples, riskNodes } from '../workflow/refund/flow.js';
import { validateDialogueGraph, versionKey } from '../workflow/refund/binding.js';
import { RefundForks } from './forks.js';

const name = n => n.label || types[n.type].title;
const waitText = '等待客户发送消息';
export class RefundSession {
  /** @type {(signal:AbortSignal) => Promise<void>} */
  practiceWait;
  constructor(board) {
    this.board = board;
    this.active = new Map();
    this.visible = false;
    this.route = new RefundRoute(board);
    this.inspector = new RefundInspector(board);
    this.inspector.onSnapshot = r => {
      this.route.capture(r);
      board.studio?.step(r);
    };
    this.pendingDecisions = 0;
    this.forks = new RefundForks(this);
    $('rd-start').onclick = () => this.run(true);
    $('rd-pause').onclick = () => this.clock?.pause();
    $('rd-next').onclick = $('rd-panel-next').onclick = () => this.advance('stepping');
    $('rd-resume').onclick = () => this.advance('running');
    $('refund-input').value = refundSamples.evidence;
    $('refund-follow').checked = board.mobile;
    $('refund-input').onkeydown = e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        $('chat-compose').requestSubmit();
      }
    };
    $('refund-focus').onclick = () => {
      const id = board.selected || this.active.keys().next().value || refundEntry,
        n = board.graph.byId.get(id);
      if (n) {
        board.fit([n], true);
        board.canvas.scrollIntoView({ block: 'center' });
      }
    };
    $('use-dialogue').onclick = () => this.openDialogue();
    $('chat-compose').onsubmit = e => {
      e.preventDefault();
      this.run();
    };
    $('refund-stop').onclick = () => this.stop('已停止，可修改留言后重新运行。');
    $('refund-follow').onchange = () => this.follow();
    $('chat-compose').addEventListener('click', e => {
      const button = closestControl(e.target, '[data-refund-sample]');
      if (button) {
        $('refund-input').value = refundSamples[button.dataset.refundSample];
        $('refund-input').focus();
      }
    });
  }
  currentGraph() {
    const b = this.board;
    return b.subflows.versions.resolve(snapshot(b.graph), b.subflows.editPath(), b.mobile);
  }
  openDialogue() {
    if (this.board.session.course) return;
    const error = $('binding-error');
    error.hidden = true;
    let tab;
    try {
      if (this.board.busy) throw Error('画布正在更新，请稍后再试。');
      const graph = this.currentGraph();
      validateDialogueGraph(graph);
      const id = crypto.randomUUID();
      tab = window.open('about:blank', '_blank');
      if (!tab) throw Error('未能打开新标签页，请允许此网站打开弹窗。');
      // 只在新标签页保存已解析的图，不依赖原画布的后续改动或本地发布记录。
      tab.opener = null;
      try {
        tab.sessionStorage.setItem(versionKey(id), JSON.stringify(graph));
      } catch {
        throw Error('浏览器无法保存流程快照，请检查存储空间或权限。');
      }
      tab.location.replace('./dialogue.html?snapshot=' + id);
    } catch (e) {
      tab?.close();
      error.textContent = e.message;
      error.hidden = false;
    }
  }
  chatBusy(busy) {
    for (const el of $('chat-compose').querySelectorAll('button,textarea'))
      el.toggleAttribute('disabled', busy);
  }
  chatLine(who, body) {
    $('chat-welcome')?.remove();
    const line = document.createElement('div'),
      tag = document.createElement('small'),
      msg = document.createElement('p');
    line.className = 'chat-turn ' + who;
    tag.textContent = who === 'customer' ? '客户' : 'AI 客服';
    msg.textContent = body;
    line.append(tag, msg);
    $('chat-messages').append(line);
    $('chat-messages').scrollTop = $('chat-messages').scrollHeight;
    return msg;
  }
  chatReply(text) {
    if (!this.pendingReply) return;
    this.pendingReply.textContent = text;
    const id = this.route.record?.id;
    if (id) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chat-open-run';
      button.textContent = '查看本次流程';
      button.title = '在右侧回放本次流程';
      button.dataset.run = id;
      button.onclick = () => this.route.history.open(id);
      const compare = document.createElement('button');
      compare.type = 'button';
      compare.className = 'chat-compare-run';
      compare.dataset.run = id;
      compare.textContent = '加入对比';
      compare.setAttribute('aria-pressed', 'false');
      compare.onclick = () => this.route.history.pick(id, 'chat');
      const actions = document.createElement('div');
      actions.className = 'chat-run-actions';
      actions.append(button, compare);
      const parent = this.route.record?.sourceId;
      if (parent) {
        const pair = document.createElement('button');
        pair.type = 'button';
        pair.textContent = '对比 A/B';
        pair.onclick = () => this.route.history.compare([parent, id]);
        actions.append(pair);
      }
      this.pendingReply.parentElement.append(actions);
    }
    this.pendingReply = null;
    $('chat-messages').scrollTop = $('chat-messages').scrollHeight;
  }
  advance(mode) {
    if (this.clock?.mode !== 'paused' || (mode === 'stepping' && this.pendingDecisions)) return;
    if (this.board.edgeBreaks.hit) {
      this.inspector.follow();
      this.board.edgeBreaks.release(mode);
      return;
    }
    this.inspector.follow();
    this.clock.resume(mode);
  }
  editLocked() {
    return this.forks.locked();
  }
  debugButtons() {
    const mode = this.clock?.mode,
      paused = mode === 'paused';
    $('rd-start').hidden = !!mode;
    $('rd-pause').hidden = !mode || paused;
    $('rd-fork').hidden = !paused;
    if (!paused) $('fork-link').hidden = true;
    $('rd-next').hidden = $('rd-panel-next').hidden = $('rd-resume').hidden = !paused;
    $('rd-next').disabled = $('rd-panel-next').disabled = !!this.pendingDecisions;
    $('rd-status').textContent = paused
      ? this.board.edgeBreaks?.hit
        ? '已暂停 · 命中连线断点'
        : this.pendingDecisions
          ? '已暂停 · 请先作出人工决定'
          : '已暂停 · 点节点查看快照'
      : mode === 'stepping'
        ? '正在执行下一步'
        : '';
    if (paused && this.board.edgeBreaks?.hit)
      $('refund-live').textContent = '已暂停 · ' + this.board.edgeBreaks.hit.label;
    this.board.canvas.classList.toggle('refund-paused', paused);
    this.board.studio?.clockChanged();
    if (paused) this.inspector.reveal();
  }
  async load(navigation) {
    const b = this.board;
    if (b.busy) return;
    b.setTool('select');
    return b.autosave.open(
      'refund',
      () => b.subflows.versions.restore(refundGraph(), ['refund']),
      '已载入退款流程',
      navigation
    );
  }
  syncGraph() {
    const b = this.board;
    const interrupted = !!this.controller;
    this.stop('画布已修改，请重新运行。');
    this.visible = b.graph.byId.get(refundEntry)?.config?.refundTask === 'entry';
    $('binding-error').hidden = true;
    $('refund-chat').hidden = !this.visible;
    document.querySelector('.workspace').classList.toggle('refund-chat-mode', this.visible);
    $('refund-form').hidden = $('refund-history').hidden = !this.visible;
    $('load-refund').hidden = this.visible;
    b.canvas.classList.toggle('refund-canvas', this.visible);
    this.clear();
    this.route.syncView();
    if (this.visible) $('refund-live').textContent = interrupted ? '画布已修改，请重新运行。' : waitText;
  }
  clear() {
    this.board.studio?.clearRun();
    this.inspector.clear();
    this.active.clear();
    $('refund-trace').replaceChildren();
    for (const el of this.board.canvas.querySelectorAll('[data-refund-state]')) {
      delete el.dataset.refundState;
      delete el.dataset.refundNote;
    }
    $('refund-choices').replaceChildren();
    $('refund-choices').hidden = true;
  }
  release(stopped = false, failed = false) {
    this.route.finish(stopped, failed);
    this.board.studio?.finished();
    this.clock = null;
    this.pendingDecisions = 0;
    this.inspector.finish(stopped);
    this.debugButtons();
    this.board.canvas.classList.remove('refund-running');
    this.active.clear();
    $('refund-choices').replaceChildren();
    $('refund-choices').hidden = true;
    this.chatBusy(false);
    $('refund-stop').hidden = true;
  }
  stop(message, failed = false) {
    if (!this.controller) return;
    this.controller.abort();
    this.controller = null;
    for (const el of this.board.canvas.querySelectorAll(
      '[data-refund-state=active],[data-refund-state=waiting]'
    )) {
      el.dataset.refundState = 'stopped';
      delete el.dataset.refundNote;
    }
    this.chatReply(message);
    this.release(true, failed);
    $('refund-live').textContent = message;
  }
  trace(n, status, scope) {
    const list = $('refund-trace'),
      li = document.createElement('li'),
      title = document.createElement('strong'),
      detail = document.createElement('span');
    title.textContent = [...scope, n].map(name).join(' › ');
    detail.textContent = status;
    li.append(title, detail);
    list.append(li);
    list.scrollTop = list.scrollHeight;
  }
  live() {
    const current = [...this.active.values()].map(
      ({ n, status }) => name(n) + (status ? ' · ' + status : '')
    );
    $('refund-live').textContent = current.length ? current.join('　／　') : '沿连线传递…';
  }
  follow() {
    if (!$('refund-follow').checked || !this.active.size) return;
    const b = this.board;
    if (!b.gesture) b.fit([...this.active.keys()].map(id => b.graph.byId.get(id)).filter(Boolean), true);
  }
  controls(signal) {
    const b = this.board,
      clock = this.clock,
      inspect = this.inspector,
      check = () => signal.throwIfAborted();
    const node = (n, status, scope) => {
      check();
      const root = scope[0] || n,
        v = this.active.get(root.id);
      if (v) {
        const text = scope.length ? name(n) + ' · ' + status : status;
        v.status = text;
        const el = b.nodeViews.get(root.id);
        if (el) el.dataset.refundNote = text;
        this.live();
      }
      this.trace(n, status, scope);
    };
    const action = (label, callback, n) => {
      const area = $('refund-choices'),
        button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-label', name(n) + '：' + label);
      button.onclick = () => {
        if (!signal.aborted) callback();
        remove();
      };
      const remove = () => {
        button.remove();
        area.hidden = !area.childElementCount;
      };
      area.append(button);
      area.hidden = false;
      return remove;
    };
    const inFlight = new Map();
    return {
      signal,
      check,
      steps: 0,
      mobile: b.mobile,
      event: fn => clock.event(fn),
      enterGraph: (graph, scope) => this.route.enterGraph(graph, scope),
      partial: (frame, status, missing) => {
        inspect.partial(frame, status, missing);
        const r = inspect.frames.get(frame);
        if (r.scope === '[]') {
          const active = this.active.get(r.node);
          if (active) active.count--;
        }
        clock.committed();
      },
      failed: (frame, error) => inspect.failed(frame, error),
      merged: (frame, data, sources) => inspect.merged(frame, data, sources),
      iteration: (...args) =>
        clock.event(() => {
          inspect.iteration(...args);
          clock.committed();
        }),
      delay: ms =>
        this.practiceWait?.(signal) ??
        clock.delay((ms === 140 ? 410 : ms) * (this.batchRate ?? Number($('refund-speed').value))),
      begin: (n, scope, data, frame, source) => {
        check();
        inspect.begin(n, scope, data, frame, source);
        if (scope.length) return;
        this.active.set(n.id, { n, status: '', count: (this.active.get(n.id)?.count || 0) + 1 });
        const el = b.nodeViews.get(n.id);
        if (el) el.dataset.refundState = 'active';
        this.follow();
        this.live();
        if (this.breakOnEntry) {
          this.breakOnEntry = false;
          clock.pause();
        }
      },
      node,
      action,
      end: (n, scope, result, frame, routes) => {
        check();
        this.route.note(n, scope, result);
        inspect.end(n, result, frame, routes);
        if (!scope.length) {
          const slot = this.active.get(n.id);
          if (slot && --slot.count <= 0) this.active.delete(n.id);
          const el = b.nodeViews.get(n.id);
          if (el && !this.active.has(n.id)) {
            el.dataset.refundState = 'done';
            el.dataset.refundNote = result.summary;
          }
          this.live();
        }
        clock.committed();
      },
      edge: (e, scope, frame, delivery) => {
        check();
        this.route.traverse(e, scope, inspect.frames.get(frame)?.index);
        if (scope.length) return;
        inFlight.set(e.id, (inFlight.get(e.id) || 0) + 1);
        b.studio?.depart(e, delivery);
        const group = b.edgeViews.get(e.id)?.group;
        if (group) group.dataset.refundState = 'active';
      },
      arrived: (e, scope, delivery) => {
        check();
        if (scope.length) return;
        inFlight.set(e.id, inFlight.get(e.id) - 1);
        b.studio?.arrive(e, delivery);
        const group = b.edgeViews.get(e.id)?.group;
        if (group && !inFlight.get(e.id)) group.dataset.refundState = 'done';
        return b.studio?.waitArrival(e, signal, delivery);
      },
      choose: (n, status, choices, scope, frame) =>
        clock.event(async () => {
          check();
          node(n, status, scope);
          inspect.waiting(frame, status);
          this.pendingDecisions++;
          const el = b.nodeViews.get((scope[0] || n).id);
          if (el) el.dataset.refundState = 'waiting';
          const pending = waitForChoice(signal, choices, (label, fn) => action(label, fn, n));
          clock.committed();
          this.debugButtons();
          const [key, label] = await pending;
          check();
          this.pendingDecisions--;
          if (clock.mode === 'paused') inspect.waiting(frame, '已选择「' + label + '」，点下一步提交。');
          this.debugButtons();
          return key;
        }),
    };
  }
  async run(singleStep = false, options = {}) {
    const b = this.board,
      text = (options.text ?? $('refund-input').value).trim();
    if (!this.visible || b.busy || this.controller) return;
    if (!text) {
      $('refund-live').textContent = '请先输入一句客户留言。';
      $('refund-input').focus();
      return;
    }
    this.route.history.close(true);
    b.lab?.stop();
    b.lab?.clearOutput();
    this.clear();
    b.setTool('select');
    b.edit.clear();
    this.currentText = text;
    this.chatLine('customer', text);
    this.pendingReply = this.chatLine('assistant', '正在处理本条请求…');
    if (!options.text) $('refund-input').value = '';
    if (b.mobile && !options.batch) b.canvas.scrollIntoView({ block: 'center' });
    const controller = (this.controller = new AbortController());
    this.breakOnEntry = singleStep;
    this.clock = new DebugClock(controller.signal, () => this.debugButtons());
    this.debugButtons();
    this.chatBusy(true);
    b.canvas.classList.add('refund-running');
    $('refund-stop').hidden = false;
    let record;
    try {
      const graph = this.currentGraph();
      this.executionGraph = graph;
      if (options.threshold != null)
        for (const risk of riskNodes(graph)) risk.config.limit = options.threshold;
      this.batchRate = options.batch ? 0.045 : this.board.session.course ? 0.18 : null;
      const io = b.edgeBreaks.attach(this.controls(controller.signal), {
        clock: this.clock,
        record: () => this.route.record,
      });
      const running = runNodes(graph, [refundEntry], { text }, io);
      record = this.route.record;
      const data = await running;
      controller.signal.throwIfAborted();
      if (typeof data.replyText !== 'string' || !data.replyText.trim())
        throw Error('当前路径没有生成有效回执，请检查回复模板和连线。');
      this.chatReply(data.replyText);
      $('refund-live').textContent = '本次运行完成';
    } catch (error) {
      if (!controller.signal.aborted) this.stop('运行中止 · ' + error.message, true);
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        this.release();
      }
    }
    return record;
  }
}
