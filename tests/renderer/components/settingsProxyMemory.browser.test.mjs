// 代理行与插件内存卡片在真实 Chromium 里的呈现：代理下拉的触发器不窄于最长选项且弹层不伸出控件、
// 整体占用显示成「占用 / 剩余（总内存）」并嵌在性能诊断子块内、两者的底与描边都跟随卡片透明度。
// 默认跳过；设 ENEST_SETTINGS_PROXY_MEMORY_SMOKE=1 启用，浏览器由 ENEST_CHROME_EXECUTABLE 指定（缺省找本机 Chrome / Edge）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const enabled = process.env.ENEST_SETTINGS_PROXY_MEMORY_SMOKE === '1'
const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\\/g, '/')
const browserPath = process.env.ENEST_CHROME_EXECUTABLE ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chromium', '/usr/bin/chromium'
].find(existsSync)

test('settings proxy and memory: proxy select fits its widest option and keeps the popup inside the control, app total reads usage / free (total) inside the capture block and follows opacity', { skip: !enabled, timeout: 120_000 }, async () => {
  assert.ok(browserPath, 'No Chromium browser found; set ENEST_CHROME_EXECUTABLE')
  // 用与应用相同的别名起开发服务：模块脚本在 file:// 下会被跨源策略拦截，且这里解析到的就是同一份组件与样式。
  const server = await createServer({
    configFile: false, root: `${root}/tests/renderer/components`, logLevel: 'error', publicDir: false,
    // 每份测试用自己的依赖缓存目录：共用 node_modules/.vite 时，并行跑的几份会互相把对方预构建好的依赖作废（504 Outdated Optimize Dep）。
    cacheDir: `${root}/.cache/verification/vite-deps/settingsProxyMemory`,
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
    await page.goto(`${base}/settingsProxyMemory.fixture.html`)
    await page.locator('#app-total').waitFor({ timeout: 15_000 }).catch(async (cause) => {
      throw new Error(`fixture did not render.\npage errors:\n  ${errors.join('\n  ') || '(none)'}\nroot:\n  ${((await page.evaluate(() => document.getElementById('root')?.innerHTML)) ?? '').slice(0, 500)}\n`, { cause })
    })

    /** 触发器与其中文字的宽度。文字的自然宽度用同字体的离屏元素量，避免被触发器的 flex 拉伸影响。 */
    const triggerGeometry = () => page.evaluate(() => {
      const trigger = document.querySelector('#proxy-field .ui-select-trigger')
      const value = trigger.querySelector('.ui-select-value')
      const probe = document.createElement('span')
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${getComputedStyle(value).font}`
      probe.textContent = value.textContent ?? ''
      document.body.appendChild(probe)
      const text = probe.getBoundingClientRect().width
      probe.remove()
      const box = trigger.getBoundingClientRect()
      return { width: box.width, text, left: box.left, right: box.right }
    })
    /** 打开弹层，量它的宽度、内边距，以及每个选项里「文字本身」的宽度（不含勾选位），然后关掉。 */
    const popupGeometry = async () => {
      await page.locator('#proxy-field .ui-select-trigger').click()
      await page.locator('.ui-select-pop').waitFor()
      const info = await page.evaluate(() => {
        const pop = document.querySelector('.ui-select-pop')
        const items = [...pop.querySelectorAll('.ui-select-option')]
        // 选项里第一段是文字（Radix 的 ItemText），最后一段是勾选位。
        const widths = items.map(item => {
          const text = item.querySelector('span')
          return text ? text.getBoundingClientRect().width : 0
        })
        const box = pop.getBoundingClientRect()
        const style = getComputedStyle(pop)
        return {
          width: box.width, left: box.left, longestItem: Math.max(...widths),
          padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
          itemPadding: parseFloat(getComputedStyle(items[0]).paddingLeft) + parseFloat(getComputedStyle(items[0]).paddingRight),
        }
      })
      await page.keyboard.press('Escape')
      await page.locator('.ui-select-pop').waitFor({ state: 'detached' })
      return info
    }

    // 1. 代理下拉的触发器不窄于最长的选项（fitOptions）：切换选项时等宽，不忽宽忽窄。
    const systemTrigger = await triggerGeometry()
    const systemPop = await popupGeometry()
    // 内边距 12×2 + 文字与箭头的间距 8 + 箭头 12：触发器比「最长选项」的文字多出的部分只有这些结构件。
    const longestText = await page.evaluate(() => {
      const value = document.querySelector('#proxy-field .ui-select-value')
      const probe = document.createElement('span')
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${getComputedStyle(value).font}`
      let widest = 0
      for (const label of ['全局代理', '直连', 'HTTP']) { probe.textContent = label; document.body.appendChild(probe); widest = Math.max(widest, probe.getBoundingClientRect().width); probe.remove() }
      return widest
    })
    assert.ok(systemTrigger.width >= longestText + 32, `trigger is at least as wide as the longest option's text (${systemTrigger.width.toFixed(0)}px for ${longestText.toFixed(0)}px)`)
    assert.ok(systemTrigger.width <= longestText + 56, `and no wider than that text plus its chrome (${systemTrigger.width.toFixed(0)}px)`)
    // 弹层与触发器左对齐，并且始终放得下最长的一项。
    // 一项的完整宽度 = 弹层内边距 + 选项内边距 + 文字 + 与勾选位的间距 8 + 勾选位 16。
    assert.ok(Math.abs(systemPop.left - systemTrigger.left) <= 1, 'popup aligns with the trigger')
    const longestOption = systemPop.padding + systemPop.itemPadding + systemPop.longestItem + 8 + 16
    assert.ok(systemPop.width >= longestOption - 1, `popup fits the longest option (${systemPop.width}px for a ${longestOption.toFixed(0)}px item)`)
    // 弹层不得伸出整个合并控件：此前触发器比最长选项窄，弹层被最小宽度撑到测试按钮下面、越出控件右沿。
    const comboRight = await page.locator('#proxy-combo').evaluate(node => node.getBoundingClientRect().right)
    assert.ok(systemPop.left + systemPop.width <= comboRight + 0.5, `popup stays inside the control (right edge ${(systemPop.left + systemPop.width).toFixed(0)} vs control ${comboRight.toFixed(0)})`)

    // 切到 HTTP：文字更短，但触发器等宽——占位取的是最长选项，不是当前选中的那项。
    await page.locator('#proxy-field .ui-select-trigger').click()
    await page.getByRole('option', { name: 'HTTP' }).click()
    await page.locator('.ui-select-pop').waitFor({ state: 'detached' })
    const httpTrigger = await triggerGeometry()
    const httpPop = await popupGeometry()
    assert.ok(Math.abs(httpTrigger.width - systemTrigger.width) <= 0.5, `the trigger keeps its width across options (${systemTrigger.width.toFixed(0)} → ${httpTrigger.width.toFixed(0)}px)`)
    assert.ok(httpTrigger.width >= httpTrigger.text, 'and still fits the selected text')
    const comboRightHttp = await page.locator('#proxy-combo').evaluate(node => node.getBoundingClientRect().right)
    assert.ok(httpPop.left + httpPop.width <= comboRightHttp + 0.5, 'popup stays inside the control in the HTTP state too')
    const hostWidth = await page.locator('#proxy-field .proxy-host').evaluate(node => node.getBoundingClientRect().width)
    assert.ok(hostWidth >= 200, `the host input still gets the remaining width (${hostWidth.toFixed(0)}px)`)
    // 整行仍占满宽档右列：主机输入吸收剩余宽度，控件不会缩成一小条。
    const comboWidth = await page.locator('#proxy-combo').evaluate(node => node.getBoundingClientRect().width)
    assert.ok(comboWidth >= 380, `the proxy row fills the wide column (${comboWidth}px)`)
    // 夹具是手写复刻的，测不到产品 JSX 上的属性。这里直接读产品源码，确认代理下拉开启了 fitOptions、
    // 且没有写死最小宽度（同文件的关闭行为、日志保留下拉各有正当的 minWidth，不受影响）。
    const generalSource = readFileSync(`${root}/src/renderer/themes/default/settings/GeneralSettingsSection.tsx`, 'utf8')
    const proxySelectOpen = /<Select\s[^>]*value=\{proxyType\}[^>]*>/s.exec(generalSource)?.[0]
    assert.ok(proxySelectOpen, 'found the proxy type select in the product source')
    assert.match(proxySelectOpen, /\bfitOptions\b/, 'the proxy type select fits its widest option')
    assert.ok(!/\bminWidth=/.test(proxySelectOpen), 'the proxy type select has no hard-coded minimum width')

    // 2. 整体占用嵌在性能诊断子块内：两者是同一个区块，上面看当前占用，下面按需记录。
    const nesting = await page.evaluate(() => {
      const inner = document.getElementById('app-total').getBoundingClientRect()
      const outer = document.getElementById('perf-capture').getBoundingClientRect()
      const heading = document.querySelector('.performance-capture-heading').getBoundingClientRect()
      return {
        inside: inner.top >= outer.top && inner.bottom <= outer.bottom && inner.left >= outer.left && inner.right <= outer.right,
        // 整体占用在采集表单上方，并与下方的标题左对齐。
        aboveHeading: inner.bottom <= heading.top,
        alignedLeft: Math.abs(inner.left - heading.left) <= 1,
        fillsWidth: Math.abs(inner.right - heading.right) <= 1,
      }
    })
    assert.equal(await page.locator('.plugin-memory-app-total').count(), 1, 'the app total block appears once')
    assert.ok(nesting.inside, 'the app total sits inside the capture block')
    assert.ok(nesting.aboveHeading, 'and above the capture form')
    assert.ok(nesting.alignedLeft && nesting.fillsWidth, 'aligned with the capture heading, filling the block width')
    // 文案格式：「整体占用  <占用> / <剩余> (<总内存>)」——不带产品名、下面没有说明行。
    const appTotalText = await page.evaluate(() => ({
      label: document.querySelector('.plugin-memory-app-label')?.textContent ?? '',
      value: document.querySelector('.plugin-memory-app-value')?.textContent ?? '',
      system: document.querySelector('.plugin-memory-app-system')?.textContent ?? '',
      cap: document.querySelector('.plugin-memory-app-cap')?.textContent ?? '',
      hint: document.querySelector('.plugin-memory-app-hint')?.textContent ?? null,
    }))
    assert.equal(appTotalText.label, '整体占用', 'the label is just "整体占用", no product name')
    assert.equal(appTotalText.hint, null, 'no explanatory line under the figures')
    assert.match(appTotalText.value, /^\d/, 'the usage figure leads')
    assert.match(appTotalText.system, /^\/ /, 'followed by " / " and the free memory')
    assert.match(appTotalText.cap, /^ \(.*\)$/, 'with the total in parentheses')
    // 三个数在同一行：占用在前、剩余与总量紧随其后。字号不同，两者按基线对齐，
    // 所以不能用「盒子中心重合」判定同一行——看纵向是否大幅重叠、横向是否先后相接。
    const figureLayout = await page.evaluate(() => {
      const value = document.querySelector('.plugin-memory-app-value').getBoundingClientRect()
      const system = document.querySelector('.plugin-memory-app-system').getBoundingClientRect()
      const overlap = Math.min(value.bottom, system.bottom) - Math.max(value.top, system.top)
      return {
        // 纵向重叠至少占较矮那一方的八成：同一行；换行了重叠会是 0。
        overlapRatio: overlap / Math.min(value.height, system.height),
        after: system.left >= value.right - 1,
        gap: system.left - value.right,
        valueFont: parseFloat(getComputedStyle(document.querySelector('.plugin-memory-app-value')).fontSize),
        systemFont: parseFloat(getComputedStyle(document.querySelector('.plugin-memory-app-system')).fontSize),
      }
    })
    assert.ok(figureLayout.overlapRatio >= 0.8, `usage and free/total sit on one line (vertical overlap ${(figureLayout.overlapRatio * 100).toFixed(0)}%)`)
    assert.ok(figureLayout.after && figureLayout.gap <= 12, `usage first, then free/total right after it (gap ${figureLayout.gap.toFixed(0)}px)`)
    assert.ok(figureLayout.valueFont > figureLayout.systemFont, 'the usage figure is the dominant number')

    // 3. 整体占用与性能诊断子块的底和描边都跟随卡片透明度（此前整体占用写死 --surface-2，是卡内唯一不透的色块）。
    const readSurfaces = () => page.evaluate(() => {
      const context = document.createElement('canvas').getContext('2d')
      const toAlpha = color => {
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = color
        context.fillRect(0, 0, 1, 1)
        return context.getImageData(0, 0, 1, 1).data[3] / 255
      }
      const alpha = selector => toAlpha(getComputedStyle(document.querySelector(selector)).backgroundColor)
      const edge = selector => toAlpha(getComputedStyle(document.querySelector(selector)).borderTopColor)
      return { card: toAlpha(getComputedStyle(document.querySelector('#memory-card'), '::before').backgroundColor), perf: alpha('#perf-capture'), perfEdge: edge('#perf-capture'), app: alpha('#app-total'), appEdge: edge('#app-total') }
    })
    /** 每一档透明度下各面的终值，由变量公式确定（实测逐档核对过：等 2 秒后读、再确认不变）：
     *  卡片 = surface 的 o×100%；性能诊断子块 = --memory-surface = surface-2 的 (24% + o×58%)；
     *  整体占用 = --settings-inset-raised = surface 的 (40% + o×60%)；描边随各自的不透明度走。 */
    const TARGETS = {
      1: { card: 1.0, perf: 0.82, perfEdge: 0.078, app: 1.0, appEdge: 0.078 },
      0.2: { card: 0.2, perf: 0.357, perfEdge: 0.016, app: 0.522, appEdge: 0.035 },
      0: { card: 0.0, perf: 0.239, perfEdge: 0.0, app: 0.4, appEdge: 0.024 },
    }
    // 改完变量，等读数到达这一档的终值再返回。不用固定时长，也不用「读数不再变化」判定：
    // 卡片的磨砂层要重算一帧，并行时还可能被节流；而终值是确定的，直接等到与它吻合。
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
    const solid = await setOpacity(1)
    const faint = await setOpacity(0.2)
    const clear = await setOpacity(0)
    for (const [name, part] of [['capture block', 'perf'], ['app total', 'app']]) {
      assert.ok(solid[part] > clear[part] + 0.3, `the ${name} follows the card opacity (${clear[part].toFixed(2)} → ${solid[part].toFixed(2)})`)
      assert.ok(faint[part] > clear[part] && faint[part] < solid[part], `continuously, not just at the extremes (${faint[part].toFixed(2)})`)
      assert.ok(clear[part] >= 0.15, `and keeps a faint surface when fully clear (${clear[part].toFixed(2)})`)
      assert.ok(solid[`${part}Edge`] > clear[`${part}Edge`], `the ${name}'s edge fades too`)
    }
    // 整体占用是嵌套在内的一层：每一档都比外层子块更实，两层始终分得开。
    for (const [name, state] of [['opaque', solid], ['faint', faint], ['clear', clear]]) {
      assert.ok(state.app > state.perf + 0.1, `the app total reads as a raised layer at ${name} (${state.perf.toFixed(2)} → ${state.app.toFixed(2)})`)
    }

    assert.deepEqual(errors, [], 'no uncaught errors')
  } finally {
    await browser.close()
    await server.close()
  }
})
