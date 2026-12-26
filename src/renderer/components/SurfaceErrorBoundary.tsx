/** 表面绘制失败时停止渲染，交由仍可工作的宿主窗口或系统对话框提供恢复操作。 */
import { Component, type ReactNode } from 'react'

export class SurfaceErrorBoundary extends Component<{ children?: ReactNode; onFailure(): void }> {
  state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }

  componentDidCatch() { this.props.onFailure() }

  render() { return this.state.failed ? null : this.props.children }
}
