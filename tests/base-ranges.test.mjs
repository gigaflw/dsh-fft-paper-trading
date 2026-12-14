/**
 * 共享底座按 registry 下界消费（`>=`），不用 caret。
 *
 * 为什么值得一条门禁：paper 与聚合包同装时，这两个包和 paper 是**同一个
 * importer 的依赖**，pnpm 只解析出一个「同时满足全部声明」的版本。caret 的
 * `^0.7.3` 把上限钉在 0.8 之前，于是整个聚合包停在这个小版本上——2026-12-14
 * 实测：设置页 0.8.0 已发布，`minimumReleaseAge` 设为 0 时依赖树仍解析到设置页
 * 0.7.4，把这条声明改成 `>=0.7.3` 后才选到 0.8.0。这条约束不会随发布时间自愈，
 * 网关新基址这类修复就进不来。
 *
 * 与工作区口径一致：`@deepseek-ai/*` 才是 peer；`@dsh-ft/*` 与 kline 一律下界。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'))

test('shared bases are consumed as registry lower bounds, never caret pins', () => {
  for (const name of ['@dsh-ft/dsh-fft-settings', '@dsh-ft/dsh-fft-ftshare', '@ftshare-lab/dsh-kline']) {
    const spec = manifest.dependencies?.[name]
    assert.match(spec ?? '', /^>=\d+\.\d+\.\d+$/u, `${name} 必须写 registry 下界（>=x.y.z），实际 ${spec ?? '(未声明)'}`)
  }
})
