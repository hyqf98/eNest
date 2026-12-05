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
      captionEl.classList.remove('is-visible')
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

  /**
   * 浮层定位：左停靠落在圆球右侧，右停靠落在左侧，纵向对齐圆球中线。
   *
   * 视图拓宽后（悬浮期间主进程把轨道加宽到 320px），`rect.right + gap` 右侧
   * 有足够空间，浮层完整落在视图内部。
   *
   * 关键兜底：**如果可用空间不够（视图没拓宽成功，或名称极长），就把浮层收到
   * 圆球下方的窄行里，而不是横向压到 icon 上**。
   * 之前 clamp 只做 min/max，空间不足时会把浮层压回轨道内、盖住 icon 正中间——
   * 那正是用户多次反馈的问题。这里改成「宁可小字换行在不挡 icon 的位置」。
   */
  function positionCaption(target: HTMLElement): void {
    if (!captionEl) return
    const face = target.querySelector<HTMLElement>('.orb-face') ?? target
    const rect = face.getBoundingClientRect()
    const dock = document.documentElement.dataset.orbDock === 'right' ? 'right' : 'left'
    const vw = window.innerWidth
    const vh = window.innerHeight
    const gap = 8
    const margin = 4
    // 侧向可用空间（浮层要落的那一侧）。
    const sideRoom = dock === 'right' ? rect.left - gap - margin : vw - rect.right - gap - margin
    // 名称自然宽度（先测量一次，max-width 已在 CSS 限到 200）。
    captionEl.style.maxWidth = ''
    const natural = captionEl.offsetWidth
    const height = captionEl.offsetHeight

    if (sideRoom >= Math.min(natural, 90)) {
      // 侧向空间够：正常右侧/左侧显示，宽度取「可用空间」与自然宽度较小者。
      captionEl.style.maxWidth = `${Math.max(60, Math.min(natural, sideRoom))}px`
      const width = captionEl.offsetWidth
      const left = dock === 'right' ? rect.left - width - gap : rect.right + gap
      const top = rect.top + rect.height / 2 - height / 2
      captionEl.style.left = `${Math.round(Math.max(margin, left))}px`
      captionEl.style.top = `${Math.round(Math.min(Math.max(margin, top), Math.max(margin, vh - height - margin)))}px`
      captionEl.dataset.side = '1'
      return
    }

    // 侧向空间不足（视图没拓宽）：退化为圆球下方的小字行，宽度限制在轨道内，
    // 纵向放到圆球下方，**绝不覆盖圆球**。
    // 下方放不下就放上方；上下都放不下就贴视口下缘。
    captionEl.style.maxWidth = `${Math.max(48, Math.min(natural, vw - margin * 2))}px`
    const width = captionEl.offsetWidth
    const h = captionEl.offsetHeight
    const below = rect.bottom + 2
    const above = rect.top - h - 2
    const top = below + h <= vh - margin ? below : Math.max(margin, above)
    const left = dock === 'right' ? rect.right - width : rect.left
    captionEl.style.left = `${Math.round(Math.min(Math.max(margin, left), Math.max(margin, vw - width - margin)))}px`
    captionEl.style.top = `${Math.round(Math.max(margin, top))}px`
    delete captionEl.dataset.side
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
