import {point,marker,clearMarks,markPorts,showGesture,playGesture} from './guide-gestures.js';
import {spotlight} from './guide-highlight.js';
import {lessons,connected,validReply} from './guide-lessons.js';

const find=selector=>document.querySelector(selector);
const pressed=el=>el?.getAttribute('aria-pressed')==='true';
// 用实际执行结果做检查。按钮点击、请求开始、重放过程中显示的临时内容都不算过关。
function reached(step,api,original){
  const {board,turns}=api;
  const decision=find('.trial-content[data-divergence]')?.dataset;
  switch(step.id){
    case 'snap':return board.options.mode==='snap';
    case 'wire':return connected(board.graph);
    case 'undo':return !board.back.length&&JSON.stringify(board.graph.edges)===original;
    case 'request':return validReply(turns()[0],0);
    case 'order':return validReply(turns()[1],1);
    case 'fork':return find('#trial-dialog[open] [data-kind=flow]');
    case 'flow':return pressed(find(step.target))&&find('[data-guide=limit]')?.value==='100';
    case 'limit':case 'sample':return find(step.target)?.value===step.value;
    case 'compare':return decision?.divergence==='risk'&&decision.routeA==='out'&&decision.routeB==='else'&&find('.trial-map');
    case 'trace':return find('.path-field[data-field=amount]');
    case 'amount':return pressed(find(step.target))&&find('.lab-exchange[data-round="1"].is-origin')&&
      find('.path-source blockquote')?.textContent===turns()[0].input&&find('.path-map [data-node=risk].inspected');
    case 'evaluate':return find('#trial-dialog[open] [data-guide=sample]');
    case 'run':return find('[data-sample=priority] .pass[data-side=A][data-rounds="4"]')&&
      find('[data-sample=priority] .pass[data-side=B][data-rounds="3"]');
    case 'result':return decision?.divergence==='@read'&&decision.routeA==='order'&&decision.routeB==='amount';
  }
}

const endpoint=el=>({id:el.closest('.node').dataset.id,dir:el.dataset.dir,key:el.dataset.key});
const reducedMotion=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;

// 只把示范的手势交给特效层，不改动指针捕获、图数据或撤销栈。
function previewWire(board,start,end){
  const a=point(start),b=point(end),box=board.canvas.getBoundingClientRect();
  const reduced=reducedMotion();
  const from=performance.now(),effects=board.effects;
  let frame;
  function stop(){cancelAnimationFrame(frame);effects.preview=null;effects.schedule();}
  function draw(time){
    if(time-from>2100||board.gesture){stop();return;}
    const t=reduced?1:Math.min(1,(time-from)/1450);
    const p=board.world({x:a.x+(b.x-a.x)*t-box.left,y:a.y+(b.y-a.y)*t-box.top});
    effects.preview={type:'wire',moved:true,origin:endpoint(start),point:p,approach:endpoint(end),match:t>.87?endpoint(end):null};
    effects.schedule();
    if(!reduced)frame=requestAnimationFrame(draw);
  }
  draw(from);
  const timeout=reduced?setTimeout(stop,1800):null;
  return ()=>{clearTimeout(timeout);stop();};
}
function demonstrate(start,once=false){
  const a=point(start),b=point(start);
  a.x-=Math.min(68,a.x-12);a.y+=a.y<innerHeight/2?40:-40;
  const hand=marker('guide-hand',b);
  if(reducedMotion()){
    setTimeout(()=>hand.remove(),once?260:1800);return;
  }
  const from='translate('+(a.x-b.x)+'px,'+(a.y-b.y)+'px)';
  hand.animate([{transform:from},{transform:from+' scale(.7)',offset:.24},
    {transform:'translate(0,0) scale(.75)',offset:.8},{transform:'scale(1)'}],
    {duration:once?620:1350,easing:'ease-in-out',iterations:once?1:2}).onfinish=()=>hand.remove();
}

const resolve=selector=>selector?find(selector):null;
const closeButtons='#sim-close,#trial-close,#close-play,#subflow-close,#release-close,#break-close';
const openDialog=()=>find('dialog[open]');
const formField='input,textarea,select';
const controls='button,select,input,textarea,summary,[tabindex],a';
// 课程结束后允许继续看输出、切换快照或试播。保持正式会话操作、外链和模型配置不可用。
const reviewAreas=[
  '.path-map','.path-field','#lab-linkage','.trial-controls','.trial-canvas','.trial-details',
  '.trial-content input[type=range]','.trial-map','#archive-work','#refund-inspector','#lab-record',
  '#subflow-view','#subflow-pick','#batch-rows','#release-result details',
  '[data-layout=nodes] #lab-panel','[data-layout=effects] .fx-panel',
  '[data-layout=tools] #studio-content','[data-layout=tools] #studio-controls'
].join(',');
const reviewable=el=>!el.closest('a')&&!!el.closest(reviewAreas);

export async function startTour(guide,api){
  const {id,coach}=guide,lesson=lessons[id],{steps}=lesson;
  const {board}=api,original=JSON.stringify(board?.graph.edges);
  const lifetime=new AbortController(),signal=lifetime.signal;
  api.signal=signal;api.data={};
  const listen=(type,fn)=>document.addEventListener(type,event=>{
    if(!coach.contains(event.target))fn(event);
  },{capture:true,signal});
  const skipped=[...guide.checkpoint.skipped];
  let n=0,restoreTo=guide.checkpoint.step,step,target,end,area,waiting=false,timer,resize,stopPreview;
  let advanceTimer=0,acting=false,gestureStarted=false;
  const highlight=spotlight(coach,signal);
  guide.shutdown=()=>{lifetime.abort();clear();};
  function stopDemo(){
    clearTimeout(advanceTimer);advanceTimer=0;acting=false;
    stopPreview?.();stopPreview=null;
    find('.guide-hand')?.remove();
  }
  function takeOver(){
    if(acting)guide.busy(false);
    stopDemo();
  }
  function clear(){
    stopDemo();clearTimeout(timer);cancelAnimationFrame(resize);clearMarks();
    area?.classList.remove('guide-focus');end?.classList.remove('guide-focus');
  }
  function fail(reason){
    if(!signal.aborted)guide.fail(reason||'示例没有产生预期的结果。请重试这一步。');
  }
  const root=document.documentElement;
  root.dataset.lesson=id;root.dataset.layout=lesson.layout;
  const entry=find('.guide-entry');
  entry.disabled=false;entry.title='暂停练习，返回教程中心';
  if(board){
    board.guided=true;
    if(board.refund)find('#refund-follow').checked=false;
    board.fit();
  }
  await lesson.prepare?.(api);
  // 等工作区的 ResizeObserver 完成首次适配，避免把触屏提示画在旧视口坐标上。
  if(board)await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(signal.aborted)return;
  function identify(){
    target=resolve(step.target);end=resolve(step.end);
    area=resolve(step.area)||target;
    if(!target||target.disabled||!target.getClientRects().length||step.end&&!end)return false;
    if(step.gesture){
      const line=step.gesture.kind==='edge'?target:resolve(step.gesture.to);
      if(step.gesture.to&&!line)return false;
      if(line?.matches('.edge')&&!line.querySelector('.body')?.getAttribute('d'))return false;
    }
    return true;
  }
  function restrict(){
    // 只让当前操作进入键盘顺序，不让 Tab 改动旁边的模板、模型或样本。
    for(const el of document.querySelectorAll(controls)){
      if(coach.contains(el))continue;
      const active=(step?area.contains(el)||el===end:reviewable(el))||el.matches(closeButtons);
      el.tabIndex=active?0:-1;
      if(el.matches(formField))el.inert=!active;
    }
  }
  function zoomToTarget(){
    if(!board||!step?.gesture||board.gesture)return;
    const item=target.closest('.node,.edge');
    if(!item||!['edge','point','double'].includes(step.gesture.kind))return;
    const ids=item.dataset.edge?[item.dataset.from,item.dataset.to]:[item.dataset.id];
    const small=ids.some(key=>board.nodeViews.get(key)?.getBoundingClientRect().width<102);
    if(small||api.zoomed){
      board.fit(ids.map(key=>board.graph.byId.get(key)),true);
      api.zoomed=true;
    }
  }
  function locate(resetHint=true){
    if(!step||waiting||acting||signal.aborted)return;
    stopDemo();clearMarks();
    if(!target?.isConnected||!area?.isConnected){
      if(!identify()){fail('操作区域已更新，请重试本步。');return;}
      restrict();
    }
    if(end){
      board.canvas.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      if(!board.gesture)board.fit();
      markPorts(target,end);
    }else if(step.gesture){
      zoomToTarget();
      board.canvas.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      if(!board.gesture)showGesture(board,target,step.gesture);
    }else{
      area.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    }
    area.classList.add('guide-focus');end?.classList.add('guide-focus');
    if(resetHint&&(!target.matches('input,textarea')||matchMedia('(pointer:fine)').matches))
      target.focus?.({preventScroll:true});
    if(resetHint)guide.hint();
    highlight(area);
  }
  // 手势预览不改图。「下一步」用真实画布的手势处理器提交，真人接手会取消动画。
  function demo(advance=false){
    if(!step||waiting||acting||board?.gesture)return;
    locate();
    if(signal.aborted)return;
    if(advance){acting=true;guide.busy(true);}
    if(step.gesture){
      stopPreview=playGesture(board,target,step.gesture,{preview:!advance,done:()=>{
        acting=false;if(advance)check();
      }});
      return;
    }
    if(end)stopPreview=previewWire(board,target,end);
    else demonstrate(target,advance);
    if(!advance){
      if(step.id==='limit')guide.hint('选中阈值框中的数字，换成 220。');
      if(step.id==='sample')guide.hint('在样本范围里选「客户按所问字段回答」，或点「下一步」自动选择。');
      return;
    }
    const delay=reducedMotion()?260:end?1760:580;
    advanceTimer=setTimeout(()=>{
      if(step.id==='limit'&&!reducedMotion()){
        let i=0;
        const typeDigit=()=>{
          target.value=step.value.slice(0,++i);
          advanceTimer=setTimeout(i<step.value.length?typeDigit:perform,160);
        };
        typeDigit();
      }else perform();
    },delay);
  }
  function perform(){
    if(signal.aborted)return;
    stopDemo();
    try{
      if(!target.isConnected&&!identify()){fail('这一步的操作位置发生了变化。');return;}
      if(end){
        board.cancelGesture();
        board.tapPort(endpoint(target));board.tapPort(endpoint(end));check();
      }else if(step.gesture){
        playGesture(board,target,step.gesture,{instant:true,done:check});
      }else if(step.value!==undefined){
        target.value=step.value;
        target.dispatchEvent(new Event('input',{bubbles:true}));
        target.dispatchEvent(new Event('change',{bubbles:true}));
        check();
      }else{
        target.click();check();
      }
    }catch(error){fail(error.message);}
  }
  function skip(){
    if(waiting||acting||!step)return;
    if(!skipped.includes(n))skipped.push(n);
    restoreTo=n+1;perform();
  }
  function finish(){
    restrict();
    guide.display(n,skipped);
    const result=resolve(lesson.result)||find(id==='memory'?'.path-source':'.trial-grid');
    result?.scrollIntoView({block:'center',behavior:'instant'});
    highlight(result||target,true);
    coach.querySelector('.guide-primary')?.focus({preventScroll:true});
  }
  function enter(warning){
    clear();waiting=true;gestureStarted=false;
    step=steps[n];
    if(!step){root.dataset.step='done';finish();return;}
    if(api.zoomed&&(!step.gesture||!['edge','point','double'].includes(step.gesture.kind))){board.fit();api.zoomed=false;}
    if(step.end||step.recover)api.backDepth=board.back.length;
    if(board&&(step.gesture||step.end))board.canvas.scrollIntoView({block:'center',behavior:'instant'});
    step.prepare?.(api);
    if(typeof step.value==='function')step={...step,value:step.value(api)};
    // 弹窗、动态工具和节点参数可能晚于上一步的业务结果绘制。
    const start=performance.now();
    function ready(){
      if(signal.aborted)return;
      try{
        if(board?.busy||!identify()){
          if(performance.now()-start>4500){fail('没找到「'+step.next+'」的操作位置，请重试本步。');return;}
          timer=setTimeout(ready,50);return;
        }
        waiting=false;
        if(guide.review&&n>=restoreTo&&!guide.review.includes(n)){
          guide.busy(true);guide.hint('正在还原已完成的步骤…');restoreTo=n+1;
        }
        if(n<restoreTo){perform();return;}
        restrict();
        // 目标、文案和按钮在同一帧切换，画布适配期间不能误按上一步的按钮。
        root.dataset.step=step.id;
        guide.display(n,skipped,{locate,demo,skip,next:()=>demo(true)});
        locate();
        if(warning&&!signal.aborted)guide.hint(warning,true);
      }catch(error){fail(error.message);}
    }
    // 关闭画布特效或工具弹窗时，顶栏高度会改变。等画布适配新尺寸再提示手势落点。
    if((step.gesture||step.end)&&n>=restoreTo){
      resize=requestAnimationFrame(()=>{resize=requestAnimationFrame(ready);});
    }else ready();
  }
  function retryHint(text){
    waiting=false;guide.busy(false);guide.hint(text||step.retry||step.help,true);
  }
  async function missedWire(){
    board.dismissDrop();
    if(board.back.length>api.backDepth){
      await board.undo();
      if(signal.aborted)return;
      enter('接到了其他端口，已帮你撤销。试试从 ① 拖到 ②。');
    }else{
      waiting=false;guide.busy(false);
      guide.hint(board.pending?'已选中一个端口，点另一个高亮端口完成连线。':'还没接上，试试依次点 ① 和 ②。');
    }
  }
  function inputHint(){
    if(step.id==='limit')return '这里要填 220。申请金额是 180 元，填在这里的是核验阈值。';
    if(step.id==='sample')return '已选「'+target.selectedOptions[0].text+'」。点「下一步 · 选用本课样本」切换到本课的 1 组。';
    return step.retry||step.help;
  }
  // 仅在操作后等待异步提交，空闲时不轮询画布。
  function check(){
    if(!step||waiting||signal.aborted)return;
    waiting=true;guide.busy(true);
    const started=performance.now();
    let announced=false;
    const test=async()=>{
      if(signal.aborted)return;
      try{
        const elapsed=performance.now()-started;
        const busy=api.busy?.()||board?.busy||board?.autosave?.loading;
        const passed=!busy&&(step.test?step.test(api,target):reached(step,api,original));
        if(passed){
          n++;
          if(step.hold&&n>restoreTo)timer=setTimeout(enter,step.hold);
          else enter();
          return;
        }
        if(!busy&&end){await missedWire();return;}
        if(!busy&&step.value!==undefined&&target.value!==step.value&&!step.flexible){retryHint(inputHint());return;}
        if(!busy&&step.gesture&&elapsed>(step.grace??170)){
          if(n<restoreTo){fail('未能重建上一步手势，请重新开始本课。');return;}
          // 撤销会重建节点与 SVG。等新连线路径画好以后，再绑定目标和提示圈。
          await step.recover?.(api);
          if(!signal.aborted)enter(step.retry||step.help);
          return;
        }
        const issue=find('#trial-notice.bad:not([hidden])'),last=api.turns?.().at(-1);
        if(issue||last?.failed||elapsed>(step.timeout??12000)){
          fail(issue?.textContent||last?.events.find(e=>e.id==='error')?.summary||
            '「'+step.next+'」没有得到预期结果。请重试本步。');return;
        }
        // 镜头飞行等短动画有自己的反馈，此时换文案会改动练习区高度和动画中心。
        if(n>=restoreTo&&!announced&&elapsed>800){
          guide.hint(step.pending||'正在运行本地示例，等结果出来后继续…');announced=true;
        }
        timer=setTimeout(test,55);
      }catch(error){fail(error.message);}
    };
    timer=setTimeout(test,0);
  }

  function allowed(e){
    if(!step)return false;
    if(step.gesture&&target===board.canvas)return board.canvas.contains(e.target)&&!e.target.closest('.tool-dock,.zoom-dock,.edit-tools');
    if(step.gesture&&target.matches('.node-content')&&!e.target.closest('.port,.subflow-open'))
      return target.closest('.node')===e.target.closest('.node');
    return area?.contains(e.target)||end?.contains(e.target);
  }
  function block(e){e.preventDefault();e.stopImmediatePropagation();}
  function closePanel(){
    if(!step){guide.exit();return;}
    const at=steps.slice(0,n+1).findLastIndex(item=>item.opens);
    guide.rewind(Math.max(0,at));
  }
  function guard(e){
    if(entry.contains(e.target)){
      block(e);if(e.type==='click')guide.pause();return;
    }
    if(lesson.layout==='play'&&board.tool==='play'){
      if(e.target.closest('#play-sound')||(!step&&e.target.closest('#canvas,#leave-play')))return;
    }
    if(e.target.closest(closeButtons)&&!allowed(e)){
      block(e);if(e.type==='click')closePanel();return;
    }
    if(e.type==='pointerdown'&&allowed(e))takeOver();
    if(!step&&reviewable(e.target))return;
    if(waiting||!step||!allowed(e)){
      block(e);
      if(step&&!waiting&&e.type==='pointerdown')guide.hint(step.id==='sample'?
        '请先在样本范围里选「客户按所问字段回答」，或点「下一步」。':'先完成高亮的操作。找不到位置时，点「指给我看」。',true);
      return;
    }
    if(step.gesture){
      if(e.type==='pointerdown')gestureStarted=true;
      if(e.type==='click'&&e.target.closest('.subflow-open'))check();
      if(e.type==='click'&&!e.detail){block(e);perform();}
      return;
    }
    if(e.type==='click'&&step.value===undefined&&!end&&target.contains(e.target))check();
    if(end&&e.type==='click'&&!e.detail&&n>=restoreTo){
      // 键盘依次激活两个端口。首个端口只是在选起点，不能提前锁住下一次 Enter。
      if(board.pending)check();
      else guide.hint('已选中一个端口，按 Tab 到另一个高亮端口，再按 Enter。');
    }
  }
  listen('pointerdown',guard);listen('click',guard);
  listen('pointerup',()=>{
    if(step?.gesture?.kind==='double'&&!board.lastSubflowTap){gestureStarted=false;return;}
    if((end&&!acting)||gestureStarted){gestureStarted=false;check();}
  });
  listen('pointercancel',()=>{gestureStarted=false;});
  listen('contextmenu',block);listen('auxclick',block);listen('dblclick',e=>{if(board)block(e);});
  listen('wheel',e=>{if(board?.canvas.contains(e.target))block(e);});
  for(const type of ['input','change'])listen(type,e=>{
    if(!step||step.value===undefined||!allowed(e))return;
    // 文本框失焦时还会触发 change。重复校验会吃掉用户紧接着按的「下一步」。
    const commit=target.matches('select,input[type=range]')?'change':'input';
    if(type!==commit||e.isComposing)return;
    takeOver();
    check();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&coach.contains(e.target)){
      block(e);if(step)guide.pause();else guide.exit();
    }
    if(e.key!=='Tab')return;
    const buttons=[...coach.querySelectorAll('button:enabled')].filter(b=>b.getClientRects().length);
    buttons.sort((a,b)=>Number(!a.closest('.guide-actions'))-Number(!b.closest('.guide-actions'))||Number(a.matches('.guide-skip'))-Number(b.matches('.guide-skip')));
    const modal=openDialog();
    const fields=step?[target,end]:[...document.querySelectorAll(controls)].filter(reviewable);
    const items=[...fields.filter(el=>el&&!el.disabled&&el.getClientRects().length&&(!modal||modal.contains(el))),...buttons];
    if(!items.length)return;
    const at=items.indexOf(e.target);
    const index=at<0?(e.shiftKey?items.length-1:0):(at+(e.shiftKey?-1:1)+items.length)%items.length;
    block(e);items[index].focus({preventScroll:!!step});
  },{capture:true,signal});
  listen('keydown',e=>{
    if(allowed(e))takeOver();
    if(e.key==='Escape'){
      block(e);
      if(openDialog())closePanel();
      else if(step)guide.pause();else guide.exit();
      return;
    }
    if(!step&&reviewable(e.target))return;
    if(board&&e.key!=='Tab'&&!(allowed(e)&&e.target.matches(formField))){
      if(step?.id==='undo'&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){block(e);target.click();}
      else if(step?.gesture&&allowed(e)&&['Enter',' '].includes(e.key)){block(e);demo(true);}
      else if(!allowed(e)||!['Enter',' '].includes(e.key))block(e);
    }
  });
  // 触屏在画布与面板之间滚动时，目标圈跟随真实节点。
  listen('scroll',()=>{
    if(!step||waiting||acting||board?.gesture||!step.gesture&&!end)return;
    cancelAnimationFrame(resize);
    resize=requestAnimationFrame(()=>{
      if(!step||acting||waiting||!target.isConnected)return;
      clearMarks();
      if(end)markPorts(target,end);
      else if(step.gesture)showGesture(board,target,step.gesture);
      highlight(area);
    });
  });
  function reposition(){
    if(waiting)return;
    cancelAnimationFrame(resize);
    resize=requestAnimationFrame(()=>{if(step&&!waiting&&n>=restoreTo&&!board?.gesture)locate(false);});
  }
  window.addEventListener('resize',reposition,{signal});
  if(board){
    // 侧栏展开或底部说明换行时，内部画布也会改变尺寸，此时窗口大小可能保持不变。
    const observer=new ResizeObserver(()=>{
      if(step?.gesture||end)reposition();
    });
    observer.observe(board.canvas);
    signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  }
  enter();
}
