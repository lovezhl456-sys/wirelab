import { runService } from '../scenarios/services.js';
export { deliverShipment } from '../scenarios/services.js';
import { scenes, exchangeFor } from '../scenarios/routes.js';
import { runNodes, executionDelay } from '../../workflow/runner.js';
import { dialogueTrace, threshold, task } from '../../workflow/refund/binding.js';
import { withSample, saveCase } from './cases.js';
import { readFixture } from '../../workflow/refund/steps.js';
import { refundGraph } from '../../workflow/refund/flow.js';

import { fieldNames, stepLabels, valuesOf } from './planner.js';

export { examples } from '../scenarios/routes.js';

function allowedSteps(intent, fields, issue) {
  if (['policy', 'pause', 'conflict', 'withdrawPolicy', 'outside', 'editPolicy'].includes(intent))
    return [intent];
  if (issue) return [issue.includes('订单号') ? 'order' : 'amount'];
  const missing = [];
  if (!fields.order) missing.push('order');
  if (intent === 'apply' && fields.amount === undefined && !fields.full) missing.push('amount');
  return missing.length ? missing : [intent];
}
const option = (id, label, reply) => ({ id, label, reply });

async function execute(step, context, observation, signal, graph, nodes, round, origins, fast, refundOrders) {
  const { order, amount, full, evidence } = context;
  const { issue, prompt } = observation;
  const messages = {
    editPolicy:
      (context.paused ? '已保持暂停。' : '') +
      '待补凭证的申请可以更正金额。请明确说出要修改的申请编号和金额，本次未更改申请。',
    outside:
      (context.paused ? '已保持暂停。' : '') +
      '当前支持退款、物流和换货。没有变更已有售后，请说明要继续的任务。',
    pause: '已暂停办理。补充资料不会自动继续，也不会撤销已提交的申请。需要恢复时请说「继续申请」。',
    conflict: '已暂停。请确认是继续申请，还是保持暂停？',
    withdrawPolicy: '审核中或待补凭证的申请可以撤销。已自动通过的申请无法撤销。本次仅咨询，未变更申请。',
    pick: prompt,
    policy:
      '可以帮你申请退款、补交凭证或查询进度。请告诉我订单号和退款金额。样本中，申请金额不得超过实付金额，满 ' +
      threshold(graph) +
      ' 元需要核对凭证。',
  };
  if (messages[step]) return { options: [option('explain', stepLabels[step], messages[step])] };
  if (step === 'order' || step === 'amount') {
    const question =
      issue ||
      (step === 'order' ? '请告诉我这笔退款的订单号。' : '请告诉我想退多少元，或者回复「全额退款」。');
    return { options: [option('ask', '追问缺失资料', question)] };
  }
  const cases = withSample(
    observation.cases || [],
    order,
    (refundOrders ?? (await readFixture('refund-orders', signal)))[order]
  );
  let current = observation.current;
  if (current && current.order !== order) throw Error('申请与订单不匹配，已停止本轮办理。');
  if (step !== 'apply') {
    current ??= cases.find(c => c.order === order);
    if (current && observation.facts.amount != null && current.amount !== observation.facts.amount)
      return {
        options: [option('ask', '核对申请', '退款金额与订单上的申请不一致，请确认本次要处理的申请。')],
      };
  }
  if (step === 'apply' && current && current.status !== '需要补充凭证') {
    return {
      outcome: current.status,
      caseId: current.id,
      options: [
        option(
          'status',
          '沿用已有申请',
          '订单 ' +
            order +
            ' 的申请 #' +
            current.id +
            ' 当前为「' +
            current.status +
            '」，未重复办理。如需另办，请明确说明新申请。'
        ),
      ],
    };
  }
  const entry = task(graph, step === 'apply' ? 'lookup' : step);
  const result = await runNodes(
    graph,
    [entry.id],
    {
      text: '订单 ' + order,
      order,
      amount: amount ?? null,
      full: !!full,
      evidenceDeclared: evidence === '已声明提交',
      evidencePhrase: evidence === '已声明提交' ? '会话记忆中已声明提交凭证' : '会话记忆中尚未确认凭证',
    },
    {
      signal,
      steps: 0,
      check: () => signal.throwIfAborted(),
      delay: ms => (fast ? signal.throwIfAborted() : executionDelay(Math.round(ms * 0.1), signal)),
      ...dialogueTrace(nodes),
      refundOrders,
      refundCase: current,
      node() {},
      action: () => () => {},
    }
  );
  if (!result.replyText) throw Error('流程未生成有效回复，请检查回执出口。');
  const outcome = result.decision || result.refundStatus;
  const options = [option('receipt', '答复处理结果', result.replyText)];
  if (step === 'apply' && outcome === '需要补充凭证') {
    options.push(
      option(
        'evidence',
        '指导补交凭证',
        '订单 ' +
          order +
          ' 的 ' +
          result.amount +
          ' 元退款还需核对凭证。请补传能看清破损处的商品照片，我会继续处理这笔申请。'
      )
    );
  } else if (step === 'apply' && outcome === '已自动通过') {
    options.push(
      option(
        'confirm',
        '确认结果和后续',
        '订单 ' + order + ' 的 ' + result.amount + ' 元退款已通过本次模拟核验。请留意后续退款通知。'
      )
    );
  }
  return {
    outcome,
    options,
    ...saveCase(cases, current, result, context, round, origins, observation.input),
  };
}

export async function runDialogue({
  input,
  memory,
  observation,
  round,
  signal,
  model,
  graph = refundGraph(),
  bound = false,
  refundOrders = undefined,
  current = () => memory,
  fast = false,
  onStage = _event => {},
  onWorkflow = _feedback => {},
}) {
  const events = [],
    nodes = [];
  function add(id, title, summary, data, remote = null) {
    signal.throwIfAborted();
    const event = { id, title, summary, data, remote, at: performance.timeOrigin + performance.now() };
    events.push(event);
    onStage(event);
  }
  try {
    const { query, route } = observation;
    const service = route && route.kind !== 'refund';
    const context = service
      ? {
          intent: route.kind,
          taskId: route.taskId,
          ...Object.fromEntries(scenes[route.kind].fields.map(k => [k, route[k]])),
        }
      : query
        ? {
            intent: query.kind,
            order: query.order,
            caseId: query.caseId,
            paused: memory.fields.paused?.value,
          }
        : valuesOf(memory);
    const strategy = memory.strategy;
    const available = allowedSteps(observation.intent, context, observation.issue);
    const priority = strategy?.askPriority;
    const step = service
      ? route.kind
      : observation.prompt
        ? 'pick'
        : available.includes(priority)
          ? priority
          : available[0];
    if (route && !scenes[route.kind]?.actions.includes(step)) throw Error('当前场景不允许此操作。');
    if (observation.delta?.length)
      add('write', '收到本轮资料', '会话记忆已写入 ' + observation.delta.length + ' 项', {
        version: observation.write?.version ?? memory.version,
        writeId: observation.write?.id,
        delta: observation.delta,
      });
    const reused = Object.entries(memory.fields)
      .filter(([, entry]) => entry.round < round)
      .map(([key]) => fieldNames[key]);
    const usage = service
      ? ' · ' + route.taskId + ' · ' + scenes[route.kind].name + (route.kind === 'shipping' ? '只读' : '')
      : query
        ? ' · 只读' + (query.order ? ' ' + query.order : '') + '，保留退款目标'
        : reused.length
          ? ' · 沿用' + reused.join('、')
          : '';
    add(
      'read',
      '工作流读取上下文',
      '记忆 v' + memory.version + (strategy ? ' · 策略 v' + strategy.revision : '') + usage,
      {
        version: memory.version,
        fields: memory.fields,
        strategy,
        step: stepLabels[step],
        route,
        query,
        context,
        writeId: observation.write?.id,
      }
    );
    const origins = Object.fromEntries(
      Object.entries(memory.fields).map(([key, field]) => [key, field.round])
    );
    // 另试允许手改退款记忆，执行前还要检查最终目标，不能只依靠最初的原话识别。
    if (step === 'apply') {
      if (context.paused) throw Error('退款仍处于暂停状态，请先明确恢复办理。');
      const trade = exchangeFor(current().tasks, context.order, context.item);
      if (trade)
        throw Error(
          '订单 ' + context.order + ' 的' + trade.item + '已有换货单 ' + trade.id + '，未提交退款。'
        );
    }
    const result = service
      ? await runService(route, observation, memory, round, nodes, signal, fast)
      : await execute(step, context, observation, signal, graph, nodes, round, origins, fast, refundOrders);
    if (route && current().tasks?.request !== route.request && route.kind !== 'shipping')
      throw Error('当前任务已切换，未提交过期操作。');
    const effect = 'effect' in result ? result.effect : undefined;
    const caseId = 'caseId' in result ? result.caseId : undefined;
    add('workflow', '运行工作流', result.outcome || result.options[0].label, {
      nodes,
      outcome: result.outcome,
      options: result.options,
      caseId,
      step,
      effect,
      graph: 'graph' in result ? result.graph : undefined,
    });
    const feedback = {
      step,
      request: route?.request,
      effect,
      outcome: result.outcome,
      cases: 'cases' in result ? result.cases : undefined,
      caseId,
      query,
    };
    if (result.outcome) onWorkflow(feedback);
    let choice = bound ? result.options[0] : result.options.at(-1),
      executor = null;
    if (model) {
      executor = await model(
        { message: input, memoryVersion: memory.version, context, strategy, options: result.options },
        signal
      );
      choice = result.options.find(item => item.id === executor.value.action);
      if (!choice) throw Object.assign(new Error('执行模型选择了工作流未提供的动作。'), { remote: executor });
    }
    add(
      'reply',
      '执行模型回复',
      choice.label,
      { action: choice.id, reply: choice.reply, version: memory.version },
      executor
    );
    return {
      turn: { round, input, reply: choice.reply, events, memory },
      feedback: { ...feedback, action: choice.id, summary: choice.label },
    };
  } catch (error) {
    signal.throwIfAborted();
    add(
      'error',
      '本轮执行失败',
      error.message,
      {
        phase: events.at(-1)?.id || 'read',
        nodes: events.some(e => e.id === 'workflow') ? undefined : nodes,
      },
      error.remote || null
    );
    return { turn: { round, input, reply: '本轮处理失败。' + error.message, events, memory, failed: true } };
  }
}
