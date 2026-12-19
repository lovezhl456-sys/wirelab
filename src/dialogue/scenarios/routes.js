// 场景只声明自己能读写的字段和允许执行的动作。退款图仍由原画布单独校验。
export const scenes = {
  refund: {
    name: '退款',
    prefix: 'R',
    fields: ['order', 'caseId', 'amount', 'evidence', 'paused', 'item'],
    actions: [
      'order',
      'amount',
      'apply',
      'progress',
      'withdraw',
      'pause',
      'pick',
      'policy',
      'conflict',
      'withdrawPolicy',
      'editPolicy',
      'outside',
      'blocked',
    ],
    tool: '本地订单与已发布的回执流程',
    end: '生成申请回执或返回已有状态',
    error: '保留原申请并核对资料',
  },
  shipping: {
    name: '物流',
    prefix: 'L',
    fields: ['order', 'number'],
    actions: ['shipping'],
    tool: '本地包裹轨迹 · 只读',
    end: '查到指定包裹及更新时间',
    error: '核对订单、选择包裹或重试',
  },
  exchange: {
    name: '换货',
    prefix: 'X',
    fields: ['order', 'item', 'spec'],
    actions: ['exchange'],
    tool: '本地商品与规格库存',
    end: '明确确认后创建换货单',
    error: '缺货或售后冲突时禁止提交',
  },
  clarify: {
    name: '确认场景',
    prefix: 'Q',
    fields: [],
    actions: ['clarify'],
    tool: '无',
    end: '客户指明要查询的任务',
    error: '不写入任何业务数据',
  },
};
export const faultNames = { normal: '物流正常', slow: '物流延迟', empty: '查无包裹', timeout: '物流超时' };
export const stages = {
  collect: '收集资料',
  identify: '确认对象',
  lookup: '查询结果',
  write: '业务写入',
  reply: '回复',
  confirm: '等待确认',
};
export const servicesVersion = 'local-20261213-v1';
export const products = {
  A2048: [
    { item: '收纳盒', line: 'A2048-1', original: '米白色', specs: { 海盐蓝: 3, 森林绿: 0, 雾灰色: 2 } },
    { item: '文件夹', line: 'A2048-2', original: '透明款', specs: { 海盐蓝: 1, 雾灰色: 0 } },
    { item: '标签纸', line: 'A2048-3', original: '白色', specs: {} },
  ],
  A1024: [
    { item: '笔记本', line: 'A1024-1', original: '黑色', specs: { 海盐蓝: 1, 森林绿: 2 } },
    { item: '便签纸', line: 'A1024-2', original: '黄色', specs: { 雾灰色: 1, 森林绿: 0 } },
  ],
};
export const parcels = {
  A1024: [
    {
      number: 1,
      tracking: 'WL1024-01',
      contents: '笔记本、便签纸',
      status: '在途',
      detail: '已离开杭州转运中心，正发往上海',
      updated: '2026-12-13 09:18',
    },
  ],
  A2048: [
    {
      number: 1,
      tracking: 'WL2048-01',
      contents: '桌面收纳盒',
      status: '已签收',
      detail: '已由收件人签收',
      updated: '2026-12-12 16:25',
    },
    {
      number: 2,
      tracking: 'WL2048-02',
      contents: '文件夹套装、标签纸',
      status: '派送中',
      detail: '已到达南山配送站，正在派送',
      updated: '2026-12-13 10:32',
    },
  ],
};
/** @type {[string, RegExp][]} */
const specs = [
  ['海盐蓝', /蓝/],
  ['森林绿', /绿/],
  ['雾灰色', /灰/],
];
const specChange = /换成|换个|换为|改为|改成|规格|颜色|色|[大小中]号|[大小中]码|红|黄|紫|白|黑/;
export const itemIn = text => text.match(/收纳盒|文件夹|标签纸|笔记本|便签纸/)?.[0];
export const productFor = (order, item) => products[order]?.find(p => p.item === item);
export const exchangeFor = (tasks, order, item) =>
  tasks?.exchanges?.find(x => x.order === order && (!item || x.item === item));

function parcelNumber(text) {
  const token = text.match(
    /(?:包裹|包|快递|第)\s*#?\s*([一二两三四五六七八九十\d]+)|^\s*([一二两三四五六七八九十\d]+)\s*(?:号|个|件|包)?[。！\s]*$/
  );
  if (!token) return;
  const value = token[1] || token[2];
  return value === '两' ? 2 : Number(value) || '零一二三四五六七八九十'.indexOf(value) || -1;
}
const refundWords =
  /退款|取消申请|撤销申请|退钱|退我|退\s*\d|申请[ #]*\d|凭证|照片|到账|继续申请|继续退|退回|补件/;
const vague = /到哪|怎么样|什么情况|进度|状态|怎么样了|好了吗|处理完|办好|如何了/;
const logistics = /物流|包裹|快递|派送|配送|发货|寄到|送到|签收|运单|在途/;
const replace = /换货|换一[件个]|换成|换个|换款|更换|想换|要换|换规格|换颜色|换为|换新|有货|库存|替代款/;
const decline =
  /不(?:想|用|要|再)?换|先别换|取消换货|放弃换货|不用了|算了|不要(?:其他|替代|别的)|拒绝|不接受|不考虑/;
const confirm =
  /^(?:请|好的?[，, ]*)?(?:我已?|现在)?(?:确认|确定|同意)(?:办理|提交|申请|本次|这次|这笔|按此规格)*(?:换货|更换)?(?:申请|单)?[。！!\s]*$/;
const asking = /能否|可以|可不可以|能不能|想问|咨询|有没有|是否|吗|[?？]/;
const choice =
  /^\s*(?:我选|就选|选|是|就要|要|想要|换|改成|换成)?(蓝色?|海盐蓝|绿色?|森林绿|灰色?|雾灰色?|大号|大码|收纳盒|文件夹(?:套装)?|标签纸|笔记本|便签纸)[。!！\s]*$/;
const endTask = /^(?:请)?(?:不用查|不查|结束查询|取消查询|关闭物流|结束物流|取消物流查询)/;
const cancelWord =
  /^(?:请|我想|先|帮我)*(?:撤销|撤回|取消|不用了|算了|结束)(?:一下|这次|刚才的|吧|了)*[。！!\s]*$/;

export function selectScene(input, memory, parsed, { entry = 'auto', fault = 'normal' } = {}) {
  const text = input.normalize('NFKC').trim(),
    tasks = memory.tasks || {},
    fields = memory.fields;
  const last = tasks.focus,
    ship = tasks.shipping,
    swap = tasks.exchange;
  const order = parsed.issue?.includes('一个订单号') ? '' : parsed.order;
  const multi = !!parsed.issue?.includes('一个订单号');
  const item = itemIn(text),
    numbers = parcelNumber(text);
  const isShip = logistics.test(text) || /第[一二两三\d]+(?:个)?包/.test(text);
  const isRefund = refundWords.test(text) || /金额|改退/.test(text) || parsed.amount != null;
  const changeOrder = /(?:换成|换个|换为|更换|切换到|换到)\s*(?:退款|订单|[A-Z]\d{3,})/i.test(text);
  const isSwap = replace.test(text) && !changeOrder;
  const pendingAddress = ship && ship.code === 'order' && order;
  const hasRefund = fields.order?.value || fields.amount || fields.intent?.value === 'apply';
  const explicitStop = /先别退|别退了|不要退|不退了|暂停退款|暂停办理|暂不退|先停/.test(text);
  const askPackage =
    isShip &&
    (!isRefund ||
      explicitStop ||
      /(?:查|问|看).{0,15}(?:物流|快递|包裹|配送|发货)|(?:物流|快递|包裹|配送|发货).{0,8}(?:哪|情况|状态|进度|几时|多久|何时|什么时候)/.test(
        text
      ));
  const cancel = cancelWord.test(text);
  const orderOnly = order && !isRefund && !isSwap && !isShip && !/改|退|撤|申请|元|换成订单|客服/.test(text);
  const scenarioHint =
    last === 'exchange' &&
    !changeOrder &&
    (choice.test(text) ||
      decline.test(text) ||
      confirm.test(text) ||
      (!isRefund && (cancel || specChange.test(text) || !!item || orderOnly)));
  let kind = 'refund',
    why = '识别退款诉求或沿用退款资料';
  if (entry === 'shipping' || entry === 'exchange' || entry === 'refund') {
    kind = entry;
    why = '指定进入' + scenes[entry].name + '流程，跳过自动识别';
  } else if (askPackage || (endTask.test(text) && ship) || (cancel && last === 'shipping')) {
    kind = 'shipping';
    why = '识别到包裹或物流查询';
  } else if (last === 'clarify' && cancel) {
    kind = 'clarify';
    why = '未指定要结束的任务，暂不撤销申请';
  } else if (isSwap || scenarioHint || /^(?:取消换货|不换了|确认换货|不要替代款)/.test(text)) {
    kind = 'exchange';
    why = isSwap ? '识别到换货或库存诉求' : '继续选择换货商品或规格';
  } else if (
    !isRefund &&
    last === 'shipping' &&
    ((numbers != null && !order) || (pendingAddress && orderOnly) || /重试|再查|刷新/.test(text))
  ) {
    kind = 'shipping';
    why = '沿用物流任务中的订单或包裹';
  } else if (!isRefund && !item && !/撤销|继续|金额|改成|改为|[＃#]/.test(text) && vague.test(text)) {
    const candidates = [
      hasRefund && 'refund',
      ship && ship.code !== 'ended' && 'shipping',
      swap && swap.code !== 'ended' && 'exchange',
    ].filter(k => k && (!order || (k === 'refund' ? fields.order?.value : tasks[k].order) === order));
    if (candidates.length > 1) {
      kind = 'clarify';
      why = '有多个可能的任务，先询问查询对象';
    } else if (candidates.length) {
      kind = candidates[0];
      why = '唯一匹配的任务是' + scenes[kind].name;
    }
  }
  if (
    kind === 'refund' &&
    last === 'clarify' &&
    /退款|申请/.test(text) &&
    !parsed.amount &&
    !/撤销|继续|办理/.test(text)
  ) {
    return { kind, entry, why: '已明确查询退款进度', progress: true, order: order || fields.order?.value };
  }
  if (kind === 'refund' && entry === 'refund' && (isShip || isSwap)) {
    kind = 'clarify';
    why = '消息与指定的退款入口不一致，未提交办理';
  }
  const route = { kind, why, entry, order, multi, explicitStop };
  if (kind === 'shipping') {
    const same = !multi && (!order || order === ship?.order);
    const target = multi ? '' : order || ship?.order || (!/另[一外]/.test(text) && fields.order?.value) || '';
    return {
      ...route,
      order: target,
      fault: Object.hasOwn(faultNames, fault) ? fault : 'normal',
      end: endTask.test(text) || cancel,
      number:
        numbers ??
        (same && !order && (!isShip || /重试|再查|这个|这件/.test(text)) ? ship?.parcel?.number : undefined),
    };
  }
  if (kind === 'exchange') {
    const refersRefund = /这件|这个|那件|改成换货|改为换货/.test(text) && hasRefund;
    const target = multi
      ? ''
      : order || (refersRefund ? fields.order?.value : swap?.order) || fields.order?.value || '';
    const prior =
      !multi && (target === swap?.order || swap?.code === 'order') && swap?.code !== 'ended' ? swap : null;
    const names = [...new Set(text.match(/收纳盒|文件夹|标签纸|笔记本|便签纸/g) || [])];
    const selected =
      names.length > 1
        ? ''
        : item ||
          (refersRefund ? fields.item?.value : prior?.item) ||
          (!prior && target === fields.order?.value ? fields.item?.value : '') ||
          '';
    const matches = specs.filter(([, rule]) => rule.test(text));
    const changing = specChange.test(text) && !matches.length;
    const spec =
      matches.length === 1
        ? matches[0][0]
        : matches.length > 1 || changing
          ? ''
          : selected === prior?.item
            ? prior.spec
            : '';
    const submitting = confirm.test(text);
    return {
      ...route,
      order: target,
      item: selected,
      spec,
      decline: cancel || (decline.test(text) && !asking.test(text)),
      submit: submitting,
      offer: submitting && last === 'exchange' && prior?.code === 'offer' ? prior.offer : null,
    };
  }
  return route;
}
export function identifyTask(route, fields, tasks, round, fresh = false) {
  const { kind } = route,
    prior = tasks?.[kind];
  const order = route.order || (kind === 'refund' && !route.multi ? fields.order?.value : '') || '';
  const same = prior && !fresh && (!prior.order || prior.order === order);
  const taskId = same ? prior.id : scenes[kind].prefix + round;
  return { ...route, order, taskId, request: taskId + '@' + round };
}

export function taskStrategy(tasks) {
  const kind = tasks?.focus,
    current = tasks?.[kind];
  if (kind === 'shipping')
    return {
      goal: '查清包裹进度，保留其他售后任务',
      stages: ['确认订单', '读取物流', '说明进度'],
      focus: current?.status || '读取包裹轨迹',
      guidance: '只使用包裹记录和更新时间。查询失败可重试，不改变退款或换货。',
      askPriority: 'order',
    };
  if (kind === 'exchange')
    return {
      goal: '协助客户更换指定商品',
      stages: ['确认商品', '核对库存和售后冲突', '确认后换货'],
      focus: current?.status || '了解目标规格',
      guidance: '库存和冲突以工具为准，明确确认后才能提交，不自动转退款。',
      askPriority: 'order',
    };
  if (kind === 'clarify')
    return {
      goal: '确认客户要继续哪件事',
      stages: ['澄清查询对象', '返回指定任务'],
      focus: '等待客户选择',
      guidance: '请客户选择退款或物流，暂不办理。',
      askPriority: 'order',
    };
}

// 只投影客服已得到的场景事实，避免把报价令牌与未披露的资料带入界面。
export function serviceFields(tasks) {
  if (!tasks) return {};
  const { shipping, exchange } = tasks;
  const known = {};
  const collect = (key, title, data) => {
    for (const [name, value] of Object.entries(data)) {
      if (value != null && value !== '') {
        const label = title + ' · ' + name;
        known[label] = { value, round: key.origins?.[label] ?? key.round };
      }
    }
  };
  if (shipping)
    collect(shipping, '物流', {
      任务: shipping.id,
      订单: shipping.order,
      进度: shipping.status,
      包裹: shipping.parcel?.number,
      运单: shipping.parcel?.tracking,
      更新时间: shipping.parcel?.updated,
    });
  if (exchange)
    collect(exchange, '换货', {
      任务: exchange.id,
      订单: exchange.order,
      商品: exchange.item,
      规格: exchange.spec,
      状态: exchange.status,
      可用库存: exchange.available,
      关联退款: exchange.conflictId ? '#' + exchange.conflictId : null,
    });
  for (const x of tasks.exchanges || [])
    collect(x, x.id, { 商品: x.item, 款式: x.spec, 剩余库存: x.remaining });
  return known;
}

// 日志和记忆共用一份字段差异。重复查询不会把旧事实标记为本轮才获知。
export function serviceUpdate(before, after, kind) {
  const previous = serviceFields(before),
    next = serviceFields(after),
    delta = [],
    origins = {};
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    const a = previous[key],
      b = next[key];
    if (a?.value !== b?.value) delta.push({ key, before: a?.value, after: b?.value });
    else if (key.startsWith(scenes[kind].name + ' · ') && before[kind]?.id === after[kind]?.id)
      origins[key] = a.round;
  }
  return { tasks: { ...after, [kind]: { ...after[kind], origins } }, delta };
}

export const examples = [
  { label: '提出退款', text: '收纳盒有裂痕，我想退 180 元，还没提供照片。' },
  { label: '补充订单号', text: '订单号是 A2048，先按刚才说的金额处理。' },
  { label: '补交凭证', text: '刚才那笔的破损照片已上传，请继续处理。' },
  { label: '追问进度', text: '刚才那笔退款到哪了？' },
];
