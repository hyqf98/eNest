// 84px 的原生轨道内，圆心距窗边 29–44px，内侧还要容下放大的球面、光圈和角标。
const MAX_BEND = 15

/** 圆心位置按实际布局测量，弓高只看打开的插件数，折叠成 +N 时也保留这些插件的权重。 */
export function projectOrbLayout(centers: readonly number[], panelHeight: number, pitch: number, tabCount: number) {
  if (!centers.length) return []
  const span = centers[centers.length - 1] - centers[0]
  const halfChord = Math.max(0, Math.min(span, panelHeight - pitch) / 2)
  // 单插件也要能看到弧线。短轨的弓高不超过半弦的一半，避免相邻图标分离。
  const bend = Math.min(halfChord / 2, MAX_BEND * tabCount / (tabCount + 0.6))
  const radius = bend > 0 ? (halfChord ** 2 + bend ** 2) / (2 * bend) : 0
  const step = Math.max(1, pitch)
  return centers.map(center => {
    const y = center - panelHeight / 2
    const offset = bend > 0 && Math.abs(y) < halfChord
      ? Math.sqrt(radius ** 2 - y ** 2) - (radius - bend)
      : 0
    return { position: y / step, offset }
  })
}

/** 用未缩放的行距作单位，指针经过两球之间时平滑交接放大比例。 */
export function projectOrbDepth(position: number, focus: number) {
  const distance = Math.abs(position - focus)
  const depth = Math.min(1, Math.max(0, (distance - 1) / 3))
  const lift = distance < 1.5 ? (1 + Math.cos(distance * Math.PI / 1.5)) / 2 : 0
  return { depth, lift }
}
