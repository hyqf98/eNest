/**
 * 点关闭按钮时该做什么。
 *
 * 这个判断错的两个方向都很难受：该退出的没退（进程占着内存、热键还在抢键），
 * 该隐藏的直接退了（用户丢掉正在编辑的东西）。所以把决策从 index.ts 里抽出来单独测。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const js = ts.transpileModule(readFileSync(new URL('../../../src/main/window/windowClosePolicy.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
const module = { exports: {} }
new Function('exports', 'module', 'require', js)(module.exports, module, require)
const { decideCloseAction, shouldQuitAfterAllWindowsClosed } = module.exports

/* ---------- 关闭按钮 ---------- */

test('默认（没设置过）是最小化到后台：有恢复入口就隐藏', () => {
  assert.deepEqual(
    decideCloseAction({ quitPhase: 'idle', shuttingDown: false, behavior: undefined, hasRestoreEntry: true }),
    { kind: 'hide' },
  )
})

test('最小化到后台但没有恢复入口：降级成最小化，不能隐藏', () => {
  // 隐藏之后用户没有任何办法回到窗口（Linux 缺 AppIndicator 的桌面就是这样）。
  assert.deepEqual(
    decideCloseAction({ quitPhase: 'idle', shuttingDown: false, behavior: 'minimize-tray', hasRestoreEntry: false }),
    { kind: 'minimize' },
  )
})

test('关闭即退出：真的退出，不隐藏', () => {
  assert.deepEqual(
    decideCloseAction({ quitPhase: 'idle', shuttingDown: false, behavior: 'quit', hasRestoreEntry: true }),
    { kind: 'quit' },
  )
})

test('清理进行中：拦住这次关闭，不参与决策', () => {
  // before-quit 已经开始清理，此时用户点关闭要等清理走完，不能被当成「隐藏」拦下来。
  for (const behavior of ['minimize-tray', 'quit']) {
    assert.deepEqual(
      decideCloseAction({ quitPhase: 'draining', shuttingDown: false, behavior, hasRestoreEntry: true }),
      { kind: 'block' },
      `behavior=${behavior}`,
    )
  }
})

test('已经在退出（Ctrl+C / 信号）：放行，绝不 hide', () => {
  // 这里如果 hide 了，控制台退出会退不干净，进程留在后台继续抢热键。
  assert.deepEqual(
    decideCloseAction({ quitPhase: 'idle', shuttingDown: true, behavior: 'minimize-tray', hasRestoreEntry: true }),
    { kind: 'allow' },
  )
})

test('退出流程标志位优先于用户设置', () => {
  // 用户设了「最小化到后台」，但进程正在退出：必须放行，否则退不掉。
  assert.deepEqual(
    decideCloseAction({ quitPhase: 'idle', shuttingDown: true, behavior: 'minimize-tray', hasRestoreEntry: true }),
    { kind: 'allow' },
  )
  // draining 比 shuttingDown 更早：先拦，等清理完。
  assert.deepEqual(
    decideCloseAction({ quitPhase: 'draining', shuttingDown: true, behavior: 'quit', hasRestoreEntry: true }),
    { kind: 'block' },
  )
})

test('清理完成（complete）后按用户设置正常处理', () => {
  // complete 状态下窗口可能还在（比如用户重新打开了），此时仍按设置来。
  assert.deepEqual(
    decideCloseAction({ quitPhase: 'complete', shuttingDown: false, behavior: 'minimize-tray', hasRestoreEntry: true }),
    { kind: 'hide' },
  )
})

/* ---------- 最后一个窗口关掉之后 ---------- */

test('最小化到后台且入口可用：不退出，进程留着', () => {
  assert.equal(shouldQuitAfterAllWindowsClosed({ behavior: 'minimize-tray', hasRestoreEntry: true }), false)
})

test('最小化到后台但入口不可用：退出，别留僵尸进程', () => {
  // 既没有窗口也没有恢复入口，留在后台就是任务管理器里多一个看不见的进程。
  assert.equal(shouldQuitAfterAllWindowsClosed({ behavior: 'minimize-tray', hasRestoreEntry: false }), true)
})

test('关闭即退出：退出', () => {
  assert.equal(shouldQuitAfterAllWindowsClosed({ behavior: 'quit', hasRestoreEntry: true }), true)
  assert.equal(shouldQuitAfterAllWindowsClosed({ behavior: 'quit', hasRestoreEntry: false }), true)
})

test('默认值（没设置过）按最小化到后台', () => {
  assert.equal(shouldQuitAfterAllWindowsClosed({ behavior: undefined, hasRestoreEntry: true }), false)
  assert.equal(shouldQuitAfterAllWindowsClosed({ behavior: undefined, hasRestoreEntry: false }), true)
})
