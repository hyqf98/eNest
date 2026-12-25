/** 背景效果声明只提供数据，宿主负责渲染并绑定资源来源。 */
import type { BackgroundConfig, BackgroundEffectDefinition, BackgroundEffectPreset, ThemePack, ThemeTokens } from '@shared/types/appearanceRegistration'
import { isPluginAssetPath } from '@shared/plugin/contract'

/** 画景只标识随壳编译的作品；不接受插件提供的图片地址、图层或动画脚本。 */
type SceneryEffect = Pick<BackgroundEffectDefinition, 'name' | 'description' | 'logoStyle'> & {
  id: 'ink-ferry' | 'qingming-bridge' | 'rainy-alley' | 'summer-coast' | 'cloud-whale' | 'ring-horizon' | 'firefly-forest'
  renderer: 'scenery'
}
export type ResolvedBackgroundEffect = (BackgroundEffectDefinition | SceneryEffect) & {
  nameEn?: string
  /** Undefined for the host's built-in effects. */
  source?: string
}

export const DEFAULT_BACKGROUND_EFFECT = 'none'
export const MAX_BACKGROUND_EFFECTS_PER_PACK = 8

/** 主壳、Quick、开屏及独立窗统一解析用户背景与主题包背景的优先级。 */
export function resolveThemeBackground(theme: Pick<ThemeTokens, 'packId' | 'background' | 'backgroundSource'>, packs: readonly ThemePack[]): BackgroundConfig | null {
  const pack = theme.packId ? packs.find((item) => item.id === theme.packId) : undefined
  if (theme.backgroundSource === 'pack') return pack?.background ?? null
  if (theme.backgroundSource === 'user') return theme.background ?? null
  return theme.background ?? pack?.background ?? null
}

export const BUILTIN_BACKGROUND_EFFECTS: readonly ResolvedBackgroundEffect[] = [
  { id: 'ink-ferry', name: '烟江行舟', nameEn: 'Ink River', description: '远山留白，舟子撑篙划过江面的细纹', renderer: 'scenery', logoStyle: 'ripple' },
  { id: 'qingming-bridge', name: '清明上河图', nameEn: 'Qingming Festival', description: '燕子掠过虹桥，汴河上的货船随水轻摇', renderer: 'scenery', logoStyle: 'fold' },
  { id: 'rainy-alley', name: '青瓦听雨', nameEn: 'Rain on the Tiled Roofs', description: '细雨沿着青瓦滴下，小巷的积水泛起涟漪', renderer: 'scenery', logoStyle: 'ripple' },
  { id: 'summer-coast', name: '晴空海岸', nameEn: 'Summer Coast', description: '双色流星掠过云峰，海鸟在粼粼浪尖上滑翔', renderer: 'scenery', logoStyle: 'aurora' },
  { id: 'cloud-whale', name: '云海鲸歌', nameEn: 'Whale in the Clouds', description: '鲸鱼穿过云海，云层随它缓缓散开', renderer: 'scenery', logoStyle: 'aurora' },
  { id: 'ring-horizon', name: '星环彼岸', nameEn: 'Beyond the Rings', description: '星环横过地平线，微光沿着环带流动', renderer: 'scenery', logoStyle: 'orbit' },
  { id: 'firefly-forest', name: '萤火之森', nameEn: 'Firefly Forest', description: '萤火在树影和草叶间浮动', renderer: 'scenery', logoStyle: 'aurora' },
]

/** 已保存的预设仍按原样绘制，设置只列出当前可选的画景。 */
const LEGACY_BACKGROUND_EFFECTS: readonly ResolvedBackgroundEffect[] = [
  { id: 'fold', name: '空间折叠', nameEn: 'Spatial Fold', description: '折面交错展开，光线沿边缘流动', renderer: 'preset', preset: 'fold', logoStyle: 'fold' },
  { id: 'aurora', name: '极光绸缎', nameEn: 'Aurora Silk', description: '青绿与淡金的绸带缓缓交叠', renderer: 'preset', preset: 'aurora', logoStyle: 'aurora' },
  { id: 'orbit', name: '引力光环', nameEn: 'Gravity Orbit', description: '冷白光沿橙金色引力盘环绕', renderer: 'preset', preset: 'orbit', logoStyle: 'orbit' },
  { id: 'ripple', name: '液态波纹', nameEn: 'Liquid Ripple', description: '光线随液态表面缓缓起伏', renderer: 'preset', preset: 'ripple', logoStyle: 'ripple' },
]
const HOST_BACKGROUND_EFFECTS = new Map<string, ResolvedBackgroundEffect>(
  [...BUILTIN_BACKGROUND_EFFECTS, ...LEGACY_BACKGROUND_EFFECTS].map(effect => [effect.id, effect]),
)

export function isLegacyBackgroundEffect(id: string): boolean {
  return LEGACY_BACKGROUND_EFFECTS.some(effect => effect.id === id)
}

const PRESETS = new Set<string>(['fold', 'aurora', 'orbit', 'ripple', 'tunnel'])
const EFFECT_ID = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/
const SOURCE_ID = /^[a-z0-9]+(?:\.[a-z0-9-]+)+$/
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
const COMMON_FIELDS = ['id', 'name', 'description', 'renderer', 'logoStyle']

/** 分别编码来源、主题包和效果 ID，避免分隔符或转义字符造成碰撞。 */
export function getPluginBackgroundEffectId(source: string, packId: string, effectId: string): string {
  return `plugin:${encodeURIComponent(source)}:${encodeURIComponent(packId)}:${encodeURIComponent(effectId)}`
}

function validText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum
    && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}

function ownedMedia(value: unknown, source: string, video: boolean): string {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('background effect media must be a plugin asset URL')
  const prefix = `enest://plugin/${source}/`
  if (!value.startsWith(prefix)) throw new Error('background effect media must belong to its source plugin')
  // 在 URL 规范化折叠上级路径段之前，先检查原始路径。
  const rawPath = value.slice(prefix.length)
  let asset: string
  try { asset = decodeURIComponent(rawPath) } catch { throw new Error('invalid background effect media encoding') }
  if (!asset.startsWith('assets/') || !isPluginAssetPath(asset)) throw new Error('invalid background effect media path')
  if (!(video ? /\.(mp4|webm)$/i : /\.(png|jpe?g|webp|avif|gif)$/i).test(asset)) {
    throw new Error('unsupported background effect media format')
  }
  const url = new URL(value)
  if (url.protocol !== 'enest:' || url.hostname !== 'plugin' || url.port || url.username || url.password || url.search || url.hash
      || decodeURIComponent(url.pathname) !== `/${source}/${asset}`) {
    throw new Error('invalid background effect media URL')
  }
  return url.href
}

/** 注册整体通过或失败；从磁盘载入的旧声明也须重新检查。 */
export function validateBackgroundEffects(value: unknown, source: string): BackgroundEffectDefinition[] {
  if (!validText(source, 256) || !SOURCE_ID.test(source)) throw new Error('invalid background effect source')
  if (!Array.isArray(value) || value.length > MAX_BACKGROUND_EFFECTS_PER_PACK) {
    throw new Error(`backgroundEffects must contain at most ${MAX_BACKGROUND_EFFECTS_PER_PACK} effects`)
  }
  const ids = new Set<string>()
  return [...value].map((item): BackgroundEffectDefinition => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('invalid background effect definition')
    const effect = item as Record<string, unknown>
    const renderer = effect.renderer
    if (renderer !== 'preset' && renderer !== 'video') throw new Error('unsupported background effect renderer')
    const allowed = new Set([...COMMON_FIELDS, ...(renderer === 'preset' ? ['preset', 'colors', 'speed'] : ['video', 'poster'])])
    if (Object.keys(effect).some((key) => !allowed.has(key))) throw new Error('unknown background effect field')
    if (typeof effect.id !== 'string' || !EFFECT_ID.test(effect.id) || ids.has(effect.id)) throw new Error('invalid or duplicate background effect id')
    ids.add(effect.id)
    if (!validText(effect.name, 64)) throw new Error('invalid background effect name')
    if (effect.description !== undefined && !validText(effect.description, 200)) throw new Error('invalid background effect description')
    if (effect.logoStyle !== undefined && (typeof effect.logoStyle !== 'string' || !PRESETS.has(effect.logoStyle))) {
      throw new Error('invalid background effect logoStyle')
    }
    const base = {
      id: effect.id,
      name: effect.name,
      ...(effect.description !== undefined ? { description: effect.description as string } : {}),
      ...(effect.logoStyle !== undefined ? { logoStyle: effect.logoStyle as BackgroundEffectPreset } : {}),
    }
    if (renderer === 'video') {
      return { ...base, renderer, video: ownedMedia(effect.video, source, true),
        ...(effect.poster !== undefined ? { poster: ownedMedia(effect.poster, source, false) } : {}) }
    }
    if (typeof effect.preset !== 'string' || !PRESETS.has(effect.preset)) throw new Error('invalid background effect preset')
    if (effect.speed !== undefined && (typeof effect.speed !== 'number' || !Number.isFinite(effect.speed) || effect.speed < 0.25 || effect.speed > 2)) {
      throw new Error('background effect speed must be between 0.25 and 2')
    }
    if (effect.colors !== undefined && (!Array.isArray(effect.colors) || effect.colors.length !== 3
      || ![...effect.colors].every((color) => typeof color === 'string' && HEX_COLOR.test(color)))) {
      throw new Error('background effect colors must contain three six-digit hex colors')
    }
    return { ...base, renderer, preset: effect.preset as BackgroundEffectPreset,
      ...(effect.speed !== undefined ? { speed: effect.speed as number } : {}),
      ...(effect.colors !== undefined ? { colors: [...effect.colors as string[]] as [string, string, string] } : {}) }
  })
}

export function listBackgroundEffects(packs: readonly ThemePack[] = []): ResolvedBackgroundEffect[] {
  const effects = BUILTIN_BACKGROUND_EFFECTS.map((effect) => ({ ...effect }))
  const seen = new Set(effects.map((effect) => effect.id))
  for (const pack of packs) {
    if (!pack || !validText(pack.id, 128) || !pack.backgroundEffects) continue
    try {
      for (const definition of validateBackgroundEffects(pack.backgroundEffects, pack.source)) {
        const id = getPluginBackgroundEffectId(pack.source, pack.id, definition.id)
        if (seen.has(id)) continue
        seen.add(id)
        effects.push({ ...definition, id, source: pack.source })
      }
    } catch { /* Invalid persisted/mock inputs never become renderable choices. */ }
  }
  return effects
}

export function resolveBackgroundEffect(selection: string | undefined, packs: readonly ThemePack[] = []): ResolvedBackgroundEffect | null {
  if (!selection || selection === DEFAULT_BACKGROUND_EFFECT) return null
  const builtin = HOST_BACKGROUND_EFFECTS.get(selection)
  if (builtin) return { ...builtin }
  if (!packs.length) return null
  return listBackgroundEffects(packs).find(effect => effect.id === selection) ?? null
}
