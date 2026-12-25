/* 静态目录是官网交互的数据源。按同一份名称、用途与插件标签检索，所有预览读取本站资源。 */
(() => {
  const library = document.querySelector('.library');
  const field = document.querySelector('.search input');
  const bar = document.querySelector('.filter-bar');
  const filters = bar.querySelectorAll('button');
  const all = document.querySelector('.show-all');
  const empty = document.querySelector('.no-tools');
  const normalize = text => text.normalize('NFKC').trim().toLowerCase();
  const plugins = [...library.children].map(item => {
    const link = item.querySelector('a');
    const key = item.id.slice(7);
    const name = item.querySelector('strong').textContent;
    const description = item.querySelector('small').textContent;
    return {
      item, link, key, name, description,
      icon: item.querySelector('img').src,
      search: normalize([name, description, key, item.dataset.group, item.dataset.tags, link.id].join(' '))
    };
  });
  const byKey = new Map(plugins.map(plugin => [plugin.key, plugin]));
  const playable = ['pomodoro', 'sticky-notes', 'todos', 'drawboard', 'color-cards'];
  const common = [...playable, 'clipboard', 'calculator', 'chinese-calendar', 'screen-assistant', 'translate', 'markdown', 'sketchbook'].map(key => byKey.get(key));
  const match = text => {
    const words = normalize(text).split(/\s+/);
    return plugins.filter(plugin => words.every(word => plugin.search.includes(word)));
  };
  const favoritesKey = 'enest-site-favorites';
  const saved = new Set();
  try {
    const keys = JSON.parse(localStorage.getItem(favoritesKey) || '[]');
    if (Array.isArray(keys)) {
      for (const key of keys) {
        if (!byKey.has(key)) continue;
        saved.add(key);
        byKey.get(key).item.classList.add('saved');
      }
    }
  } catch { /* 损坏的偏好不影响目录。 */ }
  let group = '全部';
  let expanded = false;
  let filtered = plugins;
  const narrow = matchMedia('(max-width: 560px)');
  const medium = matchMedia('(max-width: 900px)');
  const initialCount = () => narrow.matches ? 5 : medium.matches ? 6 : 9;
  const query = () => (new URL(location.href).searchParams.get('q') || '').slice(0, 80);
  function updateCatalog() {
    const showWholeGroup = expanded || group !== '全部' || !!field.value.trim();
    filtered = match(field.value).filter(plugin => {
      if (group === '收藏') return saved.has(plugin.key);
      return group === '全部' || plugin.item.dataset.group === group;
    });
    const visible = new Set(showWholeGroup ? filtered : filtered.slice(0, initialCount()));
    for (const plugin of plugins) plugin.item.hidden = !visible.has(plugin);
    for (const button of filters) button.setAttribute('aria-pressed', String(button.textContent === group));
    bar.querySelector('output').textContent = filtered.length + ' 个插件';
    empty.hidden = filtered.length > 0;
    empty.firstChild.textContent = group === '收藏' && !saved.size ? '在插件预览里点星标，就能在这里找到它。' : '没找到匹配的插件。';
    all.hidden = !!field.value.trim() || group !== '全部';
    all.textContent = expanded ? '收起 ↑' : '查看全部 ' + plugins.length + ' 个插件 ↓';
    all.setAttribute('aria-expanded', String(expanded));
  }
  function setQuery() {
    if (location.protocol === 'file:') return;
    const url = new URL(location.href);
    if (field.value.trim()) url.searchParams.set('q', field.value.trim());
    else url.searchParams.delete('q');
    url.hash = 'catalog';
    history.replaceState(null, '', url);
  }
  narrow.addEventListener('change', updateCatalog);
  medium.addEventListener('change', updateCatalog);
  field.parentElement.hidden = false;
  bar.hidden = false;
  field.addEventListener('input', () => {
    expanded = false;
    updateCatalog();
    setQuery();
  });
  for (const button of filters) {
    button.addEventListener('click', () => {
      group = button.textContent;
      expanded = false;
      updateCatalog();
    });
  }
  empty.querySelector('button').addEventListener('click', () => {
    field.value = '';
    group = '全部';
    updateCatalog();
    setQuery();
    field.focus();
  });
  all.addEventListener('click', () => {
    expanded = !expanded;
    updateCatalog();
    if (!expanded) document.getElementById('catalog').scrollIntoView();
    else if (all.matches(':focus-visible')) plugins[initialCount()].link.focus();
  });

  // 处理从开发文档、旧地址和返回操作进入的深链接。被折叠的目标先展开再定位。
  function restore() {
    field.value = query();
    let target;
    try { target = document.getElementById(decodeURIComponent(location.hash.slice(1))); } catch { /* 忽略无效锚点。 */ }
    const item = target?.closest('.library li');
    if (item) {
      field.value = '';
      group = '全部';
      expanded = true;
    }
    updateCatalog();
    if (item) item.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
  window.addEventListener('hashchange', restore);
  restore();

  const gallery = document.querySelector('.gallery');
  const portfolios = [
    ['gantt', 'free-desktop', 'color-cards', 'mindmap', 'drawboard', 'clipboard', 'chinese-calendar', 'calculator', 'screen-assistant'],
    ['media-browser', 'sketchbook', 'pic-bed', 'wallpaper-wall', 'diff', 'comic-house', 'pomodoro', 'todos', 'video-editor']
  ];
  gallery.querySelectorAll('.portfolio').forEach((track, index) => {
    const cards = portfolios[index].map(key => byKey.get(key));
    const belt = document.createElement('div');
    belt.className = 'belt';
    for (const card of cards) {
      const link = document.createElement('a');
      const image = new Image(1200, 800);
      const caption = document.createElement('span');
      caption.textContent = card.name;
      image.loading = 'lazy';
      image.alt = '';
      image.src = link.href = card.link.href;
      link.dataset.card = card.key;
      link.append(image, caption);
      belt.append(link);
    }
    // 视觉副本承接滚动接缝。键盘只遍历第一组，左右两组点击都返回同一插件。
    const repeat = belt.cloneNode(true);
    repeat.setAttribute('aria-hidden', 'true');
    for (const copy of repeat.children) copy.tabIndex = -1;
    track.append(belt, repeat);
    track.addEventListener('click', event => {
      const link = event.target.closest('[data-card]');
      if (!link || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      showDetails(byKey.get(link.dataset.card), cards);
    });
  });
  gallery.hidden = false;

  const viewer = document.querySelector('.viewer');
  const image = viewer.querySelector('.magnify img');
  const title = viewer.querySelector('h2');
  const source = viewer.querySelector('a');
  const description = viewer.querySelector('p');
  const flip = viewer.querySelector('.flip');
  const tryIt = viewer.querySelector('.detail button');
  const launcher = document.querySelector('.launcher');
  const searchBox = launcher.querySelector('.quick-search');
  const input = searchBox.querySelector('input');
  const results = launcher.querySelector('.matches');
  let collection = [];
  let index = 0;

  // 缩略图沿用当前筛选结果，切换条目时重置局部放大，保留预览来源和焦点。
  const favorite = viewer.querySelector('.favorite');
  const strip = viewer.querySelector('.neighbors');
  const magnify = viewer.querySelector('.magnify');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let gesture;
  let panX = 0;
  let panY = 0;
  let ignoreClick = false;

  function pan(x, y) {
    const halfWidth = magnify.clientWidth / 2;
    const halfHeight = magnify.clientHeight / 2;
    panX = Math.max(-halfWidth, Math.min(x, halfWidth));
    panY = Math.max(-halfHeight, Math.min(y, halfHeight));
    image.style.setProperty('--pan-x', panX + 'px');
    image.style.setProperty('--pan-y', panY + 'px');
  }
  function zoom(active, x = 0, y = 0) {
    magnify.classList.toggle('zoomed', active);
    magnify.setAttribute('aria-pressed', String(active));
    magnify.setAttribute('aria-label', active ? '还原截图' : '放大截图');
    pan(x, y);
  }
  function loadImage(url, name, direction = 0) {
    zoom(false);
    image.src = url;
    image.alt = title.textContent = name;
    if (direction && !reduced.matches) {
      image.getAnimations().forEach(animation => animation.cancel());
      image.animate([{ opacity: .35, translate: direction * 36 + 'px 0' }, { opacity: 1, translate: '0 0' }],
        { duration: 300, easing: 'ease-out' });
    }
  }
  function markFavorite(card) {
    const kept = saved.has(card.key);
    favorite.setAttribute('aria-pressed', String(kept));
    favorite.textContent = kept ? '★ 已收藏' : '☆ 收藏';
    card.item.classList.toggle('saved', kept);
  }
  function neighbors() {
    strip.replaceChildren();
    const first = Math.min(Math.max(0, index - 2), Math.max(0, collection.length - 5));
    for (const card of collection.slice(first, first + 5)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = card.name;
      button.setAttribute('aria-label', '预览' + card.name);
      button.setAttribute('aria-pressed', String(card === collection[index]));
      button.append(iconFor(card));
      button.addEventListener('click', () => {
        const delta = collection.indexOf(card) - index;
        if (delta) step(delta);
        strip.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
      });
      strip.append(button);
    }
  }
  favorite.addEventListener('click', () => {
    const card = collection[index];
    if (saved.has(card.key)) saved.delete(card.key);
    else saved.add(card.key);
    try { localStorage.setItem(favoritesKey, JSON.stringify([...saved])); } catch { /* 当前页面继续可用。 */ }
    markFavorite(card);
    if (group === '收藏') updateCatalog();
    if (!reduced.matches) favorite.animate([{ scale: 1 }, { scale: 1.12 }, { scale: 1 }], { duration: 300 });
  });
  magnify.addEventListener('click', event => {
    if (ignoreClick && event.detail) return;
    if (magnify.classList.contains('zoomed')) zoom(false);
    else if (event.detail === 0) zoom(true);
    else {
      const box = magnify.getBoundingClientRect();
      zoom(true, box.left + box.width / 2 - event.clientX, box.top + box.height / 2 - event.clientY);
    }
  });
  magnify.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    ignoreClick = false;
    gesture = { id: event.pointerId, startX: event.clientX, startY: event.clientY, panX, panY };
    magnify.setPointerCapture(event.pointerId);
  });
  magnify.addEventListener('pointermove', event => {
    if (event.pointerId !== gesture?.id) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (Math.abs(dx) + Math.abs(dy) > 6) ignoreClick = true;
    if (ignoreClick && magnify.classList.contains('zoomed')) {
      magnify.classList.add('panning');
      pan(gesture.panX + dx, gesture.panY + dy);
    }
  });
  magnify.addEventListener('pointerup', event => {
    if (event.pointerId !== gesture?.id || magnify.classList.contains('zoomed')) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy)) {
      ignoreClick = true;
      step(dx < 0 ? 1 : -1);
    }
  });
  magnify.addEventListener('lostpointercapture', () => {
    gesture = undefined;
    magnify.classList.remove('panning');
  });
  viewer.addEventListener('cancel', event => {
    if (magnify.classList.contains('zoomed')) {
      event.preventDefault();
      zoom(false);
    }
  });
  viewer.addEventListener('close', () => {
    zoom(false);
    if (group === '收藏' && !launcher.open && document.activeElement === document.body) {
      bar.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
    }
  });

  function showDetails(card, list, direction) {
    collection = list;
    index = collection.indexOf(card);
    loadImage(card.link.href, card.name, direction);
    favorite.hidden = false;
    markFavorite(card);
    neighbors();
    source.href = 'https://github.com/hyqf98/eNest_plugin/tree/main/plugins/' + card.key;
    source.hidden = false;
    description.parentElement.hidden = false;
    description.textContent = card.description;
    tryIt.hidden = !playable.includes(card.key);
    flip.hidden = list.length < 2;
    flip.querySelector('span').textContent = (index + 1) + ' / ' + list.length;
    if (!viewer.open) viewer.showModal();
  }
  function step(direction) {
    if (collection.length < 2) return;
    const next = (index + collection.length + direction) % collection.length;
    showDetails(collection[next], collection, Math.sign(direction));
  }
  flip.firstElementChild.addEventListener('click', () => step(-1));
  flip.lastElementChild.addEventListener('click', () => step(1));
  viewer.addEventListener('keydown', event => {
    if (magnify.classList.contains('zoomed')) {
      const keys = { ArrowLeft: [45, 0], ArrowRight: [-45, 0], ArrowUp: [0, 45], ArrowDown: [0, -45] };
      const delta = keys[event.key];
      if (delta) {
        event.preventDefault();
        pan(panX + delta[0], panY + delta[1]);
      }
      return;
    }
    if (event.key === 'ArrowLeft') step(-1);
    if (event.key === 'ArrowRight') step(1);
  });
  tryIt.addEventListener('click', () => {
    viewer.close();
    openTool(collection[index]);
  });
  library.addEventListener('click', event => {
    const item = event.target.closest('li');
    if (!item || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    showDetails(byKey.get(item.id.slice(7)), filtered);
  });
  document.addEventListener('click', event => {
    const photo = event.target.closest('a[data-zoom]');
    if (!photo || event.defaultPrevented || photo.dataset.zoom === 'false' || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const panel = photo.closest('[data-window]');
    if (panel) {
      showDetails(byKey.get(panel.dataset.window), [...document.querySelectorAll('[data-window]')].map(item => byKey.get(item.dataset.window)));
      return;
    }
    collection = [];
    favorite.hidden = true;
    loadImage(photo.href, photo.dataset.description || photo.querySelector('img').alt);
    flip.hidden = source.hidden = description.parentElement.hidden = true;
    viewer.showModal();
  });
  for (const dialog of [viewer, launcher]) {
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
  }

  // 小窗口提供本地示例和离线预览。返回搜索保留输入，收起窗口不重置工具的内容。
  function openTool(card) {
    if (!playable.includes(card.key)) {
      showDetails(card, matches);
      return;
    }
    const panel = document.querySelector('[data-tool="' + card.key + '"]');
    if (panel.parentElement !== launcher) launcher.append(panel);
    for (const view of launcher.querySelectorAll(':scope > div')) view.hidden = view !== panel;
    if (!launcher.open) launcher.showModal();
    const editor = panel.querySelector('.tool-query:not([readonly])');
    (editor || panel.querySelector('.back')).focus({ preventScroll: true });
  }
  function showSearch() {
    for (const view of launcher.querySelectorAll(':scope > div')) view.hidden = view !== searchBox;
    if (!launcher.open) launcher.showModal();
    input.focus();
    input.select();
  }
  function iconFor(card) {
    const icon = new Image(38, 38);
    icon.src = card.icon;
    icon.alt = '';
    return icon;
  }
  const mini = document.querySelector('.mini-icons');
  for (const card of common) {
    const entry = document.createElement('span');
    entry.append(iconFor(card), card.name);
    mini.append(entry);
  }
  const shortcuts = document.querySelector('.try-tools');
  shortcuts.hidden = false;
  for (const key of playable) {
    const card = byKey.get(key);
    const button = document.createElement('button');
    button.type = 'button';
    button.append(iconFor(card), card.name);
    button.addEventListener('click', () => openTool(card));
    shortcuts.querySelector('div').append(button);
  }
  let matches = common;
  function search() {
    const query = input.value.trim();
    matches = query ? match(query) : common;
    const status = !query ? '常用' : matches.length ? '匹配的插件' : '没有找到，换个词试试。';
    searchBox.querySelector('p').textContent = status;
    results.replaceChildren();
    for (const card of matches) {
      const button = document.createElement('button');
      button.type = 'button';
      const name = document.createElement('span');
      name.textContent = card.name;
      button.title = card.name + (playable.includes(card.key) ? ' · 试用' : ' · 预览');
      button.append(iconFor(card), name);
      button.addEventListener('click', () => openTool(card));
      results.append(button);
    }
    results.scrollTop = 0;
  }
  search();
  input.addEventListener('input', search);
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && matches.length) openTool(matches[0]);
    if (event.key === 'ArrowDown' && matches.length) results.firstElementChild.focus();
  });
  results.addEventListener('keydown', event => {
    const columns = getComputedStyle(results).gridTemplateColumns.split(' ').length;
    const deltas = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = [...results.children].indexOf(event.target) + delta;
    if (next < 0) input.focus();
    else results.children[next]?.focus();
  });
  for (const opener of document.querySelectorAll('[data-launch]')) {
    opener.hidden = false;
    opener.addEventListener('click', showSearch);
  }
  document.querySelector('.quick-shot').addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    showSearch();
  });
  launcher.addEventListener('click', event => {
    if (event.target.closest('.back')) showSearch();
  });
  launcher.addEventListener('cancel', event => {
    if (searchBox.hidden) {
      event.preventDefault();
      showSearch();
    }
  });
  document.querySelector('.receipt button').addEventListener('click', () => openTool(byKey.get('todos')));
  document.querySelector('.timer-dock').addEventListener('click', () => openTool(byKey.get('pomodoro')));
  launcher.querySelector('.palette .pill').addEventListener('click', () => openTool(byKey.get('drawboard')));
  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.repeat || launcher.open || viewer.open) return;
    if (event.target.closest('input, textarea, [contenteditable]')) return;
    event.preventDefault();
    showSearch();
  });
})();
