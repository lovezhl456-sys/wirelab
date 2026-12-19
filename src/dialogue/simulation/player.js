import { $, el, htmlElements } from '../../shared/dom.js';
import { box, select, field, hint } from '../views/controls.js';
import { saveRecord, directory, loadRecord, removeRecord } from '../library.js';
import { invokeModel } from '../model-client.js';
import { cards } from './customer.js';
import {
  newSimulation,
  simulationPlanner,
  simulateTurn,
  restartSimulation,
  forkSimulation,
  atRound,
  compareCustomers,
  policies,
  stops,
  customerNext,
} from './simulation.js';
import { showError, control, setupView, detailView, compareView } from './panel.js';

const displayTime = at => new Date(at).toLocaleString('zh-CN', { hour12: false });
const terminal = run => !['ready', 'running', 'paused', 'manual'].includes(run.sim.status);
export function createPlayer(host) {
  const { practice, signal } = host;
  const dialog = $('sim-dialog'),
    content = $('sim-content');
  const delay = practice ? 700 : 1900;
  const draftRecords = new Map();
  async function storeRun(run) {
    const copy = structuredClone(run);
    if (copy.sim.status === 'running') copy.sim.status = 'paused';
    if (practice) {
      draftRecords.set(copy.sim.id, copy);
      return;
    }
    try {
      await saveRecord(copy, 'simulation', copy.sim.id);
    } catch (error) {
      draftRecords.set(copy.sim.id, copy);
      showError(Error('浏览器未能保存，实验暂留本页。' + error.message));
    }
  }
  async function fetchRun(id) {
    return draftRecords.get(id) || loadRecord(id);
  }

  let current,
    committed,
    planner,
    job,
    playing = false,
    busy = false,
    replayRound = null,
    timer;
  let config,
    scenario = 'crossOrder',
    panel;
  let keyboard = false,
    focusAfter;
  for (const area of [dialog, $('sim-panel')]) {
    area.addEventListener('keydown', () => {
      keyboard = true;
    });
    area.addEventListener('pointerdown', () => {
      keyboard = false;
      focusAfter = null;
    });
  }
  const replaying = () => replayRound !== null;
  const liveView = () => (replaying() ? atRound(current, replayRound) : current);
  function halt() {
    clearTimeout(timer);
    playing = false;
    $('sim-panel').classList.remove('sim-waiting');
    if (current && !replaying() && !terminal(current) && !current.sim.manual) current.sim.status = 'paused';
  }
  function dispose() {
    halt();
    job?.abort();
    planner?.stop();
    job = planner = null;
    busy = false;
  }
  function close() {
    panel?.abort();
    dialog.close();
  }
  function page(title, type) {
    if (current) {
      halt();
      draw();
    }
    panel?.abort();
    panel = new AbortController();
    $('sim-title').textContent = title;
    $('sim-error').hidden = true;
    for (const b of htmlElements(dialog, '[data-sim-view]'))
      b.setAttribute('aria-pressed', String(b.dataset.simView === type));
    content.replaceChildren();
    content.scrollTop = 0;
    if (!dialog.open) dialog.showModal();
    return panel.signal;
  }
  function showSetup(id = scenario) {
    page('模拟客户', 'setup');
    const create = (card, policy, local = false) =>
      newSimulation({ ...config, card, policy, mode: local ? 'local' : config.mode, signal: panel.signal });
    setupView(content, {
      id,
      config,
      async onStart(card, policy, once) {
        const token = panel.signal;
        const run = await create(card, policy);
        if (!token.aborted) start(run, !once);
      },
      async onCompare(card, variant) {
        const token = panel.signal;
        const run = await create(card, 'adaptive', true);
        if (!token.aborted) await compare(run, variant);
      },
    });
  }
  function paint(reset = false, progress) {
    const run = liveView();
    host.frame(run, { planner, reset, progress, replay: replaying() });
    draw();
  }
  function draw() {
    const { sim } = current,
      manual = !!sim.manual && !replaying(),
      replay = replaying();
    const count = replay ? replayRound : current.turns.length;
    const finished = replay ? count === current.turns.length : terminal(current);
    const state = replay
      ? '只读重播'
      : busy
        ? manual || playing
          ? '对话中'
          : '本轮结束后暂停'
        : sim.status === 'running' && !playing
          ? '已暂停'
          : stops[sim.status];
    $('sim-status').textContent = state + ' · 第 ' + count + ' 轮';
    $('sim-status').dataset.status = replay ? 'replay' : sim.status;
    $('sim-reason').textContent = replay
      ? '原记录共 ' + current.turns.length + ' 轮 · 不调用模型'
      : busy
        ? '正在执行本轮工作流…'
        : finished || manual
          ? sim.reason
          : playing
            ? '即将发送下一句 · ' + policies[sim.policy]
            : '点击「下一轮」单步运行，或接管客户发言。';
    $('sim-profile').disabled = busy;
    $('sim-records').disabled = busy;
    const group = $('sim-controls');
    if (keyboard && group.contains(document.activeElement)) focusAfter = document.activeElement.id;
    group.replaceChildren();
    const add = (id, label, action, primary = false, disabled = false) => {
      const b = control(label, action, primary ? 'sim-main' : '', 'sim-' + id);
      b.disabled = disabled;
      group.append(b);
    };
    if (!manual && !finished) {
      if (playing)
        add(
          'pause',
          '暂停',
          () => {
            halt();
            draw();
          },
          true
        );
      else
        add(
          'continue',
          '连续运行',
          () => {
            playing = true;
            void advance();
          },
          false,
          busy
        );
      add(
        'next',
        '下一轮',
        () => {
          halt();
          void advance();
        },
        !playing,
        busy
      );
    }
    if (replay)
      add(
        'prev',
        '上一轮',
        () => {
          halt();
          replayRound--;
          paint();
        },
        false,
        count <= 1
      );
    if (!manual)
      add(
        'take',
        '接管',
        () => takeover((replay ? count : committed.turns.length) + 1),
        false,
        replay && sim.manual
      );
    if (finished || manual || (!playing && count)) {
      add('replay', '重播', () => replayRun(committed), false, !count || busy);
      add('rerun', sim.manual ? '重跑原卡' : '重跑', () => rerun(committed), finished, busy);
    }
    if (!busy && count && (!playing || finished)) {
      add('retry', '从本轮另试', () => retry(host.selected() || count));
      add('compare', '对比策略', () => compare(committed));
    }
    $('lab-input').disabled = busy || !manual || finished;
    $('lab-send').disabled = $('lab-input').disabled;
    $('lab-simulate').disabled = busy;
    $('lab-evaluate').disabled = busy;
    $('turn-snapshot').disabled = busy;
    $('turn-fork').disabled = busy;
    if (focusAfter && !dialog.open && !practice) {
      const active = document.activeElement;
      if (active !== document.body && active !== $('lab-simulate')) focusAfter = null;
      else if (!busy || playing) {
        const target = playing ? $('sim-pause') : $(focusAfter);
        (target && !target.disabled ? target : $('sim-next') || $('sim-replay') || $('sim-profile')).focus();
        focusAfter = null;
      }
    }
  }
  function schedule() {
    clearTimeout(timer);
    const token = job;
    $('sim-panel').style.setProperty('--sim-delay', delay + 'ms');
    $('sim-panel').classList.add('sim-waiting');
    timer = setTimeout(() => {
      if (job === token && playing) void advance();
    }, delay);
  }
  function install(run, round = null) {
    if (keyboard && dialog.open) focusAfter = 'sim-next';
    dispose();
    close();
    current = run;
    committed = structuredClone(run);
    scenario = run.sim.card.id;
    replayRound = round;
    job = new AbortController();
    if (!replaying()) planner = simulationPlanner(run);
    paint(true);
  }
  function start(run, continuous) {
    install(run);
    playing = continuous;
    void advance();
  }
  async function advance(manual) {
    if (!current || busy) return;
    clearTimeout(timer);
    $('sim-panel').classList.remove('sim-waiting');
    if (replaying()) {
      replayRound = Math.min(replayRound + 1, current.turns.length);
      if (replayRound === current.turns.length) halt();
      paint();
      if (playing) schedule();
      return;
    }
    if (terminal(current)) return;
    const token = job,
      run = current;
    busy = true;
    draw();
    try {
      const status = await simulateTurn(run, {
        planner,
        signal: token.signal,
        manual,
        invoke: invokeModel,
        fast: false,
        onMessage: message => {
          if (job === token) paint(false, message);
        },
        onStage: event => {
          if (job === token) host.stage(event, planner);
        },
      });
      if (job !== token) return;
      if (status !== 'running') halt();
      else if (!playing) run.sim.status = 'paused';
      committed = structuredClone(run);
      await storeRun(run);
    } catch (error) {
      if (job !== token) return;
      halt();
      run.sim.status = 'error';
      run.sim.reason = error.message;
      showError(error);
    } finally {
      if (job === token) {
        busy = false;
        paint();
        if (playing) schedule();
      }
    }
  }
  function replayRun(source, round) {
    if (!source.turns.length) throw Error('尚无可回放的轮次。');
    install(structuredClone(source), round || 1);
    playing = !round && source.turns.length > 1;
    draw();
    if (playing) schedule();
  }
  function requireModel(source, action) {
    if (source.sim.mode !== 'model') return action();
    if (practice) throw Error('练习只使用本地模拟。');
    page('确认模型运行');
    content.append(
      hint('继续将使用原实验的模型配置并可能产生费用。'),
      control('调用模型继续', action, 'sim-main'),
      control('取消', close)
    );
  }
  function rerun(source) {
    return requireModel(source, async () => {
      const token = dialog.open ? panel.signal : job.signal;
      const run = await restartSimulation(source);
      if (!token.aborted) start(run, true);
    });
  }
  function takeover(round, source = committed) {
    // 接管从已完成的轮次派生。安装新分支同时作废原来的定时器、规划和执行请求。
    const branch = forkSimulation(source, round, { manual: true });
    const proposed =
      source.turns[round - 1]?.input ||
      (!source.sim.manual && !terminal(source) && customerNext(branch).text);
    install(branch);
    const input = $('lab-input');
    input.value = proposed || '';
    input.placeholder = '接管下一句，例如「先不退了」';
    input.focus();
    input.select();
  }
  function retry(round, source = committed) {
    if (source.sim.manual && source.turns[round - 1]?.customer?.source === 'manual')
      return takeover(round, source);
    page('从第 ' + round + ' 轮另试');
    const policy = select(Object.entries(policies), source.sim.policy);
    const preview = customerNext(atRound(source, round - 1));
    content.append(
      hint('前 ' + (round - 1) + ' 轮保持原样，新分支从本轮收消息前开始。原记录不会被改写。'),
      box('sim-opener', el('small', '客户下一句'), el('p', preview.text || preview.reason)),
      field('分支策略', policy),
      box(
        'sim-actions',
        control('接管这一轮', () => takeover(round, source)),
        control(
          '重试本轮',
          () =>
            requireModel(source, () => start(forkSimulation(source, round, { policy: policy.value }), false)),
          'sim-main'
        )
      )
    );
  }
  function detail(round) {
    if (busy) return;
    page('客户与执行依据');
    detailView(content, liveView(), round, {
      retry,
      trace: n => {
        close();
        host.trace(n);
      },
    });
  }
  async function compare(source, variant = false) {
    const signal = page(variant ? '三种说法对比' : '三种策略对比');
    content.append(hint('使用同一份本地订单与流程，正在独立运行三组客户…'));
    const runs = await compareCustomers(source, variant, signal);
    if (signal.aborted) return;
    await Promise.all(runs.map(storeRun));
    if (signal.aborted) return;
    function render() {
      page(variant ? '三种说法对比' : '三种策略对比');
      compareView(content, runs, { variant, replay: replayRun, compare: (a, b) => pair(a, b, render) });
    }
    render();
  }
  function pair(a, b, back) {
    close();
    return host.compare(a, b, back);
  }
  async function history() {
    const signal = page('实验记录', 'history');
    const saved = await directory().catch(() => {
      showError(Error('本地存储不可用，仅显示本页暂存实验。'));
      return [];
    });
    const list = saved.filter(m => m.kind === 'simulation' && !draftRecords.has(m.id));
    if (signal.aborted) return;
    for (const [id, r] of draftRecords)
      list.unshift({
        id,
        name: r.name,
        count: r.turns.length,
        at: r.sim.started,
        status: stops[r.sim.status],
      });
    if (!list.length) {
      content.append(
        hint('暂无实验。运行第一轮后会自动保存到本机。'),
        control('选择客户卡', () => showSetup())
      );
      return;
    }
    const selected = [],
      picks = [];
    const go = control(
      '同步回放',
      async () => {
        const runs = await Promise.all(selected.map(fetchRun));
        if (!signal.aborted) await pair(...runs, history);
      },
      'sim-main'
    );
    go.disabled = true;
    content.append(box('sim-foot', hint('选两条记录进行对比。重播只读原记录，重跑会创建新实验。'), go));
    for (const item of list) {
      const pick = control(
        '选择',
        () => {
          const at = selected.indexOf(item.id);
          if (at >= 0) selected.splice(at, 1);
          else if (selected.length === 2) selected[1] = item.id;
          else selected.push(item.id);
          for (const [id, b] of picks) {
            const i = selected.indexOf(id);
            b.textContent = i < 0 ? '选择' : i ? 'B' : 'A';
            b.setAttribute('aria-pressed', String(i >= 0));
          }
          go.disabled = selected.length !== 2;
        },
        'sim-pick'
      );
      pick.disabled = !item.count;
      picks.push([item.id, pick]);
      const use = fn => async () => {
        const r = await fetchRun(item.id);
        if (!signal.aborted) await fn(r);
      };
      const del = control('删除', b =>
        b.replaceWith(
          control(
            '确认删除',
            async () => {
              if (!draftRecords.delete(item.id)) await removeRecord(item.id);
              if (!signal.aborted) await history();
            },
            'danger'
          )
        )
      );
      if (current?.sim.id === item.id && !replaying()) del.disabled = true;
      content.append(
        box(
          'sim-record',
          pick,
          box(
            '',
            el('strong', item.name),
            hint(
              [stops[item.status] || item.status, item.count + ' 轮', displayTime(item.at)]
                .filter(Boolean)
                .join(' · ')
            )
          ),
          box(
            'sim-actions',
            ...(item.count ? [control('重播', use(replayRun))] : []),
            control(item.status === 'manual' ? '重跑原卡' : '重跑', use(rerun)),
            del
          )
        )
      );
    }
  }
  $('sim-profile').onclick = () => detail(liveView().turns.length);
  $('sim-close').onclick = close;
  dialog.addEventListener('cancel', () => panel?.abort());
  for (const b of htmlElements(dialog, '[data-sim-view]'))
    b.onclick = () => (b.dataset.simView === 'setup' ? showSetup() : history().catch(showError));
  $('sim-records').onclick = () => history().catch(showError);
  $('sim-exit').onclick = () => {
    dispose();
    focusAfter = null;
    current = committed = null;
    replayRound = null;
    host.restore();
    if (!practice) $('lab-simulate').focus({ preventScroll: true });
  };
  signal.addEventListener(
    'abort',
    () => {
      dispose();
      panel?.abort();
    },
    { once: true }
  );
  return {
    detail,
    retry,
    busy: () => busy,
    send: input => advance(input),
    pause() {
      if (current && playing) {
        halt();
        draw();
      }
    },
    open(options, id) {
      config = options;
      showSetup(cards.some(c => c.id === id) ? id : scenario);
    },
  };
}
