export const $ = id => document.getElementById(id);
export function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
export function dataTable(headers){
  const table=el('table',null,'studio-table'),row=table.createTHead().insertRow();
  for(const name of headers){const th=el('th',name);th.scope='col';row.append(th);}
  table.createTBody();return table;
}
// 动态工具没有固定 DOM id。锚点由业务控件声明，修改按钮文字时无需同步修改教程。
export function toolControl(id,element){
  element.dataset.tourId='studio.'+id;
  return element;
}
export function action(text, fn, attrs = {}) {
  const n = el('button', text);
  n.type = 'button';
  Object.assign(n, attrs);
  n.addEventListener('click', async () => {
    try {
      await fn(n);
    } catch (e) {
      message(e.message);
    }
  });
  return n;
}
export function message(text) {
  $('studio-status').textContent = text;
}
export function select(label, options, value, onChange) {
  const n = el('select');
  n.setAttribute('aria-label', label);
  for (const [key, text] of options) n.add(new Option(text, key));
  if (value != null) n.value = value;
  n.onchange = async () => {try{await onChange(n.value);}catch(e){message(e.message);}};
  return n;
}
export function slider(label, min, max, value, fn) {
  const n = el('input');
  Object.assign(n, {type: 'range', min, max, value});
  n.setAttribute('aria-label', label);
  n.oninput = () => fn(Number(n.value));
  return n;
}
export function saved(board, key, fallback, valid=()=>true) {
  try {
    const value=JSON.parse(board.session.local().getItem('wirelab.studio.'+key));
    return Array.isArray(value)?value.filter(valid):fallback;
  } catch {
    return fallback;
  }
}
export function save(board, key, data) {
  try {
    board.session.local().setItem('wirelab.studio.' + key, JSON.stringify(data));
  } catch {
    message('浏览器空间不足，本次修改只保留在当前页面');
  }
}
export const features = [
  ['route', '智能绕线', '拖过卡片，比较软线、直角和地铁线。', '画布编辑', 'clientIO/joint'],
  ['lens', '连线透镜', '扫过端口，局部放大或查看路线标签。', '画布编辑', 'antvis/G6'],
  ['knob', '阈值旋钮', '转动金额阈值，预览退款出口。', '画布编辑', 'jagenjo/litegraph.js'],
  ['group', '封装子图', '框选步骤，封装并复用到画布。', '画布编辑', 'newcat/baklavajs'],
  ['marks', '视图书签', '记住位置、缩放和子流程。', '画布导航', 'google-ai-edge/model-explorer'],
  ['fly', '镜头飞行', '平滑飞到下一步或选定节点。', '画布导航', 'vasturiano/3d-force-graph'],
  ['tokens', '并行令牌', '看请求分流、到达与汇合。', '运行调试', 'bpmn-io/bpmn-js-token-simulation'],
  ['stream', '节点内输出', '回放回执，拨动循环轮次。', '运行调试', 'Ironclad/rivet'],
  ['pins', '固定字段', '跨步骤追踪同一字段的值。', '运行调试', 'node-red/node-red'],
  ['rules', '命中规则', '并排查看两次请求命中了哪行。', '运行调试', 'gorules/jdm-editor'],
  ['matrix', '样本矩阵', '用同一句话比较两种阈值。', '历史分析', 'ianarawjo/ChainForge'],
  ['timeline', '并行时间轴', '拖动时间，查看同时在运行的步骤。', '历史分析', 'jaegertracing/jaeger-ui'],
  ['sankey', '退款流量图', '按经过人数查看分支，点击筛选记录。', '历史分析', 'd3/d3-sankey']
];
