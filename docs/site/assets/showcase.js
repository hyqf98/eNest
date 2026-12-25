/* 主题、原生窗口截图与局部演示。只有站点外观偏好跨页面保留。 */
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const mosaic = document.querySelector('.mosaic');
  const slices = mosaic.querySelector('.slices');
  const options = mosaic.querySelector('.mosaic-options');
  const pieces = [...slices.children];
  const scenes = [...document.querySelectorAll('main > section')];
  const form = document.querySelector('.adjust');
  const sample = document.querySelector('.quick-shot');
  options.hidden = false;
  form.hidden = false;
  let frame;
  const limit = v => Math.min(1, Math.max(0, v));

  // 保留浏览器滚动惯性。每帧只读取一次区段位置，再统一写入画面的位移。
  function scrollScenes() {
    frame = null;
    if (reduced.matches) return;
    const height = window.innerHeight;
    const positions = scenes.map(scene => scene.getBoundingClientRect());
    positions.forEach((rect, index) => {
      if (rect.bottom < 0 || rect.top > height) return;
      const scene = scenes[index];
      const offset = rect.top > 0 ? rect.top : Math.min(0, rect.bottom - height);
      const travel = Math.max(-1, Math.min(1, -offset / height));
      scene.style.setProperty('--travel', travel);
      if (scene === mosaic) {
        const spread = Math.pow(limit(Math.abs(travel) / .74), 1.25);
        scene.style.setProperty('--spread', spread);
      }
    });
  }
  function requestScroll() {
    if (!frame) frame = requestAnimationFrame(scrollScenes);
  }
  window.addEventListener('scroll', requestScroll, { passive: true });
  window.addEventListener('resize', requestScroll);
  reduced.addEventListener('change', requestScroll);
  requestScroll();

  // 拼图的四块画面共用同一套边界，铺开时相邻两片始终共用一条切线。
  function unfold(look) {
    const expanded = look !== 'all';
    mosaic.classList.toggle('opened', expanded);
    const index = pieces.findIndex(piece => piece.dataset.slice === look);
    for (let i = 0; i < 3; i++) {
      const edge = expanded ? (i < index ? 0 : 100) : (i + 1) * 25;
      slices.style.setProperty('--edge-' + i, edge + '%');
    }
    for (const piece of pieces) {
      const active = piece.dataset.slice === look;
      piece.inert = expanded && !active;
      piece.dataset.zoom = active ? 'true' : 'false';
      piece.setAttribute('aria-label', (active ? '放大' : '铺开') + piece.querySelector('img').alt);
    }
    for (const button of options.children) {
      button.setAttribute('aria-pressed', String(button.dataset.tile === look));
    }
    if (expanded) syncScenery(look);
  }
  options.addEventListener('click', event => {
    const button = event.target.closest('[data-tile]');
    if (!button) return;
    const look = button.dataset.tile;
    if (look === 'all' && !mosaic.classList.contains('opened') && !reduced.matches) {
      pieces.forEach((piece, index) => {
        piece.animate([{ translate: '0 0' }, { translate: index % 2 ? '0 -11%' : '0 11%' }, { translate: '0 0' }],
          { duration: 660, delay: index * 45, easing: 'ease-in-out' });
      });
    }
    unfold(look);
  });
  slices.addEventListener('click', event => {
    const piece = event.target.closest('[data-slice]');
    if (!piece || piece.dataset.zoom === 'true' || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    unfold(piece.dataset.slice);
  });
  mosaic.addEventListener('keydown', event => {
    if (event.key === 'Escape') unfold('all');
  });

  function tune() {
    const fields = form.elements;
    const wall = root.dataset.scene;
    fields.wall.value = wall;
    root.style.setProperty('--window-opacity', fields.opacity.value / 100);
    root.style.setProperty('--window-radius', fields.radius.value + 'px');
    root.style.setProperty('--window-size', fields.size.value / 100);
    for (const slider of form.querySelectorAll('input[type="range"]')) {
      slider.nextElementSibling.value = slider.value + (slider.name === 'radius' ? '' : '%');
    }
    const src = 'assets/screens/quick-' + wall + '.webp';
    if (sample.getAttribute('href') !== src) {
      sample.href = src;
      sample.querySelector('img').src = src;
      sample.querySelector('img').alt = 'Quick 小窗口 · ' + form.querySelector(':checked').closest('label').textContent;
    }
  }
  function syncScenery(look) {
    window.dispatchEvent(new CustomEvent('scenery', { detail: look }));
  }
  form.addEventListener('input', event => {
    if (event.target.name === 'wall') syncScenery(event.target.value);
    else tune();
  });
  form.addEventListener('reset', () => requestAnimationFrame(() => syncScenery(form.elements.wall.value)));
  window.addEventListener('scenery', () => {
    const open = options.querySelector('[aria-pressed="true"]');
    if (open && open.dataset.tile !== root.dataset.scene && open.dataset.tile !== 'all') unfold('all');
    tune();
  });
  tune();

  // 演示取材于宿主的导出、下载与队列示例。切换场景时清除上一轮的进度与退场计时。
  const stage = document.querySelector('.droplet');
  const play = stage.querySelector('[data-play]');
  const bubble = stage.querySelector('.bubble');
  const row = bubble.querySelector('.drop-progress');
  const status = stage.querySelector('[role="status"]');
  const percent = row.querySelector('b');
  const buttons = stage.querySelectorAll('[data-drop]');
  const demos = {
    export: { title: '正在导出视频', finish: '视频导出完成', duration: 10000 },
    download: { title: '正在下载更新包', finish: '下载完成', duration: 8000 },
    queue: { title: '正在检查 12 个文件', finish: '打包完成', duration: 5200 }
  };
  let selected = 'export';
  let tick;
  let dismiss;
  stage.querySelector('.drop-photo').hidden = true;
  stage.querySelector('.drop-demo').hidden = false;
  stage.querySelector('.drop-actions').hidden = false;

  function expand(value) {
    bubble.setAttribute('aria-expanded', String(value));
    bubble.setAttribute('aria-label', value ? '收起任务进度' : '展开任务进度');
  }
  function update(value) {
    if (selected === 'queue') {
      row.querySelector('strong').textContent = value >= 50 ? '正在压缩 12 个文件' : demos.queue.title;
    }
    percent.textContent = value + '%';
    row.style.setProperty('--progress', percent.textContent);
  }
  function complete() {
    clearInterval(tick);
    expand(true);
    bubble.classList.add('done');
    bubble.setAttribute('aria-label', '重新播放演示');
    row.querySelector('strong').textContent = demos[selected].finish;
    row.querySelector('i').textContent = '✓';
    play.textContent = '重播演示 ↻';
    status.textContent = demos[selected].finish;
    dismiss = setTimeout(() => {
      if (bubble === document.activeElement) play.focus({ preventScroll: true });
      bubble.classList.add('away');
      bubble.inert = true;
    }, 2000);
  }
  function run() {
    clearInterval(tick);
    clearTimeout(dismiss);
    const demo = demos[selected];
    bubble.inert = false;
    expand(true);
    bubble.classList.remove('away', 'done');
    bubble.dataset.demo = selected;
    row.querySelector('strong').textContent = demo.title;
    row.querySelector('i').textContent = selected === 'queue' ? '…' : '↓';
    play.textContent = '重新播放 ↻';
    status.textContent = demo.title;
    const start = performance.now();
    update(0);
    tick = setInterval(() => {
      const value = Math.min(Math.floor(100 * (performance.now() - start) / demo.duration), 100);
      update(value);
      if (value === 100) complete();
    }, reduced.matches ? 1000 : 100);
  }
  for (const button of buttons) {
    button.addEventListener('click', () => {
      selected = button.dataset.drop;
      for (const option of buttons) option.setAttribute('aria-pressed', String(option === button));
      run();
    });
  }
  bubble.addEventListener('click', () => {
    if (bubble.classList.contains('done')) run();
    else expand(bubble.getAttribute('aria-expanded') !== 'true');
  });
  play.addEventListener('click', run);

  // 原生插件截图按容器边界移动。指针或键盘只改变当前窗口位置，重排和尺寸变化清除偏移。
  const desktop = document.querySelector('.canvas');
  const panels = [...desktop.querySelectorAll('.window')];
  const controls = document.querySelector('.arrange');
  controls.hidden = false;
  let front = 0;
  let drag;
  function arrange(layout) {
    drag = undefined;
    desktop.classList.remove('manual');
    desktop.dataset.layout = layout;
    for (const panel of panels) {
      panel.style.removeProperty('--dx');
      panel.style.removeProperty('--dy');
      panel.style.removeProperty('z-index');
    }
    for (const option of controls.querySelectorAll('[aria-pressed]')) {
      option.setAttribute('aria-pressed', String(option.dataset.arrange === layout));
    }
  }
  controls.addEventListener('click', event => {
    const layout = event.target.dataset.arrange;
    if (layout) arrange(layout === 'reset' ? desktop.dataset.layout : layout);
  });
  new ResizeObserver(() => arrange(desktop.dataset.layout)).observe(desktop);

  function raise(panel) {
    desktop.classList.add('manual');
    panel.style.zIndex = String(++front);
    controls.querySelectorAll('[aria-pressed]').forEach(button => button.setAttribute('aria-pressed', 'false'));
  }
  function move(panel, dx, dy) {
    const bounds = desktop.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const x = Math.min(bounds.width - box.width, Math.max(0, box.left - bounds.left + dx));
    const y = Math.min(bounds.height - box.height, Math.max(0, box.top - bounds.top + dy));
    panel.style.setProperty('--dx', x - panel.offsetLeft + 'px');
    panel.style.setProperty('--dy', y - panel.offsetTop + 'px');
  }
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  for (const panel of panels) {
    const handle = panel.querySelector('.handle');
    handle.disabled = false;
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      raise(panel);
      handle.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });
    handle.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId || !handle.hasPointerCapture(event.pointerId)) return;
      move(panel, event.clientX - drag.x, event.clientY - drag.y);
      drag.x = event.clientX;
      drag.y = event.clientY;
    });
    handle.addEventListener('lostpointercapture', () => { drag = undefined; });
    handle.addEventListener('keydown', event => {
      if (event.key === 'Home') {
        event.preventDefault();
        arrange(desktop.dataset.layout);
        return;
      }
      const delta = directions[event.key];
      if (!delta) return;
      event.preventDefault();
      raise(panel);
      const distance = event.shiftKey ? 32 : 10;
      move(panel, delta[0] * distance, delta[1] * distance);
    });
  }
})();
