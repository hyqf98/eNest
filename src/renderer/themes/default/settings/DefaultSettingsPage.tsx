// 以页级状态维持设置页签与草稿；低频分区按需加载，首屏落地后才交回主窗层级。
import { lazy, Suspense, useDeferredValue, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { THEME_SETTINGS_TAB, useShellStore } from '@renderer/stores/shellStore'
import type { ReadHomeFrame } from '@renderer/features/shell/homeTransitionFrame'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAppearanceStore } from '@renderer/hooks/useAppearance'
import { SettingsPanelTransition } from './SettingsPanelTransition'
import { useSettingsEntryMotion } from './settingsMotion'
import { SettingsTabs } from './SettingsTabs'
import { GeneralSettingsSection } from './GeneralSettingsSection'
import { PluginSettingsSection } from './PluginSettingsSection'
import { useGeneralSettings } from './useGeneralSettings'
import { usePluginSettings } from './usePluginSettings'
import { useSettingsUpdates } from './useSettingsUpdates'
import { PluginIcon } from '@renderer/components/PluginIcon'
import { SettingsIcon, UserIcon, PaletteIcon, KeyboardIcon, TerminalIcon, PlugIcon, ActivityIcon, PencilIcon } from '@renderer/components/icons'
import { TooltipProvider } from '@renderer/components/ui/Tooltip'
import './pluginSettings.css'
import './settings.css'

const ProfileSection = lazy(() => import('./ProfileSection').then(module => ({ default: module.ProfileSection })))
const AppearanceSettingsSection = lazy(() => import('./AppearanceSettingsSection').then(module => ({ default: module.AppearanceSettingsSection })))
const DevConsoleSection = lazy(() => import('./DevConsoleSection').then(module => ({ default: module.DevConsoleSection })))
const PluginManagementSection = lazy(() => import('./PluginManagementSection').then(module => ({ default: module.PluginManagementSection })))
const McpServiceSection = lazy(() => import('./McpServiceSection').then(module => ({ default: module.McpServiceSection })))
const QuickSettingsSection = lazy(() => import('./QuickSettingsSection').then(module => ({ default: module.QuickSettingsSection })))
const PerformanceSection = lazy(() => import('@renderer/themes/default/settings/performance/PerformanceSection').then(module => ({ default: module.PerformanceSection })))
const DefaultAppsSection = lazy(() => import('@renderer/themes/default/settings/open-with/DefaultAppsSection').then(module => ({ default: module.DefaultAppsSection })))
const TraySettingsSection = lazy(() => import('./TraySettingsSection').then(module => ({ default: module.TraySettingsSection })))

const systemTabs = [
  { id: 'general', label: 'settings.tabs.general', Icon: SettingsIcon },
  { id: 'profile', label: 'settings.tabs.profile', Icon: UserIcon },
  { id: 'appearance', label: 'settings.tabs.appearance', Icon: PaletteIcon },
  { id: 'quick', label: 'settings.tabs.quick', Icon: KeyboardIcon },
  { id: 'performance', label: 'settings.tabs.performance', Icon: ActivityIcon },
  { id: 'dev', label: 'settings.tabs.dev', Icon: TerminalIcon },
  { id: 'plugin-data', label: 'settings.tabs.pluginData', Icon: PlugIcon },
] as const

export function DefaultSettingsPage({ themePage, onPainted, readHomeFrame }: {
  themePage?: ReactNode; onPainted?: () => Promise<void>; readHomeFrame?: ReadHomeFrame
}) {
  const selectedTab = useShellStore((s) => s.settingsTab)
  const themeName = useAppearanceStore(state => themePage ? state.appearance.theme.name : null)
  const settingsTab = selectedTab === THEME_SETTINGS_TAB && !themePage ? 'general' : selectedTab
  const showTheme = settingsTab === THEME_SETTINGS_TAB
  const setSettingsTab = useShellStore((s) => s.setSettingsTab)
  const plugins = useShellStore((s) => s.plugins)
  const transition = useAppearanceStore(state => state.appearance.layout.settingsTransition ?? 'none')
  const { t, locale } = useI18n()
  const installed = useMemo(() => plugins.filter(plugin => plugin.installed), [plugins])
  const panelTab = useDeferredValue(showTheme ? 'general' : settingsTab)
  const panelPending = !showTheme && panelTab !== settingsTab
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const pageRef = useSettingsEntryMotion(showTheme || panel !== null, transition, onPainted, readHomeFrame)
  useLayoutEffect(() => {
    if (panel) panel.inert = panelPending
  }, [panel, panelPending])

  useLayoutEffect(() => {
    if (pageRef.current) pageRef.current.scrollTop = 0
  }, [panelTab, showTheme, pageRef])

  const general = useGeneralSettings(!showTheme)
  const { pluginSections, pluginSettings, handlePluginSetting } = usePluginSettings()
  const updates = useSettingsUpdates()

  /**
   * Only plugins that actually contribute settings get a tab: a manifest
   * `contributes.settings` declaration or a runtime `settings.register` section.
   * Installed-but-silent plugins no longer add an empty settings entry.
   */
  const pluginsWithSettings = useMemo(() => new Set(pluginSections.map(section => section.pluginId)), [pluginSections])
  const settingsPlugins = useMemo(
    () => installed.filter(plugin => (plugin.contributes?.settings?.length ?? 0) > 0 || pluginsWithSettings.has(plugin.id)),
    [installed, pluginsWithSettings],
  )

  /** Drop the tab when the plugin is uninstalled or stops contributing settings. */
  useEffect(() => {
    if (
      settingsTab.startsWith('p:') &&
      !settingsPlugins.some((p) => `p:${p.id}` === settingsTab)
    ) {
      setSettingsTab('general')
    }
  }, [settingsTab, settingsPlugins, setSettingsTab])

  const allTabs = useMemo(() => [
    ...(themeName ? [{ id: THEME_SETTINGS_TAB, label: themeName, icon: <PencilIcon size={14} strokeWidth={1.7} /> }] : []),
    ...systemTabs.map(({ id, label, Icon }) => ({ id, label: t(label), icon: <Icon size={14} strokeWidth={1.7} /> })),
    ...settingsPlugins.map((p) => ({
      id: `p:${p.id}`,
      label: p.name,
      icon: <PluginIcon className="settings-tab-plugin-icon" slot="tab" size={16} src={p.icon ?? undefined} glyph={p.glyph} style={{ background: p.color }} />,
    })),
  ], [themeName, settingsPlugins, t, locale])
  const renderPanel = (tab: string) => {
    switch (tab) {
      case 'general': return <>
        <GeneralSettingsSection settings={general} updates={updates} />
        <Suspense fallback={<div className="pk-loading-state" role="status">{t('common.loading')}</div>}>
          <DefaultAppsSection /><McpServiceSection /><TraySettingsSection />
        </Suspense>
      </>
      {/* 插件内存监控、插件占用和性能采集合并在 PerformanceSection 的一张卡里，通用 tab 不再保留副本。 */}
      case 'performance': return <PerformanceSection />
      case 'profile': return <ProfileSection />
      case 'appearance': return <AppearanceSettingsSection />
      case 'quick': return <QuickSettingsSection />
      case 'dev': return <DevConsoleSection />
      case 'plugin-data': return <PluginManagementSection />
      default: {
        const plugin = settingsPlugins.find(item => `p:${item.id}` === tab)
        return plugin ? <PluginSettingsSection pluginId={plugin.id} title={plugin.name}
          sections={pluginSections.filter(section => section.pluginId === plugin.id)}
          values={pluginSettings[plugin.id] ?? {}} onCommit={handlePluginSetting} /> : null
      }
    }
  }

  return (
    // 一组提示共用一个 Provider：相邻图标按钮之间能跳过首次延迟，不必各自包一层。
    <TooltipProvider>
      <section ref={pageRef} className="page page-settings" data-has-theme-page={themeName ? '' : undefined}
        data-show-theme-page={showTheme ? '' : undefined} data-scrollbar="auto-hide" data-scroll-edge>
        <div className="settings-shell">
          {/* 页头只有标签栏：分区名由下方各卡片的标题给出，不再单独放一个「设置」大标题。 */}
          <SettingsTabs
            tabs={allTabs}
            active={settingsTab}
            moreLabel={t('settings.tabs.more')}
            collapseLabel={t('settings.tabs.collapse')}
            onChange={setSettingsTab}
          />

          {!showTheme && <Suspense fallback={<div className="settings-section-loading pk-loading-state" role="status">{t('common.loading')}</div>}>
            <div ref={setPanel} aria-busy={panelPending}>
              <SettingsPanelTransition tab={panelTab} tabs={allTabs} preset={transition} renderPanel={renderPanel} />
            </div>
          </Suspense>}
        </div>
        {showTheme && themePage}
      </section>
    </TooltipProvider>
  )
}
