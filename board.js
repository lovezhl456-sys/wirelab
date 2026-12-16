import {routedPath} from './smart-routing.js';
import {controlTypes,outputSlots,slotFraction} from './control-types.js';
import {Effects} from './effects.js';
import {EditTools} from './edit-tools.js';
import {Playground} from './playground.js';
import {types,example,uid,buildGraph,snapshot,canConnect,connectionIssue,splitEdge} from './graph.js';
import {svg,size,port,curve,measurePath,overlaps,cableBase,nearestPoint,distance,clamp,crosses,openInsertionSpace} from './geometry.js';
import {startWires,wireOf,hang,endWires,stepWires} from './vendor/aemotion-physics.js';
import {L,onWake} from './vendor/physics-host.js';
import {icon} from './icons.js';

const $=id=>document.getElementById(id);
const midpoint=path=>path.getPointAtLength(path.getTotalLength()/2);
const samePort=(a,b)=>a && b && a.id===b.id && a.dir===b.dir && (a.key||a.dir)===(b.key||b.dir);
const endpoint=el=>el?{id:el.closest('.node').dataset.id,dir:el.dataset.dir,key:el.dataset.key}:null;

export class Board {
  constructor(options,notify,session) {
    this.session=session;
    const {signal}=session;
    this.options=options; this.notify=notify; this.canvas=$('canvas');
    this.nodesEl=$('node-world'); this.wireWorld=$('wire-world'); this.lineLayer=$('lines'); this.drafts=$('drafts');
    this.mobile=matchMedia('(max-width:700px)').matches;
    this.reducedMotion=matchMedia('(prefers-reduced-motion:reduce)');
    this.reducedMotion.addEventListener('change',()=>this.requestDraw(),{signal});
    window.addEventListener('blur',()=>{if(!this.suspended&&(!this.guided||this.gesture))this.cancelGesture();},{signal});
    this.view={x:0,y:0,k:1};this.edgeViews=new Map();this.nodeViews=new Map();
    this.back=[];this.forward=[];this.physicsGraph={id:0};this.key=0;this.pointers=new Map();
    this.tool='select';this.lastTime=0;this.frame=0;this.busy=false;this.persistentEdit=false;
    this.effects=new Effects(this);
    this.playground=new Playground(this);
    this.edit=new EditTools(this);
    this.canvas.addEventListener('contextmenu',event=>{
      if(this.tool==='play'){event.preventDefault();return;}
      const edge=event.target.closest('.edge'),node=event.target.closest('.node');
      if(!edge&&!node)return;
      event.preventDefault();this.cancelGesture();
      this.selected=node?.dataset.id;this.selectedEdge=edge?.dataset.edge;this.knot=null;
      this.canvas.focus({preventScroll:true});this.positions();this.requestDraw();
    });
    this.canvas.addEventListener('dblclick',event=>{
      if(!this.selectedEdge||this.tool!=='select'||event.target.closest('button,.edit-knob,.node'))return;
      const p=this.world(this.screenPoint(event)),path=this.edgeViews.get(this.selectedEdge)?.body;
      if(path&&nearestPoint(path,p).distance*this.view.k<12)this.edit.act('bend',p);
    });
    this.wake=()=>onWake(()=>this.requestDraw());this.wake();
    for(const [type,handler] of [['pointerdown','down'],['pointermove','move'],['pointerup','up'],['pointercancel','cancelPointer']]){
      this.canvas.addEventListener(type,e=>this[handler](e));
    }
    this.canvas.addEventListener('pointerleave',()=>{if(!this.gesture){this.hoverNode=null;if(!this.hoverPlus)this.hoverEdge=null;this.requestDraw();}});
    this.canvas.addEventListener('wheel',e=>{
      e.preventDefault(); if(this.gesture)return;
      const point=this.screenPoint(e);
      if(e.ctrlKey||e.metaKey||!e.shiftKey && Math.abs(e.deltaY)>Math.abs(e.deltaX)) this.zoom(Math.exp(-e.deltaY*.002),point);
      else {this.view={...this.view,x:this.view.x-(e.deltaX||e.deltaY),y:this.view.y-(e.shiftKey?0:e.deltaY)};this.transform();}
    },{passive:false});
    this.canvas.addEventListener('click',e=>{
      if(e.target.closest('.subflow-open')){
        const id=e.target.closest('.node')?.dataset.id||this.selected;
        if(this.tool==='select')this.lab?.enter(id);return;
      }
      if(this.tool==='play'){
        const n=e.target.closest('.node-content');
        if(n&&e.detail===0)this.playground.keyboard(this.graph.byId.get(n.closest('.node').dataset.id));
        return;
      }
      const p=e.target.closest('.port');
      if(p && e.detail===0){this.tapPort(endpoint(p));return;}
      if(e.detail===0 && e.target.closest('.node-content')){
        this.selected=e.target.closest('.node').dataset.id;this.selectedEdge=this.knot=null;this.refund?.inspector.select(this.selected);
        this.positions();this.requestDraw();return;
      }
      if(e.target.closest('.wire-plus'))this.insertByButton();
    });
    this.canvas.addEventListener('keydown',e=>this.keydown(e));
    this.observer=new ResizeObserver(([entry])=>{
      const {width,height}=entry.contentRect;if(this.suspended||!this.graph||!width||!height)return;
      const old=this.canvasSize,mobile=matchMedia('(max-width:700px)').matches,changed=mobile!==this.mobile;
      if(!changed&&old?.width===width&&old.height===height)return;
      this.canvasSize={width,height};if(this.gesture)this.cancelGesture();
      if(changed){
        this.mobile=mobile;
        if(!this.persistentEdit) {
          const seeds=example(mobile).nodes;
          for(const n of this.graph.nodes){const seed=seeds.find(x=>x.id===n.id);if(seed){n.x=seed.x;n.y=seed.y;}}
        }
        this.physicsGraph={id:this.physicsGraph.id+1};
      }
      if(changed||!old||this.fitted===this.view)this.fit();
      else{this.view={...this.view,x:this.view.x+(width-old.width)/2,y:this.view.y+(height-old.height)/2};this.transform();}
      this.refund?.follow();
    });
    this.observer.observe(this.canvas);
    const visibility=new IntersectionObserver(([entry])=>{this.offscreen=!entry.isIntersecting;this.requestDraw();});
    visibility.observe(this.canvas);
    document.addEventListener('visibilitychange',()=>this.requestDraw(),{signal});
    signal.addEventListener('abort',()=>{
      this.observer.disconnect();visibility.disconnect();cancelAnimationFrame(this.frame);
      clearTimeout(this.flashTimer);onWake(()=>{});
    },{once:true});
  }
  async init(){
    this.graph=await buildGraph(example(this.mobile));
    this.session.signal.throwIfAborted();
    this.mount();this.fit();
  }
  screenPoint(e){const r=this.canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
  world(point){return {x:(point.x-this.view.x)/this.view.k,y:(point.y-this.view.y)/this.view.k};}
  center(n){const {w,h}=size(this.mobile);return {x:n.x+w/2,y:n.y+h/2};}
  mount(){
    this.lastSubflowTap=null;
    this.lastObstacles=null;this.nodesEl.replaceChildren();this.lineLayer.replaceChildren();this.nodeViews.clear();this.edgeViews.clear();
    this.connectedNodes=new Set(this.graph.edges.flatMap(e=>[e.from,e.to]));
    for(const n of this.graph.nodes){
      const def=types[n.type]; const el=document.createElement('div');
      el.className='node';el.dataset.id=n.id;el.dataset.type=n.type;el.setAttribute('role','group');el.tabIndex=0;
      const title=n.label||def.title;
      el.setAttribute('aria-label',title+'，可拖动节点');el.style.setProperty('--tone','var(--'+def.tone+')');
      const content=document.createElement('button');
      content.className='node-content';content.type='button';
      content.setAttribute('aria-label','选择'+title);
      content.innerHTML='<i class="node-icon">'+icon(def.icon)+'</i><span><strong></strong><small></small></span>';
      el.append(content);content.querySelector('strong').textContent=title;
      if(n.type==='subflow'){
        content.title='双击进入「'+title+'」，也可按 Enter';
        const open=document.createElement('button');open.type='button';open.className='subflow-open';open.textContent='↗';
        open.title='打开子流程「'+title+'」';open.setAttribute('aria-label',open.title);el.append(open);
      }
      const free=!this.connectedNodes.has(n.id);
      el.dataset.free=free;el.querySelector('small').textContent=free&&!controlTypes[n.type]?'游离 · 可接入':n.config?.caption||def.role;
      for(const [key,socket] of Object.entries({...n.inputs,...n.outputs})){
        const dir=n.inputs[key]?'in':'out';
        const b=document.createElement('button');b.type='button';b.className='port';b.dataset.dir=dir;b.dataset.key=key;
        if(n.config?.docks?.[key])b.dataset.dock=n.config.docks[key];
        const multi=dir==='out'&&Object.keys(n.outputs).length>1;
        const portLabel=n.config?.portLabels?.[key]||socket.label;
        if(multi){b.classList.add('split-port');b.dataset.label=portLabel;b.style.setProperty('--slot',slotFraction(n,key)*100+'%');}
        const label=(n.label||def.title)+'的'+portLabel+'端口';b.title=label;b.setAttribute('aria-label',label);el.append(b);
      }
      this.nodesEl.append(el);this.nodeViews.set(n.id,el);
    }
    for(const e of this.graph.edges){
      const group=svg('g',{class:'edge',tabindex:0,role:'button','aria-label':'连线：'+types[this.graph.byId.get(e.from).type].title+' · '+outputSlots(this.graph.byId.get(e.from))[e.fromPort||'out']+' 到 '+(this.graph.byId.get(e.to).label||types[this.graph.byId.get(e.to).type].title),'data-edge':e.id,'data-from':e.from,'data-to':e.to});
      group.style.setProperty('--wire','var(--'+e.tone+')');
      const light=svg('path',{class:'light'}),body=svg('path',{class:'body',id:'path-'+e.id}),flow=svg('path',{class:'hover-flow'}),hit=svg('path',{class:'hit'});
      group.append(light,body,flow,hit);this.lineLayer.append(group);
      this.edgeViews.set(e.id,{edge:e,group,body,paths:[light,body,flow,hit],key:++this.key});
    }
    this.plus=svg('g',{class:'wire-plus','aria-hidden':'true'});
    this.plus.append(svg('rect',{x:-12,y:-12,width:24,height:24,rx:7}),svg('path',{d:'M-5 0H5M0-5V5'}));
    this.lineLayer.append(this.plus);
    this.positions();this.refreshHistory();
    this.edgeBreaks?.mark();
    this.subflows?.cards();this.subflows?.statusChanged();
    $('counts').textContent=this.graph.nodes.length+' 节点  /  '+this.graph.edges.length+' 连线';
    this.requestDraw();
  }
  displayed(n){
    const origin=this.layout?.positions.get(n.id);
    if(!origin){const p=this.playground.display(n.id,n);return p===n?n:{...p,type:n.type,config:n.config};}
    const t=this.layout.progress;
    return {type:n.type,config:n.config,x:origin.x+(n.x-origin.x)*t,y:origin.y+(n.y-origin.y)*t};
  }
  positions(){
    for(const n of this.graph.nodes){
      const el=this.nodeViews.get(n.id),p=this.displayed(n);el.style.left=p.x+'px';el.style.top=p.y+'px';
      el.classList.toggle('selected',this.selected===n.id||this.edit.multiNodes.has(n.id));
      el.classList.toggle('dragging',this.gesture?.type==='node'&&this.gesture.id===n.id);
    }
  }
  transform(){
    this.autosave?.changed(false);
    const {x,y,k}=this.view;this.wireWorld.setAttribute('transform','translate('+x+' '+y+') scale('+k+')');
    this.edit.layer.setAttribute('transform',this.wireWorld.getAttribute('transform'));
    this.nodesEl.style.transform='translate('+x+'px,'+y+'px) scale('+k+')';
    this.playground.world.setAttribute('transform',this.wireWorld.getAttribute('transform'));
    this.canvas.style.backgroundPosition=x+'px '+y+'px'; this.canvas.style.backgroundSize=21*k+'px '+21*k+'px';
    $('zoom').textContent=Math.round(k*100)+'%';this.requestDraw();
  }
  fit(ns=this.graph?.nodes,follow=false){
    const {w,h}=size(this.mobile),r=this.canvas.getBoundingClientRect();
    if(!ns?.length||!r.width||!r.height)return;
    const loX=Math.min(...ns.map(n=>n.x)),hiX=Math.max(...ns.map(n=>n.x+w));
    const loY=Math.min(...ns.map(n=>n.y)),hiY=Math.max(...ns.map(n=>n.y+h));
    const side=follow?22:this.mobile?17:40,top=follow?50:this.mobile?34:65,bottom=follow?50:this.mobile?56:78;
    const maxZoom=follow?(this.mobile?1:1.12):(this.mobile?1.05:1.35);
    const k=clamp(Math.min((r.width-2*side)/(hiX-loX),(r.height-top-bottom)/(hiY-loY),maxZoom),.22,1.5);
    this.view={x:(r.width-(hiX-loX)*k)/2-loX*k,y:top+(r.height-top-bottom-(hiY-loY)*k)/2-loY*k,k};
    this.fitted=follow?null:this.view;this.transform();
  }
  zoom(factor,p={x:this.canvas.clientWidth/2,y:this.canvas.clientHeight/2}){
    const w=this.world(p),k=clamp(this.view.k*factor,.22,2.7);this.view={x:p.x-w.x*k,y:p.y-w.y*k,k};this.transform();
  }
  requestDraw(){
    if(!this.suspended&&!this.session.signal.aborted&&!this.covered&&!this.offscreen&&!document.hidden&&!this.frame)this.frame=requestAnimationFrame(t=>{this.frame=0;this.draw(t);});
  }
  draw(time) {
    if(this.suspended||this.session.signal.aborted||!this.graph||this.covered||this.offscreen||document.hidden)return;
    this.playground.physics(time);
    if(this.layout){
      const t=clamp((time-this.layout.start)/240,0,1);
      this.layout.progress=1-(1-t)**3;
      if(t>=1)this.layout=null;else this.requestDraw();
      this.positions();
    }
    const o=this.options,smart=o.routing&&o.routing!=='soft',physics=!smart&&!this.reducedMotion.matches&&o.mode==='spring'&&o.enabled.spring;
    if(physics){L.physicsProfile=o.profile;L.physicsAmount=o.amount;stepWires(Math.min(.06,(time-this.lastTime)/1000));startWires(this.physicsGraph,false);}
    this.lastTime=time;
    this.canvas.classList.toggle('playing',o.play);this.canvas.classList.toggle('dash-style',o.extra==='dash');
    const {w,h}=size(this.mobile);
    const boxes=smart?this.graph.nodes.map(n=>{const p=this.displayed(n);return {id:n.id,l:p.x,r:p.x+w,t:p.y,b:p.y+h};}):[];
    const moved=[];
    if(this.lastObstacles&&smart)boxes.forEach((rect,i)=>{
      const old=this.lastObstacles[i];
      if(old&&(old.l!==rect.l||old.t!==rect.t||old.r!==rect.r||old.b!==rect.b))moved.push(old,rect);
    });
    this.lastObstacles=smart?boxes:null;
    const trace=o.extra==='trace'?(this.hoverNode||this.selected):null;
    for(const e of this.graph.edges){
      const v=this.edgeViews.get(e.id),a=port(this.displayed(this.graph.byId.get(e.from)),'out',this.mobile,e.fromPort),b=port(this.displayed(this.graph.byId.get(e.to)),'in',this.mobile);
      const anchors=[a,...(e.points||[]),b];
      v.spans??=[];
      v.spans.length=anchors.length-1;
      const commands=[];
      for(let i=0;i<anchors.length-1;i++){
        const left=anchors[i],right=anchors[i+1],coords=[left.x,left.y,right.x,right.y,left.side,right.side,this.mobile,smart?o.routing:physics?'spring':'curve'].join(',');
        let span=v.spans[i];
        const area=span?.bounds;
        if(span?.coords!==coords || area&&moved.some(r=>r.l<=area.r&&r.r>=area.l&&r.t<=area.b&&r.b>=area.t)){
          span=v.spans[i]={coords,key:span?.key??++this.key};
          if(smart){
            const start=i===0?(a.side||(this.mobile?'bottom':'right')):null;
            const end=i===anchors.length-2?(b.side||(this.mobile?'top':'left')):null;
            span.bounds={};span.original=routedPath(left,right,boxes,o.routing,start,end,e.from,e.to,span.bounds);
          }else if(physics){
            span.base=cableBase(left,right,this.mobile);span.original=span.base.d;
          }else span.original=curve(left,right,this.mobile);
        }
        let shape=span.original;
        if(physics){const wire=wireOf(span.key);if(wire){hang(wire,span.base);shape=span.base.d;}}
        span.shape=shape;
        commands.push(i?shape.replace(/^M/,'L'):shape);
      }
      const d=commands.join(' ');
      if(v.drawn!==d){for(const p of v.paths)p.setAttribute('d',d);v.drawn=d;if(v.breakMark)this.edgeBreaks.position(v);}
      const traced=!!trace&&(e.from===trace||e.to===trace);
      this.flowArrow(v,e,!!(traced||o.play));
      v.group.classList.toggle('trace',traced);v.group.classList.toggle('dim',!!trace&&!traced);
      v.group.classList.toggle('rewiring',(this.replug?.id||this.gesture?.replaceId)===e.id);
      v.group.classList.toggle('chosen',this.selectedEdge===e.id||this.edit.multiEdges.has(e.id));
      v.group.classList.toggle('target',this.gesture?.candidate===e.id);
      v.group.classList.toggle('cut',!!this.gesture?.cutIds?.has(e.id));
    }
    if(physics)endWires();
    this.lab?.syncSelection();this.drawOverlay();this.drawPlus();this.edit.refresh();this.effects.schedule();this.playground.paint(time);this.studio?.paint(time);
  }
  flowArrow(v,e,visible){
    const reduced=this.reducedMotion.matches;
    if(!visible || (v.arrow && v.arrowStatic!==reduced)){
      v.arrow?.remove();v.arrow=null;v.staticPath=null;
    }
    if(!visible)return;
    if(!v.arrow){
      const mark=svg('g',{class:'flow-arrow','pointer-events':'none'});
      mark.append(svg('path',{d:'M-6 -3.5 L4 0 L-6 3.5 L-3.5 0 Z',fill:'var(--wire)'}));
      v.arrow=mark;v.arrowStatic=reduced;v.group.insertBefore(mark,v.paths[3]);
      if(!reduced){
        const motion=svg('animateMotion',{dur:Math.max(.7,v.body.getTotalLength()/105)+'s',repeatCount:'indefinite',rotate:'auto',begin:'indefinite'});
        motion.append(svg('mpath',{href:'#path-'+e.id}));mark.append(motion);motion.beginElement();
      }
    }
    if(reduced && v.staticPath!==v.drawn){
      const half=v.body.getTotalLength()/2,p=v.body.getPointAtLength(half),q=v.body.getPointAtLength(half+1);
      v.arrow.setAttribute('transform','translate('+p.x+' '+p.y+') rotate('+Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI+')');
      v.staticPath=v.drawn;
    }
  }
  drawPlus(){
    const id=this.hoverEdge||this.selectedEdge,v=this.edgeViews.get(id);
    const visible=v && !this.replug && this.knot==null && !this.gesture && !this.pending && (this.options.extra==='plus'||this.options.mode==='insert'&&this.options.enabled.insert);
    this.plus.style.display=visible?'':'none';
    if(visible){const p=midpoint(v.body);this.plus.dataset.edge=id;this.plus.setAttribute('transform','translate('+p.x+' '+p.y+')');}
  }
  draftPath(g){
    const fixed=port(this.graph.byId.get(g.origin.id),g.origin.dir,this.mobile,g.origin.key);
    const loose=g.match?port(this.graph.byId.get(g.match.id),g.match.dir,this.mobile,g.match.key):g.point;
    const bends=g.replaceId?this.graph.edges.find(e=>e.id===g.replaceId)?.points||[]:[];
    const points=g.origin.dir==='out'?[fixed,...bends,loose]:[loose,...bends,fixed];
    return points.slice(1).map((p,i)=>{
      const d=curve(points[i],p,this.mobile);
      return i?d.replace(/^M/,'L'):d;
    }).join(' ');
  }
  markOverlay(name,element){
    this.overlayMarks??=new Map();const old=this.overlayMarks.get(name);
    if(old===element)return;
    old?.classList.remove(name);element?.classList.add(name);this.overlayMarks.set(name,element);
  }
  drawOverlay(){
    if(this.drafts.firstChild)this.drafts.replaceChildren();
    const g=this.gesture;
    const portEl=p=>p&&this.nodeViews.get(p.id)?.querySelector('.port[data-key="'+CSS.escape(p.key||p.dir)+'"]');
    this.markOverlay('over-edge',g?.candidate&&this.nodeViews.get(g.id));
    this.markOverlay('matched',portEl(g?.match));
    this.markOverlay('rejected-port',portEl(g?.rejected));
    this.markOverlay('pending',portEl(g?.origin||this.pending));
    if(!g)return;
    const line=(a,b,style='')=>this.drafts.append(svg('path',{class:'preview-path '+style,d:curve(a,b,this.mobile)}));
    if(g.type==='box'&&g.moved){
      this.drafts.append(svg('rect',{class:'selection-box',x:Math.min(g.anchor.x,g.point.x),y:Math.min(g.anchor.y,g.point.y),width:Math.abs(g.point.x-g.anchor.x),height:Math.abs(g.point.y-g.anchor.y)}));
    }else if(g.type==='wire'){
      const end=g.match?port(this.graph.byId.get(g.match.id),g.match.dir,this.mobile,g.match.key):g.point;
      this.drafts.append(svg('path',{class:'preview-path'+(g.issue?' rejected':''),d:this.draftPath(g)}));
      if(g.match){
        this.drafts.append(svg('circle',{class:'snap-ring',cx:end.x,cy:end.y,r:Math.min(22,this.options.radius)/this.view.k}));
        if(distance(g.point,end)>9/this.view.k){
          this.drafts.append(svg('line',{x1:g.point.x,y1:g.point.y,x2:end.x,y2:end.y,stroke:'var(--accent)','stroke-width':1,'stroke-dasharray':'2 3'}));
          this.drafts.append(svg('circle',{cx:g.point.x,cy:g.point.y,r:2.5,fill:'var(--accent)'}));
        }
      }
    }else if(g.type==='node'&&g.candidate){
      const e=this.graph.edges.find(e=>e.id===g.candidate),n=this.graph.byId.get(g.id);
      line(port(this.graph.byId.get(e.from),'out',this.mobile,e.fromPort),port(n,'in',this.mobile),'insert');
      line(port(n,'out',this.mobile),port(this.graph.byId.get(e.to),'in',this.mobile),'insert');
    }else if(g.type==='node'&&g.near){
      line(port(this.graph.byId.get(g.near.from),'out',this.mobile),port(this.graph.byId.get(g.near.to),'in',this.mobile));
    }else if(g.type==='cut'){
      const d=g.points.map((p,i)=>(i?'L':'M')+p.x+' '+p.y).join(' ');
      this.drafts.append(svg('path',{class:'cut-path',d}));
    }
  }
  setTool(tool){
    if(this.tool==='play')this.playground.leave();
    this.cancelGesture();this.tool=tool;this.canvas.dataset.tool=tool;
    this.edit.clearMulti();if(this.graph)this.positions();
    for(const id of ['select','multi','pan','cut']){
      const b=$('tool-'+id);b.classList.toggle('active',id===tool);b.setAttribute('aria-pressed',id===tool);
    }
    this.requestDraw();
  }
  adjusted(){this.cancelGesture();this.physicsGraph={id:this.physicsGraph.id+1};this.requestDraw();}
  refreshHistory(){$('undo').disabled=!this.back.length||this.busy;$('redo').disabled=!this.forward.length||this.busy;}
  historyEntry(data){return {data,view:{...this.view},width:this.canvas.clientWidth,height:this.canvas.clientHeight,scene:this.autosave?.scene,copy:this.autosave?.copy};}
  visibleBounds(nodes){
    const {w,h}=size(this.mobile),{x,y,k}=this.view;
    return nodes.every(n=>x+n.x*k>=0 && y+n.y*k>=0 && x+(n.x+w)*k<=this.canvas.clientWidth && y+(n.y+h)*k<=this.canvas.clientHeight);
  }
  remember(before){this.back.push(this.historyEntry(before));if(this.back.length>50)this.back.shift();this.forward=[];this.persistentEdit=true;this.refreshHistory();this.subflows?.statusChanged();this.autosave?.changed();}
  async install(next,msg,before=null,fit=false,previousPositions=null,removed=null) {
    if(this.busy||this.session.signal.aborted||this.refund?.editLocked())return false;
    this.busy=true;this.refreshHistory();
    try{
      const reframe=previousPositions && this.visibleBounds(previousPositions.nodes) && !this.visibleBounds(next.nodes);
      const graph=await buildGraph(next);
      if(this.session.signal.aborted)return false;
      this.effects.graphChanged(next,removed);
      this.playground.reset();
      this.lab?.stop();this.graph=graph;this.layout=null;this.edit.clearMulti();this.dismissDrop();
      if(previousPositions && !matchMedia('(prefers-reduced-motion:reduce)').matches){
        const changed=previousPositions.nodes.filter(p=>{const n=graph.byId.get(p.id);return n&&(n.x!==p.x||n.y!==p.y);});
        if(changed.length)this.layout={positions:new Map(changed.map(p=>[p.id,p])),start:performance.now(),progress:0};
      }
      if(before)this.remember(before);
      if(!graph.byId.has(this.selected))this.selected=null;
      this.selectedEdge=null;this.hoverEdge=null;this.pending=null;this.replug=null;this.knot=null;this.physicsGraph={id:this.physicsGraph.id+1};
      this.mount();this.refund?.syncGraph();this.studio?.graphChanged(); if(fit||reframe)this.fit(); this.notify(msg);return true;
    }catch(e){this.notify(e.message);return false;}
    finally{
      this.busy=false;
      if(!this.session.signal.aborted)this.refreshHistory();
      // 在手机侧栏添加节点时画布可能在屏外，工具栏状态不能依赖下一帧绘制。
      if(!this.session.signal.aborted&&this.offscreen&&this.graph)this.edit.refresh();
    }
  }
  async undo(redo=false) {
    if(this.busy)return;
    this.cancelGesture();const src=redo?this.forward:this.back,dst=redo?this.back:this.forward;
    if(!src.length)return;
    const current=this.historyEntry(snapshot(this.graph)),next=src[src.length-1];
    const switchScene=next.scene&&(next.scene!==this.autosave?.scene||next.copy!==this.autosave?.copy||next.location);
    const ok=switchScene?await this.autosave.open(next.scene,()=>next.data,redo?'已重做':'已撤销',{entry:next}):
      await this.install(next.data,redo?'已重做':'已撤销');
    if(ok){
      src.pop();dst.push(current);
      this.back=redo?dst:src;this.forward=redo?src:dst;
      if(next.width===this.canvas.clientWidth&&next.height===this.canvas.clientHeight){this.view={...next.view};this.transform();}
      else this.fit();
      this.refreshHistory();this.autosave?.changed();
    }
  }
  reset(){if(this.busy)return;this.cancelGesture();return this.install(example(this.mobile),'已还原示例，可撤销',snapshot(this.graph),true);}
  add(type='ask'){
    if(this.busy||this.refund?.editLocked())return;
    this.cancelGesture();const before=snapshot(this.graph),{w,h}=size(this.mobile);
    const coord=this.world({x:this.canvas.clientWidth*.55,y:this.canvas.clientHeight*.65});
    let x=coord.x-w/2,y=coord.y-h/2;
    for(let i=0;i<14 && before.nodes.some(n=>Math.abs(n.x-x)<w*.68&&Math.abs(n.y-y)<h*.8);i++){
      x+=i%2?-(w*.54):w*.8;y+=h*.53;
    }
    const id=uid(type),next={...before,nodes:[...before.nodes,{id,type,x,y}]};this.selected=id;
    return this.install(next,'已添加游离的'+types[type].title,before,true);
  }
  assessPair(a,b,ignoreId=null) {
    if(!a||!b)return {};
    if(a.dir===b.dir)return {issue:{reason:'方向',message:a.dir==='out'?'方向相同：两个都是输出端口，请连接输入端口。':'方向相同：两个都是输入端口，请连接输出端口。'}};
    const [source,target]=a.dir==='out'?[a,b]:[b,a];
    const from=source.id,to=target.id,fromPort=source.key||'out';
    const issue=connectionIssue(this.graph.nodes,ignoreId?this.graph.edges.filter(e=>e.id!==ignoreId):this.graph.edges,from,to,fromPort);
    return issue?{issue}:{pair:{from,to,fromPort}};
  }
  connectPair(a,b,ignoreId){return this.assessPair(a,b,ignoreId).pair;}
  flashDuplicate(id){
    const group=this.edgeViews.get(id)?.group;if(!group)return;
    this.effects.pulseEdge(id);this.flashed?.classList.remove('duplicate-wire');clearTimeout(this.flashTimer);
    group.classList.add('duplicate-wire');this.flashed=group;
    this.flashTimer=setTimeout(()=>group.classList.remove('duplicate-wire'),800);
  }
  rejectWire(issue){
    this.notify(issue.message);if(issue.edge)this.flashDuplicate(issue.edge);
  }
  commitLink(pair,before){
    const current=snapshot(this.graph);
    const from=this.graph.byId.get(pair.from),to=this.graph.byId.get(pair.to);
    const edge={id:uid('link'),...pair,tone:types[from.type].tone};
    return this.install({...current,edges:[...current.edges,edge]},types[from.type].title+' → '+types[to.type].title+' 已连接',before||current);
  }
  tapPort(p){
    if(this.busy)return;
    if(this.replug){
      const {origin,id}=this.replug,{pair,issue}=this.assessPair(origin,p,id);
      if(pair)this.edit.finish(pair,id);else if(issue)this.rejectWire(issue);
      return;
    }
    if(this.pending){
      const {pair,issue}=this.assessPair(this.pending,p);
      if(pair){this.pending=null;this.commitLink(pair);}
      else if(samePort(this.pending,p)){this.pending=null;this.notify('已取消拉线');}
      else if(issue)this.rejectWire(issue);
    }else{this.pending=p;this.notify('已选端口，请点另一端兼容端口');}
    this.requestDraw();
  }
  insertByButton() {
    if(this.busy)return;
    this.selectedEdge=this.plus.dataset.edge;this.selected=null;
    this.edit.act('split');
  }
  segmentAt(id,point){
    const spans=this.edgeViews.get(id).spans;
    if(spans.length===1)return 0;
    let best=0,min=Infinity;
    spans.forEach((s,i)=>{
      const hit=nearestPoint(svg('path',{d:s.shape}),point);
      if(hit.distance<min){min=hit.distance;best=i;}
    });
    return best;
  }
  nearestPort(point,origin,threshold,ignoreId=null){
    let best=null,min=threshold/this.view.k;
    const dir=origin.dir==='out'?'in':'out';
    for(const n of this.graph.nodes){
      for(const key of Object.keys(dir==='out'?n.outputs:n.inputs)){
        const p={id:n.id,dir,key};
        const gap=distance(port(n,dir,this.mobile,key),point);
        if(gap<=min&&this.connectPair(origin,p,ignoreId)){min=gap;best=p;}
      }
    }
    return best;
  }
  previewWire(g,e,point,options){
    const exact=document.elementFromPoint(e.clientX,e.clientY)?.closest('.port');
    let near=exact&&this.canvas.contains(exact)?endpoint(exact):null;
    if(!near){
      let min=(e.pointerType==='touch'?17:12)/this.view.k;
      for(const n of this.graph.nodes)for(const dir of ['in','out']){
        for(const key of Object.keys(dir==='in'?n.inputs:n.outputs)){
          const gap=distance(port(n,dir,this.mobile,key),point);
          if(gap<min){min=gap;near={id:n.id,dir,key};}
        }
      }
    }
    const previous=g.issue,check=near?this.assessPair(g.origin,near,g.replaceId):null;
    g.issue=check?.issue;g.rejected=g.issue?near:null;
    const magnet=options.mode==='snap'&&options.enabled.snap&&options.snapKind==='port';
    g.match=near?(check.pair?near:null):this.nearestPort(point,g.origin,magnet?options.radius:(e.pointerType==='touch'?20:9),g.replaceId);
    g.approach=options.handshake&&!g.match&&!g.issue?this.nearestPort(point,g.origin,105,g.replaceId):null;
    if(g.issue?.edge&&previous?.edge!==g.issue.edge)this.flashDuplicate(g.issue.edge);
    const hint=$('wire-feedback');hint.hidden=!g.issue&&!g.match;
    if(!hint.hidden){
      const target=this.graph.byId.get(g.match?.id);
      hint.textContent=g.issue?.message||'松开连接「'+(target.label||types[target.type].title)+'」';
      hint.classList.toggle('is-rejected',!!g.issue);const p=this.screenPoint(e);
      hint.style.left=clamp(p.x+12,4,Math.max(4,this.canvas.clientWidth-hint.offsetWidth-4))+'px';
      hint.style.top=clamp(p.y-42,4,this.canvas.clientHeight-hint.offsetHeight-4)+'px';
    }
  }
  nearestEdge(point){
    let best=null,min=this.options.insertRadius/this.view.k;
    for(const [id,v] of this.edgeViews){
      if(!v.drawn||!overlaps(measurePath(v.body).bounds,point.x-min,point.y-min,point.x+min,point.y+min))continue;
      const hit=nearestPoint(v.body,point);
      if(hit.distance<min){min=hit.distance;best=id;}
    }
    return best;
  }
  nearbyNode(n){
    const nc=this.center(n);let best=null,min=this.options.nearRadius/this.view.k;
    for(const other of this.graph.nodes){
      if(other.id===n.id)continue;
      const oc=this.center(other);
      const order=(this.mobile?oc.y<=nc.y:oc.x<=nc.x)?[other,n]:[n,other];
      const [from,to]=order;
      const gap=distance(port(from,'out',this.mobile),port(to,'in',this.mobile));
      if(gap<min&&canConnect(this.graph.nodes,this.graph.edges,from.id,to.id)){min=gap;best={from:from.id,to:to.id};}
    }
    return best;
  }
  down(e,capture=()=>this.canvas.setPointerCapture(e.pointerId)){
    if(e.target.closest('.subflow-open,#subflow-shortcut'))return;
    if(this.pointers.size>=2)return;
    if(!this.graph||this.busy||e.button>1||e.target.closest('.tool-dock,.zoom-dock,.edit-tools,#drop-menu,.studio-widget'))return;
    this.dismissDrop();
    if(this.layout){this.layout=null;this.positions();this.requestDraw();}
    const pos=this.screenPoint(e);this.pointers.set(e.pointerId,pos);
    if(this.pointers.size===2){
      this.cancelGesture(false);const [a,b]=[...this.pointers.values()];
      const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      this.gesture={type:'pinch',length:Math.max(1,distance(a,b)),k:this.view.k,anchor:this.world(mid)};
      capture();return;
    }
    if(e.target.closest('.wire-plus'))return;
    const pt=this.world(pos),p=e.target.closest('.port'),el=e.target.closest('.node'),edge=e.target.closest('.edge');
    const common={pointer:e.pointerId,start:pos,moved:false};
    if(this.tool==='play'&&e.button===0){
      this.gesture={...common,type:'play'};
      this.canvas.focus({preventScroll:true});capture();e.preventDefault();
      this.playground.down(pt,this.graph.byId.get(el?.dataset.id));return;
    }
    const knob=e.target.closest('[data-knob]')?.dataset.knob;
    if(this.replug&&!p)this.replug=null;
    if(this.tool==='select'&&knob!=null&&this.edit.edge){
      const edge=this.edit.edge;
      if(knob==='from'||knob==='to'){
        const origin=knob==='from'?{id:edge.to,dir:'in'}:{id:edge.from,dir:'out',key:edge.fromPort};
        this.gesture={...common,type:'wire',origin,point:pt,replaceId:edge.id,side:knob};
      }else{
        this.knot=Number(knob);
        this.gesture={...common,type:'knot',edge,index:this.knot,before:snapshot(this.graph)};
      }
      this.canvas.focus({preventScroll:true});capture();e.preventDefault();this.requestDraw();return;
    }
    this.knot=null;
    this.canvas.focus({preventScroll:true});
    if(this.tool==='select' && e.shiftKey && !e.altKey && (el||edge) && !p){
      const oldNode=this.selected,oldEdge=this.selectedEdge;
      this.setTool('multi');
      if(oldNode)this.edit.multiNodes.add(oldNode);
      if(oldEdge)this.edit.multiEdges.add(oldEdge);
    }
    if(this.tool==='cut'||e.shiftKey&&e.altKey){
      this.pending=null;this.gesture={...common,type:'cut',points:[pt],cutIds:new Set()};
    }else if(this.tool==='multi'){
      this.selected=this.selectedEdge=null;this.pending=null;
      this.gesture={...common,type:'box',anchor:pt,point:pt,node:el?.dataset.id,edge:edge?.dataset.edge};
    }else if(this.tool==='pan'||e.button===1){
      this.gesture={...common,type:'pan',view:{...this.view}};this.canvas.classList.add('drag-pan');
    }else if(p){
      this.gesture={...common,type:'wire',origin:this.replug?.origin||endpoint(p),tapped:endpoint(p),replaceId:this.replug?.id,point:pt,match:null};
    }else if(el){
      this.pending=null;const n=this.graph.byId.get(el.dataset.id);this.selected=n.id;this.selectedEdge=null;
      this.gesture={...common,type:'node',id:n.id,x:n.x,y:n.y,anchor:pt,
        free:!this.connectedNodes.has(n.id)&&n.type!=='message'&&n.type!=='reply'};
      this.positions();
    }else if(edge){
      this.selectedEdge=edge.dataset.edge;this.selected=null;this.pending=null;this.positions();
      this.notify('已选中连线');this.gesture={...common,type:'edge',id:edge.dataset.edge};
    }else{
      this.pending=null;this.selected=null;this.selectedEdge=null;this.positions();
      this.gesture={...common,type:'pan',view:{...this.view}};
    }
    capture();e.preventDefault();this.requestDraw();
  }
  move(e){
    const pos=this.screenPoint(e);
    if(this.pointers.has(e.pointerId))this.pointers.set(e.pointerId,pos);
    const g=this.gesture;
    if(!g){
      const n=e.target.closest('.node'),edge=e.target.closest('.edge'),plus=e.target.closest('.wire-plus');
      const nodeId=n?.dataset.id,edgeId=plus?plus.dataset.edge:edge?.dataset.edge;
      if(nodeId!==this.hoverNode||edgeId!==this.hoverEdge){this.hoverNode=nodeId;this.hoverEdge=edgeId;this.requestDraw();}
      return;
    }
    if(g.type==='pinch'){
      if(this.pointers.size!==2)return;
      const [a,b]=[...this.pointers.values()],k=clamp(g.k*distance(a,b)/g.length,.22,2.7);
      this.view={x:(a.x+b.x)/2-g.anchor.x*k,y:(a.y+b.y)/2-g.anchor.y*k,k};this.transform();return;
    }
    if(g.pointer!==e.pointerId)return;
    g.moved=g.moved||distance(g.start,pos)>3;
    if(!g.moved)return;
    if(['node','knot','wire','cut'].includes(g.type)&&this.refund?.clock?.mode==='paused'){
      this.refund.editLocked();this.cancelGesture();return;
    }
    const pt=this.world(pos),o=this.options;
    if(g.type==='play'){
      const node=this.playground.mode==='notes'?document.elementFromPoint(e.clientX,e.clientY)?.closest('.node'):null;
      this.playground.move(pt,node?.dataset.id);
    }else if(g.type==='box'){
      g.point=pt;this.edit.box(g.anchor,pt);this.positions();
    }else if(g.type==='pan'){
      this.view={...g.view,x:g.view.x+pos.x-g.start.x,y:g.view.y+pos.y-g.start.y};this.transform();
    }else if(g.type==='node'){
      g.before??=snapshot(this.graph);
      const n=this.graph.byId.get(g.id);n.x=g.x+pt.x-g.anchor.x;n.y=g.y+pt.y-g.anchor.y;
      if(g.free&&o.mode==='insert'&&o.enabled.insert)g.candidate=this.nearestEdge(this.center(n));
      if(o.mode==='snap'&&o.snapKind==='node'&&o.enabled.snap)g.near=this.nearbyNode(n);
      this.positions();
    }else if(g.type==='wire'){
      g.point=pt;
      this.previewWire(g,e,pt,o);
    }else if(g.type==='knot'){
      g.edge.points[g.index]={...pt};
    }else if(g.type==='cut'){
      const last=g.points[g.points.length-1];if(distance(last,pt)<1)return;
      for(const [id,v] of this.edgeViews){
        if(g.cutIds.has(id))continue;
        const shape=measurePath(v.body);
        if(!overlaps(shape.bounds,Math.min(last.x,pt.x),Math.min(last.y,pt.y),Math.max(last.x,pt.x),Math.max(last.y,pt.y)))continue;
        const points=shape.points;
        if(points.some((p,i)=>i>0&&crosses(last,pt,points[i-1],p)))g.cutIds.add(id);
      }
      g.points.push(pt);
    }
    this.requestDraw();
  }
  up(e){
    const g=this.gesture;
    if(!g){this.pointers.delete(e.pointerId);return;}
    if(g.type==='pinch'){if(this.pointers.delete(e.pointerId))this.gesture=null;return;}
    if(g.pointer!==e.pointerId){this.pointers.delete(e.pointerId);return;}
    this.move(e);this.pointers.delete(e.pointerId);this.gesture=null;this.canvas.classList.remove('drag-pan');
    const previous=this.lastSubflowTap;this.lastSubflowTap=null;
    if(g.type==='play'){
      this.playground.up(this.world(this.screenPoint(e)),g.moved);
    }else if(g.type==='node'&&!g.moved){
      if(this.graph.byId.get(g.id)?.type==='subflow'&&this.tool==='select'){
        // 画布会捕获指针，原生 dblclick 可能指向画布而非卡片。使用两次未移动的节点手势。
        const tap={id:g.id,x:e.clientX,y:e.clientY,time:e.timeStamp,pointer:e.pointerType};
        if(previous?.id===tap.id&&previous.pointer===tap.pointer&&tap.time-previous.time<=520&&distance(previous,tap)<12){
          this.lab?.enter(g.id);return;
        }
        this.lastSubflowTap=tap;
        if(!this.mobile)this.refund?.inspector.select(g.id);
      }else this.refund?.inspector.select(g.id);
    }else if(g.type==='edge'&&!g.moved){
      this.edgeBreaks?.inspect(g.id);
      this.effects.pulseEdge(g.id);
    }else if(g.type==='box'){
      if(!g.moved){
        if(g.edge)this.effects.pulseEdge(g.edge);
        if(g.node)this.edit.toggle(this.edit.multiNodes,g.node);
        else if(g.edge)this.edit.toggle(this.edit.multiEdges,g.edge);
        else this.edit.clearMulti();
      }
    }else if(g.type==='wire'){
      $('wire-feedback').hidden=true;
      if(g.moved&&g.issue){this.rejectWire(g.issue);if(!g.replaceId)this.pending=g.origin;}
      else if(g.replaceId){
        if(g.moved){
          const under=document.elementFromPoint(e.clientX,e.clientY);
          const empty=under&&this.canvas.contains(under)&&!under.closest('.node,.tool-dock,.zoom-dock,.edit-tools,.edit-knob,.edge,.wire-plus,#drop-menu');
          if(!g.match&&empty&&this.options.arcEnabled&&this.options.arcDrop){
            const before=snapshot(this.graph),next={...before,edges:before.edges.filter(edge=>edge.id!==g.replaceId)};
            this.install(next,'连线已断开，可撤销',before,false,null,{id:g.replaceId,d:this.draftPath(g),reverse:g.origin.dir==='in'});
          }else this.edit.finish(this.connectPair(g.origin,g.match,g.replaceId),g.replaceId);
        }
        else if(g.tapped)this.tapPort(g.tapped);
        else this.edit.arm(this.edit.edge,g.side);
      }else if(!g.moved)this.tapPort(g.origin);
      else{
        this.pending=null;const pair=this.connectPair(g.origin,g.match);
        if(pair)this.commitLink(pair);else {
          const under=document.elementFromPoint(e.clientX,e.clientY);
          if(under && this.canvas.contains(under) && !under.closest('.node,.edit-tools,.tool-dock,.zoom-dock'))this.offerDrop(g.origin,g.point);
          else this.notify('未连接，松手位置没有兼容端口');
        }
      }
    }else if(g.type==='node'&&g.moved){
      const next=snapshot(this.graph);
      if(g.candidate&&splitEdge(next,g.candidate,g.id,this.segmentAt(g.candidate,this.center(this.graph.byId.get(g.id))))){
        const oldEdge=this.graph.edges.find(e=>e.id===g.candidate);
        openInsertionSpace(next,oldEdge,g.id,this.mobile);
        this.install(next,'节点已插入，原连接已拆为两段',g.before,false,snapshot(this.graph));
      }
      else if(g.near)this.commitLink(g.near,g.before);
      else {this.remember(g.before);this.notify('已移动「'+types[this.graph.byId.get(g.id).type].title+'」');}
    }else if(g.type==='knot'&&g.moved){
      this.remember(g.before);this.notify('已移动转向点');
    }else if(g.type==='cut'){
      if(g.cutIds.size){
        const before=snapshot(this.graph),edges=before.edges.filter(e=>!g.cutIds.has(e.id));
        this.install({...before,edges},'已剪断 '+g.cutIds.size+' 条连线',before,false,null,true);
      }
      else this.notify('剪线未经过任何连接');
    }
    this.positions();this.requestDraw();
  }
  dismissDrop(){this.drop=null;document.getElementById('drop-menu').hidden=true;}
  offerDrop(origin,point){
    const menu=document.getElementById('drop-menu'),select=document.getElementById('drop-type');
    select.replaceChildren();
    for(const [type,def] of Object.entries(types)){
      if((origin.dir==='out'&&type==='message')||(origin.dir==='in'&&type==='reply'))continue;
      select.add(new Option(def.title,type));
    }
    select.value='ask';this.drop={origin,point};menu.hidden=false;
    const p={x:point.x*this.view.k+this.view.x,y:point.y*this.view.k+this.view.y};
    menu.style.left=clamp(p.x,6,this.canvas.clientWidth-menu.offsetWidth-6)+'px';
    menu.style.top=clamp(p.y+12,8,this.canvas.clientHeight-menu.offsetHeight-55)+'px';
    this.notify('可在松手位置创建并接入新节点');
  }
  createAtDrop(){
    if(!this.drop||this.busy)return;
    const {origin,point}=this.drop,type=document.getElementById('drop-type').value;
    if(!this.graph.byId.has(origin.id)){this.dismissDrop();return;}
    const before=snapshot(this.graph),next=structuredClone(before),id=uid(type),{w,h}=size(this.mobile);
    next.nodes.push({id,type,x:point.x-w/2,y:point.y-h/2});
    const [from,to]=origin.dir==='out'?[origin.id,id]:[id,origin.id];
    next.edges.push({id:uid('link'),from,to,fromPort:origin.dir==='out'?origin.key:'out',tone:types[next.nodes.find(n=>n.id===from).type].tone});
    this.dismissDrop();this.selected=id;this.install(next,'已创建节点并连接，可撤销',before);
  }
  cancelGesture(clearPointers=true){
    $('wire-feedback').hidden=true;
    this.lastSubflowTap=null;
    this.dismissDrop();
    this.playground.cancel();
    const g=this.gesture;
    if(g?.type==='node'&&this.graph){const n=this.graph.byId.get(g.id);if(n){n.x=g.x;n.y=g.y;}}
    if(g?.type==='knot')g.edge.points.splice(0,g.edge.points.length,...structuredClone(g.before.edges.find(e=>e.id===g.edge.id).points));
    this.gesture=null;this.pending=null;this.replug=null;this.canvas.classList.remove('drag-pan');
    if(clearPointers)this.pointers.clear();
    if(this.graph)this.positions();this.requestDraw();
  }
  cancelPointer(e){this.pointers.delete(e.pointerId);this.cancelGesture();}
  keydown(e){
    if(e.target.closest('.subflow-open,#subflow-shortcut'))return;
    const sub=e.target.closest('.node[data-type=subflow]');
    if(this.tool==='select'&&e.key==='Enter'&&sub&&!e.target.closest('.port,.studio-widget')){
      e.preventDefault();if(!e.repeat)this.lab?.enter(sub.dataset.id);return;
    }
    if(e.target.closest('input,select,textarea,.studio-widget'))return;
    if(this.tool==='play'){
      if(e.key==='Escape'){e.preventDefault();this.setTool('select');this.notify('已返回编辑');}
      else if((e.key==='Enter'||e.key===' ')&&e.target.matches('.node,.node-content')){
        e.preventDefault();this.playground.keyboard(this.graph.byId.get(e.target.closest('.node').dataset.id));
      }
      return;
    }
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'&&!e.target.closest('input,select,textarea')){
      e.preventDefault();this.setTool('multi');this.selected=this.selectedEdge=null;
      for(const n of this.graph.nodes)this.edit.multiNodes.add(n.id);
      for(const edge of this.graph.edges)this.edit.multiEdges.add(edge.id);
      this.positions();this.requestDraw();return;
    }
    if((e.key==='Delete'||e.key==='Backspace')&&!this.gesture&&!this.replug){
      if(this.tool!=='multi'&&e.target.matches('.node,.node-content,.edge')){
        this.selected=e.target.closest('.node')?.dataset.id;this.selectedEdge=e.target.closest('.edge')?.dataset.edge;this.knot=null;
      }
      e.preventDefault();this.edit.act('delete');return;
    }
    if(e.key==='Enter'&&e.target.matches('.edge,.node')){
      this.selected=e.target.closest('.node')?.dataset.id;this.selectedEdge=e.target.closest('.edge')?.dataset.edge;this.knot=null;
      if(this.selectedEdge){this.effects.pulseEdge(this.selectedEdge);this.edgeBreaks?.inspect(this.selectedEdge);}
      else this.refund?.inspector.select(this.selected);
      this.positions();this.requestDraw();return;
    }
    if(e.key==='Escape'){
      e.preventDefault();
      if(this.gesture||this.replug||this.pending||this.drop)this.cancelGesture();
      else this.edit.clear();
      this.notify('已取消当前操作');return;
    }
    const el=e.target.closest('.node');
    if(!el||e.target.closest('.port')||this.busy)return;
    const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(delta){e.preventDefault();if(this.refund?.editLocked())return;const before=snapshot(this.graph),n=this.graph.byId.get(el.dataset.id),step=e.shiftKey?20:6;
      n.x+=step*delta[0];n.y+=step*delta[1];this.selected=n.id;this.remember(before);this.positions();this.requestDraw();}
  }
}
