// 在隔离的浏览器上下文内逐课操作。不加载日常浏览器状态，也不访问模型服务。
export async function centerCheck(
  page,
  base,
  group,
  images,
  only,
  shots = [],
  manual = group.startsWith('manual')
) {
  const touch = group.endsWith('-touch'),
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
    calls = [],
    results = [];
  p.setDefaultTimeout(5900);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 150));
  });
  p.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  p.on('request', r => {
    if (r.url().includes('/api/')) calls.push(r.url());
  });
  await p.addInitScript(() => {
    const wrap = (obj, name) => {
      const method = obj[name];
      obj[name] = function (...args) {
        if (document.querySelector('.guide-session') && !String(args[0]).startsWith('wirelab.tutorial.'))
          window.practiceAccess.push([name, String(args[0])]);
        return method.apply(this, args);
      };
    };
    wrap(indexedDB, 'open');
    wrap(window, 'open');
    for (const method of ['getItem', 'setItem', 'removeItem', 'clear']) wrap(Storage.prototype, method);
  });
  const $ = s => p.locator(s),
    dialog = $('#guide-window'),
    next = $('.guide-next'),
    frame = p;
  const tap = el => (touch ? el.tap() : el.click()),
    click = s => tap($(s));
  const action = name => tap(dialog.getByRole('button', { name, exact: true }));
  const check = (name, v) => {
    if (!v) throw Error(name);
    checks.push(name);
  };
  const shot = async id => {
    if (images) await p.screenshot({ path: images + '/' + group + '-' + id + '.png' });
  };
  const contents = () =>
    p.evaluate(() =>
      JSON.stringify([
        Object.entries(localStorage)
          .filter(([k]) => !k.startsWith('wirelab.tutorial.'))
          .sort(),
        Object.entries(sessionStorage).sort(),
      ])
    );
  const open = async () => {
    await click('.guide-entry');
    await $('.guide-menu').waitFor();
  };
  // 只根据页面上显示的控件与编号操作。输入样本与课程判定条件分开，避免直接调用教程引擎。
  const values = {
    'refund.limit': '220',
    'strategy.sample': 'priority',
    'edit.pick': 'condition',
    'breakpoint.condition': 'condition',
    'breakpoint.threshold': '150',
    'change-message.words': '订单 A1024 申请退款 39 元',
    'change-memory.claim': '已声明提交',
    'ask-priority.type': '我要退款',
    'ask-priority.priority': 'amount',
    'faults.errors': 'errors',
    'node-condition.set-amount': '60',
    'node-loop.set-rounds': '2',
    'node-subflow.set-text': 'A2048 退 80 元',
    'node-classifier.set-text': '我要退款',
    'node-extract.set-text': '订单 A2048 退 90 元',
    'node-template.set-pattern': '{{order}} 退款 {{amount}} 元',
    'node-assign.set-value': '加急',
    'node-http.set-order': 'A9999',
    'node-list.set-op': 'sort',
    'node-list.filter': 'filter',
    'receipt-check.typo': '退款 {{ammount}} 元',
    'receipt-check.fix': '退款 {{amount}} 元',
    'receipt-check.change': 'auto',
    'publish.edit': '退款回执 {{order}}：{{decision}}',
    'publish.v1': '1',
    'rollback.v1': '1',
    'rollback.restore': '订单 {{order}}：{{decision}}',
    'tool-lens.fish': 'fish',
    'tool-knob.amount': '260',
    'tool-group.name': '售后识别',
    'tool-marks.name': '现场',
    'tool-fly.order': 'order',
    'tool-stream.audit': 'audit',
    'tool-stream.round': '0',
    'tool-pins.direction': 'output',
    'tool-pins.field': 'replyText',
    'tool-rules.rule': 'risk',
    'tool-sankey.view': 'outcomes',
  };
  const cdp = touch && manual ? await ctx.newCDPSession(p) : null;
  const point = ({ x, y }) => ({ x: Math.round(x), y: Math.round(y), id: 1 });
  const pointer = (type, at) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [point(at)] : [] });
  async function draw(points) {
    const start = points[0];
    if (touch) await pointer('touchStart', start);
    else {
      await p.mouse.move(start.x, start.y);
      await p.mouse.down();
    }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (touch) {
        for (let j = 1; j <= 14; j++)
          await pointer('touchMove', { x: a.x + ((b.x - a.x) * j) / 14, y: a.y + ((b.y - a.y) * j) / 14 });
      } else await p.mouse.move(b.x, b.y, { steps: 18 });
    }
    if (touch) await pointer('touchEnd');
    else await p.mouse.up();
  }
  async function missGesture(step) {
    // 除了正确落点，还要检查撤销重绘后的新端口和新连线能否继续交互。
    const path = await p.evaluate(step => {
      const d = document;
      if (step === 'drop') {
        const node = d.querySelector('[data-id=ask] .node-content').getBoundingClientRect();
        const x = node.x + node.width / 2,
          y = node.y + node.height / 2;
        return [
          { x, y },
          { x: x - 31, y: y + 26 },
        ];
      }
      const line = d.querySelector('.edge[data-from=order][data-to=reply] .body');
      const at = t => line.getPointAtLength(line.getTotalLength() * t).matrixTransform(line.getScreenCTM());
      const a = at(0.4),
        b = at(0.6),
        c = at(0.5),
        k = 24 / Math.hypot(b.x - a.x, b.y - a.y);
      return [1, -1].map(dir => ({ x: c.x + dir * (b.y - a.y) * k, y: c.y + dir * (a.x - b.x) * k }));
    }, step);
    await draw(path);
    await $('.guide-error .guide-next:enabled').waitFor();
    check(
      step + ' 操作错误时还原本步，仍可继续',
      (await frame.locator('.edge').count()) === 5 &&
        (await frame.locator('.guide-pin').count()) === 2 &&
        (await frame.locator('html').getAttribute('data-step')) === step
    );
  }
  async function manualInput(id, step) {
    const focus = frame.locator('.guide-focus').first();
    const value = id.startsWith('node-') && step === 'choose' ? id.slice(5) : values[id + '.' + step];
    const { field, type } = await focus.evaluate(el => ({ field: el.tagName, type: el.type }));
    if (step === 'sample') return frame.locator('[data-guide=sample]').selectOption(value);
    if (step === 'iteration')
      return focus.selectOption(
        await focus
          .locator('option')
          .filter({ hasText: /第 1 \/ 3 轮/ })
          .first()
          .getAttribute('value')
      );
    if (field === 'SELECT') return focus.selectOption({ value });
    if (type === 'range') {
      const box = await focus.boundingBox();
      const position = {
        x: Math.floor(box.width * (step === 'raise' ? 0.44 : 0.86)),
        y: Math.floor(box.height / 2),
      };
      return touch ? focus.tap({ position }) : focus.click({ position });
    }
    if (field === 'INPUT' || field === 'TEXTAREA') {
      if (value == null) throw Error('缺少输入样本 ' + id + ' ' + step);
      return focus.fill(value);
    }
    if (step === 'arc' || step === 'hands') return tap(focus.locator('input'));
    const points = await p.evaluate(() => {
      const d = document;
      const rel = el => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top) });
      const nodes = [...d.querySelectorAll('.guide-ring,.guide-pin')].map(rel);
      if (d.documentElement.dataset.lesson === 'play-notes' && nodes.length === 2) {
        const rect = d.querySelector('.node[data-id=intent]').getBoundingClientRect();
        nodes.splice(1, 0, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      }
      return nodes;
    });
    if (points.length === 2 && step === 'wire' && touch) {
      for (const pnt of points) await p.touchscreen.tap(pnt.x, pnt.y);
    } else if (points.length > 1) await draw(points);
    else if (points.length) {
      const { x, y } = points[0];
      if (touch) {
        await p.touchscreen.tap(x, y);
        if (step === 'enter') await p.touchscreen.tap(x, y);
      } else if (step === 'enter') await p.mouse.dblclick(x, y);
      else await p.mouse.click(x, y);
    } else await tap(focus);
  }
  async function waitForStep(prev) {
    await p.waitForFunction(
      number => {
        const el = document.querySelector('#guide-window');
        return (
          el?.querySelector('.guide-finished,.guide-error .guide-primary:not(.guide-next)') ||
          (el?.querySelector('.guide-next:enabled') &&
            el.querySelector('.guide-count')?.textContent !== number)
        );
      },
      prev,
      { timeout: 17000 }
    );
    if (await $('.guide-error .guide-primary:not(.guide-next)').count())
      throw Error(await $('.guide-copy').innerText());
  }
  const inspect = () =>
    p.evaluate(() => {
      const d = document;
      const area = d.querySelector('.guide-focus'),
        rect = area?.getBoundingClientRect();
      const step = d.documentElement.dataset.step;
      const next = document.querySelector('.guide-next'),
        n = next?.getBoundingClientRect();
      const outside =
        rect &&
        (rect.x + rect.width < 1 || rect.y + rect.height < 1 || rect.x > innerWidth || rect.y > innerHeight);
      const overflow = [document.documentElement, document.querySelector('#guide-window'), d.body].some(
        el => el.scrollWidth > el.clientWidth + 2
      );
      const missing =
        step !== 'done' &&
        (!rect ||
          outside ||
          !n ||
          !next.contains(document.elementFromPoint(n.x + n.width / 2, n.y + n.height / 2)));
      return { step, missing: !!missing, overflow };
    });
  try {
    if (new URL(base).pathname === '/practice/wire-lab/') {
      await p.goto(new URL('/', base).href);
      await tap($('a[href="/practice/wire-lab/"]:visible').first());
    } else await p.goto(base);
    await $('#load-refund:enabled').waitFor();
    if (touch) await click('#theme');
    await p.evaluate(() => {
      window.practiceAccess = [];
    });
    await open();
    const catalogue = await $('[data-course]').evaluateAll(all => all.map(el => el.dataset.course));
    check(
      '目录包含 66 课且编号不重复',
      catalogue.length === 66 && new Set(catalogue).size === catalogue.length
    );
    if (!only || shots.includes('menu')) await shot('menu');
    check('沿用顶层正式界面', !(await $('iframe').count()));
    // 首次自适应视口会触发主画布延后 260 ms 保存视角。
    await p.waitForTimeout(350);
    const original = await contents();
    for (const id of only || catalogue) {
      const run = { id, steps: [], issues: [] };
      results.push(run);
      try {
        await click('[data-course="' + id + '"]');
        await waitForStep('');
        if (
          (await $('iframe').count()) ||
          !(await $('.appbar').isVisible()) ||
          !(await $('main').isVisible())
        )
          throw Error('未在正式页面启动');
        if ((await $('.guide-session').count()) !== 1 || (await $('main').count()) !== 1)
          throw Error('页面中存在重复的工作区或步骤卡');
        for (let i = 0; i < 25; i++) {
          const status = await inspect();
          if (status.missing || status.overflow) run.issues.push(status);
          if (shots.includes(id) || shots.includes(id + '-' + i)) await shot(id + '-' + i);
          if (status.step === 'done') break;
          run.steps.push(status.step);
          const count = await $('.guide-count').innerText();
          if (manual && ['drop', 'slice'].includes(status.step)) await missGesture(status.step);
          if (manual) await manualInput(id, status.step);
          else await tap(next);
          await waitForStep(count);
        }
        if (id === 'history' || id === 'replay') {
          await tap(frame.locator('#diff-input'));
          check(
            id + ' 完成后可切回输入',
            (await frame.locator('#diff-input').getAttribute('aria-pressed')) === 'true'
          );
        }
        if (id === 'linkage') {
          await tap(frame.locator('#linkage-inspector-close'));
          await tap(frame.locator('.linkage-edge[data-edge=read]'));
          check('课程完结后仍可查看读取快照', await frame.locator('#linkage-inspector').isVisible());
        }
        if (id === 'node-condition') {
          await tap(frame.locator('#lab-result'));
          check('完成后可收起节点运行记录', await frame.locator('#lab-log').isHidden());
        }
        const progress = await p.evaluate(
          id => JSON.parse(localStorage.getItem('wirelab.tutorial.v1.' + id)),
          id
        );
        if (
          !(await $('.guide-finished').count()) ||
          progress.step !== run.steps.length ||
          progress.skipped.length
        )
          throw Error('完成记录与实际步骤不符');
        await action('课程目录');
      } catch (e) {
        run.error = e.message.slice(0, 200);
        await shot(id + '-failed');
        run.state = await frame
          .locator('body')
          .evaluate(b => [b.ownerDocument.documentElement.dataset.step, b.innerText.slice(-280)])
          .catch(() => null);
        await action('退出教程');
        await dialog.waitFor({ state: 'detached' });
        await open();
      }
    }
    const accesses = await p.evaluate(() => window.practiceAccess);
    if (accesses.length)
      errors.push('练习读写了浏览器存储或打开了窗口 ' + JSON.stringify(accesses.slice(0, 4)));
    const after = await contents();
    if (after !== original) {
      const changed = JSON.parse(after).map((rows, i) =>
        rows
          .filter(([k, v]) => !JSON.parse(original)[i].find(([key, a]) => key === k && a === v))
          .map(([k]) => k)
      );
      errors.push('工作区数据变更 ' + JSON.stringify(changed));
    } else checks.push('工作区数据未变更');
    if (calls.length) errors.push('模型请求 ' + calls.length);
    return { width, catalogue: catalogue.length, checks, results, errors };
  } finally {
    await cdp?.detach();
    await ctx.close();
  }
}
