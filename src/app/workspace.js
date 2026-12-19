// 两个正式入口共用同一个挂载流程。课程只切换数据和起始参数，界面与事件使用相同的业务模块。
import { enableGuide } from '../tutorial/entry.js';
import { session, activate } from '../shared/session.js';

const screens = new Map();
function definition(doc) {
  return {
    body: doc.body.cloneNode(true),
    title: doc.title,
    styles: [...doc.querySelectorAll('link[rel=stylesheet]')].map(link => link.getAttribute('href')),
  };
}
const load = type => (type === 'dialogue' ? import('../dialogue/controller.js') : import('./canvas.js'));
const sheets = new Map(
  [...document.querySelectorAll('link')]
    .filter(link => link.rel === 'stylesheet')
    .map(link => [link.getAttribute('href'), link])
);

// 当前页已缓存，最多还需要加载另一个实验室。快速退出再进时复用同一批标记和样式。
let loading;
function screenFor(type) {
  if (screens.has(type)) return screens.get(type);
  return (loading ??= loadScreen(type).finally(() => {
    loading = null;
  }));
}
function loadStyle(path) {
  if (sheets.has(path)) return;
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = path;
    link.media = 'not all';
    link.onload = () => {
      sheets.set(path, link);
      resolve();
    };
    link.onerror = () => {
      link.remove();
      reject(Error('实验室样式加载失败，请重试。'));
    };
    document.querySelector('link[data-tutorial-styles]').before(link);
  });
}

async function loadScreen(type) {
  // 跨实验室课程按需取另一张正式页面的标记，不执行第二套页面脚本。
  const response = await fetch(type === 'dialogue' ? './dialogue.html' : './');
  if (!response.ok) throw Error('实验室未加载，请检查本地服务。');
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  if (!doc.querySelector(type === 'dialogue' ? '#lab-input' : '#canvas'))
    throw Error('未找到本课需要的实验室。');
  const screen = definition(doc);
  const styles = screen.styles.map(loadStyle);
  const failed = (await Promise.allSettled(styles)).find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  screens.set(type, screen);
  return screen;
}
function show(type, body) {
  const screen = screens.get(type);
  for (const [path, link] of sheets) link.media = screen.styles.includes(path) ? 'all' : 'not all';
  document.title = screen.title;
  document.body = body;
}

// 首屏模块由页面静态导入，浏览器在触发 load 之前就能绑定交互。只有跨实验室教程才动态加载。
export async function startWorkspace(home, mount) {
  const original = document.body;
  screens.set(home, definition(document));
  const working = session();
  activate(working);
  const workspace = await mount(working);
  let saved;

  // 原现场只离开文档树，保留未发输入、撤销栈、交互状态及已有监听器。练习结束原样接回。
  async function enter(id, lesson, signal, coach) {
    const type = ['dialogue', 'evaluation'].includes(lesson.layout) ? 'dialogue' : 'canvas';
    const [screen, app] = await Promise.all([screenFor(type), type === home ? { mount } : load(type)]);
    signal.throwIfAborted();
    await workspace.suspend?.(signal);
    if (signal.aborted) {
      workspace.resume?.();
      signal.throwIfAborted();
    }
    const scroll = [...original.querySelectorAll('*')]
      .filter(n => n.scrollLeft || n.scrollTop)
      .map(n => [n, n.scrollLeft, n.scrollTop]);
    const current = session(id, lesson.flow);
    saved = {
      current,
      scroll,
      x: scrollX,
      y: scrollY,
      modals: [...original.querySelectorAll('dialog:modal')],
    };
    activate(current);
    show(type, document.importNode(screen.body, true));
    document.body.append(coach);
    window.scrollTo(0, 0);
    const api = await app.mount(current);
    signal.throwIfAborted();
    return api;
  }

  function leave() {
    if (!saved) return;
    const { current, scroll, x, y, modals } = saved;
    saved = null;
    current.close();
    for (const dialog of document.querySelectorAll('dialog')) if (dialog.open) dialog.close();
    activate(working);
    show(home, original);
    // 移出文档会让原生弹窗脱离顶层，但仍保留 open。恢复预览、历史等深链接的焦点边界。
    for (const dialog of modals) {
      if (!dialog.open || dialog.matches(':modal')) continue;
      dialog.removeAttribute('open');
      dialog.showModal();
    }
    workspace.resume?.();
    for (const [el, left, top] of scroll) el.scrollTo(left, top);
    window.scrollTo(x, y);
  }

  enableGuide(home === 'dialogue' ? 'refund' : 'wire', { enter, leave });
}
