// 每次创建空白浏览器上下文，从正式入口进入，不读写日常浏览器数据。
export async function checkTutorial(page, base, group, images) {
  const touch = group === 'tutorial-touch';
  const ctx = await page
    .context()
    .browser()
    .newContext({
      viewport: { width: touch ? 375 : 932, height: 834 },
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
    if (m.type() === 'error') errors.push(m.text());
  });
  p.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  p.on('request', r => {
    if (r.url().includes('/api/')) calls.push(r.url());
  });
  await p.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (...args) => {
      if (document.querySelector('.guide-session')) window.practiceReads++;
      return open(...args);
    };
  });
  const check = (name, v) => {
    if (!v) throw Error(name);
    checks.push(name);
  };
  const $ = s => p.locator(s),
    dialog = $('#guide-window'),
    frame = p;
  const f = s => frame.locator(s),
    tap = el => (touch ? el.tap() : el.click()),
    hit = s => tap(f(s));
  const button = name => tap(dialog.getByRole('button', { name, exact: true }));
  const step = async name => {
    await f('html[data-step="' + name + '"]').waitFor({ state: 'attached' });
    if (name === 'done') await $('.guide-finished').waitFor();
    else await f('.guide-focus').first().waitFor();
  };
  const shot = async id => {
    if (images) await p.screenshot({ path: images + '/' + group + '-' + id + '.png' });
  };
  const launch = () => tap($('.lab-nav [data-open-guide]'));
  const pick = id => tap($('[data-course="' + id + '"]'));
  const action = async (selector, next) => {
    await hit(selector);
    await step(next);
  };
  const exit = async () => {
    await button('退出教程');
    await dialog.waitFor({ state: 'detached' });
  };
  const start = async (id, first) => {
    await launch();
    await pick(id);
    await step(first);
  };
  const state = () =>
    p.evaluate(() =>
      JSON.stringify([
        Object.entries(localStorage)
          .filter(([key]) => !key.startsWith('wirelab.tutorial.'))
          .sort(),
        Object.entries(sessionStorage).sort(),
      ])
    );
  const fits = () =>
    p.evaluate(() =>
      [document.documentElement, document.querySelector('#guide-window'), document.body]
        .filter(Boolean)
        .every(el => el.scrollWidth <= el.clientWidth + 1)
    );
  const from = '.node[data-id=ask] .port[data-dir=out]',
    to = '.node[data-id=order] .port[data-dir=in]';
  const link = async () => {
    if (touch) {
      await hit(from);
      await hit(to);
    } else await f(from).dragTo(f(to));
    await step('undo');
  };
  const order = async next => {
    await action('[data-example=request]', 'order');
    await action('[data-example=order]', next);
  };
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await tap($('a[href="/practice/wire-lab/"]:visible').first());
    } else await p.goto(base);
    await $('#load-refund:enabled').waitFor();
    if (touch) await tap($('#theme'));
    check('首次进入没有强制引导，导航可见且无横向溢出', !(await dialog.count()) && (await fits()));
    await p.evaluate(() => {
      window.practiceReads = 0;
    });
    await tap($(from));
    await tap($(to));
    await $('#undo:enabled').waitFor();
    await p.waitForFunction(() => document.getElementById('draft-state').textContent.includes('已保存'));
    const before = await state();
    await launch();
    await $('[data-course=wire]').waitFor();
    check(
      '连线页推荐连线，教程中心包含全部主题',
      (await $('[data-topic]').count()) === 13 &&
        (await $('[data-course]').first().getAttribute('data-course')) === 'wire' &&
        (await fits())
    );
    await shot('menu');
    await pick('wire');
    await step('snap');
    check('练习独立从五条边开始', (await f('.edge').count()) === 5);
    await action('[data-mode=snap]', 'wire');
    await button('指给我看');
    await button('演示一次');
    await f('#hand-layer[data-stage=clasp]').waitFor();
    check(
      '示范握手没有连线或过关',
      (await f('.edge').count()) === 5 && (await f('.guide-pin').count()) === 2 && (await fits())
    );
    await shot('demo');
    if (!touch) {
      await f(from).dragTo(f('.node[data-id=knowledge] .port[data-dir=in]'));
      await p.locator('.guide-error').waitFor();
      check(
        '接错自动撤销，仍可操作',
        (await f('.edge').count()) === 5 && (await f('html').getAttribute('data-step')) === 'wire'
      );
    }
    await link();
    check(
      '指定线确实建立',
      (await f('.edge[data-from=ask][data-to=order]').count()) === 1 && (await f('.edge').count()) === 6
    );
    await button('暂停');
    await pick('wire');
    await step('undo');
    check('暂停后重建已连接的练习图', (await f('.edge').count()) === 6);
    await action('#undo', 'done');
    check('撤销只移除指定边', (await f('.edge').count()) === 5 && !(await f('.edge[data-from=ask]').count()));
    await button('返回工作区');
    await dialog.waitFor({ state: 'detached' });
    check(
      '原图、撤销历史和焦点保留',
      (await $('.edge').count()) === 6 &&
        (await $('#undo').isEnabled()) &&
        (await $('.guide-entry').evaluate(e => document.activeElement === e))
    );
    check(
      '练习没有访问正式数据库或改变画布存储',
      !(await p.evaluate(() => window.practiceReads)) && before === (await state())
    );
    await tap($('#undo'));
    await $('.edge[data-from=ask]').waitFor({ state: 'detached' });
    await start('wire', 'snap');
    await button('跳过');
    await step('wire');
    await button('跳过');
    await step('undo');
    await action('#undo', 'done');
    check('跳过不算独立完成', (await $('.guide-copy h3').innerText()).includes('2 步待补练'));
    await button('重新练习');
    await step('snap');
    if (!touch) {
      const key = k => p.keyboard.press(k);
      await key('Enter');
      await step('wire');
      await key('Tab');
      await key('Tab');
      check(
        'Tab 可以离开端口进入教程按钮',
        await p.evaluate(() => document.activeElement.closest('.guide-actions') !== null)
      );
      await key('Enter');
      await key('Enter');
      await f('.port.pending').waitFor();
      await key('Tab');
      check('选择起点后 Tab 能聚焦终点', await f(to).evaluate(el => el === document.activeElement));
      await key('Enter');
      await step('undo');
      await key('Enter');
      await step('done');
      check('可全程用键盘连线和撤销', (await f('.edge').count()) === 5);
    }
    await exit();
    await tap($('.lab-nav a[href="./dialogue.html"]'));
    await tap($('.lab-welcome [data-open-guide]'));
    check('对话空白页推荐退款', (await $('[data-course]').first().getAttribute('data-course')) === 'refund');
    await exit();
    await start('refund', 'request');
    await action('[data-example=request]', 'order');
    await exit();
    await p.reload();
    await p.evaluate(() => {
      window.practiceReads = 0;
    });
    await tap($('[data-example=request]'));
    await $('.lab-answer .lab-link-button').waitFor();
    await $('#lab-input').fill('这条还没发');
    const original = await state();
    await start('refund', 'order');
    check('刷新后恢复第一轮及第二步', (await f('.lab-exchange').count()) === 1 && (await fits()));
    if (!touch) {
      // 故意给练习页一次不可解析的本地订单，验证重试没有重复提交。
      await p.route('**/fixtures/refund-orders.json', r => r.fulfill({ status: 200, body: '{' }), {
        times: 1,
      });
      await hit('[data-example=order]');
      await $('.guide-error').waitFor();
      await button('重试本步');
      await step('order');
      check('样本失败后重试保留一轮，未误通过', (await f('.lab-exchange').count()) === 1);
    }
    await action('[data-example=order]', 'fork');
    await action('#turn-fork', 'flow');
    await action('[data-kind=flow]', 'limit');
    if (touch) await hit('#trial-close');
    else await p.keyboard.press('Escape');
    await step('fork');
    check('关内层实验回到另试入口', (await dialog.isVisible()) && (await f('.lab-exchange').count()) === 2);
    if (!touch)
      check(
        '回退后焦点到达新挂载的另试入口',
        await f('#turn-fork').evaluate(el => el === document.activeElement)
      );
    await action('#turn-fork', 'flow');
    await action('[data-kind=flow]', 'limit');
    const threshold = f('[data-guide=limit]');
    check('阈值从 100 元开始', (await threshold.inputValue()) === '100');
    await threshold.fill('180');
    await $('.guide-error').waitFor();
    check('填错阈值仍在原步骤', (await f('html').getAttribute('data-step')) === 'limit');
    await threshold.fill('220');
    await step('compare');
    await button('暂停');
    await pick('refund');
    await step('compare');
    check('跨窗口续练保留 220 元', (await threshold.inputValue()) === '220');
    await action('[data-guide=compare]', 'done');
    await shot('refund');
    const results = await f('.trial-sides').innerText();
    check(
      '首差为风险判断，A 补照片 B 自动通过',
      (await f('.trial-content[data-divergence=risk]').count()) &&
        results.includes('需要补充凭证') &&
        results.includes('已自动通过') &&
        (await fits())
    );
    await button('课程目录');
    await pick('memory');
    await step('request');
    await order('trace');
    await action('.lab-exchange[data-round="2"] .lab-link-button', 'amount');
    await action('.path-field[data-field=amount]', 'done');
    check(
      '金额追溯到首轮原话和核验节点',
      (await f('.path-source blockquote').innerText()).includes('180') &&
        (await f('[data-node=risk].inspected').count()) &&
        (await fits())
    );
    await shot('memory');
    await button('课程目录');
    if (!touch) await p.setViewportSize({ width: 1440, height: 900 });
    await pick('strategy');
    await step('evaluate');
    await action('#lab-evaluate', 'sample');
    const scope = f('[data-guide=sample]'),
      run = f('[data-guide=run-sample]');
    const quick = $('.guide-next');
    await scope.selectOption('policy');
    await $('.guide-error').waitFor();
    check(
      '选错分组时列出 9 组并说明下一步',
      (await f('.sample-overview').count()) === 9 &&
        (await $('.guide-copy').innerText()).includes('策略样本') &&
        (await quick.isVisible()) &&
        (await fits())
    );
    await tap(run);
    check(
      '提前点运行仍停在选样本，提示单组入口',
      (await f('html').getAttribute('data-step')) === 'sample' &&
        (await $('.guide-copy').innerText()).includes('客户按所问字段回答') &&
        !(await f('.trial-matrix').count())
    );
    await shot('pick');
    await tap(quick);
    await step('run');
    check(
      '点击推荐样本后按钮和清单都变为 1 组',
      (await scope.inputValue()) === 'priority' &&
        (await f('.sample-overview').count()) === 1 &&
        (await run.innerText()).includes('1 组')
    );
    await button('暂停');
    await pick('strategy');
    await step('run');
    check('续练保留所选的一组客户', (await scope.inputValue()) === 'priority' && (await run.isEnabled()));
    await button('重来');
    await step('evaluate');
    await action('#lab-evaluate', 'sample');
    await scope.selectOption('priority');
    await step('run');
    await action('[data-guide=run-sample]', 'result');
    check(
      '评测真实产出 A 四轮 B 三轮',
      (await f('[data-side=A][data-rounds="4"]').count()) &&
        (await f('[data-side=B][data-rounds="3"]').count())
    );
    await action('[data-side=B]', 'done');
    await shot('strategy');
    check(
      '首差为读取策略，先问订单和先问金额',
      (await f('[data-route-a=order][data-route-b=amount]').count()) === 1 && (await fits())
    );
    await exit();
    check(
      '原聊天、未发输入、正式会话库未被改动',
      (await $('#lab-input').inputValue()) === '这条还没发' &&
        (await $('.lab-exchange').count()) === 1 &&
        !(await p.evaluate(() => window.practiceReads)) &&
        (await state()) === original
    );
    if (!touch) await p.setViewportSize({ width: 932, height: 834 });
    const direct = new URL('?tutorial=strategy', base).href;
    await p.goto(direct);
    await $('[data-course=strategy]').waitFor();
    check('直达链接不会重置已完成的课程', (await $('[data-course=strategy]').innerText()).includes('已完成'));
    await pick('strategy');
    await step('evaluate');
    const next = async (name, to) => {
      await button('下一步 · ' + name);
      await step(to);
    };
    await next('打开评测', 'sample');
    await p.goto(direct);
    await step('sample');
    check(
      '跨实验室续到第 2 步，当前文档直接使用正式样本选择框',
      !(await $('iframe').count()) &&
        (await $('#trial-dialog[open] [data-guide=sample].guide-focus').isVisible())
    );
    await scope.selectOption('errors');
    await $('.guide-error').waitFor();
    check(
      '选到异常演练后仍能点下一步',
      (await f('.sample-overview').count()) === 3 && (await $('.guide-next').isVisible()) && (await fits())
    );
    await shot('next');
    await next('选用本课样本', 'run');
    check(
      '下一步切换到本课的 1 组',
      (await scope.inputValue()) === 'priority' && (await f('.sample-overview').count()) === 1
    );
    await next('运行 1 组', 'result');
    await next('查看 B 组', 'done');
    check(
      '经下一步打开真实策略对比，未跳过任何操作',
      (await f('[data-route-a=order][data-route-b=amount]').count()) === 1 &&
        (await $('.guide-copy h3').innerText()).includes('完成了')
    );
    await exit();
    check('未请求真实模型，无控制台或资源错误', !calls.length && !errors.length);
    return { checks, errors };
  } catch (error) {
    await shot('failed');
    throw Error(
      group +
        ' ' +
        checks.length +
        ' ' +
        error.message.slice(0, 250) +
        ' ' +
        errors.join(' / ') +
        ' ' +
        (await p.evaluate(() => document.querySelector('#guide-window footer')?.innerText))
    );
  } finally {
    await ctx.close();
  }
}
