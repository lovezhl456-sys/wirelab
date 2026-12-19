import { closestControl } from '../../shared/dom.js';
import { icon } from '../../shared/icons.js';

const modes = {
  spring: {
    name: '软线回弹',
    hint: '拖动意图识别，观察线缆回摆',
    help: '拖住「意图识别」快速移开再松手。切换软缆、弹簧和黏性，比较连接两端的回摆。',
  },
  snap: {
    name: '端口吸附',
    hint: '从输出圆点拉线，靠近输入圆点后松手',
    help: '从「追问订单号」的实心输出端口拉向「订单查询」的空心输入端口。出现吸附环后松手。触屏也可依次点两个端口。',
  },
  insert: {
    name: '拖入插节点',
    hint: '把虚线框的追问节点拖到已有连线上',
    help: '抓住虚线边框的「追问订单号」，把节点中心压在线上。看到两段预览后松手即可插入。',
  },
};
const extras = {
  trace: [
    '悬停追线',
    '悬停或点选节点，查看关联线路',
    '把指针依次移到不同节点，触屏可以点选。只有与该节点直接相连的路线会出现流动标记。',
  ],
  plus: [
    '线上加号',
    '悬停或点选连线，再点线中央的加号',
    '在线上停留，或先点选连线，再点中央加号。画布会在这里插入一个追问节点。',
  ],
  dash: [
    '流动虚线',
    '拖动节点，观察虚线随路径改变',
    '观察已有线路上的流向标记。拖动任何节点，标记会沿改变后的路径继续运动。',
  ],
  cut: [
    '划线剪断',
    '划过要剪断的连线，松手提交',
    '从画布空白处划过一条或多条线，变红的是将被剪断的连接。松手提交，撤销可还原。',
  ],
};

export function initialEffects() {
  return {
    fx: 'comet',
    arcEnabled: true,
    arcStrength: 1,
    arcBranches: 4,
    arcDrop: false,
    speed: 1,
    handshake: true,
    mode: 'spring',
    enabled: { spring: true, snap: true, insert: true },
    profile: 'rope',
    amount: 1,
    snapKind: 'port',
    radius: 44,
    nearRadius: 120,
    insertRadius: 32,
    play: false,
    extra: '',
  };
}

// 交互模式与特效共享同一个配置对象，画布在下一帧读取改动。
export function bindEffectSettings(board, $, setStatus) {
  const model = board.options;
  const { params } = board.session;
  function selectFx(button) {
    model.fx = button.dataset.fx;
    for (const b of $('fx-styles').children) b.setAttribute('aria-pressed', String(b === button));
    $('fx-speed').disabled = model.fx === 'off' && !model.arcEnabled;
    board.requestDraw();
  }
  $('fx-styles').addEventListener('click', event => {
    const button = closestControl(event.target, '[data-fx]');
    if (button) selectFx(button);
  });
  function setArcEnabled(enabled) {
    model.arcEnabled = enabled;
    $('arc-enabled').checked = enabled;
    $('arc-options').hidden = !enabled;
    $('fx-speed').disabled = model.fx === 'off' && !enabled;
    if (!enabled) board.effects.clearArcs();
    board.requestDraw();
  }
  $('arc-enabled').onchange = e => setArcEnabled(e.target.checked);
  for (const [id, key, scale, suffix] of /** @type {const} */ ([
    ['arc-strength', 'arcStrength', 0.01, '%'],
    ['arc-branches', 'arcBranches', 1, ' 条'],
  ])) {
    $(id).oninput = e => {
      const value = e.target.valueAsNumber;
      model[key] = value * scale;
      $(id + '-value').textContent = value + suffix;
      const edge =
        board.selectedEdge ||
        board.graph?.edges.find(e => e.from === board.selected || e.to === board.selected)?.id ||
        board.graph?.edges[0]?.id;
      board.effects.pulseEdge(edge);
      board.requestDraw();
    };
  }
  $('arc-drop').onchange = e => {
    model.arcDrop = e.target.checked;
  };
  $('fx-speed').oninput = e => {
    model.speed = e.target.valueAsNumber;
    $('fx-rate').textContent = model.speed + '×';
    board.requestDraw();
  };
  $('handshake').onchange = e => {
    model.handshake = e.target.checked;
    board.requestDraw();
  };
  function updatePlay() {
    $('flow').setAttribute('aria-label', model.play ? '停止流向' : '演示流向');
    $('flow').innerHTML =
      icon(model.play ? 'pause' : 'play') + '<span>' + (model.play ? '停止流向' : '演示流向') + '</span>';
    $('flow').setAttribute('aria-pressed', String(model.play));
    board.requestDraw();
  }
  function segments(title, items, current, key) {
    return (
      '<div class="field"><div class="field-label">' +
      title +
      '</div><div class="segments" role="group" aria-label="' +
      title +
      '">' +
      items
        .map(
          ([v, t]) =>
            '<button type="button" data-key="' +
            key +
            '" data-value="' +
            v +
            '" aria-pressed="' +
            (v === current) +
            '">' +
            t +
            '</button>'
        )
        .join('') +
      '</div></div>'
    );
  }
  function range(title, key, min, max, step, suffix) {
    return (
      '<label class="field"><span class="field-label"><span>' +
      title +
      '</span><output data-value-for="' +
      key +
      '">' +
      model[key] +
      suffix +
      '</output></span>' +
      '<input type="range" aria-label="' +
      title +
      '" data-setting="' +
      key +
      '" data-suffix="' +
      suffix +
      '" min="' +
      min +
      '" max="' +
      max +
      '" step="' +
      step +
      '" value="' +
      model[key] +
      '"></label>'
    );
  }
  function settings() {
    const m = model.mode;
    for (const btn of document.querySelectorAll('.modes [data-mode]'))
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-mode') === m));
    $('enabled').checked = model.enabled[m];
    $('enabled-label').textContent = model.enabled[m] ? '效果开' : '效果关';
    let html = '';
    if (m === 'spring') {
      html =
        segments(
          '线缆材质',
          [
            ['rope', '软缆'],
            ['whip', '弹簧'],
            ['gel', '黏性'],
          ],
          model.profile,
          'profile'
        ) + range('松弛程度', 'amount', 0.3, 2, 0.1, '×');
    } else if (m === 'snap') {
      html =
        segments(
          '吸附方式',
          [
            ['port', '拉线到端口'],
            ['node', '拖近节点'],
          ],
          model.snapKind,
          'snapKind'
        ) +
        (model.snapKind === 'port'
          ? range('捕捉半径', 'radius', 12, 88, 1, ' px')
          : range('端口间距', 'nearRadius', 40, 180, 1, ' px'));
    } else {
      html = range('插入捕捉距离', 'insertRadius', 10, 70, 1, ' px');
    }
    $('settings').innerHTML = html;
    const extra = extras[model.extra],
      near = m === 'snap' && model.snapKind === 'node';
    let hint = extra ? extra[1] : near ? '把游离节点拖近另一节点，松手生成连线' : modes[m].hint;
    let help = extra
      ? extra[2]
      : near
        ? '拖动游离的「追问订单号」，让它的输入或输出靠近另一节点。出现候选虚线后松手，连接会成为实线。'
        : modes[m].help;
    if (!model.enabled[m] && !extra) {
      hint = '基础手感 · 当前模式效果已关闭';
      help = '现在可以用相同手势尝试基础连线。打开「效果开关」即可恢复当前模式，已有节点和连接会保留。';
    }
    $('instruction').textContent = help;
    $('hint-text').textContent = hint;
    $('mode-indicator').textContent = extra ? extra[0] : modes[m].name;
    board.requestDraw();
  }
  function chooseMode(mode, extra = '') {
    if (mode === 'spring' && !extra) {
      model.routing = 'soft';
      if (board.studio?.mode === 'route') board.studio.render();
    }
    board.setTool('select');
    model.mode = mode;
    model.extra = extra;
    model.play = false;
    if (extra === 'cut') board.setTool('cut');
    board.adjusted();
    settings();
    updatePlay();
    setStatus('已切换到' + (extras[extra]?.[0] || modes[mode].name));
  }
  document.querySelector('.modes').addEventListener('click', e => {
    const b = closestControl(e.target, '[data-mode]');
    if (b) chooseMode(b.dataset.mode);
  });
  $('settings').addEventListener('click', e => {
    const b = closestControl(e.target, 'button[data-key]');
    if (!b) return;
    model[b.dataset.key] = b.dataset.value;
    board.adjusted();
    settings();
    setStatus('已更新' + (b.dataset.key === 'profile' ? '线缆材质' : '吸附方式'));
  });
  $('settings').addEventListener('input', e => {
    const el = e.target;
    if (!el.dataset.setting) return;
    model[el.dataset.setting] = el.valueAsNumber;
    $('settings').querySelector('[data-value-for="' + el.dataset.setting + '"]').textContent =
      el.value + el.dataset.suffix;
    board.requestDraw();
  });
  $('enabled').addEventListener('change', () => {
    model.enabled[model.mode] = $('enabled').checked;
    if (model.extra) {
      model.extra = '';
      board.setTool('select');
    }
    board.adjusted();
    settings();
    setStatus(model.enabled[model.mode] ? '已启用模式效果' : '已关闭效果，保留当前画布');
  });
  $('flow').addEventListener('click', () => {
    model.play = !model.play;
    updatePlay();
    setStatus(model.play ? '正在沿连线演示流向' : '已停止流向演示');
  });
  for (const t of ['select', 'multi', 'pan', 'cut'])
    $('tool-' + t).addEventListener('click', () => {
      if (t === 'cut') {
        model.extra = 'cut';
      } else if (model.extra === 'cut') {
        model.extra = '';
      }
      board.setTool(t);
      settings();
      setStatus(
        t === 'multi'
          ? '点选多个对象或拖框，完成后可批量删除'
          : t === 'pan'
            ? '拖动画布空白处平移'
            : t === 'cut'
              ? '划过连线，松手剪断'
              : '可拖动节点或从端口拉线'
      );
    });
  settings();
  updatePlay();
  const baseStyle = params.get('fx') === 'arc' ? 'off' : params.get('fx');
  const selectedStyle = [...$('fx-styles').children].find(button => button.dataset.fx === baseStyle);
  if (selectedStyle) selectFx(selectedStyle);
  if (params.get('fx') === 'arc') {
    model.arcDrop = true;
    $('arc-drop').checked = true;
  }
  if (params.get('arc') === '0') setArcEnabled(false);

  return function applyProject(id) {
    const mode = ['spring', 'snap', 'insert'].includes(id) ? id : id === 'plus' ? 'insert' : 'spring';
    model.enabled[mode] = true;
    if (id === 'snap') model.snapKind = 'node';
    chooseMode(mode, extras[id] ? id : '');
  };
}
