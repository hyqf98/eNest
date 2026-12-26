/**
 * 生成先于卡片内容加载的桥接脚本；脚本运行在不可信的卡片页面，没有 IPC 权限。
 *
 * 父页面（托盘面板）必须校验来源窗口、授权键与代次，并逐条校验每个动作；
 * 这座桥只是消息通道，不代表任何宿主授权。
 */
export const TRAY_CARD_BRIDGE_FILE = '__bridge.js'
/** 协议名定义在这里：登记协议特权的模块不能依赖卡片协议本身，否则成环。 */
export const TRAY_CARD_PROTOCOL = 'enest-tray-card'

export const TRAY_CARD_BRIDGE_SOURCE = String.raw`(() => {
  'use strict';
  const parentWindow = window.parent;
  const key = location.pathname.split('/')[1];
  const generation = new URLSearchParams(location.hash.slice(1)).get('generation');
  if (parentWindow === window || !/^[a-f0-9]{32}$/.test(key || '') || !/^[A-Za-z0-9_-]{16,160}$/.test(generation || '')) return;
  let port = null;
  let closed = false;
  let readyRequested = false;
  let readySent = false;
  let sequence = 0;
  let lastTheme = null;
  let pendingHeight = 0;
  // 拖动结束时浏览器有时仍会在原按钮派发 click。下一次按下恢复正常点击。
  let dragging = false;
  window.addEventListener('pointerdown', () => { dragging = false; }, true);
  window.addEventListener('click', event => {
    if (!dragging || event.detail === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    dragging = false;
  }, true);
  const pending = new Map();
  const dataListeners = new Set();
  const themeListeners = new Set();
  const send = message => port.postMessage({ ...message, generation });
  const connect = () => {
    if (!closed && !port) parentWindow.postMessage({ type: 'enest-tray-card:connect', key, generation }, '*');
  };
  const copy = value => structuredClone(value);
  const flush = () => {
    if (!port || closed) return;
    if (readyRequested && !readySent) { readySent = true; send({ type: 'ready' }); }
    if (readySent && pendingHeight) {
      send({ type: 'action', id: String(++sequence), action: { type: 'height', height: pendingHeight } });
      pendingHeight = 0;
    }
  };
  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('message', attach);
    if (port) { port.onmessage = null; port.onmessageerror = null; port.close(); }
    for (const request of [...pending.values()]) request.finish({ ok: false, error: 'Card surface closed' });
    dataListeners.clear(); themeListeners.clear();
  };
  const notify = (listeners, ...args) => {
    for (const listener of [...listeners]) {
      try { listener(...args) } catch { /* 监听器的异常不属于通道所有 */ }
    }
  };
  const receive = event => {
    const message = event.data;
    if (closed || !message || typeof message !== 'object' || message.generation !== generation) return;
    if (message.type === 'suppress-click') dragging = true;
    else if (message.type === 'data' && typeof message.reqId === 'string') notify(dataListeners, message.reqId, copy(message.data));
    else if (message.type === 'theme' && message.theme && typeof message.theme === 'object') {
      // 每次替换宿主变量，避免新主题继续使用旧主题的可选颜色。
      const root = document.documentElement;
      root.dataset.enestTheme = message.theme.mode;
      root.style.colorScheme = message.theme.mode;
      for (const name of Object.keys(lastTheme?.tokens ?? {})) {
        if (!(name in message.theme.tokens)) root.style.removeProperty(name);
      }
      for (const [name, value] of Object.entries(message.theme.tokens)) {
        if (name.startsWith('--') && typeof value === 'string') root.style.setProperty(name, value);
      }
      lastTheme = copy(message.theme);
      notify(themeListeners, copy(lastTheme));
    } else if (message.type === 'action-result' && typeof message.id === 'string') {
      const result = message.result;
      if (result && typeof result.ok === 'boolean') pending.get(message.id)?.finish({
        ok: result.ok, ...(typeof result.error === 'string' ? { error: result.error.slice(0, 512) } : {})
      });
    }
  };
  const attach = event => {
    const message = event.data;
    if (closed || port || event.source !== parentWindow || !message || message.type !== 'enest-tray-card:port'
      || message.key !== key || message.generation !== generation || event.ports.length !== 1) return;
    port = event.ports[0];
    window.removeEventListener('message', attach);
    port.onmessage = receive;
    port.onmessageerror = close;
    port.start();
    flush();
  };
  const subscribe = (listeners, listener) => {
    if (typeof listener !== 'function') throw new TypeError('Expected a listener');
    if (closed) return () => {};
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const request = action => new Promise((resolve, reject) => {
    if (closed || !port) { reject(new Error('Card surface not connected')); return; }
    const id = String(++sequence);
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Card action timed out')); }, 15000);
    pending.set(id, {
      finish(result) { clearTimeout(timer); pending.delete(id); resolve(Object.freeze(result)); }
    });
    try { send({ type: 'action', id, action }); }
    catch { clearTimeout(timer); pending.delete(id); reject(new Error('Invalid card action')); }
  });
  const theme = () => lastTheme ? copy(lastTheme) : null;
  const api = Object.freeze({
    ready() {
      if (closed || readyRequested) return;
      readyRequested = true;
      // 子框极快时首次连接可能早于父页面监听。端口还没到时补发一次，父页面只接受首个连接。
      if (!port) connect();
      flush();
    },
    setHeight(height) {
      if (closed || typeof height !== 'number' || !Number.isFinite(height) || height <= 0 || height > 100000) return;
      pendingHeight = Math.ceil(height);
      flush();
    },
    onData(listener) { return subscribe(dataListeners, listener); },
    open(options) {
      const code = options && typeof options === 'object' && typeof options.code === 'string' ? options.code : undefined;
      return request({ type: 'open', ...(code !== undefined ? { code } : {}) });
    },
    theme,
    onTheme(listener) {
      const unsubscribe = subscribe(themeListeners, listener);
      if (lastTheme) { try { listener(copy(lastTheme)) } catch { /* 同上 */ } }
      return unsubscribe;
    }
  });
  Object.defineProperty(window, 'enestTray', { value: api, writable: false, configurable: false });
  window.addEventListener('message', attach);
  window.addEventListener('pagehide', close, { once: true });
  // 先挂监听再发起握手；父页面校验键与代次后回传端口。
  connect();
})();
`
