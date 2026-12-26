// 名称浮层进入前先申请原生视图拓宽；指针离开或宿主收回区域时清理，防止幽灵命中。
export function createOrbCaption(dispatch: (open: boolean) => Promise<void>) {
  /**
   * 插件名提示：原生 `title` 的弹出延迟由操作系统决定（约 0.5s 起，无法配置），
   * 圆轨上悬停找插件时体感很迟滞。这里改用一个共享浮层，pointerenter 立即显示。
   *
   * 关键约束：WebContentsView 里的 DOM **画不出视图边界**，即便 position:fixed 也一样。
   * 轨道视图只有 84px 宽，所以浮层不能"溢出到轨道右边"——那样会被原生视图裁掉，
   * 表现为名称横向铺满轨道、右侧出现一条硬切边。
   *
   * 解法：悬停时先请主进程把轨道视图临时拓宽（+ORB_RAIL_CAPTION_EXTRA_W），
   * 浮层画在这块**拓宽出来的视图内部**；离开时还原宽度。
   * 因为视图变宽有 IPC 往返，显示顺序是「先请求拓宽 → 下一帧再定位显示」，
   * 避免浮层先按 84px 宽度定位、拓宽后再跳一次。
   *
   * `title` 仍然保留在无障碍路径上（读屏与键盘），但悬停瞬间就移除，
   * 避免原生提示在 ~0.5s 后又叠一层；离开时恢复。
   */
  let captionEl: HTMLElement | null = null
  let captionTarget: HTMLElement | null = null
  /** 主进程当前是否已把视图拓宽（避免重复往返） */
  let captionWidened = false
  /** 延后显示的 rAF 句柄：拓宽未完成前不定位 */
  let captionFrame = 0
  /** 请求拓宽那一刻的视口宽度：用来判定"视图真的变宽了没有" */
  let captionBaseWidth = 0

  function requestCaptionWidth(open: boolean): void {
    if (captionWidened === open) return
    captionWidened = open
    captionBaseWidth = open ? window.innerWidth : 0
    void dispatch(open).catch(() => {
      // 宿主不可用（浏览器预览）时保持本地状态一致，浮层仍按当前视口定位。
      captionWidened = false
    })
  }

  /** 视图是否已按拓宽请求变宽（Chromium 收到新 setBounds 后 innerWidth 会增大） */
  function captionViewWidened(): boolean {
    // 浏览器预览（无原生宿主）不会有 setBounds，直接放行避免永远等不到。
    if (!captionWidened) return true
    const expected = captionBaseWidth + 120 // 部分拓宽即可定位，不必等满额
    return window.innerWidth >= expected
  }

  function hideCaption(): void {
    if (captionFrame) { cancelAnimationFrame(captionFrame); captionFrame = 0 }
    if (captionEl) {
      captionEl.classList.remove('is-visible', 'is-following')
      captionEl.setAttribute('aria-hidden', 'true')
    }
    if (captionTarget?.isConnected) captionTarget.title = captionTarget.getAttribute('aria-label') ?? ''
    captionTarget = null
    requestCaptionWidth(false)
  }

  function showCaption(target: HTMLElement, text: string): void {
    if (!captionEl || !text) return
    captionEl.textContent = text
    // 先移除原生 title，防止 OS 提示稍后弹出与浮层重叠。
    if (captionTarget && captionTarget !== target && captionTarget.isConnected) captionTarget.title = captionTarget.getAttribute('aria-label') ?? ''
    if (target.title) target.removeAttribute('title')
    captionTarget = target
    // 先请求拓宽，等视图真的变宽再定位+显示：
    // 否则浮层会按旧视口（84px）定位，被 clamp 压回轨道内——名称压在 icon 正中间。
    requestCaptionWidth(true)
    if (captionFrame) cancelAnimationFrame(captionFrame)
    // 已经获得侧向空间时，在同一帧换名和移动。首次出现、上下换行时直接定位。
    if (captionEl.classList.contains('is-visible') && captionEl.dataset.side === '1' && captionViewWidened()) {
      captionFrame = 0
      captionEl.classList.add('is-following')
      positionCaption(target)
      return
    }
    let attempts = 0
    const paint = (): void => {
      captionFrame = 0
      if (!captionEl || captionTarget !== target) return
      // setBounds 是 IPC 往返，Chromium 的 innerWidth 更新可能落后几帧。
      // 最多等 8 帧（约 130ms）；超时后按当前视口兜底显示，不无限等。
      if (!captionViewWidened() && attempts < 8) {
        attempts++
        captionFrame = requestAnimationFrame(paint)
        return
      }
      captionEl.classList.add('is-visible')
      captionEl.setAttribute('aria-hidden', 'false')
      positionCaption(target)
    }
    captionFrame = requestAnimationFrame(paint)
  }

  /** 用未缩放的按钮定位，留出球面向内浮起、放大与光圈的空间，滑过时名称不会跟着缩放抖动。 */
  function positionCaption(target: HTMLElement): void {
    if (!captionEl) return
    // 展开动画会移动整行。取面板内的布局坐标，提示直接对准球面停稳的位置。
    const item = target.closest<HTMLElement>('.orb-item')
    const panel = item?.offsetParent
    if (!item || !(panel instanceof HTMLElement)) return
    const rightDock = document.documentElement.dataset.orbDock === 'right'
    const vw = window.innerWidth
    const vh = window.innerHeight
    const leftEdge = (rightDock ? vw - panel.offsetWidth : 0) + item.offsetLeft
    const rightEdge = leftEdge + item.offsetWidth
    const center = panel.getBoundingClientRect().top + item.offsetTop + item.offsetHeight / 2 - panel.scrollTop
    const margin = 4
    const gap = 22
    const sideRoom = (rightDock ? leftEdge : vw - rightEdge) - gap - margin
    // 首次测量也要用侧向单行样式，避免按窄版的字号和内边距截掉末字。
    captionEl.dataset.side = '1'
    captionEl.style.maxWidth = ''
    const natural = captionEl.offsetWidth
    if (sideRoom >= Math.min(natural, 90)) {
      if (sideRoom < natural) captionEl.style.maxWidth = Math.floor(sideRoom) + 'px'
      const left = rightDock ? leftEdge - captionEl.offsetWidth - gap : rightEdge + gap
      const height = captionEl.offsetHeight
      const top = center - height / 2
      captionEl.style.left = Math.round(left) + 'px'
      captionEl.style.top = Math.round(Math.max(margin, Math.min(top, vh - height - margin))) + 'px'
      return
    }

    // 原生视图未能拓宽时，提示放到球面下方或上方，避开悬停时的最大半径。
    delete captionEl.dataset.side
    captionEl.style.maxWidth = Math.max(48, vw - margin * 2) + 'px'
    const width = captionEl.offsetWidth
    const height = captionEl.offsetHeight
    const clearance = item.offsetWidth / 2 + 14
    const below = center + clearance
    const top = below + height <= vh - margin ? below : center - clearance - height
    const left = rightDock ? rightEdge - width : leftEdge
    captionEl.style.left = Math.round(Math.max(margin, Math.min(left, vw - width - margin))) + 'px'
    captionEl.style.top = Math.round(Math.max(margin, top)) + 'px'
  }

  return {
    get target() { return captionTarget },
    attach(element: HTMLElement | null) { captionEl = element },
    hide: hideCaption,
    update(face: HTMLElement | null | undefined, title: string | null | undefined, reposition: boolean) {
      if (face && title) {
        if (face !== captionTarget || captionEl?.textContent !== title) showCaption(face, title)
        else if (reposition && !captionFrame) positionCaption(face)
      } else if (captionTarget) hideCaption()
    }
  }
}
