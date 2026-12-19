// 从总导航进入，独立的本地会话库，不访问真实模型。
export async function checkTrials(page, base, group, images) {
  const touch = group === 'trial-touch',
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
  p.setDefaultTimeout(6500);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
  });
  p.on('request', r => {
    if (/\/api\/|\/fixtures\//.test(r.url())) calls.push(r.url());
  });
  p.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  const check = (name, v) => {
    if (!v) throw Error(name);
    checks.push(name);
  };
  const $ = s => p.locator(s),
    popup = $('#trial-dialog'),
    tap = el => (touch ? el.tap() : el.click());
  const press = text => tap(popup.getByRole('button', { name: text, exact: true }));
  const shot = async id => {
    if (images) await p.screenshot({ path: images + '/' + group + '-' + id + '.png' });
  };
  const fits = () =>
    p.evaluate(() =>
      [document.documentElement, document.querySelector('#trial-body')].every(
        e => e.scrollWidth <= e.clientWidth + 1
      )
    );
  const title = text =>
    p.waitForFunction(t => document.querySelector('#trial-title').textContent === t, text);
  const send = async text => {
    const links = $('.lab-answer .lab-link-button'),
      n = await links.count();
    await $('#lab-input').fill(text);
    await tap($('#lab-send'));
    await links.nth(n).waitFor({ state: 'attached' });
  };
  const close = () => tap($('#trial-close'));
  const compare = async () => {
    await press('运行 B 并对比');
    await title('同步回放');
    await $('.trial-finding').waitFor();
  };
  const current = () => $('.trial-line>strong').last().innerText();
  const original = () => p.evaluate(() => sessionStorage.getItem('wirelab.dialogue.v1'));
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await tap($('a[href="/practice/wire-lab/"]:visible').first());
    } else await p.goto(base);
    await tap($('.lab-nav a[href="./dialogue.html"]'));
    await $('#lab-examples button').first().waitFor();
    if (touch) await tap($('#lab-theme'));
    await send('收纳盒有裂痕，申请退款 180 元，未提供照片。');
    await send('订单号是 A2048。');
    await send('已上传照片，继续办理。');
    const source = await original();
    await tap($('#turn-numbers button').nth(1));
    await tap($('#turn-snapshot'));
    await title('本轮变化');
    check('可查看当轮记忆变化', (await $('#trial-body').innerText()).includes('反馈后'));
    await press('从这里另试 ↗');
    await press('换流程版本');
    await p.getByLabel('核验阈值（元）').fill('220');
    await p.getByLabel('分支名称').fill('门槛 220');
    await compare();
    await $('.trial-map').waitFor();
    check(
      '首差在金额判断且 B 没有未来轮次',
      (await current()).includes('需核对凭证') && (await $('.trial-b.trial-card').innerText()).includes('220')
    );
    check('对照画布不溢出', await fits());
    await shot('compare');
    const count = calls.length;
    await press('回到起点');
    await press('▶ 播放');
    await p.waitForFunction(
      () => document.querySelector('.trial-controls .trial-main').textContent.includes('播放'),
      null,
      { timeout: 12000 }
    );
    check('播放到首个决定自动暂停', (await current()).includes('需核对凭证'));
    await press('下一步');
    check('未访问的一侧保留空白', (await $('.trial-b.trial-card').innerText()).includes('没有这个步骤'));
    await p.getByLabel('自动暂停位置').selectOption('wording');
    check('文案差异可下钻子图', (await current()).includes('填写回执'));
    check('同步播放不发出业务请求', calls.length === count);
    await p.getByLabel('B 的下一轮').fill('查一下进度');
    await press('继续 B');
    await p.waitForFunction(() =>
      document.querySelector('.trial-line>strong').textContent.includes('第 3 轮')
    );
    check('B 独立续聊且 A 原始记录逐字相同', source === (await original()));
    await close();
    await p.reload();
    await tap($('#lab-history'));
    await $('.trial-record').first().waitFor();
    check('刷新后重新打开已归档分支', (await $('.trial-record').count()) === 3);
    await tap($('.trial-record').filter({ hasText: '门槛 220' }).first().getByText('对比原会话'));
    await title('同步回放');
    check('重开后首差不变', (await current()).includes('需核对凭证'));
    await close();
    await tap($('#turn-numbers button').nth(1));
    await tap($('#turn-fork'));
    await press('改记忆或策略');
    await p.getByLabel('凭证声明', { exact: true }).selectOption('已声明提交');
    await compare();
    check(
      '手动改凭证停在声明核对',
      (await current()).includes('核对凭证声明') && (await $('.trial-manual').isVisible())
    );
    await close();
    await tap($('#turn-fork'));
    await press('改客户原话');
    await p.getByLabel('新的客户原话').fill('订单号 A1024，金额改成 39 元');
    await compare();
    check('改原话后更换订单生效', (await $('.trial-b.trial-card').innerText()).includes('A1024'));
    await close();
    await tap($('#lab-new'));
    await $('.lab-welcome').waitFor();
    check('新建前保留原对话', (await $('.lab-exchange').count()) === 0);
    await tap($('#lab-evaluate'));
    const scope = popup.getByLabel('样本范围');
    await scope.selectOption('policy');
    check(
      '正式评测清单随策略范围更新，无教程按钮',
      (await $('.sample-overview').count()) === 9 &&
        !(await popup.getByRole('button', { name: /选用本课样本/ }).count())
    );
    await scope.selectOption('all');
    await press('运行全部样本');
    await $('.trial-matrix').waitFor();
    check(
      '23 组内置样本，双侧符合预期',
      (await $('.trial-matrix tbody tr').count()) === 23 && (await $('.trial-matrix .fail').count()) === 0
    );
    check('评测表格无溢出', await fits());
    await shot('matrix');
    await tap($('.trial-matrix tr').filter({ hasText: '只改回执文案' }).locator('button').last());
    await title('同步回放');
    check('区分文案变化和路由变化', (await $('.trial-finding').innerText()).includes('路线相同，回执变化'));
    await press('存为样本');
    await title('标注对话样本');
    await p.getByLabel('样本名称').fill('刻意失败');
    await popup.getByLabel('预期动作').first().selectOption('pause');
    await press('保存测试样本');
    await title('策略评测');
    const option = popup.getByText('自定义 · 刻意失败', { exact: true });
    await option.waitFor({ state: 'attached' });
    await p.getByLabel('样本范围').selectOption({ label: '自定义 · 刻意失败' });
    await press('运行所选 · 1 组');
    await $('.trial-matrix .fail').first().waitFor();
    await tap($('.trial-matrix .fail').last());
    check(
      '失败样本直达首次偏离',
      await $('.trial-issue')
        .innerText()
        .then(s => s.includes('第 1 轮') && s.includes('暂停'))
    );
    await close();
    await tap($('#lab-theme'));
    await tap($('#lab-evaluate'));
    await $('.trial-matrix').waitFor();
    check('切换主题后保留评测结果', (await $('.trial-matrix .fail').count()) === 2 && (await fits()));
    if (!touch) {
      await p.setViewportSize({ width: 1440, height: 960 });
      await shot('wide');
    }
    check('资源和控制台无异常', !errors.length && !calls.some(c => c.includes('/api/')));
    return { checks, errors };
  } catch (e) {
    await shot('failed');
    throw Error(
      group +
        ' · ' +
        checks.length +
        ' · ' +
        e.message.slice(0, 250) +
        ' · ' +
        errors.join(' / ') +
        ' · ' +
        (await popup.innerText()).slice(0, 280)
    );
  } finally {
    await ctx.close();
  }
}
