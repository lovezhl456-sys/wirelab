import { output, pageTypes } from '../scripts/page-types.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { posix, sep } from 'node:path';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const entries = { 'index.html': 'src/app/canvas-entry.js', 'dialogue.html': 'src/app/dialogue-entry.js' };
const area = file => file.split('/')[1];
const modules = readdirSync(new URL('src/', root), { recursive: true })
  .filter(file => file.endsWith('.js'))
  .map(file => 'src/' + file.split(sep).join('/'));

// 本项目只有相对路径的静态导入和字面量 import()，两种依赖都要检查。
function dependencies(file) {
  // JSDoc 中的类型引用不会触发浏览器请求。
  const source = read(file).replace(/\/\*\*[\s\S]*?\*\//g, '');
  const imports = source.matchAll(/\b(?:from\s+|import\s*(?:\(\s*)?)['"]([^'"]+)['"]/g);
  return Array.from(imports, ([, path]) => {
    assert.match(path, /^\.\.?\//, file + ' 需要使用相对模块路径 ' + path);
    const target = posix.join(posix.dirname(file), path);
    assert.ok(existsSync(new URL(target, root)), file + ' 引用了不存在的文件 ' + target);
    return target;
  });
}

test('两个页面共用工作区入口，根目录不放脚本和样式', () => {
  assert.deepEqual(
    readdirSync(root).filter(name => /\.(?:[cm]?js|css)$/.test(name)),
    []
  );
  for (const [page, entry] of Object.entries(entries)) {
    const html = read(page);
    const links = Array.from(
      html.matchAll(/<(?:link|script|img)\b[^>]*\b(?:href|src)="\.\/([^"]+)"/g),
      m => m[1]
    );
    assert.deepEqual(
      links.filter(path => path.startsWith('src/')),
      [entry]
    );
    assert.ok(dependencies(entry).includes('src/app/workspace.js'));
    for (const path of links) assert.ok(existsSync(new URL(path, root)), page + ' 缺少 ' + path);
  }
});

test('从入口能到达所有模块，模块之间没有循环依赖', () => {
  const visited = new Set();
  function visit(file, chain = []) {
    if (visited.has(file) || file.startsWith('vendor/')) return;
    assert.ok(!chain.includes(file), '依赖成环 ' + [...chain, file].join(' → '));
    for (const dep of dependencies(file)) visit(dep, [...chain, file]);
    visited.add(file);
  }
  for (const entry of Object.values(entries)) visit(entry);
  assert.deepEqual(
    modules.filter(file => !visited.has(file)),
    [],
    '存在没有从应用入口使用的模块'
  );
});

test('工作流与通用层不依赖界面，业务模块不反向依赖教程或入口', () => {
  // 只列跨目录依赖，同一业务内可自由拆分。
  const allowed = {
    shared: [],
    workflow: ['shared'],
    canvas: ['shared', 'workflow'],
    history: ['shared', 'workflow', 'canvas'],
    refund: ['shared', 'workflow', 'history'],
    subflow: ['shared', 'workflow', 'history'],
    studio: ['shared', 'workflow', 'canvas', 'history', 'subflow'],
    dialogue: ['shared', 'workflow', 'canvas', 'history'],
    tutorial: ['shared', 'canvas'],
  };
  for (const file of modules) {
    const owner = area(file);
    if (owner === 'app') continue;
    assert.ok(Object.hasOwn(allowed, owner), '请声明模块边界 ' + file);
    for (const dep of dependencies(file)) {
      if (dep.startsWith('vendor/') || owner === area(dep)) continue;
      assert.ok(allowed[owner].includes(area(dep)), file + ' 不应依赖 ' + dep);
      if (owner === 'workflow') assert.equal(dep, 'src/shared/session.js');
    }
  }
});

test('页面控件的标签与类型声明一致', () => {
  assert.equal(readFileSync(output, 'utf8'), pageTypes(), '请运行 node scripts/page-types.mjs');
});
