// 从 8080 总导航进入，所有订单、包裹和库存只在本次隔离上下文内使用。
export async function sceneCheck(page, base, group, images) {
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
    calls = [],
    measures = {};
  p.setDefaultTimeout(6400);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200));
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
  const fits = () =>
    p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          '.scene-bar,.dialogue-pane,.lab-answer,.task-card,dialog[open],dialog[open] #sim-content,dialog[open] #trial-body'
        ),
      ].every(e => e.scrollWidth <= e.clientWidth + 1)
    );
  const fresh = async () => {
    await click('#lab-new');
    await $('.scene-welcome').waitFor();
  };
  const state = () => p.evaluate(() => JSON.parse(sessionStorage.getItem('wirelab.dialogue.v1')));
  const round = async action => {
    const n = await $('.lab-exchange').count();
    await action();
    await $('.lab-answer .lab-link-button').nth(n).waitFor({ state: 'attached' });
    return $('.lab-answer').last().textContent();
  };
  const send = value =>
    round(async () => {
      await $('#lab-input').fill(value);
      await click('#lab-send');
    });
  const choose = prefix => round(() => click('[data-choice^="' + prefix + '"]'));
  const entry = id => click('[data-scene=' + id + ']');
  const shipment = '订单 A1024，帮我查一下物流。';
  const refund = '订单 A2048 的收纳盒有裂痕，未提供照片，申请退款 180 元。';
  const revise = '继续处理刚才收纳盒的退款，金额改成 39 元。';
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await click('a[href="/practice/wire-lab/"]:visible');
    } else await p.goto(base);
    await click('.lab-nav a[href="./dialogue.html"]');
    await $('.scene-starter').first().waitFor();
    if (touch) await click('#lab-theme');
    check('总导航入口可见三个场景', (await $('.scene-starter').count()) === 3 && (await fits()));
    await shot('start');
    measures.hit = await p.locator('.scene-bar button,.scene-starter').evaluateAll(items =>
      items.map(el => {
        const b = el.getBoundingClientRect();
        return [el.innerText.slice(0, 10), Math.round(b.width), Math.round(b.height)];
      })
    );
    if (group.startsWith('flows')) {
      await entry('shipping');
      await round(() => click('[data-service=shipping-0]'));
      const direct = await state();
      await entry('auto');
      const answer = await send(shipment);
      const auto = await state();
      check(
        'L01 指定流程和自由输入命中相同设施和时间',
        direct.turns[0].received.route.entry === 'shipping' &&
          auto.turns[1].received.route.entry === 'auto' &&
          auto.turns[0].reply === auto.turns[1].reply &&
          /在途.*2026-12-13/.test(answer) &&
          auto.cases.length === 0
      );
      await tap($('.lab-answer .lab-link-button').last());
      await $('.path-map [data-node=track]').waitFor();
      await click('.path-map [data-node=track]');
      await click('.path-values summary');
      check(
        '物流工具可追溯到真实包裹输出',
        /WL1024-01/.test(await text('.path-values')) &&
          /A1024/.test(await text('.path-values')) &&
          (await fits())
      );
      await shot('track');
      await fresh();
      await send(refund);
      await send(shipment);
      check('L02 代词不明确先澄清', /A2048.*退款.*A1024.*包裹/.test(await send('刚才那个到哪了？')));
      check(
        'L02 点选包裹后找回物流，不动退款',
        /在途/.test(await choose('包裹 · A1024')) && (await state()).cases[1].amount === 180
      );
      check(
        'L02 明确回到退款时只更正 #2',
        /39 元.*通过/.test(await send(revise)) && /修改 A2048 #2/.test(await text('#lab-tasks'))
      );
      await fresh();
      await send(refund);
      await send('先别退了，帮我查 A1024 的物流。');
      await send('我已经上传了照片。');
      const held = await state();
      check(
        'L03 物流和补件均不解锁退款',
        held.memory.fields.paused.value &&
          held.cases[1].status === '需要补充凭证' &&
          held.memory.tasks.shipping.order === 'A1024'
      );
      await send('请继续申请');
      await send('请继续申请');
      check(
        'L03 恢复只核验一次',
        JSON.stringify(
          (await state()).turns.map(t =>
            t.events.find(e => e.id === 'workflow').data.nodes.some(n => n.task === 'lookup')
          )
        ) === JSON.stringify([true, false, false, true, false])
      );
      await fresh();
      await send(refund);
      await $('#scene-fault').selectOption('slow');
      await send(shipment);
      await send(revise);
      await click('[data-deliver]');
      const late = await state();
      check(
        'L04 旧消息只更新原轮次，未抢回焦点',
        late.turns[1].delivery?.active === false &&
          late.memory.tasks.focus === 'refund' &&
          late.cases[1].amount === 39 &&
          late.turns.length === 3
      );
      await p.reload();
      await $('.scene-caption').waitFor();
      check(
        'L04 刷新保留归档结果，不重复返回',
        (await $('.scene-caption').count()) === 1 &&
          /已归入本轮/.test(await text('.scene-caption')) &&
          (await fits())
      );
      await fresh();
      await $('#scene-fault').selectOption('empty');
      check('L05 无记录可重试', /未查到包裹/.test(await send(shipment)));
      await $('#scene-fault').selectOption('timeout');
      check('L05 超时独立显示', /超时/.test(await choose('重试物流')));
      check(
        'L05 恢复配置读回在途记录',
        /在途/.test(await choose('重试物流')) && (await $('#scene-fault').inputValue()) === 'normal'
      );
      await fresh();
      await send(refund);
      await send('查 A2048 物流');
      check('L06 两个包裹有独立入口', (await $('[data-choice^=包裹]').count()) === 2);
      await choose('包裹 2');
      await send('退款进度呢？');
      await click('[data-view=tasks]');
      check(
        'L06 物流记住包裹二，退款保持申请 #2',
        /A2048.*#2.*待补|A2048.*#2.*需要补充/.test(await text('.task-card[data-kind=refund]')) &&
          /包裹 2/.test(await text('.task-card[data-kind=shipping]')) &&
          (await fits())
      );
      await shot('tasks');
      await fresh();
      await send('订单 A2048 我要换货');
      await choose('收纳盒');
      await choose('海盐蓝');
      check(
        'X01 确认前没有库存写入',
        !(await state()).memory.tasks.exchanges?.length && /尚未扣减/.test(await text('.trade-ticket'))
      );
      await shot('offer');
      await choose('确认换货');
      await send('确认换货');
      const success = await state();
      check(
        'X01 重发确认只产生一单和一次扣减',
        success.memory.tasks.exchanges.length === 1 &&
          success.memory.tasks.exchanges[0].remaining === 2 &&
          !success.cases.length
      );
      await p.reload();
      await $('.trade-ticket').last().waitFor();
      await send('确认换货');
      check(
        'X01 刷新重试可读原单',
        /EX-001/.test(await $('.lab-answer').last().textContent()) &&
          (await state()).memory.tasks.exchanges.length === 1
      );
      await click('#turn-snapshot');
      await $('#trial-dialog[open]').waitFor();
      await btn('#trial-dialog', '查看逐步记录');
      await $('.trial-map [data-node=conflict]').waitFor();
      check(
        '换货流程可从本轮变化打开',
        (await $('.trial-map [data-node=conflict]').isVisible()) && (await fits())
      );
      await click('#trial-close');
      await fresh();
      await send('A2048 的收纳盒能换成绿色吗？');
      await choose('不换了');
      await send('确认换货');
      const shortage = await state();
      check(
        'X02 拒绝替代款后无退款和换货',
        !shortage.cases.length &&
          !shortage.memory.tasks.exchanges?.length &&
          /缺货/.test(shortage.turns[0].reply)
      );
      await fresh();
      await send(refund);
      await send('这件我改成换货吧');
      await shot('conflict');
      await send(shipment);
      const conflict = await state();
      check(
        'X03 切物流后冲突仍可见且保留原申请',
        conflict.memory.tasks.exchange.conflictId === 2 &&
          conflict.cases[1].status === '需要补充凭证' &&
          !conflict.memory.tasks.exchanges?.length
      );
      await click('[data-view=tasks]');
      check('三任务可同屏查看且无横向溢出', (await $('.task-card').count()) === 3 && (await fits()));
      await shot('three');
      await fresh();
      await round(() => click('[data-start=refund]'));
      await choose('插问 A1024');
      await click('[data-edge=read]');
      await $('#linkage-inspector-body .scene-context').waitFor();
      const context = await text('#linkage-inspector-body .scene-context');
      check(
        '读取连线只展示本轮物流上下文，原申请另列',
        context.includes('A1024') &&
          !context.includes('A2048') &&
          /保留的退款记忆.*A2048/.test(await text('#linkage-inspector-body'))
      );
      await click('#linkage-inspector-close');
      await click('[data-edge=write]');
      check(
        '记忆写入可追踪到运单和更新时间',
        /物流 · 运单.*WL1024-01.*物流 · 更新时间/.test(await text('#linkage-inspector-body'))
      );
      await click('#linkage-inspector-close');
      check('快捷插问后可直接回查原退款', /A2048.*需要补充凭证/.test(await choose('回查退款')));
      await entry('exchange');
      await round(() => click('[data-service=exchange-1]'));
      check(
        '指定换货入口下查看原申请，切回自动识别',
        /A2048.*需要补充凭证/.test(await choose('查看原申请')) &&
          (await $('[data-scene=auto]').getAttribute('aria-pressed')) === 'true'
      );
    }
    if (group.startsWith('multi')) {
      await click('#lab-evaluate');
      await p.getByLabel('样本范围').selectOption('scenes');
      await btn('#trial-dialog', '运行所选 · 9 组');
      await $('.trial-matrix').waitFor();
      check(
        '独立的 9 组多场景验收，双侧 18 项，故障分开统计',
        (await $('.trial-matrix .pass').count()) === 18 &&
          /18 \/ 18 项符合预期 · 模拟物流超时 2 次/.test(await text('#trial-dialog')) &&
          (await fits())
      );
      await shot('matrix');
      await click('tr[data-sample=scene-exchange] [data-side=B]');
      await click('[data-align=task]');
      await click('.trial-final summary');
      check(
        '评测回放对齐后展示换货单和一致的最终库存',
        /最终状态一致/.test(await text('.trial-final')) &&
          /EX-001/.test(await text('.trial-final')) &&
          /余.*2|库存.*2/.test(await text('.trial-final')) &&
          (await fits())
      );
      await shot('trade');
      await click('#trial-close');
      await send(refund);
      await send(revise);
      await fresh();
      await send(refund);
      await send(shipment);
      await send(revise);
      await fresh();
      await p.reload();
      await click('#lab-history');
      await $('[data-pick]').nth(1).waitFor();
      check('刷新后独立归档两份新会话', (await $('[data-pick]').count()) === 2);
      await tap($('[data-pick]').first());
      await tap($('[data-pick]').nth(1));
      await btn('#trial-dialog', '对比所选会话');
      await $('.trial-finding').waitFor();
      check(
        '按真实轮次定位到第二轮业务分歧',
        /第 2 轮/.test(await $('.trial-line>strong').last().innerText()) &&
          /首个选路差异/.test(await text('.trial-markers'))
      );
      const separate = await $('.trial-map [data-node]').evaluateAll(nodes => {
        const rects = nodes.map(n => n.getBoundingClientRect());
        return rects.every((a, i) =>
          rects
            .slice(i + 1)
            .every(b => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)
        );
      });
      check(
        '同轮不同场景分别布局，两图无重叠节点',
        (await $('.split-scenes .trial-map').count()) === 2 && separate && (await fits())
      );
      await shot('split');
      await click('[data-align=task]');
      await $('.trial-alignment [data-align=task][aria-pressed=true]').waitFor();
      const steps = p.getByLabel('定位回放步骤'),
        names = await steps.locator('option').allTextContents();
      const where = names.findIndex(name => name.includes('退款 · 业务写入 · A 第 3 轮 / B 第 2 轮'));
      check(
        '按任务时物流插话单独排一行，不允许另试缺失的一侧',
        where >= 0 &&
          /物流.*A 第 2 轮.*B —/.test(await $('.trial-line>strong').last().innerText()) &&
          /本侧没有这一轮/.test(await text('.trial-sides')) &&
          (await $('#trial-dialog').getByRole('button', { name: '另试 B' }).isDisabled()) &&
          (await fits())
      );
      await shot('gap');
      await steps.selectOption({ index: where });
      check(
        '更正退款两侧保留真实轮号和原话',
        (await $('.trial-sides .trial-card').count()) === 2 &&
          (await $('.trial-sides .trial-card').allTextContents()).every(t => t.includes(revise))
      );
      await click('.trial-final summary');
      const end = await text('.trial-final');
      check(
        '最终状态区分多出的物流和相同的退款',
        /最终状态有差异/.test(end) && /WL1024-01/.test(end) && /39 元/.test(end) && (await fits())
      );
      await shot('final');
      await click('#trial-close');
      await $('#lab-input').fill('未发出的对话');
      await click('#lab-simulate');
      await $('#sim-group-services').waitFor();
      if (!touch) {
        const press = k => p.keyboard.press(k);
        const focused = () => p.evaluate(() => document.activeElement.id);
        const cycle = async id => {
          for (const key of ['Shift+Tab', 'Tab', 'Shift+Tab', 'Tab']) {
            await press(key);
            if (!(await p.evaluate(id => document.querySelector(id).contains(document.activeElement), id)))
              return false;
          }
          return true;
        };
        check('模拟客户弹窗 Tab 和 Shift+Tab 首尾循环', await cycle('#sim-dialog'));
        await p.keyboard.press('Escape');
        await $('#sim-dialog[open]').waitFor({ state: 'hidden' });
        check('Esc 后焦点回到入口', (await focused()) === 'lab-simulate');
        await $('#lab-evaluate').focus();
        await press('Enter');
        await $('#trial-dialog[open] .trial-settings').waitFor();
        check('评测弹窗 Tab 和 Shift+Tab 首尾循环', await cycle('#trial-dialog'));
        await press('Escape');
        await $('#trial-dialog[open]').waitFor({ state: 'hidden' });
        check('键盘关闭评测后焦点归还', (await focused()) === 'lab-evaluate');
        await $('#lab-simulate').focus();
        await press('Enter');
        await $('#sim-dialog[open] #sim-start').waitFor();
      }
      await click('#sim-group-services');
      if (touch) await $('.sim-choose').selectOption('exchange');
      else await click('[data-card=exchange]');
      check(
        '可选择收纳盒客户，同时保留原有 8 张退款卡',
        (await $('.sim-choose option').count()) === 17 &&
          /收纳盒/.test(await text('.sim-preview')) &&
          (await fits())
      );
      await shot('start-exchange');
      const next = async n => {
        const button = n === 1 ? '#sim-step-start' : '#sim-next';
        if (!touch && n <= 3) {
          if (n === 1) await $(button).focus();
          await p.keyboard.press('Enter');
        } else await click(button);
        await p.waitForFunction(
          n =>
            document.querySelectorAll('.sim-why').length === n &&
            document.querySelector('#sim-profile:enabled'),
          n
        );
        if (!touch && n <= 3)
          check(
            '第 ' + n + ' 轮单步结束后焦点留在下一轮',
            await p.evaluate(() => document.activeElement.id === 'sim-next')
          );
      };
      for (let i = 1; i <= 3; i++) await next(i);
      check(
        '第三轮只报价，未出现换货单',
        /尚未扣减/.test(await text('.trade-ticket')) && !(await text('#lab-tasks')).includes('EX-001')
      );
      await next(4);
      await click('#sim-profile');
      await $('.sim-story').waitFor();
      check(
        '发言依据里能核对本轮实际扣减',
        /实际写入.*EX-001.*库存 3 → 2/.test(await text('.sim-story')) && (await fits())
      );
      await shot('evidence');
      await click('#sim-close');
      await next(5);
      await $('#sim-status[data-status=complete]').waitFor();
      check(
        '重复确认后明确告知已提交',
        /已有换货单 EX-001/.test(await $('.lab-answer').last().textContent())
      );
      await click('#sim-exit');
      check(
        '还原普通会话和未发草稿',
        (await $('#lab-input').inputValue()) === '未发出的对话' && !(await $('.lab-exchange').count())
      );
      await p.reload();
      await click('#lab-simulate');
      await click('[data-sim-view=history]');
      await $('.sim-record').first().waitFor();
      const n = calls.length;
      await btn('.sim-record', '重播');
      await click('#sim-pause');
      for (let i = 2; i <= 4; i++) await click('#sim-next');
      await $('.trade-ticket code').filter({ hasText: 'EX-001' }).waitFor();
      check(
        '重播只读本地记录，第四轮可见原换货单',
        calls.length === n && (await $('.lab-exchange').count()) === 4 && (await fits())
      );
      await click('#sim-prev');
      check(
        '回到确认前无换货单或未来库存',
        !(await text('#lab-tasks')).includes('EX-001') && !(await text('.trade-ticket')).includes('剩余 2 件')
      );
      await click('#sim-exit');
    }
    check('无外部模型请求', !calls.some(url => url.includes('/api/')));
  } catch (e) {
    errors.push(e.message.slice(0, 450) + ' | ' + (await $('body').innerText()).slice(-410));
    await shot('error');
  } finally {
    await ctx.close();
  }
  return { checks, errors, measures };
}
