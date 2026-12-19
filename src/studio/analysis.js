import { flowMap } from './flow-map.js';
import { $, el } from '../shared/dom.js';
import { toolControl, action, dataTable, select, slider } from './controls.js';
import { toggleRunPick } from '../history/comparison.js';
import { outcome, subject, when } from '../history/archive.js';
const option = r => [r.id, subject(r) + ' · ' + when(r)];
export class HistoryTools {
  constructor(studio) {
    this.s = studio;
    this.h = studio.h;
    this.b = studio.b;
  }
  async analysis(c, body, mode, ticket) {
    c.append(
      toolControl(
        'examples',
        action(mode === 'matrix' ? '运行 2 × 2 示例' : '生成两条退款记录', () => this.s.runExamples(mode), {
          disabled: !!this.s.exampleJob || !!this.b.refund.controller,
        })
      )
    );
    const runs = await this.h.store.list(true);
    if (ticket !== this.s.revision) return;
    if (!runs.length) {
      body.append(el('p', '还没有退款记录。先运行示例，或从左侧发送一条客户消息。'));
      return;
    }
    if (mode === 'matrix') this.matrix(runs, c, body);
    else if (mode === 'timeline') await this.timeline(runs, c, body, ticket);
    else this.sankey(runs, body);
  }
  matrix(runs, c, body) {
    const groups = new Map(),
      versions = new Set();
    for (const r of runs) {
      const q = r.requestText || '旧记录 · 客户原话未知',
        v = r.threshold == null ? '阈值未记录' : '阈值 ' + r.threshold + ' 元';
      versions.add(v);
      if (!groups.has(q)) groups.set(q, new Map());
      const row = groups.get(q);
      if (!row.has(v)) row.set(v, []);
      row.get(v).push(r);
    }
    const rows = [...groups],
      columns = [...versions],
      picked = [],
      shownByCell = new Map();
    const compare = toolControl(
      'compare',
      action(
        '对比所选两次',
        () => {
          this.s.close();
          return this.h.compare(picked, true);
        },
        { disabled: true }
      )
    );
    c.append(compare);
    let rowStart = 0,
      columnStart = 0;
    const rowCount = 12,
      columnCount = 6;
    function pages(title, total, size, setStart) {
      if (total <= size) return;
      const options = [];
      for (let i = 0; i < total; i += size)
        options.push([i, title + ' ' + (i + 1) + '–' + Math.min(total, i + size) + ' / ' + total]);
      c.append(
        select(title + '范围', options, 0, start => {
          setStart(Number(start));
          draw();
        })
      );
    }
    pages('客户原话', rows.length, rowCount, start => {
      rowStart = start;
    });
    pages('阈值', columns.length, columnCount, start => {
      columnStart = start;
    });
    function sync() {
      for (const button of body.querySelectorAll('[data-record]')) {
        const i = picked.indexOf(button.dataset.record);
        button.setAttribute('aria-pressed', String(i >= 0));
        button.dataset.side = ['A', 'B'][i] || '';
      }
      compare.disabled = picked.length !== 2;
      compare.textContent = '对比所选两次（' + picked.length + '/2）';
    }
    function fillCell(cell, candidates, row, column) {
      if (!candidates) {
        cell.textContent = '—';
        return;
      }
      let shown = shownByCell.get(candidates) || candidates[0];
      const button = toolControl(
        'cell.' + row + '.' + column,
        action('', () => {
          toggleRunPick(picked, shown.id);
          sync();
        })
      );
      const tip = el('small');
      const update = () => {
        button.dataset.record = shown.id;
        button.textContent = outcome(shown);
        tip.textContent = shown.reply || when(shown);
      };
      cell.append(button, tip);
      update();
      if (candidates.length > 1)
        cell.append(
          select('此格的历史运行', candidates.map(option), shown.id, id => {
            const i = picked.indexOf(shown.id);
            if (i >= 0) picked.splice(i, 1);
            shown = candidates.find(r => r.id === id);
            shownByCell.set(candidates, shown);
            update();
            sync();
          })
        );
    }
    function draw() {
      const visible = columns.slice(columnStart, columnStart + columnCount),
        table = dataTable(['客户原话', ...visible]);
      for (const [index, [text, cells]] of rows.slice(rowStart, rowStart + rowCount).entries()) {
        const tr = table.tBodies[0].insertRow(),
          header = el('th', text);
        header.scope = 'row';
        tr.append(header);
        visible.forEach((key, column) =>
          fillCell(tr.insertCell(), cells.get(key), rowStart + index, columnStart + column)
        );
      }
      body.replaceChildren(table);
      sync();
    }
    draw();
  }
  async timeline(runs, c, body, ticket) {
    const h = this.h,
      available = runs.filter(r => r.timed);
    if (!available.length) {
      body.append(el('p', '这些旧记录没有节点起止时间。新运行会保存每步的实测区间。'));
      return;
    }
    const preferred = h.opened ? h.left?.id : this.timeRun;
    const id = available.find(r => r.id === preferred)?.id || available[0].id;
    if (this.timeRun !== id) this.time = null;
    this.timeRun = id;
    const r = h.opened && h.left?.id === id ? h.left : await h.store.get(id);
    if (ticket !== this.s.revision || !r) return;
    c.append(
      select('时间轴运行', available.map(option), id, async next => {
        this.timeRun = next;
        this.time = null;
        if (h.opened && next !== h.left?.id) await h.open(next, false);
        await this.s.render();
      })
    );
    const steps = r.timeline.filter(s => Number.isFinite(s.begin) && Number.isFinite(s.end)),
      total = Math.max(1, ...steps.map(s => s.end));
    const out = el('output'),
      lines = el('div', null, 'time-lines'),
      graph = el('div', null, 'time-active');
    const range = slider('时间游标', 0, total, Math.min(this.time ?? 0, total), v => display(v, true));
    c.append(
      range,
      out,
      toolControl(
        'replay',
        action('回放此刻', async () => {
          const at = Number(range.value);
          this.s.close();
          await h.open(r.id, false);
          h.replay.seekTime(at);
          const active = steps.find(s => s.begin <= at && at < s.end);
          if (active) {
            h.scope = active.scope;
            h.draw(true);
            h.canvas.focus(active.node);
          }
        })
      )
    );
    for (const s of steps) {
      const n = r.scopes[s.scope]?.nodes.find(n => n.id === s.node);
      const row = action('', () => {
        range.value = String(Math.round((s.begin + s.end) / 2));
        display(Number(range.value), true);
      });
      row.className = 'time-line';
      row.dataset.node = s.node;
      const caption = (n?.label || s.node) + (s.round ? ' · ' + s.round : '');
      row.append(el('span', caption));
      const track = el('i'),
        bar = el('b');
      bar.style.left = (s.begin / total) * 100 + '%';
      bar.style.width = Math.max(0.6, ((s.end - s.begin) / total) * 100) + '%';
      track.append(bar);
      row.append(track, el('small', s.end - s.begin + ' ms'));
      lines.append(row);
    }
    const display = (v, scrub = false) => {
      this.time = v;
      out.textContent = (v / 1000).toFixed(2) + ' / ' + (total / 1000).toFixed(2) + ' 秒';
      const active = [],
        live = [];
      steps.forEach((s, i) => {
        const on = s.begin <= v && v <= s.end;
        lines.children[i].classList.toggle('active', on);
        if (on) {
          live.push(s);
          active.push(lines.children[i].firstChild.textContent);
        }
      });
      if (h.opened && h.left?.id === r.id) {
        if (scrub) h.replay.seekTime(v);
        const scope = live.at(-1)?.scope || '[]';
        if (h.scope !== scope) {
          h.replay.stop();
          h.scope = scope;
          h.draw(true);
        }
        if (scrub) h.canvas.reveal(live.filter(s => s.scope === scope).map(s => s.node));
        for (const node of h.canvas.nodeEls.values())
          node.classList.toggle(
            'time-current',
            live.some(s => s.scope === scope && s.node === node.dataset.node)
          );
      } else if (!h.opened) {
        for (const [id, node] of this.b.nodeViews)
          node.classList.toggle(
            'time-current',
            live.some(s => s.scope === '[]' && s.node === id)
          );
      }
      lines.style.setProperty('--cursor', (v / total) * 100 + '%');
      graph.textContent = active.length ? '正在执行 · ' + active.join('、') : '此刻没有节点在执行';
    };
    body.append(graph, lines, el('small', '节点区间取自本次本地模拟，包含手动暂停的等待时间。'));
    display(Number(range.value));
  }
  sankey(runs, body) {
    const results = el('div', null, 'flow-results'),
      choices = el('div', null, 'studio-buttons'),
      view = el('div');
    const byId = new Map(runs.map(r => [r.id, r])),
      groups = Map.groupBy(runs, outcome);
    const filter = (name, ids) => {
      results.replaceChildren(el('strong', name + ' · ' + ids.length + ' 笔'));
      $('studio-status').textContent = name + ' · ' + ids.length + ' 笔';
      let offset = 0;
      const more = action('显示更多', append);
      const sorted = ids.map(id => byId.get(id)).sort((a, b) => b.started - a.started);
      function append() {
        more.remove();
        const batch = sorted.slice(offset, offset + 40);
        offset += batch.length;
        for (const r of batch) results.append(action(option(r)[1], () => openRun(r.id)));
        if (offset < ids.length) results.append(more);
      }
      const openRun = id => {
        this.s.close();
        return this.h.open(id);
      };
      append();
    };
    for (const [name, rows] of groups) {
      const choice = action(name + ' · ' + rows.length, () =>
        filter(
          name,
          rows.map(r => r.id)
        )
      );
      choice.dataset.outcome = name;
      choices.append(choice);
    }
    function overview(r) {
      const lane = r.riskPort === 'out' ? '核对凭证' : r.riskPort === 'else' ? '小额直通' : '其他路径',
        result = outcome(r);
      return [
        { from: 'request', source: '客户请求', to: 'lane:' + lane, target: lane },
        { from: 'lane:' + lane, source: lane, to: 'result:' + result, target: result, port: 'else' },
      ];
    }
    const draw = mode => {
      this.flowView = mode;
      const width = mode === 'outcomes' ? Math.max(270, Math.min(610, view.clientWidth || 350)) : 0;
      view.replaceChildren(flowMap(runs, mode === 'paths' ? r => r.links || [] : overview, filter, width));
      filter('全部请求', [...byId.keys()]);
    };
    body.append(
      toolControl(
        'view',
        select(
          '流量图视图',
          [
            ['paths', '实际连线'],
            ['outcomes', '处理结果'],
          ],
          this.flowView || 'paths',
          draw
        )
      ),
      view,
      choices,
      results
    );
    draw(this.flowView || 'paths');
  }
}
