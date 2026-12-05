// 将指针或激活项作为视觉焦点，按条目中心距离量化景深；焦点带保持可读。
const ORB_DEPTH_MAX = 4
const ORB_FOCUS_BAND_UNITS = 1.05

interface OrbDepthRect {
  top: number
  height: number
}

export function projectOrbDepth(panel: OrbDepthRect, items: readonly OrbDepthRect[], pointerIndex: number, activeIndex: number) {
  if (!items.length) return []
  const center = (item: OrbDepthRect) => item.top + item.height / 2
  const averageHeight = Math.max(1, items.reduce((total, item) => total + item.height, 0) / items.length)
  const centerDistance = items.length > 1 ? Math.abs(center(items[1]) - center(items[0])) : 0
  const pitch = centerDistance > 1 ? centerDistance : averageHeight
  const pointerOnRail = pointerIndex >= 0 && pointerIndex < items.length
  const focusCenter = pointerOnRail ? center(items[pointerIndex]) : activeIndex >= 0 ? center(items[activeIndex]) : center(panel)
  return items.map((item, index) => {
    const distanceUnits = Math.abs(center(item) - focusCenter) / pitch
    const inBand = distanceUnits <= ORB_FOCUS_BAND_UNITS
    const isActive = !pointerOnRail && index === activeIndex
    const depth = inBand || isActive
      ? 0
      : Math.min(ORB_DEPTH_MAX, Math.max(1, Math.round(distanceUnits - ORB_FOCUS_BAND_UNITS + 1)))
    return { depth, inBand }
  })
}
