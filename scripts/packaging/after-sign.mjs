/**
 * 打包后的签名校验：确认 macOS app 包的签名真的完整，坏包直接让打包失败。
 *
 * 为什么需要这一步。v0.0.1 的安装包发出去后用户装完报「eNest.app 已损坏，无法打开」。
 * 查下来不是安装方式的问题，是打包时压根没签：electron-builder 找不到证书就跳过签名，
 * 而 Electron 预编译的二进制自带链接器临时签名（codesign 显示 flags=linker-signed），
 * 它声明「我有签名」但 bundle 级的 _CodeSignature/CodeResources 并不存在。macOS 校验时
 * 看到这个矛盾就判成签名破损，拒绝启动——比「无法验证开发者」更硬，用户没有任何放行入口。
 *
 * 之前没人发现，是因为所有校验都只看二进制架构、语言包、许可证，没人检查签名。这个钩子
 * 补上那一环：签名之后、打成 dmg/zip 之前跑一遍 codesign --verify，不通过就中断。
 *
 * 只在 macOS 上跑；afterSign 本身只在签名成功后才触发，所以这里再验一次是为了抓
 * 「签了但资源封印对不上」这类问题（比如某个 hook 在签名后又改了包内文件）。
 */
import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { promisify } from 'node:util'
import { join } from 'node:path'

const run = promisify(execFile)

export default async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const arch = context.arch

  // --deep 连内嵌的 Helper、Framework 一起验；--strict 检查资源封印与签名记录是否一致。
  // 只用 codesign 的退出码判断，不解析输出：报错文案随 macOS 版本变，退出码稳定。
  try {
    await run('codesign', ['--verify', '--deep', '--strict', app])
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || '').trim()
    throw new Error(
      `macOS signature verification failed for ${app} (${context.electronPlatformName}-${arch}).\n` +
      `Installed users would see "the app is damaged and cannot be opened".\n` +
      `Fix the mac.identity setting in electron-builder.yml (must be "-" for ad-hoc signing without a certificate).\n` +
      `codesign output: ${detail}`,
    )
  }

  // 顺带确认 ad-hoc 签名确实盖到了 bundle 上：_CodeSignature/CodeResources 是资源封印，
  // 只有 bundle 级签名才会生成它。缺了它说明签名没生效，即使 codesign 退出码为 0。
  const seal = join(app, 'Contents', '_CodeSignature', 'CodeResources')
  try {
    await access(seal)
  } catch {
    throw new Error(`macOS app bundle has no resource seal at ${seal}; the bundle itself was never signed`)
  }
  console.log(`Verified macOS signature and resource seal: ${app}`)
}
