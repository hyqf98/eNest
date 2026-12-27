/**
 * electron.vite.config — 构建配置
 * 别名：@main → src/main，@preload → src/preload，@renderer → src/renderer，@shared → src/shared，@test → tests
 * 与 tsconfig.node.json / tsconfig.web.json 的 paths 保持一致。
 */
import { defineConfig } from 'electron-vite'
import { build as buildVite, loadEnv, type Plugin } from 'vite'
import { rendererPages } from './scripts/build/renderer-pages'
import officialGithubApp from './src/main/auth/officialGithubApp.json'
import type manifestSchema from './src/shared/plugin/schemas/plugin-manifest.schema.json'
import { PROJECT_DATA_DIR_NAME } from './src/shared/shell/application'
import react from '@vitejs/plugin-react'
import Ajv2020 from 'ajv/dist/2020.js'
import standaloneCode from 'ajv/dist/standalone/index.js'
import { transform } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const r = (...p: string[]) => resolve(process.cwd(), ...p)
const rendererRoot = r('src/renderer')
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

/** 只预编译宿主随包发布的固定清单规则，插件自定义的工具规则仍在运行时隔离校验。 */
function pluginManifestValidator(): Plugin {
  const fileName = 'pluginManifest.cjs'
  const path = r('src/shared/plugin/schemas/plugin-manifest.schema.json')
  const readRules = async (): Promise<typeof manifestSchema> => JSON.parse(await readFile(path, 'utf8'))
  let rules: typeof manifestSchema | undefined
  return {
    name: 'enest:plugin-manifest',
    async config(config) {
      const define: Record<string, string> = { __ENEST_MANIFEST_VALIDATOR__: JSON.stringify(`out/main/${fileName}`) }
      // 普通构建与校验器共用同一份清单。监听时沿用源文件导入，让规则变动能触发重新编译。
      if (!config.build?.watch) {
        rules = await readRules()
        const { id, version } = rules.properties
        define.__ENEST_PACKAGE_IDENTITY__ = JSON.stringify({ id, version })
      }
      return { define }
    },
    async buildStart() {
      this.addWatchFile(path)
      // 清单多处引用同一条规则，生成共享校验函数，避免把规则逐处展开。
      const compiler = new Ajv2020({ allErrors: true, strict: false, inlineRefs: false, code: { source: true } })
      const source = standaloneCode(compiler, compiler.compile(rules ?? await readRules()))
      const { code } = await transform(source, { minify: true, target: 'node22' })
      this.emitFile({ type: 'asset', fileName, source: code })
    }
  }
}

/** 浏览器预览仅作为开发服务器中间件挂载，不列入生产 renderer 的构建入口。 */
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

/** 沙箱中的 preload 不能加载其他本地代码块，每个窗口入口须独立打成一个 CJS 文件。 */
function sandboxedPreloads(production: boolean): Plugin {
  // pluginPreload 直接使用外层构建产物。其余入口独立构建，两项一组以限制并发占用。
  const entries = ['shellPreload', 'quickPreload', 'railPreload', 'dockPreload', 'backgroundPreload', 'auxiliaryPreload', 'detachedPluginPreload', 'installPreload', 'notificationPreload', 'permissionGuidePreload', 'homePreload', 'modalPreload', 'themeChromePreload', 'trayPreload', 'dropletPreload']
  return {
    name: 'enest:sandboxed-preloads',
    async generateBundle(_options, bundle) {
      const plugin = bundle['pluginPreload.cjs']
      if (plugin?.type !== 'chunk' || plugin.imports.some(id => id !== 'electron') || plugin.dynamicImports.length) {
        throw new Error('Plugin preload must be a self-contained CommonJS entry')
      }
      const watch = (id: string) => this.addWatchFile(id)
      const buildEntry = async (name: string) => {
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
      const concurrency = 2
      for (let start = 0; start < entries.length; start += concurrency) {
        await Promise.all(entries.slice(start, start + concurrency).map(buildEntry))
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
    plugins: mode === 'production' ? [pluginManifestValidator()] : [],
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
      target: 'node22',
      minify: mode === 'production' ? 'oxc' : false,
      rolldownOptions: {
        input: { pluginPreload: preloadEntry('pluginPreload') },
        output: { format: 'cjs', entryFileNames: '[name].cjs', codeSplitting: false }
      }
    }
  },
  renderer: {
    plugins: [rendererPages(rendererRoot), react(), browserPreview()],
    resolve: {
      alias: sharedAlias
    },
    root: rendererRoot,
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
      minify: mode === 'production' ? 'oxc' : false
    }
  }
  }
})
