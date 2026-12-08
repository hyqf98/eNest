/**
 * windowClosePolicy — 点关闭按钮时该做什么（纯判断，不碰 Electron）
 *
 * 这个判断决定用户点关闭之后窗口去哪：
 *  - 隐藏到后台（进程留着，热键仍可用）
 *  - 真的退出
 *  - 或者退不了，只能最小化（托盘挂不上时的降级）
 *
 * 判断错的两个方向都很难受：该退出的没退，用户以为关掉了但进程还在占内存；
 * 该隐藏的直接退了，用户丢掉正在编辑的东西。
 */

export type CloseBehavior = 'minimize-tray' | 'quit'

/** 一次关闭要执行的动作。 */
export type CloseAction =
  /** 隐藏窗口，进程留着；恢复入口是 Dock（macOS）或托盘（Win/Linux）。 */
  | { kind: 'hide' }
  /** 恢复入口拿不到，降级成最小化：至少任务栏里还留一项。 */
  | { kind: 'minimize' }
  /** 真正退出应用。 */
  | { kind: 'quit' }
  /** 清理进行中：拦住这次关闭，等清理自己走完。 */
  | { kind: 'block' }
  /** 已经在退出：放行，让窗口真的关掉。 */
  | { kind: 'allow' }

export interface CloseContext {
  /** 退出流程状态：draining 表示正在清理，complete 表示清理完可以放行。 */
  quitPhase: 'idle' | 'draining' | 'complete'
  /** 已经进入退出流程（Ctrl+C、信号、app.quit）。 */
  shuttingDown: boolean
  /** 用户设置里的关闭行为；缺失时按最小化到后台（默认值）。 */
  behavior?: CloseBehavior
  /** 恢复入口是否可用：macOS 恒为 true（Dock），Win/Linux 看托盘挂没挂上。 */
  hasRestoreEntry: boolean
}

/**
 * 决定这次 close 事件怎么处理。
 *
 * 顺序不能换：退出流程的标志位优先于用户设置。否则在退出过程中
 * （before-quit 已开始清理）用户点关闭，会被当成「最小化到后台」拦下来，
 * 清理跑到一半进程卡住——控制台 Ctrl+C 退不干净就是这个原因。
 */
export function decideCloseAction(context: CloseContext): CloseAction {
  const { quitPhase, shuttingDown, behavior, hasRestoreEntry } = context
  // 清理进行中：拦住这次关闭，等清理自己走完再退。
  if (quitPhase === 'draining') return { kind: 'block' }
  // 已经在退出：放行，绝不 hide。
  if (shuttingDown) return { kind: 'allow' }
  if ((behavior ?? 'minimize-tray') === 'quit') return { kind: 'quit' }
  // 最小化到后台：拿不到恢复入口就退化成最小化，否则用户回不到窗口。
  return hasRestoreEntry ? { kind: 'hide' } : { kind: 'minimize' }
}

/**
 * 最后一个窗口关掉之后该不该退出。
 *
 * 只在窗口真的被销毁时才有意义（hide 不会触发）。三平台语义要一致：
 * 「最小化到后台」模式下进程必须留着，否则托盘的常驻语义无从谈起。
 */
export function shouldQuitAfterAllWindowsClosed(context: {
  behavior?: CloseBehavior
  /** 恢复入口是否可用；macOS 恒为 true。 */
  hasRestoreEntry: boolean
}): boolean {
  if ((context.behavior ?? 'minimize-tray') === 'quit') return true
  // 最小化到后台但没有恢复入口：留在后台会变成看不见的僵尸进程，不如退出。
  return !context.hasRestoreEntry
}
