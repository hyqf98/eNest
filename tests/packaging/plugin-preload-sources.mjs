// 枚举插件 preload 入口及其实现源码，供打包路径断言共用，而不是加载它们。
import { readdirSync } from 'node:fs'

const directory = 'src/preload/plugin/'

export const pluginPreloadSources = [
  'src/preload/entries/pluginPreload.ts',
  ...readdirSync(new URL(`../../${directory}`, import.meta.url))
    .filter(name => name.endsWith('.ts'))
    .map(name => `${directory}${name}`)
]
