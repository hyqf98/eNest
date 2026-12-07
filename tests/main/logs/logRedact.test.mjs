// 导出诊断包时的脱敏：各类密钥、邮箱、连接串与用户目录被替换，普通文本不被误伤，行号按原文计。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = ts.transpileModule(readFileSync(new URL('../../../src/main/logs/logRedact.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
/** 脱敏模块是纯函数，没有运行时依赖；直接执行即可。 */
const { redactText } = (() => {
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'process', source)(require, module, module.exports, { platform: 'darwin' })
  return module.exports
})()

const HOME = '/Users/zhangsan'

test('service tokens and JWTs are replaced as a whole', () => {
  const samples = [
    'token=ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456',
    'value=github_pat_11ABCDEFG0abcdefghijklmnopqrstuvwxyz1234567890',
    'sk-abcdefghijklmnopqrstuvwxyz0123456789',
    'sk-ant-abcdefghijklmnopqrstuvwxyz012345',
    'xoxb-123456789012-abcdefghij',
    'AIzaSyA1234567890abcdefghijklmnopqrstuv',
    'AKIAABCDEFGHIJKLMNOP',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
  ]
  for (const sample of samples) {
    const secret = sample.slice(sample.indexOf('=') + 1)
    const { text, hits } = redactText(sample, HOME)
    assert.equal(text.includes(secret), false, `${sample} 的密钥不应残留`)
    assert.deepEqual(hits.map(hit => hit.kind), ['token'])
  }
})

test('a JWT signature containing dashes and underscores is fully replaced', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
  const { text } = redactText(`auth=${jwt} end`, HOME)
  // 第三段的签名在 `-` 处不会提前结束匹配。
  assert.equal(text, 'auth=[已脱敏:令牌] end')
})

test('PEM private keys are replaced across lines', () => {
  const text = `before\n-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQ\nABCDEF\n-----END RSA PRIVATE KEY-----\nafter`
  const { text: out, hits } = redactText(text, HOME)
  assert.equal(out, 'before\n[已脱敏:私钥]\nafter')
  assert.deepEqual(hits, [{ line: 2, kind: 'private-key' }])
})

test('connection strings lose the credentials but keep the host', () => {
  const { text, hits } = redactText('postgres://admin:S3cretPw@db.example.com:5432/prod', HOME)
  assert.equal(text, 'postgres://[已脱敏]@db.example.com:5432/prod')
  assert.deepEqual(hits.map(hit => hit.kind), ['connection'])
  // 没有账号密码的地址不该被动。
  assert.equal(redactText('postgres://db.example.com:5432/prod', HOME).text, 'postgres://db.example.com:5432/prod')
})

test('named secrets keep the key and lose the value, with or without spaces in the value', () => {
  const cases = [
    ['db.password=hunter2secret', 'db.password=[已脱敏]'],
    ['"password": "correct horse battery"', '"password": "[已脱敏]"'],
    ["api_key: 'abc123def'", "api_key: '[已脱敏]'"]
  ]
  for (const [input, expected] of cases) {
    assert.equal(redactText(input, HOME).text, expected, input)
  }
})

test('an authorization header keeps the scheme and loses only the credential', () => {
  // 方案名 Bearer / Basic 不是凭据，不能被当成「命名凭据的值」替换掉。
  assert.equal(redactText('Authorization: Bearer abc123def456', HOME).text, 'Authorization: Bearer [已脱敏]')
  assert.equal(redactText('Proxy-Authorization: Basic dXNlcjpwYXNz', HOME).text, 'Proxy-Authorization: Basic [已脱敏]')
})

test('email addresses are replaced', () => {
  const { text, hits } = redactText('contact zhang.san@example.com now', HOME)
  assert.equal(text, 'contact [已脱敏:邮箱] now')
  assert.deepEqual(hits.map(hit => hit.kind), ['email'])
})

test('the home directory and sibling user folders lose only the user name', () => {
  const cases = [
    ['open /Users/zhangsan/Documents/a.txt', 'open /Users/[用户名]/Documents/a.txt'],
    ['file:///Users/lisi/Desktop/a.png', 'file:///Users/[用户名]/Desktop/a.png'],
    // 主目录作为路径结尾（后面没有分隔符）同样要替换。
    ['数据根：/Users/zhangsan', '数据根：/Users/[用户名]'],
    // 其它目录名里碰巧带 Users 字样的不动。
    ['/Volumes/Data/Users-guide/a.txt', '/Volumes/Data/Users-guide/a.txt']
  ]
  for (const [input, expected] of cases) {
    assert.equal(redactText(input, HOME).text, expected, input)
  }
})

test('a Windows home directory matches either separator', () => {
  const { redactText: redactWin } = (() => {
    const module = { exports: {} }
    new Function('require', 'module', 'exports', 'process', source)(require, module, module.exports, { platform: 'win32' })
    return module.exports
  })()
  assert.equal(redactWin('C:\\Users\\zhangsan\\Documents\\a.txt', 'C:\\Users\\zhangsan').text, 'C:\\Users\\[用户名]\\Documents\\a.txt')
  assert.equal(redactWin('C:/Users/lisi/a.txt', 'C:\\Users\\zhangsan').text, 'C:/Users/[用户名]/a.txt')
})

test('ordinary text is left alone', () => {
  const plain = [
    'tokenizer should stay intact, and passwords plural stays',
    'electron 45.0.0 node v22.22.1',
    'plugin call storage.get failed in 2300ms',
    'settings.general.notifyPosition updated',
    'request took 1200ms and returned ok'
  ]
  for (const text of plain) {
    const { text: out, hits } = redactText(text, HOME)
    assert.equal(out, text, text)
    assert.deepEqual(hits, [])
  }
})

test('line numbers count from one in the original text and are reported in order', () => {
  const text = ['first line', 'token=ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456', 'third', 'mail a@b.co', 'fifth'].join('\n')
  const { hits } = redactText(text, HOME)
  assert.deepEqual(hits, [{ line: 2, kind: 'token' }, { line: 4, kind: 'email' }])
})

test('overlapping matches are replaced once by the first matching rule', () => {
  // 令牌规则先命中整段；命名凭据规则不会再改写它剩下的部分。
  const { text } = redactText('Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz0123456789', HOME)
  assert.equal(text, 'Authorization: Bearer [已脱敏:令牌]')
  assert.equal(text.includes('[已脱敏] [已脱敏'), false)
})

test('a null or unusable home directory disables only the path rule', () => {
  for (const home of [null, '', '/', 'x']) {
    const { text, hits } = redactText('path /Users/zhangsan/a token=ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456', home)
    assert.equal(text.includes('ghp_'), false)
    assert.equal(hits.some(hit => hit.kind === 'home-path'), false)
  }
})

test('empty input yields empty output', () => {
  assert.deepEqual(redactText('', HOME), { text: '', hits: [] })
})
