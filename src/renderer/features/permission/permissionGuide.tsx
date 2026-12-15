// 系统设置授权卡片：整张卡片可拖入系统设置列表，只提示拖放动作。
import { useEffect, useState, type DragEvent } from 'react'
import { createRoot } from 'react-dom/client'
import type { PermissionGuideState } from '@shared/types/permissionGuide'
import './permissionGuide.css'

const api = window.enestPermissionGuide

function Guide() {
  const [state, setState] = useState<PermissionGuideState | null>(null)

  useEffect(() => {
    if (!api) return
    let alive = true
    const apply = (next: PermissionGuideState | null): void => { if (alive) setState(next) }
    const off = api.onState(apply)
    void api.getState().then(apply).catch(() => {})
    return () => { alive = false; off() }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') api?.close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  if (!state) return null
  const english = state.locale === 'en-US'
  const onDragStart = (event: DragEvent<HTMLDivElement>): void => {
    if (!state.canDrag) return
    // 取消浏览器默认拖拽，改由宿主发起携带真实 .app 包的原生文件拖放。
    event.preventDefault()
    api?.drag()
  }

  return (
    <div className="permission-guide-frame">
      <section className="permission-guide" role="dialog" aria-label={english ? 'eNest screen recording permission' : 'eNest 屏幕录制授权'}>
        <div
          className="permission-guide-drag"
          draggable={state.canDrag}
          onDragStart={onDragStart}
          role="img"
          aria-label={english ? `Drag ${state.bundleName} into the "${state.settingsName}" list` : `把 ${state.bundleName} 拖入「${state.settingsName}」列表`}
          title={english
            ? `Drag ${state.bundleName} into the "${state.settingsName}" list above`
            : `把 ${state.bundleName} 拖入上方「${state.settingsName}」列表`}
          aria-disabled={!state.canDrag}
        >
          {state.iconDataUrl
            ? <img className="permission-guide-icon" src={state.iconDataUrl} alt="" draggable={false} />
            : <span className="permission-guide-glyph" aria-hidden="true">{state.appName.slice(0, 1).toUpperCase()}</span>}
          <span className="permission-guide-label">
            <span className="permission-guide-bundle">{state.bundleName}</span>
            <span className="permission-guide-hint">
              {state.canDrag ? (english ? 'Drag into the list above' : '拖入上方列表') : state.appName}
            </span>
          </span>
          <span className="permission-guide-arrow" aria-hidden="true">↑</span>
        </div>
      </section>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Guide />)
