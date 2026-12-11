#!/usr/bin/env node
/**
 * macOS 打包入口：决定用哪张证书签名，再交给 electron-builder。
 *
 * 为什么需要这一层。electron-builder 解析签名身份的顺序是
 * 「配置文件里的 mac.identity」优先于「环境变量 CSC_NAME」，而配置文件里一旦写上
 * `identity: "-"` 就永远是 ad-hoc 签名，没有别的环境能覆盖它。
 *
 * 两种签名的区别直接影响用户：
 *   - ad-hoc（"-"）：没有开发者身份，macOS 的 TCC 按「程序指纹」认辅助功能授权。
 *     每替换一次 .app 指纹就变，用户之前勾的授权立刻失效。
 *   - 固定证书：签名要求是「bundle id + 这张证书」，指纹变了授权仍然有效。
 *
 * 所以配置文件里不写 mac.identity，由这里按环境决定：
 *   1. 设了 ENEST_MAC_SIGN_IDENTITY → 用这个名字（本地钥匙串 / CI 导入后都走这条）；
 *   2. 没设但钥匙串里恰好有 "eNest Local Signing" → 自动用上（本地开发打包免配置）；
 *   3. 都没有 → 显式传 "-" 走 ad-hoc，保证包是完整签名、安装后能启动。
 *
 * 第 3 条不能省。electron-builder 在完全没给身份时会走自动发现，找不到证书就
 * 整个包不签；而 Electron 自带的二进制是 linker-signed，bundle 级资源封印不存在，
 * macOS 校验判成签名破损，用户装完看到「已损坏，无法打开」，没有任何放行入口。
 */
import { execFileSync, spawnSync } from 'node:child_process'

const LOCAL_IDENTITY = 'eNest Local Signing'

/** 钥匙串里是否存在某个可用的签名身份；任何一步失败都当作没有。 */
function hasIdentity(name) {
  try {
    const output = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
    return output.includes(`"${name}"`)
  } catch {
    return false
  }
}

/**
 * 决定签名身份：环境变量优先，其次本地钥匙串，最后退回 ad-hoc。
 *
 * 环境变量里的名字也要在钥匙串里真实存在才采用。否则证书导入失败时，
 * electron-builder 会拿着一个不存在的身份去签名，要么直接失败，要么静默跳过签名——
 * 后者更糟：打出来的包是 linker-signed 的半成品，用户装完看到「已损坏，无法打开」。
 * 名字不存在就退回 "-"（ad-hoc），至少包是完整签名、能启动。
 */
export function resolveSignIdentity(env = process.env) {
  const configured = (env.ENEST_MAC_SIGN_IDENTITY ?? '').trim()
  if (configured && hasIdentity(configured)) return configured
  if (hasIdentity(LOCAL_IDENTITY)) return LOCAL_IDENTITY
  return '-'
}

/** 把 electron-builder 的其它参数原样透传，只额外补上签名身份与自动发现开关。 */
export function builderEnv(env = process.env) {
  const identity = resolveSignIdentity(env)
  return {
    ...env,
    // 覆盖 mac.identity：electron-builder 读的是配置项，这一项通过 --config 传入。
    ENEST_RESOLVED_SIGN_IDENTITY: identity,
    // 关掉自动发现没有风险：身份已经在这里定好了，不需要它再去钥匙串里乱猜。
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const identity = resolveSignIdentity()
  const args = process.argv.slice(2)
  console.log(`[mac-signing] ${identity === '-' ? 'ad-hoc（未提供证书）' : `证书 "${identity}"`}`)
  // ad-hoc 时不要传 --config.mac.identity：electron-builder 的 CLI 会把单独一个 "-"
  // 当成未知参数直接退出（Unknown argument: -）。配置文件里本来就是 "-"，
  // 不覆盖它就是 ad-hoc。只有真要换证书时才追加这一项。
  const identityArgs = identity === '-' ? [] : ['--config.mac.identity', identity]
  const result = spawnSync('npx', [
    '--no-install', 'electron-builder',
    ...args,
    ...identityArgs,
  ], { stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } })
  process.exit(result.status ?? 1)
}
