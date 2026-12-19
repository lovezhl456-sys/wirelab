import { threshold } from '../../workflow/refund/binding.js';
import { versionName } from '../../workflow/subgraphs.js';
import { el as element } from '../../shared/dom.js';
export function showBinding($, binding) {
  const info = $('lab-binding-info');
  if (binding.error) {
    $('lab-origin').textContent = '无法载入画布快照';
    $('lab-binding').open = true;
    info.textContent = binding.error;
    return;
  }
  if (binding.id) document.querySelector('.lab-nav [aria-current]').setAttribute('href', location.href);
  $('lab-origin').textContent = binding.id ? '来自画布 · 快照 ' + binding.id.slice(0, 8) : '内置示例';
  $('lab-limit').textContent = '退款核验阈值 ' + threshold(binding.graph) + ' 元';
  const addChildren = (graph, path = []) => {
    for (const n of graph.nodes.filter(n => n.type === 'subflow')) {
      const name = [...path, n.label || n.id];
      info.append(
        element('div', name.join(' › ') + ' · ' + (binding.id ? versionName(n.releaseVersion) : '内置版本'))
      );
      if (n.child) addChildren(n.child, name);
    }
  };
  addChildren(binding.graph);
  info.append(
    element(
      'p',
      binding.id
        ? '已固定本次退款流程。换版本请回画布重新点「用这版对话」。'
        : '使用内置退款流程。可在退款画布点击「用这版对话」带入修改。'
    ),
    element('p', '物流与换货使用本地包裹和库存数据，独立于退款阈值。')
  );
}
