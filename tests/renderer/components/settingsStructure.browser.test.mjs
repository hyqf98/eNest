// 设置页结构在真实 Chromium 里的呈现：标签栏跟随卡片透明度、顶部不再留标题的空当、字体下拉按内容取宽、开发者分区是一张卡片。
// 默认跳过；设 ENEST_SETTINGS_STRUCTURE_SMOKE=1 启用，浏览器由 ENEST_CHROME_EXECUTABLE 指定（缺省找本机 Chrome / Edge）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const enabled = process.env.ENEST_SETTINGS_STRUCTURE_SMOKE === '1'
const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\\/g, '/')
const browserPath = process.env.ENEST_CHROME_EXECUTABLE ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chromium', '/usr/bin/chromium'
].find(existsSync)

test('settings structure: tabs follow card opacity, sit near the top, font select hugs content, dev section is one card', { skip: !enabled, timeout: 120_000 }, async () => {
  assert.ok(browserPath, 'No Chromium browser found; set ENEST_CHROME_EXECUTABLE')
  // 用与应用相同的别名起开发服务：模块脚本在 file:// 下会被跨源策略拦截，且这里解析到的就是同一份组件与样式。
  const server = await createServer({
    configFile: false, root: `${root}/tests/renderer/components`, logLevel: 'error', publicDir: false,
    // 每份测试用自己的依赖缓存目录：共用 node_modules/.vite 时，并行跑的几份会互相把对方预构建好的依赖作废（504 Outdated Optimize Dep）。
    cacheDir: `${root}/.cache/verification/vite-deps/settingsStructure`,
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
    await page.goto(`${base}/settingsStructure.fixture.html`)
    const tabsBar = page.locator('.settings-tabs')
    await tabsBar.waitFor({ timeout: 15_000 }).catch(async (cause) => {
      throw new Error(`fixture did not render the tabs.\npage errors:\n  ${errors.join('\n  ') || '(none)'}\nroot:\n  ${((await page.evaluate(() => document.getElementById('root')?.innerHTML)) ?? '').slice(0, 500)}\n`, { cause })
    })

    /** 标签栏底板、当前标签、卡片玻璃底与标签栏描边各自的不透明度。颜色解析在页面内做：
     *  任意 CSS 颜色经 canvas 归一成 rgba 再读 alpha（计算值可能是 color()/oklab()，不能靠正则）；
     *  卡片自身的 background 被清成透明，底画在 ::before 上。 */
    const readSurfaces = () => page.evaluate(() => {
      const context = document.createElement('canvas').getContext('2d')
      const toAlpha = color => {
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = color
        context.fillRect(0, 0, 1, 1)
        return context.getImageData(0, 0, 1, 1).data[3] / 255
      }
      const tabsEl = document.querySelector('.settings-tabs')
      const activeEl = tabsEl?.querySelector('.settings-tab.active')
      const cardEl = document.querySelector('.s-card')
      return {
        tabs: toAlpha(getComputedStyle(tabsEl).backgroundColor),
        active: toAlpha(getComputedStyle(activeEl).backgroundColor),
        card: toAlpha(getComputedStyle(cardEl, '::before').backgroundColor),
        edge: toAlpha(getComputedStyle(tabsEl).borderTopColor),
      }
    })
    /** 每一档透明度下四个面的终值。它们由变量公式确定，不是经验值：
     *  标签栏 = --settings-inset-surface = surface-2 的 (22% + o×62%)；当前标签 = --settings-inset-raised = surface 的 (40% + o×60%)；
     *  卡片 = surface 的 o×100%；描边 = border(8%) 的 o×100%。实测逐档核对过（等 2 秒后读、再确认不变）。 */
    const TARGETS = {
      1: { tabs: 0.84, active: 1.0, card: 1.0, edge: 0.078 },
      0.2: { tabs: 0.345, active: 0.522, card: 0.2, edge: 0.016 },
      0: { tabs: 0.22, active: 0.4, card: 0.0, edge: 0.0 },
    }
    /** 改完变量，等读数到达这一档的终值再返回。
     *  不能用固定时长，也不能用「读数不再变化」：当前标签带 0.15s 背景过渡，且实测约 145ms 后才启动——
     *  启动前读多少次都是旧值，会被判成「已稳定」；过渡后段每帧只涨 0.004，连续三次相同也可能误判。
     *  终值是确定的，所以直接等到它与终值吻合（容差覆盖 canvas 取整与字体渲染的细微差别）。
     *  超上限时把读数抛出来留证据。 */
    const setOpacity = async value => {
      await page.evaluate(opacity => document.documentElement.style.setProperty('--appearance-card-opacity', opacity), String(value))
      const target = TARGETS[value]
      let last
      for (let attempt = 0; attempt < 400; attempt++) {
        last = await readSurfaces()
        if (Object.keys(target).every(key => Math.abs(last[key] - target[key]) <= 0.005)) return last
      }
      throw new Error(`surfaces did not reach their settled values at opacity ${value}. Target ${JSON.stringify(target)}, last ${JSON.stringify(last)}`)
    }

    // 1. 页头只有标签栏：它是内容区的第一个元素，顶部只留一点呼吸空间（此前是 32px，上面还压着一个 24px 的大标题）。
    const tabsTop = await tabsBar.evaluate(node => node.getBoundingClientRect().top)
    assert.ok(tabsTop > 0 && tabsTop <= 20, `tabs sit right under the window top, got top=${tabsTop}`)
    assert.equal(await page.locator('.settings-header, .settings-shell > h1').count(), 0, 'no page title above the tabs')

    // 2. 标签栏跟随「卡片不透明度」：把滑块写的变量拨到三档，标签栏的底、当前标签与描边都要跟着变。
    const solid = await setOpacity(1)
    const faint = await setOpacity(0.2)
    const clear = await setOpacity(0)
    assert.ok(solid.tabs > clear.tabs + 0.3, `the bar follows the card opacity (${clear.tabs.toFixed(2)} → ${solid.tabs.toFixed(2)})`)
    assert.ok(solid.card > clear.card + 0.3, `cards follow it too, as the reference (${clear.card.toFixed(2)} → ${solid.card.toFixed(2)})`)
    // 描边本身是一条发丝线（--border 令牌只有 8% 不透明度），所以按相对变化量：至少淡掉一半，且透明档归零。
    assert.ok(solid.edge > 0.02, `the bar has a visible edge when opaque (${solid.edge.toFixed(3)})`)
    assert.ok(clear.edge < solid.edge / 2, `the bar's edge fades with the card (${solid.edge.toFixed(3)} → ${clear.edge.toFixed(3)})`)
    // 中间档必须落在两端之间：证明它是连续跟随，而不是只在端点跳变。
    assert.ok(faint.tabs > clear.tabs && faint.tabs < solid.tabs, `the middle setting sits between the extremes (${faint.tabs.toFixed(2)})`)
    // 标签栏是不透明档下比卡片略淡的嵌套表面（像分段控件），不是另一块实色面板。
    assert.ok(solid.tabs < solid.card, `at full opacity the bar is an inset surface, lighter than the card (${solid.tabs.toFixed(2)} vs ${solid.card.toFixed(2)})`)
    // 卡片可以完全透出背景动效，标签栏不行：它承载全部页签的文字，完全透明后会只剩几个字裸浮在动效上。
    assert.ok(clear.card < 0.05, `cards do go fully clear (${clear.card.toFixed(2)})`)
    assert.ok(clear.tabs >= 0.15, `but the bar keeps a faint surface so the labels stay readable (${clear.tabs.toFixed(2)})`)
    // 当前标签始终比底板更实，「选中」在每一档都可辨。
    for (const [name, state] of [['opaque', solid], ['faint', faint], ['clear', clear]]) {
      assert.ok(state.active > state.tabs + 0.1, `the active tab stands out from the bar at ${name} (${state.tabs.toFixed(2)} → ${state.active.toFixed(2)})`)
    }
    assert.ok(solid.active > faint.active && faint.active > clear.active, 'the active tab follows the opacity as well')

    // 3. 字体下拉按内容取宽：下拉 + 导入按钮贴在右列右沿，不铺满 400px 的宽列。
    const fontGeometry = await page.evaluate(() => {
      const field = document.getElementById('font-field')
      const combo = document.getElementById('font-combo')
      if (!field || !combo) return null
      const column = getComputedStyle(field).gridTemplateColumns.split(' ').map(value => parseFloat(value))
      return {
        columnWidth: column[column.length - 1],
        comboWidth: combo.getBoundingClientRect().width,
        comboRight: combo.getBoundingClientRect().right,
        fieldRight: field.getBoundingClientRect().right,
      }
    })
    assert.ok(fontGeometry, 'font field rendered')
    assert.ok(fontGeometry.columnWidth >= 380, `the right column is the wide one (${fontGeometry.columnWidth}px)`)
    assert.ok(fontGeometry.comboWidth < fontGeometry.columnWidth * 0.75, `font combo hugs its content (${fontGeometry.comboWidth}px of a ${fontGeometry.columnWidth}px column)`)
    assert.ok(Math.abs(fontGeometry.comboRight - fontGeometry.fieldRight) <= 1, 'and stays aligned to the right edge of the column')

    // 4. 开发者分区是一张卡片，不再分「开发者 / 开发中」两段：没有小节标题，也没有分割线。
    //    搜索图标与 ＋ 并排在卡头右侧，列表直接跟在卡头下面。
    assert.equal(await page.locator('.s-card.dev-card').count(), 1)
    assert.equal(await page.locator('.s-card.dev-card .s-card').count(), 0, 'no card nested in a card')
    assert.equal(await page.locator('#dev-card h3, #dev-card .dev-card-subhead').count(), 0, 'no sub-heading inside the developer card')
    const head = await page.evaluate(() => {
      const head = document.querySelector('#dev-card .dev-card-head')
      const cs = getComputedStyle(head)
      const next = head.nextElementSibling
      const nextStyle = getComputedStyle(next)
      const actions = [...document.querySelectorAll('#dev-card .dev-card-head-actions > *')]
      return {
        headBorderTop: cs.borderTopWidth,
        // 卡头与它下面的内容之间不应该有任何一条分隔线。
        nextBorderTop: nextStyle.borderTopWidth,
        nextBorderTopColor: nextStyle.borderTopColor,
        nextMarginTop: nextStyle.marginTop,
        headMarginBottom: cs.marginBottom,
        actions: actions.map(node => node.classList.contains('expand-search') ? 'search' : 'plus'),
      }
    })
    assert.equal(head.headBorderTop, '0px', 'no divider above the card head')
    assert.equal(head.nextBorderTop, '0px', 'no divider between the card head and the content below')
    assert.equal(head.nextMarginTop, '0px', 'the content starts right after the head, with no stacked gap')
    // 说明自带 12px 下边距，卡头不再叠加一段。
    assert.equal(head.headMarginBottom, '0px')
    assert.deepEqual(head.actions, ['search', 'plus'], 'the search icon sits next to the plus icon in the card head')

    assert.deepEqual(errors, [], 'no uncaught errors')
  } finally {
    await browser.close()
    await server.close()
  }
})
