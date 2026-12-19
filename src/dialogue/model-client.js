const api = '/api/model-ui/v1';
const active = new Set(['queued', 'running']);
const instructions = {
  planner:
    '你负责整段多场景客服会话的策略。按当前任务区分退款、只读物流、换货及待澄清指代，不能因切换话题自动恢复退款或确认换货。根据触发原因、会话记忆、近期对话和最新工作流反馈，维护跨轮目标及处理阶段。会话开始且没有消息时，先建立可用的默认策略。新资料、诉求变化或业务反馈出现时，更新仍有影响的目标与策略。goal 写整场目标，stages 写两至四个简短阶段，focus 写当前阶段，guidance 写下一阶段的沟通策略和要沿用的信息，askPriority 在同时缺订单和金额时选 order 或 amount，answer 写一句更新依据。保持已有有效阶段，不编造资料和结果。只返回结构化策略。',
  executor:
    '你是客服工作流中的执行模型。退款、物流和换货的工具结果按当前任务隔离。读取已提交的会话策略、事实记忆和本次工作流列出的回复动作。在候选动作中选择符合当前客户诉求及会话策略的一项。action 必须等于某个候选动作的 id，answer 写一句简短的业务依据。工作流结果是业务事实，不添加新动作或新结果。',
};
const roles = { planner: '自规划模型', executor: '执行模型' };

async function request(path, options = {}) {
  const response = await fetch(api + path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || data == null)
    throw Error(data?.error?.message || 'Model UI 服务暂不可用（HTTP ' + response.status + '）。');
  return data;
}
export async function modelCatalog() {
  const data = await request('/health', { signal: AbortSignal.timeout(4500) });
  return { models: (data.models || []).filter(model => model.configured), defaultModel: data.defaultModel };
}
function graph(role, modelId) {
  const keys =
    role === 'planner'
      ? ['goal', 'stages', 'focus', 'guidance', 'askPriority', 'answer']
      : ['action', 'answer'];
  const outputSchema = {
    type: 'object',
    properties: Object.fromEntries(
      keys.map(key => [
        key,
        key === 'stages' ? { type: 'array', items: { type: 'string' } } : { type: 'string' },
      ])
    ),
    required: keys,
    additionalProperties: false,
  };
  return {
    version: 1,
    name: '对话实验室 · ' + roles[role],
    nodes: [
      { id: 'input', type: 'start', name: '读取上下文', x: 0, y: 0, config: {} },
      {
        id: 'model',
        type: 'llm',
        name: roles[role],
        x: 240,
        y: 0,
        config: {
          modelId,
          format: 'structured',
          outputSchema,
          instruction: instructions[role],
          template: '{{question}}',
        },
      },
      { id: 'output', type: 'end', name: '返回结构化决定', x: 480, y: 0, config: { template: '{{text}}' } },
    ],
    edges: [
      { id: 'input-model', from: 'input', to: 'model', port: 'next' },
      { id: 'model-output', from: 'model', to: 'output', port: 'next' },
    ],
  };
}
function pause(signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, 320);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
export async function invokeModel(role, input, modelId, signal) {
  const timed = AbortSignal.any([signal, AbortSignal.timeout(55000)]);
  const remote = { modelId, runId: null };
  try {
    const accepted = await request('/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ graph: graph(role, modelId), input: JSON.stringify(input) }),
      signal: timed,
    });
    remote.runId = accepted.runId || accepted.run?.runId;
    if (!remote.runId) throw Error('Model UI 未返回运行编号。');
    const path = '/runs/' + encodeURIComponent(remote.runId);
    let snapshot = await request(path, { signal: timed });
    while (active.has(snapshot.run?.status)) {
      await pause(timed);
      snapshot = await request(path, { signal: timed });
    }
    if (snapshot.run?.status !== 'succeeded')
      throw Error(
        snapshot.error?.message || snapshot.nodes?.find(n => n.error)?.error?.message || '模型工作流未完成。'
      );
    const value = JSON.parse(snapshot.outputs?.[0]?.text || 'null');
    if (!value || typeof value.answer !== 'string') throw Error('模型未返回有效的结构化结果。');
    return { ...remote, value };
  } catch (error) {
    if (timed.aborted && remote.runId)
      void request('/runs/' + encodeURIComponent(remote.runId) + '/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(3500),
      }).catch(() => {});
    if (signal.aborted) signal.throwIfAborted();
    const failure = new Error(timed.aborted ? '等待' + roles[role] + '超时。' : error.message);
    failure.remote = remote;
    throw failure;
  }
}
