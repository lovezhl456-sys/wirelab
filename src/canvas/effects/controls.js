import { $, closestControl } from '../../shared/dom.js';
import { snapshot, levelsOf } from '../../workflow/graph.js';
import { size } from '../geometry.js';

const games = {
  relay: [
    '信号接力',
    '点一个节点，让光包沿下游分岔、汇合。',
    'teal',
    'M5 21h14l12-13h19m-31 13 12 13h19',
    '6,21 32,8 50,8 32,34 50,34',
  ],
  sling: [
    '节点弹弓',
    '把节点向后拉，松手把光弹射向另一节点。',
    'amber',
    'M6 11 24 24 7 35m17-11 10-3m5-1 4-1m4-1 3-1',
    '6,11 7,35 24,24 51,17',
  ],
  gravity: [
    '引力井',
    '按住画布并移动，让节点和软线被吸过来。',
    'violet',
    'M7 18c4-14 29-18 43-5M50 27c-4 13-32 18-42 4M39 19c2 7-16 13-20 6s14-13 19-8',
    '7,18 49,27 29,21',
  ],
  radar: [
    '回声雷达',
    '点任意位置发出扫描波，看它依次点亮节点。',
    'blue',
    'M8 34a8 8 0 0 1 8-8m-8-2a15 15 0 0 1 15 10M8 16a23 23 0 0 1 23 18M8 8a31 31 0 0 1 31 26M8 34 40 9',
    '8,34 24,21 40,9',
  ],
  ink: [
    '霓虹画笔',
    '在空白处画一笔，彩色笔迹会慢慢化成星点。',
    'violet',
    'M4 29c6-24 16-24 14-6s7 17 13 1 10-18 18-9',
    '5,28 32,21 49,15',
  ],
  notes: [
    '节点音阶',
    '从一个节点滑到另一个，弹奏它们各自的音。',
    'teal',
    'M5 23h6l3-14 5 27 5-19 5 9 5-21 4 26 5-10h7',
    '5,23 49,21',
  ],
};
function buildCards() {
  for (const [id, [name, help, tone, path, dots]] of Object.entries(games)) {
    const button = document.createElement('button');
    button.dataset.game = id;
    button.style.setProperty('--game-tone', 'var(--' + tone + ')');
    const points = dots
      .split(' ')
      .map(point => {
        const [cx, cy] = point.split(',');
        return '<circle cx="' + cx + '" cy="' + cy + '" r="2.3"/>';
      })
      .join('');
    button.innerHTML =
      '<svg viewBox="0 0 56 42" aria-hidden="true"><path d="' +
      path +
      '"/>' +
      points +
      '</svg><span><strong>' +
      name +
      '</strong><small>' +
      help +
      '</small></span>';
    $('play-cards').append(button);
  }
}
function arrange(board, kind) {
  if (board.busy || !board.graph?.nodes.length) return;
  board.setTool('select');
  const before = snapshot(board.graph),
    next = structuredClone(before),
    { w, h } = size(board.mobile);
  const rank = levelsOf(
    next.nodes.map(n => n.id),
    next.edges
  );
  const layers = new Map();
  for (const n of next.nodes) {
    const level = rank.get(n.id) || 0;
    if (!layers.has(level)) layers.set(level, []);
    layers.get(level).push(n);
  }
  const sorted = [...layers].sort(([a], [b]) => a - b);
  if (kind === 'orbit') {
    const order = sorted.flatMap(([, nodes]) => nodes);
    const radius = Math.max(1.25 * h, (w + 30) / (2 * Math.sin(Math.PI / Math.max(2, order.length))));
    order.forEach((n, i) => {
      const angle = (i / order.length) * 2 * Math.PI - Math.PI / 2;
      n.x = radius * Math.cos(angle) * (board.mobile ? 1 : 1.18);
      n.y = radius * Math.sin(angle);
    });
  } else {
    for (const [level, nodes] of sorted)
      nodes.forEach((n, i) => {
        const lane = i - (nodes.length - 1) / 2;
        n.x = board.mobile ? lane * (w + 36) : level * (w + 102);
        n.y = board.mobile ? level * (h + 63) : lane * (h + 55);
      });
  }
  // 排布时转向点随两端同比例移动，撤销能还原整条路径。
  const moves = new Map(
    next.nodes.map((n, i) => [n.id, { x: n.x - before.nodes[i].x, y: n.y - before.nodes[i].y }])
  );
  for (const e of next.edges)
    (e.points || []).forEach((p, i, all) => {
      const t = (i + 1) / (all.length + 1),
        a = moves.get(e.from),
        b = moves.get(e.to);
      p.x += a.x * (1 - t) + b.x * t;
      p.y += a.y * (1 - t) + b.y * t;
    });
  return board.install(
    next,
    (kind === 'orbit' ? '环形' : '分层') + '排布已应用，可撤销',
    before,
    true,
    before
  );
}
export function setupPlay(board) {
  buildCards();
  const dialog = $('play-dialog'),
    strip = $('play-strip'),
    sound = $('play-sound');
  const sync = () => {
    const current = games[board.playground.mode];
    strip.hidden = !current;
    $('open-play').classList.toggle('in-play', !!current);
    if (current) {
      $('play-title').textContent = current[0];
      $('play-instruction').textContent = current[1];
      strip.style.setProperty('--game-tone', 'var(--' + current[2] + ')');
    }
    for (const card of $('play-cards').querySelectorAll('button'))
      card.setAttribute('aria-pressed', String(card.dataset.game === board.playground.mode));
    sound.hidden = board.playground.mode !== 'notes';
    sound.textContent = board.playground.sound ? '声音开' : '声音关';
    sound.setAttribute('aria-pressed', String(board.playground.sound));
  };
  board.playground.onChange = sync;
  function enter(id) {
    if (!games[id] || !board.graph) return;
    board.setTool('play');
    board.edit.clear();
    board.playground.mode = id;
    board.canvas.dataset.game = id;
    sync();
    board.notify(games[id][1]);
    board.canvas.focus({ preventScroll: true });
  }
  function gallery(workflow, open = false) {
    const cards = $('studio-cards');
    cards.hidden = !workflow;
    if (workflow && !board.studio) {
      cards.textContent = '正在加载工作流工具…';
      board.prepareWorkflow().catch(() => {
        if (board.session.signal.aborted) return;
        const retry = document.createElement('button');
        retry.textContent = '工具加载失败，点击重试';
        retry.onclick = () => gallery(true);
        cards.replaceChildren(retry);
      });
    }
    $('games-panel').hidden = workflow;
    for (const [id, selected] of [
      ['studio-tab', workflow],
      ['games-tab', !workflow],
    ]) {
      $(id).setAttribute('aria-selected', selected);
      $(id).tabIndex = selected ? 0 : -1;
    }
    if (open) dialog.showModal();
    $(workflow ? 'studio-tab' : 'games-tab').focus();
    dialog.scrollTop = 0;
  }
  $('studio-launch').onclick = () => gallery(true, true);
  $('open-play').onclick = () => gallery(false, true);
  $('studio-tab').onclick = () => gallery(true);
  $('games-tab').onclick = () => gallery(false);
  const tabs = dialog.querySelector('[role=tablist]');
  if (tabs instanceof HTMLElement)
    tabs.onkeydown = e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      gallery(e.key === 'Home' || (e.key !== 'End' && e.target === $('games-tab')));
    };
  $('close-play').onclick = () => dialog.close();
  dialog.onclick = e => {
    const r = dialog.getBoundingClientRect();
    if (
      e.target === dialog &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    ) {
      dialog.close();
      return;
    }
    const card = closestControl(e.target, 'button[data-game],button[data-layout]');
    if (!card || !dialog.contains(card)) return;
    dialog.close();
    board.studio?.close();
    board.refund?.route.history.close();
    if (card.dataset.game) enter(card.dataset.game);
    else arrange(board, card.dataset.layout);
  };
  $('leave-play').onclick = () => {
    board.setTool('select');
    board.notify('可继续编辑画布');
    board.canvas.focus({ preventScroll: true });
  };
  sound.onclick = () => {
    board.playground.sound = !board.playground.sound;
    board.playground.muteChanged();
    sync();
  };
  sync();
  const id = new URLSearchParams(location.search).get('play');
  if (id === 'menu') gallery(false, true);
  else if (games[id]) enter(id);
}
