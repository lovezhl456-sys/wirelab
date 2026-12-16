// 计算实际屏幕位置，画布适配、缩放、移动端换向后均重新取点。
export function point(el){
  const box=el.getBoundingClientRect();
  return {x:box.left+box.width/2,y:box.top+box.height/2};
}
export function marker(cls,at,label=''){
  const dot=document.createElement('span');
  dot.className='guide-mark '+cls;dot.textContent=label;
  dot.style.left=at.x+'px';dot.style.top=at.y+'px';
  dot.setAttribute('aria-hidden','true');
  (document.querySelector('dialog[open]')||document.body).append(dot);
  return dot;
}
export function clearMarks(){document.querySelectorAll('.guide-mark').forEach(mark=>mark.remove());}
export function markPorts(start,end){
  const a=point(start),b=point(end);
  markPath([a,b]);
}
function markPath(points){
  for(const [i,p] of points.entries()){
    if(!i)continue;
    const a=points[i-1],dx=p.x-a.x,dy=p.y-a.y,length=Math.hypot(dx,dy);
    if(length<45)continue;
    const arrow=marker('guide-direction',a);
    arrow.style.width=(length-42)+'px';
    arrow.style.transform='rotate('+Math.atan2(dy,dx)+'rad) translateX(21px)';
  }
  if(points.length===1)marker('guide-ring',points[0]);
  else{
    marker('guide-pin',points[0],'1');
    marker('guide-pin',points.at(-1),'2');
  }
}
function edgePoint(el,t=.5){
  const line=el.querySelector('.body');
  return line.getPointAtLength(t*line.getTotalLength()).matrixTransform(line.getScreenCTM());
}
function plan(board,target,spec){
  const box=board.canvas.getBoundingClientRect(),center=point(target);
  const move=(p,x,y)=>({x:p.x+x,y:p.y+y});
  const at=(x,y)=>({x:box.left+x*box.width,y:box.top+y*box.height});
  const node=id=>point(board.nodeViews.get(id));
  switch(spec.kind){
    case 'edge':return [edgePoint(target)];
    case 'insert':return [center,edgePoint(document.querySelector(spec.to))];
    case 'cut':{
      const edge=document.querySelector(spec.to);
      const a=edgePoint(edge,.4),b=edgePoint(edge,.6),c=edgePoint(edge);
      const k=34/Math.max(1,Math.hypot(b.x-a.x,b.y-a.y));
      return [move(c,(a.y-b.y)*k,(b.x-a.x)*k),move(c,(b.y-a.y)*k,(a.x-b.x)*k)];
    }
    case 'box':{
      const nodes=spec.ids.map(id=>node(id));
      const xs=nodes.map(p=>p.x),ys=nodes.map(p=>p.y);
      return [{x:Math.min(...xs)-22,y:Math.min(...ys)-19},{x:Math.max(...xs)+22,y:Math.max(...ys)+19}];
    }
    case 'drag':return [center,move(center,board.mobile?-60:56,board.mobile?25:-45)];
    case 'spring':return [center,move(center,board.mobile?54:52,board.mobile?40:-70)];
    case 'sling':return [center,move(center,-47,40)];
    case 'pan':return [at(.44,.4),at(.6,.54)];
    case 'gravity':return [at(.54,.49),at(.68,.55),at(.57,.64)];
    case 'ink':return [at(.19,.55),at(.38,.35),at(.56,.62),at(.79,.37)];
    case 'notes':return [node('message'),node('intent'),node('knowledge')];
    default:return [center];
  }
}
function along(points,t){
  if(points.length===1)return points[0];
  const pos=t*(points.length-1),i=Math.min(Math.floor(pos),points.length-2),a=points[i],b=points[i+1];
  return {x:a.x+(b.x-a.x)*(pos-i),y:a.y+(b.y-a.y)*(pos-i)};
}
export function showGesture(board,target,spec){
  markPath(plan(board,target,spec));
}

// 演示和真人操作复用 Board 的拖动、命中判断和提交逻辑。虚拟指针不占用真实鼠标。
export function playGesture(board,target,spec,{preview=false,instant=false,done=()=>{}}={}){
  const points=plan(board,target,spec);
  const reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;
  const duration=instant?0:reduced?240:points.length===1?550:1150;
  const hand=instant?null:marker('guide-hand',points[0]);
  const started=performance.now(),pointer=-17;
  let frame,held=false,ended=false;
  const event=p=>({target,pointerId:pointer,pointerType:'mouse',button:0,preventDefault(){},
    clientX:p.x,clientY:p.y,timeStamp:performance.now()});
  function down(){
    board.down(event(points[0]),()=>{});
    held=true;
  }
  function up(){
    board.up(event(points.at(-1)));held=false;
  }
  function finish(){
    if(ended)return;
    ended=true;
    if(!preview){
      if(!held)down();
      if((!duration||reduced)&&points.length>1){
        for(let i=1;i<24;i++)board.move(event(along(points,i/24)));
      }
      up();
      if(spec.kind==='double'){down();up();}
    }
    hand?.remove();done();
  }
  function draw(time){
    const t=Math.max(0,Math.min(1,(time-started)/duration));
    const p=along(points,t*t*(3-2*t));
    if(!reduced){
      hand.style.left=p.x+'px';hand.style.top=p.y+'px';
      if(!preview&&points.length>1){
        if(!held)down();
        board.move(event(p));
      }
    }
    if(t===1)finish();else frame=requestAnimationFrame(draw);
  }
  if(instant)finish();else frame=requestAnimationFrame(draw);
  return ()=>{
    cancelAnimationFrame(frame);hand?.remove();
    if(held&&board.gesture?.pointer===pointer)board.cancelGesture();
  };
}
