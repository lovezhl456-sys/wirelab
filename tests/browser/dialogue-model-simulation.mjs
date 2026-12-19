// 全量拦截模型接口，记录真实前端组装的请求体。不会发出付费请求。
export async function checkSimModel(page, base, group) {
  const ctx = await page
    .context()
    .browser()
    .newContext({ viewport: { width: 1280, height: 920 } });
  const p = await ctx.newPage(),
    checks = [],
    errors = [],
    calls = [],
    cancelled = [],
    responses = new Map();
  const check = (what, value) => {
    if (!value) throw Error(what);
    checks.push(what);
  };
  p.on('pageerror', e => errors.push(e.message));
  p.setDefaultTimeout(5500);
  let pending = false,
    actionError = false;
  await p.route('**/api/**', async route => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    const send = json => route.fulfill({ status: 200, json });
    if (path.endsWith('/health'))
      return send({ models: [{ id: 'fake', configured: true, model: '离线替身' }], defaultModel: 'fake' });
    if (path.endsWith('/runs') && req.method() === 'POST') {
      const payload = req.postDataJSON(),
        data = JSON.parse(payload.input);
      const role = data.options ? 'executor' : 'planner',
        id = String(calls.length + 1);
      calls.push({ role, data, id });
      const value =
        role === 'planner'
          ? {
              goal: '协助退款',
              stages: ['收集资料', '核验申请'],
              focus: '按需收集资料',
              guidance: '优先问订单号',
              askPriority: 'order',
            }
          : { action: actionError ? 'unavailable' : data.options[0].id };
      responses.set(id, { value: { ...value, answer: '离线替身' }, busy: pending && role === 'executor' });
      return send({ runId: id });
    }
    if (path.endsWith('/cancel')) {
      cancelled.push(path);
      return send({});
    }
    const rec = responses.get(path.split('/').at(-1));
    if (rec)
      return send(
        rec.busy
          ? { run: { status: 'running' } }
          : { run: { status: 'succeeded' }, outputs: [{ text: JSON.stringify(rec.value) }] }
      );
    errors.push('未知请求 ' + path);
    await route.abort();
  });
  const $ = s => p.locator(s),
    click = s => $(s).first().click();
  const start = async (id = 'orderSilent', once = true) => {
    await click('#lab-simulate');
    await click('[data-card=' + id + ']');
    await click(once ? '#sim-step-start' : '#sim-start');
  };
  const wait = n =>
    p.waitForFunction(
      n =>
        document.querySelectorAll('.sim-why').length === n && document.querySelector('#sim-profile:enabled'),
      n
    );
  try {
    await p.goto(new URL('dialogue.html', base).href);
    await click('[data-mode=model]');
    await $('#lab-simulate:enabled').waitFor();
    const original = calls.length;
    await start();
    await wait(1);
    const first = calls.slice(original);
    check(
      '模型和客户模式分离，开场规划先于执行',
      first[0].role === 'planner' &&
        first[0].data.trigger.round === 0 &&
        first.some(c => c.role === 'executor')
    );
    check(
      '首轮没有客户私有字段和目标答案',
      !/A1024|39 元|rules-\d+|orderSilent|late"|private|disclosed|caseId":1/.test(JSON.stringify(first))
    );
    await click('#sim-next');
    await wait(2);
    check('拒答后仍无未披露事实', !/A1024|39 元/.test(JSON.stringify(calls.slice(original))));
    await click('#sim-next');
    await wait(3);
    check(
      '第三轮只披露单号',
      JSON.stringify(calls).includes('A1024') && !JSON.stringify(calls).includes('39 元')
    );
    await click('#sim-next');
    await wait(4);
    check(
      '已提交版本与本轮公开话术完成审批',
      (await $('#sim-status').getAttribute('data-status')) === 'complete'
    );
    const before = calls.length;
    await click('#sim-replay');
    await click('#sim-pause');
    await click('#sim-next');
    await click('#sim-prev');
    check('重播真实模型记录不调用模型', calls.length === before);
    await click('#sim-rerun');
    check(
      '再次发起模型调用前明确提醒费用',
      (await $('#sim-dialog').isVisible()) &&
        calls.length === before &&
        /费用/.test(await $('#sim-content').textContent())
    );
    await click('#sim-close');
    await click('#sim-exit');
    check('退出实验无额外开场请求', before === calls.length);
    pending = true;
    await start('ready', false);
    for (let i = 0; i < 120 && !Array.from(responses.values()).some(r => r.busy); i++)
      await p.waitForTimeout(25);
    check(
      '本地替身保持一次请求未完成',
      Array.from(responses.values()).some(r => r.busy)
    );
    await click('#sim-exit');
    await p.waitForTimeout(480);
    check(
      '退出取消未完成请求并清理临时客户消息',
      cancelled.length > 0 && (await $('.lab-exchange').count()) === 0
    );
    pending = false;
    actionError = true;
    await start('ready');
    await $('#sim-status[data-status=error]').waitFor();
    check(
      '非法模型动作记为异常且停止',
      /未提供的动作/.test(await $('#sim-reason').textContent()) && !(await $('#sim-next').isVisible())
    );
    await click('#sim-exit');
    actionError = false;
    const offset = calls.length;
    await click('#lab-simulate');
    await click('#sim-group-services');
    await click('[data-card=parcels]');
    await click('#sim-step-start');
    await wait(1);
    check(
      '客户计划和包裹信息未提前发送',
      !/WL2048|包裹二|L06|serviceRules|disclosed|"check"/.test(JSON.stringify(calls.slice(offset)))
    );
    for (let i = 2; i <= 4; i++) {
      await click('#sim-next');
      await wait(i);
    }
    const records = calls
      .slice(offset)
      .filter(c => c.role === 'executor')
      .map(c => c.data);
    const shipping = records[2].context;
    check(
      '查询只发物流上下文，保留的退款金额和编号未混入',
      shipping.intent === 'shipping' &&
        shipping.order === 'A2048' &&
        shipping.number === 2 &&
        shipping.caseId == null &&
        shipping.amount == null &&
        shipping.evidence == null &&
        /派送中/.test(records[2].options[0].reply)
    );
    check(
      '回到退款按申请查询，不把包裹作为退款编号',
      records[3].context.intent === 'progress' &&
        records[3].context.caseId === 2 &&
        !('number' in records[3].context) &&
        /需要补充凭证/.test(records[3].options[0].reply)
    );
    await click('#sim-exit');
    const exchangeStart = calls.length;
    await click('#lab-simulate');
    await click('#sim-group-services');
    await click('[data-card=exchange]');
    await click('#sim-step-start');
    await wait(1);
    for (let i = 2; i <= 5; i++) {
      await click('#sim-next');
      await wait(i);
    }
    const exchanges = calls
      .slice(exchangeStart)
      .filter(c => c.role === 'executor')
      .map(c => c.data);
    check(
      '模型只可选择本轮工具结果，EX-001 首次出现在确认轮',
      exchanges.length === 5 &&
        exchanges.every(x => x.options.length === 1 && x.options[0].id === 'explain') &&
        !JSON.stringify(exchanges.slice(0, 3)).includes('EX-001') &&
        exchanges[3].options[0].reply.includes('EX-001') &&
        /不重复/.test(exchanges[4].options[0].reply)
    );
  } catch (e) {
    errors.push(e.message.slice(0, 440) + ' | ' + (await $('body').innerText()).slice(-360));
  } finally {
    await ctx.close();
  }
  return { checks, errors, intercepted: calls.length, cancelled: cancelled.length };
}
