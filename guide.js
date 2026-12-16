import {lessons,topics,levels,courseOrder,progressKey,readProgress} from './guide-lessons.js';
import {icon} from './icons.js';

const cache=new Map();
const read=id=>cache.get(id)||readProgress(id,{getItem:key=>localStorage.getItem(key)});
const recentKey='wirelab.tutorial.recent';
function latest(){
  try{return localStorage.getItem(recentKey);}catch{return null;}
}
function save(id,p){
  cache.set(id,p);
  try{
    localStorage.setItem(progressKey(id),JSON.stringify(p));
    if(p.step&&p.step<lessons[id].steps.length&&latest()!==id)localStorage.setItem(recentKey,id);
    return true;
  }catch{return false;}
}
window.addEventListener('storage',e=>{
  if(!e.key||e.key.startsWith(progressKey('')))cache.clear();
});
function el(tag,text,cls){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
function button(text,action,cls){
  const b=el('button',text,cls);b.type='button';b.onclick=action;return b;
}
function glyph(name){
  const i=el('i');i.innerHTML=icon(name);return i;
}
function closeButton(action){
  const b=button('×',action,'guide-close');b.setAttribute('aria-label','退出教程');return b;
}
function progress(n,total){
  const meter=el('progress');meter.max=total;meter.value=n;
  meter.setAttribute('aria-label','已完成 '+n+' / '+total+' 步');
  return meter;
}

export function openGuide(preferred,trigger,course,workspace){
  const initialLevel=/^P[0-2]$/.test(course)?course:'';
  if(initialLevel||course==='center')course=null;
  if(course&&!Object.hasOwn(lessons,course))return;
  if(document.getElementById('guide-window'))return;
  const dialog=el('dialog');
  dialog.id='guide-window';dialog.setAttribute('aria-labelledby','guide-title');
  const order=courseOrder(preferred);
  let dispose=()=>{};
  function exit(){
    dispose();dialog.close();dialog.remove();
    document.documentElement.classList.remove('guide-open');
    const origin=trigger.isConnected?trigger:document.querySelector('.guide-entry');
    origin?.focus({preventScroll:true});
  }
  dialog.oncancel=e=>{e.preventDefault();exit();};
  dialog.onkeydown=event=>{
    if(event.key!=='Tab')return;
    const items=[...dialog.querySelectorAll('button:enabled,input:enabled,select:enabled')].filter(el=>el.getClientRects().length);
    const first=items[0],last=items.at(-1);
    if(event.target!==(event.shiftKey?first:last))return;
    event.preventDefault();(event.shiftKey?last:first).focus();
  };
  let category='',level=initialLevel,filter='',query='',last=latest()||preferred;
  const progressOf=id=>{
    const p=read(id),total=lessons[id].steps.length,complete=p.step-p.skipped.length;
    const state=complete===total?'done':p.step===total?'skipped':p.step?'active':'new';
    return {...p,complete,total,state};
  };
  function openCourse(id){
    const p=progressOf(id);
    if(p.state==='skipped'){
      begin(id,{step:Math.min(...p.skipped),skipped:[]},p.skipped);
      return;
    }
    begin(id,p.state==='active'?p:{step:0,skipped:[]});
  }
  function menu(){
    dispose();
    dispose=()=>{};
    if(!dialog.isConnected)document.body.append(dialog);
    document.documentElement.classList.add('guide-open');
    dialog.className='guide-menu';
    const history=new Map(order.map(id=>[id,progressOf(id)]));
    const finished=ids=>ids.filter(id=>history.get(id).state==='done').length;
    const head=el('header'),heading=el('div'),title=el('h2','教程中心');
    title.id='guide-title';
    heading.append(el('small','WIRELAB　/　LEARN'),title);
    const total=finished(order),stats=el('div',null,'guide-stats');
    stats.append(el('span','已完成 '+total+' / '+order.length+' 课'),progress(total,order.length));
    head.append(heading,stats,closeButton(exit));

    const body=el('div',null,'guide-library'),side=el('nav'),main=el('section',null,'guide-results');
    side.setAttribute('aria-label','课程主题');
    const filters=el('div',null,'guide-filters'),search=el('input'),state=el('select');
    search.type='search';search.placeholder='搜课程、操作或节点';search.value=query;
    search.setAttribute('aria-label','搜索课程');
    state.setAttribute('aria-label','学习状态');
    for(const [value,label] of [['','全部进度'],['active','继续学习'],['new','未开始'],['skipped','待补练'],['done','已完成']])
      state.add(new Option(label,value));
    state.value=filter;
    const grid=el('div',null,'guide-courses'),list=el('div',null,'guide-list');
    const headingRow=el('div',null,'guide-results-head'),summary=el('strong');
    summary.setAttribute('role','status');
    const reset=button('清除筛选',()=>{
      query=filter=category=level=search.value=state.value='';render();
    });
    headingRow.append(summary,reset);filters.append(search,state);
    const banner=button('',null,'guide-feature');
    const tabs=[];
    function tab(label,iconName,ids,topic='',group=''){
      const b=button('',()=>{category=topic;level=group;render();});
      b.dataset.topic=topic||group||'all';
      b.append(glyph(iconName),el('span',label),el('small',finished(ids)+'/'+ids.length));
      tabs.push({b,topic,group});side.append(b);
    }
    tab('全部课程','book',order);
    for(const [i,label] of levels.entries()){
      const ids=order.filter(id=>lessons[id].level===i);
      if(!ids.length)continue;
      side.append(el('small','P'+i+'　'+label));
      for(const [topic,[name,iconName]] of Object.entries(topics)){
        const group=ids.filter(id=>lessons[id].topic===topic);
        if(group.length)tab(name,iconName,group,topic);
      }
    }
    const grade=el('div',null,'guide-levels');
    for(const [i,label] of ['不限难度',...levels].entries()){
      const key=i?'P'+(i-1):'';
      const b=button(key?key+' '+label:label,()=>{category='';level=key;render();});
      b.dataset.level=key;grade.append(b);
    }
    const note=el('p','练习使用独立示例。在正式界面点高亮处操作，或点「下一步」自动演示。','guide-note');
    note.prepend(glyph('book'));
    const matches=(id)=>{
      const item=lessons[id];
      if(category&&item.topic!==category||level&&'P'+item.level!==level||filter&&history.get(id).state!==filter)return false;
      if(!query.trim())return true;
      const text=[item.title,item.intro,topics[item.topic][0],item.keywords||'',...item.steps.flatMap(s=>[s.title,s.next,s.help])].join(' ').toLowerCase();
      return query.toLowerCase().trim().split(/\s+/).every(key=>text.includes(key));
    };
    function card(id){
      const lesson=lessons[id],p=history.get(id);
      const b=button('',()=>openCourse(id));
      b.dataset.course=id;b.dataset.progress=p.state;
      b.style.setProperty('--course','var(--'+lesson.color+')');
      const meta=el('div'),tail=el('div');
      meta.append(glyph(lesson.icon),el('span',topics[lesson.topic][0]),el('small','P'+lesson.level));
      const label={done:'已完成 · 重练',active:'继续第 '+(p.step+1)+' 步',skipped:'待补练 '+p.skipped.length+' 步',new:'开始'}[p.state];
      tail.append(el('span',p.total+' 步 · 约 '+lesson.time),el('strong',label+' →'));
      b.append(meta,el('h3',lesson.title),el('p',lesson.intro),tail,progress(p.complete,p.total));
      return b;
    }
    function render(){
      const ids=order.filter(matches);
      for(const {b,topic,group} of tabs)b.setAttribute('aria-pressed',String(topic===category&&group===level));
      for(const b of grade.children)b.setAttribute('aria-pressed',String(b.dataset.level===level));
      reset.hidden=!category&&!filter&&!query&&!level;
      summary.textContent=(category?topics[category][0]:level||'全部课程')+' · '+ids.length+' 课';
      const active=ids.filter(id=>history.get(id).state==='active');
      const choice=active.includes(last)?last:active[0]||ids.find(id=>history.get(id).state!=='done');
      banner.hidden=!!query||!!filter||!!category||!!level||!choice;
      if(!banner.hidden){
        const item=lessons[choice],p=history.get(choice),intro=el('div');
        intro.append(el('small',p.state==='active'?'继续学习　/　第 '+(p.step+1)+' 步':'推荐练习　/　'+topics[item.topic][0]),
          el('h3',item.title),el('p',p.state==='active'?item.steps[p.step].title:item.intro));
        banner.replaceChildren(intro,el('span',(p.state==='active'?'继续练习':'去练习')+' →'));
        banner.onclick=()=>openCourse(choice);
      }
      grid.replaceChildren(...ids.map(card));
      if(!ids.length)grid.append(el('p','这里还没有匹配的课程。试试其他关键词，或清除筛选。','guide-empty'));
      list.scrollTop=0;
    }
    search.oninput=()=>{query=search.value;render();};
    state.onchange=()=>{filter=state.value;render();};
    list.append(banner,headingRow,grid);main.append(filters,grade,list,note);body.append(side,main);
    dialog.replaceChildren(head,body);render();
    if(!dialog.open)dialog.showModal();
    if(dialog.open){
      const current=grid.querySelector('[data-course="'+last+'"]');
      (current||search).focus({preventScroll:true});
      current?.scrollIntoView({block:'nearest'});
    }
  }
  function begin(id,checkpoint,review){
    dispose();last=id;
    dialog.close();dialog.remove();document.documentElement.classList.remove('guide-open');
    const life=new AbortController(),{signal}=life;
    const preparation=new AbortController();
    const coach=el('aside',null,'guide-session');
    coach.id='guide-window';coach.setAttribute('aria-label','操作引导');
    coach.style.setProperty('--course','var(--'+lessons[id].color+')');
    const lesson=lessons[id],total=lesson.steps.length;
    let p={step:checkpoint.step,skipped:[...checkpoint.skipped]};
    // 补练只把未完成的步骤交给学员，已完成的部分按原样重建。
    const progressToSave=()=>review?{step:total,skipped:[...p.skipped,...review.filter(i=>i>=p.step)]}:p;
    let saved=save(id,progressToSave()),timer;
    const header=el('header'),footer=el('footer'),title=el('h2',lesson.title);
    title.id='guide-title';
    const restart=()=>begin(id,{step:0,skipped:[]});
    const retry=()=>begin(id,p,review);
    const stop=button('暂停',menu);
    stop.title='暂停教程，回到课程目录';
    stop.prepend(glyph('pause'));
    const badge=el('span',review?'补练':'练习','guide-badge');
    badge.title='本课使用临时数据，退出后回到原工作区';
    const reset=button('重来',restart);
    coach.addEventListener('click',event=>event.stopPropagation());
    header.append(badge,title,reset,stop,closeButton(exit));
    const count=el('span',null,'guide-count'),copy=el('div',null,'guide-copy');
    const headline=el('h3'),text=el('p'),tools=el('div',null,'guide-actions');
    const storage=el('small','进度仅在当前页面保留');
    storage.hidden=saved;
    copy.setAttribute('role','status');copy.setAttribute('aria-live','polite');
    copy.append(headline,text,storage);
    const track=el('div',null,'guide-track');
    const progressBar=progress(0,total);
    track.append(progressBar);
    footer.append(count,copy,tools);
    coach.append(header,track,footer);(document.querySelector('dialog:modal')||document.body).append(coach);
    coach.dataset.loading='true';
    reset.disabled=true;
    // 载入另一张正式页面或恢复进度时，原控件可能还在屏幕上。只接受引导卡上的操作。
    function protect(event){
      if(!event.isTrusted||!coach.dataset.loading&&!coach.dataset.error)return;
      const key=event.type==='keydown'&&event.key;
      if(key==='Escape'){
        event.preventDefault();event.stopImmediatePropagation();exit();return;
      }
      if(key==='Tab'){
        const items=[...coach.querySelectorAll('button:enabled')];
        const i=items.indexOf(event.target);
        items[(i+(event.shiftKey?-1:1)+items.length)%items.length]?.focus();
      }else if(coach.contains(event.target))return;
      event.preventDefault();event.stopImmediatePropagation();
    }
    // 恢复示例消息会由业务代码调用 requestSubmit，不能拦截它派发的 submit。
    for(const type of ['pointerdown','click','auxclick','keydown','contextmenu'])
      window.addEventListener(type,protect,{capture:true,signal});
    function message(title,description,isError=false){
      headline.textContent=title;text.textContent=description;
      footer.classList.toggle('guide-error',isError);
    }
    function report(n){
      count.textContent=Math.min(total,n+1)+' / '+total;
      const record=progressToSave();
      progressBar.value=record.step-record.skipped.length;
      progressBar.setAttribute('aria-label','已完成 '+progressBar.value+' / '+total+' 步');
    }
    function fail(reason){
      if(signal.aborted||coach.dataset.error)return;
      preparation.abort();clearTimeout(timer);guide.shutdown?.();
      delete coach.dataset.loading;coach.dataset.error='true';reset.disabled=false;
      tools.removeAttribute('aria-busy');
      message('这一步没有完成',reason||'练习尚未就绪，请重试。',true);
      tools.replaceChildren(button('重试本步',retry,'guide-primary'),button('课程目录',menu));
      tools.firstChild.focus({preventScroll:true});
    }
    function done(){
      const skipped=p.skipped.length;
      stop.hidden=true;tools.removeAttribute('aria-busy');
      message(skipped?'已看完 · '+skipped+' 步待补练':'完成了！'+lesson.title,lesson.finish);
      footer.classList.add('guide-finished');
      const index=order.indexOf(id);
      const follow=[...order.slice(index+1),...order.slice(0,index)].find(key=>lessons[key].topic===lesson.topic&&progressOf(key).state!=='done');
      tools.replaceChildren(button('课程目录',menu));
      if(follow&&!skipped){
        const more=button('下一课 →',()=>openCourse(follow));more.title=lessons[follow].title;tools.append(more);
      }
      tools.append(button(skipped?'重新练习':'返回工作区',skipped?restart:exit,'guide-primary'));
    }
    function display(n,skipped,api){
      if(signal.aborted)return;
      clearTimeout(timer);delete coach.dataset.loading;reset.disabled=false;
      p={step:n,skipped:[...skipped]};saved=save(id,progressToSave());storage.hidden=saved;
      report(n);
      if(n===total){done();return;}
      const step=lesson.steps[n];
      message(step.title,step.help);
      const locate=button('指给我看',()=>api.locate());
      const demo=button('演示一次',()=>api.demo());
      demo.prepend(glyph('play'));
      const skip=button('跳过',()=>api.skip(),'guide-skip');
      const next=button('下一步 · '+step.next,()=>api.next(),'guide-primary guide-next');
      demo.title='只看操作提示，停在这一步';
      next.title='演示并完成当前操作';
      tools.replaceChildren(skip,locate,demo,next);
      tools.removeAttribute('aria-busy');
    }
    const guide={
      id,coach,checkpoint:p,review,display,fail,exit,pause:menu,
      busy:value=>{
        tools.setAttribute('aria-busy',String(value));
        for(const b of tools.children)b.disabled=value;
      },
      rewind:n=>begin(id,{step:n,skipped:p.skipped.filter(v=>v<n)},review),
      hint:(msg,warning=false)=>{
        if(signal.aborted||p.step===total)return;
        const step=lesson.steps[p.step];message(step.title,msg||step.help,warning);
      }
    };
    dispose=()=>{
      life.abort();preparation.abort();clearTimeout(timer);guide.shutdown?.();coach.remove();
      const root=document.documentElement;
      delete root.dataset.lesson;delete root.dataset.layout;delete root.dataset.step;
      workspace.leave();
    };
    report(p.step);
    message(lesson.title,p.step?'正在恢复练习进度…':'正在准备示例，原工作区将完整保留。');
    timer=setTimeout(()=>fail('准备时间较长。请检查本地服务或稍后重试。'),p.step?60000:20000);
    stop.focus({preventScroll:true});
    async function start(){
      const [{startTour},api]=await Promise.all([
        import('./guide-runner.js'),workspace.enter(id,lesson,preparation.signal,coach)
      ]);
      if(!signal.aborted&&!coach.dataset.error)await startTour(guide,api);
    }
    start().catch(error=>fail(error.message));
  }
  if(course){
    const progress=read(course);
    if(progress.step<lessons[course].steps.length){last=course;openCourse(course);return;}
  }
  menu();
  const focus=dialog.querySelector(course?'[data-course="'+course+'"]':'[data-course]');
  focus?.focus({preventScroll:true});
  if(course)focus.scrollIntoView({block:'nearest'});
}
