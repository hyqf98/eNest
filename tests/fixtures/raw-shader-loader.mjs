// 不经过 Vite 的 esbuild 夹具也按原文读取着色器，不替换实际材质。
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export const rawShaderLoader = {
  name: 'raw-shader-loader',
  setup(builder) {
    builder.onResolve({ filter: /\.(?:vert|frag)\?raw$/ }, ({ path, resolveDir }) => ({
      path: resolve(resolveDir, path.slice(0, -4)), namespace: 'raw-shader',
    }))
    builder.onLoad({ filter: /.*/, namespace: 'raw-shader' }, async ({ path }) => ({
      contents: await readFile(path, 'utf8'), loader: 'text',
    }))
  },
}
