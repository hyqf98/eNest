/**
 * CSS 的 scroll-state() 不提供正在滚动的信号；这里用单个文档级捕获监听接收不冒泡的 scroll。
 * 只在实际滚动时为声明 data-scrollbar="auto-hide" 的容器标记 data-scrolling，停顿 IDLE_MS 后撤销。
 * 样式据此控制滑块可见性，鼠标悬停和未声明该行为的滚动容器不受影响。
 */
const IDLE_MS = 900

interface State { timer?: ReturnType<typeof setTimeout> }
const states = new WeakMap<Element, State>()

function mark(element: Element): void {
  let state = states.get(element)
  if (!state) { state = {}; states.set(element, state) }
  element.setAttribute('data-scrolling', '')
  clearTimeout(state.timer)
  state.timer = setTimeout(() => {
    state.timer = undefined
    element.removeAttribute('data-scrolling')
  }, IDLE_MS)
}

let installed = false

/** 幂等安装；shell 与 home 两个入口都会调用，只真正挂一次。 */
export function installScrollActivity(): void {
  if (installed) return
  installed = true
  document.addEventListener('scroll', event => {
    // scroll 事件的 target 就是被滚动的元素本身，无需再向上找。
    const element = event.target
    if (!(element instanceof Element)) return
    // 渐隐取决于上方是否还有内容。只在越过页首时切换标记，停下滚动后继续保留。
    if (element.hasAttribute('data-scroll-edge')) element.toggleAttribute('data-scrolled', element.scrollTop > 0)
    if (element.matches('[data-scrollbar="auto-hide"]')) mark(element)
  }, { capture: true, passive: true })
}
