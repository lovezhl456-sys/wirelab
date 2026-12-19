import { emptyMemory } from './engine/planner.js';
import { builtIn, versionKey, validateDialogueGraph } from '../workflow/refund/binding.js';

export const blank = () => ({ memory: emptyMemory(), turns: [], planLog: [], cases: [] });

// 每次挂载绑定一个存储入口，避免异步任务因切换课程而拿到另一个工作区的数据。
export function createSessionStore(session, storageWarning) {
  const { params, course: practice } = session;
  const snapshotId = params.get('snapshot');
  const storageKey = 'wirelab.dialogue.v1' + (snapshotId !== null ? '.' + snapshotId : '');
  function loadGraph() {
    if (snapshotId === null) return builtIn();
    try {
      const graph = JSON.parse(session.view().getItem(versionKey(snapshotId)));
      if (!graph) throw Error('快照仅在原标签页有效，请从退款画布重新打开。');
      validateDialogueGraph(graph);
      return { id: snapshotId, graph };
    } catch (e) {
      return { error: e.message };
    }
  }
  function readSession() {
    if (practice) return blank();
    try {
      const saved = JSON.parse(session.view().getItem(storageKey));
      if (Array.isArray(saved?.turns) && saved.memory?.fields) {
        const fields = { ...saved.memory.fields };
        delete fields.next;
        const turns = [...saved.turns];
        if (saved.pending && saved.pending.round > (turns.at(-1)?.round || 0))
          turns.push({ ...saved.pending, reply: '页面恢复时本轮执行尚未完成。', failed: true });
        return {
          memory: { ...saved.memory, fields },
          turns,
          planLog: saved.planLog || [],
          cases: saved.cases || [],
          execution: saved.execution,
          topic: saved.topic,
        };
      }
    } catch {
      storageWarning('无法读取原会话，请检查本地存储权限。');
    }
    return blank();
  }
  function saveSession(state, pending) {
    if (practice) return;
    try {
      session.view().setItem(storageKey, JSON.stringify({ ...state, pending }));
      storageWarning('');
    } catch {
      storageWarning('本次记录未保存，请检查浏览器存储空间或权限。');
    }
  }

  return { loadGraph, readSession, saveSession };
}
