/** 在插件页内应用宿主外观；主进程只传入序列化的外观数据和内置样式。 */
function applyPluginTheme(payload, scrollbarCss) {
  try {
    const root = document.documentElement
    root.dataset.theme = payload.mode
    root.dataset.anim = payload.animationLevel
    root.dataset.runner = payload.runner
    if (payload.themeId) root.dataset.appearanceTheme = payload.themeId
    if (payload.layout) root.dataset.appearanceLayout = payload.layout
    root.style.colorScheme = payload.mode
    if (!document.getElementById('enest-host-scrollbars')) {
      const style = document.createElement('style')
      style.id = 'enest-host-scrollbars'
      style.textContent = scrollbarCss
      const target = document.head || root
      target.appendChild(style)
    }
    if (payload.font) root.style.setProperty('--font', payload.font)
    else root.style.removeProperty('--font')
    root.style.setProperty('--font-size-base', (13 * payload.fontScale) + 'px')

    const faces = window.__enestHostFonts || (window.__enestHostFonts = new Map())
    for (const [family, entry] of faces) {
      if (!payload.fonts.some(font => font.family === family)) {
        document.fonts.delete(entry.face)
        faces.delete(family)
      }
    }
    for (const font of payload.fonts) {
      const pluginId = location.pathname.split('/')[1]
      const url = 'enest://plugin/' + pluginId + '/__enest_fonts/' + encodeURIComponent(font.fileName)
      if (faces.get(font.family)?.url === url) continue
      const previous = faces.get(font.family)
      if (previous) document.fonts.delete(previous.face)
      const face = new FontFace(font.family, 'url(' + JSON.stringify(url) + ')')
      faces.set(font.family, { url, face })
      face.load().then(loaded => {
        if (faces.get(font.family)?.face === face) document.fonts.add(loaded)
      }).catch(() => {})
    }

    const oldKeys = window.__enestHostTokenKeys || []
    for (const key of oldKeys) if (!(key in payload.tokens)) root.style.removeProperty(key)
    window.__enestHostTokenKeys = Object.keys(payload.tokens)
    for (const [key, value] of Object.entries(payload.tokens)) {
      if (key && value) root.style.setProperty(key, String(value))
    }
    if (payload.transparent) {
      root.style.background = 'transparent'
      if (document.body) document.body.style.background = 'transparent'
    }
  } catch {}
}
