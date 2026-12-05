/** 区分 Quick 插件挂载和逻辑输入所有权；自动隐藏只改变可见性，显式退出才释放会话。 */
export interface QuickSessionToken { pluginId: string; revision: number }

export class PluginQuickSession {
  private owner: string | null = null
  private visible = false
  private revision = 0

  get pluginId(): string | null { return this.owner }
  get visiblePluginId(): string | null { return this.visible ? this.owner : null }

  retains(pluginId: string): boolean { return this.owner === pluginId }

  show(pluginId: string): void {
    if (this.owner !== pluginId) this.revision++
    this.owner = pluginId
    this.visible = true
  }

  hide(): string | null {
    const pluginId = this.visiblePluginId
    this.visible = false
    return pluginId
  }

  release(pluginId = this.owner): boolean {
    if (!pluginId || this.owner !== pluginId) return false
    this.owner = null
    this.visible = false
    this.revision++
    return true
  }

  capture(): QuickSessionToken | null {
    return this.owner ? { pluginId: this.owner, revision: this.revision } : null
  }

  matches(token: QuickSessionToken): boolean {
    return this.owner === token.pluginId && this.revision === token.revision
  }
}
