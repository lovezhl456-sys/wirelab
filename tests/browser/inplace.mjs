// 从正式页面操作，保留普通工作区的 DOM 引用。即使某个值碰巧相同，也能识别整页刷新或错误重建。
export async function inlineCheck(page, base, group, images) {
  const touch = group.endsWith('-touch'),
    width = touch ? 375 : 932;
  const ctx = await page
    .context()
    .browser()
    .newContext({
      viewport: { width, height: 834 },
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: 'reduce',
    });
  const p = await ctx.newPage(),
    errors = [],
    checks = [];
  p.setDefaultTimeout(6500);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 160));
  });
  p.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  p.on('request', r => {
    if (r.url().includes('/api/')) errors.push('意外模型请求 ' + r.url());
  });
  await p.addInitScript(() => {
    window.access = [];
    for (const [obj, methods] of [
      [Storage.prototype, ['getItem', 'setItem', 'removeItem', 'clear']],
      [indexedDB, ['open']],
      [window, ['open']],
    ]) {
      for (const key of methods) {
        const original = obj[key];
        obj[key] = function (...args) {
          if (window.monitor && !String(args[0]).startsWith('wirelab.tutorial.'))
            window.access.push(key + ' ' + args[0]);
          return original.apply(this, args);
        };
      }
    }
    window.snapshot = () =>
      JSON.stringify([
        Object.entries(localStorage)
          .filter(([k]) => !k.startsWith('wirelab.tutorial.'))
          .sort(),
        Object.entries(sessionStorage).sort(),
      ]);
  });
  const check = (name, value) => {
    if (!value) throw Error(name);
    checks.push(name);
  };
  const $ = s => p.locator(s),
    tap = el => (touch ? el.tap() : el.click()),
    click = s => tap($(s));
  const wait = ms => p.waitForTimeout(ms);
  const capture = async name => {
    if (images) await p.screenshot({ path: images + '/' + group + '-' + name + '.png' });
  };
  const ready = async (prev = '') => {
    await p.waitForFunction(
      last =>
        document.querySelector('.guide-session[data-error],.guide-finished') ||
        (document.querySelector('.guide-next:enabled') && document.documentElement.dataset.step !== last),
      prev,
      { timeout: 16000 }
    );
    if (await $('.guide-session[data-error]').count()) throw Error(await $('.guide-copy').innerText());
  };
  const step = async (selector = '.guide-next') => {
    const prev = await $('html').getAttribute('data-step');
    await click(selector);
    await ready(prev);
  };
  const complete = async () => {
    for (let i = 0; i < 24 && !(await $('.guide-finished').count()); i++) await step();
    if (!(await $('.guide-finished').count())) throw Error('未能完成本课');
  };
  const start = async id => {
    await click('.guide-entry');
    await click('[data-course="' + id + '"]');
    await ready();
    check(
      id + ' 在同一文档中使用唯一的正式工作区',
      await p.evaluate(
        () =>
          window.live?.doc === document &&
          document.body !== window.live.body &&
          !document.querySelector('iframe') &&
          document.querySelectorAll('main').length === 1 &&
          document.querySelectorAll('.appbar').length === 1 &&
          document.querySelectorAll('.guide-session').length === 1
      )
    );
  };
  const keep = async selector => {
    await wait(440);
    await p.evaluate(selector => {
      window.live = {
        doc: document,
        body: document.body,
        el: document.querySelector(selector),
        selector,
        url: location.href,
        data: window.snapshot(),
      };
      window.monitor = true;
      window.access = [];
    }, selector);
  };
  const restore = async (label, action = 'close') => {
    if (action === 'finish') {
      check(
        '完成课程后焦点进入返回工作区',
        await $('.guide-primary').evaluate(el => el === document.activeElement)
      );
      await p.keyboard.press('Enter');
    } else if (action === 'interrupt' && touch) {
      // 减少动效时演示只持续 260ms，两个独立的自动化请求可能在提交以后才点到关闭。
      check(
        '在演示确实开始但尚未提交连线时退出',
        await $('.guide-next').evaluate(next => {
          next.click();
          const running = next.disabled && document.querySelectorAll('.edge').length === 5;
          document.querySelector('.guide-session .guide-close').click();
          return running;
        })
      );
    } else {
      if (action === 'interrupt') await click('.guide-next');
      await click('.guide-session .guide-close');
    }
    await $('#guide-window').waitFor({ state: 'detached' });
    await wait(action === 'interrupt' ? 1950 : 470);
    const result = await p.evaluate(() => {
      window.monitor = false;
      const live = window.live;
      return {
        same:
          live.body === document.body &&
          live.el === document.querySelector(live.selector) &&
          live.url === location.href,
        clean: window.snapshot() === live.data,
        access: window.access,
        clear: !document.querySelector('.guide-mark,.guide-focus,.guide-shade,[data-lesson],.guide-session'),
      };
    });
    check(label + ' 接回原控件和网址，移除高亮与引导', result.same && result.clear);
    if (action === 'finish')
      check(
        '键盘完成课程后回到原教程入口',
        await $('.guide-entry').evaluate(el => el === document.activeElement)
      );
    if (result.access.length)
      throw Error(label + ' 访问普通工作区 ' + JSON.stringify(result.access.slice(0, 6)));
    check(label + ' 浏览器正式数据不变且无越界读写', result.clean);
  };
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await tap($('a[href="/practice/wire-lab/"]:visible').first());
    } else await p.goto(base);
    await $('.guide-entry:enabled').waitFor();
    if (touch) await click('#theme');
    const nodes = await $('.node').count();
    await click('#add');
    await $('#undo:enabled').waitFor();
    await keep('#canvas');
    await start('publish');
    await complete();
    check(
      '练习版 v2 发布后能回看练习 v1',
      (await $('.guide-finished').count()) && (await $('#subflow-pick').inputValue()) === '1'
    );
    await capture('publish');
    await restore('发布课', touch ? 'close' : 'finish');
    check('保留个人画布刚增加的节点', (await $('.node').count()) === nodes + 1);
    await click('#undo');
    await p.waitForFunction(n => document.querySelectorAll('.node').length === n, nodes);
    check('原画布的撤销栈可用', await $('#redo').isEnabled());

    await p.goto(base + '?flow=refund');
    await click('[data-refund-sample=auto]');
    await click('#rd-start');
    await $('#rd-next:enabled').waitFor();
    const before = await $('#refund-trace li').count();
    await keep('#rd-next');
    await start('scene-exchange');
    await p.evaluate(() => {
      // 课程依赖动作标识。即使产品改了按钮文案，也应当能定位、点击并核对业务结果。
      const observer = new MutationObserver(() => {
        const b = document.querySelector('[data-tour-id="service.confirm"]');
        if (b) {
          observer.disconnect();
          b.textContent = '提交本次换货';
        }
      });
      observer.observe(document.body, { subtree: true, childList: true });
    });
    await step('[data-start=exchange]');
    await step();
    await step();
    check('改动文案后仍高亮同一换货动作', (await $('.guide-focus').textContent()) === '提交本次换货');
    await step();
    await step();
    check('自动演示通过真实工作流提交换货', await $('.path-map [data-node=submit]').isVisible());
    await restore('跨页换货课');
    check(
      '原退款断点仍处于暂停位置',
      (await $('#rd-next').isEnabled()) && (await $('#refund-trace li').count()) === before
    );
    await click('#rd-next');
    await p.waitForFunction(n => document.querySelectorAll('#refund-trace li').length > n, before);
    check(
      '原退款单步可继续',
      (await $('#rd-next:enabled').isVisible()) || (await $('#refund-stop').isVisible())
    );
    await click('#refund-stop');

    await p.goto(base + 'dialogue.html');
    await $('.guide-entry:enabled').waitFor();
    await $('#lab-input').fill('订单 A2048 申请退款 63 元。');
    await click('#lab-send');
    await $('.lab-answer .lab-link-button').first().waitFor({ state: 'attached' });
    const text = '临时补充说明，还没有发送';
    await $('#lab-input').fill(text);
    await $('#lab-input').evaluate(el => el.setSelectionRange(2, 6));
    const answer = await $('.lab-answer p').first().textContent();
    await keep('#lab-input');
    await start('wire');
    await step('[data-mode=snap]');
    await restore('演示途中退出', 'interrupt');
    check(
      '保留未发文字、选区与原客服回复',
      (await $('#lab-input').inputValue()) === text &&
        (await $('#lab-input').evaluate(el => el.selectionStart === 2 && el.selectionEnd === 6)) &&
        (await $('.lab-answer p').first().textContent()) === answer
    );
    await keep('#lab-input');
    await start('wire');
    check('续练时恢复到连接端口', (await $('html').getAttribute('data-step')) === 'wire');
    await step();
    await step();
    check(
      '续练后完成真实连线和撤销',
      (await $('.edge').count()) === 5 && (await $('.guide-finished').isVisible())
    );
    await restore('续练');
    await keep('#lab-input');
    await start('strategy');
    await step();
    check(
      '操作卡与样本选择器在同一正式弹窗内',
      (await $('#trial-dialog[open] .guide-session').count()) === 1 &&
        (await $('#trial-dialog .guide-focus').count()) === 1
    );
    if (!touch) {
      await p.keyboard.press('Shift+Tab');
      check(
        '样本选择器反向切换到引导卡，焦点留在弹窗',
        await $('#trial-dialog .guide-close').evaluate(
          el => el === document.activeElement && document.hasFocus()
        )
      );
      await p.keyboard.press('Tab');
      check(
        '引导卡正向切换到样本选择器',
        await $('[data-guide=sample]').evaluate(el => el === document.activeElement)
      );
    }
    await capture('strategy');
    await restore('业务弹窗中退出');
    await click('#lab-send');
    await $('.lab-answer .lab-link-button').nth(1).waitFor({ state: 'attached' });
    check('退出后能继续发送，未额外触发一轮', (await $('.lab-answer').count()) === 2);
    await click('#lab-simulate');
    await $('#sim-start').waitFor();
    if (touch) await $('.sim-choose').selectOption('orderSilent');
    else await click('[data-card=orderSilent]');
    await click('#sim-start');
    await $('.sim-why').first().waitFor();
    await click('.guide-entry');
    await click('[data-course=wire]');
    await ready();
    await wait(2200);
    await click('.guide-session .guide-close');
    check(
      '自动模拟客户保持暂停，练习期间没有抢发',
      (await $('.sim-why').count()) === 1 && (await $('#sim-continue').isEnabled())
    );
    await click('#sim-continue');
    await $('.sim-why').nth(1).waitFor();
    await click('#sim-pause');
    check('退出后显式继续才发第二句', (await $('.sim-why').count()) === 2);

    await p.goto(base + '?node=loop');
    await $('.guide-entry:enabled').waitFor();
    await click('#lab-run');
    await p.evaluate(() => {
      window.loop = document.querySelector('#lab-log');
    });
    await click('.guide-entry');
    await click('[data-course=wire]');
    await ready();
    const count = await p.evaluate(() => window.loop.childElementCount);
    await wait(2250);
    check(
      '运行中的循环暂停，日志没有串到练习区',
      count > 0 &&
        (await p.evaluate(
          n =>
            window.loop.childElementCount === n && document.querySelector('#lab-log').childElementCount === 0,
          count
        ))
    );
    await click('.guide-session .guide-close');
    await $('#lab-log .lab-json').waitFor({ state: 'attached' });
    check(
      '退出后原循环继续执行到第 3 轮',
      await $('#lab-log').evaluate(log => log === window.loop && log.textContent.includes('第 3 / 3 轮'))
    );

    await p.goto(base + '?flow=refund&subflow=receipt&subview=compare&tutorial=insert');
    await ready();
    await click('.guide-session .guide-close');
    check(
      '预览深链接进入教程后恢复正式弹窗及三份回执',
      (await $('#release-dialog:modal').count()) === 1 &&
        (await $('#batch-status')
          .textContent()
          .then(s => s.includes('3 笔')))
    );
    // 在本组独有的浏览器上下文里先真实发布 v1，再在练习里发布 v3。
    await click('#release-confirm');
    await p.waitForFunction(() =>
      document.getElementById('child-release-state').textContent.includes('已发布 v1')
    );
    await keep('#child-release-state');
    await start('rollback');
    await complete();
    check('回退练习独立发布 v3', /v3/.test(await $('#child-release-state').textContent()));
    await restore('回退课');
    await p.goto(base + '?flow=refund&subflow=receipt&subview=versions');
    await $('#subflow-pick option[value="1"]').waitFor({ state: 'attached' });
    check(
      '重新打开正式发布记录仍只有原来的 v1',
      (await $('#subflow-pick option').count()) === 1 && (await $('#subflow-pick').inputValue()) === '1'
    );

    // 模拟跨实验室页面延迟和缺失。只改本次隔离浏览器的响应，随后恢复真实资源。
    await p.goto(base);
    await $('.guide-entry:enabled').waitFor();
    const other = base + 'dialogue.html';
    const theme = await $('html').getAttribute('data-theme');
    let release;
    const delayed = new Promise(resolve => {
      release = resolve;
    });
    await p.route(
      other,
      async route => {
        await delayed;
        await route.continue();
      },
      { times: 1 }
    );
    await click('.guide-entry');
    await click('[data-course=scene-parcel]');
    await $('.guide-session[data-loading]').waitFor();
    await click('#theme');
    check('加载阶段不会把误点传给正式控件', theme === (await $('html').getAttribute('data-theme')));
    await p.keyboard.press('Escape');
    await $('.guide-session').waitFor({ state: 'detached' });
    await click('.guide-entry');
    await click('[data-course=wire]');
    await ready();
    release();
    await wait(520);
    check(
      '取消后迟到的页面响应不会接管新课程',
      (await $('#canvas').isVisible()) &&
        !(await $('#lab-input').count()) &&
        (await $('html').getAttribute('data-lesson')) === 'wire'
    );
    await click('.guide-session .guide-close');
    await p.reload();
    await $('.guide-entry:enabled').waitFor();
    await p.route(
      other,
      r => r.fulfill({ status: 200, contentType: 'text/html', body: '<main>失效的页面</main>' }),
      { times: 1 }
    );
    await click('.guide-entry');
    await click('[data-course=scene-parcel]');
    await $('.guide-session[data-error]').waitFor();
    check(
      '缺少正式目标时提供重试，保留原画布',
      (await $('#canvas').isVisible()) && (await $('.guide-primary').innerText()) === '重试本步'
    );
    await click('.guide-primary');
    await ready();
    check('资源恢复后在真实页面重试', await $('[data-scene=shipping].guide-focus').isVisible());
    await click('.guide-session .guide-close');
    await p.reload();
    await $('.guide-entry:enabled').waitFor();
    const failed = new Promise(resolve => {
      release = resolve;
    });
    await p.route(
      other,
      async r => {
        await failed;
        await r.fulfill({ status: 200, contentType: 'text/html', body: '<main>无效页面</main>' });
      },
      { times: 1 }
    );
    await click('.guide-entry');
    await click('[data-course=scene-parcel]');
    await $('.guide-session[data-loading]').waitFor();
    await click('.guide-session .guide-close');
    await click('.guide-entry');
    await click('[data-course=wire]');
    await ready();
    release();
    await wait(520);
    check(
      '旧课程的延迟失败不在新课程中显示错误',
      (await $('html').getAttribute('data-lesson')) === 'wire' &&
        !(await $('.guide-session[data-error]').count()) &&
        (await $('.guide-next').isEnabled())
    );
    await click('.guide-session .guide-close');
    check('未产生练习新窗口或非预期请求', ctx.pages().length === 1 && !errors.length);
    return { width, checks, errors };
  } catch (error) {
    await capture('failed');
    throw Error(error.message + ' · ' + checks.length + ' 项后 · ' + errors.slice(0, 2).join(' '));
  } finally {
    await ctx.close();
  }
}
