import { icon } from './icons.js';
export function bindTheme(button, session) {
  const page = document.documentElement;
  function render() {
    const light = page.dataset.theme === 'light';
    button.innerHTML = icon(light ? 'moon' : 'sun');
    button.title = light ? '切换到深色模式' : '切换到浅色模式';
    button.setAttribute('aria-label', button.title);
  }
  button.onclick = () => {
    if (session.course) return;
    page.dataset.theme = page.dataset.theme === 'light' ? 'dark' : 'light';
    try {
      session.local().setItem('wirelab-theme', page.dataset.theme);
    } catch {
      // 浏览器限制存储时，主题仅在当前页面生效。
    }
    render();
  };
  render();
}
