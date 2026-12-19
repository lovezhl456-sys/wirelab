import { outputSlots } from './node-types.js';

export const versionName = v => (v === 0 ? '草稿' : Number.isInteger(v) && v > 0 ? 'v' + v : '版本未记录');

// 当前编辑器只挂载一层，将其逐级嵌回父图才是一份完整且可恢复的草稿。
export function assembleRoot(child, parents) {
  for (let i = parents.length - 1; i >= 0; i--) {
    const { graph, id } = parents[i];
    child = { ...graph, nodes: graph.nodes.map(n => (n.id === id ? { ...n, child } : n)) };
  }
  return child;
}

// 保存子图和执行工作流时都需要验证封装出口。
export function checkExits(node, graph) {
  if (
    node.config?.packedExits?.some(
      exit => !graph.nodes.some(n => n.id === exit.node && Object.hasOwn(outputSlots(n), exit.inner))
    )
  ) {
    throw Error('子流程的返回节点或端口已移除，可撤销修改或重新封装。');
  }
}
