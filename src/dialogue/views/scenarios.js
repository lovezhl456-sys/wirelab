import { $, box, el, closestControl, htmlElements } from '../../shared/dom.js';
import { icon } from '../../shared/icons.js';
import { scenes, faultNames, productFor } from '../scenarios/routes.js';
import { workflowOf } from '../engine/checkpoint.js';

const glyphs = {
  refund: '<path d="M3 12a9 9 0 1 0 3-6L3 9m0-6v6h6M9 13h6m-6-3h6m-3 0v7m-3-10 3 3 3-3"/>',
  shipping: '<path d="M3 7 12 2l9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5"/>',
  exchange: '<path d="M3 7h17m-5-5 5 5-5 5M21 17H4m5 5-5-5 5-5"/>',
};
const glyph = kind => {
  const i = el('i', null, 'scene-icon');
  i.innerHTML = glyphs[kind]
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' +
      glyphs[kind] +
      '</svg>'
    : icon('question');
  return i;
};
function action(label, onClick, cls = 'scene-chip') {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
}
export const scripts = {
  refund: [
    ['申请退款', '订单 A2048 的收纳盒破损，想退 180 元，还没提供照片。'],
    ['暂停办理', '先别退了，请暂停办理。'],
    ['补交照片', '我已上传破损照片。'],
    ['继续申请', '请继续申请。'],
  ],
  shipping: [
    ['查 A1024', '订单 A1024，帮我查一下物流。'],
    ['查 A2048', '订单 A2048 的物流到哪了？'],
    ['看包裹二', '查询订单 A2048 的包裹二'],
    ['重试', '重试物流'],
  ],
  exchange: [
    ['申请换货', '订单 A2048，我想换货。'],
    ['收纳盒', 'A2048 的收纳盒换货'],
    ['试试缺货', '收纳盒能换成绿色吗？'],
    ['不换了', '不用换了'],
  ],
};
const quick = {
  refund: ['收纳盒破损，申请退款', 'A2048 · 未提供照片 · 180 元'],
  shipping: ['查一下包裹到哪了', 'A1024 · 查询运输进度'],
  exchange: ['收纳盒想换个颜色', 'A2048 · 选择规格并确认'],
};
export function setupScenes({ send, refresh, initial }) {
  const chooser = $('scene-picker'),
    select = $('scene-fault');
  for (const [id, label] of Object.entries(faultNames)) select.add(new Option(label, id));
  let entry = 'auto';
  const options = () => ({ entry, fault: select.value });
  function change(value) {
    entry = value;
    for (const b of htmlElements(chooser, '[data-scene]'))
      b.setAttribute('aria-pressed', String(b.dataset.scene === entry));
    const direct = entry !== 'auto';
    $('lab-examples').hidden = direct;
    $('scene-examples').hidden = !direct;
    $('scene-examples').replaceChildren(
      ...(scripts[entry] || []).map(([label, text], i) => {
        const b = action(label, () => send(text), 'lab-quiet');
        b.title = text;
        b.dataset.service = entry + '-' + i;
        return b;
      })
    );
    $('lab-input').placeholder = direct
      ? '输入' + scenes[entry].name + '问题，或点上方示例…'
      : '输入客户的话，自动识别场景…';
    $('scene-fault-field').hidden = entry === 'exchange' || entry === 'refund';
    $('lab-chat-caption').textContent = direct ? '指定' + scenes[entry].name + '流程' : '自动识别 · 本地订单';
    refresh();
  }
  chooser.onclick = e => {
    const b = closestControl(e.target, 'button[data-scene]');
    if (b) change(b.dataset.scene);
  };
  select.onchange = () => {
    $('lab-chat-status').textContent =
      select.value === 'normal'
        ? '已恢复本地物流数据。'
        : '仅下一次物流查询使用「' + faultNames[select.value] + '」。';
  };
  change(Object.hasOwn(scripts, initial) ? initial : 'auto');
  return { options, change };
}
export function welcomeScenes(welcome, entry, send) {
  const items = entry === 'auto' ? Object.keys(quick) : [entry];
  welcome.classList.add('scene-welcome');
  welcome.append(
    el('strong', entry === 'auto' ? '从一句客户消息开始' : '直接运行' + scenes[entry].name + '流程')
  );
  if (entry !== 'auto') welcome.append(el('p', scenes[entry].tool + ' · 切回「自动识别」可跨场景对话。'));
  const list = box('scene-shortcuts');
  for (const kind of items) {
    const [title, desc] = quick[kind];
    const b = action(null, () => send(scripts[kind][0][1]), 'scene-starter');
    b.dataset.start = kind;
    b.dataset.kind = kind;
    b.append(glyph(kind), box('', el('strong', title), el('small', desc)), el('span', '↗'));
    list.append(b);
  }
  welcome.append(list);
}
export function routeBadge(route) {
  const b = el('span', scenes[route.kind].name + ' · ' + route.taskId, 'scene-badge');
  b.dataset.kind = route.kind;
  return b;
}
export function routeInfo(route) {
  const b = box(
    'scene-route',
    routeBadge(route),
    box('', el('strong', route.entry === 'auto' ? '自动识别' : '指定入口'), el('span', route.why))
  );
  if (route.kind === 'shipping' && route.fault !== 'normal') b.append(el('small', faultNames[route.fault]));
  return b;
}
function followUp(turn, result) {
  const { route } = turn.received || {},
    f = turn.after?.fields;
  if (!route || !f?.order || !f.caseId || turn.failed) return [];
  const order = f.order.value;
  if (route.kind === 'refund' && ['A2048', 'A1024'].includes(order)) {
    const other = order === 'A2048' ? 'A1024' : 'A2048';
    const actions = [{ label: '插问 ' + other + ' 物流', text: '先查一下另一单 ' + other + ' 的物流。' }];
    if (f.item && f.receipt?.value === '需要补充凭证')
      actions.push({ label: '这件能换货吗？', text: order + ' 的' + f.item.value + '能改成换货吗？' });
    return actions;
  }
  if (result?.kind === 'shipping' && ['tracked', 'pending', 'empty', 'timeout'].includes(result.code)) {
    return [
      {
        label: '回查退款 #' + f.caseId.value,
        text: '请查一下 ' + order + ' 的退款申请 #' + f.caseId.value + ' 进度。',
      },
    ];
  }
  return [];
}
export function effectView(answer, turn, { send, complete, allow, automatic }) {
  const { effect } = workflowOf(turn),
    result = turn.delivery || effect;
  const options = allow ? [...(result?.choices || [])] : [];
  if (allow && automatic) options.push(...followUp(turn, result));
  if (!result && !options.length) return;
  if (result) renderResult(answer, turn, result, complete);
  if (!options.length) return;
  const choices = box('scene-choices');
  for (const item of options) {
    const b = action(item.label, () => send(item.text, turn, item.entry));
    if (item.key) b.dataset.tourId = 'service.' + item.key;
    b.title = item.text;
    b.dataset.choice = item.label;
    choices.append(b);
  }
  answer.append(choices);
}
function renderResult(answer, turn, result, complete) {
  const { code, kind, order, parcel, record, spec, item } = result;
  answer.dataset.kind = kind;
  if (turn.delivery)
    answer.append(
      el('small', turn.delivery.active ? '物流已返回' : '物流晚到 · 已归入本轮', 'scene-caption'),
      el('p', result.reply)
    );
  if (parcel) {
    const steps = box('parcel-steps');
    const done = { 在途: 1, 派送中: 2, 已签收: 3 }[parcel.status];
    ['揽收', '在途', '派送', '签收'].forEach((s, i) =>
      steps.append(el('span', s, i < done ? 'past' : i === done ? 'present' : ''))
    );
    answer.append(
      box(
        'parcel-card',
        box('parcel-title', glyph('shipping'), el('strong', parcel.contents), el('code', parcel.tracking)),
        steps
      )
    );
  }
  if (code === 'offer' || code === 'created' || code === 'duplicate') {
    const product = productFor(order, item);
    const changes = box(
      'trade-spec',
      el('span', product?.original || '原款'),
      el('span', '→'),
      el('strong', record?.spec || spec)
    );
    answer.append(
      box(
        'trade-ticket',
        box('parcel-title', glyph('exchange'), el('strong', item), el('code', record?.id || order)),
        changes,
        el('small', record ? '只扣减一次 · 剩余 ' + record.remaining + ' 件' : '尚未扣减库存 · 等待本次确认')
      )
    );
  }
  if (code === 'pending' && complete) {
    const b = action('让物流结果返回', () => complete(turn));
    b.dataset.deliver = turn.round;
    answer.append(b);
  }
}
function taskRow(title, value) {
  return box('task-line', el('span', title), el('strong', value || '—'));
}
export function taskView(list, state, selectRound) {
  const tasks = state.memory.tasks || {},
    f = state.memory.fields;
  const active = tasks.focus || 'refund';
  const container = box('task-list');
  list.append(container);
  for (const kind of ['refund', 'shipping', 'exchange']) {
    const turn = state.turns.findLast(t => t.received?.route?.kind === kind);
    const data = kind === 'shipping' && turn?.delivery ? turn.delivery : tasks[kind];
    const title = box(
      'task-head',
      glyph(kind),
      el('strong', scenes[kind].name),
      el('code', data?.id || data?.taskId || '')
    );
    const card = box('task-card', title);
    card.dataset.kind = kind;
    if (kind === active && tasks.focus) {
      card.classList.add('active');
      title.append(el('small', '当前任务'));
    }
    if (kind === 'refund' && (f.order || f.amount || f.intent)) {
      card.append(
        taskRow(
          '退款目标',
          [f.order?.value, f.caseId ? '#' + f.caseId.value : '', f.item?.value].filter(Boolean).join(' · ')
        ),
        taskRow('退款金额', f.amount ? f.amount.value + ' 元' : f.full ? '全额' : '待补充'),
        taskRow('凭证', f.evidence?.value),
        taskRow('办理状态', f.paused?.value ? '已暂停 · 等待明确恢复' : f.receipt?.value || '收集资料')
      );
    } else if (kind === 'shipping' && data) {
      card.append(taskRow('订单', data.order), taskRow('进度', data.parcel?.status || data.status));
      if (data.parcel)
        card.append(
          taskRow('包裹 ' + data.parcel.number, data.parcel.contents),
          taskRow('更新于', data.parcel.updated)
        );
    } else if (kind === 'exchange' && data) {
      card.append(
        taskRow('订单商品', [data.order, data.item].filter(Boolean).join(' · ')),
        taskRow('规格', data.record?.spec || data.spec),
        taskRow('换货状态', data.status + (data.conflictId ? ' · 退款 #' + data.conflictId : ''))
      );
      if (data.available != null) card.append(taskRow('当前可用', data.available + ' 件'));
      for (const r of tasks.exchanges || [])
        card.append(taskRow(r.id, r.item + ' · ' + r.spec + ' · 库存 ' + r.before + ' → ' + r.remaining));
    } else card.append(el('p', '尚未开始', 'lab-muted'));
    if (turn)
      card.append(
        action('查看第 ' + turn.round + ' 轮执行 ↗', () => selectRound(turn.round), 'lab-link-button')
      );
    container.append(card);
  }
}
