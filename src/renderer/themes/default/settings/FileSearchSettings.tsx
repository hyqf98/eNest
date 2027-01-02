// 文件检索默认只显示开关。系统搜索失败或已有备用目录时，再提供目录管理。
import { useEffect, useRef, useState } from 'react'
import type { FileSearchPreferenceRequest, FileSearchSettingsSnapshot } from '@shared/types/fileSearch'
import { IconButton } from '@renderer/components/ui/IconButton'
import { FolderPlusIcon, PauseIcon, PlayIcon, Trash2Icon, XIcon } from '@renderer/components/icons'
import { Switch } from '@renderer/components/ui/Switch'
import { useI18n } from '@renderer/hooks/useI18n'
import { shellApi } from '@renderer/services/shellApi'
import { Field } from './SettingsFields'
import '@renderer/themes/default/file-search/fileSearch.css'

export function FileSearchSettings() {
  const english = useI18n().locale === 'en-US'
  const label = english ? 'File search' : '文件搜索'
  const [preferences, setPreferences] = useState<FileSearchSettingsSnapshot>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const revision = useRef(0)
  const saving = useRef(false)

  useEffect(() => {
    const read = async () => {
      const token = ++revision.current
      try {
        const value = await shellApi.fileSearchPreferences?.({ operation: 'read' })
        if (token !== revision.current) return
        setPreferences(value)
        setError('')
      } catch {
        if (token !== revision.current) return
        setPreferences(undefined)
        setError(english ? 'File search settings are unavailable.' : '暂时无法读取文件搜索设置。')
      }
    }
    void read()
    const off = shellApi.onEvent?.(event => {
      if (event.type === 'settings-changed' && event.generalKeys.some(key => key === 'fileSearch' || key === 'dataRoot')) void read()
    })
    // 从小窗口返回设置页时读取最近一次搜索状态，选择目录的弹窗由保存回执更新。
    const onFocus = () => { if (!saving.current) void read() }
    window.addEventListener('focus', onFocus)
    return () => {
      revision.current++
      window.removeEventListener('focus', onFocus)
      off?.()
    }
  }, [english])

  const update = async (request: FileSearchPreferenceRequest) => {
    if (saving.current || !shellApi.fileSearchPreferences) return
    const token = ++revision.current
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const value = await shellApi.fileSearchPreferences(request)
      if (token === revision.current) setPreferences(value)
    } catch {
      if (token !== revision.current) return
      if (request.operation === 'add-root') {
        setError(english ? 'Choose a folder inside your home folder or drive.' : '请在用户目录或磁盘中选择一个具体的文件夹。')
      } else {
        setError(english ? 'Could not save file search settings. Try again.' : '文件搜索设置保存失败，请重试。')
      }
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  const showFolders = preferences?.enabled && (preferences.systemIndexUnavailable || preferences.roots.length > 0)
  return <>
    <Field label={label} desc={english ? 'Find local files and folders by name in Home and Quick.' : '在首页和小窗口按名称查找本机文件和文件夹。'}>
      <Switch aria-label={label} checked={preferences?.enabled ?? false} disabled={!preferences || busy}
        onCheckedChange={value => void update({ operation: 'enable', value })} />
    </Field>
    {showFolders && <Field label={english ? 'Fallback folders' : '备用目录'}
      desc={english ? 'Search these folders by name when system search is unavailable.' : '系统搜索不可用时，只在这些目录中按名称查找。'}>
      <div className="file-search-settings-roots">
        {preferences.roots.map((root, index) => (
          <div key={root} className="settings-combo">
            <code className="settings-combo-text" title={root} dir="auto">{root}</code>
            <IconButton tone="danger" label={english ? 'Remove' : '移除'} icon={<XIcon />} disabled={busy}
              onClick={() => void update({ operation: 'remove-root', index })} />
          </div>
        ))}
        <div className="file-search-root-actions">
          <IconButton side="right" label={english ? 'Choose folder…' : '选择文件夹…'} icon={<FolderPlusIcon />}
            disabled={busy || preferences.roots.length >= 8} onClick={() => void update({ operation: 'add-root' })} />
          {preferences.roots.length > 0 && <>
            <IconButton label={preferences.paused ? (english ? 'Resume fallback' : '恢复备用检索') : (english ? 'Pause fallback' : '暂停备用检索')}
              icon={preferences.paused ? <PlayIcon /> : <PauseIcon />} disabled={busy}
              onClick={() => void update({ operation: 'pause', value: !preferences.paused })} />
            <IconButton label={english ? 'Clear cache' : '清理缓存'} icon={<Trash2Icon />} tone="danger" disabled={busy}
              onClick={() => void update({ operation: 'clear' })} />
          </>}
        </div>
      </div>
    </Field>}
    {error && <p role="alert">{error}</p>}
  </>
}
