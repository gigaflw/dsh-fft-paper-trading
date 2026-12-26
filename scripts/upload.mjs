#!/usr/bin/env node
/**
 * Publish one release artifact to GitHub Release or npm.
 *
 * The artifact is the self-contained tarball that `pnpm run pack:npm` archives
 * under `releases/`; its version comes from package.json. Every channel is
 * idempotent per version: an already published file is kept and only its
 * release link is (re)wired, so a half-finished release can be re-run.
 * Re-packing the same version is not supported — bump the version instead.
 *
 * Usage:
 *   node scripts/upload.mjs [--github] [--npm] [options]
 *
 * Channels:
 *   --github   GitHub Release asset (creates the release as a draft when it is
 *              missing, uploads, then publishes it). Uses the `gh` CLI and the
 *              `github` git remote.
 *   --npm      `npm publish` to registry.npmjs.org with public access.
 *              Credentials come from the caller's npm environment (for a
 *              private userconfig, export NPM_CONFIG_USERCONFIG first).
 *
 * Options:
 *   --version <X.Y.Z>   Version to publish (default: package.json version)
 *   --tag <vX.Y.Z>      Release tag (default: v<version>; the tag must exist)
 *   --file <path>       Artifact (default: releases/<scope-name>-<version>.tgz)
 *   --notes <path>      Release notes (default: the matching CHANGELOG.md section)
 *   --dry-run           Print the plan without calling any API
 *   -h, --help          Print this help
 *
 * A slow uplink can be sent through a proxy with the usual curl/npm
 * environment variables (`HTTPS_PROXY=...`); the script inherits the caller's
 * environment for every external command.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptPath = fileURLToPath(import.meta.url)
const repoRoot = resolve(dirname(scriptPath), '..')
const argv = process.argv.slice(2)
const flag = name => argv.includes(`--${name}`)
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`)
  return at === -1 ? fallback : argv[at + 1]
}

if (flag('help') || flag('h')) {
  const lines = readFileSync(scriptPath, 'utf8').split('\n')
  const start = lines.findIndex(line => line.trim() === '/**') + 1
  const end = lines.findIndex(line => line.trim() === '*/')
  console.log(lines.slice(start, end).map(line => line.replace(/^ \* ?/u, '')).join('\n').trim())
  process.exit(0)
}

const fail = message => { throw new Error(message) }
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: repoRoot, encoding: 'utf8', ...options })
  if (result.error) fail(`${command} could not start: ${result.error.message}`)
  if (result.status !== 0) fail(`${command} ${args.join(' ')} failed:\n${result.stdout ?? ''}${result.stderr ?? ''}`)
  return result
}
const capture = (command, args) => run(command, args).stdout.trim()

/** `owner/repo` of a git remote, or undefined when it is not configured. */
const remoteRepo = name => {
  try {
    const url = capture('git', ['remote', 'get-url', name])
    return /[:/]([^/:]+\/[^/]+?)(?:\.git)?$/u.exec(url)?.[1]
  } catch {
    return undefined
  }
}

/** The artifact name `pnpm pack` gives a scoped package. */
const artifactName = (name, version) => `${name.replace(/^@/u, '').replace(/\//gu, '-')}-${version}.tgz`

/** Absolute path of the release notes; the renderer is shared with the release workflow. */
const notesPath = (tag, version, custom, artifact) => {
  if (custom !== undefined) return resolve(repoRoot, custom)
  const dir = join(repoRoot, 'build')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `release-notes-${tag}.md`)
  const notes = execFileSync(process.execPath, [
    join(repoRoot, 'scripts', 'release-notes.mjs'),
    '--version', version,
    '--tag', tag,
    '--artifact', artifact,
  ], { encoding: 'utf8' })
  writeFileSync(path, notes)
  return path
}

const uploadGithub = ({ file, version, tag, notes, dryRun }) => {
  const repo = remoteRepo('github')
  if (repo === undefined) fail('the `github` git remote is not configured')
  const state = (() => {
    const result = spawnSync('gh', ['release', 'view', tag, '--repo', repo, '--json', 'isDraft,url'], { cwd: repoRoot, encoding: 'utf8' })
    if (result.status !== 0) return undefined
    return JSON.parse(result.stdout)
  })()

  if (dryRun) {
    console.log(`[github] would ${state === undefined ? 'create a draft release and ' : ''}upload ${file} to ${repo} ${tag}${state?.isDraft === true ? ', then publish it' : ''}`)
    return
  }

  const tagRefs = run('git', ['ls-remote', '--tags', 'github', `refs/tags/${tag}`]).stdout.trim()
  if (tagRefs === '') fail(`tag ${tag} is not on the github remote; push the mirrored commit as the tag first`)
  if (state === undefined) {
    run('gh', ['release', 'create', tag, '--repo', repo, '--title', tag, '--verify-tag', '--draft', '--notes-file', notes])
  }
  run('gh', ['release', 'upload', tag, file, '--repo', repo, '--clobber'])
  if (state === undefined || state.isDraft === true) {
    run('gh', ['release', 'edit', tag, '--repo', repo, '--draft=false'])
  }
  const url = capture('gh', ['release', 'view', tag, '--repo', repo, '--json', 'url', '--jq', '.url'])
  console.log(`[github] release ${tag}: ${url}`)
}

const uploadNpm = ({ file, name, version, dryRun }) => {
  const registry = 'https://registry.npmjs.org/'
  const view = spawnSync('npm', ['view', `${name}@${version}`, 'version', '--registry', registry], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  const published = view.status === 0 && view.stdout.trim() !== ''
  if (dryRun) {
    console.log(`[npm] would ${published ? 'skip (already published)' : 'publish'} ${name}@${version} to ${registry}`)
    return
  }
  if (published) fail(`${name}@${version} is already on npm; bump the version instead of re-packing`)
  run('npm', ['publish', file, '--registry', registry, '--access', 'public'], { stdio: 'inherit' })
  console.log(`[npm] ${name}@${version}: https://www.npmjs.com/package/${name}/v/${version}`)
}

const main = () => {
  const manifest = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  const version = option('version', manifest.version)
  const tag = option('tag', `v${version}`)
  const file = resolve(repoRoot, option('file', join('releases', artifactName(manifest.name, version))))
  if (!existsSync(file)) fail(`artifact not found: ${file}（先运行 pnpm run pack:npm）`)
  const notes = notesPath(tag, version, option('notes', undefined), file)
  const dryRun = flag('dry-run')

  const channels = [flag('github') ? 'github' : undefined, flag('npm') ? 'npm' : undefined].filter(Boolean)
  if (channels.length === 0) fail('pick at least one channel: --github or --npm')

  console.log(`[upload] ${manifest.name}@${version}, artifact ${file}`)
  for (const channel of channels) {
    if (channel === 'github') uploadGithub({ file, version, tag, notes, dryRun })
    if (channel === 'npm') uploadNpm({ file, name: manifest.name, version, dryRun })
  }
}

try {
  main()
} catch (error) {
  console.error(`upload: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
