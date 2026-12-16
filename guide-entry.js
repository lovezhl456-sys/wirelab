// 练习有独立的存储与生命周期。异步操作持有启动时的会话，退出后也不能改写普通数据。
function transientStore(){
  const values=new Map();
  return {
    getItem:key=>values.get(key)??null,
    setItem:(key,value)=>values.set(key,String(value)),
    removeItem:key=>values.delete(key)
  };
}
export function session(course='',refund=false){
  const life=new AbortController();
  const local=course&&transientStore(),view=course&&transientStore();
  async function settled(busy,signal){
    while(busy()){
      signal.throwIfAborted();
      await new Promise(resolve=>setTimeout(resolve,35));
    }
    signal.throwIfAborted();
  }
  return {course,fixtures:new Map(),signal:life.signal,close:()=>life.abort(),settled,
    params:new URLSearchParams(course?refund?'flow=refund':'':globalThis.location?.search),
    local:()=>local||globalThis.localStorage,view:()=>view||globalThis.sessionStorage};
}
export let practice='';
let current;
export function activate(next){current=next;practice=next.course;}
const standalone=new Map();
export const fixtureStore=()=>current?.fixtures||standalone;

export function enableGuide(preferred,workspace){
  const entry=document.querySelector('[data-open-guide]');
  entry.disabled=false;
  async function launch(trigger,course){
    if(!trigger||trigger.disabled||practice)return;
    trigger.disabled=true;
    try{
      const {openGuide}=await import('./guide.js');
      trigger.disabled=false;
      openGuide(preferred,trigger,course,workspace);
    }catch(error){
      trigger.textContent='重试加载教程';
      trigger.title=error.message;
    }finally{trigger.disabled=false;}
  }
  document.addEventListener('click',event=>launch(event.target.closest('[data-open-guide]')));
  const url=new URL(location.href);
  const course=url.searchParams.get('tutorial');
  if(course){
    url.searchParams.delete('tutorial');
    history.replaceState(history.state,'',url);
    launch(entry,course);
  }
}
