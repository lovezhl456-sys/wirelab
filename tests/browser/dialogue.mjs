// 每次用全新浏览器上下文。画布与多轮对话共享本次测试的发布记录。
export async function checkDialogue(page, base, group, images) {
  const touch = group === 'dialogue-touch';
  const ctx = await page
    .context()
    .browser()
    .newContext({
      viewport: touch ? { width: 375, height: 812 } : { width: 932, height: 834 },
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: touch ? 'reduce' : 'no-preference',
    });
  const errors = [],
    checks = [],
    requests = [];
  ctx.on('page', tab => {
    tab.setDefaultTimeout(5500);
    tab.on('pageerror', e => errors.push(e.message));
    tab.on('console', e => {
      if (e.type() === 'error') errors.push(e.text());
    });
    tab.on('response', r => {
      if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
    });
    tab.on('request', r => {
      if (r.url().includes('/api/') || r.url().includes('/fixtures/')) requests.push(r.url());
    });
  });
  const p = await ctx.newPage();
  const check = (name, value) => {
    if (!value) throw Error(name);
    checks.push(name);
  };
  const hit = loc => (touch ? loc.tap() : loc.click());
  const node = id => p.locator('.node[data-id="' + id + '"] .node-content');
  const fit = tab => tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  const capture = async (tab, id) => {
    if (images) await tab.screenshot({ path: images + '/' + group + '-' + id + '.png' });
  };
  const bind = async () => {
    const opened = ctx.waitForEvent('page', { timeout: 5500 });
    await hit(p.locator('#use-dialogue'));
    const t = await opened;
    await t.waitForURL('**/dialogue.html?snapshot=*');
    await t.locator('#lab-origin').waitFor();
    return t;
  };
  const send = async (t, text) => {
    const links = t.locator('.lab-answer .lab-link-button'),
      i = await links.count();
    await t.locator('#lab-input').fill(text);
    await hit(t.locator('#lab-send'));
    await links.nth(i).waitFor({ state: 'attached' });
    return t.locator('.lab-answer p').last().innerText();
  };
  const input = '订单 A2048 未提供照片，申请退款 180 元。';
  const canvas = async () => {
    await p.locator('#refund-speed').selectOption('.35');
    await p.locator('#refund-input').fill(input);
    await hit(p.locator('#refund-start'));
    await p.waitForFunction(
      () => document.querySelector('#refund-live').textContent === '本次运行完成',
      null,
      { timeout: 17000 }
    );
    return p.locator('.chat-turn.assistant p').last().innerText();
  };
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await hit(p.locator('a[href="/practice/wire-lab/"]:visible').first());
    } else await p.goto(base);
    await hit(p.locator('#load-refund'));
    await node('receipt').waitFor();
    if (touch) await hit(p.locator('#theme'));
    check('入口可用且无横向溢出', await fit(p));
    if (!touch) {
      await node('receipt').dblclick();
      await p.locator('#child-publish').click();
      await p.locator('#release-confirm').click();
      await p.waitForFunction(() =>
        document.querySelector('#child-release-state').textContent.includes('已发布 v1')
      );
      await p.locator('#child-back').click();
    }
    const a = await bind();
    check(
      '快照与阈值已显示',
      (await a.locator('#lab-origin').innerText()).includes('来自画布') &&
        (await a.locator('#lab-limit').innerText()).includes('100')
    );
    const ask = await send(a, '收纳盒有裂痕，我想退 180 元，还没提供照片。');
    await hit(a.locator('.lab-answer .lab-link-button').last());
    await a.locator('.path-info').waitFor();
    check('追问不伪造轨迹', ask.includes('订单号') && !(await a.locator('.path-map').count()));
    const answer = await send(a, '订单号是 A2048，先按刚才说的金额处理。');
    check('100 元版要求补件', answer.includes('需要补充凭证'));
    await hit(a.locator('.lab-answer .lab-link-button').last());
    const map = a.locator('.path-map');
    await map.locator('[data-node=risk]').waitFor();
    check(
      '只含真实节点，默认选中金额判断',
      !(await map.locator('[data-node=route],[data-node=parse]').count()) &&
        (await map.locator('.inspected[data-node=risk]').count()) === 1
    );
    await hit(a.locator('.path-field[data-field=amount]'));
    check(
      '点金额找来源',
      (await a
        .locator('.path-source')
        .innerText()
        .then(
          x =>
            x.includes('第 1 轮') && x.includes('写入 v') && x.includes('读取 v') && x.includes('需核对凭证')
        )) && (await a.locator('.lab-exchange.is-origin[data-round="1"]').count()) === 1
    );
    check('追溯图无横向溢出', await fit(a));
    const comet = map.locator('.path-comet').first();
    const moved = await comet.evaluate(async el => {
      const x = getComputedStyle(el).strokeDashoffset;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return x !== getComputedStyle(el).strokeDashoffset;
    });
    check('彗尾随动态偏好绘制', moved !== touch);
    await capture(a, 'amount');
    const jump = a.locator('.path-jump');
    await jump.selectOption({ index: 0 });
    check('按执行顺序定位首节点', (await map.locator('.inspected[data-node=lookup]').count()) === 1);
    await hit(map.locator('[data-node=receipt]'));
    await hit(a.locator('.path-head button'));
    await hit(map.locator('[data-node=format]'));
    await hit(a.locator('.path-values summary'));
    check('下钻回执可看输入输出', (await a.locator('.path-values').innerText()).includes('A2048'));
    await hit(a.locator('.path-bar button').first());
    await hit(a.locator('[data-view=linkage]'));
    await hit(a.locator('[data-edge=feedback]'));
    await hit(a.locator('#linkage-inspector .lab-link-button').first());
    await map.locator('.inspected[data-node=evidence]').waitFor();
    check(
      '反馈定位实际凭证判断',
      await a
        .locator('.path-reason')
        .innerText()
        .then(t => t.includes('补充资料'))
    );
    const network = requests.length;
    await a.reload();
    await hit(a.locator('.lab-answer .lab-link-button').last());
    await map.waitFor();
    check('刷新后回看没有新增调用', requests.length === network && (await fit(a)));
    if (touch) {
      await hit(a.locator('#lab-theme'));
      check(
        '小屏切换深色后仍可操作',
        (await a.locator('html').getAttribute('data-theme')) === 'dark' && (await fit(a))
      );
      await capture(a, 'dark');
    } else {
      check('画布与对话 100 元回执一致', (await canvas()) === answer);
      await node('receipt').dblclick();
      await node('format').click();
      const pattern = p.locator('#lab-fields [data-field=pattern]');
      await pattern.fill('新版回执 {{order}} · {{amount}} 元 · {{decision}}');
      await pattern.press('Tab');
      await p.locator('#child-publish').click();
      await p.locator('#release-confirm').click();
      await p.waitForFunction(() =>
        document.querySelector('#child-release-state').textContent.includes('已发布 v2')
      );
      await p.locator('#child-back').click();
      await node('risk').click();
      const limit = p.locator('[data-field=limit]');
      await limit.fill('220');
      await limit.press('Tab');
      const b = await bind();
      check('咨询显示 220 元规则', (await send(b, '退款规则是什么？')).includes('220'));
      const answerB = await send(b, input);
      check(
        '画布与对话 220 元回执一致，使用新版',
        answerB.includes('新版回执') && answerB.includes('已自动通过') && (await canvas()) === answerB
      );
      await b.locator('.lab-answer .lab-link-button').last().click();
      await b.locator('.path-map').waitFor();
      check(
        '220 元跳过凭证节点',
        !(await b.locator('.path-map [data-node=evidence]').count()) &&
          (await b.locator('.path-reason').innerText()).includes('220')
      );
      await b.locator('#lab-simulate').click();
      await b.locator('#sim-start').click();
      await b.locator('#sim-status[data-status=deviation]').waitFor();
      check(
        '自动客户在首处偏差停止，保留新版子流程回执',
        (await b.locator('.lab-exchange').count()) === 1 &&
          (await b.locator('.lab-answer p').textContent()).includes('新版回执') &&
          /待补凭证.*核验通过/.test(await b.locator('#sim-reason').textContent())
      );
      await b.locator('#sim-profile').click();
      check(
        '实验记录含实际阈值和偏差证据',
        /凭证阈值 220 元/.test(await b.locator('#sim-content').textContent()) &&
          /A2048 #2 180 元 已自动通过/.test(await b.locator('.sim-story').textContent())
      );
      await capture(b, 'deviation');
      await b.locator('#sim-close').click();
      await b.locator('#sim-exit').click();
      check('离开实验恢复原来两轮对话', (await b.locator('.lab-exchange').count()) === 2);
      await a.reload();
      await a.locator('#lab-binding summary').click();
      check(
        '旧快照仍绑定 v1 和 100 元',
        (await a.locator('#lab-binding').innerText()).includes('v1') &&
          (await send(a, '退款规则是什么？')).includes('100')
      );
      const old = await send(a, '照片已上传，继续申请');
      check('旧会话继续执行原回执', old.includes('已自动通过') && !old.includes('新版回执'));
      await b.setViewportSize({ width: 1280, height: 900 });
      await b.locator('#lab-theme').click();
      await capture(b, 'bound');
    }
    check('无控制台或资源错误', !errors.length);
    return { checks, errors };
  } catch (e) {
    throw Error(
      group +
        ' @ ' +
        checks.length +
        ' ' +
        e.message +
        ' ' +
        errors.join(', ') +
        ' ' +
        p.url() +
        ' ' +
        (await p.locator('body').innerText()).slice(0, 120)
    );
  } finally {
    await ctx.close();
  }
}
