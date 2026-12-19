// 每组在独立浏览器上下文运行，派生页与源页共享这一次测试的本地历史。
export async function checkRefundDebug(page, base, group, images) {
  const touch = group.endsWith('touch');
  const ctx = await page
    .context()
    .browser()
    .newContext({
      viewport: touch ? { width: 375, height: 812 } : { width: 927, height: 854 },
      hasTouch: touch,
      isMobile: touch,
    });
  const p = await ctx.newPage(),
    issues = [],
    checks = {};
  ctx.on('page', watch);
  watch(p);
  function watch(tab) {
    tab.setDefaultTimeout(5500);
    tab.on('pageerror', e => issues.push(e.message));
    tab.on('response', r => {
      if (r.status() >= 400) issues.push(r.status() + ' ' + r.url());
    });
  }
  const $ = (id, tab = p) => tab.locator('#' + id);
  const screenshot = async name => {
    if (images) await p.screenshot({ path: images + '/' + name + '.png' });
  };
  const node = (id, tab = p) => tab.locator('.node[data-id="' + id + '"] .node-content');
  const wait = (tab, predicate, arg) => tab.waitForFunction(predicate, arg, { timeout: 18000 });
  const expect = (name, ok) => {
    if (!ok) throw Error(name);
    checks[name] = true;
  };
  const has = async (tab, id, text) => {
    try {
      await wait(tab, ([id, text]) => document.getElementById(id)?.textContent.includes(text), [id, text]);
    } catch {
      throw Error(id + ' 预期「' + text + '」，实际「' + (await $(id, tab).textContent()) + '」');
    }
  };
  const send = async (tab, text) => {
    await $('refund-speed', tab).selectOption('.35');
    await $('refund-input', tab).fill(text);
    await $('refund-start', tab).click();
    await wait(
      tab,
      () =>
        !document.querySelector('#refund-start').disabled &&
        document.querySelector('#refund-live').textContent === '本次运行完成'
    );
    return tab.locator('.chat-turn.assistant p').last().innerText();
  };
  const enter = async (id, tab = p) => {
    if (touch) {
      await node(id, tab).tap();
      await $('subflow-shortcut', tab).tap();
    } else await node(id, tab).dblclick();
    await $('child-back', tab).waitFor();
  };
  const original = '订单 A2048 商品破损，已提供照片，想退款 180 元。';
  try {
    await p.goto(base + '?flow=refund');
    await node('receipt').waitFor();
    if (group === 'intents') {
      for (const [msg, last, reply] of [
        [original, 'receipt', '已自动通过'],
        ['订单 A2048，我之前申请退款 180 元，已提供照片，现在想查退款进度。', 'progress', '审核中'],
        ['订单 A2048，撤销这笔退款申请', 'withdraw', '已撤销'],
      ]) {
        const answer = await send(p, msg);
        expect(last + ' 有独立回执', answer.includes(reply));
        await p.locator('.chat-open-run').last().click();
        await $('replay-reset').click();
        const record = await p.evaluate(
          async id => {
            const { ArchiveStore } = await import('./src/history/archive.js'),
              s = new ArchiveStore(null, () => {});
            return s.get(id);
          },
          await p.locator('.chat-open-run').last().getAttribute('data-run')
        );
        expect(
          last + ' 经正确出口且记录原话',
          record.timeline.some(s => s.node === last) &&
            record.timeline.find(s => s.node === 'route').why.includes('本次诉求') &&
            (last === 'receipt' || !record.timeline.some(s => s.node === 'risk'))
        );
        await $('archive-close').click();
      }
    }
    if (group === 'drafts' || group === 'drafts-touch') {
      const geom = () =>
        node('parse').evaluate(b => [b.parentElement.style.left, b.parentElement.style.top].join('/'));
      const before = await geom();
      await node('parse').press('ArrowRight');
      await node('parse').press('ArrowDown');
      const moved = await geom();
      expect('节点位置已改动', before !== moved);
      await enter('receipt');
      await node('format').click();
      const template = p.locator('[data-field=pattern]');
      await template.fill('退款草稿 {{order}}');
      await $('zoom-in').click();
      const zoom = await $('zoom').innerText();
      await p.reload();
      await $('child-back').waitFor();
      await node('format').click();
      expect(
        '刷新恢复子流程、尚未发布的文字及缩放',
        (await template.inputValue()) === '退款草稿 {{order}}' &&
          (await $('zoom').innerText()) === zoom &&
          (await $('child-release-state').innerText()).includes('尚未发布')
      );
      await $('child-back').click();
      expect('根画布的节点位置也保留', (await geom()) === moved);
      const count = (await p.locator('.node').count()) + 1;
      await $('add').click();
      await wait(p, n => document.querySelectorAll('.node').length === n, count);
      await p.reload();
      await node('receipt').waitFor();
      expect('新增节点在刷新后仍在', (await p.locator('.node').count()) === count);
    }
    const edge = (from, to, tab = p) =>
      tab.locator('.edge[data-from="' + from + '"][data-to="' + to + '"]').first();
    const port = (id, dir) => p.locator('.node[data-id="' + id + '"] .port[data-dir="' + dir + '"]').first();
    const mid = async link =>
      link.locator('.body').evaluate(path => {
        const p = path.getPointAtLength(path.getTotalLength() * 0.48).matrixTransform(path.getScreenCTM());
        return { x: p.x, y: p.y };
      });
    const setBreak = async (from, to, conditional = false) => {
      const link = edge(from, to);
      await link.scrollIntoViewIfNeeded();
      const at = await mid(link);
      if (touch) await p.touchscreen.tap(at.x, at.y);
      else await p.mouse.click(at.x, at.y, { button: 'right' });
      await $('edge-break').click();
      await $('break-mode').selectOption(conditional ? 'condition' : 'always');
      if (conditional) {
        await $('break-field').fill('amount');
        await $('break-op').selectOption('gte');
        await $('break-value').fill('100');
      }
      await $('break-form').getByRole('button', { name: '保存断点' }).click();
      await wait(p, () => document.querySelector('#break-dialog').open === false);
    };
    const submit = async (text = original) => {
      await $('refund-speed').selectOption('.35');
      await $('refund-input').fill(text);
      await $('refund-start').click();
    };
    const packet = async () => JSON.parse(await $('break-payload').textContent());
    if (group === 'draft-edges') {
      const wire = edge('parse', 'lookup');
      await wire.press('Enter');
      await p.locator('#edit-tools [data-action=delete]').click();
      await wire.waitFor({ state: 'detached' });
      await $('undo').click();
      await wire.waitFor({ state: 'attached' });
      await $('redo').click();
      await wire.waitFor({ state: 'detached' });
      await p.reload();
      await node('receipt').waitFor();
      expect('删线、撤销和重做后的最终连线被保存', (await wire.count()) === 0);
      await $('reset').click();
      await wire.waitFor({ state: 'attached' });
      expect('还原示例留在当前退款画布', (await node('risk').count()) === 1);
      await $('undo').click();
      await wire.waitFor({ state: 'detached' });
      expect('还原示例可撤销', true);
      await enter('receipt');
      await node('format').click();
      await p.locator('[data-field=pattern]').fill('正在输入，尚未移开焦点');
      await p.reload();
      await $('child-back').waitFor();
      await node('format').click();
      expect(
        '输入框仍有焦点时刷新也能恢复参数',
        (await p.locator('[data-field=pattern]').inputValue()) === '正在输入，尚未移开焦点'
      );
      await $('add-type').selectOption('subflow');
      await $('add').click();
      const inner = p.locator('.node[data-id^="subflow-"]');
      await inner.waitFor();
      await enter(await inner.getAttribute('data-id'));
      await node('format').click();
      await p.locator('[data-field=pattern]').fill('内层订单 {{order}}');
      const path = await $('child-path').innerText();
      await p.reload();
      await has(p, 'child-path', path);
      await node('format').click();
      expect(
        '两层嵌套刷新仍定位同一内部节点与草稿',
        (await p.locator('[data-field=pattern]').inputValue()) === '内层订单 {{order}}'
      );
    }
    if (group === 'draft-tabs') {
      const b = await ctx.newPage();
      await b.goto(base + '?flow=refund');
      await node('parse', b).waitFor();
      const position = tab =>
        node('parse', tab).evaluate(el =>
          [el.parentElement.style.left, el.parentElement.style.top].join('/')
        );
      await node('parse').press('ArrowRight');
      await has(p, 'draft-state', '已保存');
      const aPos = await position(p);
      await node('parse', b).press('ArrowDown');
      await has(b, 'draft-state', '副本已保存');
      const bPos = await position(b);
      await p.reload();
      await b.reload();
      await node('parse').waitFor();
      await node('parse', b).waitFor();
      expect(
        '并发编辑保留两个位置与各自的刷新链接',
        aPos !== bPos &&
          (await position(p)) === aPos &&
          (await position(b)) === bPos &&
          !new URL(p.url()).searchParams.has('draft') &&
          new URL(b.url()).searchParams.has('draft')
      );
    }
    if (group === 'draft-quota') {
      await p.addInitScript(() => {
        const put = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (k.startsWith('wirelab.canvas.')) throw new DOMException('测试浏览器配额', 'QuotaExceededError');
          return put.call(this, k, v);
        };
      });
      await p.reload();
      await node('risk').waitFor();
      await node('risk').click();
      await p.locator('[data-field=limit]').fill('135');
      await has(p, 'draft-state', '暂存本页');
      await $('lab-type').selectOption('join');
      await $('lab-load').click();
      await node('sample').waitFor();
      await $('load-refund').click();
      await node('risk').click();
      expect(
        '浏览器拒绝写入后，切换画布仍保有本页草稿',
        (await p.locator('[data-field=limit]').inputValue()) === '135'
      );
    }
    if (group === 'outputs') {
      await send(p, original);
      await enter('receipt');
      await node('format').click();
      await p.locator('[data-field=pattern]').fill('新版退款回执 {{order}}');
      await $('child-back').click();
      expect('同输入生成另一版回执', (await send(p, original)).includes('新版退款回执'));
      await $('tab-history').click();
      await $('archive-compare').click();
      const rows = p.locator('#archive-list [data-run]');
      await rows.nth(1).click();
      await rows.nth(0).click();
      await has(p, 'archive-finding', '两次经过的连线完全相同');
      await $('comparison-mode').selectOption('output');
      await has(p, 'archive-finding', '填写回执');
      await $('comparison-field-label').click();
      await $('comparison-field-list').getByLabel('text', { exact: true }).check();
      await has(p, 'replay-position', '首个输出变化');
      expect(
        '定位到子流程内首次写出不同 text 的节点',
        (await $('archive-scope').inputValue()) === '["receipt"]' &&
          (await $('diff-output').getAttribute('aria-pressed')) === 'true'
      );
      expect(
        '左右快照展示实际文本',
        (await $('diff-body').locator('.diff-changed').filter({ hasText: '新版退款回执' }).count()) > 0
      );
      await screenshot('output-diff');
      await $('replay-reset').click();
      await $('replay-play').click();
      await has(p, 'replay-position', '首个输出变化');
      const stopped = await $('replay-position').innerText();
      await p.waitForTimeout(750);
      expect('自动播放在指定输出处停止', (await $('replay-position').innerText()) === stopped);
      await $('replay-next').click();
      expect('停下后仍能继续同步单步', (await $('replay-position').innerText()) !== stopped);
      await $('comparison-field-list').getByLabel('order', { exact: true }).check();
      await $('comparison-field-list').getByLabel('text', { exact: true }).uncheck();
      await has(p, 'archive-finding', '关注字段均一致');
      expect('仅关注未变化的订单号时不误报', await $('archive-locate').isHidden());
    }
    if (group === 'forks') {
      const input = '订单 A2048 未提供照片，申请退款 180 元。';
      await $('refund-speed').selectOption('.35');
      await $('refund-input').fill(input);
      await $('rd-start').click();
      await has(p, 'rd-status', '已暂停');
      const count = await p.locator('.node').count();
      await $('add').click();
      expect(
        '暂停时添加节点会保护 A 的现场',
        (await p.locator('.node').count()) === count && (await $('rd-resume').isVisible())
      );
      const opened = ctx.waitForEvent('page');
      await $('rd-fork').click();
      const b = await opened;
      await b.waitForURL('**/*fork=*');
      await $('fork-banner', b).waitFor();
      expect(
        'B 带入同一条原话，拥有独立可编辑画布',
        (await $('refund-input', b).inputValue()) === input && (await node('risk', b).count()) === 1
      );
      await node('risk', b).click();
      const limit = b.locator('[data-field=limit]');
      await limit.fill('220');
      await limit.press('Tab');
      const answer = await send(b, input);
      expect(
        'B 修改阈值后自动通过，A 仍暂停',
        answer.includes('已自动通过') && (await $('rd-resume').isVisible())
      );
      await $('rd-resume').click();
      await has(p, 'refund-live', '本次运行完成');
      expect(
        'A 仍按原阈值完成',
        await p
          .locator('.chat-turn.assistant p')
          .last()
          .innerText()
          .then(v => v.includes('需要补充凭证'))
      );
      await b.locator('.chat-run-actions').getByRole('button', { name: '对比 A/B', exact: true }).click();
      await $('archive-locate', b).click();
      await has(b, 'replay-position', '需核对凭证');
      expect(
        'B 可直接与完整 A 对比',
        await $('archive-run-labels', b)
          .innerText()
          .then(v => v.includes('需要补充凭证') && v.includes('已自动通过'))
      );
      await $('archive-close', b).click();
      await $('fork-checkpoint', b).click();
      await has(b, 'archive-run-labels', '暂停现场');
      expect(
        'A 继续完成后仍能打开派生时的冻结快照',
        await $('archive-run-labels', b)
          .innerText()
          .then(v => v.includes('收到客户消息'))
      );
      await b.reload();
      await $('fork-banner', b).waitFor();
      await node('risk', b).click();
      expect('刷新 B 保留自己的参数', (await b.locator('[data-field=limit]').inputValue()) === '220');
    }
    if (group === 'fork-edge') {
      await setBreak('parse', 'lookup', true);
      await submit();
      await $('edge-stop-panel').waitFor();
      const opened = ctx.waitForEvent('page');
      await $('rd-fork').click();
      const b = await opened;
      await $('fork-banner', b).waitFor();
      expect(
        'B 的来源显示 A 命中的实际连线',
        await $('fork-origin', b)
          .innerText()
          .then(s => s.includes('提取订单与金额') && s.includes('核对订单'))
      );
      expect('B 继承条件断点并使用独立规则集', (await b.locator('.edge.has-breakpoint').count()) === 1);
      await edge('parse', 'lookup', b).press('Enter');
      await $('edge-break', b).click();
      await $('break-remove', b).click();
      expect(
        'B 取消自己的条件断点后可完成，A 仍保持原数据',
        (await send(b, original)).includes('已自动通过') &&
          (await packet()).amount === 180 &&
          (await $('break-release').isVisible())
      );
      await $('break-release').click();
      await has(p, 'refund-live', '本次运行完成');
      expect('A 放行后仍保留自己设置的断点', (await p.locator('.edge.has-breakpoint').count()) === 1);
    }
    if (group === 'fork-fallback') {
      await ctx.addInitScript(() => {
        IDBFactory.prototype.open = () => {
          throw new DOMException('测试存储权限', 'SecurityError');
        };
        window.open = () => null;
      });
      await p.reload();
      await node('receipt').waitFor();
      await $('refund-speed').selectOption('.35');
      await $('refund-input').fill(original);
      await $('rd-start').click();
      await has(p, 'rd-status', '已暂停');
      await $('rd-fork').click();
      await $('fork-link').waitFor();
      const popup = ctx.waitForEvent('page');
      await $('fork-link').click();
      const b = await popup;
      await $('fork-banner', b).waitFor();
      expect(
        '弹窗受限时可从显式链接打开已冻结的现场',
        (await $('refund-input', b).inputValue()) === original
      );
      await $('rd-resume').click();
      await has(p, 'refund-live', '本次运行完成');
      await send(b, original);
      await b.locator('.chat-run-actions').getByRole('button', { name: '对比 A/B', exact: true }).click();
      await has(b, 'archive-run-labels', '已自动通过');
      const labels = await $('archive-run-labels', b).innerText();
      if ((labels.match(/已自动通过/g) || []).length !== 2) throw Error('未读到完整的两次运行：' + labels);
      await has(b, 'archive-finding', '两次经过的连线完全相同');
      expect('仅本地备用存储也能读取另一标签页后来完成的 A', true);
    }
    if (group === 'ports') {
      await p.setViewportSize({ width: 1280, height: 900 });
      await p.goto(base);
      await node('intent').waitFor();
      const center = async el => {
        const r = await el.boundingBox();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      };
      for (const [from, a, to, b, why] of [
        ['intent', 'out', 'knowledge', 'in', '已经连接'],
        ['knowledge', 'out', 'intent', 'in', '环路'],
        ['order', 'out', 'ask', 'out', '方向相同'],
      ]) {
        const n = await p.locator('.edge').count(),
          start = await center(port(from, a)),
          end = await center(port(to, b));
        await p.mouse.move(start.x, start.y);
        await p.mouse.down();
        await p.mouse.move(end.x, end.y, { steps: 18 });
        await has(p, 'wire-feedback', why);
        expect('拖动时说明' + why, await $('wire-feedback').isVisible());
        if (why === '已经连接')
          expect('重复连接标出已有线', (await p.locator('.edge.duplicate-wire').count()) === 1);
        await p.mouse.up();
        await has(p, 'status', why);
        expect('松手不破坏原图 ' + why, (await p.locator('.edge').count()) === n);
        await p.keyboard.press('Escape');
      }
      await port('ask', 'out').press('Enter');
      await port('knowledge', 'out').press('Enter');
      await has(p, 'status', '方向相同');
      await port('knowledge', 'in').press('Enter');
      await edge('ask', 'knowledge').waitFor();
      expect('键盘重选目标时保留原起点', true);
    }
    if (group === 'breaks') {
      await setBreak('parse', 'lookup', true);
      await p.reload();
      await node('parse').waitFor();
      expect('断点标记刷新后保留', (await p.locator('.edge.has-breakpoint').count()) === 1);
      expect('条件未命中时通过', (await send(p, '订单 A1024 退款 39 元')).includes('已自动通过'));
      await $('refund-input').fill(original);
      await $('refund-start').click();
      await $('edge-stop-panel').waitFor();
      // 断点先提交业务结果，电弧在下一动画帧绘制。
      await $('arc-layer').waitFor({ state: 'visible', timeout: 1800 });
      expect(
        '命中时下游未执行且电弧已触发',
        (await edge('parse', 'lookup')
          .getAttribute('class')
          .then(s => s.includes('break-hit'))) &&
          (await p.locator('.node[data-id=lookup]').getAttribute('data-refund-state')) === null &&
          (await $('arc-layer').isVisible())
      );
      await edge('parse', 'lookup').press('Enter');
      expect(
        '点中断点线可看真实包',
        (await $('break-inspect').getAttribute('open')) !== null &&
          (await $('break-payload')
            .innerText()
            .then(s => s.includes('"amount": 180')))
      );
      await $('break-release').click();
      await has(p, 'refund-live', '本次运行完成');
      expect('放行后回复恰好一次', (await p.locator('.chat-turn.assistant').count()) === 2);
      await edge('parse', 'lookup').press('Enter');
      await $('edge-break').click();
      await $('break-remove').click();
      expect('断点可以移除', (await p.locator('.edge.has-breakpoint').count()) === 0);
    }
    if (group === 'breaks-child') {
      await enter('receipt');
      await setBreak('case', 'format');
      await $('child-back').click();
      await $('refund-speed').selectOption('.35');
      await $('refund-input').fill(original);
      await $('refund-start').click();
      await $('edge-stop-panel').waitFor();
      await node('receipt').dblclick();
      await $('sub-break-info').waitFor();
      expect(
        '子流程内的连线显示真实命中及载荷',
        (await $('sub-break-data')
          .innerText()
          .then(s => s.includes('售后客服组'))) &&
          (await p.locator('#subflow-svg .sub-edge-hit').count()) === 1
      );
      await $('sub-break-release').click();
      await has(p, 'refund-live', '本次运行完成');
      expect(
        '在子图放行后父流程正常完成',
        await p
          .locator('.chat-turn.assistant p')
          .last()
          .textContent()
          .then(s => s.includes('已自动通过'))
      );
    }
    if (group === 'breaks-parallel') {
      await setBreak('items', 'barrier');
      await setBreak('policy', 'barrier');
      await submit();
      await $('edge-stop-panel').waitFor();
      const first = await $('break-hit-name').innerText(),
        one = await packet();
      expect(
        '第一条并行输入到断点时，汇合尚未执行',
        (await p.locator('.node[data-id=barrier]').getAttribute('data-refund-state')) === null
      );
      await $('break-release').click();
      await wait(
        p,
        s =>
          !document.querySelector('#edge-stop-panel').hidden &&
          document.querySelector('#break-hit-name').innerText !== s,
        first
      );
      const two = await packet();
      expect(
        '两条并行边各自暂停，载荷分别只有本路新增的结果',
        [one, two].filter(x => x.policy && !x.auditItems).length === 1 &&
          [one, two].filter(x => !x.policy && x.auditItems?.length === 3).length === 1
      );
      await $('break-release').click();
      await has(p, 'refund-live', '本次运行完成');
      expect('放行两笔后只产生一份终态回执', (await p.locator('.chat-turn.assistant').count()) === 1);
      await submit();
      await $('edge-stop-panel').waitFor();
      await $('refund-stop').click();
      await $('edge-stop-panel').waitFor({ state: 'hidden' });
      expect(
        '断点上停止会清理高亮并可另发查询',
        (await send(p, 'A2048 查一下这笔退款')).includes('审核中') &&
          (await p.locator('.break-hit').count()) === 0
      );
    }
    if (group === 'breaks-lab') {
      await p.goto(base + '?node=join');
      await node('sample').waitFor();
      await setBreak('orders', 'sample');
      const delivery = p.locator('#lab-replies button').filter({ hasText: '订单' });
      await $('lab-special').click();
      await delivery.click();
      await $('edge-stop-panel').waitFor();
      expect('单节点逐路送达时断点捕获真实手动输入', (await packet()).orders === '已到达');
      await $('lab-stop').click();
      await $('edge-stop-panel').waitFor({ state: 'hidden' });
      await $('lab-special').click();
      await delivery.click();
      await $('edge-stop-panel').waitFor();
      await $('break-release').click();
      await p.locator('#lab-replies button').click();
      await has(p, 'lab-result', '运行完成');
      expect(
        '停止后重试可以放行并完成两路汇合',
        await $('lab-log')
          .innerText()
          .then(s => s.includes('2 / 2'))
      );
    }
    if (group === 'breakpoint-touch') {
      await setBreak('parse', 'lookup', true);
      await submit();
      await $('edge-stop-panel').waitFor();
      await $('break-inspect').locator('summary').tap();
      await $('break-release').scrollIntoViewIfNeeded();
      const fits = () =>
        p.evaluate(() => {
          const box = document.querySelector('#edge-stop-panel').getBoundingClientRect();
          return (
            box.left >= 0 &&
            box.right <= innerWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth + 1
          );
        });
      expect(
        '375px 深色可展开命中载荷、放行按钮且无横向溢出',
        (await fits()) && (await packet()).amount === 180
      );
      expect(
        '窄屏顶栏按钮完整位于栏内',
        await p.evaluate(() => {
          const bar = document.querySelector('.boardbar').getBoundingClientRect();
          return [...document.querySelectorAll('.boardbar button')].every(el => {
            const r = el.getBoundingClientRect();
            return r.top >= bar.top && r.bottom <= bar.bottom && r.right <= bar.right;
          });
        })
      );
      await screenshot('touch-dark');
      await $('theme').tap();
      await $('break-release').scrollIntoViewIfNeeded();
      expect(
        '375px 浅色断点面板也可用',
        (await fits()) && (await p.locator('html').getAttribute('data-theme')) === 'light'
      );
      await screenshot('touch-light');
      await $('break-release').tap();
      await has(p, 'refund-live', '本次运行完成');
      expect(
        '触屏放行后实际完成退款',
        await p
          .locator('.chat-turn.assistant p')
          .last()
          .innerText()
          .then(s => s.includes('已自动通过'))
      );
    }
    expect('无页面或资源错误', issues.length === 0);
    return checks;
  } finally {
    await ctx.close();
  }
}
