import { el } from '../shared/dom.js';
import { button, glyph, closeButton, progress } from './controls.js';
import { topics, lessons, levels } from './catalog.js';
export function createMenu({ dialog, order, progressOf, openCourse, exit, initialLevel }) {
  let category = '',
    level = initialLevel,
    filter = '',
    query = '';
  return function renderMenu(last) {
    if (!dialog.isConnected) document.body.append(dialog);
    document.documentElement.classList.add('guide-open');
    dialog.className = 'guide-menu';
    const history = new Map(order.map(id => [id, progressOf(id)]));
    const finished = ids => ids.filter(id => history.get(id).state === 'done').length;
    const head = el('header'),
      heading = el('div'),
      title = el('h2', '教程中心');
    title.id = 'guide-title';
    heading.append(el('small', 'WIRELAB　/　LEARN'), title);
    const total = finished(order),
      stats = el('div', null, 'guide-stats');
    stats.append(el('span', '已完成 ' + total + ' / ' + order.length + ' 课'), progress(total, order.length));
    head.append(heading, stats, closeButton(exit));

    const body = el('div', null, 'guide-library'),
      side = el('nav'),
      main = el('section', null, 'guide-results');
    side.setAttribute('aria-label', '课程主题');
    const filters = el('div', null, 'guide-filters'),
      search = el('input'),
      state = el('select');
    search.type = 'search';
    search.placeholder = '搜课程、操作或节点';
    search.value = query;
    search.setAttribute('aria-label', '搜索课程');
    state.setAttribute('aria-label', '学习状态');
    for (const [value, label] of [
      ['', '全部进度'],
      ['active', '继续学习'],
      ['new', '未开始'],
      ['skipped', '待补练'],
      ['done', '已完成'],
    ])
      state.add(new Option(label, value));
    state.value = filter;
    const grid = el('div', null, 'guide-courses'),
      list = el('div', null, 'guide-list');
    const headingRow = el('div', null, 'guide-results-head'),
      summary = el('strong');
    summary.setAttribute('role', 'status');
    const reset = button('清除筛选', () => {
      query = filter = category = level = search.value = state.value = '';
      render();
    });
    headingRow.append(summary, reset);
    filters.append(search, state);
    const banner = button('', null, 'guide-feature');
    const tabs = [];
    function tab(label, iconName, ids, topic = '', group = '') {
      const b = button('', () => {
        category = topic;
        level = group;
        render();
      });
      b.dataset.topic = topic || group || 'all';
      b.append(glyph(iconName), el('span', label), el('small', finished(ids) + '/' + ids.length));
      tabs.push({ b, topic, group });
      side.append(b);
    }
    tab('全部课程', 'book', order);
    for (const [i, label] of levels.entries()) {
      const ids = order.filter(id => lessons[id].level === i);
      if (!ids.length) continue;
      side.append(el('small', 'P' + i + '　' + label));
      for (const [topic, [name, iconName]] of Object.entries(topics)) {
        const group = ids.filter(id => lessons[id].topic === topic);
        if (group.length) tab(name, iconName, group, topic);
      }
    }
    const grade = el('div', null, 'guide-levels');
    for (const [i, label] of ['不限难度', ...levels].entries()) {
      const key = i ? 'P' + (i - 1) : '';
      const b = button(key ? key + ' ' + label : label, () => {
        category = '';
        level = key;
        render();
      });
      b.dataset.level = key;
      grade.append(b);
    }
    const note = el('p', '练习使用独立示例。在正式界面点高亮处操作，或点「下一步」自动演示。', 'guide-note');
    note.prepend(glyph('book'));
    const matches = id => {
      const item = lessons[id];
      if (
        (category && item.topic !== category) ||
        (level && 'P' + item.level !== level) ||
        (filter && history.get(id).state !== filter)
      )
        return false;
      if (!query.trim()) return true;
      const text = [
        item.title,
        item.intro,
        topics[item.topic][0],
        item.keywords || '',
        ...item.steps.flatMap(s => [s.title, s.next, s.help]),
      ]
        .join(' ')
        .toLowerCase();
      return query
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .every(key => text.includes(key));
    };
    function card(id) {
      const lesson = lessons[id],
        p = history.get(id);
      const b = button('', () => openCourse(id));
      b.dataset.course = id;
      b.dataset.progress = p.state;
      b.style.setProperty('--course', 'var(--' + lesson.color + ')');
      const meta = el('div'),
        tail = el('div');
      meta.append(glyph(lesson.icon), el('span', topics[lesson.topic][0]), el('small', 'P' + lesson.level));
      const label = {
        done: '已完成 · 重练',
        active: '继续第 ' + (p.step + 1) + ' 步',
        skipped: '待补练 ' + p.skipped.length + ' 步',
        new: '开始',
      }[p.state];
      tail.append(el('span', p.total + ' 步 · 约 ' + lesson.time), el('strong', label + ' →'));
      b.append(meta, el('h3', lesson.title), el('p', lesson.intro), tail, progress(p.complete, p.total));
      return b;
    }
    function render() {
      const ids = order.filter(matches);
      for (const { b, topic, group } of tabs)
        b.setAttribute('aria-pressed', String(topic === category && group === level));
      for (const b of grade.querySelectorAll('button'))
        b.setAttribute('aria-pressed', String(b.dataset.level === level));
      reset.hidden = !category && !filter && !query && !level;
      summary.textContent =
        (category ? topics[category][0] : level || '全部课程') + ' · ' + ids.length + ' 课';
      const active = ids.filter(id => history.get(id).state === 'active');
      const choice = active.includes(last)
        ? last
        : active[0] || ids.find(id => history.get(id).state !== 'done');
      banner.hidden = !!query || !!filter || !!category || !!level || !choice;
      if (!banner.hidden) {
        const item = lessons[choice],
          p = history.get(choice),
          intro = el('div');
        intro.append(
          el(
            'small',
            p.state === 'active'
              ? '继续学习　/　第 ' + (p.step + 1) + ' 步'
              : '推荐练习　/　' + topics[item.topic][0]
          ),
          el('h3', item.title),
          el('p', p.state === 'active' ? item.steps[p.step].title : item.intro)
        );
        banner.replaceChildren(intro, el('span', (p.state === 'active' ? '继续练习' : '去练习') + ' →'));
        banner.onclick = () => openCourse(choice);
      }
      grid.replaceChildren(...ids.map(card));
      if (!ids.length)
        grid.append(el('p', '这里还没有匹配的课程。试试其他关键词，或清除筛选。', 'guide-empty'));
      list.scrollTop = 0;
    }
    search.oninput = () => {
      query = search.value;
      render();
    };
    state.onchange = () => {
      filter = state.value;
      render();
    };
    list.append(banner, headingRow, grid);
    main.append(filters, grade, list, note);
    body.append(side, main);
    dialog.replaceChildren(head, body);
    render();
    if (!dialog.open) dialog.showModal();
    if (dialog.open) {
      const current = grid.querySelector('[data-course="' + last + '"]');
      (current instanceof HTMLElement ? current : search).focus({ preventScroll: true });
      current?.scrollIntoView({ block: 'nearest' });
    }
  };
}
