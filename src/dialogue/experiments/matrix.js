import { el } from '../../shared/dom.js';
import { box, button, field, select, hint, notice } from '../views/controls.js';
import { editSample as editor, showReview } from './review.js';
import { isReviewed } from '../engine/audit.js';
import { samples, actions, evaluateSide, actionOf } from './evaluation.js';
import { directory, loadRecord, removeRecord } from '../library.js';
import { modelCatalog, invokeModel } from '../model-client.js';

// 结果与正式评测窗口绑定。每次进入教程都得到空白评测记录。
const sessions = new WeakMap();
function results() {
  const panel = document.getElementById('trial-dialog');
  if (!sessions.has(panel)) sessions.set(panel, { reports: new Map(), lastMode: 'local' });
  return sessions.get(panel);
}
export function editSample(studio, run, existing, id) {
  editor(studio, run, existing, id, async key => {
    results().reports.clear();
    results().lastMode = 'local';
    await showMatrix(studio, key);
  });
}

function summary(report, side) {
  const sceneOnly = report.every(r => r.sample.scenario);
  const all = report
    .filter(
      r =>
        (sceneOnly || (!r.sample.variant && !r.sample.scenario && !r.sample.fault && !r.fault)) &&
        !r[side].pending
    )
    .map(r => r[side]);
  const passed = all.filter(r => r.passed);
  const avg = fn =>
    passed.length ? (passed.reduce((sum, r) => sum + fn(r), 0) / passed.length).toFixed(1) : '—';
  return box(
    'trial-card trial-' + side.toLowerCase(),
    el('strong', side === 'A' ? 'A · 固定顺序' : 'B · 会话自规划'),
    el('b', all.length ? passed.length + ' / ' + all.length + ' 通过' : '无可计分样本'),
    hint(
      sceneOnly
        ? '多场景验收 · 不计入策略通过率'
        : '通过样本平均 ' + avg(r => r.run.turns.length) + ' 轮 · 重复追问 ' + avg(r => r.repeats) + ' 次'
    )
  );
}
function renderReport(studio, container, report, mode, info) {
  container.replaceChildren();
  if (!report.length) {
    container.append(hint('未运行。选择样本后开始评测。'));
    return;
  }
  const all = report.flatMap(r => [r.A, r.B]),
    issues = all.filter(r => r.violations.length);
  const pending = report.filter(r => r.A.pending).length;
  const injected = all.reduce((n, r) => n + r.injected, 0);
  const seconds = (all.reduce((s, v) => s + v.ms, 0) / 1000).toFixed(2);
  container.append(
    box('trial-sides', summary(report, 'A'), summary(report, 'B')),
    hint(
      '本次结果 · ' +
        info +
        ' · 共 ' +
        report.length +
        ' 组 · ' +
        issues.length +
        ' 项不符合预期 · 待复核 ' +
        pending +
        ' 组（不计入通过率） · 执行错误 ' +
        (all.reduce((n, r) => n + r.errors, 0) - injected) +
        ' 次 · 注入错误 ' +
        injected +
        ' 次 · ' +
        seconds +
        ' 秒'
    ),
    hint(
      '汇总仅比较同流程、无故障的策略样本，跨场景和工具重试单列。轮数按各组通过项计算。' +
        (mode === 'local' ? '本地耗时不代表模型速度。' : '模型耗时包含请求等待。')
    )
  );
  const scenes = report.filter(r => r.sample.scenario);
  if (scenes.length) {
    const results = scenes.flatMap(r => [r.A, r.B]).filter(r => !r.pending);
    const tools = results
      .flatMap(r => r.run.turns)
      .filter(t => t.received?.route?.fault === 'timeout').length;
    container.append(
      hint(
        '多场景验收 · ' +
          results.filter(r => r.passed).length +
          ' / ' +
          results.length +
          ' 项符合预期 · 模拟物流超时 ' +
          tools +
          ' 次 · 不计入策略通过率'
      )
    );
  }
  const table = el('table', null, 'trial-matrix'),
    header = table.createTHead().insertRow(),
    body = table.createTBody();
  for (const title of ['客户场景', 'A · 固定', 'B · 自规划']) header.append(el('th', title));
  for (const { sample, A, B, rep } of report) {
    const tr = body.insertRow();
    tr.dataset.sample = sample.id;
    const open = side => {
      const result = side === 'A' ? A : B;
      const fail = result.violations[0];
      const fault = sample.fault && result.errors ? '按样本注入的故障已记录。' : '';
      return studio.compare(A.run, B.run, 1, {
        back: studio.evaluate,
        sampleSide: side,
        labels: ['A · 固定顺序', 'B · 会话自规划'],
        issue: fail ? side + ' · 第 ' + fail.round + ' 轮 · ' + fail.why : fault,
        focusRound: fail?.round,
        focusEvent: fail?.business ? 'business' : fail?.route ? 'read' : 'reply',
      });
    };
    const meta = tr.insertCell();
    meta.append(
      el('strong', sample.name + (rep ? ' · ' + rep + ' 次' : '')),
      hint(sample.note || '相同客户原话')
    );
    for (const [side, result] of [
      ['A', A],
      ['B', B],
    ]) {
      const cell = tr.insertCell();
      const failure = result.violations[0];
      const label = failure ? '偏离 · 第 ' + failure.round + ' 轮' : result.pending ? '待复核' : '通过';
      const trigger = button(label, () => open(side), failure ? 'fail' : result.pending ? 'pending' : 'pass');
      trigger.dataset.side = side;
      trigger.dataset.rounds = result.run.turns.length;
      const end = result.run.turns.at(-1);
      trigger.append(el('small', result.run.turns.length + ' 轮 · ' + (actions[actionOf(end)] || '结束')));
      cell.append(trigger);
    }
  }
  container.append(table);
}

export async function showMatrix(studio, selectedId) {
  const { practice } = studio;
  const cache = results(),
    { reports } = cache;
  const { content, signal } = studio.page('策略评测', 'evaluation');
  const saved = (await directory()).filter(m => m.kind === 'sample');
  if (signal.aborted) return;
  const records = await Promise.all(
    saved.map(async m => ({ ...(await loadRecord(m.id)), id: m.id, custom: true }))
  );
  for (const r of records) if (!isReviewed(r)) r.note = '待复核 · 不计入通过率';
  const list = [...records, ...samples];
  const mode = select(
    [
      ['local', '本地模拟'],
      ['remote', '真实模型 · 单独统计'],
    ],
    cache.lastMode
  );
  const set = select([
    ['all', '全部样本 · ' + list.length + ' 组'],
    ['policy', '策略样本'],
    ['errors', '异常演练'],
    ['scenes', '多场景验收'],
    ...list.map(s => [s.id, (s.custom ? '自定义 · ' : '') + s.name]),
  ]);
  if (selectedId) set.value = selectedId;
  const priority = select([
    ['order', 'A 先问订单号'],
    ['amount', 'A 先问金额'],
  ]);
  const count = select([
    ['1', '1 次'],
    ['2', '2 次'],
    ['3', '3 次'],
  ]);
  const modelBox = box('trial-line'),
    extra = box('trial-line'),
    tools = box('trial-line');
  const status = hint(''),
    output = box('trial-results'),
    settings = el('fieldset', null, 'trial-settings');
  const progress = el('progress');
  progress.hidden = true;
  const intro = hint('A 与 B 使用相同客户资料、订单和执行器。选择「多场景验收」，逐轮核对物流、换货与退款。');
  settings.append(
    box(
      'trial-line',
      field('样本范围', set),
      field('运行方式', mode),
      field('固定顺序', priority),
      field('重复次数', count)
    ),
    extra,
    modelBox
  );
  const controls = box('trial-line');
  content.append(intro, settings, controls, tools, progress, status, output);
  let cancel,
    models,
    loading = false;
  const run = button(
    '运行全部样本',
    async () => {
      if (practice) mode.value = 'local';
      const remote = mode.value === 'remote',
        repeat = +count.value,
        subset = chosen();
      if (!subset.length) throw Error('没有匹配的样本。');
      if (remote && !models) throw Error('没有可用的模型。');
      const config = remote ? { planner: models.planner.value, executor: models.executor.value } : null;
      const label =
        (remote ? '真实模型 · 规划 ' + config.planner + ' / 执行 ' + config.executor : '本地模拟') +
        ' · ' +
        subset.length +
        ' 个样本 × ' +
        repeat +
        ' 次 · ' +
        priority.selectedOptions[0].text;
      const invoke = remote
        ? (role, payload, token) => invokeModel(role, payload, config[role], token)
        : null;
      const report = [];
      cache.lastMode = mode.value;
      cancel = new AbortController();
      const stop = () => cancel.abort();
      signal.addEventListener('abort', stop, { once: true });
      settings.disabled = true;
      tools.hidden = true;
      halt.hidden = false;
      progress.hidden = false;
      progress.value = 0;
      progress.max = subset.length * repeat * 2;
      notice();
      output.replaceChildren();
      try {
        for (const sample of subset)
          for (let i = 1; i <= repeat; i++) {
            const item = { sample, rep: repeat > 1 ? i : 0 };
            for (const side of ['A', 'B']) {
              status.textContent =
                sample.name + ' · ' + side + ' · ' + (progress.value + 1) + ' / ' + progress.max;
              item[side] = await evaluateSide(sample, side, {
                signal: cancel.signal,
                priority: priority.value,
                remote: invoke,
                delay: sample.fault === 'late' ? +delay.value : 0,
              });
              progress.value++;
            }
            report.push(item);
            await new Promise(resolve => setTimeout(resolve, 0));
          }
      } finally {
        signal.removeEventListener('abort', stop);
        settings.disabled = false;
        tools.hidden = false;
        halt.hidden = true;
        progress.hidden = true;
        status.textContent =
          (cancel.signal.aborted ? '已停止' : '已完成') + ' · ' + report.length + ' 组。点结果查看同步回放。';
        if (report.length) reports.set(mode.value, { report, label });
        else reports.delete(mode.value);
        if (!signal.aborted) renderReport(studio, output, report, mode.value, label);
      }
    },
    'trial-main'
  );
  set.dataset.guide = 'sample';
  run.dataset.guide = 'run-sample';
  const halt = button('停止', () => cancel?.abort(), 'danger');
  halt.hidden = true;
  const review = button('错单复查', () => showReview(studio));
  review.dataset.guide = 'review';
  controls.append(run, halt, review);
  const delay = select([
    ['0', '跨过下一轮后返回'],
    ['300', '再延迟 300 ms'],
    ['1200', '再延迟 1.2 s'],
  ]);
  function chosen() {
    return list.filter(s => {
      if (mode.value === 'remote' && (s.fault || s.variant)) return false;
      if (set.value === 'scenes') return !!s.scenario;
      if (set.value === 'policy') return !s.fault && !s.variant && !s.scenario;
      if (set.value === 'errors') return !!s.fault;
      return set.value === 'all' || s.id === set.value;
    });
  }
  function selection() {
    const subset = chosen();
    // 开跑前的样本清单随范围刷新。已完成的评测保留到下次运行。
    if (!reports.has(mode.value)) {
      output.replaceChildren(
        ...subset.map(s =>
          box('sample-overview', el('strong', s.name), hint(s.note || s.rows.length + ' 轮 · 固定原话'))
        )
      );
    }
    const selected = records.find(s => s.id === set.value);
    tools.replaceChildren();
    extra.replaceChildren();
    if (subset.length === 1 && subset[0].id === 'priority')
      extra.append(hint('客户在第一次追问时还找不到订单号，从第二次追问起可提供。两组订单和金额相同。'));
    if (selected)
      tools.append(
        hint(selected.note),
        button('复查原记录', () => showReview(studio, selected)),
        button('编辑预期', () => editSample(studio, null, selected, selected.id)),
        button('删除样本', b => {
          b.replaceWith(
            button(
              '确认删除',
              async () => {
                await removeRecord(selected.id);
                reports.clear();
                await studio.evaluate();
              },
              'danger'
            )
          );
        })
      );
    if (subset.some(s => s.fault === 'late')) extra.append(field('迟到规划', delay));
    run.disabled = loading || !subset.length || (mode.value === 'remote' && !models);
    run.textContent =
      mode.value === 'remote'
        ? '调用真实模型评测 · ' + subset.length + ' 组'
        : set.value === 'all'
          ? '运行全部样本'
          : '运行所选 · ' + subset.length + ' 组';
  }
  async function refresh() {
    if (practice) mode.value = 'local';
    const remote = mode.value === 'remote';
    cache.lastMode = mode.value;
    notice();
    modelBox.replaceChildren();
    status.textContent = '';
    const prior = reports.get(mode.value);
    if (prior) renderReport(studio, output, prior.report, mode.value, prior.label);
    if (!remote) {
      selection();
      return;
    }
    modelBox.append(hint('仅运行策略样本。点击调用后，样本及上下文将发送至已配置的模型，可能产生费用。'));
    loading = true;
    selection();
    try {
      const catalog = await modelCatalog();
      if (signal.aborted || mode.value !== 'remote') return;
      if (!catalog.models.length) throw Error('Model UI 暂无已配置模型。');
      const choices = catalog.models.map(m => [m.id, m.model || m.id]);
      models = {
        planner: select(choices, catalog.defaultModel),
        executor: select(choices, catalog.defaultModel),
      };
      modelBox.append(field('B 规划模型', models.planner), field('共用执行模型', models.executor));
    } catch (e) {
      models = null;
      notice(e.message, true);
    } finally {
      loading = false;
      selection();
    }
  }
  mode.onchange = refresh;
  set.onchange = selection;
  await refresh();
}
