import { el, htmlElements } from '../shared/dom.js';
import { button, glyph, closeButton, progress } from './controls.js';
import { createMenu } from './menu.js';
import { lessons, courseOrder, progressKey, readProgress } from './catalog.js';

const cache = new Map();
const read = id => cache.get(id) || readProgress(id, { getItem: key => localStorage.getItem(key) });
const recentKey = 'wirelab.tutorial.recent';
function latest() {
  try {
    return localStorage.getItem(recentKey);
  } catch {
    return null;
  }
}
function save(id, p) {
  cache.set(id, p);
  try {
    localStorage.setItem(progressKey(id), JSON.stringify(p));
    if (p.step && p.step < lessons[id].steps.length && latest() !== id) localStorage.setItem(recentKey, id);
    return true;
  } catch {
    return false;
  }
}
window.addEventListener('storage', e => {
  if (!e.key || e.key.startsWith(progressKey(''))) cache.clear();
});
export function openGuide(preferred, trigger, course, workspace) {
  const initialLevel = /^P[0-2]$/.test(course) ? course : '';
  if (initialLevel || course === 'center') course = null;
  if (course && !Object.hasOwn(lessons, course)) return;
  if (document.getElementById('guide-window')) return;
  const dialog = el('dialog');
  dialog.id = 'guide-window';
  dialog.setAttribute('aria-labelledby', 'guide-title');
  const order = courseOrder(preferred);
  let dispose = () => {};
  function exit() {
    dispose();
    dialog.close();
    dialog.remove();
    document.documentElement.classList.remove('guide-open');
    const origin = trigger.isConnected ? trigger : document.querySelector('.guide-entry');
    origin?.focus({ preventScroll: true });
  }
  dialog.oncancel = e => {
    e.preventDefault();
    exit();
  };
  dialog.onkeydown = event => {
    if (event.key !== 'Tab') return;
    const items = [...htmlElements(dialog, 'button:enabled,input:enabled,select:enabled')].filter(
      el => el.getClientRects().length
    );
    const first = items[0],
      last = items.at(-1);
    if (event.target !== (event.shiftKey ? first : last)) return;
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  };
  let last = latest() || preferred;
  const progressOf = id => {
    const p = read(id),
      total = lessons[id].steps.length,
      complete = p.step - p.skipped.length;
    const state = complete === total ? 'done' : p.step === total ? 'skipped' : p.step ? 'active' : 'new';
    return { ...p, complete, total, state };
  };
  function openCourse(id) {
    const p = progressOf(id);
    if (p.state === 'skipped') {
      begin(id, { step: Math.min(...p.skipped), skipped: [] }, p.skipped);
      return;
    }
    begin(id, p.state === 'active' ? p : { step: 0, skipped: [] });
  }

  const showMenu = createMenu({ dialog, order, progressOf, openCourse, exit, initialLevel });
  function menu() {
    dispose();
    dispose = () => {};
    showMenu(last);
  }
  function begin(id, checkpoint, review) {
    dispose();
    last = id;
    dialog.close();
    dialog.remove();
    document.documentElement.classList.remove('guide-open');
    const life = new AbortController(),
      { signal } = life;
    const preparation = new AbortController();
    const coach = el('aside', null, 'guide-session');
    coach.id = 'guide-window';
    coach.setAttribute('aria-label', '操作引导');
    coach.style.setProperty('--course', 'var(--' + lessons[id].color + ')');
    const lesson = lessons[id],
      total = lesson.steps.length;
    let p = { step: checkpoint.step, skipped: [...checkpoint.skipped] };
    // 补练只把未完成的步骤交给学员，已完成的部分按原样重建。
    const progressToSave = () =>
      review ? { step: total, skipped: [...p.skipped, ...review.filter(i => i >= p.step)] } : p;
    let saved = save(id, progressToSave()),
      timer;
    const header = el('header'),
      footer = el('footer'),
      title = el('h2', lesson.title);
    title.id = 'guide-title';
    const restart = () => begin(id, { step: 0, skipped: [] });
    const retry = () => begin(id, p, review);
    const stop = button('暂停', menu);
    stop.title = '暂停教程，回到课程目录';
    stop.prepend(glyph('pause'));
    const badge = el('span', review ? '补练' : '练习', 'guide-badge');
    badge.title = '本课使用临时数据，退出后回到原工作区';
    const reset = button('重来', restart);
    coach.addEventListener('click', event => event.stopPropagation());
    header.append(badge, title, reset, stop, closeButton(exit));
    const count = el('span', null, 'guide-count'),
      copy = el('div', null, 'guide-copy');
    const headline = el('h3'),
      text = el('p'),
      tools = el('div', null, 'guide-actions');
    const storage = el('small', '进度仅在当前页面保留');
    storage.hidden = saved;
    copy.setAttribute('role', 'status');
    copy.setAttribute('aria-live', 'polite');
    copy.append(headline, text, storage);
    const track = el('div', null, 'guide-track');
    const progressBar = progress(0, total);
    track.append(progressBar);
    footer.append(count, copy, tools);
    coach.append(header, track, footer);
    (document.querySelector('dialog:modal') || document.body).append(coach);
    coach.dataset.loading = 'true';
    reset.disabled = true;
    // 载入另一张正式页面或恢复进度时，原控件可能还在屏幕上。只接受引导卡上的操作。
    function protect(event) {
      if (!event.isTrusted || (!coach.dataset.loading && !coach.dataset.error)) return;
      const key = event.type === 'keydown' && event.key;
      if (key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        exit();
        return;
      }
      if (key === 'Tab') {
        const items = [...htmlElements(coach, 'button:enabled')];
        const i = items.indexOf(event.target);
        items[(i + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      } else if (coach.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    // 恢复示例消息会由业务代码调用 requestSubmit，不能拦截它派发的 submit。
    for (const type of ['pointerdown', 'click', 'auxclick', 'keydown', 'contextmenu'])
      window.addEventListener(type, protect, { capture: true, signal });
    function message(title, description, isError = false) {
      headline.textContent = title;
      text.textContent = description;
      footer.classList.toggle('guide-error', isError);
    }
    function report(n) {
      count.textContent = Math.min(total, n + 1) + ' / ' + total;
      const record = progressToSave();
      progressBar.value = record.step - record.skipped.length;
      progressBar.setAttribute('aria-label', '已完成 ' + progressBar.value + ' / ' + total + ' 步');
    }
    function fail(reason) {
      if (signal.aborted || coach.dataset.error) return;
      preparation.abort();
      clearTimeout(timer);
      guide.shutdown?.();
      delete coach.dataset.loading;
      coach.dataset.error = 'true';
      reset.disabled = false;
      tools.removeAttribute('aria-busy');
      message('这一步没有完成', reason || '练习尚未就绪，请重试。', true);
      tools.replaceChildren(button('重试本步', retry, 'guide-primary'), button('课程目录', menu));
      tools.querySelector('button').focus({ preventScroll: true });
    }
    function done() {
      const skipped = p.skipped.length;
      stop.hidden = true;
      tools.removeAttribute('aria-busy');
      message(skipped ? '已看完 · ' + skipped + ' 步待补练' : '完成了！' + lesson.title, lesson.finish);
      footer.classList.add('guide-finished');
      const index = order.indexOf(id);
      const follow = [...order.slice(index + 1), ...order.slice(0, index)].find(
        key => lessons[key].topic === lesson.topic && progressOf(key).state !== 'done'
      );
      tools.replaceChildren(button('课程目录', menu));
      if (follow && !skipped) {
        const more = button('下一课 →', () => openCourse(follow));
        more.title = lessons[follow].title;
        tools.append(more);
      }
      tools.append(button(skipped ? '重新练习' : '返回工作区', skipped ? restart : exit, 'guide-primary'));
    }
    function display(n, skipped, api) {
      if (signal.aborted) return;
      clearTimeout(timer);
      delete coach.dataset.loading;
      reset.disabled = false;
      p = { step: n, skipped: [...skipped] };
      saved = save(id, progressToSave());
      storage.hidden = saved;
      report(n);
      if (n === total) {
        done();
        return;
      }
      const step = lesson.steps[n];
      message(step.title, step.help);
      const locate = button('指给我看', () => api.locate());
      const demo = button('演示一次', () => api.demo());
      demo.prepend(glyph('play'));
      const skip = button('跳过', () => api.skip(), 'guide-skip');
      const next = button('下一步 · ' + step.next, () => api.next(), 'guide-primary guide-next');
      demo.title = '只看操作提示，停在这一步';
      next.title = '演示并完成当前操作';
      tools.replaceChildren(skip, locate, demo, next);
      tools.removeAttribute('aria-busy');
    }
    const guide = {
      id,
      coach,
      checkpoint: p,
      review,
      display,
      fail,
      exit,
      pause: menu,
      busy: value => {
        tools.setAttribute('aria-busy', String(value));
        for (const b of tools.querySelectorAll('button')) b.disabled = value;
      },
      rewind: n => begin(id, { step: n, skipped: p.skipped.filter(v => v < n) }, review),
      hint: (msg, warning = false) => {
        if (signal.aborted || p.step === total) return;
        const step = lesson.steps[p.step];
        message(step.title, msg || step.help, warning);
      },
    };
    dispose = () => {
      life.abort();
      preparation.abort();
      clearTimeout(timer);
      guide.shutdown?.();
      coach.remove();
      const root = document.documentElement;
      delete root.dataset.lesson;
      delete root.dataset.layout;
      delete root.dataset.step;
      workspace.leave();
    };
    report(p.step);
    message(lesson.title, p.step ? '正在恢复练习进度…' : '正在准备示例，原工作区将完整保留。');
    timer = setTimeout(() => fail('准备时间较长。请检查本地服务或稍后重试。'), p.step ? 60000 : 20000);
    stop.focus({ preventScroll: true });
    async function start() {
      const [{ startTour }, api] = await Promise.all([
        import('./runner.js'),
        workspace.enter(id, lesson, preparation.signal, coach),
      ]);
      if (!signal.aborted && !coach.dataset.error) await startTour(guide, api);
    }
    start().catch(error => fail(error.message));
  }
  if (course) {
    const progress = read(course);
    if (progress.step < lessons[course].steps.length) {
      last = course;
      openCourse(course);
      return;
    }
  }
  menu();
  const focus = dialog.querySelector(course ? '[data-course="' + course + '"]' : '[data-course]');
  if (focus instanceof HTMLElement) focus.focus({ preventScroll: true });
  if (course) focus.scrollIntoView({ block: 'nearest' });
}
