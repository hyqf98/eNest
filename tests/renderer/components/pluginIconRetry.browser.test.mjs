// PluginIcon 加载失败后的恢复：真实 Chromium 里，图标先失败后放行时组件会自行重试并恢复；
// 一直失败时重试有上限、不会无限请求；地址切换后重试计数从头开始。
// 默认跳过；设 ENEST_PLUGIN_ICON_RETRY_SMOKE=1 启用，浏览器由 ENEST_CHROME_EXECUTABLE 指定（缺省找本机 Chrome / Edge）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const enabled = process.env.ENEST_PLUGIN_ICON_RETRY_SMOKE === '1'
const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\\/g, '/')
const browserPath = process.env.ENEST_CHROME_EXECUTABLE ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chromium', '/usr/bin/chromium'
].find(existsSync)

// 组件里的退避表（ms）。改组件时同步这里；测试用它算快进量，不是另立一套时序。
const RETRY_DELAYS_MS = [2000, 5000, 10000, 20000]

test('plugin icon: a failed load is retried until it succeeds, gives up after the backoff table, and resets when src changes', { skip: !enabled, timeout: 120_000 }, async () => {
  assert.ok(browserPath, 'No Chromium browser found; set ENEST_CHROME_EXECUTABLE')
  const server = await createServer({
    configFile: false, root: `${root}/tests/renderer/components`, logLevel: 'error', publicDir: false,
    cacheDir: `${root}/.cache/verification/vite-deps/pluginIconRetry`,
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
    const page = await browser.newPage({ viewport: { width: 900, height: 300 } })
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0ea5e9"/></svg>'
    const hits = { '/icons/flaky.svg': 0, '/icons/always-missing.svg': 0, '/icons/ok.svg': 0, '/icons/first-missing.svg': 0, '/icons/next.svg': 0 }
    // flaky：前 2 次 404，之后放行；always-missing / first-missing：一直 404；其余直接给 SVG。
    await page.route('**/icons/**', route => {
      const path = new URL(route.request().url()).pathname
      hits[path] = (hits[path] ?? 0) + 1
      const missing = path === '/icons/always-missing.svg' || path === '/icons/first-missing.svg' || (path === '/icons/flaky.svg' && hits[path] <= 2)
      return missing ? route.fulfill({ status: 404, body: 'not found' }) : route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg })
    })
    // 用可控时钟驱动退避定时器。必须在页面脚本执行前安装：组件在首次失败时就排上了第一个重试定时器，
    // 晚于它安装的话那个定时器走真实时间，runFor 管不到它。模块加载只依赖网络，不受时钟影响。
    await page.clock.install()
    await page.goto(`${base}/pluginIconRetry.fixture.html`)
    const loaded = () => page.waitForFunction(() => {
      const broken = document.querySelector('#gives-up .plugin-icon-glyph')
      return Boolean(broken) && Boolean(document.querySelector('#healthy img'))
    }, null, { timeout: 15_000 })
    await loaded()

    const state = () => page.evaluate(() => Object.fromEntries(['recovers', 'gives-up', 'healthy', 'switches'].map(id => {
      const box = document.getElementById(id)
      const img = box.querySelector('img')
      return [id, img ? (img.complete && img.naturalWidth > 0 ? 'image' : 'loading') : (box.querySelector('.plugin-icon-glyph') ? 'glyph' : 'empty')]
    })))
    const advance = async total => { await page.clock.runFor(total); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))) }

    // 初始：flaky 已失败一次退回字形；healthy 正常。
    assert.deepEqual(await state(), { recovers: 'glyph', 'gives-up': 'glyph', healthy: 'image', switches: 'glyph' })
    assert.equal(hits['/icons/flaky.svg'], 1, 'the first failure must not retry immediately')

    // 第 1 次重试（+2s）仍 404 → 继续退避；第 2 次（+5s）放行 → 恢复成位图。
    await advance(RETRY_DELAYS_MS[0])
    assert.equal(hits['/icons/flaky.svg'], 2)
    assert.equal((await state()).recovers, 'glyph', 'still failing: stays on the glyph between retries')
    await advance(RETRY_DELAYS_MS[1])
    await page.waitForFunction(() => { const img = document.querySelector('#recovers img'); return Boolean(img && img.complete && img.naturalWidth > 0) }, null, { timeout: 10_000 })
    assert.equal(hits['/icons/flaky.svg'], 3)
    assert.equal((await state()).recovers, 'image', 'recovers on its own once the request succeeds')

    // 一直失败：走完整张退避表后停下，不多发一个请求。
    for (const delay of RETRY_DELAYS_MS.slice(2)) await advance(delay)
    await advance(RETRY_DELAYS_MS.at(-1) * 2)
    assert.equal(hits['/icons/always-missing.svg'], 1 + RETRY_DELAYS_MS.length, 'one initial request plus one per backoff step, then stop')
    assert.equal((await state())['gives-up'], 'glyph', 'stays on the glyph once the backoff table is exhausted')

    // 地址切换：计数从头开始，新地址失败后仍会重试。
    // first-missing 和 always-missing 一样走完了整张退避表（上面的 advance 对所有图标同时生效）。
    await page.click('#toggle')
    assert.equal(hits['/icons/first-missing.svg'], 1 + RETRY_DELAYS_MS.length, 'the old address is not requested again after the switch')
    await advance(RETRY_DELAYS_MS[0])
    assert.equal(hits['/icons/first-missing.svg'], 1 + RETRY_DELAYS_MS.length, 'the old address is not requested again after the switch')
    assert.ok(hits['/icons/next.svg'] >= 1 && hits['/icons/next.svg'] <= 2, `new address is loaded, not inherits the old failure (${hits['/icons/next.svg']})`)
    assert.equal((await state()).switches, 'image')
  } finally {
    await browser.close()
    await server.close()
  }
})
