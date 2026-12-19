import { closestControl } from '../shared/dom.js';
import { practice } from '../shared/session.js';
export function enableGuide(preferred, workspace) {
  const entry = document.querySelector('[data-open-guide]');
  if (!(entry instanceof HTMLButtonElement)) return;
  entry.disabled = false;
  async function launch(trigger, course) {
    if (!trigger || trigger.disabled || practice) return;
    trigger.disabled = true;
    try {
      const { openGuide } = await import('./controller.js');
      trigger.disabled = false;
      openGuide(preferred, trigger, course, workspace);
    } catch (error) {
      trigger.textContent = '重试加载教程';
      trigger.title = error.message;
    } finally {
      trigger.disabled = false;
    }
  }
  document.addEventListener('click', event => launch(closestControl(event.target, '[data-open-guide]')));
  const url = new URL(location.href);
  const course = url.searchParams.get('tutorial');
  if (course) {
    url.searchParams.delete('tutorial');
    history.replaceState(history.state, '', url);
    launch(entry, course);
  }
}
