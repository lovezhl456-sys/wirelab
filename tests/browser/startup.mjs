// 各用一个全新上下文。统计打开页面到网络空闲的全部脚本，包含动态加载与第三方库。
export async function checkStartup(page, base) {
  const checks = [],
    errors = [],
    measures = {};
  const check = (ok, label) => {
    if (!ok) throw Error(label);
    checks.push(label);
  };

  async function coldPage(name, limit, forbidden, exercise) {
    const context = await page
      .context()
      .browser()
      .newContext({ viewport: { width: 1280, height: 860 } });
    const p = await context.newPage();
    p.setDefaultTimeout(9000);
    const scripts = [];
    p.on('request', request => {
      if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname);
    });
    p.on('pageerror', error => errors.push(error.message));
    p.on('response', response => {
      if (response.status() >= 400) errors.push(response.status() + ' ' + response.url());
    });
    try {
      await p.goto(new URL(name, base).href);
      await p.locator('.guide-entry:enabled').waitFor();
      await p.waitForLoadState('networkidle');
      const bytes = await p.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .filter(entry => new URL(entry.name).pathname.endsWith('.js'))
          .reduce((total, entry) => total + entry.decodedBodySize, 0)
      );
      measures[name] = { scripts: scripts.length, bytes };
      check(
        scripts.length > 0 && scripts.length <= limit,
        name + ' 首屏脚本请求 ' + scripts.length + '，上限 ' + limit
      );
      const unexpected = scripts.filter(path => forbidden.some(fragment => path.includes(fragment)));
      check(!unexpected.length, name + ' 按需加载边界 ' + unexpected.join(', '));
      await exercise(p);
    } finally {
      await context.close();
    }
  }

  await coldPage(
    'index.html',
    40,
    ['/refund/session.js', '/history/', '/studio/controller.js', '/workflow/runner.js'],
    async p => {
      await p.locator('#studio-launch').click();
      await p.locator('[data-studio=route]').first().waitFor();
      await p.locator('#close-play').click();
      await p.locator('#load-refund').click();
      await p.locator('#refund-input').waitFor();
      check((await p.locator('[data-studio=route]').count()) === 1, '工具和退款流程只挂载一次');
    }
  );
  await coldPage(
    'dialogue.html',
    30,
    ['/vendor/rete-', '/history/', '/workflow/runner.js', '/engine/execution.js', '/model-client.js'],
    async p => {
      const target = new URL('src/dialogue/engine/execution.js', base).href;
      const before = await p.evaluate(() => sessionStorage.getItem('wirelab.dialogue.v1'));
      const input = p.locator('#lab-input');
      const message = '收纳盒破损，申请退款 180 元。';
      // 精确拦截一次。后续点击必须重新请求模块，不能重复提交或污染记忆。
      await p.route(target, route => route.abort('failed'), { times: 1 });
      await input.fill(message);
      await p.locator('#lab-send').click();
      await p.locator('#lab-chat-status').filter({ hasText: '消息已保留' }).waitFor();
      check(
        (await input.inputValue()) === message && (await input.isEditable()),
        '首次加载失败后保留可编辑原话'
      );
      check(
        before === (await p.evaluate(() => sessionStorage.getItem('wirelab.dialogue.v1'))),
        '未执行的轮次不写入会话'
      );
      await p.locator('#lab-send').click();
      await p.locator('.lab-answer .lab-link-button').first().waitFor({ state: 'attached' });
      const turns = await p.evaluate(() => JSON.parse(sessionStorage.getItem('wirelab.dialogue.v1')).turns);
      check(
        turns.length === 1 && turns[0].round === 1 && turns[0].input === message && !turns[0].failed,
        '重试后只提交一轮'
      );
    }
  );
  return { checks, errors, measures };
}
