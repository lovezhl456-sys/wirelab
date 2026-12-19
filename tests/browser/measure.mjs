// 传入 Playwright 的 page、站点根 URL。在独立的临时浏览器上下文内运行。
export async function measure(page, base) {
  const context = await page
    .context()
    .browser()
    .newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(12000);
    await tab.route(/\/app\.js(?:\?|$)/, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()) + '\nglobalThis.benchBoard=board;' });
    });
    await tab.goto(base + '?flow=refund');
    await tab.waitForFunction(() => window.benchBoard?.refund?.visible);
    return await tab.evaluate(async () => {
      const b = window.benchBoard,
        h = b.refund.route.history,
        store = h.store;
      const stats = { browser: navigator.userAgent, viewport: [innerWidth, innerHeight] };
      const counts = { clones: 0, checkpoints: 0, readRuns: 0, readAllRuns: 0, clears: 0 };
      const clone = window.structuredClone;
      window.structuredClone = (value, ...args) => {
        if (value?.scopes && value?.timeline) counts.clones++;
        return clone(value, ...args);
      };
      for (const method of ['get', 'getAll', 'put']) {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function (...args) {
          if (this.name === 'runs')
            counts[{ get: 'readRuns', getAll: 'readAllRuns', put: 'checkpoints' }[method]]++;
          return original.apply(this, args);
        };
      }
      const clear = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.id === 'particle-layer') counts.clears++;
        return clear.apply(this, args);
      };
      const frames = async n => {
        while (n-- > 0) await new Promise(requestAnimationFrame);
      };
      const timed = fn => {
        const t = performance.now();
        fn();
        return performance.now() - t;
      };
      const quantile = (a, q) => a.toSorted((x, y) => x - y)[Math.ceil(a.length * q) - 1];
      const report = a => ({
        p50: quantile(a, 0.5),
        p95: quantile(a, 0.95),
        sum: a.reduce((v, x) => v + x, 0),
        n: a.length,
      });
      await frames(5);
      const scripts = performance
        .getEntriesByType('resource')
        .filter(e => new URL(e.name).pathname.endsWith('.js'));
      stats.initialScripts = {
        requests: scripts.length,
        bodyBytes: scripts.reduce((n, s) => n + s.decodedBodySize, 0),
      };
      const text = '订单 A2048 收纳盒破损，还没提供照片，想退款 180 元。';
      await b.refund.run(false, { text, threshold: 100, batch: true });
      await store.list();
      stats.oneRun = { clones: counts.clones, checkpoints: counts.checkpoints };
      await b.refund.run(false, { text, threshold: 220, batch: true });
      const rows = await store.list(),
        sample = await store.get(rows[0].id);
      h.show('history');
      h.comparing = true;
      h.picks = rows.slice(0, 2).map(r => r.id);
      await h.refresh();
      await frames(4);
      counts.clears = 0;
      await frames(30);
      stats.coveredParticlePaints = counts.clears;
      const seq = h.replay.frames
        .map((f, i) => [f, i])
        .filter(([f]) => f.scope === '[]')
        .map(([, i]) => i);
      const chart = document.getElementById('archive-svg');
      const observer = new MutationObserver(() => {});
      observer.observe(chart, { childList: true, subtree: true });
      const cost = [];
      for (let round = 0; round < 7; round++)
        for (const i of seq)
          cost.push(
            timed(() => {
              h.replay.move(i);
              chart.getBoundingClientRect();
            })
          );
      stats.replay = {
        ...report(cost),
        added: observer.takeRecords().reduce((n, m) => n + m.addedNodes.length, 0),
        steps: seq.length,
      };
      observer.disconnect();
      h.close();
      // 全部写入当前临时上下文，同样的 120 个完整记录用于冷打开分析视图。
      for (let i = 0; i < 118; i++) {
        const record = structuredClone(sample);
        record.id = 'bench-' + i;
        record.started = sample.started - i - 1;
        store.save(record);
      }
      await store.list();
      stats.analytics = {};
      for (const mode of ['matrix', 'timeline', 'sankey']) {
        const times = [],
          reads = [],
          all = [];
        for (let i = 0; i < 5; i++) {
          b.studio.close();
          counts.readRuns = counts.readAllRuns = 0;
          const t = performance.now();
          await b.studio.open(mode);
          document.getElementById('studio-content').getBoundingClientRect();
          times.push(performance.now() - t);
          reads.push(counts.readRuns);
          all.push(counts.readAllRuns);
        }
        stats.analytics[mode] = { ...report(times), reads, all };
      }
      b.studio.close();
      b.options.routing = 'metro';
      b.options.fx = 'off';
      b.options.arcEnabled = false;
      const nodes = [],
        edges = [];
      for (let row = 0; row < 8; row++)
        for (let col = 0; col < 8; col++) {
          const id = row * 8 + col;
          nodes.push({
            id: 'n' + id,
            type: 'ask',
            x: col * 220 + (row % 3) * 5,
            y: row * 115 + (col % 3) * 4,
          });
          const connect = to =>
            edges.push({
              id: 'e' + id + '-' + to,
              from: 'n' + id,
              to: 'n' + to,
              fromPort: 'out',
              tone: 'teal',
            });
          if (col < 7) connect(id + 1);
          if (row < 7 && col % 2 === 0) connect(id + 8);
        }
      await b.install({ nodes, edges }, '性能样本', null, true);
      await frames(3);
      const moving = b.graph.byId.get('n27'),
        x = moving.x,
        y = moving.y,
        draw = [];
      for (let i = 0; i < 41; i++) {
        moving.x = x + (i % 15) * 5;
        moving.y = y + (i % 7) * 4;
        const ms = timed(() => {
          b.positions();
          b.draw(performance.now());
          b.lineLayer.getBoundingClientRect();
        });
        if (i >= 5) draw.push(ms);
      }
      stats.drag = { ...report(draw), nodes: nodes.length, edges: edges.length };
      b.options.fx = 'comet';
      b.fit();
      b.requestDraw();
      await frames(5);
      counts.clears = 0;
      await frames(30);
      stats.visibleParticlePaints = counts.clears;
      b.view = { x: -70000, y: -70000, k: 1 };
      b.transform();
      await frames(4);
      counts.clears = 0;
      await frames(30);
      stats.pannedAwayParticlePaints = counts.clears;
      // 同样 120 条记录，每条原话与阈值都不同，覆盖矩阵的稀疏情形。
      const summaries = await store.list();
      for (const [i, row] of summaries.entries()) {
        const record = structuredClone(sample);
        Object.assign(record, {
          id: row.id,
          revision: 10000 + i,
          requestText: '独立客户原话 ' + i,
          threshold: i + 1,
        });
        store.save(record);
      }
      await store.list();
      const start = performance.now();
      await b.studio.open('matrix');
      const table = document.querySelector('#studio-content .studio-table');
      table.getBoundingClientRect();
      stats.sparseMatrix = {
        rows: table.rows.length - 1,
        cells: table.querySelectorAll('td').length,
        ms: performance.now() - start,
      };
      return stats;
    });
  } finally {
    await context.close();
  }
}
