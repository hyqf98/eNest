/**
 * 从插件页返回首页时整块内容从右侧滑入；开屏和设置返回由主壳衔接首页原位画面。
 *
 * 不是逐个元素各做各的小动作——那样读起来是「一堆零件各自动」，不是页面在切换。
 * 这里只动一个对象：`.home-scroll` 这个内容列本身。标题、搜索框、精选、卡片、工具条
 * 全部作为它的子节点一起平移，所以视觉上是「整页从右边推进来」。
 *
 * **不可用透明度做入场。** 首页文档的 body 没有背景，内容一旦变透明，露出的就是
 * WebContentsView 的底色（`#f6f6f4`，近白）。用户看到的就是「先闪一下白，然后内容出现」。
 * 所以这里全程 `opacity: 1`，只做位移：内容在自己该在的位置滑进来，背景始终由
 * `.default-workspace` 的 `var(--bg)` 提供，没有空底阶段。
 *
 * 首页是原生 WebContentsView，还有两个时序约束：
 *
 * 1. 主进程先 setVisible(true) 再发 IPC。若等收到消息才设起始态，视图已按完整内容
 *    合成过一帧，表现为「闪一下完整画面再跳回起点」。所以隐藏期间就要压好起点。
 * 2. 隐藏期间 Chromium 节流 rAF，而 GSAP 按墙上时钟算进度。补间若在隐藏时创建，
 *    恢复出帧时会一次性跳过大半进度——用户看到「动画不明显」。所以补间要等
 *    视图真正出帧后才创建（见 whenVisibleFrame）。
 */
import gsap from 'gsap'
import { d, dy, ease, getEffectiveMotionTokens as tokens } from '@renderer/gsap/marketMotion'

/**
 * 等首页视图真正在出帧后再开始计时。
 *
 * 首页是原生 WebContentsView，隐藏期间 Chromium 把 requestAnimationFrame 节流到几乎不跑。
 * GSAP 的补间按墙上时钟算进度：创建时记下开始时间，恢复出帧时一算「已经过了 400ms」，
 * 于是一次性跳到 59%——用户看到的就是「先闪一下完整画面，然后动画没剩多少」。
 *
 * 所以补间必须等第一帧真正画出来之后才创建。这里用两级 rAF：
 * 第一级等浏览器恢复出帧，第二级确保这一帧已经提交，再交给调用方。
 * 若调用方已经离开（隐藏/卸载），回调不执行。
 */
export function whenVisibleFrame(callback: () => void): () => void {
  let cancelled = false
  let first = 0
  let second = 0
  first = requestAnimationFrame(() => {
    if (cancelled) return
    second = requestAnimationFrame(() => { if (!cancelled) callback() })
  })
  return () => { cancelled = true; cancelAnimationFrame(first); cancelAnimationFrame(second) }
}

/**
 * 入场位移距离：按视口宽度取比例，并设上下限。
 *
 * 小位移（几十像素）在整页尺度上几乎看不出来，只会显得「内容抖了一下」。
 * 用户要的是「整块从右边推进来」，所以取视口宽度的 20%，夹在 140–380px 之间：
 * 1200px 屏约 240px，1440px 屏约 288px，都能明确读成一次横向入场。
 */
function slideDistance(): number {
  if (tokens().level === 'low') return dy(6)
  if (typeof window === 'undefined') return 240
  const width = window.innerWidth || 0
  return Math.max(140, Math.min(380, Math.round(width * 0.2)))
}

/**
 * 把整块内容压到起始位置（右侧）。在视图隐藏时调用：
 * 隐藏期间 DOM 长什么样用户看不到，但重新显示时合成的第一帧就是它，所以必须提前压好。
 *
 * 只动 transform，不碰 opacity：内容保持完全不透明，重新显示的第一帧就是
 * 「完整内容在右边稍微偏出」，不会露出视图底色。
 */
export function prepareWorkspaceEntrance(root: HTMLElement | null): void {
  if (!root) return
  gsap.set(root, { x: slideDistance() })
}

/**
 * 播放整块滑入。只有 `.home-scroll` 一个目标，所有子内容随它一起移动。
 * 返回 timeline，调用方可用它取消（gsap.context 的 revert 也会一并清理）。
 *
 * 用 `fromTo()` 自带起点，不依赖 prepareWorkspaceEntrance 留下的状态：
 * 预置是「持久内联样式」，任何一次 context.revert() 或别的清理都会把它撤掉，
 * 而 `.to()` 在起点被撤掉后就是原地不动——画面上表现为「突然出现」。
 * fromTo 每次自己建立起点，无论之前被谁清过都能正确动画。
 *
 * `cardsOnly` 用于目录加载完成后的补播：此时整块内容已经在原位，
 * 再让它从右侧滑一次就是闪一下。那个场景只有卡片是新的，卡片本身有自己
 * 不透明的表面，可以安全地做淡入。
 */
export function playWorkspaceEntrance(root: HTMLElement | null, options: { cardsOnly?: boolean } = {}): gsap.core.Timeline | null {
  if (!root) return null
  const level = tokens()
  const low = level.level === 'low'
  const timeline = gsap.timeline()
  /*
   * 缓动不用 power3.out。它在开头就吃掉大部分距离（进度 0.25 时位移只剩 18%），
   * 整块滑动会读成「瞬移到位、然后慢慢收尾」。整块位移需要可见的行程，
   * 所以取接近匀速的曲线，只在收尾略微减速。
   *
   * 时长贴着全局预算上限取（medium 档 dClamp 上限 0.45），不为了这段动画突破
   * 统一动画预算——行程本身已经够长，靠拉时长反而会和后续操作抢时间。
   */
  const slideEase = low ? ease('power2.out') : level.level === 'high' ? 'power2.out' : 'power1.out'
  const done = { duration: low ? d(0.18) : d(0.45), ease: slideEase }

  if (options.cardsOnly === true) {
    const cards = Array.from(root.querySelectorAll<HTMLElement>('[data-plugin-card]'))
    if (!cards.length) return null
    // 卡片自带不透明表面，淡入不会露出页面底色。
    timeline.fromTo(cards, low ? { autoAlpha: 0 } : { y: dy(7), autoAlpha: 0 }, {
      ...done, duration: low ? d(0.14) : d(0.3), y: 0, autoAlpha: 1,
      stagger: { amount: level.stagger.standardList }, clearProps: 'transform,opacity,visibility',
    }, 0)
    return timeline
  }

  /*
   * 整块内容一个补间，**只动 x，不动 opacity**。
   * 低档也不做透明淡入：首页是浅色底，透明度归零的那一帧就是用户说的「闪白」。
   * 低档改成几乎瞬时的短位移，既保留「内容从右边来」的方向感，又不留下空底。
   */
  timeline.fromTo(root,
    { x: slideDistance() },
    { x: 0, duration: done.duration, ease: done.ease, clearProps: 'transform' }, 0)
  return timeline
}

/** 搜索范围与结果列表：从输入框切到结果态时按行落位，避免整块硬切。 */
export function playSearchResultsIn(root: HTMLElement | null): void {
  if (!root) return
  const level = tokens()
  const scopes = root.querySelector('.home-search-scopes')
  const rows = root.querySelectorAll('.home-search-result')
  if (!scopes && !rows.length) return
  if (level.level === 'low') return
  if (scopes) gsap.fromTo(scopes, { y: dy(4), autoAlpha: 0 }, {
    y: 0, autoAlpha: 1, duration: d(0.22), ease: ease('power2.out'), clearProps: 'transform,opacity,visibility',
  })
  if (rows.length) gsap.fromTo(rows, { y: dy(5), autoAlpha: 0 }, {
    y: 0, autoAlpha: 1, duration: d(0.26), ease: ease('power3.out'),
    stagger: { amount: level.stagger.standardList }, delay: d(0.03), clearProps: 'transform,opacity,visibility',
  })
}

export function animateTabIn(el: HTMLElement | null): void {
  if (!el) return
  const t = tokens()
  if (t.level === 'low') {
    gsap.fromTo(el, { autoAlpha: 0.4 }, { autoAlpha: 1, duration: d(0.12), ease: t.ease.enter })
    return
  }
  if (t.level === 'high') {
    gsap.fromTo(
      el,
      { scale: 0.88, y: dy(6), opacity: 0, rotate: -2 },
      {
        scale: 1,
        y: 0,
        opacity: 1,
        rotate: 0,
        duration: d(0.32),
        ease: t.ease.overshoot,
        clearProps: 'transform',
      },
    )
    return
  }
  gsap.fromTo(
    el,
    { scale: 0.94, opacity: 0 },
    { scale: 1, opacity: 1, duration: d(0.28), ease: t.ease.enter, clearProps: 'transform' },
  )
}
