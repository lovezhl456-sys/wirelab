import { starterCourses, request, order } from './courses/basics.js';
import { sceneCourses } from './courses/scenarios.js';
import { releaseCourses } from './courses/release.js';
import { canvasCourses } from './courses/canvas.js';
import { nodesCourses } from './courses/nodes.js';
import { refundCourses } from './courses/refund.js';
import { chatCourses } from './courses/dialogue.js';
import { toolsCourses } from './courses/studio.js';
import { gamesCourses } from './courses/playground.js';

// 同一课程只有一个编号。即使从不同入口进入，进度仍归到同一门课。
export const topics = {
  basics: ['画布基础', 'pointer', 'teal', 0],
  cables: ['玩转连线', 'wave', 'blue', 0],
  effects: ['连线特效', 'spark', 'violet', 0],
  flow: ['AI 退款流程', 'diagram', 'teal', 0],
  debug: ['工作流调试', 'branch', 'amber', 0],
  planning: ['自规划模型', 'brain', 'blue', 0],
  nodes: ['节点实验台', 'layers', 'blue', 1],
  history: ['历史对比', 'cycle', 'violet', 1],
  subflow: ['子流程管理', 'subflow', 'teal', 1],
  strategy: ['策略实验', 'classify', 'amber', 1],
  tools: ['工作流工具', 'sliders', 'violet', 2],
  games: ['画布玩法', 'orbit', 'teal', 2],
};
export const levels = ['入门', '进阶', '探索'];
export const lessons = {
  ...starterCourses,
  ...canvasCourses,
  ...refundCourses,
  ...chatCourses(request, order),
  ...sceneCourses,
  ...nodesCourses,
  ...releaseCourses,
  ...toolsCourses,
  ...gamesCourses,
};

for (const lesson of Object.values(lessons)) {
  const [, , color, level] = topics[lesson.topic];
  Object.assign(lesson, {
    level,
    color: 'color' in lesson ? lesson.color : color,
    time: 'time' in lesson ? lesson.time : Math.max(20, lesson.steps.length * 10) + ' 秒',
  });
}

const topicIds = Object.keys(topics);
export function courseOrder(preferred) {
  const order = preferred === 'refund' ? ['planning', 'strategy', 'flow', 'debug', ...topicIds] : topicIds;
  return Object.keys(lessons).sort((a, b) =>
    a === preferred
      ? -1
      : b === preferred
        ? 1
        : order.indexOf(lessons[a].topic) - order.indexOf(lessons[b].topic)
  );
}
export const progressKey = id => 'wirelab.tutorial.v1.' + id;
export function readProgress(id, storage) {
  const count = lessons[id].steps.length;
  try {
    const p = JSON.parse(storage.getItem(progressKey(id)));
    if (
      Number.isInteger(p?.step) &&
      p.step >= 0 &&
      p.step <= count &&
      Array.isArray(p.skipped) &&
      new Set(p.skipped).size === p.skipped.length &&
      p.skipped.every(n => Number.isInteger(n) && n >= 0 && n < p.step)
    )
      return p;
  } catch {}
  return { step: 0, skipped: [] };
}
