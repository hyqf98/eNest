/** 宿主和插件通知共用的错误文案。插件仓从这里生成脚本，规则不依赖窗口、进程或本机路径。 */
const DEFAULT_MESSAGE = '插件未能完成操作，请重试。若问题持续，请更新插件。'

// 按具体原因优先匹配。例如模块加载和网络中断都可能由浏览器报告为 TypeError。
const MESSAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [/before initialization|before (?:it was )?initialized|uninitialized variable/i,
    '插件启动时用到了还没加载好的组件。请在插件市场更新后重新打开。'],
  [/cannot find (?:module|package)|module_not_found|failed to (?:load|resolve) module|dynamically imported module|loading chunk .+ failed|chunkloaderror|unable to preload css|插件资源缺失或越界/i,
    '插件组件加载失败，请重新打开插件。若仍失败，请重新安装。'],
  [/plugin storage is unavailable|(?:storage|database) (?:is )?(?:closed|not ready)|SQLITE_BUSY/i,
    '暂时无法读写插件数据，请稍后重试。'],
  [/out of memory|heap limit|\b(?:oom|ENOMEM)\b/i,
    '可用内存不足，请关闭暂时不用的应用后重试。'],
  [/render-process-gone|\bcrashed\b|^(?:abnormal-exit|killed|launch-failed|integrity-failure)$|(?:plugin|renderer|backend|worker).{0,30}(?:crash|exited|terminated)|插件进程异常退出/i,
    '插件意外退出，请重新打开。若多次退出，请更新插件。'],
  [/plugin (?:is )?not installed or enabled/i,
    '插件尚未安装或启用，请在插件列表中检查。'],
  [/plugin (?:is )?disabled/i, '插件已停用，请先在插件列表中启用。'],
  [/plugin (?:is )?(?:not installed|not found|not installable|no longer available)|no remote asset for plugin/i,
    '找不到插件，请刷新插件列表后重新安装。'],
  [/plugin activation is busy/i, '插件正在启动，请稍候。'],
  [/plugin (?:backend|runtime) (?:is )?(?:closed|replaced|initialization failed|failed)|previous plugin backend is still retiring/i,
    '插件服务暂时不可用，请稍后重新打开插件。'],
  [/plugin installation data root changed|install(?:ation)? superseded/i, '安装期间插件目录已变化，请刷新列表后重试。'],
  [/home surface (?:is )?(?:retired|not current|not active)/i, '首页正在切换，请稍后重试。'],
  [/(?:incompatible|unsupported) (?:plugin|host) version|(?:plugin|host) version (?:mismatch|unsupported|is not supported)|requires (?:a newer )?eNest|unknown method:/i,
    '插件和 eNest 的版本不兼容，请检查两者的更新。'],
  [/plugin (?:resource cleanup|unavailable during shutdown|window is unavailable or moving|is busy)|plugin presentation is busy/i,
    '插件正在切换状态，请稍后重试。'],
  [/plugin (?:activation|runtime|view|window|instance).{0,24}(?:retired|stale|closing|unavailable|destroyed)|plugin is unavailable|window no longer exists/i,
    '当前插件窗口已失效，请重新打开插件。'],
  [/finish the native dialog/i, '请先完成当前系统对话框中的操作，再切换插件窗口。'],
  [/interaction-required|requires a fresh interactive user action|cannot claim a user gesture/i,
    '这项操作需要你在插件窗口中亲手点击。'],

  [/sha-?256 (?:mismatch|digest)|checksum (?:failed|mismatch)|signature verification failed|安装包身份与.+不一致/i,
    '插件安装包未通过校验，请刷新插件列表后重新下载。'],
  [/invalid (?:plugin\.json|manifest|market assets)|plugin\.json (?:not found|不是普通文件|不能是符号链接|超过)|(?:invalid|corrupt) zip|download failed: empty|插件包不允许符号链接|非标准发布内容/i,
    '插件安装包不完整或格式有误，请重新下载完整的安装包。'],
  [/package too large/i, '安装包超过大小限制，请联系插件作者。'],
  [/invalid asset url|market (?:downloads require|redirect)/i,
    '插件下载地址无效，请刷新插件列表后重试。'],

  [/\b(?:ETIMEDOUT|ESOCKETTIMEDOUT|ERR_\w*TIMED_OUT|TimeoutError|timeout|timed out)\b/i,
    '等待响应超时，请稍后重试。'],
  [/\b(?:AbortError|ABORT_ERR|ERR_ABORTED|ECANCELED|cancelled|canceled|aborted)\b/i,
    '操作已取消。'],
  [/ERR_CERT_|certificate (?:verify failed|has expired)|self[- ]signed certificate/i,
    '无法验证服务器证书，请检查设备时间和服务器证书。'],
  [/\b(?:ECONNREFUSED|ERR_CONNECTION_REFUSED)\b/i,
    '服务拒绝了连接，请检查地址、端口和服务状态。'],
  [/\b(?:ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED)\b/i,
    '找不到服务器，请检查网络和服务器地址。'],
  [/\b(?:ECONNRESET|ENETUNREACH|EHOSTUNREACH|EPIPE|ERR_(?:CONNECTION|PROXY|INTERNET|NETWORK)_\w+|NetworkError)\b|failed to fetch|fetch failed|network (?:error|request failed)|socket hang up/i,
    '网络连接失败，请检查网络和代理设置后重试。'],
  [/\bHTTP\s*(?:401|403)\b|authentication failed|all configured authentication methods failed|permission denied \(publickey/i,
    '服务拒绝访问，请检查登录状态和账号权限。'],
  [/\bHTTP\s*404\b/i, '找不到请求的内容，请刷新列表或检查地址。'],
  [/\bHTTP\s*429\b/i, '请求过于频繁，请稍后重试。'],
  [/\bHTTP\s*5\d\d\b/i, '服务器暂时无法处理请求，请稍后重试。'],

  [/\b(?:ENOSPC|EDQUOT|SQLITE_FULL|QuotaExceededError)\b|no space left on device|disk (?:is )?full/i,
    '存储空间不足，请清理空间后重试。'],
  [/\b(?:ENOENT|ENOTDIR|ERR_FILE_NOT_FOUND)\b|no such file or directory|路径不存在[:：]/i,
    '找不到文件或文件夹，请检查它是否已移动或删除，然后重新选择。'],
  [/invalid (?:local )?file handle|file handle (?:has expired|is invalid)|outside selected scope/i,
    '文件访问授权已失效，请重新选择文件或文件夹。'],
  [/\bEEXIST\b/i, '同名文件或文件夹已存在，请换个名称。'],
  [/\bEBUSY\b|resource busy or locked/i, '文件正在使用中，请关闭占用它的应用后重试。'],
  [/\b(?:EACCES|EPERM|EROFS)\b|read[- ]only file system/i,
    '无法访问所选位置，请检查文件权限或选择其他位置。'],
  [/\bNotAllowedError\b|permission[- ]denied|access denied|operation not permitted/i,
    '没有执行此操作的权限，请检查授权后重试。'],
  [/invalid regular expression.+unterminated (?:group|character class)/i, '正则表达式缺少右括号，请检查圆括号和方括号是否成对。'],
  [/invalid regular expression.+unmatched/i, '正则表达式多了一个右括号，请检查括号是否成对。'],
  [/invalid regular expression.+nothing to repeat/i, '重复符号前缺少要匹配的内容，请检查星号、加号或问号的位置。'],
  [/invalid regular expression.+range out of order/i, '字符范围的起点大于终点，请按从小到大的顺序填写。'],
  [/invalid regular expression|invalid flags supplied to regexp/i, '正则表达式有误，请检查匹配规则和标志。'],
  [/not valid json|unexpected end of json|in json at position|json\.parse/i, '数据格式有误，请检查内容是否完整。'],
  [/\b(?:ReferenceError|TypeError|SyntaxError|RangeError)\b|minified react error|cannot read (?:properties|property)|is not (?:defined|a function|a constructor|iterable)|unexpected token|maximum call stack/i,
    '插件运行出错，请重新打开插件。若仍失败，请更新插件。'],
]

// 错误可能来自外部服务。路径、连接串、凭据、堆栈和原始响应均不作为界面文案。
const LOCATION = /:\/\/|[a-z]:[\\/]|(?:^|[\s'"（(：:])(?:~?\/|\\\\)\S|\/(?:Users|home|tmp|var)\/|\b(?:\d{1,3}\.){3}\d{1,3}\b|\S+@\S+/i
const CREDENTIAL = /[a-z\d_-]{32,}|-----BEGIN|\b(?:bearer|basic)\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_)\S+|(?:pass(?:word|wd)|secret|token|api[_-]?key|authorization|cookie|密码|密钥|令牌)['"]?\s*[:：=]/i
const STACK = /\bat \S+\s*\(|\b\S+\.(?:m?js|cjs|tsx?):\d+|\b(?:Error invoking remote method|Unhandled rejection|Uncaught|Command failed|SQLSTATE)\b/i
const RAW_DATA = /[\x00-\x1f\x7f{}]|<\/?[a-z]+\b[^>]*>|\[object \w+\]|\b(?:undefined|null|NaN|\w+Error|ERR_\w+|[A-Z]+_[A-Z_]+)\b/

function readable(message: string): boolean {
  if (!message || message.length > 240) return false
  if (LOCATION.test(message) || CREDENTIAL.test(message) || STACK.test(message) || RAW_DATA.test(message)) return false
  return /\p{Script=Han}/u.test(message) || /^(?:please|choose|select|enter|try|no|your|you|this|the)\s/i.test(message)
    || /^[A-Z][a-z]+ [a-z].+[.!?]$/.test(message)
}

// 仅提取第一行，去掉跨进程传递时附加的通道名。错误码和类型只参与匹配。
function errorLine(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.slice(0, 2048).split(/[\r\n]/, 1)[0].trim()
    .replace(/^(?:Uncaught(?: \(in promise\))?\s*)?(?:Error:\s*)?/i, '')
    .replace(/Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?/i, '')
    .replace(/^(?:enest\.)?(?:storage|settings|backend)\.\w+\([^)]*\)\s*[:：]\s*(?:Error:\s*)?/i, '')
}

/**
 * 插件仓生成的 JavaScript 模块也提供相同的参数和返回类型。
 * @param {unknown} error 原始异常或提示
 * @param {string} [fallback] 无法识别时对当前操作的说明
 * @returns {string} 可直接显示的纯文本
 */
export function pluginErrorMessage(error: unknown, fallback = DEFAULT_MESSAGE): string {
  const backup = fallback.trim() || DEFAULT_MESSAGE
  try {
    const details = error && typeof error === 'object' ? error as { message?: unknown; name?: unknown; code?: unknown } : {}
    const message = errorLine(typeof error === 'string' ? error : details.message)
    const suggestion = MESSAGES.find(([pattern]) => pattern.test(message))
    if (suggestion) return suggestion[1]
    // 业务层常把原始异常拼在“读取失败”等操作名后。前缀可读并不代表后面的异常适合直接展示。
    const wrapped = /^(.{1,60}(?:失败|错误|异常|出错|未完成))[:：]\s*(.+)$/.exec(message)
    if (wrapped && readable(wrapped[1]) && !readable(wrapped[2])) return wrapped[1] + '，请重试。'
    if (readable(message)) return message
    const metadata = [details.code, details.name].map(errorLine).join(' ')
    return MESSAGES.find(([pattern]) => pattern.test(metadata))?.[1] ?? backup
  } catch {
    // 未知错误对象的字段也可能是抛错的 getter。
    return backup
  }
}
