/* 两条插件画廊自动反向流动，离开当前屏、查看详情或开始手动浏览时让出控制。 */
(() => {
  const gallery = document.querySelector('.gallery');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const tracks = [...gallery.querySelectorAll('.portfolio')].map(track => ({
    track, span: 0, x: 0, paused: false,
    speed: track.classList.contains('first-row') ? 47 : -39
  }));
  let visible = false;
  let handle;
  let previous = 0;

  function flowing() {
    return visible && !document.hidden && !reduced.matches && !document.querySelector('dialog[open]');
  }
  function draw(now) {
    const elapsed = previous ? Math.min(64, now - previous) / 1000 : 0;
    previous = now;
    for (const row of tracks) {
      if (!row.span || row.paused) continue;
      row.x = (row.x + row.speed * elapsed + row.span) % row.span;
      row.track.scrollLeft = row.x;
    }
    handle = requestAnimationFrame(draw);
  }
  function sync() {
    cancelAnimationFrame(handle);
    previous = 0;
    for (const row of tracks) row.x = row.track.scrollLeft;
    if (flowing() && tracks.some(row => !row.paused)) handle = requestAnimationFrame(draw);
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(gallery);
  for (const row of tracks) {
    const track = row.track;
    const first = track.querySelector('.belt');
    new ResizeObserver(() => {
      row.span = first.getBoundingClientRect().width;
      if (!track.scrollLeft && row.speed < 0 && !reduced.matches) track.scrollLeft = row.span;
      sync();
    }).observe(first);
    const engagement = () => {
      row.paused = track.matches(':hover, :focus-within, :active');
      sync();
    };
    for (const event of ['pointerenter', 'pointerleave', 'focusin', 'focusout']) {
      track.addEventListener(event, () => requestAnimationFrame(engagement));
    }
    track.addEventListener('touchstart', () => {
      row.paused = true;
      sync();
    }, { passive: true });
    track.addEventListener('touchend', () => {
      row.paused = false;
      sync();
    }, { passive: true });
    track.addEventListener('touchcancel', engagement);
  }
  reduced.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  const dialogs = new MutationObserver(sync);
  for (const dialog of document.querySelectorAll('dialog')) dialogs.observe(dialog, { attributeFilter: ['open'] });
  sync();
})();
