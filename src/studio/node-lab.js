import { $ } from '../shared/dom.js';
import { refundGraph, refundHints } from '../workflow/refund/flow.js';
import { snapshot, types, edgesBy } from '../workflow/graph.js';
import { controlTypes, configFor } from '../workflow/node-types.js';
import { labExample, childExample } from '../workflow/examples.js';
import { DebugClock } from '../workflow/debug-clock.js';
import { workspaceOf } from '../subflow/versions.js';

const tips = {
  condition: '改变退款金额或阈值，看「是」和「否」哪条线亮起。',
  join: '自动跑两路，或手动送达每一路。最后一路到达时放行。',
  loop: '每轮核对一条记录。可以等到上限，也可以在本轮后退出。',
  subflow: '进入内层画布编辑步骤，返回后运行，查看传回的摘要。',
  classifier: '试试“查快递”“申请退款”和“你好”。本地按关键词选路。',
  extract: '输入订单号和金额，查看本地规则提取出的两个字段。',
  template: '可用 {{order}} 和 {{amount}}；运行时读取本次流程变量。',
  assign: '修改变量名或值，运行后看下游模板读到了什么。',
  http: '从本地响应样本回放 200 或 404，观察对应的出口。',
  list: '编辑一组金额，比较去重、排序和筛选的结果。',
  approval: '运行后流程暂停。亲自选择通过或退回，观察下游。',
};
const displayName = n => n.label || types[n.type].title;

export class NodeLab {
  constructor(board) {
    this.board = board;
    this.parents = [];
  }
  async init() {
    const picker = $('lab-type'),
      add = $('add-type');
    for (const [type, def] of Object.entries(controlTypes)) {
      picker.add(new Option(def.title, type));
      add.add(new Option(def.title, type));
    }
    $('lab-load').onclick = () => this.load(picker.value);
    $('lab-run').onclick = () => this.run();
    $('lab-stop').onclick = () => this.stop('已停止');
    $('lab-special').onclick = () => (this.node?.type === 'subflow' ? this.enter() : this.run(true));
    $('child-back').onclick = () => this.back();
  }
  async load(type, navigation) {
    const b = this.board;
    if (b.busy) return;
    b.setTool('select');
    const example = labExample(type, b.mobile);
    if (
      (await b.autosave.open(
        'lab/' + type,
        () => b.subflows.versions.restore(example, [workspaceOf(example)]),
        '已载入「' + types[type].title + '」示例',
        navigation
      )) &&
      !this.parents.length &&
      !b.selected
    ) {
      b.selected = 'sample';
      this.focus = 'sample';
      b.positions();
      this.syncSelection();
      b.requestDraw();
    }
  }
  syncSelection() {
    const graph = this.board.graph,
      selected = graph.byId.get(this.board.selected);
    const sample = graph.byId.get('sample');
    const caption = this.parents.length
      ? this.parents.at(-1).name + ' · 内部流程'
      : controlTypes[sample?.type]
        ? types[sample.type].title + '示例'
        : this.board.refund?.visible
          ? 'AI 退款流程'
          : '售后咨询流程';
    if ($('board-title').textContent !== caption) $('board-title').textContent = caption;
    if (selected && controlTypes[selected.type]) this.focus = selected.id;
    const n = graph.byId.get(this.focus) || null;
    if (this.node === n) return;
    if (this.controller) this.stop('已切换节点');
    this.node = n && controlTypes[n.type] ? n : null;
    this.focus = this.node?.id;
    $('lab-panel').hidden = !this.node;
    this.clearOutput();
    if (!this.node) return;
    const def = controlTypes[n.type];
    $('lab-type').value = n.type;
    $('lab-name').textContent = displayName(n);
    $('lab-name').style.color = 'var(--' + def.tone + ')';
    const workflowHint = this.board.refund?.visible && refundHints[n.id];
    $('lab-source').href = def.source;
    $('lab-tip').textContent = workflowHint ? workflowHint[1] : tips[n.type];
    $('lab-run').hidden = $('lab-record').hidden = !!workflowHint;
    $('lab-fields').replaceChildren();
    for (const field of def.fields)
      if (!workflowHint || (n.config?.refundTask === 'risk' && field[0] === 'limit')) this.field(n, field);
    const special = $('lab-special');
    special.hidden = n.type !== 'subflow' && (!!workflowHint || n.type !== 'join');
    special.textContent = n.type === 'join' ? '逐路送达' : '进入子流程';
    $('lab-run').textContent =
      n.type === 'join' ? '并行启动' : n.type === 'subflow' ? '调用子流程' : '运行节点';
  }
  field(n, [key, title, kind, defaultValue, options, max]) {
    const label = document.createElement('label'),
      caption = document.createElement('span');
    const input = document.createElement(kind === 'select' ? 'select' : 'input');
    caption.textContent = title;
    if (input instanceof HTMLSelectElement) {
      for (const [value, text] of Object.entries(options)) input.add(new Option(text, value));
    } else {
      input.type = kind;
      if (kind === 'number') {
        input.min = options;
        input.max = max;
        input.step = '1';
      }
    }
    input.value = n.config?.[key] ?? defaultValue;
    input.dataset.field = key;
    let touched = false;
    const commit = () => {
      if (this.node !== n || this.board.busy) return;
      if (this.board.refund?.editLocked?.()) {
        input.value = configFor(n)[key];
        return;
      }
      if (kind === 'number') {
        const v = Number(input.value);
        input.value =
          Number.isFinite(v) && input.value !== ''
            ? Math.max(options, Math.min(max, Math.round(v)))
            : defaultValue;
      }
      const value = kind === 'number' ? Number(input.value) : input.value;
      if (value === configFor(n)[key]) return;
      this.board.refund?.stop('参数已更新，请重新运行');
      this.stop('参数已更新');
      if (!touched) {
        this.board.remember(snapshot(this.board.graph));
        touched = true;
      } else this.board.autosave.changed();
      n.config = { ...n.config, [key]: value };
      if (key === 'limit' && this.board.studio?.mode === 'knob') this.board.studio.schedule();
    };
    input.oninput = () => {
      if (kind === 'text' || (kind === 'number' && input.value !== '' && input.validity.valid)) commit();
    };
    input.onchange = commit;
    input.onblur = () => {
      touched = false;
    };
    label.append(caption, input);
    $('lab-fields').append(label);
  }
  clearOutput() {
    $('lab-log').replaceChildren();
    $('lab-result').textContent = '运行记录';
    $('lab-record').open = false;
    this.board.canvas
      .querySelectorAll('.run-node,.run-edge')
      .forEach(el => el.classList.remove('run-node', 'run-edge'));
    this.board.canvas.querySelectorAll('[data-run-note]').forEach(el => delete el.dataset.runNote);
  }
  stop(message) {
    const active = this.controller;
    if (active) {
      active.abort();
      this.controller = null;
      this.clock = null;
    }
    $('lab-replies').replaceChildren();
    $('lab-stop').hidden = true;
    $('lab-run').disabled = false;
    $('lab-special').disabled = false;
    if (message) $('lab-result').textContent = message;
  }
  log(line) {
    const list = $('lab-log'),
      item = document.createElement('li');
    item.textContent = line;
    list.append(item);
    if (list.childElementCount > 80) list.firstElementChild.remove();
    $('lab-result').textContent = line;
    if ($('lab-record').open) list.scrollTop = list.scrollHeight;
  }
  controls(signal) {
    const check = () => signal.throwIfAborted();
    const clock = (this.clock = new DebugClock(signal, () => this.board.subflows?.changed()));
    const action = (text, fn, n, scope, port) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.title = [...scope, n].map(displayName).join(' › ');
      b.dataset.tourId = 'node.' + n.id + (n.type === 'approval' ? '.' + port : '');
      b.onclick = () => {
        if (!signal.aborted) fn();
        b.remove();
      };
      $('lab-replies').append(b);
      return () => b.remove();
    };
    const io = {
      signal,
      check,
      steps: 0,
      mobile: this.board.mobile,
      action,
      event: fn => clock.event(fn),
      delay: ms => clock.delay(ms),
      node: (n, status, scope) => {
        check();
        const root = scope[0] || n,
          el = this.board.nodeViews.get(root.id);
        if (el) {
          el.classList.add('run-node');
          el.dataset.runNote = scope.length ? displayName(n) + ' · ' + status : status;
        }
        this.log([...scope.map(displayName), displayName(n)].join(' › ') + ' · ' + status);
      },
      edge: (e, scope) => {
        check();
        if (scope.length) return;
        this.board.edgeViews.get(e.id)?.group.classList.add('run-edge');
        this.board.effects.pulseEdge(e.id);
      },
      choose: async (n, status, choices, scope) => {
        io.node(n, status, scope);
        const { waitForChoice } = await import('../workflow/runner.js');
        check();
        const [value] = await waitForChoice(signal, choices, (text, fn, port) =>
          action(text, fn, n, scope, port)
        );
        return value;
      },
    };
    return io;
  }
  async run(manual = false) {
    const n = this.node,
      b = this.board;
    if (!n || b.busy || b.refund?.editLocked()) return;
    this.board.refund?.stop('已切换到单节点运行');
    this.stop();
    this.clearOutput();
    const controller = (this.controller = new AbortController()),
      io = this.controls(controller.signal);
    $('lab-run').disabled = true;
    $('lab-special').disabled = true;
    $('lab-stop').hidden = false;
    $('lab-record').open = true;
    let recording,
      state = 'complete';
    try {
      const path = b.subflows.editPath(),
        graph = b.subflows.versions.resolve(snapshot(b.graph), path, b.mobile);
      const { runNodes, sampleData } = await import('../workflow/runner.js');
      io.check();
      let ids = [n.id];
      this.executionGraph = graph;
      if (graph.nodes.some(node => node.type === 'subflow')) {
        const [{ observeLab }] = await Promise.all([import('../subflow/trace.js'), b.prepareWorkflow()]);
        io.check();
        recording = observeLab(io, path[0], path.slice(1), b.refund.route.store, () => b.subflows.changed());
        this.record = recording.record;
      }
      if (n.type === 'join' && !manual) {
        const incoming = edgesBy(graph.edges, 'to'),
          ancestors = new Set(ids),
          queue = [n.id];
        for (const id of queue)
          for (const e of incoming.get(id) || []) {
            if (!ancestors.has(e.from)) {
              ancestors.add(e.from);
              queue.push(e.from);
            }
          }
        ids = queue.filter(id => !incoming.has(id));
      }
      b.edgeBreaks.attach(io, { clock: this.clock, record: () => recording?.record, path: path.slice(1) });
      const data = await runNodes(graph, ids, sampleData(), io, [], manual ? n.id : null);
      io.check();
      const output = document.createElement('li');
      output.className = 'lab-json';
      output.textContent = JSON.stringify(data, null, 2);
      $('lab-log').append(output);
      $('lab-result').textContent = '运行完成 · 查看输出';
      $('lab-log').scrollTop = $('lab-log').scrollHeight;
    } catch (error) {
      state = controller.signal.aborted ? 'stopped' : 'error';
      if (!controller.signal.aborted) this.log('停止 · ' + error.message);
    } finally {
      recording?.finish(state);
      if (this.controller === controller) this.stop();
    }
  }
  async enter(id = this.node?.id) {
    const b = this.board,
      n = b.graph.byId.get(id);
    if (b.busy || n?.type !== 'subflow') return;
    if (b.refund?.controller || this.controller) {
      b.subflows.live(n);
      return;
    }
    b.cancelGesture();
    const parent = {
      id: n.id,
      name: displayName(n),
      path: [...b.subflows.editPath(), n.id],
      graph: snapshot(b.graph),
      back: b.back,
      forward: b.forward,
      view: { ...b.view },
      width: b.canvas.clientWidth,
      height: b.canvas.clientHeight,
      persistent: b.persistentEdit,
    };
    const child = n.child || childExample(b.mobile);
    if (await b.install(child, '已进入子流程，可编辑内部节点', null, true)) {
      parent.originalChild = snapshot(b.graph);
      this.parents.push(parent);
      b.back = [];
      b.forward = [];
      b.selected = null;
      b.persistentEdit = true;
      this.focus = child.nodes.find(x => controlTypes[x.type])?.id;
      this.breadcrumb();
      this.syncSelection();
      b.refreshHistory();
      b.positions();
      b.requestDraw();
      $('child-back').focus({ preventScroll: true });
    }
  }
  async toRoot() {
    while (this.parents.length) if (!(await this.back())) return false;
    return true;
  }
  async back() {
    const b = this.board,
      parent = this.parents.at(-1);
    if (!parent || b.busy) return;
    b.cancelGesture();
    const child = snapshot(b.graph),
      next = structuredClone(parent.graph);
    const n = next.nodes.find(x => x.id === parent.id);
    const edited = JSON.stringify(child) !== JSON.stringify(parent.originalChild);
    if (edited) n.child = child;
    if (await b.install(next, '已返回上层画布')) {
      this.parents.pop();
      b.back = parent.back;
      b.forward = parent.forward;
      b.persistentEdit = parent.persistent;
      const sameSize = parent.width === b.canvas.clientWidth && parent.height === b.canvas.clientHeight;
      if (sameSize) {
        b.view = parent.view;
        b.transform();
      } else b.fit();
      if (edited) {
        b.remember(parent.graph);
        try {
          await b.subflows.versions.saveDraft(parent.path, child);
        } catch (error) {
          b.notify(error.message);
        }
      }
      b.selected = parent.id;
      this.focus = parent.id;
      this.breadcrumb();
      this.syncSelection();
      b.refreshHistory();
      b.positions();
      b.requestDraw();
      b.nodeViews.get(parent.id)?.querySelector('.node-content')?.focus({ preventScroll: true });
      return true;
    }
    return false;
  }
  reset() {
    const b = this.board;
    if (b.busy || b.refund?.editLocked()) return;
    const scene = b.autosave.scene;
    if (!this.parents.length && scene === 'canvas') return b.reset();
    let initial;
    if (this.parents.length) initial = childExample(b.mobile);
    else if (b.refund?.forks.active) initial = structuredClone(b.refund.forks.active.editor);
    else if (scene === 'refund') initial = refundGraph();
    else if (scene?.startsWith('lab/')) initial = labExample(scene.slice(4), b.mobile);
    else return b.reset();
    b.cancelGesture();
    return b.install(initial, '已还原当前示例，可撤销', snapshot(b.graph), true);
  }
  breadcrumb() {
    this.board.refund?.route.syncView();
    const text = $('reset').lastChild;
    if (text.nodeType === Node.TEXT_NODE)
      text.textContent = this.parents.length ? '还原子流程示例' : '还原示例画布';
    $('child-crumb').hidden = !this.parents.length;
    $('child-path').textContent = ['主画布', ...this.parents.map(p => p.name)].join(' › ');
    this.board.subflows?.cards();
    this.board.subflows?.sync();
    this.board.edgeBreaks?.mark();
    this.board.autosave?.navigated();
  }
}
