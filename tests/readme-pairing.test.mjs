import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkPair,
  corpusSources,
  pairPaths,
  pairViolations,
  sourceOfArgument,
  structureViolations,
} from '../scripts/verify-translation-pairing.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scriptPath = resolve(repoRoot, 'scripts/verify-translation-pairing.mjs')

const ZH = '# 标题\n\n中文 | [English](README.en.md)\n\n简介。\n\n## 用法\n\n- 一\n- 二\n'
const EN = '# Title\n\n[中文](README.md) | English\n\nIntro.\n\n## Usage\n\n- one\n- two\n'

test('pairPaths derives the English counterpart from the primary path', () => {
  assert.deepEqual(pairPaths('README.md'), { source: 'README.md', en: 'README.en.md' })
  assert.throws(() => pairPaths('README.en.md'), /expected the primary Markdown path/)
})

test('the corpus and pair arguments resolve to the root README', () => {
  assert.ok(corpusSources(repoRoot).includes('README.md'))
  for (const argument of ['README.md', 'README.en.md', 'README']) {
    assert.equal(sourceOfArgument(argument, repoRoot).source, 'README.md')
  }
  assert.throws(() => sourceOfArgument('missing.md', repoRoot), /no README pair/)
})

test('matching pairs produce no violations, switcher style included', () => {
  assert.deepEqual(pairViolations(ZH, EN), [])
  const absolute = ZH.replace('中文 | [English](README.en.md)', '中文 | [English](https://github.com/gigaflw/dsh-fft-paper-trading/blob/main/README.en.md)')
  assert.deepEqual(pairViolations(absolute, EN), [])
  assert.deepEqual(structureViolations(ZH, EN), [])
  // Prose reworded on one side is a review concern, not a gate failure.
  assert.deepEqual(pairViolations(ZH.replace('简介。', '简介改了。'), EN), [])
})

test('the gate names every structural mismatch', () => {
  const mismatch = (zh, en) => pairViolations(zh, en).join('\n')
  assert.match(mismatch(ZH.replace('## 用法', '### 用法'), EN), /heading depths/)
  assert.match(mismatch(`${ZH}\n\`\`\`sh\none\n\`\`\`\n`, `${EN}\n\`\`\`sh\ntwo\n\`\`\`\n`), /fenced code block #1 differs/)
  assert.match(mismatch(ZH.replace('- 二\n', ''), EN), /list shapes/)
  assert.match(mismatch('# 甲\n\n| 甲 | 乙 | 丙 |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n', '# T\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n'), /table shapes/)
  assert.match(mismatch(`${ZH}\n[Foo](CHANGELOG.md)\n`, `${EN}\n[Foo](CHANGELOG.en.md)\n`), /link #1/)
})

test('the gate rejects a missing or misplaced language switcher', () => {
  assert.match(pairViolations(ZH.replace('中文 | [English](README.en.md)\n\n', ''), EN).join('\n'), /line after the H1/)
  assert.match(pairViolations(ZH, EN.replace('[中文](README.md) | English', '[中文](README.md)')).join('\n'), /line after the H1/)
  assert.match(pairViolations(ZH.replace('README.en.md', 'README.zh.md'), EN).join('\n'), /must target README\.en\.md/)
})

test('the repository README pair is complete and aligned', () => {
  assert.deepEqual(checkPair('README.md', repoRoot), [])
})

test('the CLI exits 0 for the repository pair', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [scriptPath], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(status, 0, stderr)
  assert.match(stdout, /README\.md: ok/)
})
