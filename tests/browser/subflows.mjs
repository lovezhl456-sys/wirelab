// 使用独立上下文走真实编辑、发布和回放入口。不会写入日常浏览器的历史。
export async function checkSubflows(page, base, group, images, baseline) {
  const mobile = group.endsWith('touch');
  const ctx = await page
    .context()
    .browser()
    .newContext({
      viewport: mobile ? { width: 375, height: 812 } : { width: 927, height: 854 },
      hasTouch: mobile,
      isMobile: mobile,
    });
  const p = await ctx.newPage(),
    checks = {},
    errors = [];
  p.setDefaultTimeout(5000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  const $ = id => p.locator('#' + id),
    node = id => p.locator('.node[data-id="' + id + '"] .node-content');
  const check = (name, value) => {
    if (!value) throw Error(name);
    checks[name] = true;
  };
  const has = (id, text) =>
    p.waitForFunction(([id, text]) => document.getElementById(id)?.textContent.includes(text), [id, text], {
      timeout: 20000,
    });
  const open = async () => {
    await node('receipt').dblclick();
    await $('child-back').waitFor();
  };
  const close = () => p.keyboard.press('Escape');
  const send = async text => {
    await $('refund-speed').selectOption('.35');
    await $('refund-input').fill(text);
    await $('refund-start').click();
    await has('refund-live', '本次运行完成');
    return p.locator('.chat-turn.assistant p').last().innerText();
  };
  const text = '订单 A2048 收纳盒破损，已上传照片，想退款 180 元。';
  try {
    await p.goto(
      (group === 'child-legacy' ? baseline : base) +
        (group === 'child-touch' ? '?node=subflow' : '?flow=refund')
    );
    if (group.startsWith('child-batch')) {
      const tap = loc => (mobile ? loc.tap() : loc.click()),
        rows = p.locator('#batch-rows>.batch-row');
      await node('receipt').waitFor();
      await p.evaluate(async () => {
        const { SubflowVersions } = await import('./src/subflow/versions.js');
        const child = {
          nodes: [
            {
              id: 'size',
              type: 'condition',
              label: '核对金额',
              x: 0,
              y: 0,
              config: { origin: 'flow', limit: 100 },
            },
            {
              id: 'high',
              type: 'template',
              label: '大额回执',
              x: 216,
              y: -60,
              config: { pattern: '{{decision}} · {{order}}' },
            },
            {
              id: 'low',
              type: 'template',
              label: '小额回执',
              x: 216,
              y: 60,
              config: { pattern: '小额 {{amount}} 元' },
            },
          ],
          edges: [
            { id: 'big', from: 'size', fromPort: 'out', to: 'high' },
            { id: 'small', from: 'size', fromPort: 'else', to: 'low' },
          ],
        };
        await new SubflowVersions().saveDraft(['refund', 'receipt'], child);
      });
      await p.goto(base + '?flow=refund&subflow=receipt&subview=compare');
      await has('batch-status', '首次发布');
      check(
        '首发的三份草稿回执均真实生成，基准留空',
        (await rows.count()) === 3 &&
          (await rows.allInnerTexts()).every(s => s.includes('尚无已发布回执')) &&
          (await rows
            .nth(1)
            .innerText()
            .then(s => s.includes('需要补充凭证')))
      );
      await tap($('release-confirm'));
      await has('child-release-state', '已发布 v1');
      await tap(node('low'));
      const field = p.locator('#lab-fields [data-field=pattern]');
      await field.fill('小额新版 {{amount}} 元');
      await tap($('child-publish'));
      await tap($('release-all'));
      await has('batch-status', '1 笔回执变化');
      const changed = p.locator('.batch-row[data-state=changed]');
      check(
        '三笔里只有 39 元小额退款高亮',
        (await changed.count()) === 1 && (await changed.getAttribute('data-sample')) === 'auto'
      );
      const pair = changed.locator('summary .batch-column');
      check(
        '发布版和草稿回执左右并排',
        (await pair
          .first()
          .innerText()
          .then(s => s.includes('发布版 v1') && s.includes('小额 39 元'))) &&
          (await pair
            .last()
            .innerText()
            .then(s => s.includes('小额新版 39 元'))) &&
          (await pair.evaluateAll(
            els => els[1].getBoundingClientRect().left >= els[0].getBoundingClientRect().right - 1
          ))
      );
      check('同一笔回执中改写的文字也可定位', (await pair.last().locator('mark').innerText()) === '新版');
      await tap(changed.locator('summary').first());
      await changed.locator('.batch-detail>strong').waitFor();
      check(
        '展开样本定位完整子流程路径和 text 差异',
        (await changed.locator('.batch-detail>strong').innerText()) === '生成退款回执 › 小额回执' &&
          (await changed.locator('.batch-field code').innerText()) === 'text'
      );
      await tap(changed.locator('.batch-inputs summary'));
      check(
        '输入快照属于被点开的那一笔',
        await changed
          .locator('.batch-inputs pre')
          .first()
          .innerText()
          .then(s => s.includes('A1024') && s.includes('39'))
      );
      await tap(changed.locator('.batch-inputs summary'));
      check(
        '桌面或窄屏对比无横向溢出',
        await $('release-dialog').evaluate(
          el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1
        )
      );
      if (images) await p.screenshot({ path: images + '/' + group + '.png' });
      await tap(changed.getByRole('button', { name: '在草稿画布定位' }));
      check(
        '从差异行可直接定位到可编辑的草稿节点',
        (await node('low').evaluate(el => el === document.activeElement)) &&
          (await field.inputValue()) === '小额新版 {{amount}} 元'
      );
      await field.fill('错误 {{amunt}}');
      await tap($('child-publish'));
      await tap($('release-all'));
      await has('batch-note', '1 笔运行失败');
      check(
        '一笔出错仍保留另两笔回执并阻止发布',
        (await $('release-confirm').isDisabled()) &&
          (await rows
            .first()
            .innerText()
            .then(s => s.includes('已自动通过')))
      );
      await tap(rows.nth(2).locator('summary').first());
      await tap(rows.nth(2).getByRole('button', { name: '定位并修改' }));
      await field.fill('小额新版 {{amount}} 元');
      await tap($('child-publish'));
      await tap($('release-all'));
      await has('batch-status', '1 笔回执变化');
      await tap($('release-confirm'));
      await has('child-release-state', '已发布 v2');
      if (mobile) await tap($('theme'));
      await tap($('child-publish'));
      await tap($('release-all'));
      await has('batch-status', '0 笔回执变化');
      check(
        '发布 v2 后重跑使用新基准',
        (await rows
          .nth(2)
          .innerText()
          .then(s => s.includes('发布版 v2') && s.includes('回执相同'))) &&
          (await $('release-confirm').isDisabled())
      );
      if (images && mobile) await p.screenshot({ path: images + '/batch-light.png' });
      await tap($('release-edit'));
      await tap($('child-back'));
      await tap($('tab-history'));
      await has('archive-count', '0 次');
      check(
        '批量预演没有产生对话或历史记录',
        (await p.locator('.chat-turn,#archive-list [data-run]').count()) === 0
      );
    }
    if (group.startsWith('child-preview')) {
      const tap = async locator => (mobile ? locator.tap() : locator.click());
      const enterReceipt = async () => {
        if (mobile) {
          await $('fit').tap();
          await node('receipt').tap();
          await $('subflow-shortcut').tap();
        } else await open();
      };
      const preview = async () => {
        await tap($('child-publish'));
        await $('release-dialog').waitFor();
      };
      const field = p.locator('#lab-fields [data-field=pattern]'),
        original = text;
      await enterReceipt();
      await preview();
      await has('release-reply', '已自动通过');
      const first = await $('release-reply').innerText();
      check(
        '预览包含样本订单、实算金额和赋值节点写入的经办组',
        first.includes('A2048') && first.includes('180') && first.includes('售后客服组')
      );
      await $('release-sample').selectOption('noEvidence');
      await has('release-reply', '需要补充凭证');
      await $('release-input').fill('A2048 查询退款进度');
      check('改原话立即撤销上次确认资格', await $('release-confirm').isDisabled());
      await tap($('release-run'));
      await has('release-status', '没有经过');
      check('未走回执子流程的样本不能确认发布', await $('release-confirm').isDisabled());
      await $('release-sample').selectOption('evidence');
      await has('release-reply', '已自动通过');
      await tap($('release-confirm'));
      await has('child-release-state', '已发布 v1');
      await tap(node('format'));
      await field.fill('退款 {{amunt}} 元');
      await preview();
      await has('release-status', '模板字段需要修改');
      check(
        '标出具体模板与错误占位符并提示正确字段',
        (await $('release-problems').locator('mark').innerText()) === '{{amunt}}' &&
          (await $('release-problems')
            .textContent()
            .then(s => s.includes('填写回执') && s.includes('是否想写 amount')))
      );
      check('错误草稿无法确认', await $('release-confirm').isDisabled());
      const fits = () =>
        p.evaluate(() => {
          const d = document.querySelector('#release-dialog'),
            r = d.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth + 1 && d.scrollWidth <= d.clientWidth + 1;
        });
      check('当前视口可完整查看问题和操作', await fits());
      if (images) await p.screenshot({ path: images + '/' + group + '-error.png' });
      await tap($('release-problems').getByRole('button', { name: '定位并修改' }));
      check(
        '定位到模板编辑框并选中错字段',
        await field.evaluate(
          el =>
            el === document.activeElement &&
            el.value.slice(el.selectionStart, el.selectionEnd) === '{{amunt}}'
        )
      );
      await tap($('child-back'));
      await $('tab-history').click();
      await has('archive-count', '0 次');
      check(
        '预览不产生客服对话或历史运行',
        (await p.locator('.chat-turn,#archive-list [data-run]').count()) === 0
      );
      await $('archive-close').click();
      await $('tab-chat').click();
      check('错误草稿保留时真实退款沿用 v1', (await send(original)) === first);
      await enterReceipt();
      await tap(node('format'));
      await field.fill('退款回执：{{order}} / {{amount}} 元 / {{owner}}');
      if (mobile) await $('theme').tap();
      await preview();
      await has('release-reply', '退款回执：A2048 / 180 元 / 售后客服组');
      const corrected = await $('release-reply').innerText();
      check(
        '修正后可发布第二版',
        (await $('release-confirm').isEnabled()) &&
          (await $('release-confirm').innerText()) === '确认发布 v2' &&
          (await fits())
      );
      if (images) await p.screenshot({ path: images + '/' + group + '-ready.png' });
      await tap($('release-confirm'));
      await has('child-release-state', '已发布 v2');
      await tap($('child-back'));
      check('真实客服对话逐字等于确认时的样本回执', (await send(original)) === corrected);
    }
    if (group === 'child-legacy') {
      const reply = await send(text);
      check('旧版实际完成退款', reply.includes('已自动通过'));
      const records = async () =>
        p.evaluate(async () => {
          const db = await new Promise(resolve => {
            const q = indexedDB.open('wirelab-refund-history');
            q.onsuccess = () => resolve(q.result);
          });
          const read = name =>
            new Promise(resolve => {
              const q = db.transaction(name).objectStore(name).getAll();
              q.onsuccess = () => resolve(q.result);
            });
          const runs = await read('runs'),
            rows = await read('summaries');
          db.close();
          return { raw: JSON.stringify(runs), rows };
        });
      await p.locator('.chat-open-run').click();
      await $('archive-svg').waitFor();
      const old = await records();
      check('旧目录无子流程版本', old.rows.length === 1 && !old.rows[0].childCalls);
      await p.route(baseline + '**', async route => {
        const url = new URL(route.request().url());
        const response = await route.fetch({
          url: base + url.pathname.slice(new URL(baseline).pathname.length) + url.search,
        });
        await route.fulfill({ response });
      });
      await p.goto(baseline + '?flow=refund');
      await open();
      await $('child-runs').click();
      await has('subflow-info', '版本未记录');
      check('旧调用能查看四个步骤，版本保持未知', (await p.locator('#subflow-steps button').count()) === 4);
      const now = await records();
      check('补齐调用目录时原始快照逐字节一致', now.raw === old.raw && now.rows[0].childCalls.length === 1);
    }
    if (group === 'child-versions') {
      await node('receipt').waitFor();
      check(
        '主图按需加载详情和单节点记录器',
        await p.evaluate(
          () =>
            !performance
              .getEntriesByType('resource')
              .some(e => /subflow-(?:panel|lab-trace)\.js/.test(e.name))
        )
      );
      await open();
      check(
        '双击直接进入四节点子图',
        (await $('child-path').innerText()).includes('生成退款回执') &&
          (await p.locator('.node').count()) === 4
      );
      await $('child-runs').click();
      await has('subflow-info', '暂无调用记录');
      await close();
      await $('child-publish').click();
      await $('release-confirm').click();
      await has('child-release-state', '已发布 v1');
      await $('child-publish').click();
      await has('release-confirm', '当前版本已发布');
      check('相同草稿可预览且不能重复发布', await $('release-confirm').isDisabled());
      await $('release-close').click();
      await node('format').click();
      const template = p.locator('#lab-fields [data-field=pattern]');
      await template.fill('第二版回执 · {{order}} · {{amount}} 元');
      await template.press('Tab');
      await has('child-release-state', '草稿有修改');
      await $('child-back').click();
      let reply = await send(text);
      check('待发布的模板修改不影响父流程 v1', reply.includes('售后客服组') && !reply.includes('第二版回执'));
      await open();
      await $('child-runs').click();
      await has('subflow-info', '已完成 · v1');
      check(
        'v1 的四步与父调用输入输出均可查看',
        (await p.locator('#subflow-steps button').count()) === 4 && (await $('subflow-data').isVisible())
      );
      await p.locator('#subflow-steps button').filter({ hasText: '填写回执' }).click();
      check('实际内部步骤包含本单订单号', (await $('subflow-values').innerText()).includes('A2048'));
      await close();
      await $('child-publish').click();
      await $('release-confirm').click();
      await has('child-release-state', '已发布 v2');
      await $('child-versions').click();
      await has('subflow-info', '当前生效 · v2');
      await $('subflow-pick').selectOption('1');
      await p.locator('#subflow-svg [data-node=format]').click();
      check('可查看 v1 时的真实模板', (await $('subflow-values').innerText()).includes('nextAction'));
      await close();
      await p.reload();
      await $('child-back').waitFor();
      check(
        '刷新仍在刚发布的子流程',
        await $('child-release-state')
          .innerText()
          .then(s => s.includes('v2'))
      );
      await $('child-back').click();
      reply = await send(text);
      check('刷新后父流程使用已发布 v2', reply.includes('第二版回执 · A2048 · 180 元'));
      await open();
      await $('child-runs').click();
      await has('subflow-info', '已完成 · v2');
      const pick = $('subflow-pick');
      check('两次调用各自保留版本', (await pick.locator('option').count()) === 2);
      await pick.selectOption({ index: 1 });
      await has('subflow-info', '已完成 · v1');
      await $('subflow-replay').click();
      await has('archive-sub-version', 'v1');
      check(
        '从旧调用定位历史内部首步',
        (await $('archive-scope').inputValue()) === '["receipt"]' &&
          (await $('replay-position').innerText()).includes('接收审核结果')
      );
      await $('archive-parent').click();
      await p.locator('#archive-svg [data-node=receipt]').dblclick();
      await has('archive-sub-version', 'v1');
      check('历史画布双击下钻并可返回', await $('archive-parent').isVisible());
      if (images) await p.screenshot({ path: images + '/history.png' });
      await $('archive-close').click();
      await $('child-back').click();
      await $('tab-history').click();
      await $('archive-compare').click();
      const pair = p.locator('#archive-list button[data-run]');
      await pair.nth(0).click();
      await pair.nth(1).click();
      await p.waitForFunction(() =>
        document.querySelector('#archive-panel').classList.contains('with-comparison')
      );
      await $('archive-scope').selectOption('["receipt"]');
      await has('archive-sub-version', 'A v2 / B v1');
      check('同画布对比显示 A 和 B 各自实际调用的版本', true);
      await $('archive-close').click();
      await send('订单 A2048 快递在哪里？');
      await p.locator('.chat-open-run').last().click();
      await $('replay-reset').click();
      await p.locator('#archive-svg [data-node=receipt]').dblclick();
      await has('archive-detail', '没有此子流程的内部调用');
      check('未走回执分支的历史不制造子流程记录', (await $('archive-scope').inputValue()) === '[]');
      await p.goto(base + '?flow=refund&subflow=receipt&subview=runs');
      await has('subflow-info', '已完成 · v2');
      check(
        '直达链接能打开同一浏览器的真实调用记录',
        (await $('subflow-pick').locator('option').count()) === 2
      );
    }
    if (group === 'child-live') {
      await $('refund-speed').selectOption('.35');
      await $('refund-input').fill(text);
      await $('rd-start').click();
      await has('rd-status', '暂停');
      await node('receipt').dblclick();
      await has('subflow-info', '本次尚未调用');
      check(
        '暂停时看到实际绑定的内部图，父流程仍在原画布',
        (await p.locator('#subflow-svg .historical-node').count()) === 4 &&
          (await $('child-crumb').isHidden())
      );
      const other = await ctx.newPage();
      await other.goto(base + '?flow=refund');
      await other.locator('.node[data-id=receipt] .node-content').dblclick();
      await other.locator('#child-publish').click();
      await other.locator('#release-confirm').click();
      await other.waitForFunction(() =>
        document.querySelector('#child-release-state').textContent.includes('已发布 v1')
      );
      await other.close();
      await $('subflow-live-step').click();
      await has('rd-status', '暂停');
      await $('subflow-live-pause').click();
      await has('subflow-info', '已完成 · 草稿');
      await has('refund-live', '本次运行完成');
      check(
        '另一页发布 v1 后，在途调用仍按启动时草稿完成四步',
        (await p.locator('#subflow-steps button').count()) === 4
      );
      await close();
      await node('receipt').press('Enter');
      check('回到空闲后键盘也可进入', await $('child-back').isVisible());
    }
    if (group === 'child-touch') {
      await node('sample').tap();
      await $('subflow-shortcut').tap();
      await $('child-back').waitFor();
      check(
        '触屏单点显式入口打开子画布',
        await $('child-path')
          .innerText()
          .then(s => s.includes('子流程'))
      );
      await $('child-publish').tap();
      await $('release-confirm').tap();
      await has('child-release-state', '已发布 v1');
      await $('child-back').tap();
      await $('lab-run').tap();
      await has('lab-result', '运行完成');
      await p.locator('.node[data-id=sample] .subflow-open').tap();
      await $('child-runs').tap();
      await has('subflow-info', '已完成 · v1');
      check(
        '节点实验台的实际调用与内部四步均可查',
        (await $('subflow-pick').innerText()).includes('节点试运行') &&
          (await p.locator('#subflow-steps button').count()) === 4
      );
      check(
        '375px 子流程详情不溢出',
        await p.evaluate(() => {
          const d = document.querySelector('#subflow-dialog'),
            r = d.getBoundingClientRect();
          return r.x >= 0 && r.right <= innerWidth && d.scrollWidth <= d.clientWidth + 1;
        })
      );
      if (images) {
        await p.waitForTimeout(220);
        await p.screenshot({ path: images + '/mobile.png' });
      }
      await $('subflow-close').tap();
      await $('child-back').tap();
      await node('sample').tap();
      await node('sample').tap();
      check('连续两次轻点也能进入', await $('child-back').isVisible());
      await p.goto(base + '?flow=refund');
      await $('theme').tap();
      await node('receipt').tap();
      await $('subflow-shortcut').tap();
      await $('child-versions').tap();
      await has('subflow-info', '尚未发布');
      check(
        '375px 浅色退款画布不混用实验台版本',
        (await p.locator('html').getAttribute('data-theme')) === 'light' &&
          (await $('subflow-heading').innerText()) === '生成退款回执'
      );
    }
    check('无页面错误或失败的资源请求', !errors.length);
    return checks;
  } finally {
    await ctx.close();
  }
}
