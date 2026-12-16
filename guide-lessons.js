import {sceneCourses} from './guide-scenes.js';
import {releaseCourses} from './guide-release.js';
import {canvasCourses} from './guide-canvas.js';
import {nodesCourses} from './guide-nodes.js';
import {refundCourses} from './guide-refund.js';
import {chatCourses} from './guide-chat.js';
import {toolsCourses} from './guide-tools.js';
import {gamesCourses} from './guide-games.js';

// 同一课程只有一个编号。即使从不同入口进入，进度仍归到同一门课。
export const topics={
  basics:['画布基础','pointer','teal',0],
  cables:['玩转连线','wave','blue',0],
  effects:['连线特效','spark','violet',0],
  flow:['AI 退款流程','diagram','teal',0],
  debug:['工作流调试','branch','amber',0],
  planning:['自规划模型','brain','blue',0],
  nodes:['节点实验台','layers','blue',1],
  history:['历史对比','cycle','violet',1],
  subflow:['子流程管理','subflow','teal',1],
  strategy:['策略实验','classify','amber',1],
  tools:['工作流工具','sliders','violet',2],
  games:['画布玩法','orbit','teal',2]
};
export const levels=['入门','进阶','探索'];
const request={
  id:'request',next:'提出退款',target:'[data-example=request]',title:'先提出退款',
  help:'点「提出退款」。客户说了金额，还没说订单号，看看客服会怎么问。'
};
const order={
  id:'order',next:'补订单号',target:'[data-example=order]',title:'再补充订单号',
  help:'点「补充订单号」。客服会沿用第一轮的 180 元，核对是否需要照片。'
};

export const lessons={
  wire:{topic:'cables',layout:'wire',
    title:'亲手连一条线',icon:'magnet',color:'teal',time:'30 秒',
    intro:'试试端口吸附、握手和撤销。',finish:'你连通了两个端口，又把它们还原了。正式画布上的撤销历史保持不变。',
    steps:[
      {id:'snap',next:'启用吸附',target:'[data-mode=snap]',title:'选中「端口吸附」',help:'先切换交互模式。拉线靠近可连接的端口时，线头会自动靠过去。'},
      {id:'wire',next:'连接端口',target:'.node[data-id=ask] .port[data-dir=out]',end:'.node[data-id=order] .port[data-dir=in]',
        title:'把「追问订单号」接到「订单查询」',help:'从 ① 拖到 ②，看到握手后松开。也可以依次点两个端口。'},
      {id:'undo',next:'撤销连线',target:'#undo',title:'接好了！现在试试撤销',help:'点高亮的撤销箭头。刚才添加的那条线会消失，原来的 5 条线保留。'}
    ]
  },
  refund:{topic:'strategy',layout:'dialogue',
    title:'同一笔退款，两种结果',icon:'branch',color:'violet',time:'90 秒',
    intro:'只改一个数字，看两条路线在哪里分开。',finish:'同样申请 180 元，A 达到 100 元门槛，要补照片。B 的门槛是 220 元，直接模拟通过。',
    steps:[request,order,
      {id:'fork',opens:true,next:'另试一版',target:'#turn-fork',title:'保留原会话，另试一版',help:'第二轮要求补照片。点「从这里另试」，用同一条消息试另一种处理方式。'},
      {id:'flow',next:'换流程版本',target:'[data-kind=flow]',title:'选择「换流程版本」',help:'保持客户说的话和会话记忆不变，只调整 B 的核验规则。'},
      {id:'limit',next:'填入 220',target:'[data-guide=limit]',value:'220',title:'把核验阈值改成 220',help:'选中原来的 100，输入 220。客户申请的金额仍然是 180 元。'},
      {id:'compare',next:'运行对比',target:'[data-guide=compare]',title:'运行 B 并对比',help:'点「运行 B 并对比」。画布将停在第一个业务决定不同的节点。'}
    ]
  },
  memory:{topic:'planning',layout:'dialogue',
    title:'追踪 180 元从哪来',icon:'database',color:'blue',time:'45 秒',
    intro:'从客服回复回到原话，查看真实的记忆快照。',finish:'180 元来自第一轮。第二轮只补充了订单号，工作流从已提交的记忆里读到了金额。',
    steps:[request,order,
      {id:'trace',next:'打开链路',target:'.lab-exchange[data-round="2"] .lab-link-button',title:'打开第二轮链路',help:'点客服回复下面的「查看第 2 轮链路」，展开本轮实际走过的节点。'},
      {id:'amount',next:'追溯金额',target:'.path-field[data-field=amount]',title:'点「180 元」查来源',help:'沿着字段查回写入它的那句话，再看看本轮用的核验门槛。'}
    ]
  },
  strategy:{topic:'strategy',layout:'evaluation',
    title:'让两种客服策略比赛',icon:'layers',color:'amber',time:'60 秒',
    intro:'让同一位客户按需回答，看看谁少追问一次。',finish:'这个客户起初找不到订单号。A 固定先问订单号，用了 4 轮。B 先问金额，用了 3 轮。这个结果只代表本次模拟。',
    steps:[
      {id:'evaluate',opens:true,next:'打开评测',target:'#lab-evaluate',title:'打开「策略评测」',help:'在本地模拟里比较固定顺序和会话自规划。练习不调用真实模型。'},
      {id:'sample',next:'选用本课样本',target:'[data-guide=sample]',value:'priority',title:'选一位客户做对比',help:'在「样本范围」中选「客户按所问字段回答」，或点「下一步」自动选择。'},
      {id:'run',next:'运行 1 组',target:'[data-guide=run-sample]',title:'运行所选样本',help:'已选「客户按所问字段回答」。点「运行所选 · 1 组」，让两组客服接待同一位客户。'},
      {id:'result',next:'查看 B 组',target:'[data-sample=priority] [data-side=B]',title:'点 B 组的「通过」',help:'打开同步回放，看两组客服从哪一步开始问了不同的问题。'}
    ]
  },
  ...canvasCourses,...refundCourses,...chatCourses(request,order),...sceneCourses,...nodesCourses,...releaseCourses,...toolsCourses,...gamesCourses
};

for(const lesson of Object.values(lessons)){
  const [,,color,level]=topics[lesson.topic];
  lesson.level=level;
  lesson.color??=color;
  lesson.time??=Math.max(20,lesson.steps.length*10)+' 秒';
}

const topicIds=Object.keys(topics);
export function courseOrder(preferred){
  const order=preferred==='refund'?['planning','strategy','flow','debug',...topicIds]:topicIds;
  return Object.keys(lessons).sort((a,b)=>a===preferred?-1:b===preferred?1:
    order.indexOf(lessons[a].topic)-order.indexOf(lessons[b].topic));
}
export const progressKey=id=>'wirelab.tutorial.v1.'+id;
export function readProgress(id,storage){
  const count=lessons[id].steps.length;
  try{
    const p=JSON.parse(storage.getItem(progressKey(id)));
    if(Number.isInteger(p?.step)&&p.step>=0&&p.step<=count&&Array.isArray(p.skipped)&&
      new Set(p.skipped).size===p.skipped.length&&p.skipped.every(n=>Number.isInteger(n)&&n>=0&&n<p.step))return p;
  }catch{}
  return {step:0,skipped:[]};
}
export function connected(graph){
  return graph.edges.some(e=>e.from==='ask'&&e.to==='order'&&(e.fromPort||'out')==='out');
}
export function validReply(turn,index){
  const workflow=turn?.events?.find(e=>e.id==='workflow')?.data;
  if(!workflow||turn.failed||turn.round!==index+1||!Array.isArray(workflow.nodes))return false;
  if(index===0)return workflow.step==='order'&&!workflow.nodes.length;
  const fields=turn.memory?.fields||{};
  return fields.amount?.value===180&&fields.amount.round===1&&fields.order?.value==='A2048'&&fields.order.round===2&&
    workflow.outcome==='需要补充凭证'&&workflow.nodes.some(n=>n.task==='evidence'&&n.port==='else');
}
