/** 星环和林间的光影只跟随原画。固定落点让多个窗口能按同一时间还原同一帧。 */
export function createLightScene(doc: Document, scene: 'ring-horizon' | 'firefly-forest'): HTMLElement {
  const stage = doc.createElement('span')
  stage.className = 'scene-stage light-scene'
  function addPart(className: string) {
    const part = doc.createElement('span')
    part.className = className
    stage.append(part)
    return part
  }

  function scatter(className: string, positions: [number, number][]) {
    positions.forEach(([x, y], index) => {
      const point = addPart(className)
      point.style.left = x + '%'
      point.style.top = y + '%'
      point.style.setProperty('--phase', String(-index / positions.length))
    })
  }

  if (scene === 'ring-horizon') {
    addPart('ring-sun')
    addPart('ring-storm light-crop')
    addPart('ring-beacon')
    addPart('ring-ice')
    addPart('ring-ice ring-ice-far')
    addPart('ring-shuttle')
    scatter('ring-star', [[3.9, 3], [33.9, 13], [52.3, 31.8], [67.1, 5.6]])
    return stage
  }

  addPart('forest-rays')
  addPart('forest-mist')
  addPart('forest-bough light-crop')
  addPart('forest-stag light-crop')
  addPart('forest-reflection light-crop')
  addPart('forest-stream')
  addPart('forest-mushrooms')
  addPart('forest-leaf')
  addPart('forest-leaf forest-leaf-far')
  addPart('forest-butterfly')
  addPart('forest-butterfly forest-butterfly-far')
  scatter('forest-firefly', [
    [26, 76], [37, 57], [45, 68], [48, 83], [53, 53], [56, 65], [60, 80], [63, 56],
    [68, 37], [72, 65], [76, 42], [81, 55], [84, 77], [89, 48], [94, 68], [97, 37],
  ])
  return stage
}
