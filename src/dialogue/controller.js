import { setupScenes } from './views/scenarios.js';
import { recordRead, sealTurn } from './engine/checkpoint.js';
import { examples } from './scenarios/routes.js';
import { ConversationPlanner } from './engine/planner.js';
import { planningTransfer, executionTransfer } from './views/linkage.js';
import { icon } from '../shared/icons.js';
import { el as element, setSegment, elementsIn, closestControl, htmlElements } from '../shared/dom.js';
import { bindTheme } from '../shared/theme.js';
import { createSessionStore, blank } from './session.js';

import { showBinding } from './views/binding.js';
import { createConversationView } from './views/conversation.js';
export async function mount(session) {
  const { course: practice, params, signal } = session;
  const root = document.body;
  const $ = elementsIn(root);
  // 原生模态框负责隔离背景。首尾主动循环，避免 Tab 越过边界时先移到浏览器工具栏。
  if (!practice)
    for (const dialog of [$('sim-dialog'), $('trial-dialog')]) {
      dialog.addEventListener('keydown', event => {
        if (event.key !== 'Tab' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey)
          return;
        const controls = [
          ...htmlElements(dialog, 'button,select,input,textarea,a[href],summary,[tabindex]'),
        ].filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length);
        if (!controls.length) return;
        const first = controls[0],
          last = controls.at(-1);
        if (event.target === dialog || event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      });
    }

  const store = createSessionStore(session, storageWarning);
  let binding = store.loadGraph();
  let state = store.readSession(),
    pending = null,
    controller = null,
    mode = 'local',
    catalog = null,
    loading = false,
    preparingTurn = false,
    planner;

  let player, ordinary, sceneControls;
  /** @type {typeof import('./model-client.js')} */
  let client;
  /** @type {typeof import('./engine/execution.js')} */
  let engine;
  const screen = createConversationView({
    $,
    signal,
    practice,
    sendExample,
    completeDelivery,
    read: () => ({
      state,
      pending,
      turns: visibleTurns(),
      planner,
      mode,
      binding,
      ordinary: !!ordinary,
      entry: sceneControls?.options().entry,
    }),
    onInspect() {
      if (ordinary) {
        player.pause();
        showPane('trace');
      }
    },
    showDetail: round => player.detail(round),
  });
  const { renderChat, renderTrace, linkage, stripTurn, selectRound } = screen;
  function storageWarning(message) {
    $('lab-storage').hidden = !message;
    $('lab-storage').textContent = message;
  }

  function saveSession() {
    if (!binding.error && !ordinary) store.saveSession(state, pending);
  }
  bindTheme($('lab-theme'), session);
  for (const glyph of document.querySelectorAll('.lab-nav [data-icon]'))
    glyph.innerHTML = icon(glyph.getAttribute('data-icon'));

  function visibleTurns() {
    return pending ? [...state.turns, pending] : state.turns;
  }
  function controls() {
    const busy = preparingTurn || !!pending;
    $('lab-simulate').disabled =
      busy ||
      archiving ||
      !!binding.error ||
      (!ordinary && (planner?.busy || (mode === 'model' && !catalog)));
    if (ordinary) {
      for (const btn of document.querySelectorAll('#lab-modes button,#lab-planner,#lab-executor'))
        btn.toggleAttribute('disabled', true);
      return;
    }
    for (const button of $('lab-modes').querySelectorAll('button')) button.disabled = busy;
    const available = !!catalog?.models.length;
    for (const id of ['lab-new', 'turn-snapshot', 'turn-fork', 'lab-history'])
      $(id).toggleAttribute('disabled', busy || archiving);
    $('lab-send').disabled = archiving || !!binding.error || busy || (mode === 'model' && !available);
    for (const button of document.querySelectorAll(
      '#lab-examples button,#scene-examples button,.scene-choices button,.scene-starter'
    ))
      button.toggleAttribute('disabled', $('lab-send').disabled);
    for (const control of document.querySelectorAll('.scene-bar button,.scene-bar select'))
      control.toggleAttribute('disabled', busy || archiving);
    for (const select of [$('lab-planner'), $('lab-executor')]) select.disabled = busy || !available;
  }
  function currentRound() {
    return pending?.round || state.turns.at(-1)?.round || 0;
  }
  function configurePlanner() {
    const modelId = mode === 'model' && catalog ? $('lab-planner').value : '';
    planner.setModel(
      modelId ? (payload, signal) => client.invokeModel('planner', payload, modelId, signal) : null,
      currentRound()
    );
  }
  function entryBelongsToLast(current) {
    const entry = current.log.at(-1);
    return (
      entry?.round === state.turns.at(-1).round &&
      entry.kind === 'strategy' &&
      !entry.reason.includes('切换') &&
      !entry.reason.includes('启用')
    );
  }
  function startPlanner() {
    let lastPlanId = state.planLog.at(-1)?.id;
    planner = new ConversationPlanner({
      ...state,
      log: state.planLog,
      history: visibleTurns,
      onChange(current) {
        if (ordinary) return;
        controls();
        state.memory = current.snapshot;
        state.cases = current.cases;
        state.planLog = current.log;
        state.execution = current.execution;
        state.topic = current.topic;
        if (!pending && state.turns.length && entryBelongsToLast(current))
          sealTurn(state.turns.at(-1), current);
        saveSession();
        if (!screen.inspectingTrace) renderTrace();
        const entry = current.log.at(-1);
        if (entry && entry.id !== lastPlanId) {
          lastPlanId = entry.id;
          linkage.pulse(planningTransfer(entry));
        }
      },
    });
    planner.start(currentRound());
    if (mode === 'model' && catalog) configurePlanner();
  }
  $('lab-modes').onclick = async e => {
    const button = closestControl(e.target, 'button[data-mode]');
    if (practice || !button || pending || ordinary) return;
    const next = button.dataset.mode,
      changed = mode !== next;
    mode = next;
    setSegment($('lab-modes'), 'mode', mode);
    $('lab-models').hidden = mode !== 'model';
    controls();
    renderTrace();
    if (mode === 'local') {
      if (changed) configurePlanner();
      return;
    }
    if (catalog) {
      if (changed) configurePlanner();
      return;
    }
    if (loading) return;
    loading = true;
    $('lab-model-status').textContent = '正在读取 Model UI 已配置的模型…';
    try {
      client ??= await import('./model-client.js');
      signal.throwIfAborted();
      catalog = await client.modelCatalog();
      if (!catalog.models.length) {
        catalog = null;
        throw Error('Model UI 暂无可用模型。');
      }
      for (const select of [$('lab-planner'), $('lab-executor')]) {
        select.replaceChildren(...catalog.models.map(m => new Option(m.model || m.id, m.id)));
        if (catalog.models.some(m => m.id === catalog.defaultModel)) select.value = catalog.defaultModel;
      }
      $('lab-model-status').textContent =
        '会话事件触发规划。每轮执行使用启动时已提交的策略与事实，两个模型的运行可分别打开。';
      if (mode === 'model') configurePlanner();
    } catch (error) {
      $('lab-model-status').textContent = error.message;
    } finally {
      loading = false;
      controls();
    }
  };
  $('lab-planner').onchange = configurePlanner;
  for (const [i, example] of examples.entries()) {
    const button = element('button', example.label, 'lab-quiet');
    button.type = 'button';
    button.dataset.example = ['request', 'order', 'evidence', 'progress'][i];
    button.onclick = () => sendExample(example.text);
    $('lab-examples').append(button);
  }
  let experiments,
    archiving = false;
  async function openTrial(tab) {
    if (preparingTurn) return;
    if (ordinary) {
      player.pause();
      if (tab === 'fork') return player.retry(stripTurn()?.round);
    }
    try {
      experiments ??= await import('./experiments/studio.js');
      if (signal.aborted) return;
      await experiments.openStudio({
        signal,
        practice,
        state,
        binding,
        tab,
        round: stripTurn()?.round,
        retry: player?.retry,
      });
    } catch (error) {
      storageWarning('暂时无法打开实验 · ' + error.message);
    }
  }
  $('lab-evaluate').onclick = () => openTrial('evaluation');
  $('lab-history').onclick = () => openTrial('history');
  $('turn-snapshot').onclick = () => openTrial('snapshot');
  $('turn-fork').onclick = () => openTrial('fork');
  $('lab-new').onclick = async () => {
    if (practice || archiving || preparingTurn || pending || ordinary) return;
    if (state.turns.length) {
      archiving = true;
      controls();
      try {
        const { saveRecord } = await import('./library.js');
        const { captureRun } = await import('./experiments/trials.js');
        await saveRecord(captureRun(state, binding, state.turns[0].input.slice(0, 40)));
      } catch (error) {
        storageWarning('归档失败，原会话仍保留。' + error.message);
        return;
      } finally {
        archiving = false;
        controls();
      }
    }
    clearDeliveries();
    controller?.abort();
    planner.stop();
    screen.reset();
    controller = null;
    pending = null;
    state = blank();
    $('lab-input').value = '';
    $('lab-chat-status').textContent = '已开始新会话。';
    $('scene-fault').value = 'normal';
    sceneControls.change('auto');
    startPlanner();
    saveSession();
    renderChat();
    renderTrace();
    controls();
    $('lab-input').focus();
  };
  // 首次导入成功后才提交客户消息。加载失败时保留原话和上轮记忆。
  async function prepareTurn() {
    preparingTurn = true;
    const input = $('lab-input');
    input.readOnly = true;
    $('lab-evaluate').disabled = true;
    controls();
    $('lab-chat-status').textContent = '正在加载对话工作流…';
    try {
      engine = await import('./engine/execution.js');
      return !signal.aborted;
    } catch {
      $('lab-chat-status').textContent = '对话工作流加载失败，消息已保留，请重新发送。';
      return false;
    } finally {
      preparingTurn = false;
      input.readOnly = false;
      $('lab-evaluate').disabled = false;
      if (!signal.aborted) controls();
    }
  }

  $('lab-compose').onsubmit = async e => {
    e.preventDefault();
    const input = $('lab-input').value.trim();
    if (!input || $('lab-send').disabled) return;
    if (ordinary) {
      $('lab-input').value = '';
      return player.send(input);
    }
    if (!engine && !(await prepareTurn())) return;
    const run = new AbortController();
    controller = run;
    const round = (state.turns.at(-1)?.round || 0) + 1,
      selectedMode = mode;
    const modelId = $('lab-executor').value;
    pending = { round, input, memory: state.memory, events: [], mode: selectedMode };
    screen.beginTurn(round);
    $('lab-input').value = '';
    const { before, observation, received } = recordRead(planner, input, round, sceneControls.options());
    pending = { ...pending, received };
    if (received.route.kind === 'shipping') $('scene-fault').value = 'normal';
    const memory = planner.snapshot;
    pending.memory = memory;
    $('lab-chat-status').textContent = '正在运行工作流…';
    saveSession();
    renderChat();
    renderTrace();
    controls();
    try {
      const result = await engine.runDialogue({
        input,
        memory,
        observation,
        round,
        signal: run.signal,
        current: () => planner.snapshot,
        graph: binding.graph,
        bound: !!binding.id,
        model:
          selectedMode === 'model'
            ? (payload, signal) => {
                $('lab-chat-status').textContent = '正在等待执行模型…';
                return client.invokeModel('executor', payload, modelId, signal);
              }
            : undefined,
        onStage(event) {
          if (controller !== run) return;
          pending.events.push(event);
          saveSession();
          renderTrace();
          linkage.pulse(executionTransfer(event, round));
        },
        onWorkflow(feedback) {
          if (controller === run) planner.observeExecution(feedback, round);
        },
      });
      if (controller !== run) return;
      const completed = { ...result.turn, mode: selectedMode, before, received };
      state.turns.push(completed);
      screen.pruneHistory();
      pending = null;
      planner.observeExecution(result.feedback, round);
      sealTurn(completed, planner);
      scheduleDelivery(completed);
      saveSession();
      $('lab-chat-status').textContent = result.turn.failed ? '本轮未完成。' : '已回复 · 第 ' + round + ' 轮';
    } catch (error) {
      if (controller === run) $('lab-chat-status').textContent = error.message;
    } finally {
      if (controller === run) {
        controller = null;
        pending = null;
        renderChat();
        renderTrace();
        controls();
      }
    }
  };
  $('lab-input').onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $('lab-compose').requestSubmit();
    }
  };

  const deliveryTimers = new Map();
  function sendExample(text, source, entry) {
    if (ordinary || $('lab-send').disabled || (source && state.turns.at(-1) !== source)) return;
    const input = $('lab-input');
    if (input.value.trim() && input.value.trim() !== text) {
      $('lab-chat-status').textContent = '输入框里有未发出的内容，请先发送或清空。';
      input.focus();
      return;
    }
    if (entry && sceneControls.options().entry !== entry) sceneControls.change(entry);
    input.value = text;
    $('lab-compose').requestSubmit();
  }
  function scheduleDelivery(t) {
    if (
      ordinary ||
      t.delivery ||
      deliveryTimers.has(t) ||
      t.events.find(e => e.id === 'workflow')?.data.effect?.code !== 'pending'
    )
      return;
    const started = t.events.find(e => e.id === 'workflow').at;
    const owner = planner;
    const handle = setTimeout(
      () => {
        deliveryTimers.delete(t);
        if (owner === planner && !ordinary) completeDelivery(t);
      },
      Math.max(0, started + 8000 - Date.now())
    );
    deliveryTimers.set(t, handle);
  }
  function clearDeliveries() {
    for (const handle of deliveryTimers.values()) clearTimeout(handle);
    deliveryTimers.clear();
  }
  async function completeDelivery(t) {
    // 正常会话在发送时已装入引擎。刷新后恢复的待查件才需要补载。
    const owner = planner;
    if (!engine) {
      try {
        engine = await import('./engine/execution.js');
      } catch {
        if (!signal.aborted && owner === planner) storageWarning('物流结果加载失败，请重试。');
        return;
      }
    }
    if (signal.aborted || owner !== planner || ordinary || !state.turns.includes(t) || planner.stopped)
      return;
    clearTimeout(deliveryTimers.get(t));
    deliveryTimers.delete(t);
    if (!engine.deliverShipment(t, planner)) return;
    const messages = $('lab-turns');
    const tail = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 25;
    const top = messages.scrollTop;
    saveSession();
    renderChat();
    renderTrace();
    controls();
    if (!tail) messages.scrollTop = top;
    if (!pending)
      $('lab-chat-status').textContent =
        '第 ' + t.round + ' 轮物流已返回' + (t.delivery.active ? '。' : '，已归入原查询。');
  }
  let lastSimPlan;
  function pulsePlans(log) {
    for (const entry of log) {
      if (entry.id <= lastSimPlan) continue;
      lastSimPlan = entry.id;
      linkage.pulse(planningTransfer(entry));
    }
  }
  function showPane(pane) {
    root.classList.toggle('sim-show-trace', pane === 'trace');
    setSegment($('sim-mobile'), 'pane', pane);
  }
  $('sim-mobile').onclick = e => {
    const pane = closestControl(e.target, '[data-pane]')?.dataset.pane;
    if (pane) showPane(pane);
  };
  function resetDisplay() {
    screen.reset();
    showPane('chat');
  }
  function simFrame(run, { planner: active, reset, progress, replay }) {
    if (!ordinary) {
      clearDeliveries();
      ordinary = {
        state,
        position: screen.capture(),
        planner,
        mode,
        binding,

        input: $('lab-input').value,
        placeholder: $('lab-input').placeholder,
        status: $('lab-chat-status').textContent,
      };
      root.classList.add('sim-active');
      $('sim-session').hidden = $('sim-mobile').hidden = $('sim-panel').hidden = false;
    }
    const { sim } = run;
    if (reset) {
      resetDisplay();
      $('lab-input').value = '';
      $('lab-storage').hidden = true;
      const flow = run.flows[0];
      binding = { graph: flow.graph, id: flow.bound ? flow.source : '' };
      $('lab-chat-title').textContent = replay ? '重播实验' : sim.manual ? '手动接管' : '模拟客户';
      $('lab-chat-caption').textContent = sim.card.name;
      lastSimPlan = run.planLog.at(-1)?.id || 0;
      setSegment($('lab-modes'), 'mode', sim.mode);
      $('lab-chat-status').textContent =
        sim.mode === 'model'
          ? '已接管。手动发送将调用模型，可能产生费用。'
          : '人工分支保留原记录，不再自动发送。';
    }
    planner = active;
    mode = sim.mode;
    pending = progress || null;
    state = progress ? { ...run, memory: planner.snapshot, planLog: planner.log, cases: planner.cases } : run;
    screen.showSimulation(currentRound(), progress);
    $('lab-compose').hidden = replay || !sim.manual;
    renderChat();
    renderTrace();
    controls();
    if (!replay) pulsePlans(state.planLog);
  }
  function simStage(event, current) {
    if (!pending) return;
    pending.events.push(event);
    state.memory = current.snapshot;
    state.planLog = current.log;
    state.cases = current.cases;
    renderTrace();
    pulsePlans(current.log);
    linkage.pulse(executionTransfer(event, pending.round));
  }
  function restoreOrdinary() {
    resetDisplay();
    pending = null;
    ({ state, planner, mode, binding } = ordinary);
    screen.restore(ordinary.position);
    $('lab-input').value = ordinary.input;
    $('lab-input').placeholder = ordinary.placeholder;
    $('lab-chat-status').textContent = ordinary.status;
    $('lab-input').disabled = false;
    $('lab-evaluate').disabled = false;
    $('lab-compose').hidden = false;
    $('sim-session').hidden = $('sim-mobile').hidden = $('sim-panel').hidden = true;
    $('lab-chat-title').textContent = '多场景对话';
    root.classList.remove('sim-active');
    ordinary = null;
    setSegment($('lab-modes'), 'mode', mode);
    sceneControls.change(sceneControls.options().entry);
    state.turns.forEach(scheduleDelivery);
    renderChat();
    renderTrace();
    controls();
  }
  async function simCompare(a, b, back) {
    experiments ??= await import('./experiments/studio.js');
    if (signal.aborted) return;
    await experiments.openStudio({
      signal,
      practice,
      state: a,
      binding: { graph: a.flows[0].graph },
      tab: 'simulation',
      pair: [a, b],
      back,
      retry: player.retry,
    });
  }
  async function openSimulation(id) {
    if (preparingTurn || pending || archiving || binding.error) return;
    try {
      const { createPlayer } = await import('./simulation/player.js');
      if (signal.aborted || preparingTurn || pending || archiving) return;
      player ??= createPlayer({
        signal,
        practice,
        frame: simFrame,
        stage: simStage,
        restore: restoreOrdinary,
        trace: selectRound,
        compare: simCompare,
        selected: () => stripTurn()?.round,
      });
      const core = ordinary || { binding, mode };
      player.open(
        {
          graph: core.binding.graph,
          bound: !!core.binding.id,
          source: core.binding.id,
          mode: core.mode,
          models: { planner: $('lab-planner').value, executor: $('lab-executor').value },
        },
        id
      );
    } catch (error) {
      storageWarning('暂时无法打开模拟客户 · ' + error.message);
    }
  }
  $('lab-simulate').onclick = () => openSimulation();
  $('lab-simulate').querySelector('i').innerHTML = icon('play');
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden && root.isConnected) player?.pause();
    },
    { signal }
  );
  window.addEventListener(
    'pagehide',
    () => {
      if (root.isConnected) player?.pause();
    },
    { signal }
  );
  root.addEventListener(
    'click',
    e => {
      if (closestControl(e.target, '[data-open-guide],#lab-view,#lab-round,#turn-numbers,#lab-linkage'))
        player?.pause();
    },
    true
  );
  showBinding($, binding);
  if (binding.error) {
    for (const control of document.querySelectorAll(
      '#lab-compose button,#lab-input,#lab-new,#lab-modes button'
    ))
      control.toggleAttribute('disabled', true);
  } else {
    sceneControls = setupScenes({
      send: sendExample,
      initial: params.get('scene'),
      refresh: () => {
        if (!sceneControls) return;
        renderChat();
        controls();
      },
    });
    startPlanner();
    state.turns.forEach(scheduleDelivery);
    renderChat();
    renderTrace();
    controls();
  }
  if (!practice) {
    const scenario = params.get('simulate');
    if (scenario && !binding.error) void openSimulation(scenario);
  }

  signal.addEventListener(
    'abort',
    () => {
      clearDeliveries();
      controller?.abort();
      planner?.stop();
      ordinary?.planner?.stop();
      linkage.reset();
    },
    { once: true }
  );
  return {
    turns: () => state.turns,
    busy: () => preparingTurn || !!pending,
    linkage,
    async suspend(token) {
      player?.pause();
      await session.settled(
        () => preparingTurn || pending || archiving || planner?.busy || loading || player?.busy(),
        token
      );
      clearDeliveries();
      linkage.reset();
    },
    resume() {
      if (!ordinary) state.turns.forEach(scheduleDelivery);
      linkage.rails.drawSoon();
    },
  };
}
