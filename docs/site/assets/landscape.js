/* 画境与小窗口预览共用选择。自动动画在离开画面、后台和用户暂停时一起停下。 */
(() => {
  const cover = document.querySelector('.cover');
  const choices = cover.querySelector('.scenes');
  const pause = cover.querySelector('.pause');
  const seal = cover.querySelector('.seal');
  const water = cover.querySelector('.splashes');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const birds = cover.querySelector('.birds');
  let visible = true;

  choices.hidden = false;
  choices.addEventListener('click', event => {
    const option = event.target.closest('[data-scene-name]');
    if (!option) return;
    window.dispatchEvent(new CustomEvent('scenery', { detail: option.dataset.sceneName }));
  });
  function markScene() {
    const next = document.documentElement.dataset.scene;
    for (const button of choices.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.sceneName === next));
    }
    const label = choices.querySelector('[aria-pressed="true"]').title;
    if (seal.textContent !== label && !motion.matches) {
      seal.animate([{ opacity: 0, scale: 1.45 }, { scale: .93, offset: .6 }, { opacity: 1, scale: 1 }], { duration: 540 });
    }
    seal.replaceChildren(label.slice(0, 2), document.createElement('br'), label.slice(2));
    choices.querySelector('span').textContent = label;
  }
  markScene();
  window.addEventListener('scenery', markScene);

  function updateView() {
    cover.classList.toggle('offscreen', !visible || document.hidden);
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updateView();
  });
  observer.observe(cover);
  document.addEventListener('visibilitychange', updateView);

  function setPause(paused) {
    cover.classList.toggle('paused', paused);
    pause.title = paused ? '播放背景动画' : '暂停背景动画';
    pause.setAttribute('aria-label', pause.title);
    if (paused) water.replaceChildren();
  }
  pause.hidden = false;
  setPause(false);
  pause.addEventListener('click', () => setPause(!cover.classList.contains('paused')));
  motion.addEventListener('change', () => water.replaceChildren());

  // 上方惊动飞鸟，下方荡起水纹。滚动和触摸滑动不会触发 click。
  cover.addEventListener('click', event => {
    if (event.target.closest('a, button') || motion.matches || cover.classList.contains('paused')) return;
    const rect = cover.getBoundingClientRect();
    const y = event.clientY - rect.top;
    if (y < rect.height * .57) {
      birds.animate([
        { transform: 'translateY(0)' },
        { transform: 'translateY(-55px) rotate(-8deg)', offset: .36 },
        { transform: 'translateY(0)' }
      ], { duration: 2300, easing: 'ease-in-out' });
      return;
    }
    const ring = document.createElement('i');
    ring.style.left = event.clientX - rect.left + 'px';
    ring.style.top = event.clientY - water.getBoundingClientRect().top + 'px';
    ring.addEventListener('animationend', () => ring.remove(), { once: true });
    water.append(ring);
    if (water.childElementCount > 8) water.firstElementChild.remove();
  });
})();
