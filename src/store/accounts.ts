/**
 * Registry of paper-trading accounts.
 *
 * One JSON file next to the ledgers (`$DSH_HOME/paper-trading/accounts.json`)
 * owns the account list. Ledgers stay where they are: an account is just a
 * directory name, so the registry never rewrites trading data and an old
 * installation needs no migration.
 *
 * The registry deliberately knows nothing about sessions, models or owners —
 * this plugin provides ledgers and tools, and every caller addresses an account
 * by id or display name. Display names may repeat; `id` is the reliable handle.
 *
 * The file is rewritten atomically (temp file + rename) and every mutation goes
 * through one Promise queue, mirroring {@link AccountRepo}'s single-writer rule.
 * @module @dsh-ft/dsh-fft-paper-trading/store/accounts
 */

import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { AccountKind, AccountMeta, AccountsView } from '../contract.js'
import { DEFAULT_ACCOUNT_ID, DEFAULT_SETTINGS } from '../contract.js'
import { DEFAULT_FUTURES_SETTINGS, FUTURES_ACCOUNT_ID } from '../futures-contract.js'
import { PaperError } from '../service/errors.js'
import { paperRoot } from './paths.js'
import { writeFileAtomic } from './atomic-file.js'
import { readSettingsDefaults, sanitizeSettingsDefaults } from './settings-defaults.js'

const REGISTRY_FILE = 'accounts.json'
const REGISTRY_VERSION = 4
/** Keeps one host's tick loop and the panel's account picker bounded. */
export const MAX_ACCOUNTS_PER_KIND = 20
export const ACCOUNT_NAME_MAX = 16
export const DEFAULT_TICK_MS = 5_000
const MIN_TICK_MS = 1_000
const MAX_TICK_MS = 300_000

/** On-disk shape. Unknown fields are ignored; a broken file must not block trading. */
interface AccountsFile {
  version: number
  updatedAt: string
  tickMs: number
  accounts: AccountMeta[]
  /**
   * Last account the human picked, per kind. Panel bookkeeping, not account
   * data: it never decides which ledger a request reaches.
   */
  currentIds: Partial<Record<AccountKind, string>>
}

export interface AccountRegistryOptions {
  home: string
  /** Reporting/query callbacks from the base-owned installation service. */
  installation?: { recordStore(id: string, version: number): void; storeVersion?(id: string): number | undefined }
  /** Resolves once the settings base has created its installation service. */
  installationReady?: Promise<unknown> | (() => Promise<unknown>)
  now?: () => Date
  logger?: { warn(message: string): void }
  /** Limits used only by tests. */
  limits?: { maxPerKind?: number; tickMs?: { min?: number; max?: number } }
}

/** The settings seed is internal: public account shapes never carry it. */
function publicMeta(meta: AccountMeta): AccountMeta {
  const { settings: _settings, ...rest } = meta
  return rest
}

export class AccountRegistry {
  private state: AccountsFile | undefined
  private loading: Promise<AccountsFile> | undefined
  private registrationPending = false
  private queue: Promise<unknown> = Promise.resolve()
  private readonly now: () => Date
  private readonly file: string
  private readonly root: string

  constructor(private readonly options: AccountRegistryOptions) {
    this.now = options.now ?? (() => new Date())
    this.root = paperRoot(options.home)
    this.file = join(this.root, REGISTRY_FILE)
  }

  /** Absolute path of the registry file, for diagnostics and export. */
  get filePath(): string {
    return this.file
  }

  /** Load (once) and return the live view. */
  private async ready(): Promise<AccountsFile> {
    if (this.state !== undefined) {
      // A hot-unloaded base leaves the reader waiting/rejecting again; a new
      // base also gets the chance to record an earlier deferred registration.
      const gate = this.options.installationReady
      await (typeof gate === 'function' ? gate() : gate)
      if (this.registrationPending) this.register()
      return this.state
    }
    if (this.loading === undefined) {
      this.loading = this.load().catch(error => {
        // A transient read failure must not poison the instance for the rest
        // of the session: drop the cached promise so the next call retries.
        this.loading = undefined
        throw error
      })
    }
    return this.loading
  }

  private async load(): Promise<AccountsFile> {
    // Never read, create or rewrite accounts before the base owns identity.
    const gate = this.options.installationReady
    await (typeof gate === 'function' ? gate() : gate)
    const recorded = this.options.installation?.storeVersion?.('paper.accounts')
    if (recorded !== undefined && recorded > REGISTRY_VERSION) {
      throw new PaperError('INTERNAL', `账户数据版本 ${recorded} 高于当前支持版本 ${REGISTRY_VERSION}，请升级模拟交易插件`)
    }
    let parsed: unknown
    let readable = true
    try {
      parsed = JSON.parse(await readFile(this.file, 'utf8'))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
      if (error instanceof SyntaxError) this.options.logger?.warn(`paper-trading: ignoring unreadable ${REGISTRY_FILE}`)
      parsed = undefined
      readable = code === 'ENOENT'
    }
    // A restored/newer business file is authoritative even when the manifest
    // missed its registration: refuse before normalising would rewrite it to v4.
    const diskVersion = (parsed as { version?: unknown } | undefined)?.version
    if (typeof diskVersion === 'number' && Number.isInteger(diskVersion) && diskVersion > REGISTRY_VERSION) {
      throw new PaperError('INTERNAL', `账户数据版本 ${diskVersion} 高于当前支持版本 ${REGISTRY_VERSION}，请升级模拟交易插件`)
    }
    const state = this.normalise(parsed)
    const discovered = await this.discover(state)
    if (discovered) state.updatedAt = this.now().toISOString()
    const changed = !readable || discovered || (parsed as AccountsFile | undefined)?.version !== REGISTRY_VERSION
    if (changed) await this.save(state)
    else this.register()
    this.state = state
    return state
  }

  /** Merge a persisted file over the defaults; never trust its shape. */
  private normalise(persisted: unknown): AccountsFile {
    const input = (typeof persisted === 'object' && persisted !== null ? persisted : {}) as Partial<AccountsFile>
    const accounts: AccountMeta[] = []
    for (const raw of Array.isArray(input.accounts) ? input.accounts : []) {
      const meta = normaliseMeta(raw)
      if (meta !== undefined && !accounts.some(item => item.id === meta.id)) accounts.push(meta)
    }
    for (const [id, name, kind] of [
      [DEFAULT_ACCOUNT_ID, '默认账户', 'stock'],
      [FUTURES_ACCOUNT_ID, '期货账户', 'futures'],
    ] as const) {
      if (!accounts.some(item => item.id === id)) {
        accounts.push({ id, kind, name, createdAt: this.now().toISOString(), archived: false, locked: false })
      }
    }
    return {
      version: REGISTRY_VERSION,
      updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : this.now().toISOString(),
      tickMs: clampInt(input.tickMs, this.options.limits?.tickMs?.min ?? MIN_TICK_MS, this.options.limits?.tickMs?.max ?? MAX_TICK_MS, DEFAULT_TICK_MS),
      accounts,
      currentIds: normaliseCurrentIds(input.currentIds),
    }
  }

  /**
   * Register ledger directories the file does not know about: an old install
   * predates the registry, and a hand-made account directory should not vanish.
   */
  private async discover(state: AccountsFile): Promise<boolean> {
    let entries: string[]
    try {
      entries = await readdir(this.root)
    } catch {
      return false
    }
    let changed = false
    for (const entry of entries) {
      if (entry === 'accounts.json' || entry === 'shortlist.json' || entry === 'backups') continue
      if (state.accounts.some(item => item.id === entry)) {
        const known = state.accounts.find(item => item.id === entry) as AccountMeta
        if (known.missing === true) {
          known.missing = false
          changed = true
        }
        continue
      }
      try {
        await stat(join(this.root, entry, 'events.jsonl'))
      } catch {
        continue
      }
      const kind: AccountKind = entry === FUTURES_ACCOUNT_ID || entry.startsWith('fut-') ? 'futures' : 'stock'
      state.accounts.push({ id: entry, kind, name: entry, createdAt: this.now().toISOString(), archived: false, locked: false })
      changed = true
    }
    for (const meta of state.accounts) {
      if (meta.id === DEFAULT_ACCOUNT_ID || meta.id === FUTURES_ACCOUNT_ID) continue
      try {
        await stat(join(this.root, meta.id))
      } catch {
        if (meta.missing !== true) {
          meta.missing = true
          changed = true
        }
      }
    }
    return changed
  }

  private register(): void {
    try {
      this.options.installation?.recordStore('paper.accounts', REGISTRY_VERSION)
      this.registrationPending = false
    } catch (error) {
      this.registrationPending = true
      // Registration happens after a committed save and is retried on later
      // reads or writes; it must not report the durable business save as lost.
      this.options.logger?.warn(`paper-trading: account store registration deferred: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async save(state: AccountsFile): Promise<void> {
    await writeFileAtomic(this.file, `${JSON.stringify({ ...state, version: REGISTRY_VERSION }, null, 2)}\n`)
    // Data is durable first; the manifest records that this store now exists at
    // this schema. The settings base already fixed origin before this save ran.
    this.register()
  }

  /** Serialise mutations the same way the ledger serialises appends. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => undefined)
    return next
  }

  private async mutate(task: (state: AccountsFile) => void): Promise<void> {
    await this.enqueue(async () => {
      const state = await this.ready()
      // Work on a copy and swap only after the atomic save succeeds: a full
      // disk or failed rename must not leave an in-memory account that the
      // registry never persisted.
      const next = structuredClone(state)
      task(next)
      next.updatedAt = this.now().toISOString()
      await this.save(next)
      this.state = next
    })
  }

  /**
   * `includeArchived` keeps the picker clean but lets tooling (and the panel's
   * "已归档" section) see everything; `kind` lets the stock panel ask for its
   * plane without filtering client-side.
   */
  async view(options: { includeArchived?: boolean; kind?: AccountKind } = {}): Promise<AccountsView> {
    const state = await this.ready()
    let accounts = options.includeArchived === true ? state.accounts : state.accounts.filter(item => item.archived !== true)
    if (options.kind !== undefined) accounts = accounts.filter(item => item.kind === options.kind)
    return {
      accounts: accounts.map(meta => publicMeta(meta)),
      defaultIds: { stock: DEFAULT_ACCOUNT_ID, futures: FUTURES_ACCOUNT_ID },
      currentIds: { ...state.currentIds },
      tickMs: state.tickMs,
    }
  }

  /**
   * Remember the account the human last looked at, so the panel reopens there.
   *
   * Panel bookkeeping only: it never decides which ledger a request reaches, and
   * a stale id is harmless because a caller still names its account explicitly.
   */
  async select(kind: AccountKind, reference: string): Promise<AccountMeta> {
    const meta = await this.resolve(reference, kind)
    if (meta.kind !== kind) {
      throw new PaperError('INVALID_ARGUMENT', `账户「${meta.name}」不是${kind === 'stock' ? '股票' : '期货'}账户`)
    }
    await this.mutate(state => {
      state.currentIds = { ...state.currentIds, [kind]: meta.id }
    })
    return publicMeta(meta)
  }

  /** Post-load lock flag; the service guard must not go stale on a copy. */
  lockedSync(id: string): boolean {
    return this.state?.accounts.some(item => item.id === id && item.locked === true) ?? false
  }

  /** Archived accounts are frozen like locked ones; the service asks this first. */
  archivedSync(id: string): boolean {
    return this.state?.accounts.some(item => item.id === id && item.archived === true) ?? false
  }

  async tickMs(): Promise<number> {
    return (await this.ready()).tickMs
  }

  /**
   * Resolve an account reference to its metadata.
   *
   * `undefined` means "the kind's default account", which keeps every caller
   * that predates multi-account working unchanged. An id always wins; a name
   * may be ambiguous because names are not unique, and ambiguity is an error
   * rather than a guess.
   */
  async resolve(reference: string | undefined, kind: AccountKind = 'stock'): Promise<AccountMeta> {
    const state = await this.ready()
    if (reference === undefined) return this.requireDefault(state, kind)
    if (reference.trim() === '') throw new PaperError('INVALID_ARGUMENT', '账户名不能为空')
    const byId = state.accounts.find(item => item.id === reference)
    if (byId !== undefined) return byId
    const byName = state.accounts.filter(item => item.kind === kind && item.name === reference)
    if (byName.length === 1) return byName[0] as AccountMeta
    if (byName.length > 1) {
      throw new PaperError('INVALID_ARGUMENT', `账户名「${reference}」不唯一，请改用账户 id：${byName.map(item => item.id).join('、')}`)
    }
    throw new PaperError('ACCOUNT_NOT_FOUND', `没有名为「${reference}」的账户`)
  }

  /** Resolve an account without a kind: an id always wins; a name must be unique across both kinds. */
  async resolveAny(reference: string): Promise<AccountMeta> {
    const state = await this.ready()
    if (typeof reference !== 'string' || reference.trim() === '') {
      throw new PaperError('INVALID_ARGUMENT', '账户名不能为空')
    }
    const byId = state.accounts.find(item => item.id === reference)
    if (byId !== undefined) return byId
    const byName = state.accounts.filter(item => item.name === reference)
    if (byName.length === 1) return byName[0] as AccountMeta
    if (byName.length > 1) {
      throw new PaperError('INVALID_ARGUMENT', `账户名「${reference}」不唯一，请改用账户 id：${byName.map(item => item.id).join('、')}`)
    }
    throw new PaperError('ACCOUNT_NOT_FOUND', `没有名为「${reference}」的账户`)
  }

  private requireDefault(state: AccountsFile, kind: AccountKind): AccountMeta {
    const id = kind === 'futures' ? FUTURES_ACCOUNT_ID : DEFAULT_ACCOUNT_ID
    const meta = state.accounts.find(item => item.id === id)
    if (meta === undefined) throw new PaperError('ACCOUNT_NOT_FOUND', `默认账户 ${id} 不存在`)
    return meta
  }

  async create(input: { name: string; kind?: AccountKind; initialCashCents?: number; cashAnnualRate?: number }): Promise<AccountMeta> {
    const kind = input.kind ?? 'stock'
    const name = validateName(input.name)
    if (input.initialCashCents !== undefined
      && (!Number.isSafeInteger(input.initialCashCents) || input.initialCashCents <= 0)) {
      throw new PaperError('INVALID_ARGUMENT', '初始资金必须是大于 0 的整数分')
    }
    if (kind === 'futures' && input.cashAnnualRate !== undefined) {
      throw new PaperError('INVALID_ARGUMENT', '期货账户不支持现金年利率')
    }
    // Snapshot once: a later edit to the profile defaults must not change what
    // this account was created with. Reading outside the write queue keeps the
    // registry mutation synchronous with respect to other writers.
    const defaults = kind === 'stock' ? await readSettingsDefaults(this.root) : undefined
    let created: AccountMeta | undefined
    await this.mutate(state => {
      const live = state.accounts.filter(item => item.kind === kind)
      const limit = this.options.limits?.maxPerKind ?? MAX_ACCOUNTS_PER_KIND
      if (live.length >= limit) throw new PaperError('ACCOUNT_LIMIT', `账户数量已达上限 ${limit}`)
      if (kind === 'futures') validateFuturesName(state, name)
      const initialCashCents = kind === 'futures'
        ? Math.round(input.initialCashCents ?? DEFAULT_FUTURES_SETTINGS.initialCashCents)
        : (input.initialCashCents === undefined ? undefined : Math.round(input.initialCashCents))
      created = {
        id: this.nextId(state, kind),
        kind,
        name,
        createdAt: this.now().toISOString(),
        archived: false,
        locked: false,
        ...(initialCashCents !== undefined ? { initialCashCents } : {}),
        ...(input.cashAnnualRate !== undefined && Number.isFinite(input.cashAnnualRate) && input.cashAnnualRate > 0
          ? { cashAnnualRate: Math.min(1, input.cashAnnualRate) }
          : {}),
        ...(defaults === undefined ? {} : { settings: defaults }),
      }
      state.accounts.push(created)
    })
    // Materialise the directory now: a registered account without a directory
    // would look "missing" until its ledger is first opened.
    const createdId = (created as AccountMeta).id
    try {
      await mkdir(join(this.root, createdId), { recursive: true })
    } catch (error) {
      // Roll back the registry entry when the ledger directory cannot be made.
      await this.mutate(state => {
        state.accounts = state.accounts.filter(item => item.id !== createdId)
      }).catch(() => undefined)
      throw error
    }
    return publicMeta(created as AccountMeta)
  }

  private nextId(state: AccountsFile, kind: AccountKind): string {
    const prefix = kind === 'futures' ? 'fut-' : 'acc-'
    const taken = (id: string): boolean => state.accounts.some(item => item.id === id || item.name === id)
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const id = `${prefix}${Math.random().toString(36).slice(2, 8)}`
      if (!taken(id)) return id
    }
    let fallback = `${prefix}${this.now().getTime().toString(36)}`
    while (taken(fallback)) fallback = `${prefix}${Math.random().toString(36).slice(2, 8)}`
    return fallback
  }

  /** Change the display name only; the directory id never moves. */
  async rename(reference: string, name: string): Promise<AccountMeta> {
    const target = await this.resolveAny(reference)
    const next = validateName(name)
    await this.mutate(state => {
      if (target.kind === 'futures') validateFuturesName(state, next)
      const meta = state.accounts.find(item => item.id === target.id) as AccountMeta
      meta.name = next
    })
    return publicMeta((await this.resolveAny(target.id)) as AccountMeta)
  }

  /** Flip a boolean flag on one account; used by archive/lock and their inverses. */
  private async setFlag(reference: string, patch: Partial<Pick<AccountMeta, 'archived' | 'locked'>>): Promise<AccountMeta> {
    const target = await this.resolveAny(reference)
    const isDefault = (target.kind === 'futures' && target.id === FUTURES_ACCOUNT_ID)
      || (target.kind === 'stock' && target.id === DEFAULT_ACCOUNT_ID)
    if (patch.archived === true && isDefault) {
      // Archiving the default would leave the panel without a picker entry that
      // can never be selected back; the default account stays available.
      throw new PaperError('INVALID_ARGUMENT', `默认账户不能归档（${target.name}）`)
    }
    await this.mutate(state => {
      const meta = state.accounts.find(item => item.id === target.id) as AccountMeta
      Object.assign(meta, patch)
    })
    return publicMeta((await this.resolveAny(target.id)) as AccountMeta)
  }

  archive(reference: string): Promise<AccountMeta> {
    return this.setFlag(reference, { archived: true })
  }

  unarchive(reference: string): Promise<AccountMeta> {
    return this.setFlag(reference, { archived: false })
  }

  lock(reference: string): Promise<AccountMeta> {
    return this.setFlag(reference, { locked: true })
  }

  unlock(reference: string): Promise<AccountMeta> {
    return this.setFlag(reference, { locked: false })
  }
}

/** Trim and reject empty or over-long display names. Duplicates are allowed. */
function validateName(value: unknown): string {
  if (typeof value !== 'string') throw new PaperError('INVALID_ARGUMENT', '账户名必须是字符串')
  const name = value.trim()
  if (name === '') throw new PaperError('INVALID_ARGUMENT', '账户名不能为空')
  if ([...name].length > ACCOUNT_NAME_MAX) throw new PaperError('INVALID_ARGUMENT', `账户名不能超过 ${ACCOUNT_NAME_MAX} 个字符`)
  return name
}

/** Futures display names must never shadow an id, a family keyword or a generated-id prefix. */
function validateFuturesName(state: AccountsFile, name: string): void {
  const reservedKeywords = new Set(['stock', 'futures'])
  if (reservedKeywords.has(name) || name.startsWith('acc-') || name.startsWith('fut-')) {
    throw new PaperError('INVALID_ARGUMENT', `账户名「${name}」是保留名，请换一个名称`)
  }
  if (state.accounts.some(item => item.id === name)) {
    throw new PaperError('INVALID_ARGUMENT', `账户名「${name}」与已有账户 id 相同，请换一个名称`)
  }
}

/** v1 wrote `archived` + bindings, v2 added the note, v3 dropped it, v4 renames `hidden` back to `archived`. */
function normaliseMeta(raw: unknown): AccountMeta | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const input = raw as Partial<AccountMeta> & { archived?: unknown; hidden?: unknown }
  if (typeof input.id !== 'string' || input.id === '') return undefined
  const kind: AccountKind = input.kind === 'futures' ? 'futures' : 'stock'
  const name = typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim().slice(0, ACCOUNT_NAME_MAX) : input.id
  return {
    id: input.id,
    kind,
    name,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date(0).toISOString(),
    // v3 wrote `hidden`, v1 wrote `archived`; both mean archived now.
    archived: input.archived === true || input.hidden === true,
    locked: input.locked === true,
    ...(typeof input.initialCashCents === 'number' && Number.isFinite(input.initialCashCents) && input.initialCashCents > 0
      ? { initialCashCents: Math.round(input.initialCashCents) }
      : {}),
    ...(typeof input.cashAnnualRate === 'number' && Number.isFinite(input.cashAnnualRate) && input.cashAnnualRate > 0
      ? { cashAnnualRate: Math.min(1, input.cashAnnualRate) }
      : {}),
    // The creation seed must survive a registry reload: dropping it here made a
    // restart before the first ledger open silently fall back to the shipped
    // defaults, and the next registry write erased it from disk too.
    ...(kind === 'stock' && typeof input.settings === 'object' && input.settings !== null
      ? { settings: sanitizeSettingsDefaults(input.settings) }
      : {}),
    ...(input.missing === true ? { missing: true } : {}),
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

/**
 * Read the remembered selection defensively.
 *
 * Ids are kept even when no account carries them: `discover()` registers ledger
 * directories after this runs, and a directory that comes back should keep the
 * panel's memory. The panel ignores an id it cannot see, so a stale one is inert.
 */
function normaliseCurrentIds(raw: unknown): Partial<Record<AccountKind, string>> {
  const input = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const result: Partial<Record<AccountKind, string>> = {}
  for (const kind of ['stock', 'futures'] as const) {
    const id = input[kind]
    if (typeof id === 'string' && id !== '') result[kind] = id
  }
  return result
}

/** Default starting cash for a brand-new account when the caller names no amount. */

export type { AccountsFile }
