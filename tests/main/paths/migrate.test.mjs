// 来源归属不能靠目录名或数据库可读性推断；提交导入必须可重入且保留源数据。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { build } from 'esbuild'

const output = await build({ entryPoints: ['src/main/paths/migrate.ts'], tsconfig: 'tsconfig.node.json', bundle: true, write: false, format: 'esm', platform: 'node' })
const { migrateLegacyRoot } = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].text).toString('base64'))

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'enest-migrate-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'eNest'), target = join(root, '.eNest'), userData = join(root, 'userData')
  await mkdir(source)
  const mark = (from = userData) => writeFile(join(source, '.migrated'), JSON.stringify({ from, migratedAt: new Date().toISOString() }))
  return { source, target, userData, mark, migrate: () => migrateLegacyRoot(source, target, userData) }
}

test('a name, valid database, or marker from a different profile does not establish ownership', async context => {
  const { source, target, mark, migrate } = await fixture(context)
  await mkdir(join(source, 'data'))
  const db = new DatabaseSync(join(source, 'data/enest.db'))
  db.exec('CREATE TABLE notes(value TEXT)'); db.close()
  assert.equal(await migrate(), 'skipped')
  await mark(join(source, 'other-profile'))
  assert.equal(await migrate(), 'skipped')
  await writeFile(join(source, '.migrated'), '{}')
  assert.equal(await migrate(), 'skipped')
  await mark()
  await assert.rejects(migrate(), /KV 表/)
  assert.equal(existsSync(target), false)
  assert.equal(existsSync(join(source, 'data/enest.db')), true)
})

test('a verified first import commits once, preserves the original and ignores unrelated files', async context => {
  const { source, target, mark, migrate } = await fixture(context)
  await mark()
  await writeFile(join(source, 'settings.json'), '{}')
  await writeFile(join(source, 'personal.txt'), 'unrelated')
  assert.equal(await migrate(), 'imported')
  assert.equal(await readFile(join(target, 'settings.json'), 'utf8'), '{}')
  assert.equal(await readFile(join(source, 'personal.txt'), 'utf8'), 'unrelated')
  assert.equal(existsSync(join(target, 'personal.txt')), false)
  await rm(join(target, 'settings.json'))
  assert.equal(await migrate(), 'skipped')
  assert.equal(existsSync(join(target, 'settings.json')), false)
})

test('an existing profile keeps its settings and database separate from the legacy snapshot', async context => {
  const { source, target, mark, migrate } = await fixture(context)
  await mark()
  await mkdir(join(source, 'data'))
  const db = new DatabaseSync(join(source, 'data/enest.db'))
  db.exec('CREATE TABLE kv(key TEXT PRIMARY KEY, value TEXT)'); db.close()
  await mkdir(target)
  await writeFile(join(target, 'settings.json'), '{"general":{"dataRoot":"custom"}}')
  await writeFile(join(source, 'settings.json'), '{}')
  assert.equal(await migrate(), 'archived')
  assert.equal(existsSync(join(target, 'data/enest.db')), false)
  const archive = join(target, 'migration-imports', 'legacy-root')
  assert.equal(await readFile(join(archive, 'settings.json'), 'utf8'), '{}')
  assert.deepEqual(await readFile(join(archive, 'data/enest.db')), await readFile(join(source, 'data/enest.db')))
  assert.equal(JSON.parse(await readFile(join(target, 'settings.json'), 'utf8')).general.dataRoot, 'custom')
  assert.equal(await migrate(), 'skipped')
})

test('a malformed database or linked source never publishes a partial snapshot', async context => {
  const { source, target, mark, migrate } = await fixture(context)
  await mark()
  await mkdir(join(source, 'data'))
  await writeFile(join(source, 'data/enest.db'), 'invalid database')
  await assert.rejects(migrate())
  assert.equal(existsSync(target), false)
  await rm(join(source, 'data/enest.db'))
  await symlink(join(source, '.migrated'), join(source, 'data', 'link'))
  await assert.rejects(migrate(), /链接/)
  assert.equal(existsSync(target), false)
  assert.deepEqual((await readdir(source)).sort(), ['.migrated', 'data'])
})
