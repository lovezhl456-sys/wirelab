// 独立无登录环境。用总导航、真实按钮和触屏交互，拒绝任何后端模型请求。
export async function simulationCheck(page, base, group, images) {
  const touch = group.endsWith('-touch'),
    width = touch ? 375 : 932;
  const ctx = await page
    .context()
    .browser()
    .newContext({
      viewport: { width, height: 834 },
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: touch ? 'reduce' : 'no-preference',
    });
  const p = await ctx.newPage(),
    checks = [],
    errors = [],
    calls = [];
  p.setDefaultTimeout(5500);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 180));
  });
  p.on('request', r => {
    if (/\/api\/|\/fixtures\//.test(r.url())) calls.push(r.url());
  });
  p.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  await p.route('**/api/**', route => route.abort());
  const check = (name, value) => {
    if (!value) throw Error(name);
    checks.push(name);
  };
  const $ = s => p.locator(s),
    tap = el => (touch ? el.tap() : el.click()),
    click = s => tap($(s).first());
  const text = s => $(s).first().textContent();
  const btn = (s, label) => tap($(s).getByRole('button', { name: label, exact: true }).first());
  const shot = async id => {
    if (images) await p.screenshot({ path: images + '/' + group + '-' + id + '.png' });
  };
  const saved = () => p.evaluate(() => sessionStorage.getItem('wirelab.dialogue.v1'));
  const fits = () =>
    p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          'dialog[open],dialog[open] #sim-content,dialog[open] #trial-body,#sim-controls,.dialogue-pane'
        ),
      ].every(e => e.scrollWidth <= e.clientWidth + 1)
    );
  const pick = async id => {
    await click('#lab-simulate');
    await $('#sim-start').waitFor();
    if (touch) await $('.sim-choose').selectOption(id);
    else await click('[data-card=' + id + ']');
  };
  const next = async n => {
    await click(n === 1 ? '#sim-step-start' : '#sim-next');
    await p.waitForFunction(
      n =>
        document.querySelectorAll('.sim-why').length === n && document.querySelector('#sim-profile:enabled'),
      n
    );
  };
  const history = async () => {
    await click('#sim-records');
    await $('.sim-record').first().waitFor();
  };
  const state = status => $('#sim-status[data-status=' + status + ']').waitFor();
  const count = () => $('.lab-exchange').count();
  const trace = async pane => {
    if (touch) await click('[data-pane=' + pane + ']');
  };
  const send = async text => {
    const n = await count();
    await $('#lab-input').fill(text);
    await click('#lab-send');
    await $('.lab-answer .lab-link-button').nth(n).waitFor();
  };
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await click('a[href="/practice/wire-lab/"]:visible');
    } else await p.goto(base);
    await click('.lab-nav a[href="./dialogue.html"]');
    await $('#lab-examples button').first().waitFor();
    if (touch) await click('#lab-theme');
    await send('我想申请退款。');
    await $('#lab-input').fill('未发送的原会话草稿');
    const original = await saved();
    await pick('crossOrder');
    await shot('setup');
    check(
      '两端能选择客户并查看隔离说明',
      (await fits()) && (await text('#sim-content')).includes('仅观察者可见')
    );
    await next(1);
    await shot('one');
    check(
      '单轮后停止，控制按钮完整可见',
      (await count()) === 1 &&
        (await $('#sim-controls').boundingBox()).y + (await $('#sim-controls').boundingBox()).height <= 834 &&
        (await fits())
    );
    await next(2);
    await trace('trace');
    const tasks = await text('#lab-tasks');
    check('插问保留办理目标', tasks.includes('物流 A1024') && tasks.includes('A2048 #2'));
    await click('.linkage-edge[data-edge=read]');
    await $('#linkage-inspector-body').waitFor();
    check('读取连线区分查询与保留信息', (await text('#linkage-inspector-body')).includes('查询物流 A1024'));
    await click('#linkage-inspector-close');
    await trace('chat');
    await next(3);
    await state('complete');
    check(
      '三轮只改原申请',
      /修改 A2048 #2/.test(await text('#lab-tasks')) &&
        /39 元/.test(await text('.lab-exchange[data-round="3"] .lab-answer'))
    );
    await shot('complete');
    await click('.lab-exchange[data-round="2"] .sim-why');
    check(
      '客户依据只展示到当时，未套用未来结论',
      /临时插问/.test(await text('.sim-story')) &&
        /无业务写入/.test(await text('.sim-story')) &&
        (await fits())
    );
    await shot('facts');
    await click('#sim-close');
    await click('#sim-retry');
    await btn('#sim-dialog', '重试本轮');
    await state('complete');
    check('从第三轮重试只运行该轮，未多加消息', (await count()) === 3);
    await history();
    check('另试新增记录', (await $('.sim-record').count()) === 2);
    await click('#sim-close');
    await click('#sim-exit');
    check(
      '原会话与未发送草稿未变',
      (await saved()) === original &&
        (await $('#lab-input').inputValue()) === '未发送的原会话草稿' &&
        (await count()) === 1
    );
    await pick('orderSilent');
    await click('#sim-start');
    await $('.sim-why').first().waitFor();
    await click('#sim-pause');
    await p.waitForTimeout(2050);
    check('主动暂停取消下一句', (await count()) === 1 && (await $('#sim-continue').isEnabled()));
    await click('#sim-continue');
    await $('.sim-why').nth(1).waitFor();
    await click('#sim-take');
    check(
      '接管只预填可编辑的下一句，不抢发',
      /39 元/.test(await $('#lab-input').inputValue()) && (await count()) === 2
    );
    await send('先不退了');
    await p.waitForTimeout(2050);
    check(
      '接管不抢发，明确暂停有效',
      (await count()) === 3 &&
        /暂停办理/.test(await text('.lab-exchange[data-round="3"] .lab-answer')) &&
        (await fits())
    );
    await shot('manual');
    await history();
    check(
      '接管与原轨迹分开保存',
      (await $('.sim-record').count()) === 4 && (await text('.sim-record')).includes('人工接管')
    );
    await shot('history');
    await click('#sim-close');
    await click('#sim-exit');
    await p.reload();
    await $('#lab-examples button').first().waitFor();
    check('刷新仍是原对话', (await count()) === 1 && (await saved()) === original);
    await click('#lab-simulate');
    await click('[data-sim-view=history]');
    await $('.sim-record').first().waitFor();
    check('重开实验库保留四份记录', (await $('.sim-record').count()) === 4);
    const previous = $('.sim-record').filter({ hasText: '订单号晚一点找到' }).filter({ hasText: '2 轮' });
    const n = calls.length;
    await tap(previous.getByRole('button', { name: '重播', exact: true }));
    await click('#sim-pause');
    check('重播首轮不携带未来事实', (await count()) === 1 && !(await text('#lab-tasks')).includes('A1024'));
    await click('#sim-next');
    await click('#sim-prev');
    await click('#sim-next');
    check(
      '只读重播无额外请求',
      (await count()) === 2 && calls.length === n && /暂时找不到/.test(await text('#lab-turns'))
    );
    await click('#sim-rerun');
    await $('.sim-why').first().waitFor();
    await click('#sim-pause');
    check('按原条件重跑从第一轮开始', (await count()) === 1 && /订单号/.test(await text('.lab-answer')));
    await click('#sim-compare');
    await $('.sim-result').first().waitFor();
    check(
      '同条件对照显示 4/3/4 轮',
      (await $('.sim-result-end b').allTextContents()).join() === '4 轮,3 轮,4 轮' && (await fits())
    );
    await shot('batch');
    await click('#sim-sync');
    await $('.trial-finding').waitFor();
    check('策略对照可同步回放', /同步回放/.test(await text('#trial-title')) && (await fits()));
    await btn('#trial-dialog', '‹ 返回');
    await $('.sim-result').first().waitFor();
    await click('#sim-close');
    await pick('orderCue');
    await click('#sim-phrases');
    await $('.sim-result').first().waitFor();
    check(
      '同义表达显示 3/4/4 轮',
      (await $('.sim-result-end b').allTextContents()).join() === '3 轮,4 轮,4 轮' && (await fits())
    );
    await click('#sim-close');
    await click('#sim-exit');
    await click('#lab-history');
    await $('.trial-empty').waitFor();
    check('正式会话库没有实验记录', (await $('.trial-record').count()) === 0);
    await click('#trial-close');
    check('无模型请求或原会话改写', !calls.some(x => x.includes('/api/')) && (await saved()) === original);
  } catch (e) {
    errors.push(e.message.slice(0, 410) + ' | ' + (await text('body')).trim().slice(-280));
    await shot('error');
  } finally {
    await ctx.close();
  }
  return { checks, errors };
}
