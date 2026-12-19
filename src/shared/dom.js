/// <reference path="../../types/page-elements.d.ts" />

/**
 * 挂载时绑定页面根节点。跨页练习切换 body 后，异步回调仍能找到原页面的控件。
 * @param {HTMLElement} root
 */
export function elementsIn(root) {
  /** @template {string} Id
   * @param {Id} id
   */
  return function byId(id) {
    const node = root.querySelector('#' + id);
    return /** @type {PageElement<Id>} */ (node);
  };
}

/** @template {string} Id
 * @param {Id} id
 */
export function $(id) {
  return /** @type {PageElement<Id>} */ (document.getElementById(id));
}

/** @template {keyof HTMLElementTagNameMap} Tag
 * @param {Tag} tag
 * @param {unknown} [text]
 * @param {string} [cls]
 */
export function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
}

export function setSegment(container, key, value) {
  for (const button of container.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset[key] === value));
  }
}

// 点击目标也可能是图标内部的 SVG，先找到真正承载交互的 HTML 控件。
/** @param {EventTarget | null} target */
export function closestControl(target, selector) {
  const item = target instanceof Element && target.closest(selector);
  return item instanceof HTMLElement ? item : null;
}

/** @param {ParentNode} root */
export function htmlElements(root, selector) {
  return Array.from(root.querySelectorAll(selector)).filter(el => el instanceof HTMLElement);
}

export function box(cls, ...items) {
  const b = el('div', null, cls);
  b.append(...items);
  return b;
}
