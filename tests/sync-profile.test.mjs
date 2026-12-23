import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..')
const script = join(repoRoot, 'scripts', 'sync-profile.mjs')
const repoPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
const privateOption = existsSync(script) ? {} : { skip: 'sync-profile.mjs is a private dev helper excluded from the public mirror' }

function makeProfile({ withTarget = true, bundles = ['@dsh-ft/finance-all-in-one'], deps = { '@dsh-ft/finance-all-in-one': '1.5.1' } } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-sync-profile-'))
  const profile = join(root, 'profile')
  const target = join(profile, 'node_modules', '@dsh-ft', 'dsh-fft-paper-trading')
  const faio = join(profile, 'node_modules', '@dsh-ft', 'finance-all-in-one')
  mkdirSync(faio, { recursive: true })
  writeFileSync(join(faio, 'package.json'), JSON.stringify({ name: '@dsh-ft/finance-all-in-one', version: '1.5.1' }))
  const manifest = { name: 'fixture-profile', private: true, dsh: { profile: { bundles } }, dependencies: deps }
  writeFileSync(join(profile, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  writeFileSync(join(profile, 'cordis.patch.yml'), '# fixture patch\n')
  if (withTarget) {
    mkdirSync(join(target, 'lib'), { recursive: true })
    writeFileSync(join(target, 'package.json'), JSON.stringify({ name: '@dsh-ft/dsh-fft-paper-trading', version: '0.0.0-old' }))
    writeFileSync(join(target, 'lib', 'client.js'), 'old-client-bundle')
    writeFileSync(join(target, 'stale-only-in-old-package.txt'), 'remove me')
    const nested = join(target, 'node_modules', '@dsh-ft', 'dsh-fft-settings')
    mkdirSync(nested, { recursive: true })
    writeFileSync(join(nested, 'package.json'), JSON.stringify({ name: '@dsh-ft/dsh-fft-settings', version: '9.9.9-nested' }))
  }
  return { root, profile, target }
}

function runSync(profile) {
  return spawnSync(process.execPath, [script, '--profile-dir', profile, '--no-build'], { encoding: 'utf8' })
}

test('sync-profile: overrides only the installed package and leaves the FAIO profile manifest untouched', privateOption, () => {
  const fixture = makeProfile()
  try {
    const manifestBefore = readFileSync(join(fixture.profile, 'package.json'))
    const patchBefore = readFileSync(join(fixture.profile, 'cordis.patch.yml'))
    const faioBefore = readFileSync(join(fixture.profile, 'node_modules', '@dsh-ft', 'finance-all-in-one', 'package.json'))
    const result = runSync(fixture.profile)
    assert.equal(result.status, 0, result.stderr)
    // The profile layer is never rewritten: no bundle/dependency additions.
    assert.deepEqual(readFileSync(join(fixture.profile, 'package.json')), manifestBefore)
    assert.deepEqual(readFileSync(join(fixture.profile, 'cordis.patch.yml')), patchBefore)
    assert.deepEqual(readFileSync(join(fixture.profile, 'node_modules', '@dsh-ft', 'finance-all-in-one', 'package.json')), faioBefore)
    // Installed package is our local build, as a real directory.
    assert.equal(lstatSync(fixture.target).isSymbolicLink(), false)
    const installed = JSON.parse(readFileSync(join(fixture.target, 'package.json'), 'utf8'))
    assert.equal(installed.name, repoPkg.name)
    assert.equal(installed.version, repoPkg.version)
    assert.deepEqual(readFileSync(join(fixture.target, 'lib', 'client.js')), readFileSync(join(repoRoot, 'lib', 'client.js')))
    assert.equal(existsSync(join(fixture.target, 'lib', 'index.js')), true)
    // Old-only files are gone; nested runtime dependency from the installed package is preserved.
    assert.equal(existsSync(join(fixture.target, 'stale-only-in-old-package.txt')), false)
    const nested = JSON.parse(readFileSync(join(fixture.target, 'node_modules', '@dsh-ft', 'dsh-fft-settings', 'package.json'), 'utf8'))
    assert.equal(nested.version, '9.9.9-nested')
    // The replaced package is backed up, including removed old files, and staging is cleaned.
    const vendor = readdirSync(join(fixture.profile, 'vendor'))
    const backups = vendor.filter(name => name.startsWith('dsh-fft-paper-trading-backup-'))
    assert.equal(backups.length, 1)
    assert.equal(vendor.some(name => name.startsWith('.dsh-fft-paper-trading-stage-')), false)
    const backup = join(fixture.profile, 'vendor', backups[0])
    assert.equal(JSON.parse(readFileSync(join(backup, 'package.json'), 'utf8')).version, '0.0.0-old')
    assert.equal(readFileSync(join(backup, 'lib', 'client.js'), 'utf8'), 'old-client-bundle')
    assert.equal(existsSync(join(backup, 'stale-only-in-old-package.txt')), true)
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('sync-profile: refuses a FAIO profile that still has the legacy separate bundle/link entry', privateOption, () => {
  const fixture = makeProfile({
    bundles: ['@dsh-ft/finance-all-in-one', '@dsh-ft/dsh-fft-paper-trading'],
    deps: { '@dsh-ft/finance-all-in-one': '1.5.1', '@dsh-ft/dsh-fft-paper-trading': 'link:/tmp/paper-trading' },
  })
  try {
    const manifestBefore = readFileSync(join(fixture.profile, 'package.json'))
    const clientBefore = readFileSync(join(fixture.target, 'lib', 'client.js'))
    const result = runSync(fixture.profile)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /重复挂载|旧版 sync-profile/)
    assert.deepEqual(readFileSync(join(fixture.profile, 'package.json')), manifestBefore)
    assert.deepEqual(readFileSync(join(fixture.target, 'lib', 'client.js')), clientBefore)
    assert.equal(existsSync(join(fixture.profile, 'vendor')), false)
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('sync-profile: refuses to install into a profile that has no installed paper-trading package', privateOption, () => {
  const fixture = makeProfile({ withTarget: false })
  try {
    const manifestBefore = readFileSync(join(fixture.profile, 'package.json'))
    const result = runSync(fixture.profile)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /没有已安装|不会修改 profile/)
    assert.deepEqual(readFileSync(join(fixture.profile, 'package.json')), manifestBefore)
    assert.equal(existsSync(join(fixture.profile, 'node_modules', '@dsh-ft', 'dsh-fft-paper-trading')), false)
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})
