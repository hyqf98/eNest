/** 此处仅校验插件命令声明；对实际输入的匹配在独立 Worker 中进行。 */

export const PLUGIN_COMMAND_PATTERN_MAX_LENGTH = 2048

/** 托盘菜单项与卡片的每插件配额；超出时安装校验拒绝。贡献点类型从这里取值，保持单一出处。 */
export const TRAY_MENU_LIMIT = 8
export const TRAY_CARD_LIMIT = 4

export interface PluginCommandPattern {
  source: string
  flags: string
}

/** 解析 `/source/flags` 并检查语法，不对输入执行正则。 */
export function parsePluginCommandPattern(value: unknown): PluginCommandPattern | null {
  if (typeof value !== 'string' || value.length > PLUGIN_COMMAND_PATTERN_MAX_LENGTH || value[0] !== '/') return null
  const end = value.lastIndexOf('/')
  if (end <= 1) return null
  const source = value.slice(1, end)
  const flags = value.slice(end + 1)
  if ([...flags].some((flag) => !'dgimsuvy'.includes(flag)) || new Set(flags).size !== flags.length) return null
  try {
    // 语法有效不代表匹配开销可控，此处只编译不执行。
    new RegExp(source, flags)
    return { source, flags }
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isLength(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isExtensions(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 16 &&
    value.every(extension => typeof extension === 'string' && /^[a-z0-9]{1,10}$/.test(extension))
}

/** 每条诊断附带声明中的字段路径，便于定位被拒绝的功能或触发词。 */
export function collectPluginFeatureIssues(features: unknown): string[] {
  if (features === undefined) return []
  if (!Array.isArray(features)) return ['features 必须是数组']
  const issues: string[] = []
  const codes = new Set<string>()
  features.forEach((feature, featureIndex) => {
    const featurePath = `features[${featureIndex}]`
    if (!isRecord(feature)) {
      issues.push(`${featurePath} 必须是对象`)
      return
    }
    if (!isNonemptyString(feature.code)) issues.push(`${featurePath}.code 必须是非空字符串`)
    else if (codes.has(feature.code)) issues.push(`${featurePath}.code 重复`)
    else codes.add(feature.code)
    if (feature.title !== undefined && (!isNonemptyString(feature.title) || [...feature.title].length > 128
      || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(feature.title))) {
      issues.push(`${featurePath}.title 必须是非空的单行功能名称，不含控制字符，最多 128 个字符`)
    }
    if (feature.explain !== undefined && typeof feature.explain !== 'string') issues.push(`${featurePath}.explain 必须是字符串`)
    if (feature.input !== undefined && (!isRecord(feature.input) || feature.input.type !== 'text'
      || !['prefix', 'none'].includes(String(feature.input.trigger))
      || Object.keys(feature.input).some(key => !['type', 'trigger'].includes(key)))) {
      issues.push(`${featurePath}.input 必须是 { type: 'text', trigger: 'prefix' | 'none' }`)
    }
    if (feature.activation !== undefined && (!isRecord(feature.activation)
      || !['view', 'command'].includes(String(feature.activation.type))
      || feature.activation.target !== undefined && (feature.activation.type !== 'view' || !['quick', 'shell'].includes(String(feature.activation.target))))) {
      issues.push(`${featurePath}.activation 必须是 view 或 command 声明`)
    }
    if (!Array.isArray(feature.cmds) || feature.cmds.length === 0 && feature.activation === undefined) {
      issues.push(`${featurePath}.cmds 必须是数组；仅显式 activation 功能可不声明触发词`)
      return
    }
    if (feature.widget !== undefined && (feature.widget !== true || !isRecord(feature.activation)
      || feature.activation.type !== 'command' || feature.cmds.length !== 0)) {
      issues.push(`${featurePath}.widget 只接受 true，须声明 command activation 且 cmds 留空`)
    }
    feature.cmds.forEach((command, commandIndex) => {
      const commandPath = `${featurePath}.cmds[${commandIndex}]`
      if (typeof command === 'string') {
        if (!isNonemptyString(command)) issues.push(`${commandPath} 触发词不能为空`)
        return
      }
      if (!isRecord(command) || !['regex', 'over', 'img', 'files'].includes(String(command.type))) {
        issues.push(`${commandPath} 必须是文本、regex、over、img 或 files 指令`)
        return
      }
      if (!isNonemptyString(command.label)) issues.push(`${commandPath}.label 必须是非空字符串`)
      const allowed: Record<string, string[]> = {
        regex: ['type', 'label', 'match', 'regex', 'minLength'],
        over: ['type', 'label', 'exclude', 'minLength', 'maxLength'],
        img: ['type', 'label', 'extensions'],
        files: ['type', 'label', 'extensions', 'minCount', 'maxCount', 'allowDirectory']
      }
      for (const key of Object.keys(command)) {
        if (!allowed[String(command.type)].includes(key)) issues.push(`${commandPath}.${key} 不属于 ${command.type} 指令字段`)
      }
      if (command.type === 'regex' || command.type === 'over') {
        for (const key of ['minLength', ...(command.type === 'over' ? ['maxLength'] : [])]) {
          if (command[key] !== undefined && !isLength(command[key])) issues.push(`${commandPath}.${key} 必须是非负安全整数`)
        }
      }
      if (command.extensions !== undefined && !isExtensions(command.extensions)) {
        issues.push(`${commandPath}.extensions 必须是最多 16 个小写扩展名（1-10 位字母数字，不含点）`)
      }
      if (command.type === 'regex') {
        const pattern = command.match ?? command.regex
        if (!parsePluginCommandPattern(pattern)) {
          issues.push(`${commandPath}.match（或 regex）必须是有效的 /source/flags，且不超过 ${PLUGIN_COMMAND_PATTERN_MAX_LENGTH} 字符`)
        }
        if (command.match !== undefined && command.regex !== undefined && !parsePluginCommandPattern(command.regex)) {
          issues.push(`${commandPath}.regex 若提供必须是有效的 /source/flags；同时提供时 match 优先`)
        }
      } else if (command.type === 'over') {
        if (command.exclude !== undefined && !parsePluginCommandPattern(command.exclude)) {
          issues.push(`${commandPath}.exclude 必须是有效的 /source/flags，且不超过 ${PLUGIN_COMMAND_PATTERN_MAX_LENGTH} 字符`)
        }
        const min = command.minLength ?? 1
        const max = command.maxLength ?? 10000
        if (isLength(min) && isLength(max) && max < min) issues.push(`${commandPath}.maxLength 不能小于 minLength（缺省为 1）`)
      } else if (command.type === 'files') {
        const min = command.minCount ?? 1
        const max = command.maxCount ?? 20
        if (command.minCount !== undefined && !(isLength(min) && min >= 1 && min <= 20)) issues.push(`${commandPath}.minCount 必须是 1-20 的整数`)
        if (command.maxCount !== undefined && !(isLength(max) && max >= 1 && max <= 20)) issues.push(`${commandPath}.maxCount 必须是 1-20 的整数`)
        if (isLength(min) && isLength(max) && min >= 1 && max >= 1 && max < min) issues.push(`${commandPath}.maxCount 不能小于 minCount`)
        if (command.allowDirectory !== undefined && typeof command.allowDirectory !== 'boolean') issues.push(`${commandPath}.allowDirectory 必须是布尔值`)
      }
    })
  })
  return issues
}

/** 快捷命令只绑定本插件的普通功能；组件放置必须走独立的原生选择器。 */
function shortcutIssues(manifest: Record<string, unknown>): string[] {
  const shortcuts = isRecord(manifest.contributes) && manifest.contributes.shortcuts
  if (!Array.isArray(shortcuts)) return []
  const features = Array.isArray(manifest.features) ? manifest.features : []
  const ids = new Set<string>()
  const issues: string[] = []
  shortcuts.forEach((item, index) => {
    if (!isRecord(item) || typeof item.id !== 'string') return
    const path = `contributes.shortcuts[${index}]`
    if (ids.has(item.id)) issues.push(`${path}.id 重复`)
    ids.add(item.id)
    if (item.activation !== 'command') return
    if (!isNonemptyString(item.code) || !features.some(feature => isRecord(feature) && feature.code === item.code && feature.widget !== true)) {
      issues.push(`${path}.code 必须绑定已声明的非组件功能`)
    }
    if (item.screen && item.screen !== 'snapshot' && item.enabled !== false) issues.push(`${path} 的取流快捷键必须默认停用，由用户手动开启`)
  })
  return issues
}

/** 检查快捷命令，以及常驻开关绑定的布尔设置与命令。 */
export function collectPluginActivationIssues(manifest: unknown): string[] {
  if (!isRecord(manifest)) return []
  const issues = shortcutIssues(manifest)
  if (manifest.activation === undefined) return issues
  const declaration = manifest.activation
  if (!isRecord(declaration)) return [...issues, 'activation 必须是对象']
  if (Object.keys(declaration).some(key => !['indexSync', 'resident'].includes(key))) issues.push('activation 含未知字段')
  if (declaration.indexSync !== undefined && typeof declaration.indexSync !== 'boolean') issues.push('activation.indexSync 必须是布尔值')
  if (declaration.resident === undefined) return issues
  const resident = declaration.resident
  if (!isRecord(resident) || !isNonemptyString(resident.code) || !isNonemptyString(resident.setting)) return [...issues, 'activation.resident 必须声明 code 与 setting']
  const contributions = isRecord(manifest.contributes) ? manifest.contributes : {}
  const fields = Array.isArray(contributions.settings) ? contributions.settings.flatMap(section => isRecord(section) && Array.isArray(section.items) ? section.items : []) : []
  const field = fields.find(item => isRecord(item) && item.key === resident.setting)
  // The boolean field may come from a declared settings section or solely from the
  // resident declaration itself (plugin-owned settings UI, no shell settings tab).
  const declaredInline = typeof resident.default === 'boolean'
    && !['permissionGrants', '__proto__', 'prototype', 'constructor'].includes(resident.setting)
  if ((!isRecord(field) || !['switch', 'boolean', 'bool'].includes(String(field.type))
    || field.default !== undefined && typeof field.default !== 'boolean')
    && !declaredInline) issues.push('activation.resident.setting 必须绑定本插件已声明的布尔设置（或自带 default 的布尔声明）')
  const feature = Array.isArray(manifest.features) ? manifest.features.find(item => isRecord(item) && item.code === resident.code) : undefined
  if (!isRecord(feature) || !isRecord(feature.activation) || feature.activation.type !== 'command') issues.push('activation.resident.code 必须绑定 activation.type=command 的功能')
  return issues
}

const TRAY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const TRAY_LABEL_MAX = 64

function isTrayCommandFeature(manifest: Record<string, unknown>, code: unknown): boolean {
  return isNonemptyString(code) && Array.isArray(manifest.features)
    && manifest.features.some(feature => isRecord(feature) && feature.code === code && feature.widget !== true && isRecord(feature.activation) && feature.activation.type === 'command')
}

function trayLocalizedIssues(path: string, value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} 必须是对象（语言码 → 文案）`]
  const issues: string[] = []
  for (const [locale, text] of Object.entries(value)) {
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale)) issues.push(`${path} 的语言码 "${locale}" 不合法`)
    if (!isNonemptyString(text) || text.length > TRAY_LABEL_MAX) issues.push(`${path}.${locale} 必须是 1-${TRAY_LABEL_MAX} 个字符`)
  }
  return issues
}

/** 托盘菜单项与卡片共用：id 唯一、功能码绑定命令功能、多语言文案格式。 */
function trayEntryIssues(entry: unknown, index: number, listPath: string, textKey: 'label' | 'title', textsKey: 'labels' | 'titles', ids: Set<string>, manifest: Record<string, unknown>): string[] {
  const path = `${listPath}[${index}]`
  if (!isRecord(entry)) return [`${path} 必须是对象`]
  const issues: string[] = []
  if (!isNonemptyString(entry.id) || !TRAY_ID_PATTERN.test(entry.id)) issues.push(`${path}.id 必须是 1-64 位字母、数字、点、下划线或连字符，且以字母或数字开头`)
  else if (ids.has(entry.id)) issues.push(`${path}.id 重复`)
  else ids.add(entry.id)
  if (!isNonemptyString(entry[textKey]) || entry[textKey].length > TRAY_LABEL_MAX) issues.push(`${path}.${textKey} 必须是 1-${TRAY_LABEL_MAX} 个字符`)
  issues.push(...trayLocalizedIssues(`${path}.${textsKey}`, entry[textsKey]))
  if (!isTrayCommandFeature(manifest, entry.code)) issues.push(`${path}.code 必须绑定已声明的非组件命令功能（activation.type=command）`)
  return issues
}

/** 托盘菜单项与卡片：数量配额、功能码绑定、卡片入口限定在 assets/ 下。 */
export function collectPluginTrayIssues(manifest: unknown): string[] {
  if (!isRecord(manifest) || !isRecord(manifest.contributes)) return []
  const contributes = manifest.contributes, issues: string[] = []
  if (contributes.trayMenu !== undefined) {
    if (!Array.isArray(contributes.trayMenu)) issues.push('contributes.trayMenu 必须是数组')
    else {
      if (contributes.trayMenu.length > TRAY_MENU_LIMIT) issues.push(`contributes.trayMenu 最多 ${TRAY_MENU_LIMIT} 项`)
      const ids = new Set<string>()
      contributes.trayMenu.forEach((entry, index) => {
        issues.push(...trayEntryIssues(entry, index, 'contributes.trayMenu', 'label', 'labels', ids, manifest))
        if (isRecord(entry) && entry.toggle !== undefined && typeof entry.toggle !== 'boolean') issues.push(`contributes.trayMenu[${index}].toggle 必须是布尔值`)
      })
    }
  }
  if (contributes.trayCards === undefined) return issues
  if (!Array.isArray(contributes.trayCards)) return [...issues, 'contributes.trayCards 必须是数组']
  if (contributes.trayCards.length > TRAY_CARD_LIMIT) issues.push(`contributes.trayCards 最多 ${TRAY_CARD_LIMIT} 张`)
  const ids = new Set<string>()
  contributes.trayCards.forEach((entry, index) => {
    issues.push(...trayEntryIssues(entry, index, 'contributes.trayCards', 'title', 'titles', ids, manifest))
    if (!isRecord(entry)) return
    const interval = entry.refreshIntervalMs
    if (entry.width !== undefined && entry.width !== 'half' && entry.width !== 'full') {
      issues.push('contributes.trayCards[' + index + '].width 仅支持 half 或 full')
    }
    if (interval !== undefined && (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 3000 || interval > 60000)) {
      issues.push('contributes.trayCards[' + index + '].refreshIntervalMs 必须是 3000 到 60000 之间的整数毫秒')
    }
    // 卡片页面按包内路径由宿主发布，只允许公开资源目录，不能指向清单或后端文件。
    // 路径规则与 isPluginAssetPath 一致；此处不复用它，本文件会被原样转译进插件 SDK。
    if (typeof entry.file !== 'string' || !entry.file || /[\\\u0000-\u001f\u007f?#%:]/.test(entry.file)
      || !entry.file.startsWith('assets/') || !entry.file.endsWith('.html')
      || !entry.file.split('/').every(part => !!part && part !== '.' && part !== '..' && !part.startsWith('.'))) {
      issues.push(`contributes.trayCards[${index}].file 必须是 assets/ 下的 HTML 文件路径`)
    }
  })
  return issues
}
