// 端口类合并控件（Everything 端口）在真实 Chromium 里的几何：端口是固定窄列、紧跟冒号，
// 整行按内容取宽靠右、右边缘与同卡片其它行对齐，字体与只读前缀一致。
// 默认跳过；设 ENEST_SETTINGS_PORT_COMBO_SMOKE=1 启用，浏览器由 ENEST_CHROME_EXECUTABLE 指定（缺省找本机 Chrome / Edge）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const enabled = process.env.ENEST_SETTINGS_PORT_COMBO_SMOKE === '1'
const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\\/g, '/')
const browserPath = process.env.ENEST_CHROME_EXECUTABLE ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chromium', '/usr/bin/chromium'
].find(existsSync)

test('port combo: the port is a narrow column right after the address, the row shrinks to content and right-aligns with sibling rows', { skip: !enabled, timeout: 120_000 }, async () => {
  assert.ok(browserPath, 'No Chromium browser found; set ENEST_CHROME_EXECUTABLE')
  const server = await createServer({
    configFile: false, root: `${root}/tests/renderer/components`, logLevel: 'error', publicDir: false,
    cacheDir: `${root}/.cache/verification/vite-deps/settingsPortCombo`,
    resolve: { alias: [
      { find: /^@renderer\//, replacement: `${root}/src/renderer/` },
      { find: /^@shared\//, replacement: `${root}/src/shared/` }
    ] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } }
  })
  await server.listen()
  const port = server.config.server.port ?? (await server.resolvedUrls)?.local?.[0]
  const base = typeof port === 'number' ? `http://127.0.0.1:${port}` : String(port).replace(/\/$/, '')
  const browser = await chromium.launch({ executablePath: browserPath, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 600 } })
    await page.goto(`${base}/settingsPortCombo.fixture.html`)
    await page.locator('#everything input').waitFor({ timeout: 15_000 })

    const geometry = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect()
      const everything = box('#everything'), mcp = box('#mcp')
      const sep = box('#everything .settings-combo-sep'), input = box('#everything input')
      const prefixStyle = getComputedStyle(document.querySelector('#everything .settings-combo-prefix'))
      const inputStyle = getComputedStyle(document.querySelector('#everything input'))
      return {
        rowWidth: everything.width, mcpWidth: mcp.width,
        rightGap: Math.abs(everything.right - mcp.right),
        portWidth: input.width, sepToPort: input.left - sep.right,
        font: inputStyle.fontFamily, size: inputStyle.fontSize, prefixFont: prefixStyle.fontFamily, prefixSize: prefixStyle.fontSize
      }
    })

    // 整行按内容收窄：远窄于铺满右列的 MCP 行（400px），且右边缘与之对齐。
    assert.ok(geometry.rowWidth < geometry.mcpWidth * 0.7, `row shrinks to its content (${geometry.rowWidth}px vs ${geometry.mcpWidth}px full width)`)
    assert.ok(geometry.rightGap <= 1, `right edge lines up with sibling rows (off by ${geometry.rightGap}px)`)
    // 端口是固定窄列，紧跟冒号，不再吃掉剩余宽度。
    assert.equal(geometry.portWidth, 56, 'port keeps the shared narrow column width')
    assert.ok(geometry.sepToPort <= 3, `port directly follows the separator (${geometry.sepToPort}px gap)`)
    // 字体与只读前缀一致，同一行读作一个整体。
    assert.equal(geometry.font, geometry.prefixFont, 'port font matches the read-only address prefix')
    assert.equal(geometry.size, geometry.prefixSize, 'port font size matches the read-only address prefix')
  } finally {
    await browser.close()
    await server.close()
  }
})
