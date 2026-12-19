import { fixtureStore } from '../../shared/session.js';
// 本地退款样例只核对数据并生成客服回执。
const chineseDigits = '零一二三四五六七八九';
const numberToken =
  /[+-]?(?:\d[\d,.]*(?:[eE][+-]?\d+)?|\.\d+)|[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二两三四五六七八九]+)?/
    .source;
const amountRule = prefix => new RegExp(prefix + '(' + numberToken + ')', 'g');
const requested = amountRule(
  '(?:申请退回|退款金额|申请金额|申请退款|改退|改为|退款|退还|退我|想退|退|金额)[\\s：:为是的]*[¥￥]?\\s*'
);
const denoted = amountRule('[¥￥]\\s*'),
  withUnit = new RegExp('(' + numberToken + ')\\s*(?:元|块)', 'g');
const section =
  /^(?:([一二三四五六七八九])千)?(?:零?([一二三四五六七八九])百)?(?:零?([一二三四五六七八九]?)十)?(?:零?([一二三四五六七八九]))?$/;
function chineseSection(s) {
  const m = section.exec(s);
  if (!m || !s || /[千百][一二三四五六七八九]$/.test(s)) return NaN;
  const digit = c => (c ? chineseDigits.indexOf(c) : 0);
  return (
    digit(m[1]) * 1000 + digit(m[2]) * 100 + (m[3] === undefined ? 0 : digit(m[3]) || 1) * 10 + digit(m[4])
  );
}
function parseAmount(value) {
  if (/^[+\-.\d]/.test(value)) {
    const token = value.replace(/[.,]$/, '');
    if (!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?|\.\d{1,2})$/.test(token)) return NaN;
    return Number(token.replaceAll(',', ''));
  }
  const [whole, frac = ''] = value.replaceAll('两', '二').replaceAll('〇', '零').split('点');
  if (frac.length > 2) return NaN;
  const digits = s => [...s].map(c => chineseDigits.indexOf(c)).join('');
  if ([...whole].every(c => chineseDigits.includes(c))) return Number(digits(whole) + '.' + digits(frac));
  const groups = whole.split('万');
  if (groups.length > 2) return NaN;
  const leading = chineseSection(groups[0]);
  const integer =
    groups.length === 1 ? leading : leading * 10000 + (groups[1] ? chineseSection(groups[1]) : 0);
  return integer + Number('0.' + digits(frac));
}
function orderIds(text) {
  return new Set(
    [
      ...text.matchAll(/(?<![a-z0-9])([a-z]{1,4}[- ]?\d{3,})(?![a-z0-9])/gi),
      ...text.matchAll(/订单(?:号)?[为是：:\s]*(\d{3,})(?!\d)/g),
    ].map(m => m[1].replace(/[- ]/g, '').toUpperCase())
  );
}
export function requestFields(input) {
  const text = input.normalize('NFKC'),
    orders = orderIds(text);
  const order = [...orders][0] || '',
    full =
      /全[额款]/.test(text) && !/(?:不(?:是|想|要求?|用|必|需要?)?|无需|取消)(?:申请|退)?全[额款]/.test(text);
  for (const rule of [requested, denoted, withUnit]) {
    const amounts = new Set();
    for (const m of text.matchAll(rule)) {
      const before = text.slice(0, m.index),
        after = text.slice(m.index + m[0].length);
      if (
        /(?:实付|原价|总价|订单金额|已付)(?:金额)?\s*[:为是]?\s*$/.test(before) ||
        /^[件个笔份天次张]/.test(after)
      )
        continue;
      const rest = after.trimStart();
      const ambiguous = /^(?:[元块]\s*)?(?:到|至|或者?|[~～–—-])\s*[\d零一二两三四五六七八九十]/.test(rest);
      const otherUnit = /^(?:[万千百亿角毛分]|美元|欧元|日元|港[币元]|美金|英镑|USD\b|EUR\b)/i.test(rest);
      const fraction = /^[元块]?\s*[\d一二两三四五六七八九]+[角毛分]/.test(rest);
      amounts.add(ambiguous || otherUnit || fraction || /负$/.test(before) ? NaN : parseAmount(m[1]));
    }
    if (!amounts.size) continue;
    const amount = [...amounts][0];
    const issue =
      orders.size > 1
        ? '一次模拟请指定一个订单号。'
        : amounts.size > 1
          ? '有多个退款金额，请指定本次申请金额。'
          : !Number.isFinite(amount)
            ? '请按元填写有效退款金额，最多保留两位小数。'
            : null;
    return { order, amount: issue ? null : amount, full, ...(issue ? { issue } : {}) };
  }
  return { order, amount: null, full, ...(orders.size > 1 ? { issue: '一次模拟请指定一个订单号。' } : {}) };
}
const refundRequest =
  /退[款货钱费]|退回.*[元块]|退还|退我|想退|退掉|退一下|退单|给我退|全额退|全款退|退全[款额]|申请退|退\s*[¥￥]?\s*\d/;
export function intentFields(input) {
  const text = input.normalize('NFKC'),
    refundContext = refundRequest.test(text);
  let category = '其他',
    phrase = '',
    evidence = null,
    priority = -1;
  for (const part of text.split(/[，。；！？,;!?]|但是|不过|现在|改为/)) {
    const clause = part.trim();
    if (!clause) continue;
    const request = refundRequest.test(clause);
    const withdrawal =
      /(?:取消|撤销|撤回|终止|作废).{0,8}(?:退[款货]|申请)|退[款货](?:申请)?.{0,6}(?:取消|撤销|撤回)|(?:取消|撤销|撤回)(?:这笔|申请|吧|一下)?$|退款申请(?:我)?不要了/.test(
        clause
      ) ||
      (/(?:申请过|已申请|申请了|之前申请).{0,4}退款/.test(text) && /不(?:想)?退了/.test(clause));
    const query =
      /(?:查|问|看|了解|确认).{0,10}(?:进度|状态|到账|到哪|退到|退了没)|(?:退款|退的钱|款项).{0,10}(?:进度|状态|到哪|多久|什么时候|何时|到账|退了吗|怎么样了|还没收到|处理得怎么样)|(?:还没|怎么还没|何时|多久|什么时候|能).{0,4}到账|(?:查询|查一下|查查|看看)(?:一下)?(?:这笔|这单|我的|该笔)?退款/.test(
        clause
      );
    let kind,
      weight = 1;
    if (refundContext && query) kind = '查询退款进度';
    else if (refundContext && withdrawal) {
      if (
        /(?:取消|撤销|撤回).{0,7}(?:了吗|了没|成功了?吗)|(?:是否|有没有|是不是).{0,6}(?:取消|撤销|撤回)/.test(
          clause
        )
      )
        kind = '查询退款进度';
      else if (
        /(?:不要|不想|不用|不必|别|未|没有)(?:再)?(?:取消|撤销|撤回)|(?:怎么|如何|能否|能不能|可以).{0,5}(?:取消|撤销|撤回)/.test(
          clause
        )
      )
        kind = '撤销咨询';
      else kind = '撤销退款';
    } else if (request) {
      if (/(?:暂不|不想|不要|不需要|不打算|不再|不|无需|不用)(?:申请)?退/.test(clause)) kind = '其他';
      else if (
        /(?:之前|先前|原先|上次|昨天|上周|已经|此前).{0,8}(?:申请|提交|发起)|申请(?:过|了)退款/.test(clause)
      ) {
        kind = '查询退款进度';
        weight = 0;
      } else kind = '退款';
    } else if (/物流|快递|配送|发货/.test(clause) && (!refundContext || /(?:查|问|想知道)/.test(clause)))
      kind = '物流';
    if (kind && weight >= priority) {
      category = kind;
      phrase = clause;
      priority = weight;
    }
    const absent =
      /(?:还没(?:有)?|没(?:有)?|未|无法|还缺|不方便)[^，。！？,!?]{0,9}(?:照片|图片|凭证|视频)|(?:凭证|照片|图片|视频)(?:还)?(?:没|未)(?:有)?(?:附|发|提供|上传)/.exec(
        clause
      );
    const provided =
      /(?:已(?:经)?(?:附|提供|发|上传|提交)|附上|提供了|发了|上传了|附了)[^，。！？,!?]{0,9}(?:照片|图片|凭证|视频)|(?:凭证|照片|图片|视频)已(?:经)?(?:附|发|提供|上传)/.exec(
        clause
      );
    if (absent || provided) evidence = { evidenceDeclared: !absent, evidencePhrase: (absent || provided)[0] };
  }
  return {
    category,
    intentPhrase: phrase || '未命中退款或物流诉求',
    ...(evidence || { evidenceDeclared: false, evidencePhrase: '未提及' }),
  };
}
export async function readFixture(name, signal) {
  const fixtureCache = fixtureStore();
  signal?.throwIfAborted();
  if (!fixtureCache.has(name)) {
    const response = await fetch('./fixtures/' + name + '.json', { signal });
    if (!response.ok) throw Error('本地订单样本加载失败');
    const data = await response.json();
    signal?.throwIfAborted();
    fixtureCache.set(name, data);
  }
  return fixtureCache.get(name);
}
export async function refundStep(n, data, io, scope, frame) {
  const task = n.config?.refundTask;
  const out = { ...data };
  let port = 'out',
    summary = '',
    reason = '';
  switch (task) {
    case 'entry':
      summary = data.text;
      break;
    case 'intent': {
      Object.assign(out, intentFields(data.text));
      summary = out.category;
      const ports = { 退款: 'service', 查询退款进度: 'progress', 撤销退款: 'withdraw', 物流: 'out' };
      port = ports[out.category] || 'other';
      if (['progress', 'withdraw'].includes(port) && !n.config.outputs?.[port]) port = 'other';
      reason = '本次诉求「' + out.intentPhrase + '」 → ' + out.category + '。';
      break;
    }
    case 'progress':
    case 'withdraw': {
      const ids = orderIds(data.text.normalize('NFKC'));
      out.order = ids.size === 1 ? [...ids][0] : '';
      if (!out.order)
        out.replyText = ids.size ? '请指定要处理的一个订单号。' : '请提供要查询或撤销退款的订单号。';
      else {
        const orders = io.refundOrders ?? (await readFixture('refund-orders', io.signal)),
          order = orders[out.order],
          r = io.refundCase ?? order?.refund;
        if (!order) out.replyText = '没有查到订单 ' + out.order + '，请核对订单号。';
        else if (!r) out.replyText = '样本订单 ' + out.order + ' 当前没有退款申请。';
        else {
          out.amount = r.amount;
          out.refundStatus = task === 'withdraw' && r.canWithdraw ? '已撤销' : r.status;
          out.replyText =
            '订单 ' +
            out.order +
            ' 的 ' +
            r.amount +
            ' 元退款' +
            (task === 'withdraw' && !r.canWithdraw ? '目前无法撤销，状态为' : '状态为') +
            '「' +
            out.refundStatus +
            '」（本地模拟）。';
        }
      }
      summary = out.replyText;
      reason = io.refundCase
        ? '读取本次会话中的申请 #' + io.refundCase.id + '，原状态为' + io.refundCase.status + '。'
        : '按本地订单样本核对已有退款。';
      break;
    }
    case 'parse':
      Object.assign(out, requestFields(data.text));
      summary =
        out.issue ||
        (out.order || '缺订单号') +
          ' · ' +
          (out.full ? '全额' : out.amount === null ? '缺退款金额' : out.amount + ' 元');
      break;
    case 'lookup': {
      if (out.issue) {
        summary = out.issue;
        port = 'else';
        break;
      }
      if (!out.order) {
        out.issue = '请补充订单号，以便核对这笔退款。';
      } else {
        const orders = io.refundOrders ?? (await readFixture('refund-orders', io.signal)),
          record = orders[out.order];
        if (!record) out.issue = '没有查到订单 ' + out.order + '，请核对订单号。';
        else {
          out.paid = record.paid;
          out.lines = record.lines;
          if (out.full && out.amount === null) out.amount = out.paid;
          if (out.full && out.amount !== out.paid)
            out.issue = '全额退款与填写的金额不一致，请确认本次申请金额。';
          else if (out.amount === null)
            out.issue = '订单 ' + out.order + ' 已找到，请补充退款金额或注明全额退款。';
          else if (
            out.amount <= 0 ||
            out.amount > out.paid ||
            Math.abs(out.amount * 100 - Math.round(out.amount * 100)) > 0.00001
          )
            out.issue =
              '请核对退款金额，订单 ' +
              out.order +
              ' 实付 ' +
              out.paid +
              ' 元，退款金额需大于零、不超过实付金额且最多两位小数。';
        }
      }
      port = out.issue ? 'else' : 'out';
      reason =
        out.issue ||
        '已找到订单 ' + out.order + '，申请 ' + out.amount + ' 元在实付 ' + out.paid + ' 元以内。';
      summary = out.issue || out.order + ' · 实付 ' + out.paid + ' 元';
      break;
    }
    case 'policy':
      await io.delay(720);
      out.policy = '退款不超过实付金额，达到核验阈值时检查本次消息的凭证声明';
      summary = '已取得退款规则';
      break;
    case 'items':
      if (!Array.isArray(out.lines)) throw Error('缺少订单明细');
      out.auditItems = out.lines.map(item => ({ name: item.name, amount: item.amount }));
      summary = '整理出 ' + out.auditItems.length + ' 项';
      break;
    case 'audit': {
      if (!out.policy || !out.auditItems?.length) throw Error('缺少退款规则或订单明细');
      out.checked = [];
      let cents = 0;
      for (const [i, item] of out.auditItems.entries()) {
        const status = i + 1 + ' / ' + out.auditItems.length + ' · ' + item.name + ' ' + item.amount + ' 元';
        const show = () => io.node(n, status, scope);
        if (io.event) await io.event(show);
        else show();
        const before = cents / 100;
        await io.delay(720);
        cents += Math.round(item.amount * 100);
        out.checked.push(item.name);
        if (io.iteration)
          await io.iteration(
            frame,
            i + 1,
            out.auditItems.length,
            { item, subtotal: before },
            { checked: [...out.checked], subtotal: cents / 100 }
          );
      }
      if (cents !== Math.round(out.paid * 100)) throw Error('明细合计与实付金额不一致');
      out.checkedTotal = cents / 100;
      summary = out.checked.length + ' 项已核对 · 合计 ' + out.checkedTotal + ' 元';
      break;
    }
    case 'risk': {
      const limit = Number(n.config.limit ?? 100);
      if (!Number.isFinite(limit) || limit < 0 || !Number.isFinite(data.amount))
        throw Error('金额或核验阈值无效');
      const needsEvidence = data.amount >= limit;
      port = needsEvidence ? 'out' : 'else';
      out.decision = needsEvidence ? '待核对凭证' : '已自动通过';
      out.nextAction = needsEvidence ? '' : '请留意后续退款通知。';
      summary =
        data.amount +
        (needsEvidence ? ' ≥ ' : ' < ') +
        limit +
        ' 元 · ' +
        (needsEvidence ? '核对凭证' : '自动通过');
      break;
    }
    case 'evidence': {
      port = out.evidenceDeclared ? 'out' : 'else';
      out.decision = out.evidenceDeclared ? '已自动通过' : '需要补充凭证';
      out.nextAction = out.evidenceDeclared
        ? '请留意后续退款通知。'
        : '请提供商品照片，并附上订单号与退款金额。';
      reason = out.evidenceDeclared
        ? '本次留言声明「' + out.evidencePhrase + '」，满足示例凭证规则。'
        : '本次留言的凭证声明为「' + out.evidencePhrase + '」，转入补充资料。';
      summary = out.decision;
      break;
    }
    case 'review': {
      port = await io.choose(
        n,
        '等待审批 · ' + out.order + ' / ' + out.amount + ' 元',
        [
          ['out', '通过退款'],
          ['else', '退回补充'],
        ],
        scope,
        frame
      );
      out.decision = port === 'out' ? '已通过人工审批' : '已退回补充材料';
      out.nextAction = port === 'out' ? '请留意后续退款通知。' : '请补充商品情况说明或购买凭证。';
      summary = out.decision;
      reason = '人工选择了「' + (port === 'out' ? '通过退款' : '退回补充') + '」。';
      break;
    }
    case 'correction':
      out.replyText = out.issue || '请核对订单信息。';
      summary = out.replyText;
      break;
    case 'triage':
      out.replyText =
        out.category === '撤销咨询'
          ? '需要撤销时，请明确说明撤销退款并提供订单号。'
          : out.category === '物流'
            ? '收到你的物流咨询，请提供订单号以便查询配送进度。'
            : '请说明需要办理的售后事项；如需退款，请提供订单号和金额。';
      summary = out.replyText;
      break;
    case 'reply':
      out.replyText = out.text;
      summary = out.replyText;
      break;
    default:
      return null;
  }
  return { data: out, port, summary, reason };
}
