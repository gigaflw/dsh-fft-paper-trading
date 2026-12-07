/**
 * Instrument names are metadata, not ledger state.
 *
 * A position only knows the name that was true when it was bought, and the
 * order path often knows no name at all (the quote endpoints are K-line
 * endpoints and carry none). Keeping the directory here means the panel, the
 * agent tools and the risk profile all read one answer, and the answer can
 * follow the upstream when an instrument is renamed.
 *
 * The directory is lazy: it only asks the data port for symbols whose entry is
 * missing or expired, caches the answer on disk, remembers a miss for a day so
 * a dead symbol cannot burn the anonymous quota on every panel open, and never
 * blocks a read — an unknown name simply renders as `—`.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/service/instrument-directory
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { AccountState } from '../core/types.js'

/** A name is stable enough to keep for a month. */
export const INSTRUMENT_NAME_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** A miss is retried after a day, not on every panel open. */
export const INSTRUMENT_MISS_TTL_MS = 24 * 60 * 60 * 1000
/** One manual fill asks for at most this many symbols. */
export const INSTRUMENT_FILL_LIMIT = 100

const FILE_VERSION = 1

export interface InstrumentEntry {
  name?: string
  /** ISO time of the observation. */
  at: string
  source: string
  /** The source answered without a name. */
  miss?: boolean
}

/** What one lookup round trip returned; a failure is not an error to the caller. */
export interface NameLookup {
  state: 'ok' | 'failed'
  names: Record<string, string>
  notice?: string
  noticeCode?: string
}

export interface InstrumentDirectoryOptions {
  /** Absolute path of the cache file. */
  file: string
  /** Ask the data source for names; absent means "names are unavailable". */
  lookup?: (symbols: readonly string[]) => Promise<NameLookup>
  now?: () => Date
  logger?: { warn(message: string): void }
}

export interface FillNamesResult {
  /** Symbols this pass asked upstream for. */
  asked: number
  filled: number
  missing: number
}

export class InstrumentDirectory {
  private readonly entries = new Map<string, InstrumentEntry>()
  private readonly now: () => Date
  private loaded: Promise<void> | undefined
  /** Serialises writes behind each other; reads never wait on it. */
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: InstrumentDirectoryOptions) {
    this.now = options.now ?? (() => new Date())
  }

  /** Read the cache once; every public read awaits it. */
  prime(): Promise<void> {
    this.loaded ??= this.read()
    return this.loaded
  }

  /** A fresh name, or undefined when unknown/expired. Safe after `prime()`. */
  peek(symbol: string): string | undefined {
    const entry = this.entries.get(symbol)
    return entry === undefined || entry.miss === true || !this.isFresh(entry) ? undefined : entry.name
  }

  async name(symbol: string): Promise<string | undefined> {
    await this.prime()
    return this.peek(symbol)
  }

  /**
   * Fold names learned from another call (a search hit, a list row, a quote
   * draft) into the cache. Opportunistic: a fresh entry wins, so a manual fill
   * stays authoritative until it expires.
   */
  async merge(names: Record<string, string>, source: string): Promise<void> {
    await this.prime()
    let changed = false
    for (const [symbol, name] of Object.entries(names)) {
      const trimmed = String(name ?? '').trim()
      if (trimmed === '') continue
      if (this.peek(symbol) !== undefined) continue
      this.entries.set(symbol, { name: trimmed, at: this.now().toISOString(), source })
      changed = true
    }
    if (changed) await this.persist()
  }

  /**
   * Ask upstream for the given symbols, ignoring the cache (a manual fill is a
   * "do it now", not a "retry the cached miss").
   *
   * @param symbols - candidates; duplicates and already-known fresh names stay out.
   * @param options.force - refresh names that are still fresh.
   */
  async fill(symbols: readonly string[], options: { force?: boolean } = {}): Promise<FillNamesResult> {
    await this.prime()
    const lookup = this.options.lookup
    if (lookup === undefined) return { asked: 0, filled: 0, missing: 0 }
    const wanted: string[] = []
    for (const symbol of symbols) {
      if (symbol === '' || wanted.includes(symbol)) continue
      const entry = this.entries.get(symbol)
      // A fresh miss is as authoritative as a fresh name: both were answered.
      if (options.force !== true && entry !== undefined && this.isFresh(entry)) continue
      wanted.push(symbol)
      if (wanted.length >= INSTRUMENT_FILL_LIMIT) break
    }
    if (wanted.length === 0) return { asked: 0, filled: 0, missing: 0 }

    const result = await this.serialise(async () => {
      try {
        return await lookup(wanted)
      } catch (error) {
        this.options.logger?.warn(`paper-trading: instrument lookup failed: ${String(error)}`)
        return { state: 'failed' as const, names: {} }
      }
    })

    const at = this.now().toISOString()
    let filled = 0
    for (const symbol of wanted) {
      const name = result.names[symbol]
      if (typeof name === 'string' && name.trim() !== '') {
        this.entries.set(symbol, { name: name.trim(), at, source: 'lookup' })
        filled += 1
      } else {
        this.entries.set(symbol, { at, source: 'lookup', miss: true })
      }
    }
    await this.persist()
    return { asked: wanted.length, filled, missing: wanted.length - filled }
  }

  /**
   * A copy of the ledger state with names filled in, for the view builders.
   * Positions and open orders are current state and follow the directory;
   * fills stay as recorded because they are history.
   */
  applyTo(state: AccountState): AccountState {
    if (this.entries.size === 0) return state
    const positions: AccountState['positions'] = {}
    for (const [symbol, position] of Object.entries(state.positions)) {
      const name = position.name ?? this.peek(symbol)
      positions[symbol] = name === position.name ? position : { ...position, name }
    }
    const orders: AccountState['orders'] = {}
    for (const [id, order] of Object.entries(state.orders)) {
      const name = order.name ?? this.peek(order.symbol)
      orders[id] = name === order.name ? order : { ...order, name }
    }
    return { ...state, positions, orders }
  }

  private isFresh(entry: InstrumentEntry): boolean {
    const at = Date.parse(entry.at)
    if (Number.isNaN(at)) return false
    const ttl = entry.miss === true ? INSTRUMENT_MISS_TTL_MS : INSTRUMENT_NAME_TTL_MS
    return this.now().getTime() - at < ttl
  }

  private serialise<T>(run: () => Promise<T>): Promise<T> {
    const next = this.tail.then(run, run)
    this.tail = next.catch(() => undefined)
    return next
  }

  private async read(): Promise<void> {
    try {
      const raw = await readFile(this.options.file, 'utf8')
      const parsed = JSON.parse(raw) as { version?: number; entries?: Record<string, InstrumentEntry> }
      if (parsed.version !== FILE_VERSION || parsed.entries === undefined || parsed.entries === null) return
      for (const [symbol, entry] of Object.entries(parsed.entries)) {
        if (typeof entry?.at !== 'string') continue
        if (entry.name !== undefined && typeof entry.name !== 'string') continue
        this.entries.set(symbol, entry)
      }
    } catch (error) {
      // First run has no file; anything else is worth one line, never a throw.
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        this.options.logger?.warn(`paper-trading: instrument cache unreadable: ${String(error)}`)
      }
    }
  }

  private async persist(): Promise<void> {
    const payload = { version: FILE_VERSION, entries: Object.fromEntries(this.entries) }
    await this.serialise(async () => {
      try {
        await mkdir(dirname(this.options.file), { recursive: true })
        await writeFile(this.options.file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
      } catch (error) {
        this.options.logger?.warn(`paper-trading: instrument cache not saved: ${String(error)}`)
      }
    })
  }
}
