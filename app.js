import {refundSamples} from './refund-flow.js';
import {RefundSession} from './refund-session.js';
import {Board} from './board.js';
import {icon} from './icons.js';
import {projects} from './projects.js';
import {NodeLab} from './node-lab.js';
import {SubflowWorkspace} from './subflow-workspace.js';
import {CanvasDrafts} from './canvas-drafts.js';
import {EdgeBreakpoints} from './edge-breakpoints.js';
import {example} from './graph.js';
import {WorkflowStudio} from './workflow-studio.js';
import {setupPlay} from './play-ui.js';

export async function mount(session){
  const {course:practice,params,signal}=session;
  const root=document.body;
  const $=id=>root.querySelector('#'+id);
  const model={
    fx:'comet',arcEnabled:true,arcStrength:1,arcBranches:4,arcDrop:false,speed:1,handshake:true,mode:'spring',enabled:{spring:true,snap:true,insert:true},profile:'rope',amount:1,
    snapKind:'port',radius:44,nearRadius:120,insertRadius:32,play:false,extra:'',
  };
  const modes={
    spring:{name:'软线回弹',hint:'拖动意图识别，观察线缆回摆',help:'拖住「意图识别」快速移开再松手。切换软缆、弹簧和黏性，比较连接两端的回摆。'},
    snap:{name:'端口吸附',hint:'从输出圆点拉线，靠近输入圆点后松手',help:'从「追问订单号」的实心输出端口拉向「订单查询」的空心输入端口。出现吸附环后松手。触屏也可依次点两个端口。'},
    insert:{name:'拖入插节点',hint:'把虚线框的追问节点拖到已有连线上',help:'抓住虚线边框的「追问订单号」，把节点中心压在线上。看到两段预览后松手即可插入。'},
  };
  const extras={
    trace:['悬停追线','悬停或点选节点，查看关联线路','把指针依次移到不同节点，触屏可以点选。只有与该节点直接相连的路线会出现流动标记。'],
    plus:['线上加号','悬停或点选连线，再点线中央的加号','在线上停留，或先点选连线，再点中央加号。画布会在这里插入一个追问节点。'],
    dash:['流动虚线','拖动节点，观察虚线随路径改变','观察已有线路上的流向标记。拖动任何节点，标记会沿改变后的路径继续运动。'],
    cut:['划线剪断','划过要剪断的连线，松手提交','从画布空白处划过一条或多条线，变红的是将被剪断的连接。松手提交，撤销可还原。'],
  };
  function selectFx(button){
    model.fx=button.dataset.fx;
    for(const b of $('fx-styles').children)b.setAttribute('aria-pressed',b===button);
    $('fx-speed').disabled=model.fx==='off'&&!model.arcEnabled;
    board.requestDraw();
  }
  $('fx-styles').addEventListener('click',event=>{
    const button=event.target.closest('[data-fx]');if(button)selectFx(button);
  });
  function setArcEnabled(enabled){
    model.arcEnabled=enabled;
    $('arc-enabled').checked=enabled;
    $('arc-options').hidden=!enabled;
    $('fx-speed').disabled=model.fx==='off'&&!enabled;
    if(!enabled)board.effects.clearArcs();
    board.requestDraw();
  }
  $('arc-enabled').onchange=e=>setArcEnabled(e.target.checked);
  for(const [id,key,scale,suffix] of [
    ['arc-strength','arcStrength',.01,'%'],['arc-branches','arcBranches',1,' 条']
  ]){
    $(id).oninput=e=>{
      const value=e.target.valueAsNumber;
      model[key]=value*scale;
      $(id+'-value').textContent=value+suffix;
      const edge=board.selectedEdge || board.graph?.edges.find(e=>e.from===board.selected||e.to===board.selected)?.id || board.graph?.edges[0]?.id;
      board.effects.pulseEdge(edge);
      board.requestDraw();
    };
  }
  $('arc-drop').onchange=e=>{model.arcDrop=e.target.checked;};
  $('fx-speed').oninput=e=>{model.speed=e.target.valueAsNumber;$('fx-rate').textContent=model.speed+'×';board.requestDraw();};
  $('handshake').onchange=e=>{model.handshake=e.target.checked;board.requestDraw();};
  const setStatus=message=>{$('status').textContent=message;};
  const board=new Board(model,setStatus,session);
  function chromeIcons(){document.querySelectorAll('i[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon));}
  function theme(){
    const dark=document.documentElement.dataset.theme!=='light',label=dark?'切换到浅色模式':'切换到深色模式';
    $('theme').innerHTML=icon(dark?'sun':'moon');$('theme').setAttribute('aria-label',label);$('theme').title=label;
  }
  function updatePlay(){
    $('flow').setAttribute('aria-label',model.play?'停止流向':'演示流向');
    $('flow').innerHTML=icon(model.play?'pause':'play')+'<span>'+(model.play?'停止流向':'演示流向')+'</span>';
    $('flow').setAttribute('aria-pressed',model.play);board.requestDraw();
  }
  function segments(title,items,current,key){
    return '<div class="field"><div class="field-label">'+title+'</div><div class="segments" role="group" aria-label="'+title+'">'+
      items.map(([v,t])=>'<button type="button" data-key="'+key+'" data-value="'+v+'" aria-pressed="'+(v===current)+'">'+t+'</button>').join('')+'</div></div>';
  }
  function range(title,key,min,max,step,suffix){
    return '<label class="field"><span class="field-label"><span>'+title+'</span><output data-value-for="'+key+'">'+model[key]+suffix+'</output></span>'+
      '<input type="range" aria-label="'+title+'" data-setting="'+key+'" data-suffix="'+suffix+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+model[key]+'"></label>';
  }
  function settings(){
    const m=model.mode;
    for(const btn of document.querySelectorAll('[data-mode]'))btn.setAttribute('aria-pressed',btn.dataset.mode===m);
    $('enabled').checked=model.enabled[m];$('enabled-label').textContent=model.enabled[m]?'效果开':'效果关';
    let html='';
    if(m==='spring'){
      html=segments('线缆材质',[['rope','软缆'],['whip','弹簧'],['gel','黏性']],model.profile,'profile')+range('松弛程度','amount',.3,2,.1,'×');
    }else if(m==='snap'){
      html=segments('吸附方式',[['port','拉线到端口'],['node','拖近节点']],model.snapKind,'snapKind')+
        (model.snapKind==='port'?range('捕捉半径','radius',12,88,1,' px'):range('端口间距','nearRadius',40,180,1,' px'));
    }else{html=range('插入捕捉距离','insertRadius',10,70,1,' px');}
    $('settings').innerHTML=html;
    const extra=extras[model.extra],near=m==='snap'&&model.snapKind==='node';
    let hint=extra?extra[1]:near?'把游离节点拖近另一节点，松手生成连线':modes[m].hint;
    let help=extra?extra[2]:near?'拖动游离的「追问订单号」，让它的输入或输出靠近另一节点。出现候选虚线后松手，连接会成为实线。':modes[m].help;
    if(!model.enabled[m]&&!extra){hint='基础手感 · 当前模式效果已关闭';help='现在可以用相同手势尝试基础连线。打开「效果开关」即可恢复当前模式，已有节点和连接会保留。';}
    $('instruction').textContent=help;$('hint-text').textContent=hint;
    $('mode-indicator').textContent=extra?extra[0]:modes[m].name;
    board.requestDraw();
  }
  function chooseMode(mode,extra=''){
    if(mode==='spring'&&!extra){model.routing='soft';if(board.studio?.mode==='route')board.studio.render();}
    board.setTool('select');model.mode=mode;model.extra=extra;model.play=false;
    if(extra==='cut')board.setTool('cut');
    board.adjusted();settings();updatePlay();setStatus('已切换到'+(extras[extra]?.[0]||modes[mode].name));
  }
  document.querySelector('.modes').addEventListener('click',e=>{const b=e.target.closest('[data-mode]');if(b)chooseMode(b.dataset.mode);});
  $('settings').addEventListener('click',e=>{
    const b=e.target.closest('button[data-key]');if(!b)return;
    model[b.dataset.key]=b.dataset.value;board.adjusted();settings();
    setStatus('已更新'+(b.dataset.key==='profile'?'线缆材质':'吸附方式'));
  });
  $('settings').addEventListener('input',e=>{
    const el=e.target;if(!el.dataset.setting)return;
    model[el.dataset.setting]=el.valueAsNumber;
    $('settings').querySelector('[data-value-for="'+el.dataset.setting+'"]').textContent=el.value+el.dataset.suffix;
    board.requestDraw();
  });
  $('enabled').addEventListener('change',()=>{
    model.enabled[model.mode]=$('enabled').checked;
    if(model.extra){model.extra='';board.setTool('select');}
    board.adjusted();settings();setStatus(model.enabled[model.mode]?'已启用模式效果':'已关闭效果，保留当前画布');
  });
  $('flow').addEventListener('click',()=>{model.play=!model.play;updatePlay();setStatus(model.play?'正在沿连线演示流向':'已停止流向演示');});
  $('drop-create').onclick=()=>board.createAtDrop();$('drop-cancel').onclick=()=>board.dismissDrop();
  for(const t of ['select','multi','pan','cut'])$('tool-'+t).addEventListener('click',()=>{
    if(t==='cut'){model.extra='cut';}else if(model.extra==='cut'){model.extra='';}
    board.setTool(t);settings();setStatus(t==='multi'?'点选多个对象或拖框，完成后可批量删除':t==='pan'?'拖动画布空白处平移':t==='cut'?'划过连线，松手剪断':'可拖动节点或从端口拉线');
  });
  $('zoom-out').onclick=()=>board.zoom(1/1.2);$('zoom-in').onclick=()=>board.zoom(1.2);$('fit').onclick=()=>board.fit();
  $('reset').onclick=()=>board.lab?.reset();$('add').onclick=()=>board.add($('add-type').value);
  $('undo').onclick=()=>board.undo();$('redo').onclick=()=>board.undo(true);
  $('theme').onclick=()=>{
    if(practice)return;
    const value=document.documentElement.dataset.theme==='light'?'dark':'light';document.documentElement.dataset.theme=value;
    try{localStorage.setItem('wirelab-theme',value);}catch{}theme();
  };
  window.addEventListener('keydown',e=>{
    if(!root.isConnected||e.defaultPrevented)return;
    if(document.querySelector('dialog[open],.workspace.history-open') || e.target.closest('input,select,textarea'))return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();board.undo(e.shiftKey);}
    if(e.key==='Escape'&&!e.defaultPrevented)board.cancelGesture();
  },{signal});
  $('sources').onclick=()=>$('project-dialog').showModal();$('close-projects').onclick=()=>$('project-dialog').close();
  $('project-dialog').addEventListener('click',e=>{const d=e.currentTarget,r=d.getBoundingClientRect();if(e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))d.close();});
  for(const p of projects){
    const item=document.createElement('article');item.className='project';
    const title=document.createElement('h3');title.textContent=p.name;
    const desc=document.createElement('p');desc.textContent=p.desc;
    const links=document.createElement('div');
    for(const [label,url] of [['GitHub','https://github.com/'+p.repo],['原版演示',p.demo],[p.license,p.local],['上游源码',p.source]]){
      if(!url)continue;const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=label;links.append(a);
    }
    const btn=document.createElement('button');btn.textContent=p.action;btn.dataset.project=p.id;
    btn.onclick=()=>{
      $('project-dialog').close();
      const mode=['spring','snap','insert'].includes(p.id)?p.id:p.id==='plus'?'insert':'spring';
      model.enabled[mode]=true;
      if(p.id==='snap')model.snapKind='node';
      chooseMode(mode,extras[p.id]?p.id:'');
      board.canvas.focus({preventScroll:true});
    };
    item.append(title,desc,links,btn);$('project-list').append(item);
  }
  chromeIcons();theme();settings();updatePlay();
  const baseStyle=params.get('fx')==='arc'?'off':params.get('fx');
  const selectedStyle=[...$('fx-styles').children].find(button=>button.dataset.fx===baseStyle);
  if(selectedStyle)selectFx(selectedStyle);
  if(params.get('fx')==='arc'){model.arcDrop=true;$('arc-drop').checked=true;}
  if(params.get('arc')==='0')setArcEnabled(false);
  signal.addEventListener('abort',()=>{
    board.refund?.stop('练习已结束');
    board.lab?.stop();
    board.studio?.close();
    board.refund?.route.history.replay.stop();
    board.playground.reset();
    board.playground.audio?.close?.();
  },{once:true});
  try{
    await board.init();
    signal.throwIfAborted();
    await startWorkspace();
  }catch(error){
    if(practice)throw error;
    setStatus('画布未能加载：'+error.message);console.error(error);
  }
  let pausedClock,clockMode,replaying;
  return {board,refundSamples,
    async suspend(token){
      await session.settled(()=>board.busy||board.autosave?.loading||board.studio?.exampleJob,token);
      board.autosave?.flush();
      // 退款工作流和单节点运行互斥。保留原先的断点与暂停状态，只恢复本次主动暂停的时钟。
      const history=board.refund?.route.history;
      pausedClock=board.refund?.clock||board.lab?.clock;
      clockMode=pausedClock?.mode;pausedClock?.pause();
      replaying=!!history?.replay.timer;
      if(replaying)history.replay.stop();
      board.studio?.canvas?.stopFly();
      board.suspended=true;
    },
    resume(){
      board.suspended=false;board.wake();board.requestDraw();
      if(pausedClock&&!pausedClock.signal.aborted&&clockMode!=='paused')pausedClock.resume(clockMode);
      pausedClock=null;
      if(replaying)board.refund.route.history.replay.play();
    }
  };

  async function startWorkspace(){
    board.refund=new RefundSession(board);board.lab=new NodeLab(board);board.subflows=new SubflowWorkspace(board);board.autosave=new CanvasDrafts(board);board.edgeBreaks=new EdgeBreakpoints(board);await board.lab.init();
    const navigation={boot:true,path:params.has('subflow')?[params.get('subflow')]:undefined,fitOnly:params.has('studio')||params.get('history')==='1'};
    if(params.has('fork'))await board.refund.forks.load(params.get('fork'),navigation);
    else if(params.get('flow')==='refund')await board.refund.load(navigation);
    else if([...$('lab-type').options].some(o=>o.value===params.get('node')))await board.lab.load(params.get('node'),navigation);
    else await board.autosave.open('canvas',()=>example(board.mobile),'画布就绪',navigation);
    signal.throwIfAborted();
    setupPlay(board);board.studio=new WorkflowStudio(board);
    $('load-refund').disabled=false;
    if(params.has('studio')){await board.studio.open(params.get('studio'));board.fit();}
    if(board.refund.visible&&params.get('history')==='1')await board.refund.route.history.open();
    else if(params.has('subflow')){
      const id=params.get('subflow'),tab=params.get('subview');
      if(board.lab.parents.at(-1)?.id===id){
        if(tab==='preview'||tab==='compare')await board.subflows.openPreview(tab==='compare');
        else if(['runs','versions'].includes(tab))board.subflows.openEditor(tab);
      }else board.notify('当前画布没有找到指定的子流程。');
    }
  }
}
