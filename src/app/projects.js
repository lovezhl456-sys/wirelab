const projects = [
  {
    id: 'spring',
    name: 'ComfyUI-EnhancedLinksandNodes',
    desc: '复用上游软线、星尘、晶体、彗尾和握手绘制。用本地时钟及端口命中判定接入当前画布。',
    repo: 'AEmotionStudio/ComfyUI-EnhancedLinksandNodes',
    license: 'GPL-3.0-or-later',
    local: './vendor/AEMOTION-LICENSE.txt',
    demo: 'https://github.com/AEmotionStudio/ComfyUI-EnhancedLinksandNodes/releases/download/assets-v3/physics.webp',
    source:
      'https://github.com/AEmotionStudio/ComfyUI-EnhancedLinksandNodes/blob/3b61fb70f12b1db7b284834a79e14b4511ed80ea/src/links/physics.ts',
    action: '试软线',
  },
  {
    id: 'snap',
    name: 'React Flow / xyflow',
    desc: '直接使用 MIT 贝塞尔路径函数。吸附交互在共用画布重建，可比较拉端口与拖近节点。',
    repo: 'xyflow/xyflow',
    license: 'MIT',
    local: './vendor/XYFLOW-LICENSE.txt',
    demo: 'https://reactflow.dev/examples/nodes/proximity-connect',
    action: '试靠近连线',
  },
  {
    id: 'insert',
    name: 'Rete.js',
    desc: '节点与连接使用本地 Rete 2.0.5 NodeEditor。悬停判定和插入预览参照官方示例实现。',
    repo: 'retejs/rete',
    license: 'MIT',
    local: './vendor/RETE-LICENSE.txt',
    demo: 'https://retejs.org/examples/insert-node/',
    action: '试插节点',
  },
  {
    id: 'trace',
    name: 'ComfyUI-AnimatedLinks',
    desc: '手势复现。悬停或点选一个节点，仅高亮与它直接相连的流向。',
    repo: 'Bob-Bar-B-Que/ComfyUI-AnimatedLinks',
    license: 'MIT',
    demo: 'https://raw.githubusercontent.com/Bob-Bar-B-Que/ComfyUI-AnimatedLinks/1b535ddb2d3abdd698d9f0ef1c308092edd18e25/assets/Links.mp4',
    action: '试追线',
  },
  {
    id: 'plus',
    name: 'FlowGram.AI',
    desc: '手势复现。悬停或点选连线，点中间的加号插入追问节点。',
    repo: 'bytedance/flowgram.ai',
    license: 'MIT',
    demo: 'https://flowgram.ai/examples/free-layout/free-feature-overview.html',
    action: '试线上加号',
  },
  {
    id: 'dash',
    name: 'AntV X6',
    desc: '视觉复现。用沿路径移动的虚线显示方向，可继续拖动两端节点。',
    repo: 'antvis/X6',
    license: 'MIT',
    demo: 'https://x6.antv.antgroup.com/en/examples/animation/usage/edge/',
    action: '试流动边',
  },
  {
    id: 'cut',
    name: 'Nodify',
    desc: '手势复现。划过要剪的连线，红色预览后松手剪断。可撤销。',
    repo: 'miroiu/nodify',
    license: 'MIT',
    demo: 'https://miroiu.github.io/nodify/wiki/cuttingline-overview.html',
    action: '试剪线',
  },
];

export function bindProjects($, onSelect) {
  $('sources').onclick = () => $('project-dialog').showModal();
  $('close-projects').onclick = () => $('project-dialog').close();
  $('project-dialog').addEventListener('click', e => {
    const d = e.currentTarget,
      r = d.getBoundingClientRect();
    if (
      e.target === d &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    )
      d.close();
  });
  for (const p of projects) {
    const item = document.createElement('article');
    item.className = 'project';
    const title = document.createElement('h3');
    title.textContent = p.name;
    const desc = document.createElement('p');
    desc.textContent = p.desc;
    const links = document.createElement('div');
    for (const [label, url] of [
      ['GitHub', 'https://github.com/' + p.repo],
      ['原版演示', p.demo],
      [p.license, p.local],
      ['上游源码', p.source],
    ]) {
      if (!url) continue;
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = label;
      links.append(a);
    }
    const btn = document.createElement('button');
    btn.textContent = p.action;
    btn.dataset.project = p.id;
    btn.onclick = () => {
      $('project-dialog').close();
      onSelect(p.id);
    };
    item.append(title, desc, links, btn);
    $('project-list').append(item);
  }
}
