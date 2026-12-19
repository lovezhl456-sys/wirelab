// 高亮和步骤卡都跟随真实控件。业务弹窗会把页面其余元素设为 inert，打开时把提示移入同一层。
export function spotlight(coach, signal) {
  const shade = document.createElement('div');
  shade.className = 'guide-shade';
  shade.setAttribute('aria-hidden', 'true');
  let target,
    frame = 0,
    finished = false;
  function layer() {
    const host = document.querySelector('dialog[open]') || document.body;
    if (coach.parentElement !== host) host.append(coach);
    if (shade.parentElement !== host) host.append(shade);
  }
  function draw() {
    frame = 0;
    if (signal.aborted) return;
    layer();
    const screen = window.visualViewport;
    const x = screen?.offsetLeft || 0,
      y = screen?.offsetTop || 0;
    const width = screen?.width || innerWidth,
      height = screen?.height || innerHeight;
    const pad = width < 560 ? 9 : 16;
    const w = coach.offsetWidth,
      h = coach.offsetHeight;
    const left = x + pad,
      right = x + width - w - pad,
      top = y + pad,
      bottom = Math.max(top, y + height - h - pad);
    let cx = right,
      cy = bottom;
    if (target?.isConnected) {
      const r = target.getBoundingClientRect();
      const marks = [...document.querySelectorAll('.guide-pin,.guide-ring')];
      const bounds = marks.length ? marks.map(n => n.getBoundingClientRect()) : [r];
      const gap = marks.length ? 43 : 9;
      const a = Math.max(x + 2, Math.min(...bounds.map(b => b.left)) - gap);
      const b = Math.min(x + width - 2, Math.max(...bounds.map(b => b.right)) + gap);
      const c = Math.max(y + 2, Math.min(...bounds.map(b => b.top)) - gap);
      const d = Math.min(y + height - 2, Math.max(...bounds.map(b => b.bottom)) + gap);
      shade.hidden = finished || b <= a || d <= c;
      const focus =
        marks.length && (target.id === 'canvas' || target.closest('#canvas'))
          ? document.getElementById('canvas').getBoundingClientRect()
          : r;
      const clip = (v, min, max) => Math.max(min, Math.min(max, v));
      const l = clip(focus.left - 6, x, x + width),
        t = clip(focus.top - 6, y, y + height);
      const rw = clip(focus.right + 6, l, x + width) - l,
        rh = clip(focus.bottom + 6, t, y + height) - t;
      Object.assign(shade.style, { left: l + 'px', top: t + 'px', width: rw + 'px', height: rh + 'px' });
      // 保持「下一步」靠近同一个角，若会盖住目标才翻转，窄屏优先在上下两端切换。
      const distance = ([px, py]) =>
        Math.max(0, Math.min(px + w, b) - Math.max(px, a)) *
        Math.max(0, Math.min(py + h, d) - Math.max(py, c));
      /** @type {[number, number][]} */
      const corners = [
        [right, bottom],
        [left, bottom],
        [right, top],
        [left, top],
      ];
      if (marks.length && width > 700) corners.sort((p, q) => q[0] - p[0]);
      [cx, cy] = corners.sort((p, q) => distance(p) - distance(q))[0];
    } else shade.hidden = true;
    coach.style.left = Math.round(cx) + 'px';
    coach.style.top = Math.round(cy) + 'px';
  }
  function update() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(draw);
  }
  const size = new ResizeObserver(update);
  size.observe(coach);
  const modal = new MutationObserver(() => {
    layer();
    update();
  });
  modal.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  document.addEventListener('scroll', update, { signal, capture: true, passive: true });
  window.visualViewport?.addEventListener('resize', update, { signal });
  window.visualViewport?.addEventListener('scroll', update, { signal });
  signal.addEventListener(
    'abort',
    () => {
      size.disconnect();
      modal.disconnect();
      cancelAnimationFrame(frame);
      shade.remove();
    },
    { once: true }
  );
  draw();
  return (el, review = false) => {
    finished = review;
    if (target) size.unobserve(target);
    target = el;
    if (target) size.observe(target);
    cancelAnimationFrame(frame);
    draw();
  };
}
