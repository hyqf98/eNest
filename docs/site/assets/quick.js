/* Quick 的输入栏随插件视图移动。返回全局搜索与固定到主窗口分别交给当前窗口处理。 */
(() => {
  const template = document.querySelector('#quick-bar');
  const launcher = document.querySelector('.launcher');
  const workbench = document.querySelector('.workbench');
  const panels = launcher.querySelectorAll('[data-tool]');
  for (const panel of panels) {
    const bar = template.content.firstElementChild.cloneNode(true);
    const name = panel.getAttribute('aria-label');
    const input = bar.querySelector('.tool-query');
    const mark = bar.querySelector('.tool-mark');
    const menu = bar.querySelector('.tool-menu');
    const back = bar.querySelector('.back');
    const move = bar.querySelector('.move-to-desktop');
    const key = panel.dataset.tool;
    mark.title = name;
    mark.querySelector('img').src = 'assets/plugins/' + key + '.svg';
    input.placeholder = panel.dataset.placeholder;
    input.setAttribute('aria-label', input.placeholder);
    input.readOnly = key === 'drawboard' || key === 'color-cards';
    panel.prepend(bar);

    panel.addEventListener('keydown', event => {
      if (event.isComposing) return;
      const compact = launcher.contains(panel) || workbench.dataset.mode === 'compact';
      if (!compact) return;
      if (event.key === 'Escape' && menu.open) {
        event.preventDefault();
        menu.open = false;
        input.focus();
        return;
      }
      if (event.key === 'Escape' || (event.key === 'Backspace' && event.target === input && !input.value)) {
        event.preventDefault();
        back.click();
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        move.click();
      } else if (event.key === 'F6') {
        event.preventDefault();
        menu.open = true;
        menu.querySelector('a').focus();
      } else if (event.key === 'Enter' && event.target === input && !event.repeat) {
        event.preventDefault();
        if (key === 'pomodoro') panel.querySelector('.start').click();
        if (key === 'todos') panel.querySelector('li:not([hidden]) input')?.click();
        if (key === 'sticky-notes') selectNote();
      }
    });
    menu.addEventListener('focusout', event => {
      if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
    });
    menu.addEventListener('click', event => {
      if (!event.target.closest('a')) return;
      menu.open = false;
      if (launcher.open) launcher.close();
    });
  }
  document.addEventListener('click', event => {
    for (const menu of document.querySelectorAll('.tool-menu[open]')) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });

  // 筛选只改变列表的可见部分，待办总数和 Agent 查到的任务保持完整。
  const tasks = launcher.querySelector('.tasks');
  const filter = tasks.querySelector('.tool-query');
  const normalize = text => text.normalize('NFKC').trim().toLowerCase();
  function filterTasks() {
    const query = normalize(filter.value);
    const rows = tasks.querySelectorAll('li');
    let shown = 0;
    for (const row of rows) {
      row.hidden = !normalize(row.querySelector('label').textContent).includes(query);
      if (!row.hidden) shown++;
    }
    const total = tasks.querySelector('p');
    const done = tasks.querySelectorAll('li :checked').length;
    if (query) total.textContent = shown ? '找到 ' + shown + ' 条待办' : '没有匹配的待办';
    else total.textContent = rows.length ? '已完成 ' + done + ' / ' + rows.length : '还没有待办，添加一条试试。';
  }
  filter.addEventListener('input', filterTasks);
  window.addEventListener('tasks-changed', filterTasks);

  const notes = launcher.querySelector('.notebook');
  const search = notes.querySelector('.tool-query');
  const note = notes.querySelector('textarea');
  const match = notes.querySelector('.note-match');
  function findNote() {
    const query = search.value.trim().toLowerCase();
    const index = note.value.toLowerCase().indexOf(query);
    match.hidden = !query;
    match.textContent = index < 0 ? '没有匹配的笔记' : '找到 1 条笔记，回车定位';
    return index;
  }
  function selectNote() {
    const index = findNote();
    if (index < 0) return;
    note.focus();
    note.setSelectionRange(index, index + search.value.trim().length);
  }
  search.addEventListener('input', findNote);
  note.addEventListener('input', findNote);
})();
