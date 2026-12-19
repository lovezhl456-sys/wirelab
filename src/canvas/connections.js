import { types, uid, snapshot, canConnect, connectionIssue } from '../workflow/graph.js';
import {
  svg,
  size,
  port,
  measurePath,
  overlaps,
  nearestPoint,
  distance,
  clamp,
  endpoint,
} from './geometry.js';
import { $ } from '../shared/dom.js';

const samePort = (a, b) =>
  a && b && a.id === b.id && a.dir === b.dir && (a.key || a.dir) === (b.key || b.dir);

// 从端口预览到最终提交均使用相同的连线校验，改接时只忽略被替换的边。
export function createConnections(board) {
  function assessPair(a, b, ignoreId = null) {
    if (!a || !b) return {};
    if (a.dir === b.dir)
      return {
        issue: {
          reason: '方向',
          message:
            a.dir === 'out'
              ? '方向相同：两个都是输出端口，请连接输入端口。'
              : '方向相同：两个都是输入端口，请连接输出端口。',
        },
      };
    const [source, target] = a.dir === 'out' ? [a, b] : [b, a];
    const from = source.id,
      to = target.id,
      fromPort = source.key || 'out';
    const issue = connectionIssue(
      board.graph.nodes,
      ignoreId ? board.graph.edges.filter(e => e.id !== ignoreId) : board.graph.edges,
      from,
      to,
      fromPort
    );
    return issue ? { issue } : { pair: { from, to, fromPort } };
  }
  function connectPair(a, b, ignoreId) {
    return assessPair(a, b, ignoreId).pair;
  }
  function flashDuplicate(id) {
    const group = board.edgeViews.get(id)?.group;
    if (!group) return;
    board.effects.pulseEdge(id);
    board.flashed?.classList.remove('duplicate-wire');
    clearTimeout(board.flashTimer);
    group.classList.add('duplicate-wire');
    board.flashed = group;
    board.flashTimer = setTimeout(() => group.classList.remove('duplicate-wire'), 800);
  }
  function rejectWire(issue) {
    board.notify(issue.message);
    if (issue.edge) flashDuplicate(issue.edge);
  }
  function commitLink(pair, before) {
    const current = snapshot(board.graph);
    const from = board.graph.byId.get(pair.from),
      to = board.graph.byId.get(pair.to);
    const edge = { id: uid('link'), ...pair, tone: types[from.type].tone };
    return board.install(
      { ...current, edges: [...current.edges, edge] },
      types[from.type].title + ' → ' + types[to.type].title + ' 已连接',
      before || current
    );
  }
  function tapPort(p) {
    if (board.busy) return;
    if (board.replug) {
      const { origin, id } = board.replug,
        { pair, issue } = assessPair(origin, p, id);
      if (pair) board.edit.finish(pair, id);
      else if (issue) rejectWire(issue);
      return;
    }
    if (board.pending) {
      const { pair, issue } = assessPair(board.pending, p);
      if (pair) {
        board.pending = null;
        commitLink(pair);
      } else if (samePort(board.pending, p)) {
        board.pending = null;
        board.notify('已取消拉线');
      } else if (issue) rejectWire(issue);
    } else {
      board.pending = p;
      board.notify('已选端口，请点另一端兼容端口');
    }
    board.requestDraw();
  }
  function insertByButton() {
    if (board.busy) return;
    board.selectedEdge = board.plus.dataset.edge;
    board.selected = null;
    board.edit.act('split');
  }
  function segmentAt(id, point) {
    const spans = board.edgeViews.get(id).spans;
    if (spans.length === 1) return 0;
    let best = 0,
      min = Infinity;
    spans.forEach((s, i) => {
      const hit = nearestPoint(svg('path', { d: s.shape }), point);
      if (hit.distance < min) {
        min = hit.distance;
        best = i;
      }
    });
    return best;
  }
  function nearestPort(point, origin, threshold, ignoreId = null) {
    let best = null,
      min = threshold / board.view.k;
    const dir = origin.dir === 'out' ? 'in' : 'out';
    for (const n of board.graph.nodes) {
      for (const key of Object.keys(dir === 'out' ? n.outputs : n.inputs)) {
        const p = { id: n.id, dir, key };
        const gap = distance(port(n, dir, board.mobile, key), point);
        if (gap <= min && connectPair(origin, p, ignoreId)) {
          min = gap;
          best = p;
        }
      }
    }
    return best;
  }
  function previewWire(g, e, point, options) {
    const exact = document.elementFromPoint(e.clientX, e.clientY)?.closest('.port');
    let near = exact && board.canvas.contains(exact) ? endpoint(exact) : null;
    if (!near) {
      let min = (e.pointerType === 'touch' ? 17 : 12) / board.view.k;
      for (const n of board.graph.nodes)
        for (const dir of ['in', 'out']) {
          for (const key of Object.keys(dir === 'in' ? n.inputs : n.outputs)) {
            const gap = distance(port(n, dir, board.mobile, key), point);
            if (gap < min) {
              min = gap;
              near = { id: n.id, dir, key };
            }
          }
        }
    }
    const previous = g.issue,
      check = near ? assessPair(g.origin, near, g.replaceId) : null;
    g.issue = check?.issue;
    g.rejected = g.issue ? near : null;
    const magnet = options.mode === 'snap' && options.enabled.snap && options.snapKind === 'port';
    g.match = near
      ? check.pair
        ? near
        : null
      : nearestPort(
          point,
          g.origin,
          magnet ? options.radius : e.pointerType === 'touch' ? 20 : 9,
          g.replaceId
        );
    g.approach =
      options.handshake && !g.match && !g.issue ? nearestPort(point, g.origin, 105, g.replaceId) : null;
    if (g.issue?.edge && previous?.edge !== g.issue.edge) flashDuplicate(g.issue.edge);
    const hint = $('wire-feedback');
    hint.hidden = !g.issue && !g.match;
    if (!hint.hidden) {
      const target = board.graph.byId.get(g.match?.id);
      hint.textContent = g.issue?.message || '松开连接「' + (target.label || types[target.type].title) + '」';
      hint.classList.toggle('is-rejected', !!g.issue);
      const p = board.screenPoint(e);
      hint.style.left =
        clamp(p.x + 12, 4, Math.max(4, board.canvas.clientWidth - hint.offsetWidth - 4)) + 'px';
      hint.style.top = clamp(p.y - 42, 4, board.canvas.clientHeight - hint.offsetHeight - 4) + 'px';
    }
  }
  function nearestEdge(point) {
    let best = null,
      min = board.options.insertRadius / board.view.k;
    for (const [id, v] of board.edgeViews) {
      if (
        !v.drawn ||
        !overlaps(measurePath(v.body).bounds, point.x - min, point.y - min, point.x + min, point.y + min)
      )
        continue;
      const hit = nearestPoint(v.body, point);
      if (hit.distance < min) {
        min = hit.distance;
        best = id;
      }
    }
    return best;
  }
  function nearbyNode(n) {
    const nc = board.center(n);
    let best = null,
      min = board.options.nearRadius / board.view.k;
    for (const other of board.graph.nodes) {
      if (other.id === n.id) continue;
      const oc = board.center(other);
      const order = (board.mobile ? oc.y <= nc.y : oc.x <= nc.x) ? [other, n] : [n, other];
      const [from, to] = order;
      const gap = distance(port(from, 'out', board.mobile), port(to, 'in', board.mobile));
      if (gap < min && canConnect(board.graph.nodes, board.graph.edges, from.id, to.id)) {
        min = gap;
        best = { from: from.id, to: to.id };
      }
    }
    return best;
  }
  function dismissDrop() {
    board.drop = null;
    document.getElementById('drop-menu').hidden = true;
  }
  function offerDrop(origin, point) {
    const menu = document.getElementById('drop-menu'),
      select = document.getElementById('drop-type');
    select.replaceChildren();
    for (const [type, def] of Object.entries(types)) {
      if ((origin.dir === 'out' && type === 'message') || (origin.dir === 'in' && type === 'reply')) continue;
      select.add(new Option(def.title, type));
    }
    select.value = 'ask';
    board.drop = { origin, point };
    menu.hidden = false;
    const p = { x: point.x * board.view.k + board.view.x, y: point.y * board.view.k + board.view.y };
    menu.style.left = clamp(p.x, 6, board.canvas.clientWidth - menu.offsetWidth - 6) + 'px';
    menu.style.top = clamp(p.y + 12, 8, board.canvas.clientHeight - menu.offsetHeight - 55) + 'px';
    board.notify('可在松手位置创建并接入新节点');
  }
  function createAtDrop() {
    if (!board.drop || board.busy) return;
    const { origin, point } = board.drop,
      type = document.getElementById('drop-type').value;
    if (!board.graph.byId.has(origin.id)) {
      dismissDrop();
      return;
    }
    const before = snapshot(board.graph),
      next = structuredClone(before),
      id = uid(type),
      { w, h } = size(board.mobile);
    next.nodes.push({ id, type, x: point.x - w / 2, y: point.y - h / 2 });
    const [from, to] = origin.dir === 'out' ? [origin.id, id] : [id, origin.id];
    next.edges.push({
      id: uid('link'),
      from,
      to,
      fromPort: origin.dir === 'out' ? origin.key : 'out',
      tone: types[next.nodes.find(n => n.id === from).type].tone,
    });
    dismissDrop();
    board.selected = id;
    board.install(next, '已创建节点并连接，可撤销', before);
  }

  return {
    connectPair,
    commitLink,
    rejectWire,
    tapPort,
    previewWire,
    insertByButton,
    segmentAt,
    nearestEdge,
    nearbyNode,
    dismissDrop,
    offerDrop,
    createAtDrop,
  };
}
