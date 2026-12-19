// 从主导航打开两页，逐个点击「下一步」，每步依据练习区反馈验收。
export async function checkNext(page, base, group, images) {
  const touch = group.endsWith('-touch');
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
    errors = [];
  p.setDefaultTimeout(6200);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
  });
  p.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  p.on('request', r => {
    if (r.url().includes('/api/')) errors.push(r.url());
  });
  const check = (name, ok) => {
    if (!ok) throw Error(name);
    checks.push(name);
  };
  const $ = s => p.locator(s),
    frame = p,
    f = s => frame.locator(s);
  const tap = el => (touch ? el.tap() : el.click()),
    go = () => tap($('.guide-next'));
  const action = name => tap($('#guide-window').getByRole('button', { name, exact: true }));
  const shot = async id => {
    if (images) await p.screenshot({ path: images + '/' + group + '-' + id + '.png' });
  };
  const step = async id => {
    await f('html[data-step="' + id + '"]').waitFor({ state: 'attached' });
    if (id === 'done') {
      await $('.guide-finished').waitFor();
      return;
    }
    await f('.guide-focus').first().waitFor();
    await $('.guide-next:enabled').waitFor();
    const fits = await $('.guide-next').evaluate(b => {
      const box = b.getBoundingClientRect();
      return (
        box.left >= 0 &&
        box.right <= innerWidth &&
        box.bottom <= innerHeight + 1 &&
        b.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) &&
        b.closest('footer').scrollWidth <= b.closest('footer').clientWidth + 1
      );
    });
    if (!fits) throw Error(id + ' 下一步被遮挡或溢出');
  };
  const advance = async id => {
    await go();
    await step(id);
  };
  const pick = async (course, id) => {
    await tap($('[data-course="' + course + '"]'));
    await step(id);
  };
  const completed = async (course, count) => {
    const progress = await p.evaluate(
      k => JSON.parse(localStorage.getItem('wirelab.tutorial.v1.' + k)),
      course
    );
    check(
      course + ' 全步完成，未记为跳过',
      progress.step === count && !progress.skipped.length && (await $('.guide-finished').count())
    );
  };
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await tap($('a[href="/practice/wire-lab/"]:visible').first());
    } else await p.goto(base);
    await $('#load-refund:enabled').waitFor();
    if (touch) await tap($('#theme'));
    await tap($('.guide-entry'));
    await pick('wire', 'snap');
    await advance('wire');
    check('启用端口吸附', (await f('[data-mode=snap]').getAttribute('aria-pressed')) === 'true');
    // 在同一帧取到握手、连线和按钮状态，避免慢速环境的跨帧读取误判。
    await go();
    const clasp = await p.waitForFunction(() => {
      const doc = document;
      if (doc?.querySelector('#hand-layer[data-stage=clasp]'))
        return {
          edges: doc.querySelectorAll('.edge').length,
          disabled: document.querySelector('.guide-next').disabled,
        };
    });
    const { edges, disabled } = await clasp.jsonValue();
    check('握手演示期间还未连线，防止重复提交', edges === 5 && disabled);
    await shot('clasp');
    await step('undo');
    check(
      '确实新增一条正确的线',
      (await f('.edge').count()) === 6 && (await f('.edge[data-from=ask][data-to=order]').count()) === 1
    );
    await advance('done');
    await completed('wire', 3);
    check('撤销后回到 5 条线', (await f('.edge').count()) === 5);
    await action('重来');
    await step('snap');
    await tap(f('[data-mode=snap]'));
    await step('wire');
    await tap(f('[data-id=ask] .port[data-dir=out]'));
    await f('.port.pending').waitFor();
    await advance('undo');
    check('手动点第一个端口后可交给下一步', (await f('.edge').count()) === 6);
    await tap(f('#undo'));
    await step('done');
    await action('返回工作区');
    await $('#guide-window').waitFor({ state: 'detached' });
    await tap($('.lab-nav a[href="./dialogue.html"]'));
    await tap($('.guide-entry'));
    await pick('refund', 'request');
    await advance('order');
    await advance('fork');
    check(
      '会话只有两轮且沿用首轮金额',
      (await f('.lab-exchange').count()) === 2 && (await f('.lab-answer').last().innerText()).includes('180')
    );
    await advance('flow');
    await advance('limit');
    const input = f('[data-guide=limit]');
    await input.fill('180');
    await $('.guide-error').waitFor();
    await shot('limit');
    await advance('compare');
    check('错误输入被更正为 220', (await input.inputValue()) === '220');
    await advance('done');
    await completed('refund', 6);
    check(
      '实际比较停在金额判断',
      (await f('.trial-content[data-divergence=risk][data-route-a=out][data-route-b=else]').count()) === 1
    );
    await action('课程目录');
    await pick('memory', 'request');
    await advance('order');
    await advance('trace');
    await advance('amount');
    await advance('done');
    await completed('memory', 4);
    check(
      '追溯到第 1 轮原话',
      (await f('.lab-exchange[data-round="1"].is-origin').count()) === 1 &&
        (await f('.path-source blockquote').innerText()).includes('180')
    );
    await action('课程目录');
    await pick('strategy', 'evaluate');
    await advance('sample');
    await advance('run');
    await advance('result');
    await advance('done');
    await completed('strategy', 4);
    check('实际比较两种策略', (await f('[data-route-a=order][data-route-b=amount]').count()) === 1);
    await action('课程目录');
    await pick('wire', 'snap');
    await advance('wire');
    // 减少动效时，触屏版只保留 260ms。把两个点击放在同一帧，避免机器繁忙时误测成演示结束后暂停。
    if (touch)
      await p.evaluate(() => {
        document.querySelector('.guide-next').click();
        document.querySelector('.guide-session button[title*="暂停教程"]').click();
      });
    else {
      await go();
      await action('暂停');
    }
    await pick('wire', 'wire');
    check('演示中暂停可重建未提交的步骤', (await f('.edge').count()) === 5);
    if (!touch) {
      await go();
      await f('#hand-layer[data-stage=reach]').waitFor();
      await tap(f('[data-id=ask] .port[data-dir=out]'));
      await f('.port.pending').waitFor();
      await p.waitForTimeout(1850);
      check(
        '演示中手动接管，旧延迟操作不会再执行',
        (await f('.edge').count()) === 5 && (await $('.guide-next').isEnabled())
      );
      await tap(f('[data-id=order] .port[data-dir=in]'));
      await step('undo');
    }
    await action('退出教程');
    await $('#guide-window').waitFor({ state: 'detached' });
    check(
      '练习未生成正式对话，未调用外部模型，无控制台或资源错误',
      !(await $('.lab-exchange').count()) && !errors.length
    );
    return { checks, errors };
  } catch (error) {
    await shot('failed');
    throw Error(
      group +
        ' ' +
        checks.length +
        ' ' +
        error.message.slice(0, 240) +
        ' ' +
        errors.join(' / ') +
        ' ' +
        (await p.evaluate(() => document.querySelector('#guide-window footer')?.innerText))
    );
  } finally {
    await ctx.close();
  }
}
