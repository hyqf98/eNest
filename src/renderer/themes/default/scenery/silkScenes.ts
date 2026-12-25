/** 画幅由共用装裱层定位。这里只按远近顺序放局部景物，时间和可见性跟随画景窗口。 */
export function createSilkScene(doc: Document, scene: 'qingming-bridge' | 'rainy-alley'): HTMLElement {
  function layer(classes: string) {
    const element = doc.createElement('span')
    element.className = classes
    return element
  }

  const stage = layer('scene-stage silk-stage')
  if (scene === 'qingming-bridge') {
    stage.append(
      layer('bridge-swallow'), layer('bridge-swallow bridge-follower'),
      layer('bridge-smoke'), layer('bridge-smoke bridge-smoke-far'),
      layer('silk-crop bridge-porters'), layer('silk-crop bridge-caravan'),
      layer('bridge-banner'), layer('silk-crop bridge-willow'),
      layer('bridge-wake'), layer('silk-crop bridge-barge'),
      layer('bridge-lights bridge-quay'), layer('bridge-lights bridge-market'), layer('bridge-lights bridge-teahouse'),
    )
  } else {
    // 船头向左前方，右后方的划桨、桨窝和尾波共用船身所在的坐标系。
    const punt = layer('alley-punt')
    const vessel = layer('alley-hull')
    vessel.append(layer('alley-rower'), layer('alley-cabin-light'))
    punt.append(layer('alley-wake'), layer('alley-water-image'), vessel, layer('alley-oar-ring'))
    stage.append(
      layer('alley-rain alley-rain-far'), punt,
      layer('alley-ring alley-ring-shore'), layer('alley-ring alley-ring-near'), layer('alley-ring alley-ring-far'),
      layer('silk-crop alley-branch'), layer('silk-crop alley-parasol'), layer('silk-crop alley-sleeve'),
      layer('silk-crop alley-reflection'), layer('alley-lantern'), layer('alley-lamplight'),
      layer('alley-rain alley-rain-near'),
      layer('alley-drip alley-drip-silk'), layer('alley-drip alley-drip-stone'), layer('alley-drip alley-drip-step'),
    )
  }
  return stage
}
