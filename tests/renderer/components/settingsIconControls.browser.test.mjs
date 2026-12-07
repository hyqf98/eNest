// 设置页图标控件在真实 Chromium 里的行为：加号菜单能弹出并选中、禁用按钮的提示能显示、搜索图标能展开并收起。
// 默认跳过；设 ENEST_SETTINGS_ICON_CONTROLS_SMOKE=1 启用，浏览器由 ENEST_CHROME_EXECUTABLE 指定（缺省找本机 Chrome / Edge）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const enabled = process.env.ENEST_SETTINGS_ICON_CONTROLS_SMOKE === '1'
const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\\/g, '/')
const browserPath = process.env.ENEST_CHROME_EXECUTABLE ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chromium', '/usr/bin/chromium'
].find(existsSync)

test('settings icon controls: add menu opens, disabled hint shows, search expands and collapses', { skip: !enabled, timeout: 120_000 }, async () => {
  assert.ok(browserPath, 'No Chromium browser found; set ENEST_CHROME_EXECUTABLE')
  // 用与应用相同的别名起开发服务：模块脚本在 file:// 下会被跨源策略拦截，且这里解析到的就是同一份组件与样式。
  const server = await createServer({
    configFile: false, root: `${root}/tests/renderer/components`, logLevel: 'error', publicDir: false,
    // 每份测试用自己的依赖缓存目录：共用 node_modules/.vite 时，并行跑的几份会互相把对方预构建好的依赖作废（504 Outdated Optimize Dep）。
    cacheDir: `${root}/.cache/verification/vite-deps/settingsIconControls`,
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
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text().slice(0, 300)}`) })
    page.on('requestfailed', request => errors.push(`request: ${request.url().slice(0, 160)} ${request.failure()?.errorText ?? ''}`))
    page.on('response', response => { if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url().replace(/^https?:\/\/127\.0\.0\.1:\d+/, '')}`) })
    await page.goto(`${base}/settingsIconControls.fixture.html`)
    const add = page.getByRole('button', { name: '选择要新增快捷键的插件' })
    // 页面没渲染出按钮时，把错误和根节点内容一并抛出，否则只剩一条定位超时。
    await add.waitFor({ timeout: 15_000 }).catch(async (cause) => {
      throw new Error(`fixture did not render the add button.\npage errors:\n  ${errors.join('\n  ') || '(none)'}\nroot:\n  ${((await page.evaluate(() => document.getElementById('root')?.innerHTML)) ?? '').slice(0, 500)}\n`, { cause })
    })

    // 1. 加号按钮作为菜单触发器：点击后菜单真的打开，选中后回调生效。
    await add.click()
    await page.getByRole('menu').waitFor()
    assert.equal(await page.getByRole('menuitem').count(), 2, 'both plugins are offered')
    await page.getByRole('menuitem', { name: '图床管理' }).click()
    await page.waitForFunction(() => document.getElementById('picked')?.textContent === '图床管理')
    await page.getByRole('menu').waitFor({ state: 'detached' })

    // 2. 禁用的图标按钮：保留原生禁用语义（不可点），提示仍然显示——禁用时最需要解释原因。
    // Radix 的提示监听的是会冒泡的指针移动，原生 disabled 只拦点击，所以不需要额外的悬停容器。
    const disabled = page.getByRole('button', { name: '所有插件都已设置快捷键' })
    assert.equal(await disabled.isDisabled(), true)
    await disabled.hover()
    // 页面上可能还残留上一个按钮的提示，按内容精确取这一个。
    await page.getByRole('tooltip', { name: '所有插件都已设置快捷键' }).waitFor()

    // 3. 搜索：收起时输入框不占宽度；点图标后向左展开并获得焦点；有内容时不因失焦收起；清空并离开后收起。
    const search = page.locator('.expand-search-input')
    const toggle = page.getByRole('button', { name: '搜索插件或快捷键…' })
    // 宽度与左沿量的是输入区容器（输入框 + 清空按钮）：收起时它宽度为 0 并裁切内容，展开时向左长出。
    const field = page.locator('.expand-search-field')
    const widthOf = () => field.evaluate(node => node.getBoundingClientRect().width)
    // 「向左展开」= 图标留在原位（右沿不动），输入区从图标左侧长出来，左沿向左移动。
    const rightOfToggle = () => toggle.evaluate(node => node.getBoundingClientRect().right)
    const leftOfField = () => field.evaluate(node => node.getBoundingClientRect().left)
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await widthOf(), 0, 'collapsed field takes no width')
    const toggleRightBefore = await rightOfToggle()
    const fieldLeftCollapsed = await leftOfField()
    await toggle.click()
    await page.waitForFunction(() => (document.querySelector('.expand-search-field')?.getBoundingClientRect().width ?? 0) >= 190)
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    assert.ok((await widthOf()) >= 190, `field expanded, got ${await widthOf()}`)
    assert.equal(await rightOfToggle(), toggleRightBefore, 'the icon stays put')
    assert.ok((await leftOfField()) < fieldLeftCollapsed - 150, `field grows to the left of the icon (left edge ${Math.round(fieldLeftCollapsed)} → ${Math.round(await leftOfField())})`)
    assert.equal(await search.evaluate(node => document.activeElement === node), true, 'input receives focus')
    await search.fill('图床')
    // 失焦但有关键词：保持展开，否则生效中的过滤条件会被藏起来。
    await page.mouse.click(20, 580)
    await page.waitForTimeout(150)
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'stays open while it holds a query')
    await page.getByRole('button', { name: '清空搜索' }).click()
    assert.equal(await search.inputValue(), '')
    await page.mouse.click(20, 580)
    await page.waitForFunction(() => document.querySelector('.expand-search')?.getAttribute('data-open') === 'false')
    await page.waitForFunction(() => document.querySelector('.expand-search-field')?.getBoundingClientRect().width === 0)
    assert.deepEqual(errors, [], 'no uncaught errors')
  } finally {
    await browser.close()
    await server.close()
  }
})
