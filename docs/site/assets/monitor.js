/* 回放桌面性能页的一段采样，拖动时间轴或查看明细时停在对应采样点。 */
(() => {
  const section = document.querySelector('#performance');
  const data = JSON.parse(document.querySelector('#samples').textContent);
  const table = section.querySelector('.process-list');
  const canvas = section.querySelector('canvas');
  const cursor = section.querySelector('.cursor');
  const scrub = section.querySelector('input');
  const metricButtons = section.querySelectorAll('[data-metric]');
  const play = section.querySelector('.play-trend');
  const order = section.querySelector('.process-top button');
  const last = data.time.length - 1;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let sample = 8;
  let metric = 'cpu';
  let sortBy = 'memory';
  let running = !reduced.matches;
  let visible = false;
  let timeout;
  let selected;
  section.querySelector('.monitor').hidden = false;
  scrub.max = last;
  section.querySelector('.scale span:last-child').textContent = seconds(last);

  function seconds(index) {
    return (data.time[index] / 1000).toFixed(1) + ' 秒';
  }
  function value(number, unit) {
    return number == null ? '—' : number.toFixed(2) + unit;
  }
  function plot() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const factor = Math.min(window.devicePixelRatio, 2);
    canvas.width = width * factor;
    canvas.height = height * factor;
    const ctx = canvas.getContext('2d');
    ctx.scale(factor, factor);
    const series = data[metric];
    const ceiling = Math.max(...series) * 1.12;
    const points = series.map((v, i) => [data.time[i] * width / data.time[last], height * (1 - v / ceiling) - 3]);
    const stroke = getComputedStyle(canvas).color;
    const path = new Path2D();
    path.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const mid = (a[0] + b[0]) / 2;
      path.bezierCurveTo(mid, a[1], mid, b[1], ...b);
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2.5;
    ctx.stroke(path);
    const wash = ctx.createLinearGradient(0, 0, 0, height);
    wash.addColorStop(0, stroke);
    wash.addColorStop(1, 'transparent');
    path.lineTo(width, height);
    path.lineTo(0, height);
    ctx.globalAlpha = .28;
    ctx.fillStyle = wash;
    ctx.fill(path);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(...points[sample], 4.5, 0, Math.PI * 2);
    ctx.fillStyle = stroke;
    ctx.fill();
  }

  const plugins = Object.entries(data.plugins).map(([key, plugin]) => {
    const item = document.createElement('div');
    const button = document.createElement('button');
    const icon = new Image(26, 26);
    const name = document.createElement('span');
    const meter = document.createElement('i');
    const memory = document.createElement('b');
    const cpu = document.createElement('b');
    const detail = document.createElement('p');
    button.type = 'button';
    icon.src = 'assets/plugins/' + key + '.svg';
    icon.alt = '';
    name.textContent = plugin.name;
    button.append(icon, name, meter, memory, cpu);
    item.append(button, detail);
    button.addEventListener('click', () => {
      selected = key === selected ? null : key;
      stop();
      show();
    });
    table.append(item);
    return { item, button, key, plugin, meter, memory, cpu, detail };
  });
  function show() {
    scrub.value = sample;
    scrub.setAttribute('aria-valuetext', seconds(sample));
    cursor.style.left = data.time[sample] / data.time[last] * 100 + '%';
    section.querySelector('.reading').textContent = value(data[metric][sample], metric === 'memory' ? ' MB' : '%');
    section.querySelector('.scale output').textContent = seconds(sample);
    const max = Math.max(1, ...plugins.map(row => row.plugin.memory[sample]));
    const sorted = [...plugins].sort((a, b) => (b.plugin[sortBy][sample] ?? -1) - (a.plugin[sortBy][sample] ?? -1));
    sorted.forEach((row, position) => {
      const { plugin, key, button, detail, item } = row;
      item.style.order = position;
      const amount = plugin.memory[sample];
      row.meter.style.setProperty('--usage', amount / max * 100 + '%');
      row.memory.textContent = value(amount, ' MB');
      row.cpu.textContent = value(plugin.cpu[sample], '%');
      detail.hidden = key !== selected;
      button.disabled = amount == null;
      button.setAttribute('aria-expanded', String(!detail.hidden));
      detail.textContent = amount == null ? '等待采样' : plugin.count[sample] + ' 个进程 · 独占内存 ' + row.memory.textContent + ' · 峰值 ' + value(plugin.peak[sample], ' MB');
    });
    plot();
  }
  function playNext() {
    clearTimeout(timeout);
    play.hidden = running;
    play.textContent = sample === last ? '重播' : '播放';
    if (!running || !visible || document.hidden) return;
    timeout = setTimeout(() => {
      sample++;
      if (sample === last) running = false;
      show();
      playNext();
    }, data.time[sample + 1] - data.time[sample]);
  }
  function stop() {
    running = false;
    playNext();
  }
  play.addEventListener('click', () => {
    if (sample === last) sample = 0;
    running = true;
    show();
    playNext();
  });
  order.addEventListener('click', () => {
    sortBy = sortBy === 'memory' ? 'cpu' : 'memory';
    order.textContent = sortBy === 'cpu' ? '按处理器 ↓' : '按内存 ↓';
    show();
  });
  scrub.addEventListener('input', () => {
    sample = Number(scrub.value);
    stop();
    show();
  });
  for (const button of metricButtons) {
    button.addEventListener('click', () => {
      metric = button.dataset.metric;
      section.querySelector('.monitor-top strong').textContent = button.textContent;
      for (const option of metricButtons) option.setAttribute('aria-pressed', String(button === option));
      show();
    });
  }
  new ResizeObserver(plot).observe(canvas);
  new MutationObserver(plot).observe(document.documentElement, { attributeFilter: ['data-theme', 'data-scene'] });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    playNext();
  }, { threshold: .25 }).observe(section);
  document.addEventListener('visibilitychange', playNext);
  reduced.addEventListener('change', () => { if (reduced.matches) stop(); });
  show();
})();
