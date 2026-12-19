// 从正式页面读取静态控件 ID，供编辑器与 checkJs 识别控件类型。运行页面无需执行本脚本。
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const output = new URL('../types/page-elements.d.ts', import.meta.url);

export function pageTypes() {
  const tags = new Map();
  for (const page of ['index.html', 'dialogue.html']) {
    const html = readFileSync(new URL('../' + page, import.meta.url), 'utf8');
    for (const [, tag, id] of html.matchAll(/<([a-z][\w-]*)\b[^>]*?\sid="([^"]+)"/g)) {
      if (tags.has(id)) throw Error('两个页面的控件 ID 重复 ' + id);
      tags.set(id, tag);
    }
  }
  const lines = ['// 由 node scripts/page-types.mjs 生成，修改控件后重新生成。', 'interface PageTags {'];
  for (const id of [...tags.keys()].sort()) {
    lines.push("  '" + id + "': '" + tags.get(id) + "';");
  }
  return [
    ...lines,
    '}',
    '',
    'type PageElement<Id extends string> = Id extends keyof PageTags',
    '  ? PageTags[Id] extends keyof HTMLElementTagNameMap',
    '    ? HTMLElementTagNameMap[PageTags[Id]]',
    '    : SVGElementTagNameMap[PageTags[Id] & keyof SVGElementTagNameMap]',
    '  : HTMLElement;',
    '',
  ].join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  writeFileSync(output, pageTypes());
}
