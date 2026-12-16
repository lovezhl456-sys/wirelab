import {serviceFields} from './dialogue-scenes.js';
import {setupScenes,welcomeScenes,routeBadge,routeInfo,effectView,taskView} from './dialogue-scene-view.js';
import {deliverShipment} from './dialogue-services.js';
import {evidenceAt} from './dialogue-audit.js';
import {recordRead,sealTurn} from './dialogue-checkpoint.js';
import {examples,runDialogue} from './dialogue-engine.js';
import {ConversationPlanner,emptyMemory,fieldNames,intents,stepLabels,strategyFields} from './dialogue-planner.js';
import {modelCatalog,invokeModel} from './dialogue-model.js';
import {DialogueLinkage,linkageDetails,linkageSnapshot,planningTransfer,executionTransfer} from './dialogue-linkage.js';
import {builtIn,threshold,versionKey,validateDialogueGraph} from './dialogue-flow.js';
import {versionName} from './subflow-versions.js';
import {icon} from './icons.js';

export async function mount(session){
  const {course:practice,params,signal}=session;
  const root=document.body;
  const $=id=>root.querySelector('#'+id);
  // 原生模态框负责隔离背景。首尾主动循环，避免 Tab 越过边界时先移到浏览器工具栏。
  if(!practice)for(const dialog of [$('sim-dialog'),$('trial-dialog')]){
    dialog.addEventListener('keydown',event=>{
      if(event.key!=='Tab'||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey)return;
      const controls=[...dialog.querySelectorAll('button,select,input,textarea,a[href],summary,[tabindex]')]
        .filter(el=>el.tabIndex>=0&&!el.matches(':disabled')&&el.getClientRects().length);
      if(!controls.length)return;
      const first=controls[0],last=controls.at(-1);
      if(event.target===dialog||event.target===(event.shiftKey?first:last)){
        event.preventDefault();(event.shiftKey?last:first).focus();
      }
    });
  }
  const snapshotId=params.get('snapshot');
  const storageKey='wirelab.dialogue.v1'+(snapshotId!==null?'.'+snapshotId:'');
  const blank=()=>({memory:emptyMemory(),turns:[],planLog:[],cases:[]});
  let binding=loadGraph();
  function loadGraph(){
    if(snapshotId===null)return builtIn();
    try{
      const graph=JSON.parse(sessionStorage.getItem(versionKey(snapshotId)));
      if(!graph)throw Error('快照仅在原标签页有效，请从退款画布重新打开。');
      validateDialogueGraph(graph);
      return {id:snapshotId,graph};
    }catch(e){return {error:e.message};}
  }
  const element=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  const display=value=>value===undefined?'—':typeof value==='boolean'?(value?'是':'否'):String(value);
  const fieldValue=(key,value)=>{
    if(key==='caseId')return '#'+value;
    if(key==='intent'&&intents[value])return intents[value];
    if(key==='amount'&&value!=null)return value+' 元';
    return display(value);
  };
  let state=readSession(),pending=null,controller=null,mode='local',view='linkage',catalog=null,loading=false,planner;
  let selected=state.turns.at(-1)?.round;
  let linkageRound=null,traceFocus;
  const linkage=new DialogueLinkage($('lab-linkage'),node=>{
    if(linkageRound!==null||node==='executor'){
      traceFocus=null;selected=linkageRound??visibleTurns().at(-1)?.round;
      view='trace';
    }else view=node==='planner'?'strategy':'memory';
    renderTrace();
    $('lab-trace-body').scrollTop=0;
    if(linkageRound!==null&&node!=='executor'){
      const read=$('lab-trace-body').querySelector('[data-stage="read"]');
      if(read){read.open=true;read.scrollIntoView({block:'nearest'});}
    }
    $('lab-view').querySelector('[data-view="'+view+'"]').focus({preventScroll:true});
  },renderLinkageDetail,signal);
  function showBinding(){
    const info=$('lab-binding-info');
    if(binding.error){
      $('lab-origin').textContent='无法载入画布快照';
      $('lab-binding').open=true;
      info.textContent=binding.error;
      return;
    }
    if(binding.id)document.querySelector('.lab-nav [aria-current]').href=location.href;
    $('lab-origin').textContent=binding.id?'来自画布 · 快照 '+binding.id.slice(0,8):'内置示例';
    $('lab-limit').textContent='退款核验阈值 '+threshold(binding.graph)+' 元';
    const addChildren=(graph,path=[])=>{
      for(const n of graph.nodes.filter(n=>n.type==='subflow')){
        const name=[...path,n.label||n.id];
        info.append(element('div',name.join(' › ')+' · '+(binding.id?versionName(n.releaseVersion):'内置版本')));
        if(n.child)addChildren(n.child,name);
      }
    };
    addChildren(binding.graph);
    info.append(element('p',binding.id?'已固定本次退款流程。换版本请回画布重新点「用这版对话」。':'使用内置退款流程。可在退款画布点击「用这版对话」带入修改。'),
      element('p','物流与换货使用本地包裹和库存数据，独立于退款阈值。'));
  }
  function storageWarning(message){
    $('lab-storage').hidden=!message;
    $('lab-storage').textContent=message;
  }
  function readSession(){
    if(practice)return blank();
    try{
      const saved=JSON.parse(sessionStorage.getItem(storageKey));
      if(Array.isArray(saved?.turns)&&saved.memory?.fields){
        const fields={...saved.memory.fields};
        delete fields.next;
        const turns=[...saved.turns];
        if(saved.pending&&saved.pending.round>(turns.at(-1)?.round||0))
          turns.push({...saved.pending,reply:'页面恢复时本轮执行尚未完成。',failed:true});
        return {memory:{...saved.memory,fields},turns,planLog:saved.planLog||[],cases:saved.cases||[],execution:saved.execution,topic:saved.topic};
      }
    }catch{storageWarning('无法读取原会话，请检查本地存储权限。');}
    return blank();
  }
  function saveSession(){
    if(practice||binding.error||ordinary)return;
    try{
      sessionStorage.setItem(storageKey,JSON.stringify({...state,pending}));
      storageWarning('');
    }catch{storageWarning('本次记录未保存，请检查浏览器存储空间或权限。');}
  }
  function seg(id,key,value){
    for(const button of $(id).querySelectorAll('button'))button.setAttribute('aria-pressed',button.dataset[key]===value);
  }
  function theme(){
    const light=document.documentElement.dataset.theme==='light';
    $('lab-theme').innerHTML=icon(light?'moon':'sun');
    $('lab-theme').setAttribute('aria-label',light?'切换深色主题':'切换浅色主题');
  }
  $('lab-theme').onclick=()=>{
    if(practice)return;
    const next=document.documentElement.dataset.theme==='light'?'dark':'light';
    document.documentElement.dataset.theme=next;
    try{localStorage.setItem('wirelab-theme',next);}catch{}
    theme();
  };
  theme();
  for(const glyph of document.querySelectorAll('.lab-nav [data-icon]'))glyph.innerHTML=icon(glyph.dataset.icon);

  function visibleTurns(){return pending?[...state.turns,pending]:state.turns;}
  let chatEnd;
  function highlight(round){
    if(round&&state.turns.some(t=>t.round===round)&&!$('lab-turns').querySelector('[data-round="'+round+'"]')){
      chatEnd=state.turns.findIndex(t=>t.round===round)+1;
      renderChat();
    }
    for(const el of $('lab-turns').children){
      const match=el.dataset.round===String(round);
      el.classList.toggle('is-origin',match);
      if(match){
        const box=$('lab-turns');
        box.scrollTop+=el.getBoundingClientRect().top-box.getBoundingClientRect().top-14;
      }
    }
  }
  function selectRound(round,focus){
    if(ordinary){player.pause();showPane('trace');}
    highlight(null);traceFocus=focus;selected=round;view='trace';renderTrace();
    $('lab-trace-body').scrollTop=0;
    if(matchMedia('(max-width:760px)').matches)$('lab-trace-pane').scrollIntoView({block:'start'});
  }
  function renderChat(){
    const list=$('lab-turns');
    list.replaceChildren();
    if(!state.turns.length&&!pending){
      const welcome=element('div',null,'lab-welcome');
      const mark=element('span',null,'lab-welcome-icon');mark.innerHTML=icon('message');
      if(!ordinary)welcomeScenes(welcome,sceneControls?.options().entry||'auto',sendExample);
      if(ordinary){
        welcome.replaceChildren(mark,element('strong','独立客户实验'),element('p',state.sim.reason||'客户只根据听到的回复和自己的资料决定下一句。'));
      }else if(!practice){
        const learn=element('button','跟着教程练一次 ↗','lab-quiet');
        learn.type='button';learn.dataset.openGuide='';learn.setAttribute('aria-haspopup','dialog');welcome.append(learn);
      }
      list.append(welcome);
      return;
    }
    const turns=visibleTurns(),end=chatEnd??turns.length,start=Math.max(0,end-24);
    function page(label,next){
      const b=element('button',label,'lab-link-button');
      b.onclick=()=>{chatEnd=next;renderChat();};list.append(b);
    }
    if(start)page('↑ 查看更早的消息',start);
    else if(turns[0]?.round>1)list.append(element('p','更早的原话未保留','lab-muted'));
    for(const turn of turns.slice(start,end)){
      const exchange=element('article',null,'lab-exchange'),question=element('div',null,'lab-message lab-user');
      exchange.dataset.round=turn.round;
      const sender=turn.customer?(turn.customer.source==='manual'?'手动接管':'模拟客户'):'客户';
      question.append(element('span',sender,'lab-speaker'),element('p',turn.input));
      if(turn.customer&&turn.reply){
        const detail=element('button','第 '+turn.round+' 轮 · '+turn.customer.reason+' ↗','sim-why');
        detail.type='button';detail.onclick=()=>player.detail(turn.round);question.append(detail);
      }
      const answer=element('div',null,'lab-message lab-answer');
      answer.append(element('span','客服','lab-speaker'),element('p',turn.reply||'正在处理…'));
      if(turn.reply){
        if(turn.received?.route)answer.firstChild.append(routeBadge(turn.received.route));
        effectView(answer,turn,{send:sendExample,complete:ordinary?null:completeDelivery,
          automatic:!practice&&sceneControls?.options().entry==='auto',allow:!ordinary&&!pending&&turn===state.turns.at(-1)});
        const button=element('button','查看第 '+turn.round+' 轮链路 ↗','lab-link-button');
        button.type='button';button.onclick=()=>selectRound(turn.round);
        const workflow=turn.events.find(e=>e.id==='workflow')?.data;
        if(workflow?.caseId)answer.append(element('small','申请 #'+workflow.caseId,'case-label'));
        answer.append(button);
      }
      exchange.append(question,answer);
      list.append(exchange);
    }
    if(end<turns.length)page('↓ 回到最新消息',undefined);
    list.scrollTop=list.scrollHeight;
  }
  function memoryTable(fields,round){
    const entries=Object.entries(fields);
    if(!entries.length)return element('p','还没有可用的会话记忆。','lab-muted');
    const table=element('table',null,'lab-table'),head=table.createTHead().insertRow();
    for(const label of ['字段','值','来源']){
      const cell=element('th',label);cell.scope='col';head.append(cell);
    }
    const body=table.createTBody();
    for(const [key,entry] of entries){
      const row=body.insertRow();
      row.insertCell().textContent=fieldNames[key]||key;
      const value=row.insertCell(),label=fieldValue(key,entry.value);
      if(round&&['amount','order','evidence'].includes(key)){
        const b=element('button',label,'field-jump');
        b.title='追溯'+fieldNames[key];b.onclick=()=>selectRound(round,key);value.append(b);
      }else value.textContent=label;
      row.insertCell().textContent='第 '+entry.round+' 轮';
    }
    return table;
  }
  function renderEvent(event,round){
    const item=element('details',null,'lab-event');
    item.dataset.stage=event.id;
    const line=element('summary'),labels=element('span',null,'lab-event-label');
    labels.append(element('strong',event.title),element('span',event.summary,'lab-event-summary'));
    line.append(labels,element('span','⌄','lab-caret'));
    item.append(line);
    const body=element('div',null,'lab-event-body'),data=event.data;
    if(event.id==='write'||event.id==='receipt'){
      for(const change of data.delta){
        const row=element('p',null,'lab-delta');
        row.append(element('span',fieldNames[change.key]||change.key),element('del',fieldValue(change.key,change.before)),element('span','→'),element('ins',fieldValue(change.key,change.after)));
        body.append(row);
      }
      if(!data.delta.length)body.append(element('p','本轮未改动已有字段。','lab-muted'));
    }else if(event.id==='read'){
      queryContext(body,data);
      if(data.strategy)body.append(strategyCard(data.strategy,true));
      if(data.step)body.append(element('p','本轮入口 · '+data.step,'lab-muted'));
      contextFields(body,data,round);
    }else if(event.id==='delivery'){
      body.append(element('p',data.reply),element('p',data.active?'更新原任务':'已切换任务，仅保留本轮结果','lab-muted'));
    }else if(event.id==='workflow'){
      if(data.nodes.length){
        const nodes=element('ol',null,'lab-node-list');
        for(const node of data.nodes){
          const entry=element('li');entry.append(element('strong',node.name),element('span',display(node.result)));
          nodes.append(entry);
        }
        body.append(nodes);
      }else body.append(element('p',data.options[0].reply));
    }else if(event.id==='plan'){
      body.append(element('p',data.input,'lab-quote'));
      if(data.allowed?.length)body.append(element('p','参考记忆 v'+data.previousVersion+' · 可选下一步 '+data.allowed.join('、'),'lab-muted'));
      if(data.suggested&&!data.allowed?.includes(data.suggested))body.append(element('p','模型建议「'+data.suggested+'」。工作流按已具备的资料安排下一步。','lab-muted'));
      if(Object.keys(data.extracted).length){
        body.append(memoryTable(Object.fromEntries(Object.entries(data.extracted).map(([key,value])=>[key,{value,round}]))));
      }
    }else if(event.id==='reply'){
      body.append(element('p',data.reply));
    }
    if(event.remote?.value?.answer)body.append(element('p',event.remote.value.answer,'lab-decision'));
    appendRun(body,event.remote);
    if(body.childElementCount)item.append(body);else item.classList.add('without-detail');
    item.open=event.id==='read'||event.id==='error';
    return item;
  }
  function appendRun(body,remote){
    if(remote?.runId){
      const link=element('a','查看模型运行 ↗','lab-run-link');
      link.href='../model-ui/logs.html?runId='+encodeURIComponent(remote.runId);
      link.target='_blank';link.rel='noopener';body.append(link);
    }
    if(remote?.modelId)body.append(element('p',remote.modelId,'lab-muted'));
  }
  const roundLabel=round=>round?'第 '+round+' 轮':'会话开始';
  function strategyCard(strategy,compact=false){
    const card=element('div',null,'lab-strategy'+(compact?' is-compact':''));
    card.append(element('small','策略 v'+strategy.revision+' · '+(strategy.source==='model'?'规划模型':'本地规划')+' · '+roundLabel(strategy.round),'lab-muted'));
    card.append(element('strong',strategy.goal),element('p',strategy.focus,'lab-focus'),element('p',strategy.guidance));
    if(!compact){
      const stages=element('ol',null,'lab-strategy-stages');
      for(const stage of strategy.stages)stages.append(element('li',stage));
      card.append(stages);
    }
    return card;
  }
  function changeTable(changes,labels,format=fieldValue){
    const table=element('table',null,'lab-table linkage-changes');
    const headings=table.createTHead().insertRow(),body=table.createTBody();
    for(const label of ['字段','变更前','变更后']){
      const heading=element('th',label);heading.scope='col';headings.append(heading);
    }
    for(const {key,before,after} of changes){
      const row=body.insertRow();
      row.insertCell().textContent=labels[key]||key;
      row.insertCell().textContent=before===undefined?'—':format(key,before);
      row.insertCell().textContent=after===undefined?(before===undefined?'—':'已移除'):format(key,after);
    }
    return table;
  }
  function strategyValue(key,value){
    if(key==='askPriority')return stepLabels[value]||value;
    if(key==='source')return value==='model'?'规划模型':'本地规划';
    return Array.isArray(value)?value.join('、'):display(value);
  }
  function renderLinkageDetail(edge){
    const {title,scope,round,records}=linkageDetails({turns:visibleTurns(),planLog:state.planLog,round:linkageRound},edge);
    const panel=$('linkage-inspector'),list=$('linkage-inspector-body');
    const key=edge+':'+round,signature=JSON.stringify(records);
    if(list.dataset.key===key&&list.dataset.signature===signature)return;
    const opened=new Map(list.dataset.key===key?[...list.querySelectorAll('[data-entry]')].map(row=>[row.dataset.entry,row.open]):[]);
    const focused=document.activeElement?.closest('#linkage-inspector-body [data-entry]')?.dataset.entry;
    list.dataset.key=key;list.dataset.signature=signature;panel.dataset.edgeType=edge;
    $('linkage-inspector-title').textContent=title;
    $('linkage-inspector-scope').textContent=scope;
    list.replaceChildren();
    if(!records.length){
      const empty={write:'这轮没有可查看的记忆写入。',read:'这轮还没有读取快照。',feedback:'这轮未记录到触发重新规划的工作流反馈。'};
      list.append(element('p',empty[edge],'lab-muted'));
      return;
    }
    for(const [index,entry] of records.entries()){
      const item=element('details',null,'lab-event'),body=element('div',null,'lab-event-body');
      item.dataset.entry=entry.id;item.dataset.stage=edge==='feedback'?'workflow':edge;
      item.open=opened.get(String(entry.id))??index===0;
      let label,summary;
      if(edge==='write'){
        const isStrategy=entry.kind==='strategy';
        label=isStrategy?'提交策略 v'+entry.strategy.revision:'写入事实';
        summary='记忆 v'+entry.version+' · '+entry.reason;
        if(!isStrategy&&entry.reason!=='收到工作流结果'){
          const origin=visibleTurns().find(t=>t.round===round);
          if(origin)body.append(element('p',roundLabel(round)+' · '+origin.input,'lab-quote'));
        }
        if(entry.delta){
          body.append(isStrategy?changeTable(entry.delta,strategyFields,strategyValue):changeTable(entry.delta,fieldNames));
        }else{
          body.append(element('p','这条历史记录保存了写入后的策略。','lab-muted'),strategyCard(entry.strategy));
        }
        appendRun(body,entry.remote);
      }else if(edge==='read'){
        const {data}=entry;
        label=entry.title;summary=entry.summary;
        body.append(element('strong','客户原话'),element('p',entry.input,'lab-quote'));
        if(data.step)body.append(element('p','工作流入口 · '+data.step,'lab-muted'));
        queryContext(body,data);
        contextFields(body,data,round);
        if(data.strategy){
          body.append(strategyCard(data.strategy),element('p','优先追问 · '+strategyValue('askPriority',data.strategy.askPriority),'lab-muted'));
        }
        if(entry.options?.length){
          const options=element('details',null,'linkage-choices'),rows=element('ul',null,'lab-node-list');
          options.append(element('summary','候选回复（'+entry.options.length+'）'));
          for(const choice of entry.options){
            const row=element('li');
            row.append(element('strong',choice.label),element('code',choice.id),element('span',choice.reply));
            rows.append(row);
          }
          options.append(rows);body.append(options);
        }
      }else{
        label=entry.summary;summary=entry.step?'工作流入口 · '+entry.step:'触发重新规划';
        if(entry.action&&entry.action!==entry.summary)body.append(element('p','回复动作 · '+entry.action));
        if(entry.changes?.length){
          body.append(element('strong','触发原因'),
            changeTable(entry.changes,{...fieldNames,step:'工作流入口',outcome:'业务结果',action:'回复动作'}));
        }
        const locate=element('button','定位本轮工作流结果 ↗','lab-link-button');
        locate.onclick=()=>selectRound(round,'feedback');body.append(locate);
        const plan=entry.plan;
        const result=plan?.kind==='strategy'
          ?(plan.updated?'已提交策略 v':'沿用策略 v')+plan.revision
          :plan?.kind==='superseded'?'本次规划被更新的会话进展取代'
          :plan?.kind==='error'?'规划失败 · '+plan.message
          :entry.changes?'已触发规划，暂未记录规划结果':'此历史记录保存了反馈摘要';
        body.append(element('p',result,'lab-muted'));
      }
      const line=element('summary'),text=element('span',null,'lab-event-label');
      text.append(element('strong',label),element('span',summary,'lab-event-summary'));
      line.append(text,element('span','⌄','lab-caret'));item.append(line,body);list.append(item);
      if(focused===item.dataset.entry)line.focus({preventScroll:true});
    }
  }
  function renderPlanning(list,opened){
    if(state.memory.strategy)list.append(strategyCard(state.memory.strategy));
    const history=element('div',null,'lab-timeline');
    if(planner?.busy)history.append(element('p','正在更新策略 · '+planner.activeTrigger.reason,'lab-pending'));
    for(const entry of [...state.planLog].reverse()){
      const details=element('details',null,'lab-event');
      details.dataset.stage=({error:'error',facts:'write',feedback:'workflow'})[entry.kind]||'plan';
      details.dataset.key=String(entry.id);
      details.open=!!opened.get(details.dataset.key);
      const title={
        facts:'写入事实 · 记忆 v'+entry.version,
        strategy:entry.updated?'提交策略 v'+entry.strategy?.revision:'沿用策略 v'+entry.strategy?.revision,
        delivery:'物流结果晚到',feedback:'工作流反馈',superseded:'较早的规划返回 · 已收到新进展',error:'策略更新失败'
      }[entry.kind];
      const line=element('summary'),label=element('span',null,'lab-event-label'),body=element('div',null,'lab-event-body');
      label.append(element('strong',title),element('span',entry.round?roundLabel(entry.round)+' · '+entry.reason:entry.reason,'lab-event-summary'));
      line.append(label,element('span','⌄','lab-caret'));details.append(line);
      if(entry.kind==='facts'){
        for(const change of entry.delta){
          const row=element('p',null,'lab-delta');
          row.append(element('span',fieldNames[change.key]||change.key),element('del',fieldValue(change.key,change.before)),element('span','→'),element('ins',fieldValue(change.key,change.after)));
          body.append(row);
        }
      }
      if(entry.kind==='strategy'&&entry.strategy)body.append(strategyCard(entry.strategy,true));
      if(entry.kind==='feedback'||entry.kind==='delivery')body.append(element('p',entry.summary));
      if(entry.message)body.append(element('p',entry.message));
      if(entry.remote?.value?.answer)body.append(element('p',entry.remote.value.answer,'lab-decision'));
      appendRun(body,entry.remote);
      details.append(body);history.append(details);
    }
    list.append(history);
  }
  function renderTasks(turn){
    const bar=$('lab-tasks');
    const pos=state.turns.findIndex(t=>t===turn);
    const query=turn?.received?.query;
    const fields=(turn?.after||turn?.memory||state.memory).fields;
    let last;
    for(let i=pos<0?state.turns.length-1:pos;i>=0;i--){
      const writes=evidenceAt(state,i).writes;
      if(writes?.length){last=writes.at(-1);break;}
    }
    bar.hidden=!turn||!ordinary&&!query&&!last&&!turn.received?.route;
    if(bar.hidden)return;
    const label=(key,value)=>{
      const n=element('span',key);
      n.append(element('strong',value||'—'));return n;
    };
    const target=fields.order?.value;
    const item=last?.after||last?.before;
    const route=turn?.received?.route,trade=(turn?.after||turn?.memory)?.tasks?.exchange;
    const exchange=route?.kind==='exchange';
    const recent=item&&(item.line?'换货 '+item.order+' '+item.id:(last.op==='create'?'新增 ':'修改 ')+item.order+' #'+item.id);
    const inquiry=query||turn?.received?.intent==='progress';
    bar.replaceChildren(label(exchange?'本轮换货':inquiry?'本轮查询':'本轮任务',exchange?[route.order,route.item].filter(Boolean).join(' ')||'等待订单号':query?(query.kind==='shipping'?'物流':intents[query.kind]||'咨询')+' '+(query.order||''):
      inquiry?'退款 '+(target||''):route?'退款 '+route.taskId:'退款'),
      label(fields.paused?.value?'已暂停':'退款目标',target&&target+(fields.caseId?' #'+fields.caseId.value:'')),
      label(exchange?'换货进度':'最近写入',exchange?trade?.record?.id||trade?.status:recent));
  }
  function queryContext(body,data){
    if(data.route)body.append(routeInfo(data.route));
    if(!data.query)return;
    if(data.route?.kind==='exchange'){
      body.append(element('p','换货上下文 · '+[data.context.order,data.context.item,data.context.spec].filter(Boolean).join(' / '),'lab-quote'));return;
    }
    const order=data.query.order;
    const parcel=data.context?.number!=null?' · 包裹 '+data.context.number:'';
    body.append(element('p','本轮只读 · '+(intents[data.query.kind]||'咨询')+(order?' '+order:'')+parcel,'lab-quote'));
  }
  function contextFields(body,data,round){
    if(!data.query||!data.context){
      body.append(element('strong','读取的记忆字段'),memoryTable(data.fields,round));
      return;
    }
    const table=element('table',null,'lab-table scene-context');
    for(const [key,value] of Object.entries(data.context)){
      if(value==null||value==='')continue;
      const tr=table.insertRow();
      tr.insertCell().textContent=key==='item'?'换货商品':fieldNames[key]||key;
      tr.insertCell().textContent=fieldValue(key,value);
    }
    body.append(element('strong','交给执行模型的上下文'),table);
    if(Object.keys(data.fields).length){
      const retained=element('details',null,'linkage-choices');
      retained.append(element('summary','保留的退款记忆 · 独立于本轮上下文'),memoryTable(data.fields));
      body.append(retained);
    }
  }
  function renderTrace(){
    const turns=visibleTurns(),turn=turns.find(item=>item.round===selected)||turns.at(-1);
    const list=$('lab-trace-body'),picker=$('lab-round');
    const showLinkage=view==='linkage';
    renderTasks(showLinkage?turns.find(t=>t.round===linkageRound)||turns.at(-1):turn);
    renderStrip(showLinkage?linkageRound??currentRound():turn?.round);
    const graph=$('lab-linkage');
    if(!showLinkage&&!graph.hidden)linkage.reset();
    graph.hidden=!showLinkage;
    list.hidden=showLinkage;
    seg('lab-view','view',view);
    $('lab-round-field').hidden=!showLinkage&&view!=='trace';
    if(showLinkage||view==='trace'){
      const key=view+':'+turns.map(t=>t.round).join(',');
      if(picker.dataset.key!==key){
        const options=turns.slice().reverse().map(t=>new Option(roundLabel(t.round),t.round));
        if(showLinkage)options.unshift(new Option('实时联动',''));
        if(!options.length)options.push(new Option('尚未运行',''));
        picker.replaceChildren(...options);
        picker.dataset.key=key;
      }
      picker.disabled=!turns.length;
      picker.value=(showLinkage?linkageRound:turn?.round)??'';
    }
    if(showLinkage){
      const snapshot=linkageSnapshot({memory:state.memory,turns,planLog:state.planLog,round:linkageRound,pending,plannerBusy:planner?.busy,mode});
      $('lab-version').textContent=snapshot.memory.status;
      $('lab-trace-caption').textContent=snapshot.historical?'点击连线查看本轮记录':'点击连线查看写入、读取和反馈';
      linkage.render(snapshot);
      return;
    }
    const key=view+':'+(view==='trace'?turn?.round:'');
    const opened=new Map(list.dataset.key===key?[...list.querySelectorAll('details')].map(item=>[item.dataset.key||item.dataset.stage,item.open]):[]);
    list.dataset.key=key;
    const memory=view==='trace'&&turn?turn.memory:state.memory;
    $('lab-version').textContent='记忆 v'+memory.version;
    $('lab-trace-caption').textContent=view==='trace'&&turn
      ?roundLabel(turn.round)+' · '+(turn.mode==='model'?'模型工作流':'本地模拟')+' · 执行快照'
      :planner?.busy?'会话规划更新中':'会话策略随资料和工作流反馈更新';
    list.replaceChildren();
    if(view==='tasks'){taskView(list,state,selectRound);return;}
    if(view==='strategy'){renderPlanning(list,opened);return;}
    if(view==='memory'){
      if(memory.strategy)list.append(strategyCard(memory.strategy,true));
      list.append(memoryTable({...memory.fields,...serviceFields(memory.tasks)}));return;
    }
    if(!turn){
      list.append(element('p','客户发来消息后，这里会显示工作流读取的策略版本、事实和运行结果。','lab-muted'));
      return;
    }
    if(turn.received?.route)list.append(routeInfo(turn.received.route));
    const mount=element('div');
    list.append(mount);
    if(turn.events.some(e=>e.id==='workflow'||e.id==='error'&&e.data.nodes?.length)){
      import('./dialogue-inspector.js').then(({renderInspector})=>{
        if(mount.isConnected)renderInspector({list:mount,turn,turns,graph:turn.events.find(e=>e.id==='workflow')?.data.graph||binding.graph,focus:traceFocus,highlight});
      }).catch(error=>{mount.textContent='无法显示路径 · '+error.message;});
    }
    const tracks=element('div',null,'lab-timeline');
    for(const event of turn.events){
      const item=renderEvent(event,turn.round);
      if(opened.has(event.id))item.open=opened.get(event.id);
      tracks.append(item);
    }
    if(turn===pending)tracks.append(element('p','本轮工作流执行中…','lab-pending'));
    list.append(tracks);
  }
  $('lab-round').onchange=e=>{
    const round=e.target.value?Number(e.target.value):null;
    traceFocus=null;highlight(null);
    $('lab-trace-body').scrollTop=0;
    if(view==='linkage')linkageRound=round;
    else selected=round;
    renderTrace();
  };
  $('lab-view').onclick=e=>{
    const button=e.target.closest('button[data-view]');
    if(button){
      if(button.dataset.view==='trace'&&view==='linkage')selected=linkageRound??currentRound();
      traceFocus=null;highlight(null);view=button.dataset.view;renderTrace();
      $('lab-trace-body').scrollTop=0;
    }
  };
  function controls(){
    $('lab-simulate').disabled=!!pending||archiving||!!binding.error||(!ordinary&&(planner?.busy||mode==='model'&&!catalog));
    if(ordinary){
      for(const btn of document.querySelectorAll('#lab-modes button,#lab-planner,#lab-executor'))btn.disabled=true;
      return;
    }
    for(const button of $('lab-modes').querySelectorAll('button'))button.disabled=!!pending;
    const available=!!catalog?.models.length;
    for(const id of ['lab-new','turn-snapshot','turn-fork','lab-history'])$(id).disabled=!!pending||archiving;
    $('lab-send').disabled=archiving||!!binding.error||!!pending||mode==='model'&&!available;
    for(const button of document.querySelectorAll('#lab-examples button,#scene-examples button,.scene-choices button,.scene-starter'))button.disabled=$('lab-send').disabled;
    for(const control of document.querySelectorAll('.scene-bar button,.scene-bar select'))control.disabled=!!pending||archiving;
    for(const id of ['lab-planner','lab-executor'])$(id).disabled=!!pending||!available;
  }
  function currentRound(){return pending?.round||state.turns.at(-1)?.round||0;}
  function configurePlanner(){
    const modelId=mode==='model'&&catalog?$('lab-planner').value:'';
    planner.setModel(modelId?(payload,signal)=>invokeModel('planner',payload,modelId,signal):null,currentRound());
  }
  function entryBelongsToLast(current){
    const entry=current.log.at(-1);
    return entry?.round===state.turns.at(-1).round&&entry.kind==='strategy'&&!entry.reason.includes('切换')&&!entry.reason.includes('启用');
  }
  function startPlanner(){
    let lastPlanId=state.planLog.at(-1)?.id;
    planner=new ConversationPlanner({
      ...state,log:state.planLog,history:visibleTurns,
      onChange(current){
        if(ordinary)return;
        controls();
        state.memory=current.snapshot;state.cases=current.cases;state.planLog=current.log;
        state.execution=current.execution;state.topic=current.topic;
        if(!pending&&state.turns.length&&entryBelongsToLast(current))sealTurn(state.turns.at(-1),current);
        saveSession();
        if(view!=='trace')renderTrace();
        const entry=current.log.at(-1);
        if(entry&&entry.id!==lastPlanId){
          lastPlanId=entry.id;
          linkage.pulse(planningTransfer(entry));
        }
      }
    });
    planner.start(currentRound());
    if(mode==='model'&&catalog)configurePlanner();
  }
  $('lab-modes').onclick=async e=>{
    const button=e.target.closest('button[data-mode]');
    if(practice||!button||pending||ordinary)return;
    const next=button.dataset.mode,changed=mode!==next;
    mode=next;
    seg('lab-modes','mode',mode);
    $('lab-models').hidden=mode!=='model';
    controls();renderTrace();
    if(mode==='local'){if(changed)configurePlanner();return;}
    if(catalog){if(changed)configurePlanner();return;}
    if(loading)return;
    loading=true;$('lab-model-status').textContent='正在读取 Model UI 已配置的模型…';
    try{
      catalog=await modelCatalog();
      if(!catalog.models.length){catalog=null;throw Error('Model UI 暂无可用模型。');}
      for(const id of ['lab-planner','lab-executor']){
        const select=$(id);
        select.replaceChildren(...catalog.models.map(m=>new Option(m.model||m.id,m.id)));
        if(catalog.models.some(m=>m.id===catalog.defaultModel))select.value=catalog.defaultModel;
      }
      $('lab-model-status').textContent='会话事件触发规划。每轮执行使用启动时已提交的策略与事实，两个模型的运行可分别打开。';
      if(mode==='model')configurePlanner();
    }catch(error){$('lab-model-status').textContent=error.message;}
    finally{loading=false;controls();}
  };
  $('lab-planner').onchange=configurePlanner;
  for(const [i,example] of examples.entries()){
    const button=element('button',example.label,'lab-quiet');button.type='button';
    button.dataset.example=['request','order','evidence','progress'][i];
    button.onclick=()=>sendExample(example.text);
    $('lab-examples').append(button);
  }
  let experiments,archiving=false;
  function stripTurn(){
    return state.turns.find(t=>t.round===Number($('turn-strip').dataset.round))||state.turns.at(-1);
  }
  function renderStrip(round){
    const bar=$('turn-strip'),list=$('turn-numbers'),turns=state.turns;
    bar.hidden=!turns.length;
    if(!turns.length){list.replaceChildren();delete list.dataset.key;return;}
    const i=turns.findIndex(t=>t.round===round),pos=i<0?turns.length-1:i;
    bar.dataset.round=turns[pos].round;
    const start=Math.max(0,Math.min(turns.length-5,pos-2));
    const key=[turns.length,pos,turns[0].round].join('.');
    if(list.dataset.key===key)return;
    list.dataset.key=key;list.replaceChildren();
    const add=(label,index)=>{
      const t=turns[index],b=element('button',label);
      b.setAttribute('aria-label','查看第 '+t.round+' 轮');b.title=t.input;
      b.setAttribute('aria-pressed',String(index===pos));
      b.onclick=()=>{linkageRound=t.round;selectRound(t.round);highlight(t.round);};
      list.append(b);
    };
    if(start>0)add('‹',start-1);
    for(let j=start;j<Math.min(start+5,turns.length);j++)add(String(turns[j].round),j);
    if(start+5<turns.length)add('›',start+5);
  }
  async function openTrial(tab){
    if(ordinary){
      player.pause();
      if(tab==='fork')return player.retry(stripTurn()?.round);
    }
    try{
      experiments??=await import('./dialogue-studio.js');
      if(signal.aborted)return;
      await experiments.openStudio({signal,practice,state,binding,tab,round:stripTurn()?.round,retry:player?.retry});
    }catch(error){storageWarning('暂时无法打开实验 · '+error.message);}
  }
  $('lab-evaluate').onclick=()=>openTrial('evaluation');
  $('lab-history').onclick=()=>openTrial('history');
  $('turn-snapshot').onclick=()=>openTrial('snapshot');
  $('turn-fork').onclick=()=>openTrial('fork');
  $('lab-new').onclick=async()=>{
    if(practice||archiving||pending||ordinary)return;
    if(state.turns.length){
      archiving=true;controls();
      try{
        const {saveRecord}=await import('./dialogue-library.js');
        const {captureRun}=await import('./dialogue-trials.js');
        await saveRecord(captureRun(state,binding,state.turns[0].input.slice(0,40)));
      }catch(error){
        storageWarning('归档失败，原会话仍保留。'+error.message);return;
      }finally{archiving=false;controls();}
    }
    chatEnd=undefined;
    clearDeliveries();controller?.abort();planner.stop();
    linkage.reset();
    linkage.closeDetails(false);
    controller=null;pending=null;traceFocus=null;state=blank();selected=undefined;linkageRound=null;view='linkage';
    $('lab-input').value='';$('lab-chat-status').textContent='已开始新会话。';
    $('scene-fault').value='normal';sceneControls.change('auto');
    startPlanner();saveSession();renderChat();renderTrace();controls();$('lab-input').focus();
  };
  $('lab-compose').onsubmit=async e=>{
    e.preventDefault();
    const input=$('lab-input').value.trim();
    if(!input||$('lab-send').disabled)return;
    if(ordinary){$('lab-input').value='';return player.send(input);}
    const run=new AbortController();controller=run;
    const round=(state.turns.at(-1)?.round||0)+1,selectedMode=mode;
    const modelId=$('lab-executor').value;
    pending={round,input,memory:state.memory,events:[],mode:selectedMode};
    chatEnd=undefined;traceFocus=null;selected=round;$('lab-input').value='';
    const {before,observation,received}=recordRead(planner,input,round,sceneControls.options());
    pending.received=received;
    if(received.route.kind==='shipping')$('scene-fault').value='normal';
    const memory=planner.snapshot;
    pending.memory=memory;
    $('lab-chat-status').textContent='正在运行工作流…';
    saveSession();renderChat();renderTrace();controls();
    try{
      const result=await runDialogue({
        input,memory,observation,round,signal:run.signal,current:()=>planner.snapshot,graph:binding.graph,bound:!!binding.id,
        model:selectedMode==='model'?(payload,signal)=>{
          $('lab-chat-status').textContent='正在等待执行模型…';
          return invokeModel('executor',payload,modelId,signal);
        }:undefined,
        onStage(event){
          if(controller!==run)return;
          pending.events.push(event);saveSession();renderTrace();
          linkage.pulse(executionTransfer(event,round));
        },
        onWorkflow(feedback){if(controller===run)planner.observeExecution(feedback,round);}
      });
      if(controller!==run)return;
      const completed={...result.turn,mode:selectedMode,before,received};
      state.turns.push(completed);
      if(linkageRound!==null&&!state.turns.some(turn=>turn.round===linkageRound))linkageRound=null;
      pending=null;
      planner.observeExecution(result.feedback,round);
      sealTurn(completed,planner);scheduleDelivery(completed);
      saveSession();
      $('lab-chat-status').textContent=result.turn.failed?'本轮未完成。':'已回复 · 第 '+round+' 轮';
    }catch(error){
      if(controller===run)$('lab-chat-status').textContent=error.message;
    }finally{
      if(controller===run){controller=null;pending=null;renderChat();renderTrace();controls();}
    }
  };
  $('lab-input').onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('lab-compose').requestSubmit();}
  };
  let sceneControls;
  const deliveryTimers=new Map();
  function sendExample(text,source,entry){
    if(ordinary||$('lab-send').disabled||source&&state.turns.at(-1)!==source)return;
    const input=$('lab-input');
    if(input.value.trim()&&input.value.trim()!==text){
      $('lab-chat-status').textContent='输入框里有未发出的内容，请先发送或清空。';
      input.focus();return;
    }
    if(entry&&sceneControls.options().entry!==entry)sceneControls.change(entry);
    input.value=text;$('lab-compose').requestSubmit();
  }
  function scheduleDelivery(t){
    if(ordinary||t.delivery||deliveryTimers.has(t)||t.events.find(e=>e.id==='workflow')?.data.effect?.code!=='pending')return;
    const started=t.events.find(e=>e.id==='workflow').at;
    const owner=planner;
    const handle=setTimeout(()=>{
      deliveryTimers.delete(t);
      if(owner===planner&&!ordinary)completeDelivery(t);
    },Math.max(0,started+8000-Date.now()));
    deliveryTimers.set(t,handle);
  }
  function clearDeliveries(){
    for(const handle of deliveryTimers.values())clearTimeout(handle);
    deliveryTimers.clear();
  }
  function completeDelivery(t){
    if(ordinary||!state.turns.includes(t)||planner.stopped)return;
    clearTimeout(deliveryTimers.get(t));deliveryTimers.delete(t);
    if(!deliverShipment(t,planner))return;
    const messages=$('lab-turns');
    const tail=messages.scrollHeight-messages.scrollTop-messages.clientHeight<25;
    const top=messages.scrollTop;
    saveSession();renderChat();renderTrace();controls();
    if(!tail)messages.scrollTop=top;
    if(!pending)$('lab-chat-status').textContent='第 '+t.round+' 轮物流已返回'+(t.delivery.active?'。':'，已归入原查询。');
  }
  let player,ordinary,lastSimPlan;
  function pulsePlans(log){
    for(const entry of log){
      if(entry.id<=lastSimPlan)continue;
      lastSimPlan=entry.id;
      linkage.pulse(planningTransfer(entry));
    }
  }
  function showPane(pane){
    root.classList.toggle('sim-show-trace',pane==='trace');
    seg('sim-mobile','pane',pane);
  }
  $('sim-mobile').onclick=e=>{
    const pane=e.target.closest('[data-pane]')?.dataset.pane;
    if(pane)showPane(pane);
  };
  function resetDisplay(){
    linkage.reset();linkage.closeDetails(false);
    chatEnd=traceFocus=undefined;linkageRound=null;view='linkage';
    delete $('lab-round').dataset.key;delete $('turn-numbers').dataset.key;
    $('lab-trace-body').replaceChildren();
    showPane('chat');
  }
  function simFrame(run,{planner:active,reset,progress,replay}){
    if(!ordinary){
      clearDeliveries();
      ordinary={state,selected,view,planner,mode,binding,linkageRound,traceFocus,chatEnd,
        input:$('lab-input').value,placeholder:$('lab-input').placeholder,status:$('lab-chat-status').textContent};
      root.classList.add('sim-active');
      $('sim-session').hidden=$('sim-mobile').hidden=$('sim-panel').hidden=false;
    }
    const {sim}=run;
    if(reset){
      resetDisplay();
      $('lab-input').value='';
      $('lab-storage').hidden=true;
      const flow=run.flows[0];binding={graph:flow.graph,id:flow.bound?flow.source:''};
      $('lab-chat-title').textContent=replay?'重播实验':sim.manual?'手动接管':'模拟客户';
      $('lab-chat-caption').textContent=sim.card.name;
      lastSimPlan=run.planLog.at(-1)?.id||0;
      seg('lab-modes','mode',sim.mode);
      $('lab-chat-status').textContent=sim.mode==='model'?'已接管。手动发送将调用模型，可能产生费用。':'人工分支保留原记录，不再自动发送。';
    }
    planner=active;mode=sim.mode;pending=progress||null;
    state=progress?{...run,memory:planner.snapshot,planLog:planner.log,cases:planner.cases}:run;
    selected=currentRound()||undefined;
    if(progress)linkageRound=null;
    $('lab-compose').hidden=replay||!sim.manual;
    renderChat();renderTrace();controls();
    if(!replay)pulsePlans(state.planLog);
  }
  function simStage(event,current){
    if(!pending)return;
    pending.events.push(event);
    state.memory=current.snapshot;state.planLog=current.log;state.cases=current.cases;
    renderTrace();pulsePlans(current.log);linkage.pulse(executionTransfer(event,pending.round));
  }
  function restoreOrdinary(){
    resetDisplay();pending=null;
    ({state,selected,view,planner,mode,binding,linkageRound,traceFocus,chatEnd}=ordinary);
    $('lab-input').value=ordinary.input;$('lab-input').placeholder=ordinary.placeholder;
    $('lab-chat-status').textContent=ordinary.status;
    $('lab-input').disabled=false;$('lab-evaluate').disabled=false;$('lab-compose').hidden=false;
    $('sim-session').hidden=$('sim-mobile').hidden=$('sim-panel').hidden=true;
    $('lab-chat-title').textContent='多场景对话';
    root.classList.remove('sim-active');
    ordinary=null;seg('lab-modes','mode',mode);sceneControls.change(sceneControls.options().entry);
    state.turns.forEach(scheduleDelivery);
    renderChat();renderTrace();controls();
  }
  async function simCompare(a,b,back){
    experiments??=await import('./dialogue-studio.js');
      if(signal.aborted)return;
    await experiments.openStudio({signal,practice,state:a,binding:{graph:a.flows[0].graph},tab:'simulation',pair:[a,b],back,retry:player.retry});
  }
  async function openSimulation(id){
    if(pending||archiving||binding.error)return;
    try{
      const {createPlayer}=await import('./dialogue-sim-player.js');
      if(signal.aborted||pending||archiving)return;
      player??=createPlayer({signal,practice,frame:simFrame,stage:simStage,restore:restoreOrdinary,trace:selectRound,compare:simCompare,selected:()=>stripTurn()?.round});
      const core=ordinary||{binding,mode};
      player.open({graph:core.binding.graph,bound:!!core.binding.id,source:core.binding.id,mode:core.mode,
        models:{planner:$('lab-planner').value,executor:$('lab-executor').value}},id);
    }catch(error){storageWarning('暂时无法打开模拟客户 · '+error.message);}
  }
  $('lab-simulate').onclick=()=>openSimulation();
  $('lab-simulate').querySelector('i').innerHTML=icon('play');
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&root.isConnected)player?.pause();},{signal});
  window.addEventListener('pagehide',()=>{if(root.isConnected)player?.pause();},{signal});
  root.addEventListener('click',e=>{
    if(e.target.closest('[data-open-guide],#lab-view,#lab-round,#turn-numbers,#lab-linkage'))player?.pause();
  },true);
  showBinding();
  if(binding.error){
    for(const control of document.querySelectorAll('#lab-compose button,#lab-input,#lab-new,#lab-modes button'))control.disabled=true;
  }else{
    sceneControls=setupScenes({send:sendExample,initial:params.get('scene'),refresh:()=>{
      if(!sceneControls)return;
      renderChat();controls();
    }});
    startPlanner();state.turns.forEach(scheduleDelivery);renderChat();renderTrace();controls();

  }
  if(!practice){

    const scenario=params.get('simulate');
    if(scenario&&!binding.error)void openSimulation(scenario);
  }

  signal.addEventListener('abort',()=>{
    clearDeliveries();controller?.abort();planner?.stop();ordinary?.planner?.stop();
    linkage.reset();
  },{once:true});
  return {turns:()=>state.turns,busy:()=>!!pending,linkage,
    async suspend(token){
      player?.pause();
      await session.settled(()=>pending||archiving||planner?.busy||loading||player?.busy(),token);
      clearDeliveries();linkage.reset();
    },
    resume(){
      if(!ordinary)state.turns.forEach(scheduleDelivery);
      linkage.rails.drawSoon();
    }
  };
}
