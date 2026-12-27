/** 仅标签栏需要试排和插入线。按布局坐标报告命中区域，动画只影响视觉位置。 */
import gsap from 'gsap'
import { d, ease } from '@renderer/gsap/marketMotion'
import type { PluginDragFeedback, WindowRect } from '@shared/types/plugin-window'

function untransformedRect(element: HTMLElement): WindowRect {
  const rect = element.getBoundingClientRect()
  // 标签入场可绕中心缩放和旋转，命中检测必须用实际布局大小，不用动画后的视觉大小。
  const width = element.offsetWidth || rect.width, height = element.offsetHeight || rect.height
  return { x: rect.x + (rect.width - width) / 2 - (Number(gsap.getProperty(element, 'x')) || 0),
    y: rect.y + (rect.height - height) / 2 - (Number(gsap.getProperty(element, 'y')) || 0), width, height }
}

export function createTabDropPreview(scroller: HTMLElement, axis: 'x' | 'y') {
  let signature = ''
  const moving = new Set<HTMLElement>()
  const indicator = document.createElement('span')
  indicator.className = `plugin-drop-indicator axis-${axis}`
  indicator.hidden = true
  indicator.setAttribute('aria-hidden', 'true')
  document.body.appendChild(indicator)
  const reset = (animate = true) => {
    for (const node of moving) gsap.to(node, { x: 0, y: 0, duration: animate ? d(0.16) : 0, ease: ease('power2.out'), overwrite: true, clearProps: 'transform' })
    moving.clear()
  }
  const tabs = () => Array.from(scroller.querySelectorAll<HTMLElement>('[data-plugin-id]'))
  const paint = (accepting: boolean, feedback: PluginDragFeedback, force: boolean) => {
    const items = tabs()
    const nextSignature = `${accepting}:${feedback.pluginId}:${feedback.index}:${items.map(item => item.dataset.pluginId).join(',')}`
    if (!force && nextSignature === signature) return
    signature = nextSignature
    indicator.hidden = !accepting || !items.length
    // 原生提交顺序随结束回执到达；先撤销试排变换，避免旧排列盖在新顺序上。
    if (!accepting || !items.length) { reset(feedback.active); return }
    // 一次读取原始布局；预览位移不参与命中区域测量。
    const boxes = new Map(items.map(item => [item, untransformedRect(item)]))
    const dragged = items.find(item => item.dataset.pluginId === feedback.pluginId)
    const remaining = items.filter(item => item !== dragged)
    const index = Math.max(0, Math.min(remaining.length, feedback.index ?? remaining.length))
    const position = axis === 'x' ? 'x' : 'y'
    const extent = axis === 'x' ? 'width' : 'height'
    const first = boxes.get(items[0])!
    const gap = items.length > 1 ? boxes.get(items[1])![position] - first[position] - first[extent] : 2
    const placeholder = dragged ? boxes.get(dragged)![extent] : axis === 'x' ? Math.min(first.width, 140) : first.height
    let cursor = first[position]
    for (let i = 0; i <= remaining.length; i++) {
      if (i === index) {
        indicator.style.left = `${axis === 'x' ? cursor : first.x + 2}px`
        indicator.style.top = `${axis === 'y' ? cursor : first.y + 3}px`
        indicator.style.width = `${axis === 'x' ? 2 : first.width - 4}px`
        indicator.style.height = `${axis === 'y' ? 2 : first.height - 6}px`
        if (dragged) {
          moving.add(dragged)
          gsap.to(dragged, { [position]: cursor - boxes.get(dragged)![position], duration: d(0.16), ease: ease('power2.out'), overwrite: true })
        }
        cursor += placeholder + gap
      }
      const node = remaining[i]
      if (!node) continue
      const box = boxes.get(node)!
      moving.add(node)
      gsap.to(node, { [position]: cursor - box[position], duration: d(0.16), ease: ease('power2.out'), overwrite: true })
      cursor += box[extent] + gap
    }
  }
  return {
    paint,
    items: () => tabs().flatMap(element => element.dataset.pluginId ? [{ pluginId: element.dataset.pluginId, rect: untransformedRect(element) }] : []),
    dispose() {
      reset(false)
      indicator.remove()
    },
  }
}
