// 展示文件名检索的开关、工作状态和重建操作；实际索引范围和启用状态由宿主负责。
import { useEffect, useRef, useState } from 'react'
import type { FileSearchPreferenceRequest, FileSearchPreferences } from '@shared/types/fileSearch'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CheckIcon, PauseIcon, PlayIcon, Trash2Icon, UnplugIcon } from '@renderer/components/icons'
import { FolderPlusIcon, XIcon } from '@renderer/components/icons'
import { Switch } from '@renderer/components/ui/Switch'
import { Input } from '@renderer/components/ui/Input'
import { IS_WINDOWS } from '@shared/platform'
import { useI18n } from '@renderer/hooks/useI18n'
import { shellApi } from '@renderer/services/shellApi'
import { Field } from './SettingsFields'
import '@renderer/themes/default/file-search/fileSearch.css'

export function FileSearchSettings() {
  const english = useI18n().locale === 'en-US', label = english ? 'File search' : '文件检索'
  const [preferences, setPreferences] = useState<FileSearchPreferences>(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [port, setPort] = useState('')
  const validPort = /^\d{1,5}$/u.test(port) && Number(port) >= 1 && Number(port) <= 65535
  useEffect(() => { setPort(preferences?.everythingPort?.toString() ?? '') }, [preferences?.everythingPort])
  const revision = useRef(0)
  useEffect(() => {
    const read = () => {
      const token = ++revision.current
      void shellApi.fileSearchPreferences?.({ operation: 'read' }).then(value => { if (token === revision.current) { setPreferences(value); setError('') } })
        .catch(() => { if (token === revision.current) { setPreferences(undefined); setError(english ? 'File search settings are unavailable.' : '暂时无法读取文件检索设置。') } })
    }
    read(); const off = shellApi.onEvent?.(event => { if (event.type === 'settings-changed' && event.generalKeys.some(key => key === 'fileSearch' || key === 'dataRoot')) read() })
    return () => { revision.current++; off?.() }
  }, [english])
  const update = async (request: FileSearchPreferenceRequest) => {
    if (busy || !shellApi.fileSearchPreferences) return
    setBusy(true); setError('')
    try { setPreferences(await shellApi.fileSearchPreferences(request)) }
    catch { setError(english ? 'Could not save. Select a specific folder, not your home or an entire disk.' : '未能保存设置；请选择具体的文件夹，不能选择整个用户目录或磁盘。') }
    finally { setBusy(false) }
  }
  return <><Field label={label} desc={english ? 'Include a separate Files group in Quick and Home. Searches names only.' : '在小窗口与桌面页单独显示文件分组。只查文件名。'}>
    <Switch aria-label={label} checked={preferences?.enabled ?? false} disabled={!preferences || busy} onCheckedChange={value => void update({ operation: 'enable', value })} />
  </Field>{IS_WINDOWS && preferences?.enabled && <Field className="field-wide" label={english ? 'Everything HTTP (optional)' : 'Everything HTTP（可选）'} desc={english ? 'Only the port you choose on 127.0.0.1 is used. No credentials. Falls back to Windows Search if unavailable.' : '仅连接 127.0.0.1 上你指定的端口，不传账号密码。不可用时自动回退 Windows Search。'}>
    {/* 地址、端口与动作合成一个控件：地址是只读前缀，端口占固定窄列，按钮落在尾部。
        整行没有可延展的内容，按内容收窄靠右（settings-combo-port），不铺满右列。
        与代理行同一个基础间距；settings-combo-buttons 是给文字按钮准备的，图标按钮不需要。 */}
    <div className="settings-combo settings-combo-port">
      <span className="settings-combo-prefix">127.0.0.1</span>
      <span className="settings-combo-sep" aria-hidden="true">:</span>
      <Input className="file-search-port settings-combo-narrow" type="number" aria-label={english ? 'Local Everything port' : '本机 Everything 端口'} placeholder={english ? 'Port' : '端口'} min={1} max={65535} value={port} onChange={event => setPort(event.target.value)} />
      <IconButton label={preferences.everythingPort ? (english ? 'Apply' : '应用') : (english ? 'Enable' : '启用')} icon={<CheckIcon />} disabled={busy || !validPort || Number(port) === preferences.everythingPort} onClick={() => void update({ operation: 'everything', port: Number(port) })} />
      {preferences.everythingPort && <IconButton label={english ? 'Disable' : '停用'} icon={<UnplugIcon />} disabled={busy} onClick={() => void update({ operation: 'everything', port: null })} />}
    </div>
  </Field>}{preferences?.enabled && <Field label={english ? 'Fallback folders' : '备用检索目录'} desc={english ? 'Used only without a system index. A bounded, temporary name cache never reads file contents.' : '仅在系统索引不可用时按需读取所选目录。文件名只在内存限量缓存，不读取文件内容。'}>
    <div className="file-search-settings-roots">{preferences.roots.map((root, index) => (
      <div key={root} className="settings-combo">
        <code className="settings-combo-text" dir="auto">{root}</code>
        <IconButton tone="danger" label={english ? 'Remove' : '移除'} icon={<XIcon />} disabled={busy} onClick={() => void update({ operation: 'remove-root', index })} />
      </div>
    ))}
      <div className="file-search-root-actions">
        <IconButton side="right" label={english ? 'Choose folder…' : '选择文件夹…'} icon={<FolderPlusIcon />} disabled={busy || preferences.roots.length >= 8} onClick={() => void update({ operation: 'add-root' })} />
        {preferences.roots.length > 0 && <><IconButton label={preferences.paused ? (english ? 'Resume fallback' : '恢复备用检索') : (english ? 'Pause fallback' : '暂停备用检索')} icon={preferences.paused ? <PlayIcon /> : <PauseIcon />} disabled={busy} onClick={() => void update({ operation: 'pause', value: !preferences.paused })} /><IconButton label={english ? 'Clear cache' : '清理缓存'} icon={<Trash2Icon />} tone="danger" disabled={busy} onClick={() => void update({ operation: 'clear' })} /></>}
      </div>
    </div></Field>}{error && <p role="alert">{error}</p>}</>
}
