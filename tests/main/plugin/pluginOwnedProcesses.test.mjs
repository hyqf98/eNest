// 插件进程归属：关闭页面实例不得回收常驻服务进程；带代次与全停两种范围都只针对实例资源。
// 登记表是模块级全局：每个用例用自己的插件 ID，避免相互看见对方的登记。
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { resolve } from 'node:path'

const result = await build({ entryPoints: ['src/main/plugin/pluginOwnedProcesses.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  alias: { '@shared': resolve('src/shared') } })
const api = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'))

function harness(pluginId) {
  const stopped = []
  const unregister = []
  const reg = (options) => unregister.push(api.registerPluginProcess({ pluginId, kind: 'runtime', getPid: () => 4242, stop: () => { stopped.push(options.tag) }, ...options }))
  return { stopped, reg, cleanup: () => { for (const off of unregister) off() } }
}

test('closing an instance never stops the resident service process', async () => {
  const { stopped, reg, cleanup } = harness('com.example.close')
  reg({ generation: 7, tag: 'backend' })
  reg({ resident: true, tag: 'service' })
  try {
    // 不带代次的「停止该插件全部进程」（关 Tab 走这条路径）：只停实例资源
    await api.stopPluginProcesses('com.example.close')
    assert.deepEqual(stopped, ['backend'])
    // 显式要求包含常驻进程时才停（应用退出等「全部都要停」的调用方）。
    // 停止不会自动注销登记（注销由进程退出时的取消函数负责），所以实例资源会再被停一次。
    stopped.length = 0
    await api.stopPluginProcesses('com.example.close', undefined, { includeResident: true })
    assert.deepEqual(stopped.sort(), ['backend', 'service'])
  } finally { cleanup() }
})

test('a generation-scoped stop only touches that instance and leaves the resident process alone', async () => {
  const { stopped, reg, cleanup } = harness('com.example.scoped')
  reg({ generation: 1, tag: 'g1' })
  reg({ generation: 2, tag: 'g2' })
  reg({ resident: true, tag: 'service' })
  try {
    await api.stopPluginProcesses('com.example.scoped', 2)
    assert.deepEqual(stopped, ['g2'])
  } finally { cleanup() }
})

test('resident processes are still reported for diagnostics and scoped to their plugin', async () => {
  const { stopped, reg, cleanup } = harness('com.example.diag')
  reg({ resident: true, tag: 'service' })
  try {
    const listed = api.getPluginOwnedProcesses().filter(item => item.pluginId === 'com.example.diag')
    assert.equal(listed.length, 1)
    assert.equal(listed[0].pid, 4242)
    // 别的插件的回收不影响它
    await api.stopPluginProcesses('com.example.other')
    assert.deepEqual(stopped, [])
  } finally { cleanup() }
})

test('a failure while stopping one process does not prevent the others from being stopped', async () => {
  const { stopped, reg, cleanup } = harness('com.example.failure')
  reg({ generation: 3, tag: 'first', stop: () => { stopped.push('first'); throw new Error('exit not confirmed') } })
  reg({ generation: 3, tag: 'second' })
  try {
    await assert.rejects(api.stopPluginProcesses('com.example.failure', 3), /exit not confirmed/)
    assert.deepEqual(stopped.sort(), ['first', 'second'])
  } finally { cleanup() }
})
