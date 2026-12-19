import { course, click, gesture, node, q, visible, textOf } from './steps.js';

const gallery = (id = 'open') =>
  click(
    id,
    '#open-play',
    '打开画布特效',
    '点画布右上角的「画布特效」，找到本课的玩法。',
    () => visible('#play-dialog[open] #games-panel'),
    { opens: true }
  );
/** @type {Array<[string,string,string,string,string,string,string,string,(board:import('../../canvas/board.js').Board)=>boolean]>} */
const games = [
  [
    'relay',
    '信号接力',
    'diagram',
    '从一条消息出发，看信号怎样分岔与汇合。',
    '从「客户消息」出发，观察两路信号传到回复节点。',
    '点消息节点',
    node('message'),
    'point',
    b => !!b.playground.wave?.seen.has('message') || textOf('#status').includes('接力结束'),
  ],
  [
    'sling',
    '节点弹弓',
    'pointer',
    '拖出瞄准线，松手弹出一个光点。',
    '按住意图识别往左下方拉，再松开。光点沿相反方向飞出。',
    '拉开弹弓',
    node('intent'),
    'sling',
    () => !!q('#play-world .game-bolt'),
  ],
  [
    'gravity',
    '引力井',
    'orbit',
    '用指针吸引卡片，松手后观察它们归位。',
    '按住画布沿虚线移动一段距离再松开，吸力不会改变实际布局。',
    '拖动引力井',
    '#canvas',
    'gravity',
    b => b.playground.lastGesture?.moved,
  ],
  [
    'radar',
    '回声雷达',
    'wave',
    '发出扩散波，让节点随距离逐个点亮。',
    '在高亮圆圈附近轻点一下，不需要拖动。',
    '发出扫描波',
    '#canvas',
    'point',
    () => !!q('#play-world .game-radar'),
  ],
  [
    'ink',
    '霓虹画笔',
    'spark',
    '在画布上留下一段会消散的光迹。',
    '按住画布，从 ① 画到 ②。松手后光迹会变成星点。',
    '画一笔',
    '#canvas',
    'ink',
    b => b.playground.lastGesture?.moved && !!q('#play-world .game-ink'),
  ],
  [
    'notes',
    '节点音阶',
    'layers',
    '把相连的卡片当作琴键，滑过两个不同的节点。',
    '从客户消息划向意图识别，经过两个节点即可。默认静音，可点「声音关」开启本课声音。',
    '滑过节点',
    node('message'),
    'notes',
    b => b.playground.lastGesture?.notes > 1,
  ],
];
export const gamesCourses = Object.fromEntries(
  games.map(([mode, title, icon, intro, help, action, target, kind, result]) => [
    'play-' + mode,
    course(
      'games',
      'play',
      title,
      icon,
      intro,
      '已体验「' + title + '」。可以继续在画布上玩，或从下方打开下一课。',
      [
        gallery(),
        click(
          'choose',
          '[data-game=' + mode + ']',
          '选择' + title,
          '点击「' + title + '」卡片，返回画布体验。',
          ({ board }) => board.playground.mode === mode && !q('#play-dialog').open
        ),
        gesture(
          'play',
          target,
          action,
          help,
          { kind },
          ({ board }) => board.playground.mode === mode && result(board)
        ),
      ],
      {
        result: '#canvas',
        prepare: ({ board }) => {
          if (mode === 'notes') board.playground.sound = false;
        },
      }
    ),
  ])
);
gamesCourses.layout = course(
  'games',
  'play',
  '分层与环形排布',
  'layers',
  '用相同的节点和连线比较两种布局。',
  '环形排布适合扫视整体，分层排布方便沿数据方向阅读。两次整理都保留了原有连线。',
  [
    gallery(),
    click(
      'orbit',
      '[data-layout=orbit]',
      '环形排布',
      '点「环形排布」，观察卡片绕中心排列。',
      ({ board: b }) => b.back.length === 1 && textOf('#status').includes('环形'),
      { hold: 520 }
    ),
    gallery('again'),
    click(
      'flow',
      '[data-layout=flow]',
      '分层排布',
      '再点「分层排布」，沿上游到下游读一遍。',
      ({ board: b }) =>
        b.back.length === 2 && b.graph.edges.length === 5 && textOf('#status').includes('分层'),
      { hold: 520 }
    ),
  ],
  { result: '#canvas' }
);
