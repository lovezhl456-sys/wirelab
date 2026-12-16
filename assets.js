// 两张页面可以在同一文档内切换。所有入口按同一版本引用共享模块，避免生成两份会话。
{
  const release='16';
  const files=[
    'workspace dialogue guide-highlight guide-entry guide guide-runner',
    'guide-lessons guide-scenes guide-steps guide-canvas guide-nodes guide-refund guide-chat',
    'guide-tools guide-games guide-release guide-gestures app board control-types',
    'debug-clock edit-tools effects electric-arc geometry graph history-canvas',
    'history-flows icons node-examples node-lab node-runner play-ui playground',
    'projects refund-archive refund-flow refund-history refund-inspector refund-replay refund-route',
    'refund-session refund-steps smart-routing studio-analysis studio-canvas studio-ui workflow-studio',
    'subflow-versions subflow-activity subflow-lab-trace subflow-workspace subflow-panel canvas-drafts refund-forks',
    'edge-breakpoints dialogue-flow receipt-template release-preview release-dialog release-comparison release-results',
    'dialogue-scenes dialogue-service-scripts dialogue-service-samples dialogue-services dialogue-scene-view dialogue-inspector dialogue-checkpoint',
    'dialogue-model dialogue-planner dialogue-engine dialogue-trials dialogue-cases dialogue-ui dialogue-diff',
    'dialogue-audit dialogue-review dialogue-customer dialogue-simulation dialogue-sim-player dialogue-sim-view dialogue-studio',
    'dialogue-library dialogue-comparison dialogue-evaluation dialogue-linkage dialogue-matrix dialogue-rails',
  ].join(' ').split(' ');
  const imports={};
  for(const name of files){
    const file='./'+name+'.js';
    imports[file]=file+'?v='+release;
  }
  const map=document.createElement('script');
  map.type='importmap';map.textContent=JSON.stringify({imports});
  document.currentScript.after(map);
}
