import { el } from '../../shared/dom.js';

function resultText(side) {
  if (!side) return '尚无已发布回执';
  if (!side.reply) return side.error || '未生成回执';
  return side.reply;
}
function column(title, text) {
  const part = el('span', null, 'batch-column'),
    value = el('span');
  value.append(text);
  part.append(el('small', title), value);
  return part;
}
function changedReceipts(before, after) {
  const a = Array.from(before),
    b = Array.from(after),
    limit = Math.min(a.length, b.length);
  let start = 0,
    tail = 0;
  while (start < limit && a[start] === b[start]) start++;
  while (tail < limit - start && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return [a, b].map(chars => {
    const part = document.createDocumentFragment(),
      end = chars.length - tail;
    part.append(chars.slice(0, start).join(''));
    if (end > start) part.append(el('mark', chars.slice(start, end).join('')));
    part.append(chars.slice(end).join(''));
    return part;
  });
}
function readable(encoded) {
  if (encoded === undefined) return '（无此字段）';
  const value = JSON.parse(encoded);
  return typeof value === 'string' ? value || '（空字符串）' : encoded;
}
function stepText(step) {
  if (!step) return '未执行此步骤';
  if (step.error) return step.error;
  return (
    [step.why, step.routes.length ? step.routes.join('、') : ''].filter(Boolean).join(' · ') || '本步已完成'
  );
}
function detail(row, base, actions) {
  const body = el('div', null, 'batch-detail');
  body.append(el('p', '客户原话 · ' + row.text));
  if (row.after.ok && !row.after.reached)
    body.append(el('p', '当前草稿 · 此样本走了其他分支，未调用当前子流程。'));
  if (row.before?.ok && !row.before.reached)
    body.append(el('p', '发布版 · 此样本走了其他分支，未调用当前子流程。'));
  const diff = row.diff;
  if (diff) {
    body.append(
      el('small', '首个差异 · ' + diff.reason),
      el('strong', diff.names.join(' › ') + (diff.round ? ' · 第 ' + diff.round + ' 轮' : ''))
    );
    if (diff.reason !== '节点输出变化') {
      const pair = el('div', null, 'batch-pair');
      pair.append(column('发布版 v' + base, stepText(diff.a)), column('当前草稿', stepText(diff.b)));
      body.append(pair);
    }
    for (const field of diff.fields) {
      const line = el('div', null, 'batch-field');
      line.append(el('code', field.label));
      const values = el('div', null, 'batch-pair');
      values.append(column('发布版 v' + base, readable(field.a)), column('当前草稿', readable(field.b)));
      line.append(values);
      body.append(line);
    }
    const inputs = el('details', null, 'batch-inputs');
    inputs.append(el('summary', '查看该节点的输入'));
    const input = el('div', null, 'batch-pair');
    for (const step of [diff.a, diff.b])
      input.append(el('pre', step ? JSON.stringify(step.input, null, 2) : '未执行'));
    inputs.append(input);
    body.append(inputs);
    if (diff.b) actions.node(diff.b, body);
  } else if (!base) body.append(el('p', '首次发布后即可定位版本差异。'));
  else if (row.before.ok && row.after.ok) body.append(el('p', '两侧经过的节点、选路与输出一致。'));
  else body.append(el('p', '未定位到可比较的节点差异。请查看下方校验结果。'));
  if (row.before && !row.before.ok) body.append(el('p', '发布版 · ' + row.before.error));
  if (!row.after.ok) {
    body.append(el('p', '草稿 · ' + row.after.error));
    for (const problem of row.after.problems) actions.problem(problem, body);
  }
  return body;
}
export function renderBatch(result, status, note, list, actions) {
  const { rows, base, ancestors } = result;
  const failures = rows.filter(r => r.after.runError || r.before?.runError).length;
  const changes = rows.filter(r => r.changed).length;
  status.textContent = base
    ? rows.length + ' 笔样本 · ' + changes + ' 笔回执变化' + (failures ? ' · ' + failures + ' 笔有异常' : '')
    : '首次发布 · ' + rows.length + ' 笔草稿样本';
  const notes = [];
  if (!base) notes.push('当前子流程尚未发布。先查看草稿回执，首次发布后即可并排对比。');
  if (ancestors.length)
    notes.push('此处对比当前子流程的版本；主流程固定的上层版本为 ' + ancestors.join(' → ') + '。');
  if (result.error) notes.push(result.error);
  note.textContent = notes.join(' ');
  note.hidden = !notes.length;
  for (const row of rows) {
    const card = el('details', null, 'batch-row'),
      head = el('summary'),
      bar = el('span', null, 'batch-row-head');
    card.dataset.sample = row.id;
    const error = row.after.runError || row.before?.runError;
    const label = row.after.runError
      ? '草稿运行失败'
      : row.before?.runError
        ? '发布版运行失败'
        : !base
          ? '首次预览'
          : row.changed
            ? '回执变化'
            : row.diff
              ? '回执相同 · 过程有变化'
              : '回执相同';
    card.dataset.state = error ? 'error' : row.changed ? 'changed' : 'same';
    bar.append(el('strong', row.label), el('span', label, 'batch-badge'), el('span', '⌄', 'batch-chevron'));
    const pair = el('span', null, 'batch-pair');
    const [left, right] = row.changed
      ? changedReceipts(row.before.reply, row.after.reply)
      : [resultText(row.before), resultText(row.after)];
    pair.append(column(base ? '发布版 v' + base : '发布版', left), column('当前草稿', right));
    head.append(bar, pair);
    card.append(head);
    list.append(card);
    card.addEventListener('toggle', () => {
      if (card.open && card.children.length === 1) card.append(detail(row, base, actions));
    });
  }
}
