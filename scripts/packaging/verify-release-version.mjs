#!/usr/bin/env node
// 发版前的版本校验：版本号四处一致、不低于仓库里已有的最高标签、更新日志有对应小节。
// 用法：node scripts/packaging/verify-release-version.mjs
// 只在由 v* 标签触发的构建里要求标签一致；手动构建不带标签时跳过标签相关的两项。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..')
const read = file => JSON.parse(readFileSync(resolve(root, file), 'utf8'))
const pkg = read('package.json')
const lock = read('package-lock.json')
const problems = []

/** 三段版本比较：只比数字段，预发布后缀按「有后缀的更早」处理。 */
function compareVersions(left, right) {
  const parse = value => String(value).replace(/^v/, '').split('+')[0].split('-')
  const [leftCore, leftPre] = parse(left), [rightCore, rightPre] = parse(right)
  const leftParts = leftCore.split('.').map(part => Number.parseInt(part, 10) || 0)
  const rightParts = rightCore.split('.').map(part => Number.parseInt(part, 10) || 0)
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const diff = (leftParts[index] ?? 0) - (rightParts[index] ?? 0)
    if (diff) return diff
  }
  if (!leftPre || !rightPre) return Number(!leftPre) - Number(!rightPre)
  return leftPre < rightPre ? -1 : leftPre > rightPre ? 1 : 0
}

// 1. 版本号四处一致
if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) {
  problems.push(`package.json 是 ${pkg.version}，package-lock.json 是 ${lock.version} / ${lock.packages?.['']?.version}`)
}
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/.test(pkg.version)) {
  problems.push(`版本号 ${pkg.version} 不是「主版本.次版本.修订号」三段格式`)
}

// 2. 不低于仓库里已有的最高标签
// 宿主更新从 releases/latest 取版本，latest 认最近一次发布、不比版本号大小。
// 版本回头会让 latest 指到旧包，所有用户被引到旧版本。
// 只在标签构建时比较：手动构建不是发版，版本号还没升是正常的。
const releaseRef = process.env.RELEASE_REF || ''
const isTagBuild = releaseRef.startsWith('refs/tags/')
let tags = []
try {
  tags = execFileSync('git', ['tag', '--list', 'v*', '--sort=-v:refname'], { cwd: root, encoding: 'utf8' })
    .split('\n').map(tag => tag.trim()).filter(Boolean)
} catch {
  // 浅克隆可能没有标签。拿不到标签时不做这一项比较，由发布阶段的标签校验兜底。
}
const tagBuildVersion = isTagBuild ? releaseRef.slice('refs/tags/v'.length) : ''
if (isTagBuild && tagBuildVersion !== pkg.version) {
  problems.push(`标签 ${releaseRef} 和 package.json 的版本 ${pkg.version} 不一致`)
}
// 本次标签本身也算已存在的标签，比较时排除它。
const highest = tags.map(tag => tag.slice(1)).filter(version => version !== tagBuildVersion)[0]
if (isTagBuild && highest && compareVersions(pkg.version, highest) <= 0) {
  problems.push(`版本 ${pkg.version} 不高于已有标签 v${highest}。版本只能往前加，latest 才会指向最新包`)
}

// 3. 更新日志有本次版本的小节且非空
// 发布页正文从这里取；缺失时构建到最后才失败，不如现在就拦。
const changelog = readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8').split(/^## 格式约定\s*$/m)[0] ?? ''
const escaped = pkg.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const heading = new RegExp(`^## ${escaped}\\s*(—|-|–)?\\s*(\\d{4}-\\d{2}-\\d{2})?\\s*$`, 'm')
const match = changelog.match(heading)
if (!match) {
  problems.push(`CHANGELOG.md 里没有「## ${pkg.version} — 日期」这一节`)
} else {
  const rest = changelog.slice(match.index + match[0].length)
  const stops = [rest.search(/^## /m), rest.search(/<!--/)].filter(index => index !== -1)
  const body = (stops.length ? rest.slice(0, Math.min(...stops)) : rest).trim()
  if (!body) problems.push(`CHANGELOG.md 的「${pkg.version}」小节是空的`)
}

if (problems.length) {
  console.error('发版校验未通过：')
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}
const comparison = !isTagBuild ? '（手动构建，未比较历史标签）'
  : highest ? `，高于已有标签 v${highest}` : '，仓库里还没有其它版本标签'
console.log(`版本校验通过：${pkg.version}${comparison}`)
