/* 小窗口的网页体验。所有草稿仅驻留当前文档，计时根据截止时间计算，切到后台后仍可恢复。 */
(() => {
  const launcher = document.querySelector('.launcher');
  const timer = launcher.querySelector('.timer');
  const start = timer.querySelector('.start');
  const time = timer.querySelector('time');
  const phase = timer.querySelector('.phase');
  const round = timer.querySelector('.round-count');
  const summary = timer.querySelector('.timer-summary');
  const dock = document.querySelector('.timer-dock');
  const sessions = timer.querySelectorAll('[data-minutes]');
  let mode = sessions[0];
  let total = 1500;
  let remaining = total;
  let deadline = 0;
  let interval;
  let completed = 0;

  function drawTimer() {
    const label = [Math.floor(remaining / 60), remaining % 60].map(n => String(n).padStart(2, '0')).join(':');
    time.textContent = label;
    time.dateTime = 'PT' + remaining + 'S';
    time.parentElement.style.setProperty('--elapsed', (1 - remaining / total) * 100 + '%');
    let state = '待开始';
    if (deadline) state = '计时中';
    else if (!remaining) state = '已完成';
    else if (remaining < total) state = '已暂停';
    phase.textContent = (total === 15 ? '体验' : mode.textContent) + ' · ' + state;
    round.textContent = '第 ' + (completed + (remaining || mode !== sessions[0] ? 1 : 0)) + ' 轮';
    summary.textContent = '本页完成 ' + completed + ' 次专注';
    dock.querySelector('span').textContent = remaining ? label : '计时结束';
    window.dispatchEvent(new CustomEvent('timer-state', { detail: { total, remaining, mode: mode.textContent } }));
    if (deadline) start.textContent = '暂停';
    else if (!remaining) start.textContent = '再来一轮';
    else if (total === 15) start.textContent = remaining === total ? '开始体验' : '继续体验';
    else start.textContent = (remaining === total ? '开始' : '继续') + mode.textContent;
  }
  function stop() {
    deadline = 0;
    clearInterval(interval);
  }
  function advance() {
    if (!deadline) return;
    remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    if (!remaining) {
      if (mode === sessions[0]) completed++;
      stop();
    }
    drawTimer();
  }
  function resetTimer() {
    stop();
    total = Number(mode.dataset.minutes) * 60;
    remaining = total;
    dock.hidden = true;
    drawTimer();
  }
  for (const button of sessions) {
    button.addEventListener('click', () => {
      if (button === mode) return;
      mode = button;
      for (const session of sessions) session.setAttribute('aria-pressed', String(session === mode));
      resetTimer();
    });
  }
  timer.querySelector('.reset').addEventListener('click', resetTimer);
  start.addEventListener('click', () => {
    if (deadline) {
      advance();
      stop();
    } else {
      if (!remaining) remaining = total;
      deadline = Date.now() + remaining * 1000;
      dock.hidden = false;
      interval = setInterval(advance, 1000);
    }
    drawTimer();
  });
  document.addEventListener('visibilitychange', advance);

  const notes = launcher.querySelector('.notebook');
  const colors = notes.querySelectorAll('[data-note]');
  colors.forEach(button => button.addEventListener('click', () => {
    notes.dataset.paper = button.dataset.note;
    for (const color of colors) color.setAttribute('aria-pressed', String(color === button));
  }));

  const tasks = launcher.querySelector('.tasks');
  const taskList = tasks.querySelector('ul');
  const newTask = tasks.querySelector('.add-task input');
  function updateTasks() {
    window.dispatchEvent(new Event('tasks-changed'));
  }
  function addTask(text) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const check = document.createElement('input');
    const remove = document.createElement('button');
    check.type = 'checkbox';
    label.append(check, text);
    check.addEventListener('change', updateTasks);
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', '删除待办 ' + text);
    remove.addEventListener('click', () => {
      li.remove();
      updateTasks();
      newTask.focus();
    });
    li.append(label, remove);
    taskList.prepend(li);
    tasks.querySelector('.tool-query').value = '';
    taskList.scrollTop = 0;
    updateTasks();
  }
  tasks.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const text = newTask.value.trim();
    newTask.focus();
    if (!text) return;
    addTask(text);
    newTask.value = '';
  });
  window.addEventListener('demo-task', event => addTask(event.detail));

  // 在配色卡上选色，画板直接沿用画笔色。撤销保存的是笔画，清空也能撤销。
  const palette = launcher.querySelector('.swatches');
  const paint = launcher.querySelector('.paint');
  const color = paint.querySelector('input[type="color"]');
  const sizes = paint.querySelector('input[type="range"]');
  const cards = [
    ['#143B37', '#56867D', '#BFD4C7', '#F1E7D5', '#D66C48'],
    ['#1B3C72', '#4384C4', '#91D4EE', '#F6F1D8', '#F59254'],
    ['#492D41', '#893E53', '#DA7584', '#ECC6BA', '#FFEDCF'],
    ['#1F2234', '#6C6497', '#D8BCE7', '#FCE6D3', '#97D5BE']
  ];
  let current = 0;
  function swatches() {
    palette.replaceChildren();
    for (const value of cards[current]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.style.setProperty('--swatch', value);
      button.textContent = value;
      button.setAttribute('aria-pressed', String(value === color.value.toUpperCase()));
      button.addEventListener('click', () => {
        color.value = value;
        for (const chip of palette.children) chip.setAttribute('aria-pressed', String(chip === button));
      });
      palette.append(button);
    }
  }
  function chooseCard() {
    color.value = cards[current][0];
    swatches();
  }
  chooseCard();
  color.addEventListener('change', swatches);
  launcher.querySelector('.palette-actions .inline').addEventListener('click', () => {
    current = (current + 1) % cards.length;
    chooseCard();
  });
  const canvas = paint.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const [undo, clear] = paint.querySelectorAll('.brushes button');
  const strokes = [];
  let pointer = null;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left) * canvas.width / rect.width, (event.clientY - rect.top) * canvas.height / rect.height];
  }
  function segment(stroke, from, to) {
    ctx.lineWidth = stroke.width;
    ctx.strokeStyle = stroke.color;
    ctx.beginPath();
    ctx.moveTo(...from);
    ctx.lineTo(...to);
    ctx.stroke();
  }
  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const visible = strokes.slice(strokes.lastIndexOf(null) + 1);
    for (const stroke of visible) {
      stroke.points.forEach((position, i, points) => segment(stroke, points[i - 1] || position, position));
    }
    undo.disabled = !strokes.length;
    clear.disabled = !visible.length;
  }
  canvas.addEventListener('pointerdown', event => {
    if (pointer !== null || event.button !== 0) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    const startPoint = point(event);
    const stroke = { points: [startPoint], color: color.value, width: +sizes.value };
    strokes.push(stroke);
    segment(stroke, startPoint, startPoint);
    undo.disabled = clear.disabled = false;
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    const stroke = strokes.at(-1);
    const next = point(event);
    segment(stroke, stroke.points.at(-1), next);
    stroke.points.push(next);
  });
  canvas.addEventListener('lostpointercapture', () => { pointer = null; });
  undo.addEventListener('click', () => {
    if (pointer !== null) return;
    strokes.pop();
    redraw();
  });
  clear.addEventListener('click', () => {
    if (pointer !== null) return;
    strokes.push(null);
    redraw();
  });
})();
