// 覆盖官方和自建 GitHub 客户端的认证流选择，防止残留配置把官方凭据送往错误的交换端。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
const require = createRequire(import.meta.url)
const official = require('../../../src/main/auth/officialGithubApp.json')
function load(file, mocks, bundle) {
  const module = { exports: {} }
  const js = ts.transpileModule(readFileSync(new URL(file, new URL("../../../src/main/auth/", import.meta.url)), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', '__ENEST_AUTH__', js)(id => id === './officialGithubApp.json' ? official : mocks[id] ?? require(id), module, module.exports, bundle)
  return module.exports
}

test('release configuration requires a configured flow and rejects insecure remote exchange URLs', () => {
  const keys = ['ENEST_GITHUB_CLIENT_ID', 'ENEST_GITHUB_TOKEN_EXCHANGE_URL', 'ENEST_GITHUB_DEVICE_FLOW']
  const previous = Object.fromEntries(keys.map(k => [k, process.env[k]]))
  const app = { isPackaged: true }
  const { getGithubAuthConfig } = load('./authConfig.ts', { electron: { app } })
  try {
    for (const key of keys) delete process.env[key]
    assert.equal(getGithubAuthConfig().available, false)
    assert.match(getGithubAuthConfig().availabilityError, /尚未配置 GitHub 登录应用/)
    process.env.ENEST_GITHUB_CLIENT_ID = 'fixture'
    assert.equal(getGithubAuthConfig().available, false)
    assert.match(getGithubAuthConfig().availabilityError, /尚未配置 GitHub 授权服务/)
    for (const endpoint of ['http://remote.example/oauth', 'https://user:pass@publisher.example/oauth', 'https://publisher.example/oauth?secret=x']) {
      process.env.ENEST_GITHUB_TOKEN_EXCHANGE_URL = endpoint
      assert.equal(getGithubAuthConfig().available, false)
      assert.match(getGithubAuthConfig().availabilityError, /登录服务地址无效/)
      assert.ok(!getGithubAuthConfig().availabilityError.includes(endpoint))
    }
    process.env.ENEST_GITHUB_TOKEN_EXCHANGE_URL = 'https://publisher.example/oauth'
    assert.equal(getGithubAuthConfig().available, true)
    assert.equal(getGithubAuthConfig().availabilityError, undefined)
    process.env.ENEST_GITHUB_TOKEN_EXCHANGE_URL = 'http://127.0.0.1:8787/oauth'
    assert.equal(getGithubAuthConfig().available, false)
    app.isPackaged = false
    assert.equal(getGithubAuthConfig().available, true)
    delete process.env.ENEST_GITHUB_TOKEN_EXCHANGE_URL
    process.env.ENEST_GITHUB_DEVICE_FLOW = '1'
    assert.equal(getGithubAuthConfig().available, true)
    assert.equal(getGithubAuthConfig().availabilityError, undefined)
  } finally { for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key] } }
})

test('the official client always uses the official no-server flow, never a stale exchange or installation URL', () => {
  const keys = ['ENEST_GITHUB_CLIENT_ID', 'ENEST_GITHUB_APP_SLUG', 'ENEST_GITHUB_DEVICE_FLOW', 'ENEST_GITHUB_TOKEN_EXCHANGE_URL']
  const previous = keys.map(key => process.env[key])
  try {
    for (const key of keys) delete process.env[key]
    const { getGithubAuthConfig } = load('./authConfig.ts', { electron: { app: { isPackaged: true } } }, { githubClientId: official.clientId, githubAppSlug: official.slug, githubDeviceFlow: true })
    process.env.ENEST_GITHUB_TOKEN_EXCHANGE_URL = 'https://previous-publisher.example/exchange'
    process.env.ENEST_GITHUB_APP_SLUG = 'previous-publisher'
    process.env.ENEST_GITHUB_DEVICE_FLOW = '0'
    const config = getGithubAuthConfig()
    assert.equal(config.deviceFlow, true); assert.equal(config.available, true); assert.equal(config.exchangeUrl, '')
    assert.equal(config.installationUrl, `https://github.com/apps/${official.slug}/installations/new`)
    process.env.ENEST_GITHUB_CLIENT_ID = 'custom-id'
    assert.equal(getGithubAuthConfig().deviceFlow, false)
    assert.equal(getGithubAuthConfig().exchangeUrl, 'https://previous-publisher.example/exchange')
    delete process.env.ENEST_GITHUB_APP_SLUG
    assert.equal(getGithubAuthConfig().installationUrl, 'https://github.com/settings/installations')
  } finally { keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index] }) }
})

test('provider login returns the host configuration failure to the clickable login entry', async () => {
  const message = '此版本尚未配置 GitHub 登录应用，请联系发布方完成登录配置。'
  let calls = 0
  const api = load('./accountAuthService.ts', {
    './authConfig': { getGithubAuthConfig: () => ({ available: false, availabilityError: message }) },
    './githubAuthService': { getProfileUser: () => null, getGithubLoginSession: () => null, getGithubCredentialNotice: () => undefined, isLoginPolling: () => false,
      startGithubLogin: async () => { calls++; throw new Error(message) }, cancelGithubLogin() {}, logoutGithub() {} },
  })
  assert.equal(api.getAccountState().providers[0].available, false)
  assert.deepEqual(await api.loginAccount('github'), { ok: false, error: message })
  assert.equal(calls, 1)
  assert.equal(api.getAccountState().pendingProviderId, null)
})

test('provider registry restores pending session and rejects inherited or unknown provider IDs', async () => {
  const session = { mode: 'web', verificationUri: 'https://github.com/login/oauth/authorize', expiresInSeconds: 120 }
  let calls = 0
  const api = load('./accountAuthService.ts', {
    './authConfig': { getGithubAuthConfig: () => ({ available: true }) },
    './githubAuthService': { getProfileUser: () => null, getGithubLoginSession: () => session, getGithubCredentialNotice: () => undefined, isLoginPolling: () => true,
      startGithubLogin: async () => { calls++; return session }, cancelGithubLogin() {}, logoutGithub() {} },
  })
  const state = api.getAccountState()
  assert.equal(state.pendingProviderId, 'github')
  assert.deepEqual(state.session, session)
  assert.deepEqual(state.providers, [{ id: 'github', name: 'GitHub', available: true }])
  for (const id of ['__proto__', 'constructor', 'other', {}, null]) {
    assert.equal((await api.loginAccount(id)).ok, false)
    assert.throws(() => api.logoutAccount(id), /不支持/)
    assert.throws(() => api.cancelAccountLogin(id), /不支持/)
  }
  assert.equal(calls, 0)
  assert.deepEqual(await api.loginAccount('github'), { ok: true, data: session })
  assert.equal(calls, 1)
})
