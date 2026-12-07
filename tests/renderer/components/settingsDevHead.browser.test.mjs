// 开发者卡头在真实 Chromium 里的呈现：＋ 图标对齐标题那一行、「开发中」的展开搜索框不被设置页的通用输入外观套框、
// 小节上下间距不被叠加成一段空白。
// 默认跳过；设 ENEST_SETTINGS_DEV_HEAD_SMOKE=1 启用，浏览器由 ENEST_CHROME_EXECUTABLE 指定（缺省找本机 Chrome / Edge）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const enabled = process.env.ENEST_SETTINGS_DEV_HEAD_SMOKE === '1'
const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\\/g, '/')
const browserPath = process.env.ENEST_CHROME_EXECUTABLE ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chromium', '/usr/bin/chromium'
].find(existsSync)

test('settings dev card head: plus icon lines up with the title, expanded search is one frame, sub-heading spacing is not doubled', { skip: !enabled, timeout: 120_000 }, async () => {
  assert.ok(browserPath, 'No Chromium browser found; set ENEST_CHROME_EXECUTABLE')
  // 用与应用相同的别名起开发服务：模块脚本在 file:// 下会被跨源策略拦截，且这里解析到的就是同一份组件与样式。
  const server = await createServer({
    configFile: false, root: `${root}/tests/renderer/components`, logLevel: 'error', publicDir: false,
    // 每份测试用自己的依赖缓存目录：共用 node_modules/.vite 时，并行跑的几份会互相把对方预构建好的依赖作废（504 Outdated Optimize Dep）。
    cacheDir: `${root}/.cache/verification/vite-deps/settingsDevHead`,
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
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text().slice(0, 300)}`) })
    page.on('requestfailed', request => errors.push(`request: ${request.url().slice(0, 160)} ${request.failure()?.errorText ?? ''}`))
    page.on('response', response => { if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url().replace(/^https?:\/\/127\.0\.0\.1:\d+/, '')}`) })
    await page.goto(`${base}/settingsDevHead.fixture.html`)
    await page.locator('#dev-head').waitFor({ timeout: 15_000 }).catch(async (cause) => {
      throw new Error(`fixture did not render.\npage errors:\n  ${errors.join('\n  ') || '(none)'}\nroot:\n  ${((await page.evaluate(() => document.getElementById('root')?.innerHTML)) ?? '').slice(0, 500)}\n`, { cause })
    })

    /** 文字本身的行盒（Range 量的是字形，不含行高留白）；盒子量的是元素的外框。 */
    const textBox = selector => page.locator(selector).evaluate(node => {
      const range = document.createRange(); range.selectNodeContents(node)
      const r = range.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, centerY: (r.top + r.bottom) / 2 }
    })
    const box = selector => page.locator(selector).first().evaluate(node => {
      const r = node.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, centerY: (r.top + r.bottom) / 2 }
    })

    // 1. ＋ 图标对齐「开发者」标题那一行。卡头是「标题 + 说明」两行，图标若在两行之间居中会漂到标题下方（此前偏低 26px）。
    const titleText = await textBox('#dev-title')
    const hintText = await textBox('#dev-head .hint')
    const plus = await box('#dev-head .ui-icon-btn')
    assert.ok(Math.abs(plus.centerY - titleText.centerY) <= 2, `the plus icon lines up with the title row (icon centre ${plus.centerY.toFixed(1)} vs title centre ${titleText.centerY.toFixed(1)})`)
    assert.ok(Math.abs(plus.centerY - hintText.centerY) > 12, 'not with the two-line block as a whole')
    assert.ok(plus.left >= hintText.right, 'and it does not sit on top of the description')

    // 2. 搜索展开后是一个独立的完整输入框：四角都是圆角，与图标之间留出间距，不再和图标拼成一块。
    //    里面的 input 自己不画边框、圆角、底色或光环——设置页的统一输入外观会给它套上 36px 高与聚焦光环，
    //    必须被压掉，否则从输入框容器里凸出来。
    await page.locator('#dev-actions .expand-search-toggle').click()
    // 等展开动画真正跑完：宽度到达目标（220px）。不用固定时长——并行时页面会被节流。
    await page.waitForFunction(() => {
      const width = document.querySelector('#dev-actions .expand-search-field')?.getBoundingClientRect().width ?? 0
      return width >= 219.5
    }, null, { timeout: 15_000 })
    const search = await page.evaluate(() => {
      const pick = selector => { const el = document.querySelector(selector); const cs = getComputedStyle(el); const r = el.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, borderWidth: parseFloat(cs.borderTopWidth), radius: cs.borderRadius, shadow: cs.boxShadow, bg: cs.backgroundColor } }
      return { field: pick('#dev-actions .expand-search-field'), input: pick('#dev-actions .expand-search-input'), toggle: pick('#dev-actions .expand-search-toggle'), plus: pick('#dev-actions > .ui-icon-btn') }
    })
    assert.equal(search.input.borderWidth, 0, 'the inner input draws no border of its own')
    assert.equal(search.input.radius, '0px', 'and no corner radius')
    assert.equal(search.input.shadow, 'none', 'and no focus ring')
    assert.equal(search.input.bg, 'rgba(0, 0, 0, 0)', 'and no fill')
    assert.ok(search.input.top >= search.field.top - 0.5 && search.input.bottom <= search.field.bottom + 0.5, `the input stays inside the ${search.field.height}px field (${search.input.height.toFixed(1)}px tall)`)
    // 输入框是一个完整的圆角框，自己有底色，靠一层内描边成形。
    assert.notEqual(search.field.radius, '0px', 'the field has rounded corners')
    assert.notEqual(search.field.bg, 'rgba(0, 0, 0, 0)', 'the field has a fill of its own')
    assert.ok(search.field.shadow.includes('inset'), 'the field outline is drawn by the field itself')
    // 与图标之间有一段清楚的间距，两者不接触；图标在输入框右侧。
    const gapToIcon = search.toggle.left - search.field.right
    assert.ok(gapToIcon >= 6 && gapToIcon <= 10, `the field keeps a gap from the icon (${gapToIcon.toFixed(1)}px)`)
    assert.ok(search.toggle.right <= search.plus.left, 'the search icon sits before the plus icon')
    // 聚焦时描边与光环画在输入框容器上，而不是里面的 input 上。判据是「聚焦前后的阴影变了」：
    // 计算值里不会出现 var() 字面量，不能拿变量名去比。
    const fieldShadowBeforeFocus = search.field.shadow
    await page.locator('#dev-actions .expand-search-input').focus()
    const focus = await page.evaluate(() => ({ field: getComputedStyle(document.querySelector('#dev-actions .expand-search-field')).boxShadow, input: getComputedStyle(document.querySelector('#dev-actions .expand-search-input')).boxShadow }))
    assert.notEqual(focus.field, fieldShadowBeforeFocus, 'the focused field changes its outline')
    assert.equal(focus.input, 'none', 'the inner input does not add a ring of its own')

    // 3. 卡头下面直接是列表：没有分割线，也没有「卡头下边距 + 列表上边距」叠出来的空白。
    const spacing = await page.evaluate(() => {
      const hint = document.querySelector('#dev-head .hint')
      const list = document.querySelector('#dev-list')
      const first = document.querySelector('#dev-list .dev-plugin-item')
      const hs = getComputedStyle(hint), ls = getComputedStyle(list)
      return {
        hintToItem: first.getBoundingClientRect().top - hint.getBoundingClientRect().bottom,
        hintMarginBottom: hs.marginBottom,
        listMarginTop: ls.marginTop, listPaddingTop: ls.paddingTop,
        listBorderTop: ls.borderTopWidth,
      }
    })
    assert.equal(spacing.listBorderTop, '0px', 'no divider above the list')
    assert.ok(spacing.hintToItem >= 10 && spacing.hintToItem <= 20, `description to first row is a single gap (${spacing.hintToItem.toFixed(1)}px)`)

    // 4. 悬停第一行时抬升不被列表顶部裁掉。中/高动画档下行会向上抬 2px，而滚动容器裁到自己的 padding 盒边缘；
    //    列表靠一层内边距把裁剪边界外推，再用等量负外边距抵消，位置不变。
    await page.mouse.move(5, 5)
    await page.evaluate(() => document.documentElement.setAttribute('data-anim', 'high'))
    await page.waitForTimeout(400)
    const restingTop = await page.locator('#dev-list .dev-plugin-item').first().evaluate(node => node.getBoundingClientRect().top)
    await page.locator('#dev-list .dev-plugin-item').first().hover()
    await page.waitForFunction(top => Math.abs(document.querySelector('#dev-list .dev-plugin-item').getBoundingClientRect().top - (top - 2)) <= 0.3, restingTop, { timeout: 15_000 })
    const hover = await page.evaluate(() => {
      const item = document.querySelector('#dev-list .dev-plugin-item')
      const list = document.querySelector('#dev-list')
      const i = item.getBoundingClientRect(), l = list.getBoundingClientRect()
      const ls = getComputedStyle(list)
      return { itemTop: i.top, clipTop: l.top, marginAbove: i.top - l.top, paddingTop: ls.paddingTop, marginTop: ls.marginTop, lift: getComputedStyle(item).transform }
    })
    assert.notEqual(hover.lift, 'none', 'the row lifts on hover at the high animation level')
    assert.ok(hover.marginAbove >= 0, `the lifted row stays inside the clip box (${hover.marginAbove.toFixed(1)}px above the clip edge)`)
    assert.ok(hover.paddingTop === hover.marginTop.replace('-', '') + 'px', 'the padding is cancelled by an equal negative margin')

    assert.deepEqual(errors, [], 'no uncaught errors')
  } finally {
    await browser.close()
    await server.close()
  }
})
