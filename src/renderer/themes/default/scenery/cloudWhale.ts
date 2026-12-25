/** 云鲸的躯干、尾鳍和两侧胸鳍从同一张透明原画取景，共用游动轨迹。 */
export function createWhaleScene(doc: Document): HTMLElement {
  function layer(name: string) {
    const element = doc.createElement('span')
    element.className = name
    return element
  }

  const stage = layer('scene-stage whale-sky')
  const traveller = layer('sky-whale')
  traveller.append(
    layer('whale-part whale-far-fin'), layer('whale-part whale-tail'),
    layer('whale-part whale-body'), layer('whale-part whale-fin'),
    layer('whale-star'), layer('whale-star whale-star-small'), layer('whale-trail'),
  )
  stage.append(
    layer('whale-haze'), layer('whale-airship'), traveller, layer('whale-beacon'),
    layer('whale-falls'), layer('whale-cloud'), layer('whale-cloud whale-cloud-near'),
  )
  return stage
}
