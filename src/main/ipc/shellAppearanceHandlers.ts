/** 处理壳外观、Workspace 恢复、字体及媒体选择；异步取帧完成后复核原调用表面。 */
import { assertSurfaceSender, handleShellIpc } from '@main/ipc/ipcSecurity'
import { copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { IpcChannels } from '@shared/types/ipc'
import type { ResolvedAppearance, ThemeProfilePatch } from '@shared/types/appearance'
import { FONTS_DIR } from '@shared/shell/application'
import type { ThemeTokens } from '@shared/types/appearanceRegistration'
import { getAppPathsRoot } from '@main/paths/pathsService'
import { pluginHost } from '@main/plugin/PluginHost'
import { broadcastNotice } from '@main/plugin/shellNotices'
import { settingsStore } from '@main/settings/SettingsStore'
import { themePackRegistry } from '@main/theme/themePacks'
import { appearanceService } from '@main/theme/appearanceService'
import { importAppearanceFont, pickAppearanceMedia, removeAppearanceFont, resolveAppearanceResource } from '@main/theme/appearanceResources'
import { homeSurfaceManager, retryHomeSurface, setHomeSurfaceVisible } from '@main/home/HomeSurfaceManager'
import { sendShellEvent } from '@main/window/createShellWindow'
import { setOrbTheme } from '@main/window/orbRailViews'

/** 自定义字体允许的扩展名 */
const FONT_EXTS = new Set(['.ttf', '.otf', '.woff', '.woff2'])

/** 自定义字体落盘目录：{dataRoot}/fonts */
function fontsDir(): string {
  return join(getAppPathsRoot(), FONTS_DIR)
}

/** 清洗字体文件名，防止路径穿越；非法时回落 custom-font */
function sanitizeFontFileName(raw: string): string {
  const base = basename(String(raw ?? '')).replace(/[^\w.\-]+/g, '_')
  const ext = extname(base).toLowerCase()
  if (!FONT_EXTS.has(ext) || base.startsWith('.')) return ''
  return base
}

export function registerShellAppearanceHandlers(): void {
  /** 返回 ThemeTokens + 已注册主题包列表 */
  handleShellIpc(IpcChannels.ShellGetTheme, () => ({
    ...settingsStore.getTheme(),
    packs: themePackRegistry.list()
  }))

  handleShellIpc(IpcChannels.ShellSetTheme, async (_e, theme: Partial<ThemeTokens>) => {
    const saved = await settingsStore.setTheme(theme)
    appearanceService.invalidate()
    return saved
  })

  handleShellIpc(IpcChannels.ShellGetAppearance, () => appearanceService.getAppearanceSnapshot())

  handleShellIpc(IpcChannels.ShellUpdateThemeProfile, async (_e, patch: ThemeProfilePatch) => {
    for (const value of Object.values(patch?.values ?? {})) {
      if (!value || typeof value !== 'object' || !('value' in value) || typeof value.value !== 'string' || !value.value.startsWith('enest://appearance/')) continue
      const id = value.value.slice('enest://appearance/media/'.length)
      if (!value.value.startsWith('enest://appearance/media/') || !await resolveAppearanceResource('media', id)) throw new Error('背景资源未获授权或已失效')
    }
    const snapshot = appearanceService.updateThemeProfile(patch)
    return snapshot
  })

  handleShellIpc(IpcChannels.ShellActivateTheme, async (_e, identity: { source?: unknown; id?: unknown }) => {
    if (!identity || typeof identity !== 'object' || typeof identity.source !== 'string' || typeof identity.id !== 'string') {
      throw new Error('Invalid theme identity')
    }
    return appearanceService.activateTheme({ source: identity.source, id: identity.id })
  })

  handleShellIpc(IpcChannels.ShellSetAppearanceMode, async (_e, mode: unknown) => {
    if (mode !== 'light' && mode !== 'dark' && mode !== 'system') throw new Error('Invalid appearance mode')
    return appearanceService.setAppearanceMode(mode)
  })

  handleShellIpc(IpcChannels.ShellSetHomeVisible, (_e, visible: unknown) => {
    if (typeof visible !== 'boolean') throw new Error('Invalid home visibility')
    setHomeSurfaceVisible(visible)
  })
  handleShellIpc(IpcChannels.ShellGetHomeTransitionFrame, async event => {
    const frame = await homeSurfaceManager.getTransitionFrame()
    assertSurfaceSender(event, IpcChannels.ShellGetHomeTransitionFrame)
    return frame
  })

  handleShellIpc(IpcChannels.ShellRetryHome, () => retryHomeSurface(true))
  handleShellIpc(IpcChannels.ShellGetHomeState, () => homeSurfaceManager.getState())
  handleShellIpc(IpcChannels.ShellPickAppearanceMedia, (event, options?: { imageOnly?: boolean }) => {
    if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options)
      || Object.keys(options).some(key => key !== 'imageOnly') || (options.imageOnly !== undefined && typeof options.imageOnly !== 'boolean'))) throw new Error('Invalid media options')
    return pickAppearanceMedia(() => !event.sender.isDestroyed(), options)
  })
  handleShellIpc(IpcChannels.ShellRemoveAppearanceFont, async (event, id: string) => {
    if (typeof id !== 'string' || !id || id.length > 200) throw new Error('Invalid font identity')
    await removeAppearanceFont(id, () => !event.sender.isDestroyed())
    appearanceService.invalidate()
  })
  handleShellIpc(IpcChannels.ShellImportAppearanceFont, async () => {
    const font = await importAppearanceFont()
    if (font) {
      appearanceService.invalidate()
      sendShellEvent({ type: 'settings-changed', generalKeys: ['customFonts'] })
    }
    return font
  })
  handleShellIpc(IpcChannels.ShellSetAppearancePerformanceLimited, (_e, limited: unknown) => {
    if (typeof limited !== 'boolean') throw new Error('Invalid runtime performance limit')
    return appearanceService.setPerformanceLimited(limited)
  })

  const broadcastAppearance = (revision: number, appearance: ResolvedAppearance): void => {
    sendShellEvent({ type: 'appearance-changed', revision, appearance })
    pluginHost.broadcastTheme()
    setOrbTheme()
    broadcastNotice('appearance.changed', { kind: 'theme' })
  }

  appearanceService.subscribeAppearance(({ revision, appearance }) => broadcastAppearance(revision, appearance))

  // —— 自定义字体 ——

  /**
   * shell:save-custom-font — 将本地字体复制到 ~/.eNest/fonts/（或直接写 base64）。
   * payload: { sourcePath?: string; dataBase64?: string; fileName: string }
   * 返回落盘后的绝对路径。
   */
  handleShellIpc(
    IpcChannels.ShellSaveCustomFont,
    async (
      _e,
      payload: { sourcePath?: string; dataBase64?: string; fileName: string }
    ): Promise<{ ok: boolean; path?: string; fileName?: string; error?: string }> => {
      try {
        const fileName = sanitizeFontFileName(payload?.fileName ?? '')
        if (!fileName) return { ok: false, error: 'invalid font file name' }
        const dir = fontsDir()
        await mkdir(dir, { recursive: true })
        const dest = join(dir, fileName)
        if (payload?.sourcePath) {
          await copyFile(payload.sourcePath, dest)
        } else if (payload?.dataBase64) {
          await writeFile(dest, Buffer.from(payload.dataBase64, 'base64'))
        } else {
          return { ok: false, error: 'sourcePath or dataBase64 required' }
        }
        return { ok: true, path: dest, fileName }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    }
  )

  /** shell:read-custom-font — 读 ~/.eNest/fonts/{fileName} 为 base64，供 FontFace 加载 */
  handleShellIpc(
    IpcChannels.ShellReadCustomFont,
    async (_e, fileName: string): Promise<{ ok: boolean; dataBase64?: string; error?: string }> => {
      try {
        const safe = sanitizeFontFileName(fileName)
        if (!safe) return { ok: false, error: 'invalid font file name' }
        const file = join(fontsDir(), safe)
        if (!existsSync(file)) return { ok: false, error: 'font not found' }
        const buf = await readFile(file)
        return { ok: true, dataBase64: buf.toString('base64') }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    }
  )

  /** shell:delete-custom-font — 删除 ~/.eNest/fonts/{fileName}（文件不存在视为成功） */
  handleShellIpc(
    IpcChannels.ShellDeleteCustomFont,
    async (_e, fileName: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const safe = sanitizeFontFileName(fileName)
        if (!safe) return { ok: false, error: 'invalid font file name' }
        const file = join(fontsDir(), safe)
        if (existsSync(file)) await unlink(file)
        return { ok: true }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    }
  )
}
