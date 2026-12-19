import '../../vendor/rete-2.0.5.min.js';
import { elementsIn } from '../shared/dom.js';
import { bindTheme } from '../shared/theme.js';
import { refundSamples } from '../workflow/refund/flow.js';
import { Board } from '../canvas/board.js';
import { icon } from '../shared/icons.js';
import { bindProjects } from './projects.js';
import { initialEffects, bindEffectSettings } from '../canvas/effects/settings.js';
import { NodeLab } from '../studio/node-lab.js';
import { SubflowWorkspace } from '../subflow/workspace.js';
import { CanvasDrafts } from '../canvas/drafts.js';
import { EdgeBreakpoints } from '../canvas/breakpoints.js';
import { example } from '../workflow/graph.js';
import { setupPlay } from '../canvas/effects/controls.js';

export async function mount(session) {
  const { course: practice, params, signal } = session;
  const root = document.body;
  const $ = elementsIn(root);
  const setStatus = message => {
    $('status').textContent = message;
  };
  const board = new Board(initialEffects(), setStatus, session);
  // 退款、历史与工作流工具共享运行状态。同一画布只初始化一套，练习拥有独立实例。
  let loadingWorkflow;
  board.prepareWorkflow = () => {
    if (board.studio) return Promise.resolve();
    return (loadingWorkflow ??= mountWorkflow().finally(() => {
      loadingWorkflow = null;
    }));
  };

  async function mountWorkflow() {
    const [{ RefundSession }, { WorkflowStudio }] = await Promise.all([
      import('../refund/session.js'),
      import('../studio/controller.js'),
    ]);
    signal.throwIfAborted();
    if (!root.isConnected || board.suspended) throw Error('请回到当前画布后重试。');
    board.refund ??= new RefundSession(board);
    board.studio = new WorkflowStudio(board);
  }

  function chromeIcons() {
    document.querySelectorAll('i[data-icon]').forEach(i => (i.innerHTML = icon(i.getAttribute('data-icon'))));
  }
  $('drop-create').onclick = () => board.connections.createAtDrop();
  $('drop-cancel').onclick = () => board.connections.dismissDrop();
  $('zoom-out').onclick = () => board.zoom(1 / 1.2);
  $('zoom-in').onclick = () => board.zoom(1.2);
  $('fit').onclick = () => board.fit();
  $('reset').onclick = () => board.lab?.reset();
  $('add').onclick = () => board.add($('add-type').value);
  $('undo').onclick = () => board.undo();
  $('redo').onclick = () => board.undo(true);
  window.addEventListener(
    'keydown',
    e => {
      if (!root.isConnected || e.defaultPrevented) return;
      if (
        document.querySelector('dialog[open],.workspace.history-open') ||
        (e.target instanceof Element && e.target.closest('input,select,textarea'))
      )
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        board.undo(e.shiftKey);
      }
      if (e.key === 'Escape' && !e.defaultPrevented) board.cancelGesture();
    },
    { signal }
  );
  chromeIcons();
  bindTheme($('theme'), session);
  const applyProject = bindEffectSettings(board, $, setStatus);
  bindProjects($, id => {
    applyProject(id);
    board.canvas.focus({ preventScroll: true });
  });
  signal.addEventListener(
    'abort',
    () => {
      board.refund?.stop('练习已结束');
      board.lab?.stop();
      board.studio?.close();
      board.refund?.route.history.replay.stop();
      board.playground.reset();
      board.playground.audio?.close?.();
    },
    { once: true }
  );
  try {
    await board.init();
    signal.throwIfAborted();
    await openInitialGraph();
  } catch (error) {
    if (practice) throw error;
    setStatus('画布未能加载：' + error.message);
    console.error(error);
  }
  let pausedClock, clockMode, replaying;
  return {
    board,
    refundSamples,
    async suspend(token) {
      await session.settled(
        () => loadingWorkflow || board.busy || board.autosave?.loading || board.studio?.exampleJob,
        token
      );
      board.autosave?.flush();
      // 退款工作流和单节点运行互斥。保留原先的断点与暂停状态，只恢复本次主动暂停的时钟。
      const history = board.refund?.route.history;
      pausedClock = board.refund?.clock || board.lab?.clock;
      clockMode = pausedClock?.mode;
      pausedClock?.pause();
      replaying = !!history?.replay.timer;
      if (replaying) history.replay.stop();
      board.studio?.canvas?.stopFly();
      board.suspended = true;
    },
    resume() {
      board.suspended = false;
      board.wake();
      board.requestDraw();
      if (pausedClock && !pausedClock.signal.aborted && clockMode !== 'paused') pausedClock.resume(clockMode);
      pausedClock = null;
      if (replaying) board.refund.route.history.replay.play();
    },
  };

  async function openInitialGraph() {
    board.lab = new NodeLab(board);
    board.subflows = new SubflowWorkspace(board);
    board.autosave = new CanvasDrafts(board);
    board.edgeBreaks = new EdgeBreakpoints(board);
    await board.lab.init();
    if (practice || params.get('flow') === 'refund' || params.has('fork') || params.has('studio'))
      await board.prepareWorkflow();
    const navigation = {
      boot: true,
      path: params.has('subflow') ? [params.get('subflow')] : undefined,
      fitOnly: params.has('studio') || params.get('history') === '1',
    };
    if (params.has('fork')) await board.refund.forks.load(params.get('fork'), navigation);
    else if (params.get('flow') === 'refund') await board.refund.load(navigation);
    else if ([...$('lab-type').options].some(o => o.value === params.get('node')))
      await board.lab.load(params.get('node'), navigation);
    else await board.autosave.open('canvas', () => example(board.mobile), '画布就绪', navigation);
    signal.throwIfAborted();
    setupPlay(board);
    const launch = $('load-refund');
    launch.disabled = false;
    launch.onclick = async () => {
      launch.disabled = true;
      try {
        await board.prepareWorkflow();
        signal.throwIfAborted();
        await board.refund.load();
      } catch {
        if (!signal.aborted) setStatus('退款流程加载失败，请再点一次「试玩完整退款流程」。');
      } finally {
        launch.disabled = false;
      }
    };
    if (params.has('studio')) {
      await board.studio.open(params.get('studio'));
      board.fit();
    }
    if (board.refund?.visible && params.get('history') === '1') await board.refund.route.history.open();
    else if (params.has('subflow')) {
      const id = params.get('subflow'),
        tab = params.get('subview');
      if (board.lab.parents.at(-1)?.id === id) {
        if (tab === 'preview' || tab === 'compare') await board.subflows.openPreview(tab === 'compare');
        else if (['runs', 'versions'].includes(tab)) board.subflows.openEditor(tab);
      } else board.notify('当前画布没有找到指定的子流程。');
    }
  }
}
