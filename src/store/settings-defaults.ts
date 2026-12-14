/**
 * Profile-level defaults for new stock accounts.
 *
 * The file lives beside the registry (`$DSH_HOME/paper-trading/settings-defaults.json`)
 * and holds only the editable fee/rule fields: starting cash is chosen in the
 * create dialog and never belongs here. A hand-edited or broken file must not
 * poison new ledgers, so reads fall back to the shipped values and every value
 * is clamped to the same ranges the settings route accepts.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/store/settings-defaults
 */

import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_SETTINGS_DEFAULTS, type PaperSettingsDefaults, type PaperSettingsPatch } from '../contract.js'
import { normalizeSettings } from '../core/settings.js'
import { writeFileAtomic } from './atomic-file.js'

const FILE = 'settings-defaults.json'
const FILE_VERSION = 1

/** Numeric laziness on read; writes already went through the RPC validator. */
function bounded(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  return Math.min(max, Math.max(min, parsed))
}

/**
 * Coerce any stored shape into a complete, valid defaults object.
 *
 * `normalizeSettings` already rejects negative and non-finite values; the
 * upper bounds here mirror the settings route so a hand-edited file cannot
 * install a 10% commission on every new account.
 */
export function sanitizeSettingsDefaults(value: unknown): PaperSettingsDefaults {
  const input = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
  const normalized = normalizeSettings({ ...input, initialCashCents: 0 })
  return {
    commissionRate: bounded(normalized.commissionRate, DEFAULT_SETTINGS_DEFAULTS.commissionRate, 0, 0.01),
    minCommissionCents: Math.round(bounded(normalized.minCommissionCents, DEFAULT_SETTINGS_DEFAULTS.minCommissionCents, 0, 10_000)),
    stampDutyRate: bounded(normalized.stampDutyRate, DEFAULT_SETTINGS_DEFAULTS.stampDutyRate, 0, 0.01),
    transferFeeRate: bounded(normalized.transferFeeRate, DEFAULT_SETTINGS_DEFAULTS.transferFeeRate, 0, 0.01),
    enableT1: typeof normalized.enableT1 === 'boolean' ? normalized.enableT1 : DEFAULT_SETTINGS_DEFAULTS.enableT1,
    maxOrderNotionalCents: Math.round(bounded(normalized.maxOrderNotionalCents, DEFAULT_SETTINGS_DEFAULTS.maxOrderNotionalCents, 0, Number.MAX_SAFE_INTEGER)),
    cashAnnualRate: bounded(normalized.cashAnnualRate, DEFAULT_SETTINGS_DEFAULTS.cashAnnualRate, 0, 1),
  }
}

/**
 * Read the profile defaults; a missing or unreadable file means "shipped
 * defaults", never an error that would block creating an account.
 */
export async function readSettingsDefaults(root: string): Promise<PaperSettingsDefaults> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(root, FILE), 'utf8'))
    return sanitizeSettingsDefaults(parsed)
  } catch {
    return { ...DEFAULT_SETTINGS_DEFAULTS }
  }
}

/**
 * Merge a validated patch over the current defaults and persist it atomically.
 * @returns the complete defaults now in force.
 */
export async function writeSettingsDefaults(root: string, patch: PaperSettingsPatch): Promise<PaperSettingsDefaults> {
  const current = await readSettingsDefaults(root)
  const next = sanitizeSettingsDefaults({ ...current, ...patch })
  await writeFileAtomic(join(root, FILE), `${JSON.stringify({ version: FILE_VERSION, ...next }, null, 2)}\n`)
  return next
}

/** Drop the custom file; new accounts fall back to the shipped defaults. */
export async function resetSettingsDefaults(root: string): Promise<PaperSettingsDefaults> {
  await unlink(join(root, FILE)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  return { ...DEFAULT_SETTINGS_DEFAULTS }
}
