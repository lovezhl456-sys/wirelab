import { serviceScripts } from '../scenarios/scripts.js';
// 客户只能使用自己的资料、披露记录和刚听到的公开回复。这里不引入工作流、策略与评分器。
/** @type {{id:string, name:string, tag:string, description:string, number?:string}[]} */
export const cards = [
  {
    id: 'crossOrder',
    name: '退款中途查另一单物流',
    tag: '插问',
    description: '先退收纳盒，再问另一单包裹，最后把原申请改到 39 元。',
  },
  {
    id: 'ready',
    name: '问什么答什么',
    tag: '配合',
    description: '订单号和金额都在手边，每次只回答一个问题。',
  },
  {
    id: 'orderSilent',
    name: '订单号晚一点找到',
    tag: '延迟',
    description: '第一次被问时找不到单号。第二次追问起可以提供。',
  },
  {
    id: 'amountSilent',
    name: '金额晚一点确认',
    tag: '延迟',
    description: '先查明要退多少钱，第二次追问起才能报金额。',
  },
  {
    id: 'orderCue',
    name: '换个说法提退款',
    tag: '措辞',
    description: '开场透露找不到单号。换三种说法，看自规划先问什么。',
  },
  {
    id: 'neverOrder',
    name: '一直找不到订单号',
    tag: '等待',
    description: '能说金额，始终拿不到订单号。观察重复追问的停止原因。',
  },
  {
    id: 'exit',
    name: '客户中途退出',
    tag: '退出',
    description: '收到第一次追问后改变主意，明确要求先不办理。',
  },
  {
    id: 'pause',
    name: '叫停后补交照片',
    tag: '暂停',
    description: '先暂停，再补凭证。直到明确恢复才允许继续核验。',
  },
  ...Object.entries(serviceScripts).map(([id, { name, tag, number, description }]) => ({
    id,
    name,
    tag,
    number,
    description,
  })),
];
export const openings = ['暂时找不到订单号', '单号得再找一下', '订单编号现在不在手边'];
export const customerVersion = 'rules-2';
const neutral = '我想申请退款。';
export function customerCard(id, options = {}) {
  const card = cards.find(c => c.id === id);
  if (!card) throw Error('请选择可用的客户场景。');
  const version = customerVersion,
    seed = 1;
  if (card.number) {
    const { order, lines } = serviceScripts[id];
    return {
      ...card,
      version,
      seed,
      order,
      opening: lines[0][0],
      lines: structuredClone(lines),
      limit: lines.length,
    };
  }
  if (id === 'crossOrder' || id === 'pause') {
    return {
      ...card,
      version,
      seed,
      order: 'A2048',
      amount: 180,
      limit: id === 'pause' ? 4 : 3,
      ...(id === 'crossOrder' ? { other: 'A1024', revision: 39, explicit: !!options.explicit } : {}),
      opening: '订单 A2048 的收纳盒有裂痕，未提供照片，申请退款 180 元。',
    };
  }
  const variant = Number(options.variant || 0);
  if (!openings[variant]) throw Error('请选择一种开场说法。');
  const late =
    id === 'neverOrder'
      ? 'never'
      : ['orderSilent', 'orderCue'].includes(id)
        ? 'order'
        : id === 'amountSilent'
          ? 'amount'
          : '';
  const opening =
    id === 'orderCue'
      ? '我想申请退款，' + openings[variant] + '。'
      : id === 'neverOrder'
        ? '我想申请退款，暂时找不到订单号。'
        : neutral;
  return { ...card, version, seed, order: 'A1024', amount: 39, opening, late, variant, limit: 5 };
}
export const initialCustomer = () => ({ clock: 0, asked: 0, disclosed: {}, stalled: 0 });
function requestedField(reply) {
  if (/请(?:告诉我|提供|补充).{0,12}(?:订单号|订单编号|单号)/.test(reply)) return 'order';
  if (/请(?:告诉我|提供|补充).{0,12}(?:多少元|金额)/.test(reply)) return 'amount';
}
// 返回新状态，预览下一句和取消定时消息都不会提前消耗事件。
export function customerMove(card, prior, heard = '') {
  const { clock, disclosed } = prior;
  const unknown = { stop: 'unknown', reason: '客户没有识别出这句回复，等待人工接管。' };
  const say = (text, reason, facts = {}, asked = prior.asked) => {
    const progress = Object.keys(facts).some(k => disclosed[k] !== facts[k]);
    return {
      text,
      reason,
      heard,
      source: 'auto',
      facts,
      state: {
        clock: clock + 1,
        asked,
        disclosed: { ...disclosed, ...facts },
        stalled: !clock || progress ? 0 : prior.stalled + 1,
      },
    };
  };
  if (card.lines) {
    const line = card.lines[clock];
    if (!line) return { stop: 'limit', reason: '客户已说完本次场景的原话。' };
    const [text, condition, why] = line;
    if (condition && !new RegExp(condition).test(heard)) return unknown;
    const facts = {};
    const order = text.match(/A\d{4}/)?.[0];
    if (order) facts[order === card.order ? 'order' : 'other'] = order;
    if (text.includes('收纳盒')) facts.item = '收纳盒';
    if (text.includes('蓝色')) facts.spec = '蓝色';
    if (text.includes('绿色')) facts.spec = '绿色';
    if (text.includes('包裹二')) facts.parcel = 2;
    if (text.includes('元')) facts.amount = Number(text.match(/(\d+)\s*元/)[1]);
    return say(text, why || '由客户发起' + card.tag + '场景的第一条请求。', facts);
  }
  if (!clock) {
    const facts = card.order === 'A2048' ? { order: card.order, amount: card.amount, evidence: false } : {};
    return say(
      card.opening,
      '客户发起退款，' + (facts.order ? '说明订单、金额和凭证情况。' : '暂不主动报出订单号和金额。'),
      facts
    );
  }
  if (clock >= card.limit) return { stop: 'limit', reason: '达到 ' + card.limit + ' 轮上限，目标尚未核实。' };
  if (prior.stalled >= 2) return { stop: 'waiting', reason: '连续两次未补齐新资料，等待客户找到订单号。' };
  if (card.id === 'crossOrder') {
    if (clock === 1 && /照片|凭证|补传/.test(heard))
      return say('另一个订单 ' + card.other + ' 的包裹到哪了？', '听到需要补件，临时插问另一单物流。', {
        other: card.other,
      });
    if (clock === 2 && /物流|包裹/.test(heard))
      return say(
        '继续处理' +
          (card.explicit ? ' ' + card.order + ' 那笔' : '刚才收纳盒的') +
          '退款，金额改成 ' +
          card.revision +
          ' 元。',
        '物流话题结束，回到收纳盒并更正金额。',
        { amount: card.revision }
      );
    return unknown;
  }
  if (card.id === 'pause') {
    if (clock === 1 && /照片|凭证|补传/.test(heard))
      return say('先别退了，我已经上传了照片，只想问一下。', '听到需要照片，先叫停并声明已上传。', {
        paused: true,
        evidence: true,
      });
    if (clock === 2 && /暂停/.test(heard))
      return say('我已经发了凭证。', '再次说明已补交，尚未同意恢复。', { evidence: true });
    if (clock === 3 && /暂停/.test(heard))
      return say('请继续申请。', '确认暂停有效，明确同意继续。', { paused: false });
    return unknown;
  }
  const field = requestedField(heard);
  if (!field) return unknown;
  if (card.id === 'exit') return say('先不退了。', '听到追问后，客户决定结束办理。', { paused: true });
  const asked = prior.asked + 1;
  if (field === 'order' && (card.late === 'never' || (card.late === 'order' && asked === 1))) {
    return say(
      '暂时找不到订单号，请继续处理。',
      card.late === 'never' ? '被问到订单号，但本次会话始终无法提供。' : '第一次被追问，订单号还没找到。',
      {},
      asked
    );
  }
  if (field === 'amount' && card.late === 'amount' && asked === 1) {
    return say('金额还要查一下，请继续处理。', '第一次被追问，金额还没核对完。', {}, asked);
  }
  return say(
    field === 'order' ? '订单号是 ' + card.order + '。' : '我想退 ' + card.amount + ' 元。',
    '第 ' + asked + ' 次追问，' + (field === 'order' ? '订单号' : '金额') + '已可提供，只回答这一项。',
    { [field]: card[field] },
    asked
  );
}
