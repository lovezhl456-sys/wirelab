import { refundStep, requestFields, readFixture } from './refund/steps.js';
import { types, edgesBy } from './graph.js';
import { configFor, controlTypes } from './node-types.js';
import { childExample } from './examples.js';
import { checkExits } from './subgraphs.js';
import { renderTemplate } from './receipt-template.js';

export function executionDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}
export function waitForChoice(signal, choices, addButton) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const remove = [];
    const clear = () => {
      signal.removeEventListener('abort', abort);
      for (const fn of remove) fn();
    };
    const abort = () => {
      clear();
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    for (const choice of choices)
      remove.push(
        addButton(
          choice[1],
          () => {
            clear();
            resolve(choice);
          },
          choice[0]
        )
      );
  });
}
export const sampleData = () => ({ order: 'A1024', amount: 86, priority: '普通', owner: '待分配' });
const title = n => n.label || types[n.type].title;
function numbers(text) {
  const parts = text.split(/[,，、\s]+/).filter(Boolean),
    values = parts.map(Number);
  if (!parts.length || values.some(n => !Number.isFinite(n))) throw Error('请用逗号分隔有效数字');
  return values;
}
async function evaluate(n, data, io, scope, frame) {
  if (n.config?.sceneStep && io.sceneStep) return io.sceneStep(n.config.sceneStep, data);
  if (n.config?.refundTask) {
    const step = await refundStep(n, data, io, scope, frame);
    if (step) return step;
  }
  const c = controlTypes[n.type] ? configFor(n) : {},
    result = { port: 'out', data: { ...data }, summary: '' };
  const out = result.data;
  switch (n.type) {
    case 'condition': {
      const amount = c.origin === 'flow' ? data.amount : c.amount;
      if (amount === '' || amount == null || !Number.isFinite(Number(amount)))
        throw Error('上游没有可比较的金额');
      const yes = Number(amount) >= Number(c.limit);
      result.port = yes ? 'out' : 'else';
      out.amount = Number(amount);
      result.summary = amount + (yes ? ' ≥ ' : ' < ') + c.limit + ' → ' + (yes ? '是' : '否');
      break;
    }
    case 'classifier': {
      const text = String(n.config?.text ?? data.text ?? c.text).trim();
      if (!text) throw Error('请输入客户问题');
      const after = /退款|退货|售后|维修|换货/.test(text),
        shipping = /快递|物流|发货|配送|寄到/.test(text);
      result.port = after ? 'service' : shipping ? 'out' : 'other';
      out.category = controlTypes.classifier.outputs[result.port];
      result.summary = '命中' + out.category;
      break;
    }
    case 'approval': {
      const choice = await io.choose(
        n,
        '等待人工决定',
        [
          ['out', '通过'],
          ['else', '退回'],
        ],
        scope,
        frame
      );
      result.port = choice;
      out.approval = choice === 'out' ? '通过' : '退回';
      result.summary = out.approval;
      break;
    }
    case 'loop': {
      const max = Math.max(1, Math.min(8, Number(c.rounds) || 1));
      let count = 0,
        early = false;
      out.checked = [];
      const remove = io.action(
        '本轮后退出',
        () => {
          early = true;
        },
        n,
        scope
      );
      try {
        for (let i = 1; i <= max; i++) {
          const report = () => io.node(n, '第 ' + i + ' / ' + max + ' 轮', scope);
          if (io.event) await io.event(report);
          else report();
          await io.delay(560);
          out.checked.push('记录 ' + i);
          count = i;
          if (io.iteration)
            await io.iteration(
              frame,
              i,
              max,
              { round: i, limit: max },
              { checked: [...out.checked], rounds: count },
              early
            );
          if (early) break;
        }
      } finally {
        remove();
      }
      out.rounds = count;
      result.summary = (early ? '手动退出' : '达到上限') + ' · ' + count + ' 轮';
      break;
    }
    case 'subflow': {
      if (n.releaseError) throw Error(n.releaseError);
      const child = n.child || childExample(io.mobile);
      if (!child.nodes.length) throw Error('子流程没有节点');
      const entries = child.nodes.filter(x => !child.edges.some(e => e.to === x.id));
      const exits = n.config?.packedExits;
      checkExits(n, child);
      const dispatch = new Map();
      const collect = exits
        ? (node, step) => {
            for (const exit of exits.filter(x => x.node === node.id)) {
              if (step.dispatch?.has(exit.inner)) dispatch.set(exit.key, step.dispatch.get(exit.inner));
              else if (!step.dispatch && step.port === exit.inner) dispatch.set(exit.key, step.data);
            }
          }
        : null;
      const childResult = await runNodes(
        child,
        entries.map(x => x.id),
        { ...data, text: n.config?.text ?? data.text ?? c.text },
        io,
        [...scope, { ...n, visit: frame.visit }],
        null,
        collect
      );
      if (collect) {
        result.dispatch = dispatch;
        result.ports = [...dispatch.keys()];
        result.port = result.ports[0] || 'closed';
      }
      Object.assign(out, childResult);
      result.summary = '返回 · ' + (out.text || '已完成');
      break;
    }
    case 'extract': {
      const text = String(n.config?.text ?? data.text ?? c.text);
      const parsed = requestFields(text);
      out.order = parsed.order;
      out.amount = parsed.amount ?? '';
      if (parsed.issue) throw Error(parsed.issue);
      result.summary =
        '订单 ' + (out.order || '未找到') + ' · 金额 ' + (out.amount === '' ? '未找到' : out.amount);
      break;
    }
    case 'template':
      out.text = renderTemplate(c.pattern, out, n, scope);
      result.summary = out.text || '空文本';
      break;
    case 'assign':
      out[c.key] = c.value;
      result.summary = c.key + ' ← ' + c.value;
      break;
    case 'http': {
      const orders = await readFixture('orders', io.signal),
        sample = orders[c.order];
      if (!sample) throw Error('未找到订单响应样本');
      Object.assign(out, sample.body);
      out.status = sample.status;
      result.port = sample.status === 200 ? 'out' : 'else';
      result.summary = sample.status + ' · ' + (out.delivery || out.error);
      break;
    }
    case 'list': {
      const items = numbers(c.items);
      out.items =
        c.op === 'unique'
          ? [...new Set(items)]
          : c.op === 'sort'
            ? items.sort((a, b) => b - a)
            : items.filter(x => x >= 80);
      result.summary = '[' + out.items.join(', ') + ']';
      break;
    }
    case 'order':
      await io.delay(420);
      out.delivery = '运输中';
      result.summary = out.delivery;
      break;
    case 'knowledge':
      out.policy = '售后政策已核对';
      result.summary = out.policy;
      break;
    case 'join':
      result.summary = '全部到齐，放行';
      break;
    default:
      result.summary = n.type === 'reply' ? out.text || '已收到结果' : title(n);
  }
  return result;
}

// 以共同分流时的值为基准；一条支路携带的旧值不能覆盖另一条的修改。
// 多路确实改写同一字段时，后列入的入边优先，与动画和异步完成顺序无关。
function mergePackets(packets, input) {
  if (packets.length === 1) return packets[0];
  const forks = [...(packets[0]?.forks || [])];
  for (const p of packets) while (forks.length && p.forks[forks.length - 1] !== forks.at(-1)) forks.pop();
  const base = forks.at(-1) || input,
    data = { ...base };
  for (const p of packets)
    for (const [key, value] of Object.entries(p.data)) {
      if (!Object.hasOwn(base, key) || !Object.is(value, base[key])) data[key] = value;
    }
  return { data, forks };
}

export async function runNodes(graph, entries, input, io, scope = [], manualJoin = null, collect = null) {
  if (!entries.length && !manualJoin) throw Error('流程没有可执行入口');
  io.enterGraph?.(graph, scope);
  const nodes = new Map(graph.nodes.map(n => [n.id, n])),
    gates = new Map();
  const incoming = edgesBy(graph.edges, 'to'),
    outgoing = edgesBy(graph.edges, 'from');
  const event = io.event || (fn => fn());
  async function visit(id, packet, via, delivery) {
    io.check();
    if (++io.steps > 550 || scope.length > 12) throw Error('本次演示超过步骤上限');
    const n = nodes.get(id);
    if (!n) throw Error('运行节点不存在');
    const frame = { visit: io.steps },
      expected = incoming.get(id) || [];
    const ready = await event(() => {
      if (n.type === 'join') {
        if (!expected.length || !via) throw Error('请先给并行汇合接入上游连线');
        const gate = gates.get(id) || new Map();
        gates.set(id, gate);
        if (gate.has(via.id)) return false;
        io.begin?.(n, scope, packet.data, frame, title(nodes.get(via.from)), delivery);
        gate.set(via.id, packet);
        const status = '到达 ' + gate.size + ' / ' + expected.length;
        io.node(n, status, scope);
        if (gate.size < expected.length) {
          io.partial?.(
            frame,
            status,
            expected.filter(e => !gate.has(e.id)).map(e => title(nodes.get(e.from)))
          );
          return false;
        }
        packet = mergePackets(
          expected.map(e => gate.get(e.id)),
          input
        );
        io.merged?.(
          frame,
          packet.data,
          expected.map(e => title(nodes.get(e.from)))
        );
      } else io.begin?.(n, scope, packet.data, frame, via && title(nodes.get(via.from)), delivery);
      return true;
    });
    if (!ready) return [];
    if (n.type === 'join') await io.delay(220);
    await event(() => io.node(n, '运行中', scope));
    await io.delay(140);
    let result;
    try {
      result = await evaluate(n, packet.data, io, scope, frame);
    } catch (error) {
      io.check();
      if (io.failed) await event(() => io.failed(frame, error));
      throw error;
    }
    io.check();
    const routes = outgoing.get(id) || [];
    const next = routes.filter(e =>
      result.dispatch ? result.dispatch.has(e.fromPort || 'out') : (e.fromPort || 'out') === result.port
    );
    collect?.(n, result);
    await event(() => {
      io.node(n, result.summary, scope);
      io.end?.(
        n,
        scope,
        result,
        frame,
        routes.map(e => ({ to: e.to, name: title(nodes.get(e.to)), port: e.fromPort || 'out' }))
      );
    });
    if (!next.length) return [{ data: result.data, forks: packet.forks }];
    const forks =
      next.length === 1 ? packet.forks : [...packet.forks, result.dispatch ? packet.data : result.data];
    return (
      await Promise.all(
        next.map(async e => {
          const delivery = {},
            data = result.dispatch?.get(e.fromPort || 'out') ?? result.data;
          await event(() => io.edge(e, scope, frame, delivery, data));
          await io.delay(300);
          await event(() => io.arrived?.(e, scope, delivery));
          return visit(e.to, { data, forks }, e, delivery);
        })
      )
    ).flat();
  }
  const manual = async e => {
    const src = nodes.get(e.from);
    await io.choose(src, '等待一路输入', [[e.id, '送达 · ' + title(src)]], scope);
    const data = { ...input, [src.id]: '已到达' };
    io.node(src, '已送达', scope);
    await event(() => io.edge(e, scope, undefined, {}, data));
    await io.delay(180);
    return visit(manualJoin, { data, forks: [] }, e);
  };
  const sources = manualJoin ? incoming.get(manualJoin) : entries;
  if (!sources?.length) throw Error('请先给并行汇合接入上游连线');
  const terminals = await Promise.all(
    manualJoin ? sources.map(manual) : sources.map(id => visit(id, { data: { ...input }, forks: [] }))
  );
  for (const [id, gate] of gates)
    if (gate.size < incoming.get(id).length)
      throw Error(
        title(nodes.get(id)) + ' 仅收到 ' + gate.size + ' / ' + incoming.get(id).length + ' 路，本次未放行'
      );
  return mergePackets(terminals.flat(), input).data;
}
