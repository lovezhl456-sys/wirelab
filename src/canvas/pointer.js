import { types, snapshot, splitEdge } from '../workflow/graph.js';
import { measurePath, overlaps, distance, clamp, crosses, openInsertionSpace, endpoint } from './geometry.js';
import { $ } from '../shared/dom.js';

// 教程演示和真实鼠标、触屏共用同一套命中与提交逻辑。
export function createPointerHandlers(board) {
  function down(e, capture = () => board.canvas.setPointerCapture(e.pointerId)) {
    if (e.target.closest('.subflow-open,#subflow-shortcut')) return;
    if (board.pointers.size >= 2) return;
    if (
      !board.graph ||
      board.busy ||
      e.button > 1 ||
      e.target.closest('.tool-dock,.zoom-dock,.edit-tools,#drop-menu,.studio-widget')
    )
      return;
    board.connections.dismissDrop();
    if (board.layout) {
      board.layout = null;
      board.positions();
      board.requestDraw();
    }
    const pos = board.screenPoint(e);
    board.pointers.set(e.pointerId, pos);
    if (board.pointers.size === 2) {
      board.cancelGesture(false);
      const [a, b] = [...board.pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      board.gesture = {
        type: 'pinch',
        length: Math.max(1, distance(a, b)),
        k: board.view.k,
        anchor: board.world(mid),
      };
      capture();
      return;
    }
    if (e.target.closest('.wire-plus')) return;
    const pt = board.world(pos),
      p = e.target.closest('.port'),
      el = e.target.closest('.node'),
      edge = e.target.closest('.edge');
    const common = { pointer: e.pointerId, start: pos, moved: false };
    if (board.tool === 'play' && e.button === 0) {
      board.gesture = { ...common, type: 'play' };
      board.canvas.focus({ preventScroll: true });
      capture();
      e.preventDefault();
      board.playground.down(pt, board.graph.byId.get(el?.dataset.id));
      return;
    }
    const knob = e.target.closest('[data-knob]')?.dataset.knob;
    if (board.replug && !p) board.replug = null;
    if (board.tool === 'select' && knob != null && board.edit.edge) {
      const edge = board.edit.edge;
      if (knob === 'from' || knob === 'to') {
        const origin =
          knob === 'from' ? { id: edge.to, dir: 'in' } : { id: edge.from, dir: 'out', key: edge.fromPort };
        board.gesture = { ...common, type: 'wire', origin, point: pt, replaceId: edge.id, side: knob };
      } else {
        board.knot = Number(knob);
        board.gesture = { ...common, type: 'knot', edge, index: board.knot, before: snapshot(board.graph) };
      }
      board.canvas.focus({ preventScroll: true });
      capture();
      e.preventDefault();
      board.requestDraw();
      return;
    }
    board.knot = null;
    board.canvas.focus({ preventScroll: true });
    if (board.tool === 'select' && e.shiftKey && !e.altKey && (el || edge) && !p) {
      const oldNode = board.selected,
        oldEdge = board.selectedEdge;
      board.setTool('multi');
      if (oldNode) board.edit.multiNodes.add(oldNode);
      if (oldEdge) board.edit.multiEdges.add(oldEdge);
    }
    if (board.tool === 'cut' || (e.shiftKey && e.altKey)) {
      board.pending = null;
      board.gesture = { ...common, type: 'cut', points: [pt], cutIds: new Set() };
    } else if (board.tool === 'multi') {
      board.selected = board.selectedEdge = null;
      board.pending = null;
      board.gesture = {
        ...common,
        type: 'box',
        anchor: pt,
        point: pt,
        node: el?.dataset.id,
        edge: edge?.dataset.edge,
      };
    } else if (board.tool === 'pan' || e.button === 1) {
      board.gesture = { ...common, type: 'pan', view: { ...board.view } };
      board.canvas.classList.add('drag-pan');
    } else if (p) {
      board.gesture = {
        ...common,
        type: 'wire',
        origin: board.replug?.origin || endpoint(p),
        tapped: endpoint(p),
        replaceId: board.replug?.id,
        point: pt,
        match: null,
      };
    } else if (el) {
      board.pending = null;
      const n = board.graph.byId.get(el.dataset.id);
      board.selected = n.id;
      board.selectedEdge = null;
      board.gesture = {
        ...common,
        type: 'node',
        id: n.id,
        x: n.x,
        y: n.y,
        anchor: pt,
        free: !board.connectedNodes.has(n.id) && n.type !== 'message' && n.type !== 'reply',
      };
      board.positions();
    } else if (edge) {
      board.selectedEdge = edge.dataset.edge;
      board.selected = null;
      board.pending = null;
      board.positions();
      board.notify('已选中连线');
      board.gesture = { ...common, type: 'edge', id: edge.dataset.edge };
    } else {
      board.pending = null;
      board.selected = null;
      board.selectedEdge = null;
      board.positions();
      board.gesture = { ...common, type: 'pan', view: { ...board.view } };
    }
    capture();
    e.preventDefault();
    board.requestDraw();
  }
  function move(e) {
    const pos = board.screenPoint(e);
    if (board.pointers.has(e.pointerId)) board.pointers.set(e.pointerId, pos);
    const g = board.gesture;
    if (!g) {
      const n = e.target.closest('.node'),
        edge = e.target.closest('.edge'),
        plus = e.target.closest('.wire-plus');
      const nodeId = n?.dataset.id,
        edgeId = plus ? plus.dataset.edge : edge?.dataset.edge;
      if (nodeId !== board.hoverNode || edgeId !== board.hoverEdge) {
        board.hoverNode = nodeId;
        board.hoverEdge = edgeId;
        board.requestDraw();
      }
      return;
    }
    if (g.type === 'pinch') {
      if (board.pointers.size !== 2) return;
      const [a, b] = [...board.pointers.values()],
        k = clamp((g.k * distance(a, b)) / g.length, 0.22, 2.7);
      board.view = { x: (a.x + b.x) / 2 - g.anchor.x * k, y: (a.y + b.y) / 2 - g.anchor.y * k, k };
      board.transform();
      return;
    }
    if (g.pointer !== e.pointerId) return;
    g.moved = g.moved || distance(g.start, pos) > 3;
    if (!g.moved) return;
    if (['node', 'knot', 'wire', 'cut'].includes(g.type) && board.refund?.clock?.mode === 'paused') {
      board.refund.editLocked();
      board.cancelGesture();
      return;
    }
    const pt = board.world(pos),
      o = board.options;
    if (g.type === 'play') {
      const node =
        board.playground.mode === 'notes'
          ? document.elementFromPoint(e.clientX, e.clientY)?.closest('.node')
          : null;
      board.playground.move(pt, node?.getAttribute('data-id'));
    } else if (g.type === 'box') {
      g.point = pt;
      board.edit.box(g.anchor, pt);
      board.positions();
    } else if (g.type === 'pan') {
      board.view = { ...g.view, x: g.view.x + pos.x - g.start.x, y: g.view.y + pos.y - g.start.y };
      board.transform();
    } else if (g.type === 'node') {
      g.before ??= snapshot(board.graph);
      const n = board.graph.byId.get(g.id);
      n.x = g.x + pt.x - g.anchor.x;
      n.y = g.y + pt.y - g.anchor.y;
      if (g.free && o.mode === 'insert' && o.enabled.insert)
        g.candidate = board.connections.nearestEdge(board.center(n));
      if (o.mode === 'snap' && o.snapKind === 'node' && o.enabled.snap)
        g.near = board.connections.nearbyNode(n);
      board.positions();
    } else if (g.type === 'wire') {
      g.point = pt;
      board.connections.previewWire(g, e, pt, o);
    } else if (g.type === 'knot') {
      g.edge.points[g.index] = { ...pt };
    } else if (g.type === 'cut') {
      const last = g.points[g.points.length - 1];
      if (distance(last, pt) < 1) return;
      for (const [id, v] of board.edgeViews) {
        if (g.cutIds.has(id)) continue;
        const shape = measurePath(v.body);
        if (
          !overlaps(
            shape.bounds,
            Math.min(last.x, pt.x),
            Math.min(last.y, pt.y),
            Math.max(last.x, pt.x),
            Math.max(last.y, pt.y)
          )
        )
          continue;
        const points = shape.points;
        if (points.some((p, i) => i > 0 && crosses(last, pt, points[i - 1], p))) g.cutIds.add(id);
      }
      g.points.push(pt);
    }
    board.requestDraw();
  }
  function up(e) {
    const g = board.gesture;
    if (!g) {
      board.pointers.delete(e.pointerId);
      return;
    }
    if (g.type === 'pinch') {
      if (board.pointers.delete(e.pointerId)) board.gesture = null;
      return;
    }
    if (g.pointer !== e.pointerId) {
      board.pointers.delete(e.pointerId);
      return;
    }
    move(e);
    board.pointers.delete(e.pointerId);
    board.gesture = null;
    board.canvas.classList.remove('drag-pan');
    const previous = board.lastSubflowTap;
    board.lastSubflowTap = null;
    if (g.type === 'play') {
      board.playground.up(board.world(board.screenPoint(e)), g.moved);
    } else if (g.type === 'node' && !g.moved) {
      if (board.graph.byId.get(g.id)?.type === 'subflow' && board.tool === 'select') {
        // 画布会捕获指针，原生 dblclick 可能指向画布而非卡片。使用两次未移动的节点手势。
        const tap = { id: g.id, x: e.clientX, y: e.clientY, time: e.timeStamp, pointer: e.pointerType };
        if (
          previous?.id === tap.id &&
          previous.pointer === tap.pointer &&
          tap.time - previous.time <= 520 &&
          distance(previous, tap) < 12
        ) {
          board.lab?.enter(g.id);
          return;
        }
        board.lastSubflowTap = tap;
        if (!board.mobile) board.refund?.inspector.select(g.id);
      } else board.refund?.inspector.select(g.id);
    } else if (g.type === 'edge' && !g.moved) {
      board.edgeBreaks?.inspect(g.id);
      board.effects.pulseEdge(g.id);
    } else if (g.type === 'box') {
      if (!g.moved) {
        if (g.edge) board.effects.pulseEdge(g.edge);
        if (g.node) board.edit.toggle(board.edit.multiNodes, g.node);
        else if (g.edge) board.edit.toggle(board.edit.multiEdges, g.edge);
        else board.edit.clearMulti();
      }
    } else if (g.type === 'wire') {
      $('wire-feedback').hidden = true;
      if (g.moved && g.issue) {
        board.connections.rejectWire(g.issue);
        if (!g.replaceId) board.pending = g.origin;
      } else if (g.replaceId) {
        if (g.moved) {
          const under = document.elementFromPoint(e.clientX, e.clientY);
          const empty =
            under &&
            board.canvas.contains(under) &&
            !under.closest('.node,.tool-dock,.zoom-dock,.edit-tools,.edit-knob,.edge,.wire-plus,#drop-menu');
          if (!g.match && empty && board.options.arcEnabled && board.options.arcDrop) {
            const before = snapshot(board.graph),
              next = { ...before, edges: before.edges.filter(edge => edge.id !== g.replaceId) };
            board.install(next, '连线已断开，可撤销', before, false, null, {
              id: g.replaceId,
              d: board.draftPath(g),
              reverse: g.origin.dir === 'in',
            });
          } else
            board.edit.finish(board.connections.connectPair(g.origin, g.match, g.replaceId), g.replaceId);
        } else if (g.tapped) board.connections.tapPort(g.tapped);
        else board.edit.arm(board.edit.edge, g.side);
      } else if (!g.moved) board.connections.tapPort(g.origin);
      else {
        board.pending = null;
        const pair = board.connections.connectPair(g.origin, g.match);
        if (pair) board.connections.commitLink(pair);
        else {
          const under = document.elementFromPoint(e.clientX, e.clientY);
          if (
            under &&
            board.canvas.contains(under) &&
            !under.closest('.node,.edit-tools,.tool-dock,.zoom-dock')
          )
            board.connections.offerDrop(g.origin, g.point);
          else board.notify('未连接，松手位置没有兼容端口');
        }
      }
    } else if (g.type === 'node' && g.moved) {
      const next = snapshot(board.graph);
      if (
        g.candidate &&
        splitEdge(
          next,
          g.candidate,
          g.id,
          board.connections.segmentAt(g.candidate, board.center(board.graph.byId.get(g.id)))
        )
      ) {
        const oldEdge = board.graph.edges.find(e => e.id === g.candidate);
        openInsertionSpace(next, oldEdge, g.id, board.mobile);
        board.install(next, '节点已插入，原连接已拆为两段', g.before, false, snapshot(board.graph));
      } else if (g.near) board.connections.commitLink(g.near, g.before);
      else {
        board.remember(g.before);
        board.notify('已移动「' + types[board.graph.byId.get(g.id).type].title + '」');
      }
    } else if (g.type === 'knot' && g.moved) {
      board.remember(g.before);
      board.notify('已移动转向点');
    } else if (g.type === 'cut') {
      if (g.cutIds.size) {
        const before = snapshot(board.graph),
          edges = before.edges.filter(e => !g.cutIds.has(e.id));
        board.install({ ...before, edges }, '已剪断 ' + g.cutIds.size + ' 条连线', before, false, null, true);
      } else board.notify('剪线未经过任何连接');
    }
    board.positions();
    board.requestDraw();
  }
  function cancelPointer(e) {
    board.pointers.delete(e.pointerId);
    board.cancelGesture();
  }
  function keydown(e) {
    if (e.target.closest('.subflow-open,#subflow-shortcut')) return;
    const sub = e.target.closest('.node[data-type=subflow]');
    if (board.tool === 'select' && e.key === 'Enter' && sub && !e.target.closest('.port,.studio-widget')) {
      e.preventDefault();
      if (!e.repeat) board.lab?.enter(sub.dataset.id);
      return;
    }
    if (e.target.closest('input,select,textarea,.studio-widget')) return;
    if (board.tool === 'play') {
      if (e.key === 'Escape') {
        e.preventDefault();
        board.setTool('select');
        board.notify('已返回编辑');
      } else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.node,.node-content')) {
        e.preventDefault();
        board.playground.keyboard(board.graph.byId.get(e.target.closest('.node').dataset.id));
      }
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === 'a' &&
      !e.target.closest('input,select,textarea')
    ) {
      e.preventDefault();
      board.setTool('multi');
      board.selected = board.selectedEdge = null;
      for (const n of board.graph.nodes) board.edit.multiNodes.add(n.id);
      for (const edge of board.graph.edges) board.edit.multiEdges.add(edge.id);
      board.positions();
      board.requestDraw();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !board.gesture && !board.replug) {
      if (board.tool !== 'multi' && e.target.matches('.node,.node-content,.edge')) {
        board.selected = e.target.closest('.node')?.dataset.id;
        board.selectedEdge = e.target.closest('.edge')?.dataset.edge;
        board.knot = null;
      }
      e.preventDefault();
      board.edit.act('delete');
      return;
    }
    if (e.key === 'Enter' && e.target.matches('.edge,.node')) {
      board.selected = e.target.closest('.node')?.dataset.id;
      board.selectedEdge = e.target.closest('.edge')?.dataset.edge;
      board.knot = null;
      if (board.selectedEdge) {
        board.effects.pulseEdge(board.selectedEdge);
        board.edgeBreaks?.inspect(board.selectedEdge);
      } else board.refund?.inspector.select(board.selected);
      board.positions();
      board.requestDraw();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (board.gesture || board.replug || board.pending || board.drop) board.cancelGesture();
      else board.edit.clear();
      board.notify('已取消当前操作');
      return;
    }
    const el = e.target.closest('.node');
    if (!el || e.target.closest('.port') || board.busy) return;
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (delta) {
      e.preventDefault();
      if (board.refund?.editLocked()) return;
      const before = snapshot(board.graph),
        n = board.graph.byId.get(el.dataset.id),
        step = e.shiftKey ? 20 : 6;
      n.x += step * delta[0];
      n.y += step * delta[1];
      board.selected = n.id;
      board.remember(before);
      board.positions();
      board.requestDraw();
    }
  }

  return { down, move, up, cancelPointer, keydown };
}
