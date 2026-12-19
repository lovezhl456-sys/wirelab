import { DialogueLinkage } from './linkage.js';
import { renderMessages } from './messages.js';
import { renderLinkageDetail } from './link-details.js';
import { renderTracePanel } from './trace.js';
import { el as element } from '../../shared/dom.js';

// 界面只保存当前查看的轮次、页签和分页位置。每次绘制读取活动会话，避免使用已被切换的旧快照。
export function createConversationView({
  $,
  signal,
  practice,
  read,
  sendExample,
  completeDelivery,
  showDetail,
  onInspect,
}) {
  let view = 'linkage';
  const visibleTurns = () => read().turns;
  const currentRound = () => visibleTurns().at(-1)?.round || 0;
  let selected = read().state.turns.at(-1)?.round;
  let linkageRound = null,
    traceFocus;
  const linkage = new DialogueLinkage(
    $('lab-linkage'),
    node => {
      if (linkageRound !== null || node === 'executor') {
        traceFocus = null;
        selected = linkageRound ?? visibleTurns().at(-1)?.round;
        view = 'trace';
      } else view = node === 'planner' ? 'strategy' : 'memory';
      renderTrace();
      $('lab-trace-body').scrollTop = 0;
      if (linkageRound !== null && node !== 'executor') {
        const read = $('lab-trace-body').querySelector('[data-stage="read"]');
        if (read) {
          read.open = true;
          read.scrollIntoView({ block: 'nearest' });
        }
      }
      $('lab-view')
        .querySelector('[data-view="' + view + '"]')
        .focus({ preventScroll: true });
    },
    edge =>
      renderLinkageDetail(edge, {
        $,
        turns: visibleTurns(),
        planLog: read().state.planLog,
        linkageRound,
        selectRound,
      }),
    signal
  );
  let chatEnd;
  function highlight(round) {
    const { state } = read();
    if (
      round &&
      state.turns.some(t => t.round === round) &&
      !$('lab-turns').querySelector('[data-round="' + round + '"]')
    ) {
      chatEnd = state.turns.findIndex(t => t.round === round) + 1;
      renderChat();
    }
    for (const el of $('lab-turns').children) {
      const match = el.dataset.round === String(round);
      el.classList.toggle('is-origin', match);
      if (match) {
        const box = $('lab-turns');
        box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 14;
      }
    }
  }
  function selectRound(round, focus) {
    onInspect();
    highlight(null);
    traceFocus = focus;
    selected = round;
    view = 'trace';
    renderTrace();
    $('lab-trace-body').scrollTop = 0;
    if (matchMedia('(max-width:760px)').matches) $('lab-trace-pane').scrollIntoView({ block: 'start' });
  }

  function renderChat() {
    const { state, pending, turns, ordinary, entry } = read();
    renderMessages(
      $('lab-turns'),
      {
        state,
        pending,
        practice,
        simulation: !!ordinary,
        turns,
        endIndex: chatEnd,
        entry,
      },
      {
        sendExample,
        selectRound,
        completeDelivery,
        showDetail,
        showPage: next => {
          chatEnd = next;
          renderChat();
        },
      }
    );
  }

  function renderTrace() {
    renderTracePanel(
      { $, linkage, selectRound, highlight, renderStrip },
      { ...read(), view, traceFocus, linkageRound, selected }
    );
  }
  $('lab-round').onchange = e => {
    const round = e.target.value ? Number(e.target.value) : null;
    traceFocus = null;
    highlight(null);
    $('lab-trace-body').scrollTop = 0;
    if (view === 'linkage') linkageRound = round;
    else selected = round;
    renderTrace();
  };
  $('lab-view').onclick = e => {
    const button = e.target.closest('button[data-view]');
    if (button) {
      if (button.dataset.view === 'trace' && view === 'linkage') selected = linkageRound ?? currentRound();
      traceFocus = null;
      highlight(null);
      view = button.dataset.view;
      renderTrace();
      $('lab-trace-body').scrollTop = 0;
    }
  };
  function stripTurn() {
    const { state } = read();
    return state.turns.find(t => t.round === Number($('turn-strip').dataset.round)) || state.turns.at(-1);
  }
  function renderStrip(round) {
    const bar = $('turn-strip'),
      list = $('turn-numbers'),
      turns = read().state.turns;
    bar.hidden = !turns.length;
    if (!turns.length) {
      list.replaceChildren();
      delete list.dataset.key;
      return;
    }
    const i = turns.findIndex(t => t.round === round),
      pos = i < 0 ? turns.length - 1 : i;
    bar.dataset.round = turns[pos].round;
    const start = Math.max(0, Math.min(turns.length - 5, pos - 2));
    const key = [turns.length, pos, turns[0].round].join('.');
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    list.replaceChildren();
    const add = (label, index) => {
      const t = turns[index],
        b = element('button', label);
      b.setAttribute('aria-label', '查看第 ' + t.round + ' 轮');
      b.title = t.input;
      b.setAttribute('aria-pressed', String(index === pos));
      b.onclick = () => {
        linkageRound = t.round;
        selectRound(t.round);
        highlight(t.round);
      };
      list.append(b);
    };
    if (start > 0) add('‹', start - 1);
    for (let j = start; j < Math.min(start + 5, turns.length); j++) add(String(turns[j].round), j);
    if (start + 5 < turns.length) add('›', start + 5);
  }

  return {
    linkage,
    renderChat,
    renderTrace,
    selectRound,
    stripTurn,
    get inspectingTrace() {
      return view === 'trace';
    },
    capture() {
      return { view, selected, traceFocus, linkageRound, chatEnd };
    },
    restore(position) {
      ({ view, selected, traceFocus, linkageRound, chatEnd } = position);
    },
    reset() {
      linkage.reset();
      linkage.closeDetails(false);
      chatEnd = undefined;
      traceFocus = null;
      selected = undefined;
      linkageRound = null;
      view = 'linkage';
      delete $('lab-round').dataset.key;
      delete $('turn-numbers').dataset.key;
      $('lab-trace-body').replaceChildren();
    },
    beginTurn(round) {
      chatEnd = undefined;
      traceFocus = null;
      selected = round;
    },
    pruneHistory() {
      if (linkageRound !== null && !read().state.turns.some(turn => turn.round === linkageRound))
        linkageRound = null;
    },
    showSimulation(round, progress) {
      selected = round || undefined;
      if (progress) linkageRound = null;
    },
  };
}
