/**
 * 内存阈值输入解析：把用户写的「512」「512M」「1G」「1.5 GiB」统一换成 MiB。
 *
 * 为什么需要：输入框只收纯数字的话，用户想调成 2G 得自己算 2048，
 * 容易算错；直接输入 2G 更自然。单位前缀同时接受 M/G 与 MiB/GiB，
 * 大小写不敏感，可带空格。
 *
 * 解析规则（全部按二进制进位，1G = 1024M = 1048576KiB 与内存口径一致）：
 *   - 纯数字              → 按 MiB 处理（兼容旧习惯）
 *   - 512 / 512M / 512MB / 512MiB  → 512 MiB
 *   - 1G / 1GB / 1GiB              → 1024 MiB
 *   - 0.5G / 1.5G                  → 512 / 1536 MiB
 *   - 支持上下限钳制与小数（结果取整）
 * 无法识别、超出范围、负数、零都返回 null，由调用方决定提示方式。
 */

/** 阈值上下限，与设置校验保持一致。 */
export const MEMORY_THRESHOLD_MIN_MIB = 128
export const MEMORY_THRESHOLD_MAX_MIB = 8192

/** 单位到 MiB 的换算倍数；只支持内存语境下的 M/G，避免引入 KB/TB 造成误读。 */
const UNIT_TO_MIB: Record<string, number> = {
  '': 1,
  m: 1, mb: 1, mib: 1,
  g: 1024, gb: 1024, gib: 1024
}

export interface MemoryThresholdParse {
  /** 解析出的 MiB 数（已取整）；非法时为 null。 */
  mib: number | null
  /** 输入被识别为哪个单位；用于回显规范化后的文本。 */
  unit: 'MiB' | 'GiB' | null
}

/**
 * 解析阈值输入。返回 `mib` 为 null 表示无法使用，调用方应恢复原值并提示。
 * 不做范围钳制——越界也返回 null，让用户明确知道输入不可用，而不是被悄悄改成边界值。
 */
export function parseMemoryThreshold(raw: string): MemoryThresholdParse {
  const text = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '')
  if (!text) return { mib: null, unit: null }
  // 数字部分允许一位小数点；单位只认 m/g 及其变体。
  const match = /^(\d+(?:\.\d+)?)(mib|mb|m|gib|gb|g)?$/.exec(text)
  if (!match) return { mib: null, unit: null }
  const value = Number(match[1])
  if (!Number.isFinite(value) || value <= 0) return { mib: null, unit: null }
  const suffix = match[2] ?? ''
  const factor = UNIT_TO_MIB[suffix]
  if (factor === undefined) return { mib: null, unit: null }
  const mib = Math.round(value * factor)
  if (mib < MEMORY_THRESHOLD_MIN_MIB || mib > MEMORY_THRESHOLD_MAX_MIB) return { mib: null, unit: null }
  return { mib, unit: factor === 1024 ? 'GiB' : 'MiB' }
}

/**
 * 把 MiB 数值格式化成便于输入的文本：整 GiB 用 G，其余用 M。
 * 这样 2048 显示成「2G」而不是「2048M」，用户下次改起来更直观。
 */
export function formatMemoryThreshold(mib: number): string {
  if (!Number.isFinite(mib) || mib <= 0) return ''
  return mib % 1024 === 0 ? `${mib / 1024}G` : `${mib}M`
}
