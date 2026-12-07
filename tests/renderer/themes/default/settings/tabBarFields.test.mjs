// 标签栏设置（TabBarFields）只写默认主题 schema 声明的绑定；控件等主题载入后才可编辑，提交串行、失败会报告。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const identity = { source: 'com.example.host', id: 'default' }
const componentNames = ['TabBarFields', 'TabBarControls', 'Field', 'Card']
const modules = ['TabBarFields.tsx', 'SettingsFields.tsx'].map(name => {
  const source = readFileSync(new URL(`../../../../../src/renderer/themes/default/settings/${name}`, import.meta.url), 'utf8')
  return ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX)
})
const declarations = modules.flatMap(ast => ast.statements.filter(node => ts.isFunctionDeclaration(node) && componentNames.includes(node.name?.text)))
assert.equal(declarations.length, componentNames.length, 'the tested settings components must exist')

// Execute the real private components without importing unrelated settings services or import.meta.
const compiled = ts.transpileModule([
  ...modules.flatMap(ast => ast.statements.filter(node => ts.isImportDeclaration(node) && node.importClause && node.moduleSpecifier.text !== './SettingsFields').map(node => node.getFullText(ast))),
  ...declarations.map(node => node.getFullText(node.getSourceFile()).replace(/\bexport (?=function )/, '')),
  'export { TabBarFields, TabBarControls }',
].join('\n'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText

function deferred() {
  let resolve, reject
  const promise = new Promise((accept, refuse) => { resolve = accept; reject = refuse })
  return { promise, resolve, reject }
}

const flushJobs = () => new Promise(resolve => setImmediate(resolve))
const equalDeps = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))

/** Only hook lifecycles are mocked; tests explicitly rerender after store snapshots and async work. */
function hookFixture() {
  let rendering
  const hooks = {
    useState(initial) {
      const owner = rendering
      const slot = owner.slots[owner.index++] ??= { value: typeof initial === 'function' ? initial() : initial }
      return [slot.value, update => {
        const next = typeof update === 'function' ? update(slot.value) : update
        // 真实 React 对卸载后的 setState 是无操作并告警；这里记一笔，让「卸载后不得再更新」可断言。
        if (owner.unmounted) { owner.lateUpdates++; return }
        if (!Object.is(next, slot.value)) { slot.value = next; owner.dirty = true }
      }]
    },
    useRef(initial) {
      return rendering.slots[rendering.index++] ??= { current: initial }
    },
    useCallback(callback, deps) {
      const index = rendering.index++
      const previous = rendering.slots[index]
      if (!previous || !equalDeps(previous.deps, deps)) rendering.slots[index] = { value: callback, deps }
      return rendering.slots[index].value
    },
    useEffect(effect, deps) {
      const owner = rendering
      const index = owner.index++
      const previous = owner.slots[index]
      if (!previous || !equalDeps(previous.deps, deps)) owner.effects.push(() => {
        previous?.cleanup?.()
        owner.slots[index] = { deps, cleanup: effect() }
      })
    },
  }
  return {
    hooks,
    mount(component, props) {
      const owner = { slots: [], index: 0, effects: [], dirty: false, unmounted: false, lateUpdates: 0 }
      return {
        /** 卸载之后发生的状态更新次数：组件必须自己拦住异步结果，不能靠 React 兜底。 */
        get lateUpdates() { return owner.lateUpdates },
        render() {
          assert.equal(owner.unmounted, false, 'cannot render an unmounted component')
          let tree
          let passes = 0
          do {
            assert.ok(++passes <= 10, 'hook fixture rerenders must settle')
            owner.index = 0; owner.effects = []; owner.dirty = false
            rendering = owner
            try { tree = component(props()) }
            finally { rendering = undefined }
            owner.effects.forEach(effect => effect())
          } while (owner.dirty)
          return tree
        },
        unmount() {
          if (owner.unmounted) return
          owner.unmounted = true
          owner.slots.forEach(slot => slot.cleanup?.())
        },
      }
    },
  }
}

function schemaFields(prefix = '') {
  return [
    { key: `${prefix}customTabMode`, label: 'Tab mode', type: 'select', default: 'classic', binding: { target: 'layout', key: 'tabStyle' }, options: [{ value: 'classic', label: 'Top' }, { value: 'orb', label: 'Orb' }] },
    { key: `${prefix}hideStrip`, label: 'Auto-hide', type: 'switch', default: false, binding: { target: 'layout', key: 'tabAutoHide' } },
  ]
}

function themePack(theme, prefix = '') {
  const [style, autoHide] = schemaFields(prefix)
  return {
    ...theme, version: 1,
    settings: { version: 1, groups: [{ id: 'mode', fields: [style] }, { id: 'chrome', fields: [autoHide] }] },
  }
}

function fixture(t) {
  const lifecycle = hookFixture()
  const writes = []
  const views = []
  let save = async () => {}
  let hydrate = async () => {}
  let hydrationCalls = 0
  const state = {
    hydrated: true,
    appearance: { revision: 1, theme: { ...identity }, layout: { tabStyle: 'classic', tabAutoHide: false } },
    profile: { identity: { ...identity }, values: {} },
    packs: [themePack({ source: 'another.provider', id: identity.id }, 'decoy_'), themePack(identity)],
    hydrate: async () => { hydrationCalls++; await hydrate() },
    updateThemeProfile: async patch => {
      writes.push(structuredClone(patch))
      await save(patch)
      const fields = activePack().settings.groups.flatMap(group => group.fields)
      const layout = { ...state.appearance.layout }
      for (const [key, value] of Object.entries(patch.values)) {
        const field = fields.find(candidate => candidate.key === key)
        assert.ok(field, `unknown schema key submitted: ${key}`)
        layout[field.binding.key] = value
      }
      state.profile = { ...state.profile, values: { ...state.profile.values, ...patch.values } }
      publishLayout(layout)
    },
  }
  const activePack = () => state.packs.find(pack => pack.source === identity.source && pack.id === identity.id)
  const publishLayout = layout => {
    state.appearance = { ...state.appearance, revision: state.appearance.revision + 1, layout: { ...state.appearance.layout, ...layout } }
  }
  const store = selector => selector(state)
  store.getState = () => state
  const jsx = (type, props, key) => ({ type, props: props ?? {}, key })
  const imports = {
    react: lifecycle.hooks,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@renderer/hooks/useAppearance': { useAppearanceStore: store },
    '@renderer/hooks/useI18n': { useI18n: () => ({ locale: 'en-US', t: key => key }) },
    // 标签栏偏好固定写默认主题：这个常量是它的归属，不是可配置项。
    '@shared/theme/builtinThemes': { DEFAULT_THEME_IDENTITY: identity },
    ...Object.fromEntries(['Button', 'Segmented', 'Switch'].map(name => [`@renderer/components/ui/${name}`, { [name]: name }])),
  }
  const module = { exports: {} }
  // 不提供 document：标签栏设置只走外观 store，不直接改 DOM（此前透明度滑杆会写 CSS 变量，已随功能移除）。
  // 将来若有人重新引入 DOM 操作，这里会以未定义报错，而不是被一个替身悄悄接住。
  new Function('require', 'module', 'exports', 'document', compiled)(id => {
    assert.ok(Object.hasOwn(imports, id), `unexpected dependency: ${id}`)
    return imports[id]
  }, module, module.exports, undefined)
  const mount = (name, props) => {
    const view = lifecycle.mount(module.exports[name], props)
    views.push(view)
    return view
  }
  t.after(() => views.forEach(view => view.unmount()))
  return {
    state, writes, activePack,
    get hydrationCalls() { return hydrationCalls },
    setSaveHandler(handler) { save = handler },
    setHydrateHandler(handler) { hydrate = handler },
    publishLayout,
    mountSection: () => mount('TabBarFields', () => ({})),
    mountControls: () => mount('TabBarControls', () => ({
      identity: state.profile.identity,
      fields: activePack().settings.groups.flatMap(group => group.fields),
    })),
    controlsNode: tree => findNode(tree, module.exports.TabBarControls),
    switchTheme(theme) {
      state.profile = { identity: { ...theme }, values: {} }
      state.packs.push(themePack(theme))
      state.appearance = { ...state.appearance, theme: { ...theme } }
    },
  }
}

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  return [tree, ...nodes(tree.props?.children)]
}
const findNode = (tree, type) => nodes(tree).find(node => node.type === type)
function control(tree, type) {
  const node = findNode(tree, type)
  assert.ok(node, `${type} control must be rendered`)
  return node.props
}
const hasAlert = tree => nodes(tree).some(node => node.props.role === 'alert')

test('hydration gates controls, reports failures and retries', async t => {
  const f = fixture(t)
  f.state.hydrated = false
  f.setHydrateHandler(async () => { throw new Error('offline') })
  const section = f.mountSection()
  let tree = section.render()
  assert.equal(f.hydrationCalls, 1)
  assert.equal(f.controlsNode(tree), undefined, 'initial fallback appearance is not editable')
  assert.ok(nodes(tree).some(node => node.props.role === 'status'))
  await flushJobs()
  tree = section.render()
  f.setHydrateHandler(async () => { f.state.hydrated = true })
  control(tree, 'Button').onClick()
  section.render()
  await flushJobs()
  tree = section.render()
  assert.equal(f.hydrationCalls, 2)
  // 同 ID、不同来源的主题包是干扰项：标签栏偏好只认默认主题那一份。
  assert.deepEqual(f.controlsNode(tree).props.identity, identity)
  assert.equal(f.controlsNode(tree).props.fields[0].key, 'customTabMode', 'same ID from another source is not selected')
  assert.deepEqual(f.writes, [])
})

test('commits save custom schema keys and only classic mode offers the auto-hide switch', async t => {
  const f = fixture(t)
  const view = f.mountControls()
  assert.equal(control(view.render(), 'Segmented').value, 'classic')
  assert.equal(control(view.render(), 'Switch').checked, false)
  control(view.render(), 'Switch').onCheckedChange(true)
  await flushJobs()
  assert.deepEqual(f.writes, [{ theme: identity, values: { hideStrip: true } }])
  control(view.render(), 'Segmented').onChange('orb')
  await flushJobs()
  const orb = view.render()
  assert.equal(findNode(orb, 'Switch'), undefined, 'auto-hide only exists for the classic top bar')
  assert.equal(control(orb, 'Segmented').value, 'orb')
  assert.deepEqual(f.writes[1], { theme: identity, values: { customTabMode: 'orb' } })
  control(orb, 'Segmented').onChange('classic')
  await flushJobs()
  assert.equal(control(view.render(), 'Switch').checked, true, 'the stored preference survives the round trip')
})

test('failed commits report an alert, keep the confirmed value and clear once a later commit succeeds', async t => {
  const f = fixture(t)
  f.setSaveHandler(async () => { throw new Error('write failed') })
  const view = f.mountControls()
  control(view.render(), 'Switch').onCheckedChange(true)
  await flushJobs()
  const failed = view.render()
  assert.equal(f.state.appearance.layout.tabAutoHide, false, 'a failed write does not change the confirmed snapshot')
  assert.equal(control(failed, 'Switch').checked, false)
  assert.equal(control(failed, 'Switch').disabled, false, 'the control stays editable')
  assert.ok(hasAlert(failed), 'the failure is reported')
  f.setSaveHandler(async () => {})
  control(failed, 'Switch').onCheckedChange(true)
  await flushJobs()
  assert.equal(control(view.render(), 'Switch').checked, true)
  assert.ok(!hasAlert(view.render()), 'a later success clears the report')
})

test('a failure that lands after a newer commit is not reported, while an ordinary failure still is', async t => {
  // 对照组：没有更新的请求时，失败必须照常报告——否则「过期失败不报告」可能是把所有失败都吞了。
  const plain = fixture(t)
  const plainRequest = deferred()
  plain.setSaveHandler(() => plainRequest.promise)
  const plainView = plain.mountControls()
  control(plainView.render(), 'Segmented').onChange('orb')
  await flushJobs()
  plainRequest.reject(new Error('write failed'))
  await flushJobs()
  assert.ok(hasAlert(plainView.render()), 'an ordinary failure is reported')
  plainView.unmount()

  // 提交是串行的：第 2 笔要等第 1 笔结束才开始，但版本号在点击时就前进。
  // 让第 1 笔在第 2 次点击之后才失败——它已被更新的请求盖过，不该再弹失败报告。
  const f = fixture(t)
  const first = deferred()
  let calls = 0
  f.setSaveHandler(() => (++calls === 1 ? first.promise : Promise.resolve()))
  const view = f.mountControls()
  control(view.render(), 'Segmented').onChange('orb')
  await flushJobs()
  assert.equal(calls, 1)
  control(view.render(), 'Segmented').onChange('classic')
  await flushJobs()
  assert.equal(calls, 1, 'the second commit has not started: commits are serialized')
  first.reject(new Error('write failed'))
  await flushJobs()
  assert.equal(calls, 2, 'the second commit starts once the first settles')
  assert.ok(!hasAlert(view.render()), 'the superseded failure is not reported')
  assert.equal(control(view.render(), 'Segmented').value, 'classic')
  assert.equal(f.state.appearance.layout.tabStyle, 'classic')
})

test('commits are serialized without disabling the control', async t => {
  const f = fixture(t)
  const requests = []
  f.setSaveHandler(() => {
    const request = deferred()
    requests.push(request)
    return request.promise
  })
  const view = f.mountControls()
  control(view.render(), 'Segmented').onChange('orb')
  await flushJobs()
  assert.equal(control(view.render(), 'Segmented').disabled, false)
  control(view.render(), 'Segmented').onChange('classic')
  await flushJobs()
  assert.equal(f.writes.length, 1, 'second commit waits for the first')
  requests[0].resolve()
  await flushJobs()
  assert.equal(f.writes.length, 2)
  assert.deepEqual(f.writes.map(patch => patch.values), [{ customTabMode: 'orb' }, { customTabMode: 'classic' }])
  requests[1].resolve()
  await flushJobs()
  assert.equal(f.state.appearance.layout.tabStyle, 'classic')
})

test('missing layout bindings cannot submit hardcoded keys even if disabled handlers are invoked', async t => {
  const f = fixture(t)
  const misleadingFields = schemaFields().map((field, index) => ({
    ...field,
    key: ['tabStyle', 'tabAutoHide'][index],
    binding: { target: 'background', key: ['palette', 'effect'][index] },
  }))
  for (const fields of [[], misleadingFields]) {
    f.activePack().settings.groups = [{ id: 'unrelated', fields }]
    const view = f.mountControls()
    const tree = view.render()
    for (const name of ['Segmented', 'Switch']) assert.equal(control(tree, name).disabled, true, name)
    control(tree, 'Segmented').onChange('orb')
    control(tree, 'Switch').onCheckedChange(true)
    await flushJobs()
    assert.deepEqual(f.writes, [], 'there is no fallback to tabStyle/tabAutoHide keys')
    assert.ok(nodes(tree).some(node => node.type === 'p'), 'unsupported settings have an explanation')
    view.unmount()
  }
})

test('schema refresh remaps real keys and removed bindings do not save', async t => {
  const f = fixture(t)
  const view = f.mountControls()
  const initial = view.render()
  for (const group of f.activePack().settings.groups) group.fields = group.fields.map(field => ({ ...field, key: `updated_${field.key}` }))
  control(initial, 'Switch').onCheckedChange(true)
  await flushJobs()
  assert.deepEqual(f.writes, [{ theme: identity, values: { updated_hideStrip: true } }])
  const stale = view.render()
  f.activePack().settings.groups = []
  control(stale, 'Switch').onCheckedChange(false)
  await flushJobs()
  assert.equal(f.writes.length, 1, 'binding removed after render cannot be submitted')
  assert.equal(f.state.appearance.layout.tabAutoHide, true, 'the stale commit did not reach the layout')
})

test('a binding that changed target after render cannot be submitted', async t => {
  const f = fixture(t)
  const view = f.mountControls()
  const initial = view.render()
  // 渲染时它还是 layout 绑定；提交之前，主题包把同一个键改绑到了别处。
  // 提交必须按「当前」的绑定复核，不能信渲染时拿到的那份字段。
  for (const group of f.activePack().settings.groups) {
    group.fields = group.fields.map(field => field.binding.key === 'tabAutoHide'
      ? { ...field, binding: { target: 'background', key: 'palette' } }
      : field)
  }
  control(initial, 'Switch').onCheckedChange(true)
  await flushJobs()
  assert.deepEqual(f.writes, [], 'a field that no longer targets layout is not submitted')
  assert.equal(f.state.appearance.layout.tabAutoHide, false)
})

test('switching to another theme neither redirects nor discards navigation commits', async t => {
  const f = fixture(t)
  const view = f.mountControls()
  control(view.render(), 'Switch').onCheckedChange(true)
  f.switchTheme({ source: 'next.provider', id: 'other' })
  await flushJobs()
  // 标签栏偏好属于宿主而非当前主题：切主题后它照常落到默认主题的 profile 上。
  assert.deepEqual(f.writes, [{ theme: identity, values: { hideStrip: true } }])
  assert.equal(f.state.appearance.layout.tabAutoHide, true)
  const section = f.mountSection()
  assert.ok(f.controlsNode(section.render()), 'the navigation settings stay editable under another theme')
})

test('without the default theme pack the controls are not rendered, and they remount when its schema version changes', t => {
  const f = fixture(t)
  const section = f.mountSection()
  const first = f.controlsNode(section.render())
  assert.ok(first, 'controls render while the default pack is present')
  // 主题包的版本进入重挂载 key：schema 变了，拿着旧字段闭包的控件必须换一份新的。
  f.activePack().settings.version = 2
  const second = f.controlsNode(section.render())
  assert.ok(second, 'controls still render')
  assert.notEqual(second.key, first.key, 'a schema version change remounts the controls')
  // 默认主题包缺席（比如被卸载）时不能把空字段表交给控件。
  f.state.packs = f.state.packs.filter(pack => pack.source !== identity.source)
  const missing = section.render()
  assert.equal(f.controlsNode(missing), undefined, 'no controls without the default pack')
  assert.ok(nodes(missing).some(node => node.props.role === 'status'), 'the absence is explained')
})

test('a failure that lands after unmount updates nothing', async t => {
  const f = fixture(t)
  const request = deferred()
  f.setSaveHandler(() => request.promise)
  const view = f.mountControls()
  control(view.render(), 'Switch').onCheckedChange(true)
  view.unmount()
  request.reject(new Error('write failed'))
  await flushJobs()
  assert.deepEqual(f.writes.length, 1)
  assert.equal(f.state.appearance.layout.tabAutoHide, false)
  // 组件必须自己拦住卸载后才到达的结果；夹具把「卸载后的状态更新」记成 lateUpdates。
  assert.equal(view.lateUpdates, 0, 'no state update after unmount')
})
