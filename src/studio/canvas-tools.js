import { outputSlots } from '../workflow/node-types.js';
import { portName } from '../history/archive.js';
import { clamp, nearestPoint, measurePath, overlaps, port, size, svg } from '../canvas/geometry.js';
import { snapshot, types, uid, packSelection } from '../workflow/graph.js';
import { $, el } from '../shared/dom.js';
import { toolControl, action, message, save, saved, select, slider } from './controls.js';

const label = n => n.label || types[n.type]?.title || n.id;
const list = nodes => [...nodes].map(n => [n.id, label(n)]);
function signature(graph) {
  return JSON.stringify([
    graph.nodes.map(n => n.id).sort(),
    graph.edges.map(e => [e.from, e.fromPort, e.to]).sort(),
  ]);
}
export class CanvasTools {
  constructor(studio) {
    this.s = studio;
    this.b = studio.b;
    this.h = studio.h;
    this.radius = 82;
    this.templates = saved(
      this.b,
      'subflows',
      [],
      t =>
        t &&
        typeof t.name === 'string' &&
        typeof t.key === 'string' &&
        Array.isArray(t.child?.nodes) &&
        Array.isArray(t.child?.edges)
    );
    this.marks = saved(
      this.b,
      'marks',
      [],
      m =>
        m &&
        typeof m.key === 'string' &&
        typeof m.name === 'string' &&
        (m.key.startsWith('history/')
          ? typeof m.scope === 'string' &&
            Array.isArray(m.view) &&
            m.view.length === 4 &&
            m.view.every(Number.isFinite) &&
            m.view[2] > 0 &&
            m.view[3] > 0
          : Array.isArray(m.scope) &&
            m.view &&
            [m.view.x, m.view.y, m.view.k].every(Number.isFinite) &&
            m.view.k > 0)
    );
    this.watchLens(this.b.canvas);
    this.watchLens($('archive-svg').parentElement);
  }
  watchLens(host) {
    const move = e => {
      if (!this.lens || this.lens.parentNode !== host) return;
      const box = host.getBoundingClientRect();
      this.pointer = { x: e.clientX - box.left, y: e.clientY - box.top };
      this.requestLens();
    };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerdown', move);
    for (const event of ['pointerdown', 'pointermove', 'pointerup'])
      host.addEventListener(
        event,
        e => {
          if (
            e.pointerType !== 'touch' ||
            !this.lens ||
            this.lens.parentNode !== host ||
            e.target.closest('button,input,select,.tool-dock,.zoom-dock')
          )
            return;
          move(e);
          e.stopImmediatePropagation();
          e.preventDefault();
        },
        true
      );
    host.addEventListener(
      'wheel',
      e => {
        if (!this.lens || this.lens.parentNode !== host) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        this.radius = clamp(this.radius + (e.deltaY < 0 ? 8 : -8), 48, 150);
        const range = $('studio-controls').querySelector('input[type=range]');
        if (range instanceof HTMLInputElement) range.value = String(this.radius);
        this.paintLens();
      },
      { capture: true, passive: false }
    );
  }
  clean() {
    this.stopFly();
    cancelAnimationFrame(this.lensFrame);
    this.lensFrame = 0;
    this.lens?.remove();
    this.lens = null;
    this.pointer = null;
    this.widget?.remove();
    this.widget = null;
    for (const v of this.b.edgeViews.values()) v.group.classList.remove('threshold-preview');
  }
  routes(c) {
    const names = [
      ['soft', '软线'],
      ['right', '直角避障'],
      ['metro', '地铁斜线'],
    ];
    const change = mode => {
      this.b.options.routing = mode;
      this.b.adjusted();
      for (const x of c.children) x.setAttribute('aria-pressed', String(x.dataset.mode === mode));
    };
    for (const [id, title] of names) {
      const btn = action(title, () => change(id));
      btn.dataset.mode = id;
      c.append(btn);
    }
    change(this.b.options.routing || 'right');
  }
  lensTool(c) {
    const history = this.h.opened,
      host = history ? $('archive-svg').parentElement : this.b.canvas;
    this.lens = svg('svg', { class: 'studio-lens', 'aria-hidden': true });
    host.append(this.lens);
    const box = host.getBoundingClientRect();
    this.pointer = { x: box.width / 2, y: box.height / 2 };
    const mode = toolControl(
      'lens',
      select(
        '透镜模式',
        [
          ['edge', '连线标签'],
          ['fish', '鱼眼放大'],
        ],
        this.lensMode || 'edge',
        v => {
          this.lensMode = v;
          this.paintLens();
        }
      )
    );
    const radius = toolControl(
      'radius',
      slider('透镜半径', 48, 150, this.radius, v => {
        this.radius = v;
        this.paintLens();
      })
    );
    const locate = () => {
      const els = history ? this.h.canvas.nodeEls : this.b.nodeViews;
      if (!els?.size) return;
      this.lensIndex = ((this.lensIndex ?? -1) + 1) % els.size;
      const r = [...els.values()][this.lensIndex].getBoundingClientRect(),
        bounds = host.getBoundingClientRect();
      this.pointer = { x: r.x + r.width / 2 - bounds.x, y: r.y + r.height / 2 - bounds.y };
      this.paintLens();
    };
    c.append(mode, radius, toolControl('locate', action('定位节点', locate)));
    this.paintLens();
  }
  requestLens() {
    if (this.lens && !this.lensFrame)
      this.lensFrame = requestAnimationFrame(() => {
        this.lensFrame = 0;
        this.paintLens();
      });
  }
  paintLens() {
    if (!this.lens?.isConnected || !this.pointer) return;
    const history = this.h.opened,
      b = this.b,
      chart = history ? this.h.canvas : null;
    const rect = this.lens.getBoundingClientRect(),
      m = (history ? chart.el : b.wireWorld).getScreenCTM();
    if (!rect.width || !rect.height || !m?.a) return;
    const x = clamp(this.pointer.x, 0, rect.width),
      y = clamp(this.pointer.y, 0, rect.height),
      radius = this.radius;
    const center = { x: (rect.x + x - m.e) / m.a, y: (rect.y + y - m.f) / m.d },
      worldRadius = radius / m.a,
      fish = this.lensMode === 'fish';
    const screen = p => {
      const dx = (p.x - center.x) * m.a,
        dy = (p.y - center.y) * m.d;
      const factor = fish ? 1 + 0.95 * Math.max(0, 1 - Math.hypot(dx, dy) / radius) : 1;
      return { x: x + dx * factor, y: y + dy * factor };
    };
    const attrs = { cx: x, cy: y, r: radius },
      clip = svg('clipPath', { id: 'studio-lens-clip' });
    clip.append(svg('circle', attrs));
    const content = svg('g', { 'clip-path': 'url(#studio-lens-clip)' });
    const text = (str, pos, more = {}) => {
      const t = svg('text', { ...pos, ...more });
      t.textContent = str;
      content.append(t);
    };
    const views = history ? chart.paths || [] : b.edgeViews.values();
    let tags = 0;
    for (const view of views) {
      const path = view.path || view.body,
        edge = view.edge,
        shape = measurePath(path);
      if (
        !overlaps(
          shape.bounds,
          center.x - worldRadius,
          center.y - worldRadius,
          center.x + worldRadius,
          center.y + worldRadius
        )
      )
        continue;
      const near = nearestPoint(path, center);
      if (near.distance > worldRadius) continue;
      const kind = view.kind || 'common',
        points = shape.points.map(p => {
          const q = screen(p);
          return q.x + ',' + q.y;
        });
      content.append(svg('polyline', { points: points.join(' '), class: 'lens-line ' + kind }));
      if (tags++ >= 4) continue;
      const source = (history ? chart.nodes : b.graph.byId).get(edge.from);
      const side =
        kind === 'a'
          ? 'A'
          : kind === 'b'
            ? 'B'
            : kind === 'unused'
              ? '未走'
              : history && this.h.right
                ? 'A/B'
                : '';
      const pos = screen(near.point),
        parts = [side, portName(source, edge.fromPort)];
      if (history && kind !== 'unused') {
        const which = kind === 'b' ? 'b' : 'a',
          step = this.h.replay.lastStep(this.h.scope, edge.from, which);
        if (step && edge.from === 'evidence') parts.push(step.input?.evidenceDeclared ? '有凭证' : '缺凭证');
        if (step && edge.from === 'risk')
          parts.push(
            (step.input?.amount ?? '?') +
              ' / ' +
              ((which === 'b' ? this.h.right : this.h.left)?.threshold ?? '?')
          );
      }
      text(parts.filter(Boolean).join(' · '), {
        x: clamp(pos.x + 3, x - radius + 7, x + radius - 44),
        y: clamp(pos.y + (tags % 2 ? 12 : -5), y - radius + 14, y + radius - 4),
      });
    }
    if (fish) {
      const dot = (p, cls, r) => {
        if (Math.hypot(p.x - center.x, p.y - center.y) > worldRadius) return;
        const q = screen(p);
        content.append(svg('circle', { cx: q.x, cy: q.y, r, class: cls }));
        return q;
      };
      const mobile = !history && b.mobile,
        { w, h } = size(mobile);
      for (const n of history ? chart.nodes?.values() || [] : b.graph.nodes) {
        const p = history ? n : b.displayed(n);
        if (
          !overlaps(
            { x: p.x, y: p.y, width: w, height: h },
            center.x - worldRadius,
            center.y - worldRadius,
            center.x + worldRadius,
            center.y + worldRadius
          )
        )
          continue;
        if (n.type !== 'message') dot(port(p, 'in', mobile), 'lens-port', 3.5);
        if (n.type !== 'reply')
          for (const key of Object.keys(outputSlots(n))) dot(port(p, 'out', mobile, key), 'lens-port', 3.5);
        const q = dot({ x: p.x + w / 2, y: p.y + h / 2 }, 'lens-dot', 8);
        if (q) text(label(n), q, { 'text-anchor': 'middle' });
      }
    }
    this.lens.replaceChildren(clip, svg('circle', { ...attrs, class: 'lens-glass' }), content);
  }
  knob(c) {
    const b = this.b,
      n =
        b.graph.nodes.find(n => n.config?.refundTask === 'risk') ||
        b.graph.nodes.find(n => n.type === 'condition' && n.config?.refundTask !== 'evidence');
    if (!n) {
      c.append(
        el('span', '此画布没有金额条件节点。'),
        action('载入退款流程', async () => {
          await b.refund.load();
          this.s.render();
        })
      );
      return;
    }
    const widget = (this.widget = el('div', null, 'studio-widget dial-widget')),
      knob = el('button', null, 'dial');
    const amount = el('input'),
      out = el('output'),
      valueOnNode = el('output');
    Object.assign(amount, {
      type: 'number',
      min: '.01',
      step: '.01',
      value: b.refund.route.record?.amount ?? 180,
    });
    toolControl('amount', amount).setAttribute('aria-label', '预览申请金额');
    b.nodeViews.get(n.id).append(widget);
    widget.append(knob, valueOnNode);
    const original = () => Number(n.config?.limit ?? 100),
      max = Math.max(500, original());
    const range = toolControl('limit', slider('核验阈值', 0, max, original(), preview));
    knob.type = 'button';
    knob.setAttribute('role', 'slider');
    knob.setAttribute('aria-label', '退款核验阈值旋钮');
    knob.setAttribute('aria-valuemin', String(0));
    knob.setAttribute('aria-valuemax', String(max));
    const routes = b.graph.edges.filter(e => e.from === n.id);
    function preview(value) {
      range.value = value;
      valueOnNode.textContent = value + ' 元';
      knob.setAttribute('aria-valuenow', value);
      knob.style.setProperty('--angle', -135 + (270 * value) / max + 'deg');
      const valid = amount.value !== '' && amount.validity.valid,
        pass = amount.valueAsNumber >= value;
      const branch = n.config?.refundTask === 'risk' ? (pass ? '核对凭证' : '直接通过') : pass ? '是' : '否';
      out.textContent = valid ? amount.value + ' 元 → ' + branch : '请填写大于零且最多两位小数的金额';
      for (const e of routes)
        b.edgeViews
          .get(e.id)
          ?.group.classList.toggle('threshold-preview', valid && e.fromPort === (pass ? 'out' : 'else'));
    }
    function commit() {
      const value = Number(range.value);
      if (value === original()) return;
      if (b.refund.controller || b.lab.controller) {
        preview(original());
        message('运行中阈值已锁定');
        return;
      }
      b.remember(snapshot(b.graph));
      n.config = { ...n.config, limit: value };
      const field = $('lab-fields').querySelector('[data-field=limit]');
      if (field instanceof HTMLInputElement && b.lab.node === n) field.value = String(value);
      message('已保存，新请求使用 ' + value + ' 元阈值');
    }
    let drag;
    knob.onpointerdown = e => {
      if (drag || e.button !== 0) return;
      e.preventDefault();
      knob.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, value: Number(range.value) };
    };
    knob.onpointermove = e => {
      if (drag?.id === e.pointerId)
        preview(clamp(Math.round(drag.value + 2 * (drag.y - e.clientY + e.clientX - drag.x)), 0, max));
    };
    knob.onpointercancel = e => {
      if (drag?.id === e.pointerId) {
        preview(drag.value);
        drag = null;
      }
    };
    knob.onpointerup = e => {
      if (drag?.id === e.pointerId) {
        drag = null;
        commit();
      }
    };
    knob.onkeydown = e => {
      const current = Number(range.value),
        values = {
          ArrowRight: current + 1,
          ArrowUp: current + 1,
          ArrowLeft: current - 1,
          ArrowDown: current - 1,
          Home: 0,
          End: max,
        };
      if (!Object.hasOwn(values, e.key)) return;
      e.preventDefault();
      preview(clamp(values[e.key], 0, max));
      commit();
    };
    range.onchange = commit;
    amount.oninput = () => preview(Number(range.value));
    c.append(el('label', '申请金额'), amount, el('label', '阈值'), range, out);
    preview(original());
  }
  grouping(c) {
    const b = this.b;
    const name = el('input');
    Object.assign(name, { value: '核验退款', maxLength: 24 });
    toolControl('group', name).setAttribute('aria-label', '子图名称');
    const menu = select(
      '已保存的子图',
      this.templates.map(t => [t.key, t.name]),
      null,
      () => {}
    );
    const pack = async () => {
      const before = snapshot(b.graph),
        { node, graph } = packSelection(before, b.edit.multiNodes, name.value);
      if (!(await b.install(graph, '已封装，可撤销', before))) {
        message($('status').textContent);
        return;
      }
      this.templates.push(
        structuredClone({ key: node.id, name: node.label, config: node.config, child: node.child })
      );
      save(this.b, 'subflows', this.templates);
      b.setTool('select');
      b.selected = node.id;
      b.positions();
      await this.s.render();
      message('已封装 ' + node.child.nodes.length + ' 个节点，原有外部连线已接回。');
    };
    const chooseExample = () => {
      const ids = b.refund.visible
        ? ['policy', 'items', 'barrier']
        : b.graph.edges
            .map(e => [e.from, e.to])
            .find(pair => pair.every(id => !['message', 'reply'].includes(b.graph.byId.get(id).type)));
      if (!ids?.every(id => b.graph.byId.has(id))) throw Error('请选择画布上的两个内部节点。');
      b.setTool('multi');
      for (const id of ids) b.edit.multiNodes.add(id);
      b.positions();
      b.requestDraw();
      message('已选 ' + ids.length + ' 个节点');
    };
    c.append(
      action('框选节点', () => {
        b.setTool('multi');
        message('拖出选框，或逐个点选节点。');
      }),
      toolControl('pick', action('选中示例', chooseExample)),
      name,
      toolControl('pack', action('封装选中节点', pack))
    );
    if (this.templates.length)
      c.append(
        menu,
        toolControl(
          'copy',
          action('添加副本', async () => {
            const before = snapshot(b.graph),
              template = structuredClone(this.templates.find(t => t.key === menu.value));
            const point = b.world({ x: b.canvas.clientWidth * 0.5, y: b.canvas.clientHeight * 0.55 });
            const copy = {
              id: uid('subflow'),
              type: 'subflow',
              label: template.name,
              config: template.config,
              child: template.child,
              ...point,
            };
            await b.install({ ...before, nodes: [...before.nodes, copy] }, '已添加可接线的子图副本', before);
          })
        )
      );
    c.append(
      action('进入选中子图', async () => {
        const n = b.graph.byId.get(b.selected);
        if (n?.type !== 'subflow') throw Error('请先点选一个子流程节点。');
        b.lab.focus = n.id;
        b.lab.syncSelection();
        await b.lab.enter();
        this.s.render();
      })
    );
  }
  stopFly() {
    cancelAnimationFrame(this.flight);
    this.flight = 0;
  }
  fly(id) {
    this.stopFly();
    const h = this.h,
      b = this.b,
      history = h.opened,
      n = history ? h.canvas.nodes?.get(id) : b.graph.byId.get(id);
    if (!n) return;
    const box = history ? $('archive-svg') : b.canvas,
      w = box.clientWidth,
      height = box.clientHeight;
    let from, to, apply;
    if (history) {
      if (!h.canvas.view) return;
      from = [...h.canvas.view];
      to = h.canvas.focusView(id);
      apply = v => h.canvas.setView(v);
    } else {
      const p = b.center(n),
        k = Math.max(1, b.view.k);
      from = [b.view.x, b.view.y, b.view.k];
      to = [w / 2 - p.x * k, height / 2 - p.y * k, k];
      apply = ([x, y, k]) => {
        b.view = { x, y, k };
        b.transform();
      };
    }
    const start = performance.now(),
      duration = b.reducedMotion.matches ? 0 : 520;
    const tick = t => {
      const f = duration ? clamp((t - start) / duration, 0, 1) : 1;
      apply(from.map((v, i) => v + (to[i] - v) * (f * f * (3 - 2 * f))));
      if (f < 1) this.flight = requestAnimationFrame(tick);
    };
    this.flight = requestAnimationFrame(tick);
  }
  flightControls(c) {
    const h = this.h,
      b = this.b,
      nodes = h.opened ? h.canvas.nodes?.values() : b.graph.nodes;
    if (!nodes) return;
    const opts = list(nodes),
      picker = toolControl(
        'camera',
        select('镜头目标节点', opts, null, id => this.fly(id))
      );
    c.append(
      picker,
      action('飞到节点', () => this.fly(picker.value))
    );
    if (h.opened) {
      const step = delta => {
        h.replay.stop();
        h.replay.move((h.replay.cursor ?? (delta > 0 ? -1 : 1)) + delta);
      };
      c.append(
        toolControl(
          'downstream',
          action('下一步', () => step(1))
        ),
        action('上一步', () => step(-1))
      );
      if (h.diff?.node) c.append(action('飞到首个分歧', () => $('archive-locate').click()));
    } else
      c.append(
        toolControl(
          'downstream',
          action('下一步', () => {
            if (!opts.length) return;
            picker.value = b.graph.edges.find(e => e.from === picker.value)?.to || opts[0][0];
            this.fly(picker.value);
          })
        )
      );
    c.append(
      toolControl(
        'fit',
        action('全图', () => {
          this.stopFly();
          (h.opened ? h.canvas : b).fit();
        })
      )
    );
  }
  bookmarks(c) {
    const b = this.b,
      h = this.h,
      history = h.opened,
      root = b.lab.parents[0]?.graph || b.graph;
    const key = history ? 'history/' + h.left?.id + '/' + (h.right?.id || '') : 'edit/' + signature(root);
    const name = el('input');
    name.placeholder = '镜头名称';
    name.maxLength = 28;
    toolControl('bookmark', name).setAttribute('aria-label', '书签名称');
    const relevant = this.marks.filter(m => m.key === key);
    const persist = () => {
      save(this.b, 'marks', this.marks);
      this.s.render();
    };
    c.append(
      name,
      toolControl(
        'save',
        action('保存视图', () => {
          if (history && !h.canvas.view) throw Error('请先选择一条历史记录。');
          this.marks.push({
            id: uid('view'),
            key,
            name: name.value.trim() || '镜头 ' + (relevant.length + 1),
            scope: history ? h.scope : b.lab.parents.map(p => p.id),
            cursor: history ? h.replay.cursor : null,
            view: history ? [...h.canvas.view] : { ...b.view },
            selected: history ? h.replay.pair?.node : b.selected,
            route: b.options.routing,
          });
          persist();
        })
      )
    );
    relevant.forEach((m, i) => {
      const restore = async () => {
        if (history) {
          h.replay.stop();
          if (m.cursor !== null) h.replay.move(m.cursor);
          else h.replay.cursor = null;
          h.scope = m.scope;
          h.draw(true);
          h.canvas.setView(m.view);
          if (m.selected) h.inspect(m.selected);
        } else {
          if (!(await b.lab.toRoot())) throw Error('画布正在更新，请稍后召回书签。');
          for (const id of m.scope) {
            if (!b.graph.byId.has(id)) throw Error('书签中的子图已被移除。');
            b.selected = id;
            b.lab.syncSelection();
            await b.lab.enter();
          }
          b.options.routing = m.route;
          b.selected = m.selected;
          b.view = { ...m.view };
          b.positions();
          b.transform();
        }
        message('已回到「' + m.name + '」');
      };
      const tag = el('span', null, 'studio-pair');
      const restoreBtn = action(i + 1 + ' · ' + m.name, restore);
      restoreBtn.dataset.bookmark = i + 1;
      tag.append(
        restoreBtn,
        action(
          '×',
          () => {
            this.marks = this.marks.filter(other => other.id !== m.id);
            persist();
          },
          { ariaLabel: '移除书签 ' + m.name }
        )
      );
      c.append(tag);
    });
  }
}
