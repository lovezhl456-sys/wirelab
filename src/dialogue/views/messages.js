import { welcomeScenes, routeBadge, effectView } from './scenarios.js';
import { icon } from '../../shared/icons.js';
import { el as element } from '../../shared/dom.js';

export function renderMessages(
  list,
  { state, pending, practice, simulation, turns, endIndex, entry },
  { sendExample, selectRound, completeDelivery, showDetail, showPage }
) {
  list.replaceChildren();
  if (!state.turns.length && !pending) {
    const welcome = element('div', null, 'lab-welcome');
    const mark = element('span', null, 'lab-welcome-icon');
    mark.innerHTML = icon('message');
    if (!simulation) welcomeScenes(welcome, entry || 'auto', sendExample);
    if (simulation) {
      welcome.replaceChildren(
        mark,
        element('strong', '独立客户实验'),
        element('p', state.sim.reason || '客户只根据听到的回复和自己的资料决定下一句。')
      );
    } else if (!practice) {
      const learn = element('button', '跟着教程练一次 ↗', 'lab-quiet');
      learn.type = 'button';
      learn.dataset.openGuide = '';
      learn.setAttribute('aria-haspopup', 'dialog');
      welcome.append(learn);
    }
    list.append(welcome);
    return;
  }
  const end = endIndex ?? turns.length,
    start = Math.max(0, end - 24);
  function page(label, next) {
    const b = element('button', label, 'lab-link-button');
    b.onclick = () => {
      showPage(next);
    };
    list.append(b);
  }
  if (start) page('↑ 查看更早的消息', start);
  else if (turns[0]?.round > 1) list.append(element('p', '更早的原话未保留', 'lab-muted'));
  for (const turn of turns.slice(start, end)) {
    const exchange = element('article', null, 'lab-exchange'),
      question = element('div', null, 'lab-message lab-user');
    exchange.dataset.round = turn.round;
    const sender = turn.customer ? (turn.customer.source === 'manual' ? '手动接管' : '模拟客户') : '客户';
    question.append(element('span', sender, 'lab-speaker'), element('p', turn.input));
    if (turn.customer && turn.reply) {
      const detail = element(
        'button',
        '第 ' + turn.round + ' 轮 · ' + turn.customer.reason + ' ↗',
        'sim-why'
      );
      detail.type = 'button';
      detail.onclick = () => showDetail(turn.round);
      question.append(detail);
    }
    const answer = element('div', null, 'lab-message lab-answer');
    answer.append(element('span', '客服', 'lab-speaker'), element('p', turn.reply || '正在处理…'));
    if (turn.reply) {
      if (turn.received?.route) answer.firstElementChild.append(routeBadge(turn.received.route));
      effectView(answer, turn, {
        send: sendExample,
        complete: simulation ? null : completeDelivery,
        automatic: !practice && entry === 'auto',
        allow: !simulation && !pending && turn === state.turns.at(-1),
      });
      const button = element('button', '查看第 ' + turn.round + ' 轮链路 ↗', 'lab-link-button');
      button.type = 'button';
      button.onclick = () => selectRound(turn.round);
      const workflow = turn.events.find(e => e.id === 'workflow')?.data;
      if (workflow?.caseId) answer.append(element('small', '申请 #' + workflow.caseId, 'case-label'));
      answer.append(button);
    }
    exchange.append(question, answer);
    list.append(exchange);
  }
  if (end < turns.length) page('↓ 回到最新消息', undefined);
  list.scrollTop = list.scrollHeight;
}
