#!/usr/bin/env node
// 从 CHANGELOG.md 取出指定版本的小节，作为发布页正文。
// 用法：node scripts/packaging/release-notes.mjs <版本号> [输出文件]
// 省略输出文件时把正文写到标准输出。
//
// 为什么要单独一个脚本：GitHub 自动生成的发行说明只会列「合并的合并请求」，
// 本仓库的提交直接推到 main，没有合并请求，自动说明就退化成一行全量对比链接。
// 读不到对应版本时直接失败，不让发布页带着空正文发出去。
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const [, , version, outputFile] = process.argv
if (!version) {
  console.error('用法：node scripts/packaging/release-notes.mjs <版本号> [输出文件]')
  process.exit(2)
}

const source = readFileSync(resolve('CHANGELOG.md'), 'utf8')
// 「格式约定」及其后内容是给维护者看的，不进发布页。
const publicPart = source.split(/^## 格式约定\s*$/m)[0] ?? ''
const heading = new RegExp(`^## ${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(—|-|–)?\\s*(\\d{4}-\\d{2}-\\d{2})?\\s*$`, 'm')
const match = publicPart.match(heading)
if (!match) {
  console.error(`CHANGELOG.md 里没有找到「## ${version} — 日期」这一节。发布前请先补上。`)
  process.exit(1)
}

const start = match.index + match[0].length
const rest = publicPart.slice(start)
// 止于下一个版本小节，或第一条维护者注释（<!-- … -->），以先出现的为准。
const nextVersion = rest.search(/^## /m)
const firstComment = rest.search(/<!--/)
const stops = [nextVersion, firstComment].filter(index => index !== -1)
const body = (stops.length ? rest.slice(0, Math.min(...stops)) : rest).trim()
if (!body) {
  console.error(`CHANGELOG.md 的「${version}」小节是空的。`)
  process.exit(1)
}

if (outputFile) writeFileSync(outputFile, body + '\n')
else process.stdout.write(body + '\n')
