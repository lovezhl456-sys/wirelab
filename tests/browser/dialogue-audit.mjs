// 独立复查录制、核准、历史错误和重新计算的结果。
export async function auditCheck(page, base, group, images) {
  const touch = group.endsWith('-touch'),
    width = touch ? 375 : 932;
  const ctx = await page
    .context()
    .browser()
    .newContext({ viewport: { width, height: 834 }, hasTouch: touch, isMobile: touch });
  const p = await ctx.newPage(),
    checks = [],
    errors = [];
  p.setDefaultTimeout(6000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 240));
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
  const btn = label => tap($('#trial-dialog').getByRole('button', { name: label, exact: true }).first());
  const shot = async id => {
    if (images) await p.screenshot({ path: images + '/' + group + '-' + id + '.png' });
  };
  const fits = () =>
    p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll('#trial-body,.trial-content,.sample-editor'),
      ].every(e => e.scrollWidth <= e.clientWidth + 1)
    );
  const send = async text => {
    const n = await $('.lab-exchange').count();
    await $('#lab-input').fill(text);
    await click('#lab-send');
    await $('.lab-answer .lab-link-button').nth(n).waitFor();
  };
  const scope = () => p.getByLabel('样本范围');
  async function run() {
    await btn('运行所选 · 1 组');
    await $('.trial-matrix').waitFor();
  }
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await click('a[href="/practice/wire-lab/"]:visible');
    } else await p.goto(base);
    await click('.lab-nav a[href="./dialogue.html"]');
    await $('#lab-examples button').first().waitFor();
    if (touch) await click('#lab-theme');
    await send('订单 A2048 的收纳盒有裂痕，未提供照片，申请退款 180 元。');
    await send('另一个订单 A1024 的包裹到哪了？');
    check(
      '查询真实本地在途记录，保留 #2',
      /A1024.*在途/.test(await text('.lab-exchange[data-round="2"] .lab-answer')) &&
        /A2048 #2/.test(await text('#lab-tasks'))
    );
    await send('继续处理刚才收纳盒的退款，金额改成 39 元。');
    await click('#turn-snapshot');
    await btn('存为样本');
    await p.getByLabel('样本名称').fill('插问复测');
    check(
      '默认待复核，业务目标没有从输出擅自预填',
      !(await $('.review-approve input').isChecked()) &&
        (await p.getByLabel('业务写入', { exact: true }).nth(2).inputValue()) === '' &&
        (await fits())
    );
    await shot('label');
    await btn('保存测试样本');
    await run();
    check(
      '未核准不进入通过率',
      (await $('.trial-matrix .pending').count()) === 2 &&
        (await $('.trial-matrix .pass').count()) === 0 &&
        /无可计分样本/.test(await text('.trial-results'))
    );
    await shot('pending');
    await btn('编辑预期');
    await click('.review-approve input');
    await btn('保存测试样本');
    check('禁止只核准动作', /指定业务写入/.test(await text('#trial-notice')));
    await btn('填入收纳盒案例的验收条件');
    await click('.review-approve input');
    await btn('保存测试样本');
    await run();
    check(
      '独立核准的两侧通过',
      (await $('.trial-matrix .pass').count()) === 2 && /1 \/ 1 通过/.test(await text('.trial-results'))
    );
    await btn('复查原记录');
    check('原记录仍可复查', /未发现/.test(await text('#trial-body')) && (await fits()));
    await btn('返回评测');
    await scope().selectOption({ label: '自定义 · 插问复测' });
    await btn('编辑预期');
    await p.getByLabel('申请编号', { exact: true }).last().fill('3');
    await click('.review-approve input');
    await btn('保存测试样本');
    await run();
    check(
      '相同订单金额状态，错申请编号仍判失败',
      (await $('.trial-matrix .fail').count()) === 2 && /第 3 轮/.test(await text('.trial-matrix'))
    );
    await click('.trial-matrix .fail');
    check('同步回放定位错误写入', /应修改 A2048 #3.*实际修改 A2048 #2/.test(await text('.trial-issue')));
    await click('#trial-close');
    await p.reload();
    await click('#lab-evaluate');
    await scope().selectOption({ label: '自定义 · 插问复测' });
    await btn('复查原记录');
    check(
      '重开仍可核对当时的实际写入',
      /应修改 A2048 #3.*实际修改 A2048 #2/.test(await text('.trial-issue'))
    );
    await btn('返回评测');
    await btn('错单复查');
    for (const [index, order] of ['A1024', 'A2048'].entries()) {
      if (index) await p.getByLabel('复查案例').selectOption(String(index));
      check(order + ' 先发现错误路由', /第 2 轮.*物流.*查进度/.test(await text('.trial-issue')));
      await btn('只看业务写入');
      check(
        order + ' 精确识别错误申请',
        new RegExp('第 3 轮.*应修改 A2048 #2.*实际新增 ' + order + ' #3').test(await text('.trial-issue'))
      );
      const held = $('.case-ledger tbody tr').filter({ hasText: 'A2048 #2' });
      check(
        order + ' 对照表同时显示原申请未改、新申请新增',
        ((await held.textContent()).match(/180 元/g) || []).length === 2 &&
          /无此申请/.test(await text('.case-ledger .different'))
      );
      await btn('按原话重跑');
      await $('.review-result .sample-overview').first().waitFor();
      check(
        order + ' 重跑独立通过，原偏差保留',
        /通过.*修改 A2048 #2/.test(await text('.review-result')) &&
          /新增/.test(await text('.trial-issue')) &&
          (await fits())
      );
      await shot('case' + index);
    }
  } catch (e) {
    errors.push(e.message.slice(0, 460) + ' | ' + (await text('body')).slice(-350));
    await shot('error');
  } finally {
    await ctx.close();
  }
  return { checks, errors };
}
