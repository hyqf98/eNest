/**
 * 导出诊断包时的脱敏：把日志里常见的密钥、用户主目录路径、连接串里的账号密码换成占位符。
 * 自动替换不保证百分百干净——导出前的预览会把命中的位置列出来让人再看一眼。
 * 规则只做识别与替换，不联网、不读任何文件。
 */
import type { SensitiveKind } from '@shared/types/logging'

/** `groups[0]` 是整段命中，之后是各个捕获组。 */
interface Rule { kind: SensitiveKind; pattern: RegExp; replacement: (groups: string[]) => string }
interface Hit { start: number; end: number; text: string; kind: SensitiveKind }

/**
 * 各家服务的访问令牌与 JWT：整段替换，保留键名没有意义。
 * 结尾用「不跟令牌字符」而不是 `\b`：JWT 签名段里的 `-` 不是单词字符，`\b` 会让匹配在它前面提前结束，
 * 签名段的后半截就留在了日志里。
 */
const TOKEN: Rule = { kind: 'token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-)?[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})(?![A-Za-z0-9_-])/g,
  replacement: () => '[已脱敏:令牌]' }
/** PEM 私钥整段；跨多行。 */
const PRIVATE_KEY: Rule = { kind: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  replacement: () => '[已脱敏:私钥]' }
/** 常见的凭据键名；三条命名凭据规则共用，避免各写一遍拼错。 */
const SECRET_KEY = /api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|password|passwd|secret|token|authorization/i.source
/**
 * 命名凭据：键名保留，值替换，`password=abc123` → `password=[已脱敏]`。
 * 按值的写法分两条规则，各管各的捕获组，替换时不用判断命中了哪个分支。
 * 被引号包着的值匹配到同一个引号为止，允许空格——否则带空格的密码只脱一半。
 */
const QUOTED_SECRET: Rule = { kind: 'bearer',
  pattern: new RegExp(`(\\b(?:${SECRET_KEY})\\b["']?\\s*[:=]\\s*)(["'])([^\\n]*?)\\2`, 'gi'),
  replacement: groups => `${groups[1]}${groups[2]}[已脱敏]${groups[2]}` }
/**
 * 没被引号包着的值。值不能只是授权方案名：`Authorization: Bearer <令牌>` 里真正的凭据是后面的令牌，
 * 方案名由授权头规则处理，这里要把整个 `Bearer <令牌>` 让出去，否则 `Bearer` 会被当成值替换掉。
 */
const PLAIN_SECRET: Rule = { kind: 'bearer',
  pattern: new RegExp(`(\\b(?:${SECRET_KEY})\\b["']?\\s*[:=]\\s*["']?)(?!(?:Bearer|Basic)\\b)([^\\s"',;}\\]]{6,})`, 'gi'),
  replacement: groups => `${groups[1]}[已脱敏]` }
/** 授权头里的方案名保留，令牌替换：`Bearer abc123` → `Bearer [已脱敏]`。 */
const AUTH_SCHEME: Rule = { kind: 'bearer',
  pattern: /\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{6,})/gi,
  replacement: groups => `${groups[1]} [已脱敏]` }
/** 连接串里的账号密码：scheme://user:password@host → scheme://[已脱敏]@host */
const CONNECTION: Rule = { kind: 'connection', pattern: /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s:@/"'<>]+:[^@/\s"'<>]{3,}@/gi,
  replacement: groups => `${groups[1]}[已脱敏]@` }
/** 邮箱地址：既能定位到人，也常被当作账号。 */
const EMAIL: Rule = { kind: 'email', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: () => '[已脱敏:邮箱]' }

/**
 * 规则顺序即优先级：同一处文字只被最先命中的规则替换，占位符不会被后面的规则再次改写。
 * 令牌类放最前：`Authorization: Bearer sk-…` 里的密钥先被整段替换，授权头规则只处理剩下的方案名。
 */
const RULES: Rule[] = [PRIVATE_KEY, TOKEN, CONNECTION, QUOTED_SECRET, AUTH_SCHEME, PLAIN_SECRET, EMAIL]

function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

/**
 * 用户主目录规则。把主目录按分隔符切开，拼成一条两种分隔符都认的正则。
 * 只把用户名那一段换成 [用户名]：开头的斜杠与父目录名（如 /Users/）原样保留，
 * 读的人仍看得出这是谁的用户目录，但看不到真实用户名。
 * 除主目录本身外，也匹配同一父目录下其它用户名的路径——日志里出现的别人目录同样暴露用户名。
 */
function homeRule(home: string | null): Rule | null {
  if (!home || home.trim().length < 2) return null
  const segments = home.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean)
  if (segments.length < 2) return null
  const separator = '[\\\\/]'
  const literal = (parts: string[]) => parts.map(escapeRegExp).join(separator)
  // 只要主目录有父目录就值得连父级一起匹配。开头的空段已被滤掉，所以这里不能要求两段以上。
  const parent = segments.slice(0, -1)
  // 捕获组 1 是父目录与分隔符，组 2 是用户名后面的分隔符（可能是路径结尾，没有分隔符）；
  // 替换时两组都原样拼回，Windows 路径里的反斜杠不会被换成斜杠。
  return { kind: 'home-path', pattern: new RegExp(`(${literal(parent)}${separator})[^/\\\\\\s"']+(${separator}|$)`, 'g'),
    replacement: groups => `${groups[1]}[用户名]${groups[2]}` }
}

export interface RedactResult { text: string; hits: Array<{ line: number; kind: SensitiveKind }> }

/** 对整段文本做脱敏，同时报出每处命中的行号与类别。行号从 1 开始，按原文计。 */
export function redactText(text: string, homeDir: string | null = null): RedactResult {
  // 主目录规则建不出来（路径太短）时就不加，不拿别的规则顶替。
  const home = homeRule(homeDir)
  const rules = home ? [...RULES, home] : RULES
  // 先在原文上收集全部命中，再一次性拼接：边替换边找会让后面的偏移量错位。
  const hits: Hit[] = []
  for (const rule of rules) {
    rule.pattern.lastIndex = 0
    for (let match = rule.pattern.exec(text); match; match = rule.pattern.exec(text)) {
      const start = match.index, end = start + match[0].length
      // 与已有命中重叠则跳过：先到的规则已经处理过这一段。
      if (hits.some(hit => start < hit.end && end > hit.start)) continue
      hits.push({ start, end, text: rule.replacement(Array.from(match)), kind: rule.kind })
    }
  }
  hits.sort((a, b) => a.start - b.start)
  const reported: RedactResult['hits'] = []
  let output = '', cursor = 0, line = 1, scanned = 0
  for (const hit of hits) {
    // 顺序推进行号：只数上一次位置到当前位置之间的换行符。
    for (; scanned < hit.start; scanned++) if (text.charCodeAt(scanned) === 10) line++
    output += text.slice(cursor, hit.start) + hit.text
    cursor = hit.end
    reported.push({ line, kind: hit.kind })
  }
  return { text: output + text.slice(cursor), hits: reported }
}
