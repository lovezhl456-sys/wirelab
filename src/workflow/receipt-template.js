// 模板编辑、发布检查和实际执行共享同一种占位符语法。位置使用输入框的 UTF-16 偏移。
export function inspectTemplate(pattern, hasField) {
  /** @type {{start:number, end:number, message:string, key?:string, empty?:boolean}[]} */
  const issues = [];
  /** @type {{start:number, end?:number, closed?:boolean, key?:string}[]} */
  const tokens = [];
  for (const match of pattern.matchAll(/\{\{|\}\}/g)) {
    const start = match.index,
      last = tokens.at(-1);
    if (match[0] === '{{') {
      if (last && !last.closed) {
        issues.push({ start: last.start, end: start, message: '缺少结束符 }}' });
        tokens.pop();
      }
      tokens.push({ start });
    } else if (!last || last.closed) {
      issues.push({ start, end: start + 2, message: '缺少起始符 {{' });
    } else {
      last.closed = true;
      last.end = start + 2;
      last.key = pattern.slice(last.start + 2, start).trim();
      if (!/^\w+$/.test(last.key))
        issues.push({ start: last.start, end: last.end, message: '请使用 {{字段名}}' });
      else if (!hasField(last.key))
        issues.push({ start: last.start, end: last.end, key: last.key, message: '没有输入字段 ' + last.key });
    }
  }
  const last = tokens.at(-1);
  if (last && !last.closed) issues.push({ start: last.start, end: pattern.length, message: '缺少结束符 }}' });
  return { tokens, issues };
}

export function renderTemplate(pattern, data, node, scope) {
  const { tokens, issues } = inspectTemplate(pattern, key => Object.hasOwn(data, key) && data[key] != null);
  if (issues.length) {
    for (const issue of issues) {
      if (issue.key && Object.hasOwn(data, issue.key) && data[issue.key] == null) {
        issue.empty = true;
        issue.message = '输入字段 ' + issue.key + ' 为空';
      }
    }
    const error = new Error((node.label || '模板转换') + ' · ' + issues.map(v => v.message).join('，'));
    const templateProblem = {
      ids: [...scope.map(n => n.id), node.id],
      names: [...scope.map(n => n.label || n.id), node.label || node.id],
      pattern,
      issues,
      fields: Object.keys(data).filter(k => data[k] != null),
    };
    throw Object.assign(error, { templateProblem });
  }
  let text = '',
    cursor = 0;
  for (const { key, start, end } of tokens) {
    text += pattern.slice(cursor, start) + String(data[key]);
    cursor = end;
  }
  return text + pattern.slice(cursor);
}
