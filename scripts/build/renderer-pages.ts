/** 原生窗口按固定地址加载；只有这里需要知道每份入口 HTML 在哪个源码包。 */
import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { normalizePath, type Plugin } from 'vite'

const sources = [
  'features/shell/index.html',
  'features/quick/quick.html',
  'themes/default/chrome/orb-overlay.html',
  'features/install/install-overlay.html',
  'features/plugin-window/detached-plugin.html',
  'features/notification/notification-overlay.html',
  'features/permission/permission-guide.html',
  'themes/default/workspace/home.html',
  'features/modal/modal-overlay.html',
  'features/tray/tray.html',
  'features/droplet/droplet.html'
]

export function rendererPages(root: string): Plugin {
  const pages = sources.map(source => {
    const filename = basename(source)
    return {
      name: basename(filename, '.html'), url: `/${filename}`, sourceUrl: `/${source}`,
      entry: normalizePath(resolve(root, filename)), file: normalizePath(resolve(root, source))
    }
  })
  const byEntry = new Map(pages.map(page => [page.entry, page]))
  const byUrl = new Map(pages.map(page => [page.url, page]))

  return {
    name: 'enest:renderer-pages',
    enforce: 'pre',
    config(_config, { command }) {
      // 开发依赖扫描读取真实文件；构建用公开地址作为入口 ID，让 Vite 按最终位置生成相对资源链接。
      const input = Object.fromEntries(pages.map(page => [page.name, command === 'build' ? page.entry : page.file]))
      return { build: { rolldownOptions: { input } } }
    },
    resolveId(source, _importer, { isEntry }) {
      if (isEntry && byEntry.has(normalizePath(source))) return normalizePath(source)
    },
    load(id) {
      const page = byEntry.get(id)
      if (!page) return
      this.addWatchFile(page.file)
      return readFile(page.file, 'utf8')
    },
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        // 只改服务器内部路径；浏览器地址、查询参数和原生主帧白名单保持原样。
        if (request.url && (request.method === 'GET' || request.method === 'HEAD')) {
          const pathname = request.url.split('?', 1)[0]
          const page = byUrl.get(pathname === '/' ? '/index.html' : pathname)
          if (page) request.url = page.sourceUrl + request.url.slice(pathname.length)
        }
        next()
      })
    },
    hotUpdate({ file }) {
      if (this.environment.name !== 'client') return
      const page = pages.find(page => page.file === normalizePath(file))
      if (page) this.environment.hot.send({ type: 'full-reload', path: page.url })
    }
  }
}
