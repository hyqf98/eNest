/* 两页共用的导航。小屏在关闭菜单时把焦点还给打开按钮。 */
(() => {
  const header = document.querySelector('.masthead');
  const button = header.querySelector('.menu');
  const narrow = matchMedia('(max-width: 920px)');
  button.hidden = false;
  const chooser = header.querySelector('.swatch');
  const styles = header.querySelector('#styles');
  const names = { river: '烟江行舟', coast: '晴空海岸', glass: '暖色玻璃', sketchbook: '素描本', ink: '石墨玻璃' };
  chooser.hidden = false;

  function palette(open) {
    styles.hidden = !open;
    chooser.setAttribute('aria-expanded', String(open));
    if (open) menu(false);
  }
  function markPalette() {
    const scene = document.documentElement.dataset.scene;
    chooser.title = '全站主题 · ' + names[scene];
    for (const item of styles.children) {
      item.setAttribute('aria-pressed', String(item.value === scene));
    }
  }
  for (const [value, name] of Object.entries(names)) {
    const option = document.createElement('button');
    const swatch = document.createElement('i');
    swatch.dataset.sceneName = value;
    option.value = value;
    option.setAttribute('aria-label', name);
    option.type = 'button';
    option.append(swatch, name);
    option.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('scenery', { detail: value }));
      palette(false);
      chooser.focus({ preventScroll: true });
    });
    styles.append(option);
  }
  markPalette();
  window.addEventListener('scenery', markPalette);
  chooser.addEventListener('click', () => palette(styles.hidden));
  document.addEventListener('focusin', event => {
    if (event.target !== chooser && !styles.contains(event.target)) palette(false);
  });

  function menu(open) {
    header.classList.toggle('open', open);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? '收起导航' : '打开导航');
  }
  button.addEventListener('click', () => menu(!header.classList.contains('open')));
  narrow.addEventListener('change', () => menu(false));
  document.addEventListener('click', event => {
    if (!chooser.contains(event.target) && !styles.contains(event.target)) palette(false);
    if (!button.contains(event.target) && header.classList.contains('open')) menu(false);
  });
  header.addEventListener('focusout', event => {
    if (event.relatedTarget && !header.contains(event.relatedTarget)) menu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !styles.hidden) {
      palette(false);
      chooser.focus({ preventScroll: true });
    }
    if (event.key === 'Escape' && header.classList.contains('open')) {
      menu(false);
      button.focus();
    }
  });
  const sections = document.querySelectorAll('main > section[id]');
  if (document.body.classList.contains('home')) {
    const destinations = { personal: 'features', scenarios: 'catalog', panels: 'desktop' };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const id = entry.target.id;
        for (const link of header.querySelectorAll('nav a')) {
          if (link.hash === '#' + (destinations[id] || id)) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        }
      }
    }, { rootMargin: '-20% 0px -20% 0px' });
    sections.forEach(section => observer.observe(section));
  }
  // 短促滚动和原地来回抖动都不收起顶栏。惯性滚动或场景吸附会延后显示。
  const hideAfterMs = 100;
  const hideDistance = 20;
  const revealAfterMs = 420;
  let scrollStart;
  let revealTimer;
  function showBar() {
    clearTimeout(revealTimer);
    scrollStart = null;
    header.classList.remove('scrolling');
  }
  function updateBarBackground() {
    if (window.scrollY > 28) header.classList.add('stuck');
    else if (window.scrollY < 12) header.classList.remove('stuck');
  }
  updateBarBackground();
  window.addEventListener('scroll', () => {
    updateBarBackground();
    clearTimeout(revealTimer);
    revealTimer = setTimeout(showBar, revealAfterMs);
    if (header.classList.contains('scrolling')) return;

    const now = performance.now();
    scrollStart ??= { time: now, y: window.scrollY };
    if (now - scrollStart.time < hideAfterMs || Math.abs(window.scrollY - scrollStart.y) < hideDistance) return;
    menu(false);
    palette(false);
    header.classList.add('scrolling');
  }, { passive: true });
  header.addEventListener('focusin', showBar);
  window.addEventListener('pageshow', showBar);
})();
