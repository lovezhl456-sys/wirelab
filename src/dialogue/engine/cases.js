// 会话内的申请以编号区分。静态订单只提供初始值，不能覆盖已经变更的状态。
export function withSample(cases, order, record) {
  if (!record?.refund || cases.some(c => c.order === order && c.seed)) return cases;
  return [
    ...cases,
    {
      id: cases.length + 1,
      order,
      ...record.refund,
      seed: true,
      initial: { order, id: cases.length + 1, ...record.refund },
    },
  ];
}

export function saveCase(cases, current, result, fields, round, origins, request) {
  const status = result.decision || result.refundStatus;
  if (!status) return { cases };
  const item = {
    ...current,
    id: current?.id ?? cases.length + 1,
    order: result.order,
    amount: result.amount,
    status,
    canWithdraw: result.decision ? status === '需要补充凭证' : status !== '已撤销' && !!current?.canWithdraw,
  };
  if (result.decision) {
    item.request = request;
    if (fields.item) item.item = fields.item;
    item.origins = origins;
    item.full = !!fields.full;
    item.evidence = fields.evidence;
  }
  if (status !== current?.status) item.changedAt = round;
  return {
    cases: current ? cases.map(c => (c.id === item.id ? item : c)) : [...cases, item],
    caseId: item.id,
  };
}

// 先识别办理许可，再处理资料。凭证声明不代表客户同意恢复办理。
export function permission(text, paused) {
  const stop =
    /(?:暂停|暂缓|先停|停一下|不退了|不办了|停止办理|停止处理|(?:先)?(?:别|不要|暂不|不用|不想|不再)(?:再|继续|帮我|给我|申请|办理)*退|(?:先别|暂不|不要|不用)(?:继续)?(?:处理|办理|申请))/.test(
      text
    );
  const resume = /(?:继续|恢复|接着)(?:帮我|给我)?(?:处理|申请|办|退|核验)|^(?:请)?继续[吧啊。！!]*$/.test(
    text.replace(/(?:别|不|不要|不用)继续/g, '')
  );
  const revoke = /(?:撤销|取消|撤回|终止|作废)(?:(?!订单|配送|发货)|订单\s*[a-z]{0,4}\d{3,}\s*的?退款)/i.test(
    text
  );
  const consult =
    revoke &&
    /(?:能否|可以|能不能|怎么|如何|是否|可否|想问|咨询|不想|不需要|不能|不要|不用|别|无需|能撤销|能取消|可撤销|可取消|想了解|条件|后果|[?？]|吗)/.test(
      text
    );
  if (revoke && /(?:成功|了吗|了没|是否已经|已经撤销|之前撤销)/.test(text) && !stop) return 'progress';
  const cancel = revoke && !consult;
  const apply = /(?:^|[，,。；]|但是|还是)\s*(?:帮我|我要|想|请|现在)(?:申请退款|退款|退钱)/.test(text);
  if ((stop && (resume || cancel || apply)) || ((resume || apply) && cancel)) return 'conflict';
  if (stop) return 'pause';
  if (consult) return 'withdrawPolicy';
  if (cancel) return 'withdraw';
  if (resume && !/(?:能否|可以|能不能|如何|[?？]|吗)/.test(text)) return 'resume';
  if (paused) return 'held';
}

export const changingAmount = text => /(?:改(?:成|为|退)|更正|调整|改一下|修改)/.test(text);
export const newApplication = text =>
  /另(?:外)?(?:开|办|申请)?一笔|再(?:办|开|申请)一笔|新的一笔|重新申请|新申请/.test(text);

export function chooseCase(text, observation, previous, cases) {
  const { facts, intent } = observation;
  const normalized = text.normalize('NFKC');
  const ids = [...new Set([...normalized.matchAll(/#\s*(\d+)/g)].map(m => Number(m[1])))];
  const requested = normalized.includes('#');
  const order = facts.order || (requested && previous.pickOrder) || previous.order;
  const list = cases.filter(c => c.order === order);
  const active = list.find(c => c.id === previous.caseId);
  const selected = list.find(c => c.id === ids[0]);
  const editing = intent === 'apply' && (changingAmount(text) || observation.confirmEdit);
  function pick(remember = false) {
    const amount = remember && editing ? facts.amount : null;
    const prefix =
      amount != null ? '金额暂未更正。请选择要改为 ' + amount + ' 元的申请' : '请选择要处理的申请';
    return {
      pickOrder: order,
      pickAmount: amount,
      prompt: list.length
        ? prefix +
          '，回复编号（如 #' +
          list[0].id +
          '）。' +
          list.map(c => '#' + c.id + ' · ' + c.amount + ' 元 · ' + c.status).join('，')
        : '当前订单没有匹配的申请，请核对订单和申请编号。如需另办，请说明「新申请」。',
    };
  }
  function use(item) {
    const changed = (facts.amount != null && facts.amount !== item.amount) || (facts.full && !item.full);
    if (changed && (intent === 'progress' || intent === 'withdraw')) return pick();
    if (intent === 'apply' && item.status !== '需要补充凭证' && (editing || changed)) {
      return {
        prompt:
          '申请 #' +
          item.id +
          ' 已是「' +
          item.status +
          '」，无法直接更改金额。未另建申请。如需另办，请说明「新申请」。',
      };
    }
    return { current: item };
  }
  if (requested) return ids.length === 1 && selected ? use(selected) : pick();
  if (intent === 'progress' || intent === 'withdraw') {
    const match = facts.amount == null ? list : list.filter(c => c.amount === facts.amount);
    const current = match.find(c => c === active) || (match.length === 1 ? match[0] : null);
    return !current && list.length ? pick() : { current };
  }
  if (intent !== 'apply') return { current: active };
  if (newApplication(text)) {
    const repeat = list.findLast(c => c.request === text && c.status !== '已撤销');
    return repeat ? use(repeat) : { fresh: true };
  }
  // 更正中的金额是新值，不能拿它反查原申请，更不能因此新建。
  const reference = editing || /刚才|那笔|原来那|补交|补传|继续|恢复|接着/.test(text);
  const changeOrder = /换成订单|换个订单|切换到|改用订单/.test(text);
  if (
    reference &&
    !active &&
    !changeOrder &&
    (list.length || previous.caseId || (editing && previous.intent !== 'apply'))
  ) {
    const pending = list.filter(c => c.status === '需要补充凭证');
    return pending.length === 1 ? use(pending[0]) : pick(pending.length > 1);
  }
  if (active?.seed && !reference) return { fresh: true };
  if (active) return use(active);
  const matches = list.filter(c => !c.seed && c.status !== '已撤销' && c.amount === facts.amount);
  if (matches.length > 1) return pick();
  if (matches.length) return use(matches[0]);
  if (list.some(c => !c.seed) && !/(?:申请退款|我要退|想退)/.test(text)) return pick();
  return {};
}
