import {
  identifyTask,
  itemIn,
  selectScene,
  taskStrategy,
  scenes,
  serviceUpdate,
  exchangeFor,
} from '../scenarios/routes.js';
import { permission, chooseCase, changingAmount, newApplication } from './cases.js';
import { requestFields, intentFields } from '../../workflow/refund/steps.js';

export const fieldNames = {
  request: '本轮请求',
  taskId: '任务编号',
  number: '包裹编号',
  spec: '目标规格',
  item: '退款商品',
  focusTask: '当前任务',
  shipping: '物流任务',
  exchange: '换货任务',
  intent: '当前诉求',
  order: '订单号',
  amount: '退款金额',
  full: '全额退款',
  evidence: '凭证声明',
  caseId: '申请编号',
  paused: '暂停办理',
  next: '下一步',
  receipt: '最近处理结果',
  pickOrder: '待选申请的订单',
  pickAmount: '待确认的更正金额',
};
export const intents = {
  apply: '申请退款',
  progress: '查询退款进度',
  withdraw: '撤销退款',
  pause: '暂停办理',
  policy: '退款咨询',
  shipping: '查询物流',
  exchange: '申请换货',
  clarify: '确认场景',
  outside: '其他订单咨询',
  editPolicy: '咨询金额更正',
};
export const stepLabels = {
  order: '补充订单号',
  amount: '补充退款金额',
  apply: '执行退款核验',
  progress: '查询进度',
  shipping: '查询包裹轨迹',
  exchange: '办理换货',
  clarify: '确认查询对象',
  blocked: '核对售后冲突',
  outside: '说明服务范围',
  editPolicy: '说明更正方式',
  withdraw: '核对撤销申请',
  policy: '回复规则',
  pause: '暂停办理',
  conflict: '确认办理意愿',
  withdrawPolicy: '说明撤销条件',
  pick: '确认申请编号',
  repeat: '沿用已有申请',
};
export const strategyFields = {
  goal: '会话目标',
  stages: '处理阶段',
  focus: '当前重点',
  guidance: '沟通策略',
  askPriority: '优先追问',
  source: '策略来源',
};
export const emptyMemory = () => ({ version: 0, fields: {}, strategy: null });
function readOnlyTopic(text, parsed, recognised, action, intent, isProgress, previousOrder) {
  const otherOrder = parsed.order && previousOrder && parsed.order !== previousOrder;
  const stop = action === 'pause' || action === 'conflict';
  const question = kind => ({
    intent: kind,
    query: { kind, order: parsed.issue ? '' : parsed.order },
    facts: stop ? { paused: true } : {},
  });
  if (
    changingAmount(text) &&
    /(?:可以|能否|能不能|怎么|如何|如果|假如|假设|咨询|不想|先别|不要|不用|是否|吗|[?？])/.test(text)
  )
    return question('editPolicy');

  // 非退款话题和暂停期间提到的其他订单都不能替换待办理的目标。
  if (!recognised && /收货地址|改地址|换货|发票|订单状态|订单详情/.test(text)) return question('outside');
  if (!otherOrder) return;
  if ((stop || action === 'held') && intent !== 'progress') return question('outside');
  const direct =
    recognised ||
    isProgress ||
    action ||
    changingAmount(text) ||
    newApplication(text) ||
    /[#＃]|换成订单|切换到|改用订单/.test(text);
  if (!direct) return question('outside');
}

function factsFrom(text, memory, parsed) {
  const detected = intentFields(text);
  const earlier = memory.fields.intent?.value;
  const recognised = {
    退款: 'apply',
    查询退款进度: 'progress',
    撤销退款: 'withdraw',
    撤销咨询: 'policy',
  }[detected.category];
  const isPolicy = /(?:什么条件|什么规则|怎么申请|如何申请|退款规则|退款条件)/.test(text);
  const inContext =
    !!earlier &&
    (parsed.order ||
      parsed.amount !== null ||
      detected.evidencePhrase !== '未提及' ||
      /继续|刚才|这笔|改成|改为/.test(text));
  const isProgress =
    !!(earlier || parsed.order) &&
    /(?:进度|什么时候到账|到哪了|现在怎么样了|退款(?:了)?多少(?:元|钱)|退款金额是(?:多少|几))/.test(text);
  const isFollowup =
    !!earlier &&
    earlier !== 'withdraw' &&
    (detected.evidencePhrase !== '未提及' || /继续处理|接着办/.test(text));
  const isCorrection = !!earlier && /^不是[，, ]/.test(text);
  const facts = {};
  if (!parsed.issue?.includes('一个订单号') && parsed.order) facts.order = parsed.order;
  if (parsed.amount !== null) {
    facts.amount = parsed.amount;
    facts.full = false;
  }
  if (parsed.full) {
    facts.amount = null;
    facts.full = true;
  }
  if (detected.evidencePhrase !== '未提及')
    facts.evidence = detected.evidenceDeclared ? '已声明提交' : '尚未提交';
  let intent = recognised || (inContext ? earlier : 'policy');
  if (isPolicy) intent = 'policy';
  else if (isProgress) intent = 'progress';
  else if ((isFollowup || isCorrection) && !['progress', 'withdraw'].includes(recognised)) intent = 'apply';
  const action = permission(text, memory.fields.paused?.value);
  const topic = readOnlyTopic(
    text,
    parsed,
    recognised,
    action,
    intent,
    isProgress,
    memory.fields.order?.value
  );
  if (topic) return topic;
  const confirmEdit =
    memory.fields.pickAmount &&
    /^\s*(?:确认|选择|申请|编号|退款申请|选|就)*\s*[#＃]\s*\d+[。！!\s]*$/.test(text);
  if (confirmEdit) {
    facts.order = memory.fields.pickOrder?.value;
    facts.amount = memory.fields.pickAmount.value;
    facts.full = false;
  }
  if (action === 'pause' || action === 'conflict') {
    facts.paused = true;
    intent = action;
  } else if (action === 'withdraw' || action === 'withdrawPolicy' || action === 'progress') intent = action;
  else if (action === 'resume') {
    facts.paused = false;
    intent = 'apply';
  } else if (action === 'held' && !isPolicy && intent !== 'progress') intent = 'pause';
  else if (confirmEdit || (changingAmount(text) && (parsed.amount != null || parsed.full) && !isProgress))
    intent = 'apply';
  else if (/[#＃]\s*\d+/.test(text) && !recognised) intent = 'progress';
  else if (earlier === 'withdraw' && !recognised && memory.fields.order) intent = 'progress';
  if (intent === 'policy' || intent === 'withdrawPolicy')
    return {
      facts: parsed.order && !parsed.issue ? { order: parsed.order } : {},
      intent,
      policyQuestion: isPolicy,
    };
  return {
    facts: parsed.issue ? { paused: facts.paused } : facts,
    intent,
    confirmEdit: !!confirmEdit,
    issue: parsed.issue || '',
    policyQuestion: isPolicy,
  };
}
function updateMemory(memory, changes, round, remove = [], origins = {}) {
  const fields = { ...memory.fields },
    delta = [];
  for (const key of remove) {
    if (fields[key] && changes[key] == null) {
      delta.push({ key, before: fields[key].value });
      delete fields[key];
    }
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value == null) continue;
    const previous = fields[key];
    if (previous?.value === value && !remove.includes(key)) continue;
    fields[key] = { value, round: origins[key] ?? round };
    delta.push({ key, before: previous?.value, after: value });
  }
  return { memory: { ...memory, version: memory.version + Number(delta.length > 0), fields }, delta };
}

export const valuesOf = memory =>
  Object.fromEntries(Object.entries(memory.fields).map(([key, entry]) => [key, entry.value]));
const stages = ['收集订单号与退款金额', '核对订单与凭证', '告知结果并跟踪进度'];
const priorities = ['order', 'amount'];
const limits = { goal: 100, guidance: 360 };
// 为 24 轮常规对话保留写入与反馈，限制同一轮反复切换模式产生的记录。
const maxPlanEntries = 144;

function localStrategy(fields, execution) {
  const { order, amount, full, receipt, intent } = fields;
  const goal = order ? '协助处理订单 ' + order + ' 的退款' : '协助客户完成退款并明确后续进度';
  let guidance = '先了解客户诉求。申请退款时逐步收集订单号、金额与凭证，沿用已确认的信息。';
  let focus = '了解诉求与收集资料';
  if (fields.paused) {
    focus = '暂停办理';
    guidance = '只记录客户补充的资料，等待明确同意继续。查询和撤销单独判断。';
  } else if (intent === 'apply' && !order) {
    focus = '补齐订单号';
    guidance = '先询问订单号，保留已说明的退款金额和凭证状态。';
  } else if (intent === 'apply' && amount === undefined && !full) {
    focus = '补齐退款金额';
    guidance = '复用已确认的订单号，询问退款金额或是否全额退款。';
  } else if (receipt === '需要补充凭证') {
    focus = '等待补交凭证';
    guidance = '保留订单号和金额，引导客户补交能看清问题的照片，补齐后继续核验。';
  } else if (receipt) {
    focus = '跟进处理结果';
    guidance = '使用工作流已返回的结果说明当前状态，并根据客户后续诉求跟进。';
  } else if (intent === 'progress' || intent === 'withdraw') {
    focus = intents[intent];
    guidance = '以现有订单号查询状态，按实际工作流结果告知客户。';
  } else if (order && (amount !== undefined || full)) {
    focus = '核对订单与凭证';
    guidance = '资料已足以尝试核验，先确认工作流结果，再决定补件或答复。';
  }
  if (execution?.action === 'ask' && execution.step === 'order' && !order) focus = '等待客户提供订单号';
  if (execution?.action === 'ask' && execution.step === 'amount' && amount === undefined && !full)
    focus = '等待客户补充金额';
  return { goal, stages, focus, guidance, askPriority: 'order' };
}

function strategyFrom(value) {
  const brief = (value, length) => (typeof value === 'string' ? value.trim().slice(0, length) : '');
  const goal = brief(value?.goal, limits.goal),
    focus = brief(value?.focus, 100),
    guidance = brief(value?.guidance, limits.guidance);
  const stages = Array.isArray(value?.stages)
    ? value.stages
        .slice(0, 5)
        .map(s => brief(s, 80))
        .filter(Boolean)
    : [];
  if (!goal || !focus || !guidance || !stages.length || !priorities.includes(value?.askPriority))
    throw Error('规划模型返回的会话策略不完整。');
  return { goal, stages, focus, guidance, askPriority: value.askPriority };
}

export class ConversationPlanner {
  /** @param {{memory?:ReturnType<typeof emptyMemory>, cases?:object[], log?:object[],
   * fixedPriority?:string, execution?:{action?:string,step?:string,summary?:string,outcome?:string},
   * topic?:string, history?:()=>object[], onChange?:(planner:ConversationPlanner)=>void}} [options] */
  constructor(options = {}) {
    const {
      memory = emptyMemory(),
      cases = [],
      log = [],
      fixedPriority,
      execution,
      topic,
      history = () => [],
      onChange = _planner => {},
    } = options;
    this.memory = memory;
    this.fixedPriority = fixedPriority;
    this.execution = execution;
    this.topic = topic;
    this.cases = cases;
    this.log = log;
    this.history = history;
    this.onChange = onChange;
    this.sequence = log.at(-1)?.id || 0;
    this.generation = 0;
  }
  get snapshot() {
    return this.memory;
  }
  get busy() {
    return !!this.job;
  }
  notify() {
    this.onChange(this);
  }
  record(entry) {
    const opening = this.log[0];
    const saved = { id: ++this.sequence, at: performance.timeOrigin + performance.now(), ...entry };
    const entries = [...this.log, saved];
    this.log =
      entries.length > maxPlanEntries && opening?.round === 0
        ? [opening, ...entries.slice(1 - maxPlanEntries)]
        : entries.slice(-maxPlanEntries);
    this.notify();
    return saved;
  }
  start(round = 0) {
    if (!this.memory.strategy) this.schedule(round, round ? '恢复会话' : '会话开始');
  }
  setModel(call, round = 0) {
    this.call = call;
    this.job?.abort();
    this.schedule(round, call ? (round ? '启用规划模型' : '会话开始') : '切换为本地规划');
  }
  stop() {
    this.stopped = true;
    this.pending = null;
    this.job?.abort();
  }
  observeCustomer(input, round, options = {}) {
    const previous = valuesOf(this.memory),
      parsed = requestFields(input);
    const route = selectScene(input, this.memory, parsed, options);
    const service = route.kind !== 'refund';
    const observation = service
      ? {
          intent: route.kind,
          query: { kind: route.kind, order: route.order },
          facts: route.explicitStop ? { paused: true } : {},
        }
      : factsFrom(input, this.memory, parsed);
    if (route.progress && !service) observation.intent = 'progress';
    if (!service && observation.intent === 'apply' && itemIn(input)) observation.facts.item = itemIn(input);
    this.amountFirst = /(?:先问金额|先说金额|找不到订单号|稍后.{0,3}订单号)/.test(input);
    const selection =
      observation.issue || observation.query ? {} : chooseCase(input, observation, previous, this.cases);
    const { current, fresh } = selection;
    let { prompt } = selection;
    const { intent, facts } = observation;
    const target = this.cases.find(c => c.id === previous.caseId);
    const open =
      previous.paused || target?.status === '需要补充凭证' || (!target && previous.intent === 'apply');
    const order = facts.order || current?.order || previous.order;
    const switchedOrder = !!(order && previous.order && order !== previous.order);
    const querying = ['progress', 'policy', 'withdrawPolicy'].includes(intent);
    // 查询另一单或另一笔申请，只给本轮工作流独立的查询条件。
    const inspectOther = target && switchedOrder && !current;
    const retainOpen =
      open &&
      (intent === 'progress' ||
        switchedOrder ||
        (current && current !== target) ||
        (!previous.order && order));
    if (querying && (inspectOther || retainOpen)) {
      observation.query = { kind: intent, order, caseId: current?.id };
    }
    const item = facts.item || current?.item || (!switchedOrder && !fresh ? previous.item : null);
    const trade = exchangeFor(this.memory.tasks, order, item);
    if (intent === 'apply' && trade && !prompt)
      prompt =
        '订单 ' + order + ' 的' + trade.item + '已有换货单 ' + trade.id + '。请先核对该笔售后，未提交退款。';
    if (intent === 'apply' && current?.item && facts.item && current.item !== facts.item && !fresh)
      prompt = '原申请关联' + current.item + '。请核对商品，另办退款请明确说明新申请。';
    if (prompt) observation.prompt = prompt;
    const preserve = prompt || observation.query || observation.issue;
    /** @type {Record<string, string | number | boolean>} */
    const changes = preserve ? (facts.paused ? { paused: true } : {}) : { ...facts };
    if (prompt) {
      changes.pickOrder = selection.pickOrder;
      changes.pickAmount = selection.pickAmount;
    }
    if (!preserve) {
      if (current) changes.order = current.order;
      if (!['policy', 'withdrawPolicy'].includes(intent))
        changes.intent = intent === 'conflict' ? 'pause' : intent;
    }
    const switched = !!(changes.order && previous.order && changes.order !== previous.order);
    const reset = !preserve && (switched || fresh || (current && current.id !== previous.caseId));
    const remove = reset
      ? ['amount', 'full', 'evidence', 'receipt', 'caseId', 'item']
      : changes.full
        ? ['amount']
        : [];
    if (!service && !changes.pickOrder) remove.push('pickOrder');
    if (!service && changes.pickAmount == null) remove.push('pickAmount');
    const origins = {};
    if (current && reset) {
      Object.assign(changes, { caseId: current.id, receipt: current.status });
      for (const key of ['amount', 'full', 'evidence', 'item']) {
        if (changes[key] != null) continue;
        changes[key] = current[key];
        origins[key] = current.origins?.[key];
      }
    }
    if (
      observation.intent === 'apply' &&
      !reset &&
      ['amount', 'full', 'evidence'].some(key => changes[key] !== undefined && changes[key] !== previous[key])
    )
      remove.push('receipt');
    const write = updateMemory(this.memory, changes, round, remove, origins);
    const prior = this.memory.tasks || {};
    observation.route = identifyTask(route, write.memory.fields, prior, round, fresh);
    const { kind, taskId, request } = observation.route;
    const tasks = { ...prior, focus: kind, request };
    if (!service && !observation.query)
      tasks.refund = { id: taskId, order: write.memory.fields.order?.value };
    if (service || (prior.focus && prior.focus !== kind)) {
      const from = prior.focus && prior[prior.focus]?.id;
      if (!write.delta.length) write.memory.version++;
      if (from !== taskId)
        write.delta.push({
          key: 'focusTask',
          before: from && from + ' · ' + scenes[prior.focus].name,
          after: taskId + ' · ' + scenes[kind].name,
        });
      else write.delta.push({ key: 'request', before: prior.request, after: request });
    }
    this.memory = { ...write.memory, tasks };
    const topic =
      observation.issue || (observation.policyQuestion || observation.query || prompt ? input : '');
    const newTopic = !!topic && topic !== this.topic;
    if (write.delta.length || newTopic) this.topic = topic;
    if (write.delta.length) {
      const reason = service ? route.why : switched ? '客户更换订单' : '客户提供新资料或诉求';
      observation.write = this.record({
        kind: 'facts',
        round,
        reason,
        delta: write.delta,
        version: this.memory.version,
      });
      this.schedule(round, reason);
    } else if (newTopic)
      this.schedule(
        round,
        observation.query
          ? '只读查询，保留办理目标'
          : observation.issue || prompt
            ? '资料待确认'
            : '客户询问规则'
      );
    return { ...observation, input, delta: write.delta, current, cases: this.cases };
  }
  observeExecution(result, round) {
    if (!result) return;
    if (result.request && this.memory.tasks?.request !== result.request) {
      this.record({
        kind: 'superseded',
        round,
        reason: '原任务已切换，结果仅保留在原轮次',
        request: result.request,
      });
      return;
    }
    const last = this.execution;
    if (result.cases) this.cases = result.cases;
    const { step, action, summary, outcome } = result;
    this.execution = { step, action, summary, outcome };
    const write = updateMemory(
      this.memory,
      result.query ? {} : { receipt: outcome, caseId: result.caseId },
      round
    );
    const effect = result.effect;
    if (effect && this.memory.tasks[effect.kind]?.request !== effect.request) {
      const {
        taskId,
        request,
        kind,
        order,
        item,
        spec,
        status,
        code,
        offer,
        parcel,
        available,
        record,
        conflictId,
      } = effect;
      const task = {
        id: taskId,
        request,
        order,
        item,
        spec,
        status,
        round,
        code,
        offer,
        parcel,
        available,
        record,
        conflictId,
      };
      const tasks = { ...this.memory.tasks, [kind]: task };
      if (code === 'created') tasks.exchanges = [...(tasks.exchanges || []), record];
      const changed = serviceUpdate(this.memory.tasks, tasks, kind);
      write.memory = { ...write.memory, tasks: changed.tasks, version: write.memory.version + 1 };
      write.delta.push(...changed.delta);
    }
    this.memory = write.memory;
    if (write.delta.length)
      this.record({
        kind: 'facts',
        round,
        reason: '收到工作流结果',
        delta: write.delta,
        version: this.memory.version,
      });
    const changes = [...write.delta];
    if (result.step !== last?.step)
      changes.push({ key: 'step', before: stepLabels[last?.step], after: stepLabels[result.step] });
    if (result.outcome !== last?.outcome && !write.delta.length)
      changes.push({ key: 'outcome', before: last?.outcome, after: result.outcome });
    if (!result.outcome && result.action !== last?.action)
      changes.push({ key: 'action', before: last?.summary, after: result.summary });
    if (changes.length) {
      const feedback = this.record({
        kind: 'feedback',
        round,
        reason: '工作流反馈',
        summary: result.outcome || result.summary || '工作流进展触发重新规划',
        step: stepLabels[result.step],
        outcome: result.outcome,
        action: result.action && result.summary,
        changes,
      });
      this.schedule(round, '工作流反馈', feedback.id);
    }
  }
  receiveShipment(result, round) {
    const { request, taskId, parcel, code, status, active } = result;
    if (active && this.memory.tasks.shipping?.request === request) {
      const tasks = this.memory.tasks;
      const updated = serviceUpdate(
        tasks,
        { ...tasks, shipping: { ...tasks.shipping, code, status, parcel } },
        'shipping'
      );
      this.memory = { ...this.memory, version: this.memory.version + 1, tasks: updated.tasks };
      this.record({
        kind: 'facts',
        round,
        reason: '包裹查询返回',
        version: this.memory.version,
        delta: updated.delta,
      });
      this.schedule(round, '物流轨迹已返回');
    } else {
      this.record({
        kind: 'delivery',
        round,
        request,
        reason: taskId + ' 返回 · 已归入原查询，未覆盖当前任务',
        summary: result.reply,
      });
    }
  }
  commit(strategy, trigger, remote = null) {
    const previous = this.memory.strategy;
    const next = { ...strategy, source: remote ? 'model' : 'local' };
    const delta = Object.keys(strategyFields).flatMap(key => {
      const before = previous?.[key],
        after = next[key];
      const same = key === 'stages' ? JSON.stringify(before) === JSON.stringify(after) : before === after;
      return same ? [] : [{ key, before, after }];
    });
    if (delta.length) {
      this.memory = {
        ...this.memory,
        version: this.memory.version + 1,
        strategy: {
          ...next,
          revision: (previous?.revision || 0) + 1,
          round: trigger.round,
        },
      };
    }
    this.record({
      kind: 'strategy',
      ...trigger,
      updated: !!delta.length,
      delta,
      strategy: this.memory.strategy,
      version: this.memory.version,
      remote,
    });
  }
  schedule(round, reason, feedbackId) {
    if (this.stopped) return;
    const trigger = { round, reason, sequence: ++this.generation, task: this.memory.tasks?.request };
    if (feedbackId) trigger.feedbackIds = [feedbackId];
    if (!this.call) {
      this.pending = null;
      const fields = valuesOf(this.memory);
      const strategy = taskStrategy(this.memory.tasks) || localStrategy(fields, this.execution);
      if (this.fixedPriority) {
        if (this.memory.strategy) return;
        strategy.askPriority = this.fixedPriority;
        strategy.guidance = '按固定顺序补齐资料，再按退款规则执行。';
      } else if (
        this.amountFirst &&
        fields.intent === 'apply' &&
        !fields.order &&
        fields.amount == null &&
        !fields.full &&
        !fields.paused
      ) {
        strategy.askPriority = 'amount';
        strategy.focus = '先确认退款金额';
        strategy.guidance = '客户暂时不便提供订单号，先问金额，再补订单号。';
      }
      this.commit(strategy, trigger);
      return;
    }
    if (this.pending) {
      trigger.reason = [...new Set([...this.pending.reason.split('、'), reason])].join('、');
      const feedbackIds = [...(this.pending.feedbackIds || []), ...(trigger.feedbackIds || [])];
      if (feedbackIds.length) trigger.feedbackIds = feedbackIds;
    }
    this.pending = trigger;
    if (!this.job) void this.drain();
    else this.notify();
  }
  async drain() {
    while (this.pending && !this.stopped) {
      const trigger = this.pending,
        job = new AbortController();
      this.pending = null;
      this.job = job;
      this.activeTrigger = trigger;
      this.notify();
      let remote = null;
      try {
        const recent = this.history().slice(-6);
        remote = await this.call(
          {
            trigger: { reason: trigger.reason, round: trigger.round, task: trigger.task },
            memory: this.memory,
            recentConversation: recent.map(({ round, input, reply }, i) => ({
              round,
              input: input.slice(0, i === recent.length - 1 ? 600 : 250),
              reply: reply?.slice(0, 220),
            })),
            latestWorkflow: this.execution,
          },
          job.signal
        );
        job.signal.throwIfAborted();
        if (trigger.sequence !== this.generation || trigger.task !== this.memory.tasks?.request) {
          this.record({ kind: 'superseded', ...trigger, remote });
        } else this.commit(strategyFrom(remote.value), trigger, remote);
      } catch (error) {
        if (!job.signal.aborted && trigger.sequence === this.generation)
          this.record({ kind: 'error', ...trigger, message: error.message, remote: error.remote || remote });
      } finally {
        this.job = null;
        this.activeTrigger = null;
        if (!this.stopped) this.notify();
      }
    }
  }
}
