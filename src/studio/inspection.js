import { clamp, svg } from '../canvas/geometry.js';
import { fieldRows } from '../history/comparison.js';
import { $, el } from '../shared/dom.js';
import { toolControl, action, dataTable, message, save, select } from './controls.js';

const labels = {
  amount: '申请金额',
  order: '订单号',
  decision: '处理决定',
  evidenceDeclared: '凭证声明',
  subtotal: '本轮小计',
  checkedTotal: '核对总额',
  text: '文本',
};
const pretty = k => (labels[k] ? labels[k] + ' · ' + k : k);

// 固定字段、规则命中与数据流共用本次运行或历史回放的步骤。
export function createInspection(studio) {
  let typing;
  function stopStream() {
    clearInterval(typing);
    typing = undefined;
  }

  function stepsForSide(side) {
    if (!studio.h.opened) return side === 'b' ? [] : studio.liveSteps;
    const replay = studio.h.replay;
    return replay.frames
      .slice(0, replay.cursor === null ? undefined : replay.cursor + 1)
      .map(f => f[side])
      .filter(Boolean);
  }
  function selected(side) {
    if (studio.h.opened) return studio.h.replay.pair?.[side];
    if (side === 'b') return null;
    const inspector = studio.b.refund.inspector;
    return inspector.pinned ? inspector.record : studio.liveSteps.at(-1);
  }
  function showPins() {
    const body = $('studio-content'),
      a = selected('a'),
      b = selected('b'),
      dual = studio.h.opened && !!studio.h.right;
    body.replaceChildren();
    const fields = new Map(fieldRows(a?.[studio.part], b?.[studio.part]).map(row => [row.label, row]));
    const known = new Set([...Object.keys(labels), ...fields.keys()]);
    const available = [...known].filter(k => !studio.pinned.includes(k)),
      sel = toolControl(
        'field',
        select(
          '选择固定字段',
          available.map(k => [k, pretty(k)]),
          null,
          () => {}
        )
      );
    if (available.length)
      body.append(
        sel,
        toolControl(
          'pin',
          action('固定字段', () => {
            if (!studio.pinned.includes(sel.value)) studio.pinned.push(sel.value);
            save(studio.b, 'fields', studio.pinned);
            showPins();
          })
        )
      );
    const table = dataTable(['固定字段', ...(dual ? ['运行 A', '运行 B'] : ['本次值']), '操作']);
    for (const k of studio.pinned) {
      const row = table.tBodies[0].insertRow(),
        left = fields.get(k)?.a ?? '缺失',
        right = fields.get(k)?.b ?? '缺失';
      row.classList.toggle('different', dual && left !== right);
      row.append(el('th', pretty(k)), el('td', left));
      if (dual) row.append(el('td', right));
      const td = row.insertCell();
      td.append(
        action(
          '移除',
          () => {
            studio.pinned = studio.pinned.filter(p => p !== k);
            save(studio.b, 'fields', studio.pinned);
            showPins();
          },
          { ariaLabel: '取消固定 ' + k }
        )
      );
    }
    body.append(table);
    const current = a || b;
    message(
      current
        ? '当前步骤 · ' + (current.title || studio.h.canvas.nodes?.get(current.node)?.label || current.node)
        : '点已执行的节点查看此步的固定字段。'
    );
  }
  function showRules() {
    const body = $('studio-content'),
      id = studio.rule || 'evidence',
      dual = studio.h.opened && studio.h.right;
    const sides = dual ? ['a', 'b'] : ['a'];
    const steps = sides.map(side => stepsForSide(side).findLast(s => s.node === id && s.port));
    const table = dataTable(['退款规则', '出口', ...(dual ? ['运行 A', '运行 B'] : ['本次'])]);
    const rules =
      id === 'risk'
        ? [
            ['金额 ≥ 当次阈值', '核对凭证'],
            ['金额 < 当次阈值', '直接通过'],
          ]
        : [
            ['声明已提供凭证', '已提供'],
            ['没有有效的凭证声明', '待补充'],
          ];
    rules.forEach(([condition, exit], index) => {
      const row = table.tBodies[0].insertRow();
      row.append(el('th', condition), el('td', exit));
      steps.forEach((step, i) => {
        const hit = step?.port === (index ? 'else' : 'out'),
          cell = row.insertCell();
        cell.textContent = step ? (hit ? '● 命中' : '—') : '未经过';
        if (hit) cell.className = 'rule-hit side-' + sides[i];
      });
    });
    body.replaceChildren(table);
    steps.forEach((step, i) => {
      if (!step) return;
      const run = studio.h.opened ? (i ? studio.h.right : studio.h.left) : studio.b.refund.route.record;
      const ruleNode = run?.scopes[step.scope]?.nodes.find(n => n.id === id);
      const fact =
        id === 'risk'
          ? '申请 ' +
            (step.input?.amount ?? '未知') +
            ' 元 · 阈值 ' +
            (ruleNode?.config?.limit ?? run?.threshold ?? '未记录')
          : step.input?.evidencePhrase || '凭证字段未记录';
      body.append(el('p', (dual ? sides[i].toUpperCase() + ' · ' : '') + fact + '　' + (step.why || '')));
    });
  }
  function showStream() {
    const body = $('studio-content'),
      id = studio.streamNode || 'reply',
      rows = stepsForSide('a').filter(s => s.node === id),
      rounds = rows.filter(s => s.round);
    const n = rows.at(-1);
    let text = id === 'reply' ? n?.output?.replyText || '' : '';
    const idx = clamp(studio.round ?? rounds.length - 1, 0, Math.max(0, rounds.length - 1)),
      r = rounds[idx];
    if (id === 'audit' && r) text = (r.input?.item?.name || '明细') + ' · 累计 ' + r.output?.subtotal + ' 元';
    const key = [id, text, idx, rounds.length, studio.h.opened].join('|');
    if (key === studio.streamKey && (!studio.h.opened || $('archive-svg').querySelector('.history-callout')))
      return;
    studio.streamKey = key;
    studio.clearVisuals();
    body.replaceChildren();
    if (id === 'audit' && rounds.length) {
      body.append(
        toolControl(
          'iteration',
          select(
            '核对轮次',
            rounds.map((_, i) => [String(i), '第 ' + (i + 1) + ' 轮']),
            String(idx),
            v => {
              studio.round = +v;
              showStream();
            }
          )
        )
      );
    }
    if (!text) {
      body.append(
        el(
          'p',
          id === 'reply'
            ? '执行到「回复客户」后，这里会同步回放已生成的回执。'
            : '运行到明细核对后，可在这里切换轮次。'
        )
      );
      return;
    }
    const out = el('output', null, 'stream-output');
    body.append(el('small', id === 'reply' ? '已存回执 · 模拟打字回放' : '本轮输出'), out);
    let note;
    if (studio.h.opened) {
      const node = [...$('archive-svg').querySelectorAll('[data-node]')].find(
        n => n.getAttribute('data-node') === id
      );
      if (node) {
        note = svg('text', { x: 5, y: 87, class: 'history-callout' });
        node.append(note);
      }
    } else {
      note = el('output', null, 'node-readout');
      studio.b.nodeViews.get(id)?.append(note);
    }
    const write = value => {
      out.textContent = value;
      if (note) note.textContent = value.length > 19 ? '…' + value.slice(-18) : value;
    };
    const type = () => {
      stopStream();
      let i = 0;
      write('');
      if (studio.b.reducedMotion.matches || id === 'audit') {
        write(text);
        return;
      }
      typing = setInterval(() => {
        i += 2;
        write(text.slice(0, i));
        if (i >= text.length) stopStream();
      }, 40);
    };
    type();
    if (id === 'reply') body.append(action('重播文字', type));
  }

  return { showPins, showRules, showStream, stopStream };
}
