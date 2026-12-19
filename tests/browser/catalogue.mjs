// 教程中心的目录、组合筛选与恢复。生产数据和测试数据分别留在两个独立上下文。
export async function checkCatalogue(page, base, group, images) {
  const touch = group.endsWith('-touch'),
    width = touch ? 375 : 932;
  const ctx = await page
    .context()
    .browser()
    .newContext({
      viewport: { width, height: 834 },
      isMobile: touch,
      hasTouch: touch,
      reducedMotion: touch ? 'reduce' : 'no-preference',
    });
  const p = await ctx.newPage(),
    checks = [],
    errors = [];
  p.setDefaultTimeout(7000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  p.on('request', r => {
    if (r.url().includes('/api/')) errors.push(r.url());
  });
  const check = (label, condition) => {
    if (!condition) throw Error(label);
    checks.push(label);
  };
  const shot = async id => {
    if (images) await p.screenshot({ path: images + '/' + group + '-' + id + '.png' });
  };
  const $ = s => p.locator(s),
    guide = $('#guide-window'),
    menu = $('.guide-menu');
  const f = s => p.locator(s);
  const tap = el => (touch ? el.tap() : el.click()),
    click = s => tap($(s));
  const action = name => tap(guide.getByRole('button', { name, exact: true }));
  const list = () => $('[data-course]').evaluateAll(els => els.map(el => el.dataset.course));
  const step = async id => {
    await f('html[data-step="' + id + '"]').waitFor({ state: 'attached' });
    if (id === 'done') await $('.guide-finished').waitFor();
    else await $('.guide-next:enabled').waitFor();
  };
  const next = async id => {
    await click('.guide-next');
    await step(id);
  };
  const close = async () => {
    await action('退出教程');
    await guide.waitFor({ state: 'detached' });
  };
  const open = async () => {
    await click('.guide-entry');
    await menu.waitFor();
  };
  const fits = () =>
    p.evaluate(() =>
      [
        document.documentElement,
        document.querySelector('#guide-window'),
        document.querySelector('.guide-list'),
      ].every(el => el.scrollWidth <= el.clientWidth + 1)
    );
  const search = $('.guide-filters input'),
    filter = $('.guide-filters select');
  const key = id => 'wirelab.tutorial.v1.' + id;
  const progress = id => p.evaluate(k => JSON.parse(localStorage.getItem(k)), key(id));
  async function initial() {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await tap($('a[href="/practice/wire-lab/"]:visible').first());
    } else await p.goto(base);
    await $('#load-refund:enabled').waitFor();
  }
  try {
    await initial();
    if (touch) await click('#theme');
    await open();
    if (!touch) {
      await $('.guide-menu .guide-close').focus();
      await p.keyboard.press('Shift+Tab');
      check(
        '目录首项反向切换到末课且焦点没有离开页面',
        await $('[data-course]')
          .last()
          .evaluate(el => document.hasFocus() && el === document.activeElement)
      );
      await p.keyboard.press('Tab');
      check(
        '末课正向切换回退出按钮',
        await $('.guide-menu .guide-close').evaluate(el => el === document.activeElement)
      );
      await p.keyboard.press('Escape');
      await guide.waitFor({ state: 'detached' });
      check(
        '键盘关闭目录回到正式入口',
        await $('.guide-entry').evaluate(el => el === document.activeElement)
      );
      await p.keyboard.press('Enter');
      await menu.waitFor();
    }
    const courses = await list();
    check(
      '完整目录有 66 课、12 个主题，全目录和卡片没有溢出',
      courses.length === 66 &&
        new Set(courses).size === 66 &&
        (await $('[data-topic]').count()) === 13 &&
        (await fits())
    );
    await shot('start');
    const picked = [];
    for (const [level, n] of [
      ['P0', 19],
      ['P1', 27],
      ['P2', 20],
    ]) {
      await click('[data-level=' + level + ']');
      const ids = await list();
      check(
        level + ' 课程无重复且分级正确',
        ids.length === n && ids.every(id => !picked.includes(id)) && (await fits())
      );
      picked.push(...ids);
    }
    await click('[data-topic=nodes]');
    check(
      '选主题自动解除其他难度限制',
      (await list()).length === 11 && (await list()).every(id => id.startsWith('node-'))
    );
    await search.fill('HTTP');
    check('支持小写与大写搜索', JSON.stringify(await list()) === '["node-http"]');
    await search.fill('阈值 断点');
    check('无匹配时保留筛选和清除入口', await $('.guide-empty').isVisible());
    await action('清除筛选');
    await search.fill('阈值 断点');
    check('可按步骤的关键词组合检索', (await list()).includes('breakpoint'));
    await search.fill('彗尾');
    check(
      '特效关键词返回两节相关课',
      (await list()).includes('particles') && (await list()).includes('electric')
    );
    await click('[data-course=particles]');
    await step('fx-off');
    await action('指给我看');
    await action('演示一次');
    check('指路和演示不推进进度', (await progress('particles')).step === 0);
    await tap(f('[data-fx=off]'));
    await step('fx-particles');
    await click('.guide-entry');
    await menu.waitFor();
    check(
      '练习时能从正式页顶部直接回到教程中心',
      (await menu.isVisible()) && !(await $('.guide-session').count())
    );
    check(
      '返回目录保留关键词和当前步骤',
      (await search.inputValue()) === '彗尾' &&
        (await $('[data-course=particles]').innerText()).includes('继续第 2 步')
    );
    await filter.selectOption('active');
    check('搜索和继续学习可叠加', JSON.stringify(await list()) === '["particles"]');
    await close();
    await p.reload();
    await open();
    check(
      '刷新后优先续练',
      (await $('.guide-feature').innerText()).includes('继续学习') &&
        (await $('.guide-feature').innerText()).includes('彗尾')
    );
    await click('.guide-feature');
    await step('fx-particles');
    check('重新构建出原线效果', (await f('[data-fx=off]').getAttribute('aria-pressed')) === 'true');
    await next('fx-crystal');
    await next('fx-comet');
    await next('speed');
    await next('done');
    check('前一步手动，后面自动完成', (await progress('particles')).step === 5);
    await action('下一课 →');
    await step('fx-comet');
    check('下一课仍在同一主题', (await $('#guide-title').innerText()).includes('电弧'));
    await action('跳过');
    await step('arc');
    await action('暂停');
    await filter.selectOption('done');
    check(
      '已完成仅包含完整课程',
      JSON.stringify(await list()) === '["particles"]' &&
        (await $('.guide-stats').innerText()).includes('1 / 66')
    );
    await close();
    await p.goto(new URL('dialogue.html?tutorial=center', base).href);
    await menu.waitFor();
    check(
      '对话入口共享进度，保留对话推荐顺序',
      (await list())[0] === 'refund' &&
        (await $('[data-course=particles]').getAttribute('data-progress')) === 'done'
    );
    await click('[data-course=electric]');
    await step('arc');
    check('跨入口恢复未完成课，保留跳过的步骤', (await progress('electric')).skipped[0] === 0);
    await action('重来');
    await step('fx-comet');
    check(
      '重来只重置本课',
      (await progress('electric')).step === 0 && (await progress('particles')).step === 5
    );
    await close();
    await p.goto(new URL('?tutorial=P2', base).href);
    await menu.waitFor();
    check(
      '分级直达链接只显示指定课程',
      (await list()).length === 20 && (await $('[data-level=P2]').getAttribute('aria-pressed')) === 'true'
    );
    await click('[data-topic=tools]');
    await search.fill('并行');
    await shot('tools');
    check('P2 可按工具名筛选', JSON.stringify(await list()) === '["tool-tokens","tool-timeline"]');
    await close();
    await p.goto(new URL('?tutorial=wire', base).href);
    await step('snap');
    await next('wire');
    await action('跳过');
    await step('undo');
    await tap(f('#undo'));
    await step('done');
    await action('课程目录');
    await filter.selectOption('skipped');
    check('待补练筛出跳过的课', JSON.stringify(await list()) === '["wire"]');
    await click('[data-course=wire]');
    await step('wire');
    check(
      '补练恢复已完成的吸附步骤',
      (await f('[data-mode=snap]').getAttribute('aria-pressed')) === 'true' &&
        (await progress('wire')).skipped[0] === 1
    );
    await next('done');
    check(
      '补练只需完成跳过的一步，撤销自动重建',
      (await f('.edge').count()) === 5 && !(await progress('wire')).skipped.length
    );
    await close();
    check('无模型请求、页面或资源错误', !errors.length);
    return { checks, errors };
  } catch (e) {
    await shot('failed');
    throw Error(group + ' ' + checks.length + ' ' + e.message.slice(0, 270) + ' ' + errors.join(' / '));
  } finally {
    await ctx.close();
  }
}
