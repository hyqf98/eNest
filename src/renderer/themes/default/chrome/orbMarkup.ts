// 原生轨道使用 DOM 模板和白名单展示字段；标题与角标作为文字写入，不直接当作标记拼接。
import { LUCIDE_PATHS, lucideSvgMarkup } from '@renderer/icons.paths'

export const ACCOUNT_ICON = lucideSvgMarkup(LUCIDE_PATHS.user)
const ACCOUNT_PORTRAIT = `<span class="orb-account-portrait" aria-hidden="true">
  <img class="orb-account-image" data-account-image alt="" draggable="false" referrerpolicy="no-referrer" />
  <span class="orb-account-fallback" data-account-fallback>${ACCOUNT_ICON}</span>
</span>`

export interface OrbItemSpec {
  key: string
  kind: 'home' | 'tab' | 'contrib' | 'separator' | 'settings' | 'overflow'
  title?: string
  color?: string
  glyph?: string
  icon?: string | null
  badge?: string
  launching?: boolean
  active?: boolean
  tabId?: string
  pluginId?: string
  contributionId?: string
  count?: number
}

export function orbMarkup(part: 'rail' | 'dock'): string {
  return part === 'rail'
    ? `
    <div class="orb-tabs-zone" id="orb-tabs-zone">
      <button type="button" class="orb-handle" id="orb-handle" aria-label="展开标签" aria-controls="orb-panel" aria-expanded="false">
        <span class="orb-handle-grip"></span>
        <span class="orb-handle-dots" id="orb-dots"></span>
      </button>
      <span class="orb-comet" aria-hidden="true"></span>
      <div class="orb-panel" id="orb-panel" inert aria-hidden="true"></div>
      <span class="orb-ripple" aria-hidden="true"></span>
    </div>
    <span class="orb-caption" id="orb-caption" role="tooltip" aria-hidden="true"></span>
  `
    : `
    <div class="orb-dock" id="orb-dock">
      <button type="button" class="orb-face orb-settings" data-settings="1" aria-label="账号与设置" aria-describedby="orb-settings-hint">
        ${ACCOUNT_PORTRAIT}
      </button>
      <span class="orb-dock-caption" id="orb-settings-hint" role="tooltip">设置</span>
    </div>
    <span class="orb-dock-grip" aria-hidden="true"></span>
  `
}

export function createOrbItem(item: OrbItemSpec): HTMLElement {
  const node = document.createElement('div')
  node.className = `orb-item orb-${item.kind === 'separator' ? 'contrib-sep' : item.kind}`
  if (item.kind === 'separator') {
    node.appendChild(document.createElement('span'))
    node.setAttribute('aria-hidden', 'true')
    return node
  }

  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'orb-face'
  // 按钮保留原位，只有球面随指针移动，放大时仍可从原位置点击或拖出插件。
  const glass = document.createElement('span')
  glass.className = 'orb-glass'
  button.appendChild(glass)
  if (item.kind === 'home') {
    button.dataset.home = '1'
    glass.innerHTML = lucideSvgMarkup(LUCIDE_PATHS.house)
  } else if (item.kind === 'settings') {
    button.dataset.settings = '1'
    glass.innerHTML = ACCOUNT_PORTRAIT
  } else if (item.kind === 'overflow') {
    button.dataset.overflow = '1'
    const count = document.createElement('span')
    count.className = 'orb-overflow-count'
    glass.appendChild(count)
  } else {
    const glyph = document.createElement('span')
    glyph.className = 'orb-glyph'
    glass.appendChild(glyph)
    if (item.kind === 'tab') {
      const image = document.createElement('img')
      image.className = 'orb-icon'
      image.alt = ''
      image.draggable = false
      image.hidden = true
      image.onload = () => { const loaded = Boolean(image.getAttribute('src') && image.naturalWidth); image.hidden = !loaded; glyph.hidden = loaded }
      image.onerror = () => { image.hidden = true; glyph.hidden = false }
      glass.appendChild(image)
      // 球面的两个伪元素已用于反光和选中高光，单独叠加启动环，随球面一起位移。
      const ring = document.createElement('span')
      ring.className = 'orb-launch-ring'
      ring.setAttribute('aria-hidden', 'true')
      glass.appendChild(ring)
      const badge = document.createElement('span')
      badge.className = 'orb-badge'
      badge.hidden = true
      glass.appendChild(badge)
      button.dataset.activate = item.tabId
    } else button.dataset.contrib = item.contributionId
  }
  const reflection = document.createElement('span')
  reflection.className = 'orb-reflection'
  reflection.setAttribute('aria-hidden', 'true')
  glass.appendChild(reflection)
  node.appendChild(button)
  if (item.kind === 'tab') {
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'orb-close'
    close.dataset.close = item.tabId
    close.innerHTML = lucideSvgMarkup(LUCIDE_PATHS.x, 11)
    node.appendChild(close)
  }
  return node
}
