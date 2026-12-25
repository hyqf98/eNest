// 呈现通用设置分区，并在同一页级状态上提交路径、关闭方式、通知、代理与更新意图。
import { useState } from 'react'
import { useI18n } from '@renderer/hooks/useI18n'
import { Select } from '@renderer/components/ui/Select'
import { Switch } from '@renderer/components/ui/Switch'
import { Segmented } from '@renderer/components/ui/Segmented'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CircleProgressButton } from '@renderer/components/ui/CircleProgressButton'
import { ArrowRightIcon, DownloadIcon, FolderOpenIcon, FolderPlusIcon, PlayIcon, PlugIcon, RefreshCwIcon, RotateCwIcon, XIcon } from '@renderer/components/icons'
import { LOG_RETENTION_DAYS_OPTIONS } from '@shared/types/logging'
import type { DropletDemoScene } from '@shared/types/droplet'
import { Input } from '@renderer/components/ui/Input'
import { ReleaseNotes } from '@renderer/features/modal/ReleaseNotes'
import { GpuRenderingSetting } from '@renderer/features/settings/GpuRenderingSetting'
import { shellApi } from '@renderer/services/shellApi'
import { toastStore } from '@renderer/features/notification/useToast'
import { availableUpdateVersion } from '@shared/shell/updateAvailability'
import { LanguageSelect } from './LanguageSelect'
import { FileSearchSettings } from './FileSearchSettings'
import { Card, Field } from './SettingsFields'
import type { NotifyPosition, useGeneralSettings } from './useGeneralSettings'
import type { useSettingsUpdates } from './useSettingsUpdates'

/** 水滴屏的演示场景，按设置页下拉里的先后排列；内容写在宿主的服务层。 */
const DROPLET_DEMO_SCENES: readonly DropletDemoScene[] = ['message', 'levels', 'activity', 'mixed', 'long', 'queue']
const DROPLET_DEMO_LABELS: Record<DropletDemoScene, string> = {
  message: 'settings.general.dropletDemoMessage',
  levels: 'settings.general.dropletDemoLevels',
  activity: 'settings.general.dropletDemoActivity',
  mixed: 'settings.general.dropletDemoMixed',
  long: 'settings.general.dropletDemoLong',
  queue: 'settings.general.dropletDemoQueue'
}

export function GeneralSettingsSection({ settings, updates }: {
  settings: ReturnType<typeof useGeneralSettings>
  updates: ReturnType<typeof useSettingsUpdates>
}) {
  const { t, locale } = useI18n()
  /** 设置页里选中的演示场景；只是界面选择，不写入设置。 */
  const [dropletDemoScene, setDropletDemoScene] = useState<DropletDemoScene>('message')
  const [preparingDemo, setPreparingDemo] = useState(false)
  const playDemo = async () => {
    setPreparingDemo(true)
    try {
      if (await shellApi.runDropletDemo(dropletDemoScene)) return
    } catch { /* 页面载入失败与通信出错均可重新播放。 */ }
    finally { setPreparingDemo(false) }
    toastStore.getState().push(t('settings.general.dropletDemoFailed'))
  }
  const {
    launchAtLogin, launchAtLoginSupported, launchAtLoginError, dataRoot, canChangeDataRoot, closeBehavior, notifyPosition, dropletEnabled, loadingGeneral,
    proxyType, proxyHost, proxyPort, testingProxy, setProxyHost, setProxyPort,
    pendingRoot, migrating, pickNewDataRoot, cancelMigrate, handleMigrate,
    handleLocale, handleLaunchAtLogin, handleCloseBehavior, handleNotifyPosition, handleDropletEnabled, logRetentionDays, handleLogRetention,
    handleProxyType, handleProxyFieldBlur, handleTestProxy, handleOpenDataRoot
  } = settings
  const { updateState, checkingUpdate, handleCheckUpdate, handleDownloadUpdate, handleInstallUpdate } = updates
  const version = availableUpdateVersion(updateState)
  const checking = checkingUpdate || updateState?.status === 'checking'
  return (
    <Card title={t('settings.general.title')}>
      <GpuRenderingSetting />
      <Field label={t('settings.general.language')}>
        <LanguageSelect value={locale} onChange={handleLocale} />
      </Field>
      <FileSearchSettings />
      <Field
        label={t('settings.general.launchAtLogin')}
        desc={launchAtLoginError ? t('settings.general.launchAtLoginErrorDesc', { error: launchAtLoginError }) : t('settings.general.launchAtLoginDesc')}
      >
        <Switch
          checked={launchAtLogin}
          disabled={!launchAtLoginSupported}
          onCheckedChange={handleLaunchAtLogin}
          aria-label={t('settings.general.launchAtLogin')}
        />
      </Field>
      {/* 未迁移时路径与两个图标按钮合成一个控件，图标落在路径框尾部；
          待迁移时改用上下排列，把目标目录和「迁移」一起露出来。 */}
      <Field
        className="field-wide"
        label={t('settings.general.dataRoot')}
        desc={pendingRoot ? t('settings.general.migratePending') : t('settings.general.dataRootDesc')}
      >
        <div className="data-root-control">
          {pendingRoot ? (
            <>
              <code className="path-text" title={dataRoot}>
                {loadingGeneral ? t('common.loading') : dataRoot || '—'}
              </code>
              <code className="path-text data-root-target" title={pendingRoot}>
                <span aria-hidden="true">→</span> {pendingRoot}
              </code>
              <div className="path-actions">
                <IconButton label={t('settings.general.cancelChange')} icon={<XIcon />} onClick={cancelMigrate} disabled={migrating} />
                <IconButton label={migrating ? t('settings.general.migrating') : t('settings.general.migrateAction')} icon={<ArrowRightIcon />} disabled={migrating} aria-busy={migrating} onClick={handleMigrate} />
              </div>
            </>
          ) : (
            <div className="settings-combo">
              <code className="settings-combo-text" title={dataRoot}>
                {loadingGeneral ? t('common.loading') : dataRoot || '—'}
              </code>
              <IconButton label={t('settings.general.openFolder')} icon={<FolderOpenIcon />} onClick={handleOpenDataRoot} disabled={!dataRoot} />
              <IconButton label={t('settings.general.changeFolder')} icon={<FolderPlusIcon />} onClick={() => void pickNewDataRoot()} disabled={loadingGeneral || !dataRoot || !canChangeDataRoot} />
            </div>
          )}
        </div>
      </Field>
      <Field label={t('settings.general.closeBehavior')}>
        <Select
          ariaLabel={t('settings.general.closeBehavior')}
          value={closeBehavior}
          onChange={handleCloseBehavior}
          minWidth={160}
          options={[
            { value: 'minimize-tray', label: t('settings.general.minimizeToTray') },
            { value: 'quit', label: t('settings.general.quitApp') },
          ]}
        />
      </Field>
      <Field label={t('settings.general.notifyPosition')} desc={t('settings.general.notifyPositionDesc')}>
        <Segmented
          className="notify-pos-seg"
          ariaLabel={t('settings.general.notifyPosition')}
          value={notifyPosition}
          onChange={handleNotifyPosition}
          options={[
            {
              value: 'center' as NotifyPosition,
              label: <>
                <span className="notify-pos-icon center-icon" aria-hidden="true"><i /><i /></span>
                {t('settings.general.notifyPositionCenter')}
              </>
            },
            {
              value: 'bottom-right' as NotifyPosition,
              label: <>
                <span className="notify-pos-icon corner-icon" aria-hidden="true"><i /><i /><i /></span>
                {t('settings.general.notifyPositionCorner')}
              </>
            }
          ]}
          />
        </Field>
      {/* 水滴屏：开关打开后，下面才展开它的子设置（选一种效果并播放）。关着时整块不渲染，不占位置。 */}
      <div className="field-group">
        <Field label={t('settings.general.droplet')} desc={t('settings.general.dropletDesc')}>
          <Switch
            checked={dropletEnabled}
            disabled={loadingGeneral || settings.savingDroplet}
            onCheckedChange={handleDropletEnabled}
            aria-label={t('settings.general.droplet')}
          />
        </Field>
        {dropletEnabled && (
          <div className="field-subsettings">
            <div className="field-subsettings-label">{t('settings.general.dropletDemo')}</div>
            <div className="settings-combo">
              <Select
                value={dropletDemoScene}
                onChange={setDropletDemoScene}
                ariaLabel={t('settings.general.dropletDemoAria')}
                fitOptions
                options={DROPLET_DEMO_SCENES.map(scene => ({ value: scene, label: t(DROPLET_DEMO_LABELS[scene]) }))}
              />
              <Button size="sm" disabled={preparingDemo || settings.savingDroplet} onClick={playDemo}>
                <PlayIcon />{t('settings.general.dropletDemoPlay')}
              </Button>
            </div>
          </div>
        )}
      </div>
      <Field label={t('settings.general.logRetention')} desc={t('settings.general.logRetentionDesc')}>
        <Select
          ariaLabel={t('settings.general.logRetention')}
          value={String(logRetentionDays)}
          minWidth={96}
          disabled={loadingGeneral}
          onChange={value => handleLogRetention(Number(value))}
          options={LOG_RETENTION_DAYS_OPTIONS.map(days => ({ value: String(days), label: t('settings.general.logRetentionDays', { count: String(days) }) }))}
        />
      </Field>
      {/* 代理：类型、地址与测试按钮合成一个控件。容器画唯一边框，
          下拉与地址之间用细线分段，测试图标落在尾部；不折行。 */}
      <Field className="field-wide" label={t('settings.general.proxy')}>
        <div className="settings-combo">
          <Select
            value={proxyType}
            onChange={handleProxyType}
            ariaLabel={t('settings.general.proxyType')}
            // 触发器不窄于最长的选项（「全局代理」）：切换选项时不再忽宽忽窄，
            // 弹层也不会因为触发器太窄而被最小宽度撑到测试按钮下面、伸出整个控件。
            fitOptions
            options={[
              { value: 'system', label: t('settings.general.proxySystem') },
              { value: 'none', label: t('settings.general.proxyNone') },
              { value: 'http', label: t('settings.general.proxyHttp') },
            ]}
          />
          {proxyType === 'http' ? (
            <>
              <Input
                className="proxy-host"
                value={proxyHost}
                placeholder={t('settings.general.proxyHostPlaceholder')}
                aria-label={t('settings.general.proxyHost')}
                onChange={(e) => setProxyHost(e.target.value)}
                onBlur={handleProxyFieldBlur}
              />
              <span className="settings-combo-sep" aria-hidden="true">:</span>
              <Input
                className="proxy-port settings-combo-narrow"
                value={proxyPort}
                placeholder={t('settings.general.proxyPortPlaceholder')}
                aria-label={t('settings.general.proxyPort')}
                inputMode="numeric"
                onChange={(e) => setProxyPort(e.target.value.replace(/[^\d]/g, ''))}
                onBlur={handleProxyFieldBlur}
              />
            </>
          ) : null}
          <IconButton label={testingProxy ? t('settings.general.proxyTesting') : t('settings.general.proxyTest')} icon={<PlugIcon />}
            onClick={handleTestProxy} disabled={testingProxy || proxyType === 'none'} aria-busy={testingProxy || undefined} />
        </div>
      </Field>
      <Field
        label={t('settings.general.updates')}
        desc={
          updateState?.status === 'downloading'
            ? t('settings.general.updateDownloading', {
                progress: String(updateState.progress ?? 0)
              })
            : updateState?.status === 'downloaded'
              ? t('settings.general.updateReadyDesc', {
                  version: updateState.latestVersion ?? ''
                })
              : updateState?.status === 'available'
                ? t('settings.general.updateAvailableDesc', {
                    version: updateState.latestVersion ?? ''
                  })
                : t('settings.general.currentVersion', { version: updateState?.currentVersion ?? '—' })
        }
      >
        <div className="settings-combo settings-combo-actions">
          {/* 一个按钮走完整个流程：检查 → 下载（环形进度）→ 重启。不再弹框。
              未发现新版本时只保留手动检查；有更新后才换成下载，避免误点。 */}
          {updateState?.status === 'downloading' ? (
            <CircleProgressButton label={t('settings.general.updateDownloading', { progress: String(updateState.progress ?? 0) })}
              progress={updateState.progress ?? 0} />
          ) : updateState?.status === 'downloaded' ? (
            <CircleProgressButton label={t('settings.general.installUpdate')} progress={100}
              doneIcon={<RefreshCwIcon />} onClick={handleInstallUpdate} />
          ) : version ? (
            <IconButton label={t('settings.general.updateToVersion', { version })} icon={<DownloadIcon />} onClick={handleDownloadUpdate} />
          ) : (
            <IconButton label={checking ? t('settings.general.checkingUpdate') : t('settings.general.checkUpdate')} icon={<RotateCwIcon />}
              onClick={handleCheckUpdate} disabled={checking} aria-busy={checking || undefined} />
          )}
        </div>
      </Field>
      {version && <div key={version} className="settings-release-notes">
        <div className="settings-release-notes-heading">
          <h3 id="settings-release-notes-title">{t('update.dialog.notesTitle')}</h3>
          <span>v{version}</span>
        </div>
        <div className="settings-release-notes-body" role="region" aria-labelledby="settings-release-notes-title" tabIndex={0}>
          <ReleaseNotes source={updateState?.releaseNotes} fallback={<p className="desc">{t('update.dialog.notesEmpty')}</p>} />
        </div>
      </div>}
    </Card>
  )
}
