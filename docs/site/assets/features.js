/* 桌面与小窗口复用同一份网页工具，保留编辑与计时状态。窗口切换只移动当前视图。 */
(() => {
  const launcher = document.querySelector('.launcher');
  const desktop = document.querySelector('#desktop');
  const workspace = desktop.querySelector('.workbench');
  const slot = workspace.querySelector('.desk-slot');
  const tabs = workspace.querySelectorAll('[data-open]');
  const choices = desktop.querySelectorAll('[data-mode][href]');
  const capture = desktop.querySelector('.capture');
  const switcher = workspace.querySelector('.mini-switch');
  const search = workspace.querySelector('.compact-search');
  const field = search.querySelector('input');
  const taskList = launcher.querySelector('.tasks ul');
  const note = launcher.querySelector('.notebook textarea');
  let current = 'pomodoro';
  let fullMode = 'classic';
  workspace.hidden = false;

  function selectTool(key) {
    search.hidden = true;
    workspace.classList.remove('choosing');
    const active = slot.firstElementChild;
    if (active && active.dataset.tool !== key) {
      active.hidden = true;
      launcher.append(active);
    }
    const panel = document.querySelector('[data-tool="' + key + '"]');
    if (panel.parentElement !== slot) slot.append(panel);
    panel.hidden = false;
    // 主窗口没有 Quick 的筛选框，切换后把本地筛选还原，保留任务名与草稿。
    const query = panel.querySelector('.tool-query');
    if (workspace.dataset.mode !== 'compact' && key !== 'pomodoro' && query.value) {
      query.value = '';
      query.dispatchEvent(new Event('input'));
    }
    current = key;
    for (const tab of tabs) {
      const selected = tab.dataset.open === key;
      tab.hidden = !selected && ['drawboard', 'color-cards'].includes(tab.dataset.open);
      tab.setAttribute('aria-pressed', String(selected));
      tab.setAttribute('aria-label', tab.textContent);
      tab.title = tab.textContent;
      if (selected) workspace.querySelector('.desk-title').textContent = tab.textContent;
    }
  }
  function switchTool(tab) {
    selectTool(tab.dataset.open);
    if (workspace.dataset.mode === 'compact') {
      slot.querySelector('.tool-query').focus({ preventScroll: true });
    }
  }
  for (const tab of tabs) tab.addEventListener('click', () => switchTool(tab));
  function filterTools() {
    const query = field.value.trim().toLowerCase();
    for (const tab of tabs) {
      tab.hidden = !(tab.textContent + ' ' + tab.dataset.open).toLowerCase().includes(query);
    }
    const any = [...tabs].some(tab => !tab.hidden);
    search.querySelector('p').textContent = !query ? '常用' : any ? '搜索结果' : '没有匹配的插件';
  }
  function returnToSearch() {
    workspace.classList.add('choosing');
    search.hidden = false;
    field.value = '';
    filterTools();
    field.focus({ preventScroll: true });
  }
  field.addEventListener('input', filterTools);
  field.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const first = [...tabs].find(tab => !tab.hidden);
    if (first && event.key === 'Enter') switchTool(first);
    if (event.key === 'Escape') selectTool(current);
  });
  workspace.addEventListener('click', event => {
    if (event.target.closest('.back')) returnToSearch();
  });
  workspace.querySelectorAll('[data-jump]').forEach(button => {
    button.addEventListener('click', () => selectTool(button.dataset.jump));
  });
  // 关闭浮层时，原桌面才重新取得它借给浮层的那一个工具。
  launcher.addEventListener('close', () => {
    if (!launcher.open && !slot.firstElementChild) selectTool(current);
  });
  function setLayout(choice) {
    const mode = choice.dataset.mode;
    if (mode !== 'compact') fullMode = mode;
    workspace.dataset.mode = mode;
    workspace.classList.toggle('quick-skin', mode === 'compact');
    selectTool(current);
    for (const link of choices) {
      if (link === choice) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    capture.href = choice.href;
    capture.dataset.description = '番茄钟 · ' + choice.textContent;
  }
  setLayout(desktop.querySelector('a[aria-current]'));
  choices.forEach(link => link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    setLayout(link);
  }));
  switcher.addEventListener('click', () => {
    setLayout(desktop.querySelector('a[data-mode="compact"]'));
    slot.querySelector('.tool-query').focus({ preventScroll: true });
  });
  document.addEventListener('click', event => {
    const move = event.target.closest('.move-to-desktop');
    if (!move) return;
    current = move.closest('[data-tool]').dataset.tool;
    if (launcher.open) launcher.close();
    setLayout(desktop.querySelector('a[data-mode="' + fullMode + '"]'));
    desktop.scrollIntoView({ block: 'start' });
    switcher.focus({ preventScroll: true });
  });

  const total = workspace.querySelector('.focus-total');
  const bars = workspace.querySelector('.session-bars');
  for (let index = 0; index < 15; index++) bars.append(document.createElement('i'));
  window.addEventListener('timer-state', event => {
    const state = event.detail;
    const elapsed = state.total - state.remaining;
    workspace.querySelector('.desk-history strong').textContent = state.mode === '体验 15 秒' ? '本次体验' : '本次' + state.mode;
    total.textContent = Math.floor(elapsed / 60) + ' 分 ' + elapsed % 60 + ' 秒';
    [...bars.children].forEach((bar, i) => {
      bar.classList.toggle('elapsed', i < Math.ceil(elapsed / state.total * 15));
    });
  });
  const summary = workspace.querySelector('.summary-tasks');
  function taskSummary() {
    const count = taskList.children.length;
    const finished = taskList.querySelectorAll(':checked').length;
    summary.textContent = count ? '已完成 ' + finished + ' / ' + count : '添加今天的任务';
  }
  window.addEventListener('tasks-changed', taskSummary);
  taskSummary();
  note.addEventListener('input', () => {
    workspace.querySelector('.summary-note').textContent = note.value.trim() || '随手记点想法';
  });

  // 网页本地演示插件的三种已声明能力。工具授权、请求、执行与结果可分别查看。
  const demo = document.querySelector('.agent-demo');
  const form = demo.querySelector('form');
  const text = form.querySelector('.task-params');
  const unfinished = form.querySelector('.list-params input');
  const contrast = form.querySelector('.contrast-params');
  const [foreground, background] = contrast.querySelectorAll('input');
  const result = demo.querySelector('.receipt');
  const output = result.querySelector('p');
  const run = form.querySelector('button');
  const tools = demo.querySelectorAll('.agent-tools button');
  const controls = demo.querySelector('.tool-access');
  const configure = demo.querySelector('.configure');
  const detail = demo.querySelector('pre');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ids = { task: 'task.add', list: 'tasks.list', contrast: 'cards.contrast' };
  let action = 'task';
  let pending;
  demo.hidden = false;

  function request() {
    let args;
    if (action === 'task') args = { text: text.value.trim() };
    if (action === 'list') args = unfinished.checked ? { done: false } : {};
    if (action === 'contrast') args = { foreground: foreground.value, background: background.value };
    const plugin = action === 'contrast' ? 'color-cards' : 'todos';
    return { pluginId: 'com.github.eNest.' + plugin, toolId: ids[action], arguments: args };
  }
  function allowed() {
    return controls.querySelector('input[value="' + action + '"]').checked;
  }
  function report(label, showTasks = false) {
    output.textContent = label;
    result.querySelector('button').hidden = !showTasks;
  }
  function refresh() {
    clearTimeout(pending);
    demo.classList.remove('sending');
    run.disabled = !allowed() || (action === 'task' && !text.value.trim());
    const sample = contrast.querySelector('span');
    sample.style.color = foreground.value;
    sample.style.backgroundColor = background.value;
    const data = request();
    demo.querySelector('code').textContent = data.toolId;
    detail.textContent = JSON.stringify(data, null, 2);
    report(allowed() ? '' : '这个工具已关闭，可在「管理工具」中打开。');
  }
  tools.forEach(option => option.addEventListener('click', () => {
    action = option.value;
    for (const button of tools) button.setAttribute('aria-pressed', String(button === option));
    for (const field of form.querySelector('.params').children) field.hidden = !field.classList.contains(action + '-params');
    text.disabled = action !== 'task';
    const palette = action === 'contrast';
    demo.querySelector('.endpoint img').src = palette ? 'assets/plugins/color-cards.svg' : 'assets/plugins/todos.svg';
    demo.querySelector('.endpoint strong').textContent = palette ? '配色卡' : '待办清单';
    refresh();
  }));
  configure.addEventListener('click', () => {
    controls.hidden = !controls.hidden;
    configure.setAttribute('aria-expanded', String(!controls.hidden));
  });
  controls.addEventListener('change', refresh);
  form.addEventListener('input', refresh);
  function luminance(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(part => {
      const channel = parseInt(part, 16) / 255;
      return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    return r * .2126 + g * .7152 + b * .0722;
  }
  function execute(data) {
    demo.classList.remove('sending');
    if (!allowed()) { refresh(); return; }
    let reply;
    if (action === 'task') {
      window.dispatchEvent(new CustomEvent('demo-task', { detail: data.arguments.text }));
      reply = { text: data.arguments.text, done: false };
      report('已添加到本页待办清单', true);
    } else if (action === 'list') {
      reply = [...taskList.children].map(row => ({
        text: row.querySelector('label').textContent, done: row.querySelector('input').checked
      })).filter(task => !unfinished.checked || !task.done);
      report(reply.length ? reply.length + ' 条待办 · ' + reply[0].text : '还没有匹配的待办', true);
    } else {
      const a = luminance(data.arguments.foreground);
      const b = luminance(data.arguments.background);
      const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      reply = { ratio: +ratio.toFixed(2) };
      report('对比度 ' + ratio.toFixed(2) + ' ∶ 1' + (ratio >= 4.5 ? '，适合正文' : '，建议增大明暗差'));
    }
    detail.textContent = JSON.stringify({ 请求: data, 演示结果: reply }, null, 2);
    run.disabled = action === 'task';
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (run.disabled) return;
    const data = request();
    run.disabled = true;
    demo.classList.add('sending');
    report('正在调用 ' + data.toolId);
    pending = setTimeout(() => execute(data), reduced.matches ? 0 : 920);
  });
  refresh();
})();
