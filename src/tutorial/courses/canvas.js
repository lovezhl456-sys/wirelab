import { connected } from './basics.js';
import { click, fill, gesture, course, node, edge, touchEdge } from './steps.js';

const has = (b, from, to) => b.graph.edges.some(e => e.from === from && e.to === to);
const tool = (mode, label, help) =>
  click('mode-' + mode, '[data-mode=' + mode + ']', label, help, ({ board }) => board.options.mode === mode);
const restore = (id, help, test) => click(id, '#undo', '撤销', help, ({ board }) => test(board));
const drag = (id, label, help, kind = 'drag') =>
  gesture(
    'drag-' + id,
    node(id),
    label,
    help,
    { kind },
    ({ board, data }) => {
      const p = board.graph.byId.get(id);
      return !!p && Math.hypot(p.x - data.x, p.y - data.y) * board.view.k > 8;
    },
    {
      prepare: ({ board, data }) => {
        const p = board.graph.byId.get(id);
        data.x = p.x;
        data.y = p.y;
      },
    }
  );
const setFx = (key, label, help) =>
  click('fx-' + key, '[data-fx=' + key + ']', label, help, ({ board }) => board.options.fx === key);
const selectLine = (from, to, label) =>
  touchEdge(
    from,
    to,
    label,
    '点发光圆圈里的线段。上方会出现这条线的编辑工具。',
    ({ board }) => board.edit.edge?.from === from && board.edit.edge?.to === to
  );
const retryEdit = async ({ board, backDepth }) => {
  if (board.back.length > backDepth) await board.undo();
  board.fit();
};

export const canvasCourses = {
  canvas: course(
    'basics',
    'draw',
    '移动节点，找回全图',
    'hand',
    '拖动、缩放和平移，最后让整张图回到视野。',
    '拖节点会改变工作流布局。缩放、平移和适应画布只改变你看到的范围。',
    [
      drag('intent', '拖动意图识别', '按住「意图识别」卡片并拖动一小段，松手观察两侧连线。'),
      click(
        'zoom',
        '#zoom-in',
        '放大画布',
        '点右下角的加号，放大到能看清端口。',
        ({ board, data }) => board.view.k > data.scale,
        {
          prepare: ({ board, data }) => {
            data.scale = board.view.k;
          },
        }
      ),
      click(
        'pan',
        '#tool-pan',
        '切换平移',
        '点小手图标。现在按住画布可以挪动视野。',
        ({ board }) => board.tool === 'pan'
      ),
      gesture(
        'move-view',
        '#canvas',
        '平移视野',
        '沿虚线从 ① 拖到 ②，看看节点间的相对位置有没有变。',
        { kind: 'pan' },
        ({ board, data }) => Math.hypot(board.view.x - data.x, board.view.y - data.y) > 6,
        {
          prepare: ({ board, data }) => {
            data.x = board.view.x;
            data.y = board.view.y;
          },
        }
      ),
      click(
        'fit',
        '#fit',
        '适应画布',
        '点右下角的四角图标，重新看见完整工作流。',
        ({ board }) => board.fitted === board.view
      ),
    ]
  ),
  edit: course(
    'basics',
    'draw',
    '添加、删除与撤销',
    'plus',
    '从节点菜单加一张卡片，试试删除和恢复。',
    '删除节点也会删除它的连线。撤销会恢复这次变更，重做可以再次应用它。',
    [
      fill('pick', '#add-type', '选择条件分支', '在「新节点」里选「条件分支」。', 'condition'),
      click(
        'add',
        '#add',
        '添加节点',
        '点「添加游离节点」。新节点会自动选中，还没有接线。',
        ({ board }) => board.graph.nodes.length === 7 && board.edit.node?.type === 'condition'
      ),
      click(
        'delete',
        '[data-action=delete]',
        '删除节点',
        '点编辑栏的「删除节点」，保留原来的 6 个节点。',
        ({ board }) => board.graph.nodes.length === 6 && !board.graph.nodes.some(n => n.type === 'condition')
      ),
      restore('undo', '点撤销，让刚刚添加的条件节点回来。', b =>
        b.graph.nodes.some(n => n.type === 'condition')
      ),
      click(
        'redo',
        '#redo',
        '重做删除',
        '点反向箭头重做删除。确认图里只剩原有节点。',
        ({ board }) => board.graph.nodes.length === 6 && !board.forward.length
      ),
    ]
  ),
  multi: course(
    'basics',
    'draw',
    '框选并批量编辑',
    'pointer',
    '一次选中多张卡片，观察连线如何跟随删除和恢复。',
    '框选范围内的节点与连线会一起选中。一次撤销可找回整批节点及其连接。',
    [
      click(
        'multi',
        '#tool-multi',
        '进入框选',
        '选虚线方框工具，开启多选。',
        ({ board }) => board.tool === 'multi'
      ),
      gesture(
        'box',
        '#canvas',
        '框选两个节点',
        '从 ① 向 ② 拖动，框住「客户消息」和「意图识别」。',
        { kind: 'box', ids: ['message', 'intent'] },
        ({ board: b }) => b.edit.multiNodes.has('message') && b.edit.multiNodes.has('intent')
      ),
      click(
        'remove',
        '[data-action=delete]',
        '删除选中项',
        '点「删除」清掉所选节点和与它们相连的线。',
        ({ board: b }) => !b.graph.byId.has('message') && !b.graph.byId.has('intent')
      ),
      restore(
        'undo',
        '点撤销，确认 6 个节点和 5 条连线全部恢复。',
        b => b.graph.nodes.length === 6 && b.graph.edges.length === 5
      ),
    ]
  ),
  insert: course(
    'cables',
    'draw',
    '让软线回弹，再插入节点',
    'splice',
    '拉动软线，把「追问订单号」插到已有连线中间。',
    '原来的一条连接被分成两条，追问步骤位于客户消息和意图识别之间。',
    [
      tool('spring', '启用软线', '点「软线回弹」，先体验一下有弹性的连线。'),
      drag('intent', '拉动软线', '把「意图识别」拖远一点再松手，看连线随节点摆动。', 'spring'),
      restore('reset-position', '撤销刚才的移动，方便找到第一条线。', b => !b.back.length),
      tool('insert', '拖入插节点', '切换到「拖入插节点」。接下来要拖的是没有连线的游离卡片。'),
      gesture(
        'drop',
        node('ask'),
        '插入追问',
        '将「追问订单号」的中心拖到「客户消息」和「意图识别」之间的 ②，线分成两段时松手。',
        { kind: 'insert', to: edge('message', 'intent') },
        ({ board: b }) => has(b, 'message', 'ask') && has(b, 'ask', 'intent') && !has(b, 'message', 'intent'),
        { recover: retryEdit, retry: '已还原。请把卡片中心对准第一个节点输出的线段，等出现两段预览再松手。' }
      ),
    ]
  ),
  rewire: course(
    'cables',
    'draw',
    '改接与剪断连线',
    'scissors',
    '保留起点，换一个终点，再用剪刀切断一条线。',
    '改接只改变一端，剪刀会删除划过的线。用撤销可以恢复全部连接。',
    [
      selectLine('intent', 'order', '选中订单连线'),
      click(
        'arm',
        '[data-action=target]',
        '改终点',
        '点「改终点」，保留「意图识别」这个起点。',
        ({ board }) => board.replug?.side === 'to'
      ),
      gesture(
        'plug',
        '.node[data-id=ask] .port[data-dir=in]',
        '接到追问',
        '点「追问订单号」的空心输入端口，原来去订单查询的线会接到这里。',
        { kind: 'point' },
        ({ board: b }) => has(b, 'intent', 'ask') && !has(b, 'intent', 'order')
      ),
      click(
        'cut',
        '#tool-cut',
        '启用剪刀',
        '点工具栏的剪刀。划过连线就能剪断。',
        ({ board }) => board.tool === 'cut'
      ),
      gesture(
        'slice',
        '#canvas',
        '划线剪断',
        '从 ① 划向 ②，穿过客户消息的输出线，线变红后松手。',
        { kind: 'cut', to: edge('message', 'intent') },
        ({ board: b }) =>
          b.graph.edges.length === 4 && !has(b, 'message', 'intent') && has(b, 'intent', 'ask'),
        { recover: retryEdit, retry: '只剪标出的这一条。请沿 ① 到 ② 穿过客户消息的输出线，或点下一步。' }
      ),
      restore(
        'undo',
        '点撤销，把刚才剪掉的线接回来。改接的终点会保留。',
        b => has(b, 'message', 'intent') && has(b, 'intent', 'ask')
      ),
    ]
  ),
  particles: course(
    'effects',
    'effects',
    '从原线到彗尾',
    'spark',
    '依次切换原线、星尘、晶体粒子和彗尾，改变流速。',
    '已用同一张图比较四种外观。流动速度只改变动画，不改变工作流运行速度。',
    [
      setFx('off', '切回原线', '先关掉常态粒子，观察线条本身。'),
      setFx('particles', '开启星尘', '点「星尘」，看看细碎的粒子如何沿连线散开。'),
      setFx('crystal', '换晶体粒子', '点「晶体粒子」，比较颗粒的大小和亮度。'),
      setFx('comet', '换成彗尾', '点「彗尾」，找出亮点后方渐隐的尾迹。'),
      fill(
        'speed',
        '#fx-speed',
        '加快流速',
        '拖动流动速度滑杆，调到 1.5× 或更高。',
        '1.5',
        ({ board }) => board.options.speed >= 1.5
      ),
    ]
  ),
  electric: course(
    'effects',
    'effects',
    '彗尾叠加电弧',
    'wave',
    '调电流、分叉和握手，点击或拖动触发放电。',
    '彗尾维持日常流动。点击连线触发单次放电，拖动节点会持续放电。端口靠近时会握手。',
    [
      setFx('comet', '选用彗尾', '选择「彗尾」，保留平时沿线流动的亮点。'),
      click(
        'arc',
        '#arc-enabled',
        '叠加电弧',
        '勾选「叠加交互电弧」，展开强度与分叉设置。',
        ({ board }) => board.options.arcEnabled,
        { area: '.arc-heading' }
      ),
      fill(
        'current',
        '#arc-strength',
        '调高电流',
        '将电流强度调到 150% 或更高，注意示例线的放电。',
        '150',
        ({ board }) => board.options.arcStrength >= 1.5
      ),
      fill(
        'branches',
        '#arc-branches',
        '增加分叉',
        '主分叉调到 6 条或更多，比较电弧密度。',
        '6',
        ({ board }) => board.options.arcBranches >= 6
      ),
      click(
        'hands',
        '#handshake',
        '开启握手',
        '勾选「端口握手」。拉线靠近兼容端口时会有合拢反馈。',
        ({ board }) => board.options.handshake,
        { area: 'label:has(#handshake)' }
      ),
      selectLine('message', 'intent', '点击放电'),
      drag('intent', '拖动放电', '按住意图识别拖动一小段，看电弧如何跟随相连的线。'),
      {
        id: 'wire',
        test: ({ board }) => connected(board.graph),
        next: '体验握手',
        target: '.node[data-id=ask] .port[data-dir=out]',
        end: '.node[data-id=order] .port[data-dir=in]',
        title: '带着彗尾和电弧接线',
        help: '从 ① 拖到 ②，看到手套合拢后松开。触屏也可以依次点两个端口。',
      },
    ],
    {
      prepare: () => {
        const particles = document.querySelector('[data-fx=particles]');
        if (particles instanceof HTMLButtonElement) particles.click();
        for (const id of ['arc-enabled', 'handshake']) {
          const el = document.getElementById(id);
          if (el instanceof HTMLInputElement && el.checked) el.click();
        }
      },
    }
  ),
};
