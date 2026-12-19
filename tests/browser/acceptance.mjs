// 通过现有 Playwright 运行；每组使用独立、非持久浏览器上下文。
export async function acceptance(page, current, baseline, group, screenshotDir) {
  const mobile = group === 'mobile' || group === 'touch',
    ctx = await page
      .context()
      .browser()
      .newContext({
        viewport: mobile ? { width: 375, height: 812 } : { width: 927, height: 854 },
        hasTouch: mobile,
        isMobile: mobile,
        deviceScaleFactor: 1,
      });
  const p = await ctx.newPage(),
    errors = [],
    failedResources = [],
    checks = {};
  p.setDefaultTimeout(5000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('response', r => {
    if (r.status() >= 400) failedResources.push(r.status() + ' ' + new URL(r.url()).pathname);
  });
  const $ = id => p.locator('#' + id),
    bt = (scope, name) => scope.getByRole('button', { name, exact: true });
  const click = async locator => (mobile ? locator.tap() : locator.click());
  const check = (name, value) => {
    if (!value) throw Error('未通过 · ' + name);
    checks[name] = true;
  };
  const goto = async (query, base = current) => {
    await p.goto(base + '?' + query);
    await p.locator('.node').first().waitFor();
  };
  const menu = async id => {
    await click($('studio-launch'));
    await click(p.locator('[data-studio="' + id + '"]'));
  };
  const tool = async id => {
    if (await $('studio-panel').isVisible()) await $('studio-picker').selectOption(id);
    else await menu(id);
  };
  const done = () =>
    p.waitForFunction(() => document.getElementById('refund-live')?.textContent === '本次运行完成', null, {
      timeout: 18000,
    });
  const waitFor = async (fn, arg) => p.waitForFunction(fn, arg, { timeout: 13000 });
  const control = name => bt($('studio-controls'), name);
  try {
    if (group === 'layout') {
      const consoleErrors = [];
      p.on('console', message => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      if (new URL(current).pathname !== '/') {
        await p.goto(new URL('/', current).href);
        const entry = p.locator('a[href="' + new URL(current).pathname + '"]:visible').first();
        const opensTab = (await entry.getAttribute('target')) === '_blank';
        const popup = opensTab ? p.waitForEvent('popup') : null;
        await entry.click();
        const target = popup ? await popup : p;
        await target.locator('.node').first().waitFor();
        check('从 8080 总导航实际打开画布', new URL(target.url()).pathname === new URL(current).pathname);
      }
      await goto('flow=refund');
      for (const width of [320, 375, 700, 768, 927, 1280, 1440]) {
        await p.setViewportSize({ width, height: 854 });
        await p.evaluate(() => new Promise(requestAnimationFrame));
        const fits = await p.evaluate(() => {
          const header = document.querySelector('.app-actions').parentElement.getBoundingClientRect();
          const controls = ['studio-launch', 'sources', 'theme'].map(id =>
            document.getElementById(id).getBoundingClientRect()
          );
          return (
            document.documentElement.scrollWidth <= innerWidth &&
            controls.every(
              b => b.left >= 0 && b.right <= innerWidth && b.top >= header.top && b.bottom <= header.bottom
            ) &&
            controls.every((b, i) => i === 0 || controls[i - 1].right <= b.left)
          );
        });
        check('顶栏无遮挡且页面宽度正常 ' + width, fits);
      }
      await click($('sources'));
      check('原作清单可打开', await $('project-dialog').isVisible());
      await p.keyboard.press('Escape');
      check('画布加载与工具操作无控制台错误', consoleErrors.length === 0);
    }
    if (group === 'migration') {
      await goto('flow=refund&studio=rules', baseline);
      await click(control('运行并对比两种凭证'));
      await waitFor(() => document.querySelectorAll('.rule-hit').length === 2);
      const old = await p.evaluate(async () => {
        const db = await new Promise(resolve => {
          const q = indexedDB.open('wirelab-refund-history');
          q.onsuccess = () => resolve(q.result);
        });
        const read = s =>
          new Promise(resolve => {
            const q = db.transaction(s).objectStore(s).getAll();
            q.onsuccess = () => resolve(q.result);
          });
        const runs = await read('runs'),
          index = await read('summaries');
        db.close();
        return {
          ids: runs.map(r => r.id),
          raw: runs.map(r => JSON.stringify(r)),
          old: index.every(r => !Object.hasOwn(r, 'links')),
        };
      });
      check('原版实际写出两份旧目录', old.old && old.ids.length === 2);
      // 同一隔离 origin 下只换静态页面和模块；IndexedDB 保持原样。
      await p.route(baseline + '**', async route => {
        const url = new URL(route.request().url());
        const response = await route.fetch({ url: current + url.pathname.slice(1) + url.search });
        await route.fulfill({ response });
      });
      await goto('flow=refund&studio=matrix', baseline);
      await p.locator('.studio-table [data-record]').first().waitFor();
      check('旧原话、阈值进入矩阵', (await $('studio-content').innerText()).includes('阈值 100 元'));
      for (const id of old.ids) await click(p.locator('[data-record="' + id + '"]'));
      await click($('studio-controls').getByRole('button', { name: /对比所选两次/ }));
      await click($('archive-locate'));
      check('旧运行同步定位凭证分歧', (await $('replay-position').innerText()).includes('核对凭证声明'));
      const intact = await p.evaluate(async old => {
        const db = await new Promise(resolve => {
          const q = indexedDB.open('wirelab-refund-history');
          q.onsuccess = () => resolve(q.result);
        });
        const read = s =>
          new Promise(resolve => {
            const q = db.transaction(s).objectStore(s).getAll();
            q.onsuccess = () => resolve(q.result);
          });
        const runs = await read('runs'),
          index = await read('summaries');
        db.close();
        return (
          runs.every((r, i) => JSON.stringify(r) === old.raw[i]) &&
          index.every(r => Array.isArray(r.links) && r.timed)
        );
      }, old);
      check('回填目录后原始快照逐字节一致', intact);
      const readOnly = await p.evaluate(async () => {
        const { ArchiveStore } = await import('./src/history/archive.js'),
          messages = [],
          store = new ArchiveStore(null, s => messages.push(s));
        const db = await store.settled(),
          tx = db.transaction('summaries', 'readwrite'),
          summaries = tx.objectStore('summaries');
        const q = summaries.openCursor();
        q.onsuccess = () => {
          const cursor = q.result;
          if (cursor) {
            const row = cursor.value;
            delete row.links;
            cursor.update(row);
            cursor.continue();
          }
        };
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onabort = reject;
        });
        const transaction = db.transaction.bind(db);
        db.transaction = (names, mode) => {
          if (mode === 'readwrite') throw Error('模拟浏览器配额限制');
          return transaction(names, mode);
        };
        const rows = await store.list(true);
        return rows.every(r => r.links?.length && r.timed) && messages.some(t => t.includes('无法保存'));
      });
      check('原始快照可读而目录写入被拒时仍能分析', readOnly);
    }
    if (group === 'fallback' || group === 'quota') {
      await ctx.addInitScript(quota => {
        IDBFactory.prototype.open = function () {
          throw new DOMException('test', 'SecurityError');
        };
        if (quota)
          Storage.prototype.setItem = function () {
            throw new DOMException('test', 'QuotaExceededError');
          };
      }, group === 'quota');
      await goto('flow=refund&studio=rules');
      await click(control('运行并对比两种凭证'));
      await waitFor(() => document.querySelectorAll('.rule-hit').length === 2);
      check(
        '存储受限期间仍可完成双次对比',
        (await $('archive-finding').innerText()).includes('核对凭证声明')
      );
      if (group === 'fallback') {
        await p.reload();
        await click($('tab-history'));
        await p.locator('#archive-list button[data-run]').first().waitFor();
        check(
          '刷新后从检查点恢复两次运行',
          (await p.locator('#archive-list button[data-run]').count()) === 2
        );
      } else check('配额不足明确提示暂存', (await $('archive-notice').textContent()).includes('暂存'));
    }
    if (group === 'mobile' || group === 'studio') {
      await goto('flow=refund');
      await click($('studio-launch'));
      check('十三个入口', (await p.locator('[data-studio]:visible').count()) === 13);
      if (!mobile) {
        await p.keyboard.press('End');
        check('键盘切换玩法分类', (await $('games-tab').getAttribute('aria-selected')) === 'true');
        await p.keyboard.press('Home');
      }
      await click(p.locator('[data-studio=knob]'));
      await $('studio-controls').getByRole('slider').fill('201');
      await $('studio-controls').getByRole('slider').press('ArrowLeft');
      check('阈值旋钮预览', (await p.locator('.dial').getAttribute('aria-valuenow')) === '200');
      await click($('undo'));
      await waitFor(() => document.querySelector('.dial')?.getAttribute('aria-valuenow') === '201');
      await tool('marks');
      await $('studio-controls').getByRole('textbox').fill('订单视角');
      await click(control('保存视图'));
      await click($('zoom-in'));
      await click(control('1 · 订单视角'));
      check('书签召回', (await $('studio-status').innerText()).includes('订单视角'));
      await tool('group');
      await click(control('选中示例'));
      await click(control('封装选中节点'));
      await control('添加副本').waitFor();
      await click(control('进入选中子图'));
      check('进入三节点子图', (await $('counts').innerText()).includes('3 节点'));
      await click($('child-back'));
      await click(control('添加副本'));
      await click($('undo'));
      await $('refund-speed').selectOption('.35');
      await click($('refund-start'));
      await done();
      check(
        '封装后仍产出客服回执',
        (await p.locator('.chat-turn.assistant p').last().innerText()).includes('退款申请已自动通过')
      );
      await tool('stream');
      await waitFor(() => document.querySelector('.stream-output')?.textContent.includes('A2048'));
      await $('studio-controls').getByRole('combobox').selectOption('audit');
      await $('studio-content').getByRole('combobox').selectOption('1');
      check('核对第二轮小计', (await p.locator('.stream-output').innerText()).includes('216'));
      await tool('matrix');
      await click(control('运行 2 × 2 示例'));
      await waitFor(() => document.querySelectorAll('.studio-table [data-record]').length >= 4);
      const cells = p
        .locator('.studio-table tbody tr')
        .filter({ hasText: '还没提供照片' })
        .locator('[data-record]');
      await click(cells.nth(0));
      await click(cells.nth(1));
      await click($('studio-controls').getByRole('button', { name: /对比所选两次/ }));
      await click($('archive-locate'));
      check('阈值版本对比在金额分歧停住', (await $('replay-position').innerText()).includes('需核对凭证'));
      await tool('rules');
      await $('studio-controls').getByRole('combobox').selectOption('risk');
      check('两行规则分别命中', (await p.locator('tbody .rule-hit').count()) === 2);
      await tool('pins');
      await $('studio-content').getByRole('combobox').selectOption('paid');
      await click(bt($('studio-content'), '固定字段'));
      check('固定实付字段', (await $('studio-content').innerText()).includes('268'));
      await tool('lens');
      await click(control('定位节点'));
      await $('studio-controls').getByRole('combobox').selectOption('fish');
      check('鱼眼可见', await p.locator('.studio-lens').isVisible());
      await tool('fly');
      await click(control('上一步'));
      await click(control('飞到首个分歧'));
      check('镜头飞回分歧', (await $('replay-position').innerText()).includes('首个分歧'));
      await click($('replay-reset'));
      await tool('stream');
      check('起点看不到未来回执', !(await $('studio-content').innerText()).includes('退款申请已自动通过'));
      await tool('timeline');
      await p.locator('.time-line').filter({ hasText: '整理订单明细' }).first().click();
      check('时间游标关联执行节点', (await p.locator('.time-active').innerText()).includes('整理订单明细'));
      await tool('sankey');
      const branch = p.locator('.counted-branch').first();
      await branch.waitFor();
      await branch.focus();
      await p.keyboard.press('Enter');
      check('点流量带筛出真实记录', (await p.locator('.flow-results button').count()) > 0);
      await $('studio-content').getByRole('combobox').selectOption('outcomes');
      check(
        '切换结果流量后清除旧筛选',
        (await p.locator('.counted-branch').count()) > 1 &&
          (await $('studio-status').innerText()).includes('全部请求')
      );
      await click($('theme'));
      check('主题可切换', (await p.locator('html').getAttribute('data-theme')) === 'light');
      check('无页面横向溢出', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (screenshotDir) await p.screenshot({ path: screenshotDir + '/' + group + '.png' });
    }
    if (group === 'cancel') {
      await goto('flow=refund&studio=rules');
      await click(control('运行并对比两种凭证'));
      await $('refund-stop').waitFor({ state: 'visible' });
      await tool('pins');
      await p.waitForTimeout(1250);
      check(
        '中途切换工具不抢回历史画布',
        (await $('studio-picker').inputValue()) === 'pins' && (await $('archive-panel').isHidden())
      );
      await click($('studio-close'));
      await click($('rd-start'));
      await waitFor(() => document.querySelector('#rd-status').textContent.includes('暂停'));
      await click($('rd-next'));
      await waitFor(() => document.querySelector('#rd-status').textContent.includes('暂停'));
      await click($('refund-stop'));
      check('单步停止可再发消息', await $('refund-start').isEnabled());
      await tool('tokens');
      await $('refund-speed').selectOption('.35');
      await click(control('手动放行汇合入边'));
      await click(control('运行退款示例'));
      await waitFor(() => document.querySelectorAll('#studio-content button').length === 2);
      await click($('studio-content').getByRole('button').first());
      await waitFor(() => document.querySelector('.join-token')?.textContent.includes('1 / 2'));
      await click($('studio-content').getByRole('button').first());
      await done();
      check('逐路汇合后仅继续一次', (await p.locator('.join-token').innerText()).includes('2 / 2'));
    }
    if (group === 'editor') {
      await p.setViewportSize({ width: 1280, height: 860 });
      await goto('studio=route');
      const node = id => p.locator('.node[data-id="' + id + '"]'),
        wire = (a, b) => p.locator('.edge[data-from="' + a + '"][data-to="' + b + '"]');
      const path = wire('intent', 'knowledge').locator('.body');
      const at = async (edge, f) =>
        edge.evaluate((path, f) => {
          const pt = path.getPointAtLength(path.getTotalLength() * f).matrixTransform(path.getScreenCTM());
          return { x: pt.x, y: pt.y };
        }, f);
      const center = async el => {
        const box = await el.boundingBox();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const drag = async (a, b) => {
        await p.mouse.move(a.x, a.y);
        await p.mouse.down();
        await p.mouse.move(b.x, b.y, { steps: 15 });
        await p.mouse.up();
      };
      await click(control('地铁斜线'));
      await p.waitForTimeout(80);
      const old = await path.getAttribute('d');
      await drag(await center(node('ask')), await at(path, 0.51));
      await waitFor(
        d =>
          document.querySelector('.edge[data-from=intent][data-to=knowledge] .body').getAttribute('d') !== d,
        old
      );
      const pathOK = await path.evaluate(n => {
        const r = document.querySelector('.node[data-id=ask]').getBoundingClientRect(),
          m = n.getScreenCTM(),
          len = n.getTotalLength();
        return (
          Array.from({ length: 121 }, (_, i) => n.getPointAtLength((i * len) / 120).matrixTransform(m)).every(
            pt => pt.x <= r.left + 1 || pt.x >= r.right - 1 || pt.y <= r.top + 1 || pt.y >= r.bottom - 1
          ) && n.getAttribute('d') === n.parentElement.querySelector('.hit').getAttribute('d')
        );
      });
      check('实拖障碍采样 121 点且点击与可见线一致', pathOK);
      await click($('undo'));
      await click(control('软线'));
      await click($('studio-close'));
      for (const fx of ['particles', 'crystal', 'comet']) {
        await click(p.locator('[data-fx="' + fx + '"]'));
        await waitFor(() => !document.querySelector('#particle-layer').hidden);
      }
      const hit = await at(path, 0.4);
      await p.mouse.click(hit.x, hit.y);
      await waitFor(() => !document.querySelector('#arc-layer').hidden);
      check('三种粒子和点击电弧', true);
      await click(p.locator('[data-action=bend]'));
      await waitFor(() => document.querySelectorAll('.edit-knob').length === 3);
      await click($('undo'));
      await wire('knowledge', 'reply').press('Enter');
      await click(p.locator('[data-action=target]'));
      await node('ask').locator('.port[data-dir=in]').press('Enter');
      await wire('knowledge', 'ask').waitFor();
      await click($('undo'));
      check('转向点和改接终点可撤销', (await wire('knowledge', 'reply').count()) === 1);
      await click(p.locator('[data-mode=snap]'));
      const from = await center(node('ask').locator('.port[data-dir=out]')),
        to = await center(node('order').locator('.port[data-dir=in]'));
      await p.mouse.move(from.x, from.y);
      await p.mouse.down();
      await p.mouse.move(to.x, to.y, { steps: 18 });
      await waitFor(() => document.getElementById('hand-layer').dataset.stage === 'clasp');
      await p.mouse.up();
      await wire('ask', 'order').waitFor();
      await click($('undo'));
      check('兼容端口握手并吸附', true);
      await click(p.locator('[data-mode=insert]'));
      await p.waitForTimeout(70);
      await drag(await center(node('ask')), await at(path, 0.55));
      await waitFor(() => document.querySelectorAll('.edge').length === 6);
      check(
        '拖入节点拆边',
        (await p.locator('.edge[data-to=ask]').count()) === 1 &&
          (await p.locator('.edge[data-from=ask]').count()) === 1
      );
      await click($('undo'));
      await click($('tool-cut'));
      const line = wire('order', 'reply').locator('.body'),
        mid = await at(line, 0.5),
        next = await at(line, 0.55);
      const len = Math.hypot(next.x - mid.x, next.y - mid.y) || 1,
        dx = (18 * (next.y - mid.y)) / len,
        dy = (18 * (mid.x - next.x)) / len;
      await drag({ x: mid.x - dx, y: mid.y - dy }, { x: mid.x + dx, y: mid.y + dy });
      await waitFor(() => document.querySelectorAll('.edge').length < 5);
      await click($('undo'));
      await click($('tool-multi'));
      await node('order').locator('.node-content').click();
      await node('ask').locator('.node-content').click();
      await click(p.locator('[data-action=delete]'));
      await waitFor(() => document.querySelectorAll('.node').length === 4);
      await click($('undo'));
      await click($('redo'));
      await click($('undo'));
      check(
        '剪断、多选删除、撤销与重做',
        (await p.locator('.node').count()) === 6 && (await p.locator('.edge').count()) === 5
      );
      await click($('tool-select'));
      await node('ask').locator('.port[data-dir=out]').press('Enter');
      await p.keyboard.press('Escape');
      check('键盘取消待接端口', (await p.locator('.port.pending').count()) === 0);
      await p.emulateMedia({ reducedMotion: 'reduce' });
      await click($('flow'));
      await waitFor(() => document.querySelectorAll('.flow-arrow').length > 0);
      check('减少动态效果仍可看方向', (await p.locator('.flow-arrow animateMotion').count()) === 0);
    }
    if (group === 'lab1' || group === 'lab2') {
      await goto('node=condition');
      const cases =
        group === 'lab1'
          ? ['condition', 'join', 'loop', 'subflow', 'approval']
          : ['classifier', 'extract', 'assign', 'template', 'http', 'list'];
      for (const type of cases) {
        await $('lab-type').selectOption(type);
        await click($('lab-load'));
        await waitFor(type => document.querySelector('.node[data-id=sample]')?.dataset.type === type, type);
        if (type === 'http') await p.locator('[data-field=order]').selectOption('A9999');
        if (type === 'subflow') {
          await click($('lab-special'));
          await $('child-crumb').waitFor();
          await click($('child-back'));
        }
        await click($(type === 'join' ? 'lab-special' : 'lab-run'));
        if (type === 'join') {
          await p.locator('#lab-replies button').nth(1).click();
          await p.locator('#lab-replies button').first().click();
        }
        if (type === 'loop') await p.locator('#lab-replies button').first().click();
        if (type === 'approval') await p.locator('#lab-replies button').filter({ hasText: '退回' }).click();
        await waitFor(() => document.querySelector('#lab-result').textContent.includes('运行完成'));
        const data = JSON.parse(await p.locator('.lab-json').textContent());
        if (type === 'http') check('HTTP 缺失订单走 404', data.status === 404);
        if (type === 'approval') check('人工退回后继续', data.approval === '退回');
        if (type === 'loop') check('本轮后退出', data.rounds === 1);
        check('节点实验台 ' + type, typeof data === 'object' && (await $('lab-stop').isHidden()));
      }
    }
    if (group === 'play') {
      await p.setViewportSize({ width: 1280, height: 860 });
      await goto('play=relay');
      const mouse = p.mouse,
        node = p.locator('.node[data-id=message]'),
        canvas = $('canvas');
      const center = async el => {
        const r = await el.boundingBox();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      };
      const mode = async game => {
        await click($('open-play'));
        await click(
          p
            .locator('[data-game="' + game + '"]')
            .filter({ hasText: /.+/ })
            .last()
        );
      };
      await node.click();
      await p.locator('.signal-tail').first().waitFor({ state: 'attached' });
      check('脉冲沿真实出边传递', true);
      await mode('sling');
      let pt = await center(node);
      await mouse.move(pt.x, pt.y);
      await mouse.down();
      await mouse.move(pt.x + 65, pt.y + 24, { steps: 5 });
      await p.locator('.trajectory').waitFor({ state: 'attached' });
      await mouse.up();
      await p.locator('.bolt-tail').waitFor({ state: 'attached' });
      check('拉弓和释放光弹', true);
      await mode('gravity');
      pt = await center(node);
      const before = await node.getAttribute('style');
      await mouse.move(pt.x + 24, pt.y + 56);
      await mouse.down();
      await waitFor(
        old => document.querySelector('.node[data-id=message]').getAttribute('style') !== old,
        before
      );
      await mouse.up();
      check('引力井推动附近节点', (await p.locator('.game-well').count()) === 0);
      await mode('radar');
      pt = await center(canvas);
      await mouse.click(pt.x, pt.y);
      await p.locator('.radar-shell').waitFor({ state: 'attached' });
      check('雷达发射', true);
      await mode('ink');
      await mouse.move(pt.x, pt.y);
      await mouse.down();
      await mouse.move(pt.x + 65, pt.y + 18, { steps: 8 });
      check(
        '星墨记录手势',
        await p
          .locator('.ink-line')
          .getAttribute('d')
          .then(s => s.includes(' L'))
      );
      await mouse.up();
      await mode('notes');
      await click($('play-sound'));
      await node.click();
      check('静音音阶保留节点反馈', (await p.locator('.game-label').first().textContent()) === 'Do');
      await click($('leave-play'));
      check('退出清理临时特效', (await p.locator('#play-world > *').count()) === 0);
      const geometry = () =>
        p
          .locator('.node')
          .evaluateAll(nodes =>
            nodes.map(n => [n.dataset.id, n.style.left, n.style.top, n.style.transform].join('|')).join('/')
          );
      const original = await geometry();
      for (const layout of ['orbit', 'flow']) {
        await click($('open-play'));
        await click(p.locator('[data-layout="' + layout + '"]'));
        await p.waitForTimeout(650);
        check('排布改变坐标 ' + layout, (await geometry()) !== original);
        await click($('undo'));
        await p.waitForTimeout(650);
        check('撤销恢复 ' + layout, (await geometry()) === original);
      }
    }
    if (group === 'storage') {
      await ctx.addInitScript(() => {
        localStorage.setItem(
          'wirelab.archive.pending.broken',
          JSON.stringify({
            id: 'broken',
            events: [],
            scopes: { '[]': { nodes: [null], edges: [], used: [] } },
          })
        );
        for (const k of ['marks', 'subflows', 'fields'])
          localStorage.setItem('wirelab.studio.' + k, JSON.stringify({ broken: 1 }));
      });
      await goto('flow=refund&studio=pins');
      await tool('marks');
      await control('保存视图').waitFor();
      check(
        '损坏检查点保留并提示',
        (await $('archive-notice')
          .textContent()
          .then(t => t.includes('格式异常'))) &&
          (await p.evaluate(() => localStorage.getItem('wirelab.archive.pending.broken') !== null))
      );
      const other = await ctx.newPage();
      await other.goto(current + '?flow=refund');
      await other.locator('.node').first().waitFor();
      const save = async (tab, id, state, revision) =>
        tab.evaluate(
          async ({ id, state, revision }) => {
            const { ArchiveStore } = await import('./src/history/archive.js');
            const store = new ArchiveStore(null, () => {});
            await store.persist({
              id,
              state,
              revision,
              started: Date.now(),
              scopes: { '[]': { nodes: [], edges: [], used: [], choices: {} } },
              timeline: [],
              events: [],
            });
          },
          { id, state, revision }
        );
      const id = 'qa-two-pages';
      await save(p, id, 'complete', 8);
      await save(other, id, 'partial', 2);
      for (const tab of [p, other])
        check(
          '两页各自读取最新版本 ' + (tab === p ? 'A' : 'B'),
          await tab.evaluate(async id => {
            const { ArchiveStore } = await import('./src/history/archive.js'),
              s = new ArchiveStore(null, () => {}),
              r = await s.get(id);
            return r.state === 'complete' && r.revision === 8;
          }, id)
        );
      await other.close();
    }
    if (group === 'matrix-pages') {
      await goto('flow=refund&studio=rules');
      await click(control('运行并对比两种凭证'));
      await waitFor(() => document.querySelectorAll('.rule-hit').length === 2);
      await click($('archive-close'));
      await p.evaluate(async () => {
        const { ArchiveStore } = await import('./src/history/archive.js'),
          s = new ArchiveStore(null, () => {}),
          rows = await s.list(),
          seed = await s.get(rows[0].id);
        for (let i = 0; i < 25; i++) {
          const r = structuredClone(seed);
          Object.assign(r, {
            id: 'qa-page-' + i,
            started: seed.started + 100 + i,
            requestText: '压力场景 ' + i,
            threshold: 300 + i,
          });
          s.save(r);
        }
        await s.list();
      });
      await tool('matrix');
      const table = p.locator('#studio-content .studio-table');
      const rows = $('studio-controls').getByRole('combobox', { name: '客户原话范围' }),
        cols = $('studio-controls').getByRole('combobox', { name: '阈值范围' });
      await rows.waitFor();
      await table.locator('[data-record="qa-page-24"]').waitFor();
      check(
        '每页仅渲染 12 行 6 个阈值',
        (await table.locator('tbody tr').count()) === 12 && (await table.locator('td').count()) === 72
      );
      await click(table.locator('[data-record="qa-page-24"]'));
      await cols.selectOption('12');
      await rows.selectOption('12');
      await click(table.locator('[data-record="qa-page-12"]'));
      await rows.selectOption('0');
      await cols.selectOption('0');
      check(
        '跨页选择保留 A/B',
        (await table.locator('[data-record="qa-page-24"]').getAttribute('data-side')) === 'A'
      );
      await click($('studio-controls').getByRole('button', { name: /对比所选两次/ }));
      await waitFor(() => document.querySelector('#replay-play').textContent === '同步播放');
      check('两条所选记录可进入同步回放', (await $('replay-play').textContent()) === '同步播放');
    }
    if (group === 'touch') {
      await goto('mode=snap');
      await $('canvas').scrollIntoViewIfNeeded();
      const cdp = await ctx.newCDPSession(p),
        zoom = () => p.locator('#zoom').innerText();
      const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
      const point = (x, y, id = 0) => ({ x, y, id, radiusX: 2, radiusY: 2, force: 1 });
      const locate = async locator => {
        const r = await locator.boundingBox();
        return point(r.x + r.width / 2, r.y + r.height / 2);
      };
      const square = await $('canvas').boundingBox(),
        x = square.x + square.width / 2,
        y = square.y + square.height * 0.52;
      const initial = await zoom();
      await send('touchStart', [point(x - 32, y), point(x + 32, y, 1)]);
      for (let i = 1; i <= 8; i++)
        await send('touchMove', [point(x - 32 - i * 4, y), point(x + 32 + i * 4, y, 1)]);
      await send('touchEnd', []);
      check('双指缩放真实画布', parseInt(await zoom()) > parseInt(initial));
      await click($('fit'));
      await $('canvas').scrollIntoViewIfNeeded();
      const dragTouch = async (a, b) => {
        await send('touchStart', [a]);
        for (let i = 1; i <= 16; i++)
          await send('touchMove', [point(a.x + ((b.x - a.x) * i) / 16, a.y + ((b.y - a.y) * i) / 16)]);
        await send('touchEnd', []);
      };
      const node = id => p.locator('.node[data-id="' + id + '"]'),
        free = node('ask'),
        to = node('order');
      const geometry = () => free.evaluate(n => [n.style.left, n.style.top, n.style.transform].join('/')),
        before = await geometry();
      let from = await locate(free);
      await dragTouch(from, point(from.x + 22, from.y + 13));
      check('单指可拖节点', (await geometry()) !== before);
      await click($('undo'));
      await $('canvas').scrollIntoViewIfNeeded();
      from = await locate(free.locator('.port[data-dir=out]'));
      await dragTouch(from, await locate(to.locator('.port[data-dir=in]')));
      check('触屏拉线接入指定端口', (await p.locator('.edge[data-from=ask][data-to=order]').count()) === 1);
      await click($('undo'));
      check('触屏撤销移除该连线', (await p.locator('.edge[data-from=ask][data-to=order]').count()) === 0);
      await cdp.detach();
    }
    if (group === 'lifecycle') {
      await goto('flow=refund');
      await click($('rd-start'));
      await waitFor(() => document.querySelector('#rd-status').textContent.includes('暂停'));
      await p.reload();
      await click($('tab-history'));
      const item = p.locator('#archive-list [data-run]').first();
      await item.waitFor();
      check('暂停时刷新保留未完成运行', (await item.innerText()).includes('未完成'));
      await click(item);
      await click($('replay-reset'));
      await click($('replay-next'));
      check(
        '中途记录只回放已收到的客户消息',
        (await $('replay-position')
          .textContent()
          .then(s => s.includes('收到客户消息'))) &&
          !(await $('archive-fields').innerText()).includes('退款申请已自动通过')
      );
    }
    if (group === 'replay') {
      await goto('flow=refund&studio=rules');
      await click(control('运行并对比两种凭证'));
      await waitFor(() => document.querySelectorAll('.rule-hit').length === 2);
      await click($('replay-reset'));
      await click($('replay-play'));
      await waitFor(() =>
        document.querySelector('#replay-position').textContent.includes('首个分歧，已暂停')
      );
      const position = await $('replay-position').innerText();
      await p.waitForTimeout(750);
      check(
        '同步播放在凭证出口首个分歧自动停住',
        position.includes('核对凭证声明') &&
          position === (await $('replay-position').innerText()) &&
          (await $('replay-play').textContent()) === '同步播放'
      );
      check(
        'A/B 字段差异可见',
        (await $('archive-fields').isVisible()) &&
          (await p.locator('#archive-fields .diff-changed').count()) > 0
      );
      await click($('replay-next'));
      check('停在分歧后可单步继续', (await $('replay-position').innerText()) !== position);
    }
    if (group === 'races') {
      await goto('flow=refund&studio=stream');
      // 仅测试上下文中的故障注入，之后使用真实的静态订单文件。
      await p.route(
        '**/fixtures/refund-orders.json',
        r => r.fulfill({ status: 503, body: 'temporary test outage' }),
        { times: 1 }
      );
      await click(control('运行退款示例'));
      await waitFor(() => document.querySelector('#refund-live').textContent.includes('运行中止'));
      check('失败运行可查看', (await p.locator('.chat-open-run').count()) === 1);
      await $('refund-speed').selectOption('.35');
      await click(control('运行退款示例'));
      await done();
      check(
        '失败后可在原页面重试',
        await p
          .locator('.chat-turn.assistant p')
          .last()
          .textContent()
          .then(s => s.includes('已自动通过'))
      );
      check('只注入一次本地 503', failedResources.length === 1 && failedResources[0].startsWith('503 '));
      failedResources.length = 0;
      // 以独立的新记录 ID 模拟旧页晚到的恢复写，检查事务按 revision 仲裁。
      const values = await p.evaluate(async () => {
        const { ArchiveStore } = await import('./src/history/archive.js'),
          store = new ArchiveStore(null, () => {}),
          oldPage = new ArchiveStore(null, () => {});
        const base = {
          id: crypto.randomUUID(),
          started: Date.now(),
          scopes: { '[]': { nodes: [], edges: [], used: [], choices: {} } },
          timeline: [],
          events: [],
        };
        await Promise.all([
          store.persist({ ...base, state: 'complete', revision: 9 }),
          oldPage.persist({ ...base, state: 'partial', revision: 2 }),
        ]);
        const read = await oldPage.get(base.id);
        return [read.state, read.revision];
      });
      check('过期检查点不能覆盖完成记录', values.join('/') === 'complete/9');
      await click(p.locator('.chat-open-run').last());
      await click($('replay-reset'));
      check('回到起点隐藏旧步骤字段', await $('archive-fields').isHidden());
      await click($('tab-history'));
      await click($('archive-compare'));
      await waitFor(() => document.querySelector('#archive-work').hidden);
      check('空 A/B 选择不展示上次结果', await $('archive-work').isHidden());
      await click($('archive-close'));
    }
    check('无未捕获脚本错误', !errors.length);
    check('静态资源请求正常', !failedResources.length);
    return checks;
  } finally {
    await ctx.close();
  }
}
