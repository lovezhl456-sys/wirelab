import { runNodes, executionDelay } from '../../workflow/runner.js';
import { dialogueTrace } from '../../workflow/refund/binding.js';
import { parcels, products, productFor, scenes, servicesVersion } from './routes.js';

// 每个节点用命名出口选边。执行器和历史小图读取同一份图，详情来自实际入参与返回值。
const paths = {
  shipping: [
    ['locate', '确认物流订单', 'extract', 'track', 'shippingReply'],
    ['track', '查询包裹轨迹', 'order', 'parcel', 'shippingReply'],
    ['parcel', '选择包裹', 'condition', 'shippingReply'],
    ['shippingReply', '回复物流进度', 'reply'],
  ],
  exchange: [
    ['product', '识别订单商品', 'extract', 'conflict', 'exchangeReply'],
    ['conflict', '核对已有售后', 'condition', 'stock', 'exchangeReply'],
    ['stock', '查询规格库存', 'order', 'consent', 'exchangeReply'],
    ['consent', '核对换货确认', 'condition', 'submit', 'exchangeReply'],
    ['submit', '提交换货单', 'order', 'exchangeReply'],
    ['exchangeReply', '回复换货结果', 'reply'],
  ],
  clarify: [
    ['disambiguate', '核对任务指代', 'intent', 'clarifyReply'],
    ['clarifyReply', '询问查询对象', 'reply'],
  ],
};
function graphFor(kind) {
  const nodes = [],
    edges = [];
  const positions =
    kind === 'shipping'
      ? [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]
      : [
          [0, 0],
          [1, 0],
          [2, 0],
          [2, 1],
          [1, 1],
          [0, 1],
        ];
  for (const [i, [id, label, type, out, other]] of paths[kind].entries()) {
    const outputs = other ? { out: '继续', else: '返回' } : { out: '输出' };
    const [x, y] = positions[i];
    const docks = { in: y === 1 ? 'right' : 'left', out: y === 1 ? 'left' : 'right', else: 'bottom' };
    if (positions[i + 1]?.[1] > y) docks.out = 'bottom';
    if (i && positions[i - 1][1] < y) docks.in = 'top';
    nodes.push({
      id,
      label,
      type,
      x: x * 218,
      y: y * 132,
      config: { sceneStep: id, outputs, portLabels: outputs, docks },
    });
    for (const [key, to] of [
      ['out', out],
      ['else', other],
    ])
      if (to) edges.push({ id: id + '-' + key, from: id, fromPort: key, to });
  }
  return { nodes, edges, version: servicesVersion, kind };
}
const graphs = Object.fromEntries(Object.keys(paths).map(k => [k, graphFor(k)]));
export function validateServiceGraph(graph, kind) {
  if (!paths[kind] || graph?.kind !== kind) throw Error('服务入口与所选场景不一致。');
  if (graph.nodes.length !== paths[kind].length || graph.edges.length !== graphs[kind].edges.length)
    throw Error('场景节点或出口不完整。');
  for (const [id, , type, next, other] of paths[kind]) {
    if (!graph.nodes.some(n => n.id === id && n.config.sceneStep === id && n.type === type))
      throw Error('缺少服务节点 ' + id);
    for (const [port, to] of [
      ['out', next],
      ['else', other],
    ])
      if (to && !graph.edges.some(e => e.from === id && e.fromPort === port && e.to === to))
        throw Error('场景缺少从 ' + id + ' 到 ' + to + ' 的出口。');
  }
}
for (const [kind, graph] of Object.entries(graphs)) validateServiceGraph(graph, kind);

const choice = (label, text = label, key) => ({ label, text, key });
const answer = (code, status, reply, extra = {}) => ({ code, status, reply, ...extra });
const chooseOrder = kind =>
  ['A1024', 'A2048'].map(id =>
    choice(id, '订单 ' + id + '，' + (kind === 'shipping' ? '查物流' : '我要换货'))
  );
const parcelText = p =>
  '包裹 ' + p.number + ' · ' + p.status + '，' + p.detail + '。更新于 ' + p.updated + '。';
const retry = [choice('重试物流', '请重试物流查询')];

function shippingLookup(route) {
  const { fault, order } = route;
  if (fault === 'timeout')
    return answer('timeout', '物流查询超时', '订单 ' + order + ' 的物流查询超时，没有收到轨迹。请重试。', {
      choices: retry,
      toolError: 'timeout',
    });
  if (fault === 'slow')
    return answer('pending', '物流查询中', '正在查询 ' + order + ' 的物流，你可以先处理其他事项。');
  const rows = fault === 'empty' ? [] : parcels[order] || [];
  if (!rows.length)
    return answer('empty', '暂无包裹', '订单 ' + order + ' 暂未查到包裹记录。请核对订单号或稍后重试。', {
      choices: retry,
      parcels: [],
    });
  return { parcels: rows };
}
function chooseParcel({ order, number }, rows) {
  const parcel = number == null && rows.length === 1 ? rows[0] : rows.find(p => p.number === number);
  if (!parcel) {
    return answer(
      'choose',
      '请选择包裹',
      (number != null ? '没有这个包裹。' : '') +
        '订单 ' +
        order +
        ' 有 ' +
        rows.length +
        ' 个包裹。' +
        rows.map(p => '包裹 ' + p.number + '（' + p.contents + '）' + p.status).join('，') +
        '。请选一个查看轨迹。',
      {
        parcels: rows,
        choices: rows.map(p =>
          choice(
            '包裹 ' + p.number + ' · ' + p.status,
            '查询订单 ' + order + ' 的包裹 ' + p.number,
            'parcel.' + p.number
          )
        ),
      }
    );
  }
  return answer('tracked', parcel.status, '订单 ' + order + ' 的物流，' + parcelText(parcel), {
    parcel,
    parcels: rows,
    choices: rows
      .filter(p => p !== parcel)
      .map(p =>
        choice('看包裹 ' + p.number, '查询订单 ' + order + ' 的包裹 ' + p.number, 'parcel.' + p.number)
      ),
  });
}
export function resolveShipping(route) {
  const lookup = shippingLookup({ ...route, fault: 'normal' });
  // 空结果也包含 parcels: []。按业务状态识别已完成的查询，避免让客户选择不存在的包裹。
  return 'code' in lookup ? lookup : chooseParcel(route, lookup.parcels);
}
function shippingStep(id, route, data) {
  if (id === 'locate') {
    if (route.end) return answer('ended', '查询已结束', '已结束这次物流查询，其他售后任务保留。');
    if (!route.order)
      return answer(
        'order',
        '等待订单号',
        route.multi ? '请一次选择一个物流订单。' : '请提供要查询物流的订单号。',
        { choices: chooseOrder('shipping') }
      );
    return { order: route.order, number: route.number };
  }
  if (id === 'track') return shippingLookup(route);
  return chooseParcel(route, data.parcels);
}
function specChoices(product, available) {
  return Object.keys(product.specs)
    .filter(s => available[s] > 0)
    .map(s =>
      choice(
        s + ' · 余 ' + available[s] + ' 件',
        '订单 ' + product.line.split('-')[0] + ' 的' + product.item + '想换成' + s,
        'spec.' + s
      )
    );
}
export function inventory(product, exchanges) {
  const remaining = { ...product.specs };
  for (const r of exchanges) if (r.line === product.line) remaining[r.spec]--;
  return remaining;
}
function existingRefund(cases, order, item) {
  return cases.find(
    c => c.order === order && c.status !== '已撤销' && (c.item === item || (!c.seed && !c.item))
  );
}
function exchangeStep(id, route, cases, exchanges, prior, round) {
  const { order, item, spec } = route;
  const product = productFor(order, item);
  const itemChoices = () =>
    products[order].map(p => choice(p.item, '订单 ' + order + ' 的' + p.item + '申请换货', 'item.' + p.line));
  if (id === 'product') {
    if (route.decline)
      return answer(
        'ended',
        '已结束换货咨询',
        '已结束这次换货咨询。未新增换货单，已提交的售后记录保持不变。'
      );
    if (!order)
      return answer('order', '等待订单号', '请提供要换货的一个订单号。', {
        choices: chooseOrder('exchange'),
      });
    if (!products[order])
      return answer('unknown', '未找到订单', '没有找到订单 ' + order + '，请核对换货订单。', {
        choices: chooseOrder('exchange'),
      });
    if (!product)
      return answer(
        'item',
        '选择换货商品',
        '订单 ' + order + ' 包含' + products[order].map(p => p.item).join('、') + '。请指定一件商品。',
        { choices: itemChoices() }
      );
    return { order, item, line: product.line, spec };
  }
  const key = product.line + '/' + spec;
  const present = exchanges.find(r => r.line === product.line);
  const conflict = existingRefund(cases, order, item);
  if (id === 'conflict') {
    if (present)
      return answer(
        'duplicate',
        '已有换货单',
        '订单 ' +
          order +
          ' 的' +
          item +
          '已有换货单 ' +
          present.id +
          '（' +
          present.spec +
          '），不重复提交或扣减库存。',
        { record: present }
      );
    if (conflict)
      return answer(
        'conflict',
        '已有退款申请',
        item +
          '关联订单 ' +
          order +
          ' 的退款申请 #' +
          conflict.id +
          '（' +
          conflict.status +
          '）。请先确认保留还是撤销原申请。未撤销退款，也未创建换货单。',
        {
          conflictId: conflict.id,
          choices: [
            choice('保留退款', '保留原退款，先不换了', 'keep-refund'),
            { ...choice('查看原申请', '查询订单 ' + order + ' 的退款进度 #' + conflict.id), entry: 'auto' },
          ],
        }
      );
    return { checked: true, conflict: false };
  }
  const available = inventory(product, exchanges);
  const choices = specChoices(product, available);
  if (id === 'stock') {
    if (!Object.keys(available).length)
      return answer('ineligible', '不可换货', item + '暂不支持换货，可另选其他商品。', {
        choices: itemChoices(),
      });
    if (!Object.hasOwn(available, spec))
      return answer(
        'spec',
        '选择目标规格',
        item +
          '原规格是' +
          product.original +
          '。请选择目标规格。' +
          Object.entries(available)
            .map(([s, n]) => s + (n ? '余 ' + n + ' 件' : '缺货'))
            .join('，') +
          '。',
        {
          stock: available,
          choices: Object.keys(available).map(s =>
            choice(
              s + (available[s] ? ' · ' + available[s] + ' 件' : ' · 缺货'),
              '订单 ' + order + ' 的' + item + '想换成' + s,
              'spec.' + s
            )
          ),
        }
      );
    if (available[spec] < 1)
      return answer(
        'shortage',
        '库存不足',
        item +
          '的' +
          spec +
          '暂时缺货。' +
          (choices.length ? '可改选' + choices.map(c => c.label).join('、') + '。' : '') +
          '尚未提交换货。',
        {
          available: 0,
          stock: available,
          choices: [...choices, choice('不换了', '不要替代款了')],
        }
      );
    return { spec, available: available[spec] };
  }
  if (id === 'consent') {
    const accepted =
      route.submit &&
      prior?.code === 'offer' &&
      route.offer?.key === key &&
      route.offer?.token === prior.offer?.token;
    if (!accepted)
      return answer(
        'offer',
        '等待确认',
        '订单 ' +
          order +
          ' 的' +
          item +
          '从' +
          product.original +
          '换为' +
          spec +
          '，可用库存 ' +
          available[spec] +
          ' 件。确认换货吗？',
        {
          available: available[spec],
          offer: { key, token: route.request, quantity: available[spec] },
          choices: [
            choice('确认换货', undefined, 'confirm'),
            choice('改选规格', '换个规格'),
            choice('不换了'),
          ],
        }
      );
    return { key, confirmed: true, token: route.offer.token };
  }
  if (id === 'submit') {
    if (
      !route.submit ||
      prior?.offer?.token !== route.offer?.token ||
      route.offer?.key !== key ||
      present ||
      conflict ||
      available[spec] < 1 ||
      available[spec] !== route.offer.quantity
    )
      return answer('stale', '状态已变化', '商品或库存已变化，请重新选择并确认。本次没有提交。');
    const record = {
      id: 'EX-' + String(exchanges.length + 1).padStart(3, '0'),
      key,
      order,
      item,
      line: product.line,
      spec,
      before: available[spec],
      remaining: available[spec] - 1,
      token: route.offer.token,
      round,
    };
    return answer(
      'created',
      '换货已提交',
      '已创建本地换货单 ' +
        record.id +
        '，订单 ' +
        order +
        ' 的' +
        item +
        '换为' +
        spec +
        '。库存 ' +
        record.before +
        ' → ' +
        record.remaining +
        ' 件。',
      { record }
    );
  }
}
function clarification(memory, route) {
  const { shipping, exchange } = memory.tasks || {},
    refund = memory.fields.order?.value;
  const matches = task =>
    task?.order && task.code !== 'ended' && (!route.order || route.order === task.order);
  const choices = [];
  if (refund && (!route.order || route.order === refund))
    choices.push(choice('退款 · ' + refund, '我问的是 ' + refund + ' 的退款进度'));
  if (matches(shipping))
    choices.push(choice('包裹 · ' + shipping.order, '我问的是 ' + shipping.order + ' 的包裹'));
  if (matches(exchange))
    choices.push(choice('换货 · ' + exchange.order, '我问的是 ' + exchange.order + ' 的换货进度'));
  const targets = choices.map(c => c.text.slice('我问的是 '.length));
  const prompt =
    targets.length > 1
      ? '你问的是 ' + targets.slice(0, -1).join('、') + '，还是 ' + targets.at(-1) + '？'
      : '请明确要查退款、物流，还是办理换货。没有更改申请。';
  return answer('clarify', '等待确认查询对象', prompt, {
    choices: choices.map(c => ({ ...c, entry: 'auto' })),
  });
}

export async function runService(route, observation, memory, round, nodes, signal, fast) {
  const { kind, order, item, spec, number } = route,
    graph = graphs[kind];
  const { exchanges = [], exchange } = memory.tasks || {};
  const context = { order, item, spec, number };
  const result = await runNodes(graph, [graph.nodes[0].id], context, {
    signal,
    steps: 0,
    check: () => signal.throwIfAborted(),
    node() {},
    ...dialogueTrace(nodes),
    delay: ms => (fast ? signal.throwIfAborted() : executionDelay(Math.round(ms * 0.08), signal)),
    sceneStep(id, data) {
      if (id.endsWith('Reply')) return { data, summary: data.status, reason: data.reply, port: 'out' };
      /** @type {{code?:string, status?:string, reply?:string, line?:string, available?:number, parcels?:object[], order?:string, checked?:boolean, spec?:string, confirmed?:boolean}} */
      const out =
        kind === 'shipping'
          ? shippingStep(id, route, data)
          : kind === 'exchange'
            ? exchangeStep(id, route, observation.cases, exchanges, exchange, round)
            : clarification(memory, route);
      const label = graph.nodes.find(n => n.id === id).label;
      return {
        data: out,
        summary: out.status || label,
        reason:
          out.reply ||
          {
            product: '确认商品行 ' + out.line,
            conflict: '未找到同商品待处理售后',
            stock: '目标规格可用 ' + out.available + ' 件',
            consent: '已收到对当前商品和规格的明确确认',
            locate: '按订单 ' + order + ' 查询，不改动退款',
            track: '工具返回 ' + out.parcels?.length + ' 个包裹',
          }[id] ||
          label,
        port: out.code && graph.edges.some(e => e.from === id && e.fromPort === 'else') ? 'else' : 'out',
      };
    },
  });
  if (!result?.code) throw Error('场景未产生有效结果。');
  const effect = { ...result, order, item, spec, taskId: route.taskId, request: route.request, kind };
  const prefix = observation.facts.paused ? '已暂停退款办理。' : '';
  return {
    effect,
    graph,
    outcome: result.status,
    options: [
      { id: 'explain', label: scenes[kind].name + ' · ' + result.status, reply: prefix + result.reply },
    ],
  };
}

// 延迟查询的完成事件归原轮次。不重发客户消息，也不把结果当成新对话。
export function deliverShipment(turn, planner) {
  const route = turn?.received?.route;
  const effect = turn?.events.find(e => e.id === 'workflow')?.data?.effect;
  if (!route || planner.stopped || effect?.code !== 'pending' || turn.delivery) return false;
  const result = resolveShipping(route);
  const active = planner.snapshot.tasks?.request === route.request;
  const delivery = {
    ...result,
    cursor: planner.sequence + 1,
    kind: 'shipping',
    order: route.order,
    request: route.request,
    taskId: route.taskId,
    active,
  };
  turn.delivery = delivery;
  turn.events.push({
    id: 'delivery',
    title: '物流返回 · ' + route.taskId,
    at: Date.now(),
    summary: active ? '当前物流任务已更新' : '已归入原查询，未切换任务',
    data: delivery,
  });
  planner.receiveShipment(delivery, turn.round);
  if (active) {
    turn.after = planner.snapshot;
    turn.endCursor = planner.sequence;
  }
  return true;
}
