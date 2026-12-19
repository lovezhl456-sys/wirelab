import { HistoryCanvas } from '../../history/canvas.js';
import { captureScope } from '../../history/archive.js';
import { svg } from '../../canvas/geometry.js';
import { versionName } from '../../workflow/subgraphs.js';

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(label, action, cls = 'path-action') {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = action;
  return b;
}

function ioPanel(record) {
  const box = el('details', null, 'path-values');
  box.append(el('summary', '查看输入与输出'));
  for (const [label, values] of [
    ['输入', record.input],
    ['输出', record.output],
  ]) {
    const table = el('table', null, 'lab-table');
    table.createCaption().textContent = label;
    for (const [key, value] of Object.entries(values || {})) {
      const row = table.insertRow();
      row.classList.toggle(
        'changed',
        label === '输出' && JSON.stringify(record.input?.[key]) !== JSON.stringify(value)
      );
      row.insertCell().textContent = key;
      row.insertCell().textContent = typeof value === 'string' ? value : JSON.stringify(value);
    }
    box.append(table);
  }
  return box;
}

// 只排版本快照的副本。物流和换货会提前结束，隐藏未走过的短路，避免它们穿过中间节点。
export function compactLayout(scope, narrow = matchMedia('(max-width: 540px)').matches) {
  if (scope.nodes.some(n => ['shippingReply', 'exchangeReply', 'clarifyReply'].includes(n.id))) {
    const count = scope.nodes.length;
    const cols = narrow ? 2 : count <= 3 ? count : Math.ceil(count / 2);
    const titles = {
      track: '物流查询',
      stock: '库存查询',
      submit: '换货写入',
      consent: '客户确认',
      conflict: '冲突检查',
    };
    scope.edges = scope.edges.filter(e => scope.used.includes(e.id));
    for (const [i, node] of scope.nodes.entries()) {
      const row = Math.floor(i / cols),
        col = i % cols,
        reverse = row % 2 === 1;
      node.x = (reverse ? cols - 1 - col : col) * (narrow ? 202 : 220);
      node.y = row * (narrow ? 110 : 122);
      node.subtitle = titles[node.id];
      const exit = scope.edges.find(e => e.from === node.id)?.fromPort || 'out';
      node.config.docks = {
        in: row && col === 0 ? 'top' : reverse ? 'right' : 'left',
        out: 'bottom',
        else: 'bottom',
        [exit]: col === cols - 1 ? 'bottom' : reverse ? 'left' : 'right',
      };
    }
    return;
  }
  const positions = {
    lookup: [0, 0.5, { out: 'right' }],
    policy: [1, 0, { in: 'left', out: 'right' }],
    items: [1, 1, { in: 'left', out: 'right' }],
    barrier: [2, 0.5, { in: 'left', out: 'bottom' }],
    audit: [2, 2, { in: 'top', out: 'left' }],
    risk: [1, 2, { in: 'right', out: 'left', else: 'bottom' }],
    evidence: [0, 2, { in: 'right', out: 'bottom', else: 'bottom' }],
    receipt: [1, 3, { in: 'top', out: 'right' }],
    reply: [2, 3, { in: 'left' }],
  };
  if (
    scope.nodes.length < 7 ||
    scope.nodes.some(n => !Object.hasOwn(positions, n.id)) ||
    scope.edges.some(e => e.points?.length)
  )
    return;
  for (const node of scope.nodes) {
    const [x, y, docks] = positions[node.id];
    node.x = x * 198;
    node.y = y * 105;
    node.config.docks = docks;
  }
}

function addSignals(canvas) {
  for (const { path, kind } of canvas.paths) {
    if (kind !== 'common') continue;
    const d = path.getAttribute('d');
    const dot = svg('path', { d, class: 'path-comet', pathLength: 100 });
    path.after(dot);
    const length = path.getTotalLength(),
      end = path.getPointAtLength(length);
    const a = path.getPointAtLength(length * 0.58),
      b = path.getPointAtLength(length * 0.58 + 1);
    const rotation = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    canvas.layers.active.append(
      svg('circle', { cx: end.x, cy: end.y, r: 3.8, fill: 'var(--accent)' }),
      svg('path', {
        d: 'M -4 -4 L 1 0 L -4 4',
        transform: 'translate(' + a.x + ' ' + a.y + ') rotate(' + rotation + ')',
        class: 'path-arrow',
      })
    );
  }
}

const targets = { order: 'lookup', amount: 'risk', evidence: 'evidence' };
const fieldLabels = { order: '订单号', amount: '退款金额', evidence: '凭证声明' };
export function renderInspector({ list, turn, turns, graph, focus, highlight }) {
  const workflow = turn.events.find(
    e => e.id === 'workflow' || (e.id === 'error' && e.data.nodes?.length)
  )?.data;
  const read = turn.events.find(e => e.id === 'read')?.data;
  if (!workflow || !read) return;
  const { nodes, caseId, step } = workflow;
  const scene = read.route?.kind;
  if (!nodes.length) {
    const label = step === 'order' || step === 'amount' ? '本轮追问，未进入退款核验' : '本轮没有运行退款节点';
    list.append(el('p', label + ' · ' + read.step, 'path-info'));
    return;
  }
  if (!nodes[0].id || !graph) {
    list.append(el('p', '旧记录只保留步骤摘要，请展开下方运行工作流。', 'path-info'));
    return;
  }

  const box = el('section', null, 'path-inspector'),
    bar = el('div', null, 'path-bar');
  const fields = el('div', null, 'path-fields'),
    source = el('div', null, 'path-source');
  const diagram = svg('svg', { class: 'path-map', 'aria-label': '本轮实际工作流', role: 'group' });
  const detail = el('div', null, 'path-detail');
  const jump = el('select', null, 'path-jump');
  jump.setAttribute('aria-label', '按执行顺序定位节点');
  jump.onchange = () => {
    const record = active.records[jump.selectedIndex];
    select(record);
    canvas.reveal([record.id]);
  };
  box.append(bar, fields, source, diagram, detail);
  list.append(box);
  const stack = [];
  let active;
  const canvas = new HistoryCanvas(
    diagram,
    id => select(active.records.find(n => n.id === id)),
    id => enter(id)
  );
  function enter(id) {
    const child = active.graph.nodes.find(n => n.id === id)?.child;
    const call = active.records.find(n => n.id === id);
    if (!child || !call || !nodes.some(n => n.parent === call.visit)) return;
    stack.push(active);
    draw(child, call);
  }
  function select(record) {
    if (!record) return;
    active.record = record;
    jump.selectedIndex = active.records.indexOf(record);
    canvas.select(record.id);
    const title = el('div', null, 'path-head');
    title.append(
      jump,
      el(
        'span',
        record.task === 'risk'
          ? record.port === 'else'
            ? '否'
            : '是'
          : record.sent.length
            ? '已发送 ' + record.sent.length + ' 路'
            : '已返回'
      )
    );
    if (record.failed) title.lastChild.textContent = '执行失败';
    else if (record.task === 'evidence')
      title.lastChild.textContent = record.port === 'out' ? '已提供' : '待补充';
    if (record.version != null || nodes.some(n => n.parent === record.visit)) {
      title.lastChild.remove();
      title.append(
        button(
          '进入子流程 · ' + (record.version != null ? versionName(record.version) : '内置') + ' ↗',
          () => enter(record.id)
        )
      );
    }
    const reason = el('p', record.reason || record.result, 'path-reason');
    detail.replaceChildren(title, reason);
    const unused = active.graph.edges.filter(e => e.from === record.id && !record.sent.includes(e.id));
    for (const edge of unused) {
      const dest = active.graph.nodes.find(n => n.id === edge.to);
      const from = active.graph.nodes.find(n => n.id === edge.from);
      const exit =
        from?.config?.portLabels?.[edge.fromPort] ||
        (record.task === 'risk' ? (edge.fromPort === 'else' ? '否' : '是') : edge.fromPort || 'out');
      detail.append(el('p', '未走 · ' + exit + ' → ' + (dest?.label || edge.to), 'path-unused'));
    }
    detail.append(ioPanel(record));
    for (const { path, edge, kind } of canvas.paths) {
      const pulse = kind === 'common' && edge.from === record.id && record.sent.includes(edge.id);
      path.classList.toggle('path-lit', pulse);
    }
    const node = canvas.nodeEls.get(record.id);
    if (node && ['risk', 'evidence'].includes(record.task)) {
      node.querySelector('.path-spark')?.remove();
      node.append(
        svg('path', {
          class: 'path-spark',
          d: 'M 140 4 l -10 10 7 1 -11 14 17 -16 -8 -1 8 -8 M 137 14 l 10 6 -3 5',
        })
      );
    }
  }
  function draw(g, call, preferred) {
    const records = nodes.filter(n => n.parent === call?.visit);
    active = { graph: g, call, records };
    const ids = new Set(records.map(n => n.id));
    const scope = captureScope(g);
    scope.nodes = scope.nodes.filter(n => ids.has(n.id));
    scope.edges = scope.edges.filter(e => ids.has(e.from) && ids.has(e.to));
    scope.used = records.flatMap(n => n.sent);
    if (!call) compactLayout(scope);
    jump.replaceChildren(
      ...records.map((n, i) => new Option(i + 1 + ' · ' + n.name.split(' › ').at(-1), String(n.visit)))
    );
    canvas.draw(scope, null, false);
    addSignals(canvas);
    const back = button('‹ 上层', () => {
      const prev = stack.pop();
      draw(prev.graph, prev.call, prev.record);
    });
    const label = call ? call.name : '实际路径' + (caseId ? ' · 申请 #' + caseId : '');
    bar.replaceChildren(
      call ? back : el('strong', label),
      el('span', call ? label : ids.size + ' 个节点'),
      button('−', () => canvas.zoom(0.8)),
      button('＋', () => canvas.zoom(1.25)),
      button('适应', () => canvas.fit())
    );
    diagram.style.aspectRatio = String(Math.min(3.8, Math.max(1.24, canvas.bounds[2] / canvas.bounds[3])));
    fields.hidden = !!call;
    source.hidden = !!call;
    select(preferred || records.find(n => n.failed) || records.find(n => n.task === 'risk') || records[0]);
  }
  function follow(key) {
    const entry = read.fields[key],
      origin = turns.find(t => t.round === entry.round);
    const write = origin?.events.find(e => e.id === 'write' && e.data.delta.some(d => d.key === key));
    const record =
      active.records.find(n => n.task === targets[key]) ||
      (key === 'order' ? active.records.find(n => ['progress', 'withdraw'].includes(n.task)) : null);
    const actual = record?.input?.[key === 'evidence' ? 'evidenceDeclared' : key];
    const actualLabel =
      key === 'evidence'
        ? actual
          ? '已声明提交'
          : '未声明提交'
        : key === 'amount'
          ? actual + ' 元'
          : actual;
    const target = record
      ? record.name + ' · ' + (key === 'amount' ? record.reason : actualLabel)
      : '本轮未经过对应核验节点';
    const title = '第 ' + entry.round + ' 轮 · ' + fieldLabels[key];
    const quote = el('blockquote', origin?.input || '早期原话未保留');
    const route = el(
      'p',
      (write ? '写入 v' + write.data.version : '沿用会话记录') + ' → 读取 v' + read.version + ' → ' + target
    );
    source.replaceChildren(el('strong', title), quote, route);
    for (const b of fields.children) b.setAttribute('aria-pressed', String(b.dataset.field === key));
    highlight(entry.round);
    if (record) {
      select(record);
      canvas.reveal([record.id]);
    }
  }
  for (const key of scene && scene !== 'refund' ? [] : Object.keys(targets)) {
    const entry = read.fields[key];
    if (!entry) continue;
    const label = key === 'amount' ? entry.value + ' 元' : entry.value;
    const b = button(label, () => follow(key), 'path-field');
    b.title = '追溯' + fieldLabels[key] + ' · 第 ' + entry.round + ' 轮';
    b.dataset.field = key;
    fields.append(b);
  }
  const feedback = nodes.findLast(
    n => !n.parent && ['evidence', 'risk', 'withdraw', 'progress', 'correction'].includes(n.task)
  );
  draw(graph, null, focus === 'feedback' ? feedback : undefined);
  if ((!scene || scene === 'refund') && focus in targets && read.fields[focus]) follow(focus);
}
