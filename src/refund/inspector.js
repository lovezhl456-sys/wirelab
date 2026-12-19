import { $ } from '../shared/dom.js';
import { types } from '../workflow/graph.js';
import { outputSlots } from '../workflow/node-types.js';

const name = n => n.label || types[n.type].title;

// 所有数据在执行事件发生时复制。选中旧记录不会引用下一轮正在修改的对象。
export class RefundInspector {
  /** @type {(snapshot:object) => void} */
  onSnapshot;
  constructor(board) {
    this.board = board;
    $('rd-input').onclick = () => {
      this.tab = 'input';
      this.render();
    };
    $('rd-output').onclick = () => {
      this.tab = 'output';
      this.render();
    };
    $('rd-visit').onchange = () => {
      this.pinned = true;
      this.pinVisit = true;
      this.record = this.records[Number($('rd-visit').value)];
      this.tab = null;
      this.render();
      this.board.studio?.inspected(this.root);
    };
    $('rd-to-canvas').onclick = () => $('refund-form').scrollIntoView({ block: 'start' });
    this.clear();
  }
  clear() {
    this.records = [];
    this.frames = new WeakMap();
    this.byRoot = new Map();
    this.follow();
    this.root = null;
    this.record = null;
    this.latest = null;
    this.open = false;
    this.finished = false;
    this.mark(null);
    $('refund-inspector').hidden = true;
    $('rd-data').textContent = '';
    $('rd-why').textContent = '';
    $('rd-visit').replaceChildren();
  }
  follow() {
    this.pinned = false;
    this.pinVisit = false;
    this.tab = null;
  }
  mark(id) {
    if (this.marked !== id) {
      this.board.nodeViews.get(this.marked)?.classList.remove('debug-inspected');
      this.board.nodeViews.get(id)?.classList.add('debug-inspected');
      this.marked = id;
    }
  }
  reveal() {
    this.open = true;
    if (!this.pinned && this.latest) {
      this.root = this.latest.root;
      this.record = this.latest;
    }
    this.render();
  }
  select(id) {
    if (!this.board.refund?.visible || !id) return;
    if (this.board.mobile && !this.records.length) {
      const n = this.board.graph.byId.get(id);
      if (n) this.board.fit([n], true);
      this.board.notify('已放大节点，可点「适应画布」返回全图');
      return;
    }
    this.pinned = true;
    this.pinVisit = false;
    this.open = true;
    this.root = id;
    this.tab = null;
    const group = this.byRoot.get(id) || [];
    this.record = group.filter(r => r.node === id && !r.round).at(-1) || group.at(-1) || null;
    this.render();
    this.board.studio?.inspected(id);
    if (this.board.mobile) $('refund-inspector').scrollIntoView({ block: 'start' });
  }
  append(r) {
    r.index = this.records.length;
    this.records.push(r);
    if (!this.byRoot.has(r.root)) this.byRoot.set(r.root, []);
    this.byRoot.get(r.root).push(r);
    this.update(r);
  }
  update(r) {
    this.onSnapshot?.(r);
    this.latest = r;
    if (!this.pinned) {
      this.root = r.root;
      this.record = r;
    } else if (!this.pinVisit && r.root === this.root && r.node === this.root && !r.round) this.record = r;
    if (this.open) this.render();
  }
  begin(n, scope, data, frame, source) {
    const root = (scope[0] || n).id;
    const r = {
      began: Date.now(),
      root,
      scope: JSON.stringify(scope.map(x => x.id)),
      node: n.id,
      visit: frame.visit,
      call: scope.at(-1)?.visit,
      title: [...scope, n].map(name).join(' › '),
      source,
      status: '执行中',
      input: structuredClone(data),
    };
    this.frames.set(frame, r);
    this.append(r);
  }
  partial(frame, status, missing) {
    const r = this.frames.get(frame);
    r.status = '等待汇合';
    r.why = status + '，还需等待' + missing.join('、') + '。';
    this.update(r);
  }
  merged(frame, data, sources) {
    const r = this.frames.get(frame);
    r.input = structuredClone(data);
    r.source = sources.join('、');
    r.why = '所有入边均已送达。';
    this.update(r);
  }
  iteration(frame, i, total, input, output, early = false) {
    const parent = this.frames.get(frame);
    this.append({
      began: Date.now(),
      root: parent.root,
      scope: parent.scope,
      node: parent.node,
      call: parent.call,
      title: parent.title,
      roundNumber: i,
      round: '第 ' + i + ' / ' + total + ' 轮',
      status: '已完成',
      input: structuredClone(input),
      output: structuredClone(output),
      why: early
        ? '已请求在本轮后退出。'
        : i < total
          ? '还有 ' + (total - i) + ' 项，继续下一轮。'
          : '已到达最后一轮，接下来生成节点输出。',
    });
  }
  waiting(frame, text) {
    const r = this.frames.get(frame);
    if (!r) return;
    r.status = '等待人工';
    r.why = text;
    this.update(r);
  }
  end(n, result, frame, routes) {
    const r = this.frames.get(frame);
    r.status = '已完成';
    r.output = structuredClone(result.data);
    const slots = n.config?.portLabels || {},
      label = slots[result.port] || outputSlots(n)[result.port] || result.port;
    const chosen = routes.filter(dest => (result.ports || [result.port]).includes(dest.port));
    r.port = result.port;
    r.ports = result.ports;
    r.rejected = routes.filter(dest => !chosen.some(selected => selected.to === dest.to));
    const explanation =
      result.reason ||
      (n.type === 'join' && r.source ? '已收到' + r.source + '的输入，' : '') + result.summary;
    r.why =
      explanation +
      (chosen.length
        ? ' · ' + (chosen.length > 1 ? '并行送往' : label + ' → ') + chosen.map(x => x.name).join('、')
        : routes.length
          ? ' · 此出口没有连接下游。'
          : ' · 此处没有下游连线。');
    this.update(r);
  }
  failed(frame, error) {
    const r = this.frames.get(frame);
    if (!r) return;
    r.status = '执行失败';
    r.why = error.message;
    this.update(r);
  }
  finish(stopped) {
    this.finished = true;
    if (stopped)
      for (const r of this.records) if (r.status === '执行中' || r.status === '等待人工') r.status = '已停止';
    if (this.open) this.render();
  }
  render() {
    if (!this.open || !this.board.refund?.visible) return;
    $('refund-inspector').hidden = false;
    this.mark(this.root);
    const r = this.record,
      group = this.byRoot.get(this.root) || [];
    const selectedNode = this.board.graph.byId.get(this.root);
    $('rd-name').textContent = selectedNode ? name(selectedNode) : '请选择画布节点';
    $('rd-state').textContent = r?.status || (this.finished ? '未经过' : '未执行');
    const select = $('rd-visit');
    select.hidden = group.length < 2;
    if (group.length > 1) {
      select.replaceChildren(
        ...group.map(
          v =>
            new Option(
              (v.round || v.title) + (v.source ? ' · 来自' + v.source : '') + ' · ' + v.status,
              v.index
            )
        )
      );
      if (r) select.value = String(r.index);
    }
    const key = this.tab || (r?.output === undefined ? 'input' : 'output');
    $('rd-input').setAttribute('aria-pressed', String(key === 'input'));
    $('rd-output').setAttribute('aria-pressed', String(key === 'output'));
    let data = r?.[key],
      summary = '';
    if (key === 'output' && data !== undefined) {
      const keys = Object.keys(data);
      const changed = keys.filter(k => JSON.stringify(data[k]) !== JSON.stringify(r.input?.[k]));
      summary = changed.length ? '本步写入 ' + changed.join('、') : '本步原样传递输入';
      data = Object.fromEntries(
        [...changed, ...keys.filter(k => !changed.includes(k))].map(k => [k, data[k]])
      );
    }
    $('rd-summary').textContent = summary;
    $('rd-summary').hidden = !summary;
    const json =
      data === undefined
        ? key === 'input'
          ? '尚未收到输入。'
          : '尚未产生输出。'
        : JSON.stringify(data, null, 2);
    if ($('rd-data').textContent !== json) {
      $('rd-data').textContent = json;
      $('rd-data').scrollTop = 0;
    }
    const decision = !r && this.records.findLast(x => x.rejected?.some(dest => dest.to === this.root));
    $('rd-why').textContent =
      r?.why ||
      (r
        ? '等待本步执行结果。'
        : decision
          ? decision.title + ' · ' + decision.why
          : '本次运行尚未到达这个节点。');
  }
}
