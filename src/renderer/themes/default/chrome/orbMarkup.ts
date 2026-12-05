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
      <div class="orb-panel" id="orb-panel" inert aria-hidden="true"></div>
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
  if (item.kind === 'home') {
    button.dataset.home = '1'
    button.innerHTML = lucideSvgMarkup(LUCIDE_PATHS.house)
  } else if (item.kind === 'settings') {
    button.dataset.settings = '1'
    button.innerHTML = ACCOUNT_PORTRAIT
  } else if (item.kind === 'overflow') {
    button.dataset.overflow = '1'
    const count = document.createElement('span')
    count.className = 'orb-overflow-count'
    button.appendChild(count)
  } else {
    const glyph = document.createElement('span')
    glyph.className = 'orb-glyph'
    button.appendChild(glyph)
    if (item.kind === 'tab') {
      const image = document.createElement('img')
      image.className = 'orb-icon'
      image.alt = ''
      image.draggable = false
      image.hidden = true
      image.onload = () => { const loaded = Boolean(image.getAttribute('src') && image.naturalWidth); image.hidden = !loaded; glyph.hidden = loaded }
      image.onerror = () => { image.hidden = true; glyph.hidden = false }
      button.appendChild(image)
      const badge = document.createElement('span')
      badge.className = 'orb-badge'
      badge.hidden = true
      button.appendChild(badge)
      button.dataset.activate = item.tabId
    } else button.dataset.contrib = item.contributionId
  }
  node.appendChild(button)
  if (item.kind === 'tab') {
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'orb-close'
    close.dataset.close = item.tabId
    close.innerHTML = lucideSvgMarkup(LUCIDE_PATHS.x, 8, 1.7)
    node.appendChild(close)
  }
  return node
}
