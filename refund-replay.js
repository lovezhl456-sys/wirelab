import {edgeKey,rootScope,portName,sameRoute} from './refund-archive.js';

export function toggleRunPick(picks,id){
  const index=picks.indexOf(id);
  if(index>=0)picks.splice(index,1);
  else if(picks.length===2)picks[1]=id;
  else picks.push(id);
}
function stepsOf(run){
  if(run.timeline?.length||Object.keys(run.pending||{}).length)return [...(run.timeline||[]),...Object.values(run.pending||{}).map(s=>({...s,status:['stopped','error'].includes(run.state)?'已停止':s.status}))];
  // 早期历史只有实际发出的连线。可以重放这些出口，输入输出一律标为未记录。
  const steps=[];
  const events=run.events?.length?run.events:Object.entries(run.scopes).flatMap(([scope,g])=>g.used.map(id=>[scope,id]));
  for(const [scope,id] of events){
    const graph=run.scopes[scope],e=graph?.edges.find(edge=>edge.id===id);if(!e)continue;
    let s=steps.at(-1);
    if(!s||s.scope!==scope||s.node!==e.from||s.port!==e.fromPort){
      const n=graph.nodes.find(n=>n.id===e.from),choice=graph.choices?.[e.from];
      s={scope,node:e.from,kind:'node',legacy:true,port:e.fromPort,status:'已记录出线',sent:[],
        why:choice?.reason||'已记录出口「'+portName(n,e.fromPort)+'」'};steps.push(s);
    }
    s.sent.push(id);
  }
  return steps;
}
export const visitKey=step=>JSON.stringify([step.scope,step.node,step.kind,step.round||0]);
function keyed(steps,identify){
  const seen=new Map();
  return steps.map(step=>{
    const base=identify(step),i=seen.get(base)||0;
    seen.set(base,i+1);return {key:base+'/'+i,step};
  });
}
function routing(run,step){
  const edges=run.scopes[step.scope].edges.filter(e=>e.from===step.node);
  const sent=new Set(step.sent);
  return {selected:new Set(edges.filter(e=>(step.ports||[step.port]).includes(e.fromPort||'out')).map(edgeKey)),
    sent:new Set(edges.filter(e=>sent.has(e.id)).map(edgeKey))};
}
function splitHere(a,b,left,right){
  if(!left?.port||!right?.port)return false;
  const x=routing(a,left),y=routing(b,right);
  if((x.selected.size&&!x.sent.size)||(y.selected.size&&!y.sent.size))return false;
  return [...x.sent].some(key=>!y.selected.has(key))||[...y.sent].some(key=>!x.selected.has(key));
}
export function alignRuns(a,b,identify=visitKey){
  const left=keyed(stepsOf(a),identify),right=b?keyed(stepsOf(b),identify):[],matched=new Set(left.map(x=>x.key));
  const counterpart=new Map(right.map(x=>[x.key,x.step])),before=new Map();let gap=[];
  for(const {key,step} of right){
    if(!matched.has(key)){gap.push(step);continue;}
    before.set(key,gap);gap=[];
  }
  const frames=[];
  function add(x,y){
    const ref=x||y;frames.push({a:x,b:y,node:ref.node,scope:ref.scope,split:splitHere(a,b,x,y)});
  }
  // 共享节点按 A 的提交顺序配对。另一侧独有的步骤插在重新汇合的位置之前。
  for(const {key,step} of left){
    for(const s of before.get(key)||[])add(null,s);
    add(step,counterpart.get(key)||null);
  }
  for(const s of gap)add(null,s);
  return frames;
}
function leaves(data){
  const found=new Map();
  function visit(value,path){
    if(value!==null&&typeof value==='object'&&Object.keys(value).length){
      for(const [k,v] of Object.entries(value))visit(v,[...path,Array.isArray(value)?Number(k):k]);
      return;
    }
    const label=path.map((k,i)=>typeof k==='number'?'['+k+']':(i?'.':'')+k).join('')||'值';
    found.set(JSON.stringify(path),{label,value:JSON.stringify(value)});
  }
  if(data!==undefined)visit(data,[]);return found;
}
export function fieldRows(a,b){
  const left=leaves(a),right=leaves(b);
  return [...new Set([...left.keys(),...right.keys()])].map(k=>{
    const x=left.get(k),y=right.get(k);
    return {key:k,label:(x||y).label,a:x?.value,b:y?.value,changed:a!==undefined&&b!==undefined&&x?.value!==y?.value};
  }).sort((x,y)=>Number(y.changed)-Number(x.changed));
}
// 只比较能配对且两侧均已保存输出的步骤；另一侧尚未执行不能算字段被删除。
export function indexOutputs(frames){
  const fields=new Map(),changes=new Map();let comparable=0;
  frames.forEach(({a,b},i)=>{
    if(a?.output===undefined||b?.output===undefined)return;
    comparable++;
    for(const row of fieldRows(a.output,b.output)){
      fields.set(row.key,row.label);
      if(row.changed&&!changes.has(row.key))changes.set(row.key,i);
    }
  });
  return {fields,changes,comparable};
}
export function firstOutput(index,watched){
  let position=-1;const labels=[];
  for(const [key,step] of index.changes){
    if(watched.size&&!watched.has(key))continue;
    if(position<0||step<position){position=step;labels.length=0;}
    if(step===position)labels.push(index.fields.get(key));
  }
  return {position,labels};
}
const $=id=>document.getElementById(id);
const missing=s=>!s?'本侧没有对应步骤':s.legacy?'旧记录未保存此快照':'尚未产生';
export class ReplayPanel{
  constructor(history){
    this.history=history;this.frames=[];this.cursor=null;this.tab='input';
    this.mode='route';this.watched=new Set();
    $('comparison-mode').onchange=e=>{this.mode=e.target.value;this.configure();};
    $('comparison-field-list').onchange=e=>{
      const input=e.target;if(input.type!=='checkbox')return;
      if(!input.value)this.watched.clear();
      else if(input.checked)this.watched.add(input.value);else this.watched.delete(input.value);
      this.configure();
    };
    $('replay-play').onclick=()=>this.timer?this.stop():this.play();
    $('replay-next').onclick=()=>{this.stop();this.move((this.cursor??-1)+1);};
    $('replay-prev').onclick=()=>{this.stop();this.move((this.cursor??0)-1);};
    $('replay-reset').onclick=()=>{this.stop();this.move(-1);};
    $('diff-input').onclick=()=>{this.tab='input';this.fields();this.history.board.studio?.inspected(this.pair?.node);};
    $('diff-output').onclick=()=>{this.tab='output';this.fields();this.history.board.studio?.inspected(this.pair?.node);};
    $('diff-visit').onchange=()=>{this.pair=this.frames[Number($('diff-visit').value)];this.fields();this.history.board.studio?.inspected(this.pair?.node);};
  }
  stop(){clearTimeout(this.timer);this.timer=null;this.controls();}
  clear(){this.stop();this.frames=[];this.visits=new Map();this.cursor=this.pair=null;this.breakpoint=-1;this.controls();}
  reset(a,b){
    this.stop();this.frames=alignRuns(a,b);this.cursor=null;this.pair=null;
    this.watched.clear();this.outputIndex=null;this.mode='route';$('comparison-mode').value='route';
    $('comparison-stop').hidden=!b;$('comparison-fields').hidden=true;$('comparison-fields').open=false;
    this.visits=new Map();this.firstEdge={a:new Map(),b:new Map()};
    this.frames.forEach((f,i)=>{
      const key=JSON.stringify([f.scope,f.node]);
      if(!this.visits.has(key))this.visits.set(key,[]);this.visits.get(key).push(i);
      for(const side of ['a','b']){
        const scopes=this.firstEdge[side];if(!scopes.has(f.scope))scopes.set(f.scope,new Map());
        const first=scopes.get(f.scope);for(const id of f[side]?.sent||[])if(!first.has(id))first.set(id,i);
      }
    });
    this.routePoint=this.breakpoint=this.frames.findIndex(f=>f.split);
    this.tab='input';this.controls();
    $('archive-replay').hidden=false;$('archive-fields').hidden=true;
    const split=this.frames[this.breakpoint];
    this.routeDiff=!b?null:split?{equal:false,node:split.node,scope:split.scope}:{equal:sameRoute(a,b)};
    return this.routeDiff;
  }
  configure(){
    const h=this.history;if(!h.right)return;
    this.stop();const output=this.mode==='output';$('comparison-fields').hidden=!output;
    if(output){
      if(!this.outputIndex){
        this.outputIndex=indexOutputs(this.frames);
        const list=$('comparison-field-list');list.replaceChildren();
        for(const [key,name] of [['','全部字段'],...this.outputIndex.fields]){
          const label=document.createElement('label'),input=document.createElement('input');
          input.type='checkbox';input.value=key;label.append(input,name);list.append(label);
        }
      }
      for(const input of $('comparison-field-list').querySelectorAll('input'))input.checked=input.value?this.watched.has(input.value):!this.watched.size;
      $('comparison-field-label').textContent=this.watched.size?'关注 '+[...this.watched].map(k=>this.outputIndex.fields.get(k)).join('、'):'关注全部字段';
      const {position,labels}=firstOutput(this.outputIndex,this.watched),f=this.frames[position];
      this.breakpoint=position;h.diff={output:true,comparable:this.outputIndex.comparable,labels,node:f?.node,scope:f?.scope};
      this.tab='output';
    }else{this.breakpoint=this.routePoint;h.diff=this.routeDiff;this.tab='input';}
    if(this.breakpoint>=0){this.move(this.breakpoint);h.canvas.focus(h.diff.node);}
    else{this.cursor=null;h.draw();this.controls();}
  }
  play(){
    if(!this.frames.length)return;
    if(this.cursor===this.frames.length-1)this.cursor=-1;
    const tick=()=>{
      this.timer=null;const i=(this.cursor??-1)+1;this.move(i);
      if(i===this.breakpoint||i>=this.frames.length-1)return;
      this.timer=setTimeout(tick,650);this.controls();
    };
    tick();
  }
  viewAt(run,side,scope){
    const graph=run?.scopes[scope];if(!graph||this.cursor===null)return graph;
    const used=[];for(const [id,index] of this.firstEdge[side].get(scope)||[])if(index<=this.cursor)used.push(id);
    return {...graph,used};
  }
  lastStep(scope,node,side){
    const limit=this.cursor??Infinity;
    const i=this.visits?.get(JSON.stringify([scope,node]))?.findLast(i=>i<=limit&&this.frames[i][side]?.port);
    return this.frames[i]?.[side];
  }
  seekTime(ms){
    this.stop();this.move(this.frames.findLastIndex(f=>f.a?.end<=ms));
  }
  move(i){
    this.cursor=Math.max(-1,Math.min(i,this.frames.length-1));
    if(this.cursor>=0&&this.cursor===this.breakpoint&&this.mode==='output')this.tab='output';
    const h=this.history,f=this.frames[this.cursor];h.scope=f?.scope||rootScope;
    h.draw(true);this.controls();
  }
  controls(){
    const pos=this.cursor??-1,f=this.frames[pos],h=this.history;
    $('replay-play').textContent=this.timer?'暂停回放':h.right?'同步播放':'播放回放';
    $('replay-play').disabled=!this.frames.length;
    $('replay-next').disabled=pos>=this.frames.length-1;$('replay-prev').disabled=pos<0;
    const n=f&&(h.left?.scopes[f.scope]?.nodes.find(n=>n.id===f.node)||h.right?.scopes[f.scope]?.nodes.find(n=>n.id===f.node));
    const mark=this.mode==='output'?'首个输出变化':'首个分歧';
    $('replay-position').textContent=this.cursor===null?'全程概览':(pos+1)+' / '+this.frames.length+(n?' · '+n.label:' · 起点')+(f?.a?.round?' · 第 '+f.a.round+' 轮':'')+(pos>=0&&pos===this.breakpoint?' · '+mark+'，已暂停':'');
  }
  inspect(scope,id,prefer){
    const until=this.cursor===null?this.frames.length:this.cursor+1;
    const options=(this.visits.get(JSON.stringify([scope,id]))||[]).filter(i=>i<until).map(i=>({i,f:this.frames[i]}));
    const n=this.history.left?.scopes[scope]?.nodes.find(n=>n.id===id)||this.history.right?.scopes[scope]?.nodes.find(n=>n.id===id);
    $('diff-title').textContent=(n?.label||id)+' · 节点快照';
    const sel=$('diff-visit');sel.replaceChildren();
    options.forEach(({f,i})=>{
      const s=f.a||f.b;sel.add(new Option('第 '+(i+1)+' 步 · '+(s.round?'核对第 '+s.round+' 轮':s.status),String(i)));
    });
    sel.hidden=options.length<2;
    const choice=options.find(o=>o.i===prefer)||options.at(-1);
    this.pair=choice?.f;if(choice)sel.value=String(choice.i);
    $('archive-fields').hidden=false;this.fields();
  }
  fields(){
    const a=this.pair?.a,b=this.pair?.b,part=this.tab,dual=!!this.history.right;
    $('archive-fields').classList.toggle('single-snapshot',!dual);
    $('diff-table').tHead.rows[0].cells[1].textContent=dual?'运行 A':'本次数据';
    for(const key of ['input','output'])$('diff-'+key).setAttribute('aria-pressed',part===key);
    const body=document.createDocumentFragment();
    const row=(label,x,y,changed)=>{
      const tr=document.createElement('tr');if(changed)tr.className='diff-changed';
      const th=document.createElement('th');th.scope='row';th.textContent=label;tr.append(th);
      for(const val of dual?[x,y]:[x]){const td=document.createElement('td');td.textContent=val;tr.append(td);}
      body.append(tr);
    };
    row('选路原因',a?.why||missing(a),b?.why||missing(b),Boolean(a?.why&&b?.why&&a.why!==b.why));
    const rows=fieldRows(a?.[part],b?.[part]);
    if(!rows.length)row(part==='input'?'输入':'输出',missing(a),missing(b),false);
    for(const f of rows)row(f.label,f.a??(a?.[part]===undefined?missing(a):'无此字段'),f.b??(b?.[part]===undefined?missing(b):'无此字段'),f.changed);
    $('diff-body').replaceChildren(body);$('diff-count').hidden=!dual;
    $('diff-count').textContent=a?.[part]!==undefined&&b?.[part]!==undefined?rows.filter(r=>r.changed).length+' 个数据字段变化':'仅展示已保存的数据';
  }
}
