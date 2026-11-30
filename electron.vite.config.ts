/**
 * electron.vite.config — 构建配置
 * 别名：@main → src/main，@preload → src/preload，@renderer → src/renderer，@shared → src/shared，@test → tests
 * 与 tsconfig.node.json / tsconfig.web.json 的 paths 保持一致。
 */
import { defineConfig } from 'electron-vite'
import { build as buildVite, loadEnv, type Plugin } from 'vite'
import officialGithubApp from './src/main/auth/officialGithubApp.json'
import { PROJECT_DATA_DIR_NAME } from './src/shared/shell/application'
import react from '@vitejs/plugin-react'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const r = (...p: string[]) => resolve(process.cwd(), ...p)
const preloadEntry = (name: string) => r(`src/preload/entries/${name}.ts`)

/** main / preload / renderer 共用的路径别名 */
const sharedAlias = {
  '@main': r('src/main'),
  '@preload': r('src/preload'),
  '@renderer': r('src/renderer'),
  '@shared': r('src/shared'),
  '@test': r('tests')
}

/** 开发态 Vite 端口：避开 5173 等常用端口，减少与其它 vite/工具冲突 */
const DEV_RENDERER_PORT = 27319

/** A development-only entry, never an input of the production renderer build. */
function browserPreview(): Plugin {
  return {
    name: 'enest:browser-preview',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (!/^\/preview(?:\/|\/index\.html)?(?:\?|$)/.test(request.url ?? '')) return next()
        try {
          const entry = '/@fs/' + r('tests/fixtures/browser-preview/main.tsx').replace(/\\/g, '/')
          const source = await readFile(r('tests/fixtures/browser-preview/index.html'), 'utf8')
          const html = await server.transformIndexHtml('/preview/index.html', source.replace('./main.tsx', entry), request.url)
          response.statusCode = 200
          response.setHeader('Content-Type', 'text/html; charset=utf-8')
          response.setHeader('Cache-Control', 'no-store')
          response.end(html)
        } catch (error) { next(error) }
      })
    }
  }
}

/** Sandboxed windows only support a self-contained CommonJS preload. */
function sandboxedPreloads(production: boolean): Plugin {
  const entries = ['shellPreload', 'quickPreload', 'railPreload', 'dockPreload', 'pluginPreload', 'backgroundPreload', 'auxiliaryPreload', 'detachedPluginPreload', 'installPreload', 'notificationPreload', 'homePreload', 'modalPreload', 'themeChromePreload']
  return {
    name: 'enest:sandboxed-preloads',
    async generateBundle(_options, bundle) {
      // Multi-entry bundling emits shared chunks that sandboxed require cannot load.
      for (const [name, file] of Object.entries(bundle)) if (file.type === 'chunk') delete bundle[name]
      for (const name of entries) {
        const watch = (id: string) => this.addWatchFile(id)
        const result = await buildVite({
          configFile: false,
          publicDir: false,
          logLevel: 'silent',
          resolve: { alias: sharedAlias },
          plugins: [{
            name: 'enest:watch-sandboxed-preload',
            moduleParsed(module) { if (!module.id.startsWith('\0')) watch(module.id) }
          }],
          build: {
            write: false,
            minify: production ? 'oxc' : false,
            target: 'node22',
            lib: { entry: preloadEntry(name), formats: ['cjs'], fileName: () => `${name}.cjs` },
            rolldownOptions: { external: ['electron'], output: { codeSplitting: false } }
          }
        })
        for (const output of Array.isArray(result) ? result : [result]) {
          if (!('output' in output)) throw new Error(`Missing sandboxed preload output: ${name}`)
          for (const file of output.output) {
            this.emitFile({ type: 'asset', fileName: file.fileName, source: file.type === 'chunk' ? file.code : file.source })
          }
        }
      }
    }
  }
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'ENEST_'), ...process.env }
  const clientId = env.ENEST_GITHUB_CLIENT_ID?.trim() || officialGithubApp.clientId
  const official = clientId === officialGithubApp.clientId
  return {
  main: {
    define: {
      __ENEST_AUTH__: JSON.stringify({
        githubClientId: clientId,
        githubAppSlug: official ? officialGithubApp.slug : env.ENEST_GITHUB_APP_SLUG || '',
        githubTokenExchangeUrl: official ? '' : env.ENEST_GITHUB_TOKEN_EXCHANGE_URL || '',
        githubDeviceFlow: official || env.ENEST_GITHUB_DEVICE_FLOW === '1',
      }),
    },
    // electron-vite 6 externalizes dependencies and injects AST-positioned ESM shims.
    resolve: {
      alias: sharedAlias
    },
    build: {
      minify: mode === 'production' ? 'oxc' : false,
      rolldownOptions: {
        input: {
          index: r('src/main/index.ts'),
          pluginInstallWorker: r('src/main/plugin/pluginInstallWorker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [sandboxedPreloads(mode === 'production')],
    resolve: {
      alias: sharedAlias
    },
    build: {
      rolldownOptions: {
        input: {
          shellPreload: preloadEntry('shellPreload'),
          detachedPluginPreload: preloadEntry('detachedPluginPreload'),
          pluginPreload: preloadEntry('pluginPreload')
        }
      }
    }
  },
  renderer: {
    plugins: [react(), browserPreview()],
    resolve: {
      alias: sharedAlias
    },
    root: r('src/renderer'),
    server: {
      port: DEV_RENDERER_PORT,
      strictPort: true,
      host: '127.0.0.1',
      fs: {
        strict: true,
        deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', `**/${PROJECT_DATA_DIR_NAME}`, `**/${PROJECT_DATA_DIR_NAME}/**`]
      },
      watch: { ignored: [`**/${PROJECT_DATA_DIR_NAME}/**`] }
    },
    build: {
      // The Electron preset disables minification unless explicitly enabled.
      minify: mode === 'production' ? 'oxc' : false,
      rolldownOptions: {
        input: {
          index: r('src/renderer/index.html'),
          quick: r('src/renderer/quick.html'),
          'orb-overlay': r('src/renderer/orb-overlay.html'),
          'install-overlay': r('src/renderer/install-overlay.html'),
          'detached-plugin': r('src/renderer/detached-plugin.html'),
          'notification-overlay': r('src/renderer/notification-overlay.html'),
          'home': r('src/renderer/home.html'),
          'modal-overlay': r('src/renderer/modal-overlay.html')
        }
      }
    }
  }
  }
})
