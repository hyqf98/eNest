import { readdirSync } from 'node:fs'

const directory = 'src/preload/plugin/'

export const pluginPreloadSources = [
  'src/preload/entries/pluginPreload.ts',
  ...readdirSync(new URL(`../../${directory}`, import.meta.url))
    .filter(name => name.endsWith('.ts'))
    .map(name => `${directory}${name}`)
]
