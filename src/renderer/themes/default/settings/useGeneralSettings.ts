// 通用设置状态保留在页级以跨标签复用；写入前归一表单和平台默认值。
import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '@renderer/hooks/useI18n'
import type { Locale } from '@renderer/i18n'
import { shellApi } from '@renderer/services/shellApi'
import { toastStore } from '@renderer/features/notification/useToast'
import { confirmAction } from '@renderer/features/modal/confirmAction'
import { formatBytes } from '@shared/format/bytes'
import type { ProxyConfig, ProxyType } from '@shared/types/proxy'
import { DEFAULT_LOGGING_SETTINGS, normalizeLoggingSettings, type LoggingSettings } from '@shared/types/logging'

type CloseBehavior = 'minimize-tray' | 'quit'
export type NotifyPosition = 'center' | 'bottom-right'

/** 未设置或无效的关闭行为回落到托盘。 */
function normalizeCloseBehavior(v: unknown): CloseBehavior {
  return v === 'quit' ? 'quit' : 'minimize-tray'
}

/** 消息通知位置归一：仅认 center，其余（含缺省）归 bottom-right */
function normalizeNotifyPosition(v: unknown): NotifyPosition {
  return v === 'bottom-right' ? 'bottom-right' : 'center'
}

/** 从宿主设置快照读取通用设置。 */
function pickGeneral(settings: Awaited<ReturnType<typeof shellApi.getSettings>>) {
  const g = settings.general ?? {}
  return {
    locale: (g.locale as Locale | undefined) ?? undefined,
    dataRoot: g.dataRoot,
    closeBehavior: normalizeCloseBehavior(g.closeBehavior),
    notifyPosition: normalizeNotifyPosition(g.notifyPosition),
    dropletEnabled: g.dropletEnabled === true,
    proxy: (g.proxy as ProxyConfig | undefined) ?? undefined,
  }
}

/** 校验并归一化表单为可写入的 ProxyConfig；不完整返回 null */
function normalizeProxyForm(
  type: ProxyType,
  host: string,
  port: string,
): ProxyConfig | null {
  if (type === 'system' || type === 'none') return { type }
  const h = host.trim()
  const p = Number(port)
  if (!h || !Number.isInteger(p) || p < 1 || p > 65535) return null
  return { type, host: h, port: p }
}

/** Kept at page scope so tab switches retain drafts and the original loading lifetime. */
export function useGeneralSettings(active = true) {
  const { t, locale, setLocale } = useI18n()
  const [launchAtLoginSupported, setLaunchAtLoginSupported] = useState(false)
  const [launchAtLogin, setLaunchAtLogin] = useState(false)
  const [launchAtLoginError, setLaunchAtLoginError] = useState<string | null>(null)
  const [dataRoot, setDataRoot] = useState('')
  const [canChangeDataRoot, setCanChangeDataRoot] = useState(false)
  const [closeBehavior, setCloseBehavior] = useState<CloseBehavior>('minimize-tray')
  const [notifyPosition, setNotifyPosition] = useState<NotifyPosition>('center')
  const [dropletEnabled, setDropletEnabled] = useState(false)
  const [savingDroplet, setSavingDroplet] = useState(false)
  const [logRetentionDays, setLogRetentionDays] = useState(DEFAULT_LOGGING_SETTINGS.retentionDays)
  /** 显示行数的当前值；只用于提交时补齐 logging，不在通用页单独渲染。 */
  const logVisibleLinesRef = useRef<number>(DEFAULT_LOGGING_SETTINGS.visibleLines)
  const [loadingGeneral, setLoadingGeneral] = useState(true)
  const [proxyType, setProxyType] = useState<ProxyType>('system')
  const [proxyHost, setProxyHost] = useState('')
  const [proxyPort, setProxyPort] = useState('')
  const [testingProxy, setTestingProxy] = useState(false)

  /** 从隔离主题切回宿主时重新读取，避免覆盖用户刚在主题页修改的通用选项。 */
  useEffect(() => {
    if (!active) return
    let cancelled = false
    void (async () => {
      setLoadingGeneral(true)
      try {
        const settings = await shellApi.getSettings('general')
        if (cancelled) return
        const general = pickGeneral(settings)
        setCloseBehavior(general.closeBehavior)
        setNotifyPosition(general.notifyPosition)
        setDropletEnabled(general.dropletEnabled)
        const logging = normalizeLoggingSettings(settings.general?.logging as Partial<LoggingSettings> | undefined)
        setLogRetentionDays(logging.retentionDays)
        // 记下显示行数，改保留天数时原样带上：logging 整体替换，漏了会被重置成默认。
        logVisibleLinesRef.current = logging.visibleLines
        // 代理：优先专用 getProxy，回落 settings.general.proxy
        try {
          const proxy = shellApi.getProxy
            ? await shellApi.getProxy()
            : general.proxy ?? { type: 'system' as const }
          if (!cancelled && proxy) {
            setProxyType(proxy.type ?? 'system')
            setProxyHost(proxy.host ?? '')
            setProxyPort(proxy.port != null ? String(proxy.port) : '')
          }
        } catch {
          /* 保持默认直连 */
        }
        // 开机自启：以系统实际注册状态为准（主进程读取时会顺带把偏好同步成系统事实）。
        // dev 未打包 / Linux 无 autostart 目录 → supported=false，开关禁用只读。
        if (shellApi.getLoginItem) {
          try {
            const state = await shellApi.getLoginItem()
            if (!cancelled) {
              setLaunchAtLoginSupported(state.supported)
              setLaunchAtLogin(state.enabled)
            }
          } catch {
            /* 保持默认关闭，开关可用性由支持态决定 */
          }
        }
        if (shellApi.getPaths) {
          const paths = await shellApi.getPaths()
          if (!cancelled) {
            setDataRoot(paths.root)
            setCanChangeDataRoot(paths.canChangeDataRoot)
          }
        } else {
          setDataRoot(general.dataRoot ?? '')
        }
      } catch {
        /* 保持本地默认 */
      } finally {
        if (!cancelled) setLoadingGeneral(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [active])

  const handleLocale = useCallback(
    (next: Locale) => {
      void setLocale(next)
      toastStore.getState().push(t('toasts.localeChanged'))
    },
    [setLocale, t],
  )

  /**
   * 开机自启切换：乐观更新 → 注册 → 以系统验证结果回滚。
   * 失败（如 macOS 未签名静默失败）不落偏好，开关回到真实状态并提示。
   */
  const handleLaunchAtLogin = useCallback(() => {
    const next = !launchAtLogin
    setLaunchAtLogin(next)
    setLaunchAtLoginError(null)
    void (async () => {
      try {
        if (!shellApi.setLoginItem) throw new Error('native api unavailable')
        const result = await shellApi.setLoginItem(next)
        setLaunchAtLogin(result.enabled)
        if (!result.ok) {
          setLaunchAtLoginError(result.error ?? 'unknown')
          toastStore.getState().push(t('settings.general.launchAtLoginFailed'))
        } else {
          toastStore.getState().push(next ? t('settings.general.launchAtLoginOn') : t('settings.general.launchAtLoginOff'))
        }
      } catch (error) {
        setLaunchAtLogin(!next)
        setLaunchAtLoginError(error instanceof Error ? error.message : String(error))
        toastStore.getState().push(t('settings.general.launchAtLoginFailed'))
      }
    })()
  }, [launchAtLogin, t])

  const handleCloseBehavior = useCallback(
    (value: CloseBehavior) => {
      const previous = closeBehavior
      setCloseBehavior(value)
      // 契约路径：settings.general.closeBehavior（主进程 SettingsStore 只持久化 general）
      // 写失败要回滚：否则界面停在新选项上，用户以为已经生效，
      // 实际下次启动还是旧行为（这个开关决定点关闭到底退不退出，不能显示错的）。
      void shellApi.setSettings({
        general: { closeBehavior: value },
      }).catch(() => {
        setCloseBehavior(previous)
        toastStore.getState().push(t('settings.general.closeBehaviorFailed'))
      })
    },
    [closeBehavior, t],
  )

  /** 开关提交成功后才允许播放，防止预览抢在宿主保存设置前到达。 */
  const handleDropletEnabled = useCallback(
    async (value: boolean) => {
      if (savingDroplet) return
      setSavingDroplet(true)
      try {
        await shellApi.setSettings({ general: { dropletEnabled: value } })
        setDropletEnabled(value)
      } catch {
        toastStore.getState().push(t('settings.general.dropletSaveFailed'))
      } finally { setSavingDroplet(false) }
    },
    [savingDroplet, t],
  )

  /** 消息通知位置：UI 乐观更新，主进程显示通知时实时读取，新消息即时生效 */
  const handleNotifyPosition = useCallback(
    (value: NotifyPosition) => {
      setNotifyPosition(value)
      void shellApi.setSettings({
        general: { notifyPosition: value },
      })
    },
    [],
  )

  /** 日志保留天数：UI 乐观更新；主进程写入后立即按新值清理过期日志。失败则回滚显示。 */
  const handleLogRetention = useCallback(
    (days: number) => {
      const previous = logRetentionDays
      setLogRetentionDays(days)
      // logging 是整体替换：带上当前显示行数，避免改保留天数时把它重置成默认。
      const logging = normalizeLoggingSettings({ retentionDays: days, visibleLines: logVisibleLinesRef.current })
      void shellApi.setSettings({ general: { logging } }).catch(() => setLogRetentionDays(previous))
    },
    [logRetentionDays],
  )

  /** 持久化 + 即时 setProxy；表单不完整时仅提示不落盘 */
  const persistProxy = useCallback(
    (config: ProxyConfig | null, silentIncomplete = false) => {
      if (!config) {
        if (!silentIncomplete) toastStore.getState().push(t('settings.general.proxyInvalid'))
        return
      }
      void (async () => {
        try {
          if (shellApi.setProxy) {
            await shellApi.setProxy(config)
          } else {
            await shellApi.setSettings({ general: { proxy: config } })
          }
          toastStore.getState().push(
            config.type === 'none'
              ? t('settings.general.proxyCleared')
              : config.type === 'system' ? t('settings.general.proxySystemApplied') : t('settings.general.proxyApplied')
          )
        } catch {
          toastStore.getState().push(t('settings.general.proxyInvalid'))
        }
      })()
    },
    [t],
  )

  const handleProxyType = useCallback(
    (value: ProxyType) => {
      setProxyType(value)
      if (value === 'system' || value === 'none') {
        persistProxy({ type: value })
        return
      }
      // 切到有配置的类型时，若表单已完整则立刻保存；否则等 blur 补齐
      persistProxy(normalizeProxyForm(value, proxyHost, proxyPort), true)
    },
    [persistProxy, proxyHost, proxyPort],
  )

  const handleProxyFieldBlur = useCallback(() => {
    if (proxyType === 'system' || proxyType === 'none') return
    persistProxy(normalizeProxyForm(proxyType, proxyHost, proxyPort))
  }, [persistProxy, proxyHost, proxyPort, proxyType])

  const handleTestProxy = useCallback(() => {
    if (!shellApi.testProxy) return
    const config = normalizeProxyForm(proxyType, proxyHost, proxyPort)
    if (!config) {
      toastStore.getState().push(t('settings.general.proxyInvalid'))
      return
    }
    setTestingProxy(true)
    void (async () => {
      try {
        const result = await shellApi.testProxy!(config)
        if (result.ok) {
          if (config.type === 'system') {
            toastStore.getState().push(t('settings.general.proxyTestOkSystem'))
          } else if (config.type === 'none') {
            toastStore.getState().push(t('settings.general.proxyTestOkDirect'))
          } else {
            toastStore.getState().push(
              t('settings.general.proxyTestOk', { ms: String(result.latencyMs ?? 0) })
            )
          }
        } else {
          toastStore.getState().push(
            t('settings.general.proxyTestFail', { error: result.error ?? 'unknown' })
          )
        }
      } catch (err) {
        toastStore.getState().push(
          t('settings.general.proxyTestFail', { error: (err as Error).message })
        )
      } finally {
        setTestingProxy(false)
      }
    })()
  }, [proxyHost, proxyPort, proxyType, t])

  /** 优先 openPath；不可用则复制到剪贴板 */
  const handleOpenDataRoot = useCallback(() => {
    if (!dataRoot) return
    void (async () => {
      if (shellApi.openPath) {
        try {
          await shellApi.openPath(dataRoot)
          return
        } catch {
          /* fallthrough 复制 */
        }
      }
      try {
        await navigator.clipboard.writeText(dataRoot)
        toastStore.getState().push(t('toasts.pathCopied'))
      } catch {
        toastStore.getState().push(t('toasts.pathCopied'))
      }
    })()
  }, [dataRoot, t])

  // —— 数据目录迁移 ——
  // 选好新目录后只进入「待迁移态」（本地状态，不写设置）；点「迁移数据」才真正搬数据并切根。
  const [pendingRoot, setPendingRoot] = useState<string | null>(null)
  const [migrating, setMigrating] = useState(false)

  const pickNewDataRoot = useCallback(async () => {
    if (!canChangeDataRoot || !shellApi.pickDirectory) return
    try {
      const picked = await shellApi.pickDirectory()
      if (picked) setPendingRoot(picked)
    } catch (error) {
      toastStore.getState().push(error instanceof Error ? error.message : String(error))
    }
  }, [canChangeDataRoot])

  const cancelMigrate = useCallback(() => setPendingRoot(null), [])

  const handleMigrate = useCallback(() => {
    const migrate = shellApi.migrateDataRoot
    if (!canChangeDataRoot || !pendingRoot || !migrate || migrating) return
    void (async () => {
      // 预估量只用于确认文案；它覆盖插件数据，不含日志与字体，实际以迁移结果为准
      let estimate = 0
      try { estimate = (await shellApi.getPluginDataUsage?.())?.plugins.reduce((sum, item) => sum + item.total, 0) ?? 0 } catch { /* 预估失败不阻断 */ }
      const ok = await confirmAction({
        title: t('settings.general.migrateConfirm'),
        message: t('settings.general.migrateConfirmMessage', {
          size: formatBytes(estimate, locale),
          path: pendingRoot,
        }),
        confirmLabel: t('settings.general.migrateAction'),
      })
      if (!ok) return
      setMigrating(true)
      try {
        const result = await migrate(pendingRoot)
        if (result.ok) {
          setPendingRoot(null)
          // 换根后 settings-changed(dataRoot) 会把 dataRoot 更新成新路径
          toastStore.getState().push(t('settings.general.migrateDone'))
        } else {
          toastStore.getState().push(t('settings.general.migrateFailed', { error: result.error ?? '' }))
        }
      } catch (error) {
        toastStore.getState().push(t('settings.general.migrateFailed', { error: error instanceof Error ? error.message : String(error) }))
      } finally {
        setMigrating(false)
      }
    })()
  }, [canChangeDataRoot, pendingRoot, migrating, t, locale])

  return {
    launchAtLogin, launchAtLoginSupported, launchAtLoginError, dataRoot, canChangeDataRoot, closeBehavior, notifyPosition, dropletEnabled, loadingGeneral,
    logRetentionDays, handleLogRetention, savingDroplet,
    proxyType, proxyHost, proxyPort, testingProxy, setProxyHost, setProxyPort,
    pendingRoot, migrating, pickNewDataRoot, cancelMigrate, handleMigrate,
    handleLocale, handleLaunchAtLogin, handleCloseBehavior, handleNotifyPosition, handleDropletEnabled,
    handleProxyType, handleProxyFieldBlur, handleTestProxy, handleOpenDataRoot
  }
}
