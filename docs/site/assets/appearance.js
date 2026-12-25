/* 首次绘制前读取站点偏好。主视觉、画廊、局部控件和下载页共用这一份画境。 */
(() => {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const color = document.querySelector('meta[name="theme-color"]');
  const scenes = ['river', 'coast', 'glass', 'sketchbook', 'ink'];
  root.classList.add('js');

  function read(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, value); } catch { /* 关闭本地存储时，当前页面依然可切换。 */ }
  }
  let mode = read('enest-site-theme');
  function applyMode() {
    const dark = mode === 'dark' || (mode !== 'light' && system.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    color.content = dark || root.dataset.scene === 'ink' ? '#14282d' : '#ede9dc';
    const toggle = document.querySelector('.mode');
    if (toggle) {
      toggle.title = dark ? '切换到白天' : '切换到夜晚';
      toggle.setAttribute('aria-label', toggle.title);
    }
  }
  function applyScene(value) {
    root.dataset.scene = scenes.includes(value) ? value : 'river';
    applyMode();
  }
  applyScene(read('enest-site-scene'));
  window.addEventListener('scenery', event => {
    applyScene(event.detail);
    save('enest-site-scene', root.dataset.scene);
  });
  system.addEventListener('change', applyMode);
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.querySelector('.mode');
    toggle.hidden = false;
    applyMode();
    toggle.addEventListener('click', () => {
      mode = root.dataset.theme === 'dark' ? 'light' : 'dark';
      save('enest-site-theme', mode);
      applyMode();
    });
  });
})();
