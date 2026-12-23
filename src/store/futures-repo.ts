/**
 * Futures ledger repository: `$DSH_HOME/paper-trading/futures/events.jsonl`.
 *
 * Storage is the shared {@link LedgerRepoBase}: one write queue, contiguous
 * sequence numbers, fsync per append, atomic replacement for reset/repair, a
 * backup before any destructive operation, automatic `blocked` state when
 * replay finds an inconsistency, daily snapshots and in-process restore. This
 * file only supplies the futures fold (replay/verify/summary) and the futures
 * mark tick, which quantizes prices to the contract tick.
 * @module @dsh-ft/dsh-fft-paper-trading/store/futures-repo
 */

import { FUTURES_ACCOUNT_ID, FUTURES_LEDGER_VERSION } from '../futures-contract.js'
import { applyEvent, verify } from '../core/futures/ledger.js'
import { quantizePrice } from '../core/futures/money.js'
import { prepareFuturesLedger, replayFutures } from '../core/futures/replay.js'
import type { FuturesAccountState, FuturesLedgerEvent } from '../core/futures/types.js'
import { readEventsFile } from './event-store.js'
import { LedgerRepoBase, type LedgerPlane, type LedgerRepoOptions } from './ledger-repo-base.js'
import { snapshotPath, writeSnapshot, type SnapshotFile } from './snapshots.js'
import type { LedgerSnapshot } from './port.js'

export interface FuturesRepoOptions {
  home: string
  accountId?: string
  logger?: { warn(message: string): void }
  /** Host readiness gate before the first futures ledger read or write. */
  ready?: Promise<unknown> | (() => Promise<unknown>)
}

export interface FuturesTransaction<T> {
  events: FuturesLedgerEvent[]
  value: T
}

export interface FuturesTransactionOutcome<T> {
  state: FuturesAccountState
  value: T
  /** Events that actually reached the file; empty when the store refused. */
  events: FuturesLedgerEvent[]
}

export interface FuturesLedgerFile {
  path: string
  /** `null` when the ledger does not exist yet. */
  content: string | null
}

/** Persistence port the futures service depends on. */
export interface FuturesStore {
  /** Absolute path of the event file when the store is file-backed. */
  readonly ledgerPath?: string
  current(): Promise<FuturesAccountState>
  transact<T>(build: (state: FuturesAccountState) => FuturesTransaction<T> | Promise<FuturesTransaction<T>>): Promise<FuturesTransactionOutcome<T>>
  append(events: readonly FuturesLedgerEvent[]): Promise<FuturesAccountState>
  replace(events: readonly FuturesLedgerEvent[]): Promise<FuturesAccountState>
  /** Refresh the in-memory mark cache; quote ticks are not ledger events. */
  markPrices(marks: readonly { symbol: string; last: number }[]): Promise<FuturesAccountState>
  backup(label: string): Promise<boolean>
  readLedger(): Promise<FuturesLedgerFile>
  /** Parsed live events for read-only maintenance previews. */
  readEvents(): Promise<FuturesLedgerEvent[]>
  /**
   * Atomically rebuild the event log under the repository write queue.
   * The builder runs while writes are held; unchanged results skip the write.
   */
  rewriteEvents<T>(build: (events: FuturesLedgerEvent[]) => Promise<{ events: FuturesLedgerEvent[]; value: T; changed: boolean }> | { events: FuturesLedgerEvent[]; value: T; changed: boolean }): Promise<{ state: FuturesAccountState; value: T; backedUp: boolean; backupName?: string }>
  /** Snapshots on disk, newest first, with replay metadata. */
  snapshots(): Promise<LedgerSnapshot[]>
  /** Replace the live ledger with one snapshot; allowed while blocked. */
  restore(name: string): Promise<FuturesAccountState>
}

/** Version recorded by the genesis event of a futures ledger. */
function futuresLedgerVersionOf(events: readonly FuturesLedgerEvent[]): number {
  for (const event of events) {
    if (event.type === 'account.opened') return event.payload.ledgerVersion ?? 1
    if (event.type === 'account.reset') return FUTURES_LEDGER_VERSION
  }
  return FUTURES_LEDGER_VERSION
}

/**
 * Candidate v1 → v2 ledger: bump the genesis version and append an audit
 * marker. Returns `undefined` for every other version, leaving compatibility
 * decisions to the normal replay path.
 */
function migrateV1ToV2(events: readonly FuturesLedgerEvent[]): FuturesLedgerEvent[] | undefined {
  if (futuresLedgerVersionOf(events) !== 1) return undefined
  const next = events.map(event => event.type === 'account.opened'
    ? { ...event, payload: { ...event.payload, ledgerVersion: 2 } }
    : event)
  const seq = (events[events.length - 1]?.seq ?? 0) + 1
  const marker: FuturesLedgerEvent = {
    seq,
    id: `evt-${seq}`,
    ts: new Date().toISOString(),
    type: 'ledger.migrated',
    payload: { from: 1, to: 2 },
  }
  return [...next, marker]
}

/** How the futures plane folds its event log; storage mechanics are shared. */
const FUTURES_PLANE: LedgerPlane<FuturesAccountState, FuturesLedgerEvent> = {
  label: 'paper-trading: futures',
  prepare: prepareFuturesLedger,
  replay: (events, accountId) => replayFutures(events, accountId),
  applyEvent,
  verify,
  summary: state => ({
    lastSeq: state.lastSeq,
    tradeDate: state.tradeDate,
    cashCents: state.cashCents,
    blocked: state.blocked,
    ...(state.blockedReason === undefined ? {} : { blockedReason: state.blockedReason }),
  }),
  ledgerVersion: futuresLedgerVersionOf,
  // Futures historically hands the planned events back on a blocked account;
  // the caller checks `outcome.events` rather than relying on the drop.
  dropEventsWhenBlocked: false,
}

/** Loads, replays and appends the single futures ledger. */
export class FuturesRepo extends LedgerRepoBase<FuturesAccountState, FuturesLedgerEvent> implements FuturesStore {
  constructor(options: FuturesRepoOptions) {
    const ledgerOptions: LedgerRepoOptions = {
      home: options.home,
      accountId: options.accountId ?? FUTURES_ACCOUNT_ID,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      ...(options.ready === undefined ? {} : { ready: options.ready }),
    }
    super(FUTURES_PLANE, ledgerOptions)
  }

  /**
   * Rewrite a v1 futures ledger into v2 (settings events).
   *
   * Only the genesis version changes; a failed validation keeps the original
   * file and lets the normal replay path lock the account with the version
   * reason. The pre-migration snapshot is written before the replacement.
   */
  protected override async tryMigrate(events: FuturesLedgerEvent[]): Promise<FuturesAccountState | undefined> {
    const candidate = migrateV1ToV2(events)
    if (candidate === undefined) return undefined
    const result = replayFutures(candidate, this.options.accountId)
    if (result.issues.length > 0 || result.state.blocked) {
      this.options.logger?.warn(`paper-trading: futures migration failed validation: ${[...result.issues, result.state.blockedReason ?? ''].join('; ')}`)
      return undefined
    }
    try {
      await writeSnapshot(this.store, this.backups(), 'pre-migrate')
      await this.store.replace(candidate)
    } catch (error) {
      this.options.logger?.warn(`paper-trading: futures migration could not be written, continuing from memory: ${String(error)}`)
      return result.state
    }
    this.options.logger?.warn('paper-trading: futures ledger migrated v1 → v2')
    return result.state
  }

  async readEvents(): Promise<FuturesLedgerEvent[]> {
    return this.enqueue(async () => {
      await this.waitReady()
      const { events } = await this.store.readAll()
      const prepared = prepareFuturesLedger(events)
      return prepared.issues.length > 0 ? events : prepared.events
    })
  }

  async rewriteEvents<T>(
    build: (events: FuturesLedgerEvent[]) => Promise<{ events: FuturesLedgerEvent[]; value: T; changed: boolean }> | { events: FuturesLedgerEvent[]; value: T; changed: boolean },
  ): Promise<{ state: FuturesAccountState; value: T; backedUp: boolean; backupName?: string }> {
    return this.enqueue(async () => {
      await this.waitReady()
      const state = await this.ensureLoaded()
      if (state.blocked) throw new Error('账户已锁定，不能重写账本')
      const { events } = await this.store.readAll()
      const prepared = prepareFuturesLedger(events)
      if (prepared.issues.length > 0) throw new Error(`账本事件不一致：${prepared.issues.join('; ')}`)
      const built = await build(prepared.events)
      if (!built.changed) return { state, value: built.value, backedUp: false }
      for (let index = 0; index < built.events.length; index += 1) {
        if (built.events[index].seq !== index + 1) throw new Error(`重写后事件序号不连续：位置 ${index} 是 ${built.events[index].seq}`)
      }
      const replayed = replayFutures(built.events, this.options.accountId)
      if (replayed.issues.length > 0 || replayed.state.blocked) {
        throw new Error(`重写后重放校验失败：${[...replayed.issues, replayed.state.blockedReason ?? ''].filter(Boolean).join('; ')}`)
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const backupName = `events-pre-restate-${stamp}.jsonl`
      const saved = await this.store.backup(`${this.backups()}/${backupName}`)
      if (!saved) throw new Error('重写前备份失败，已保留原账本')
      await this.store.replace(built.events)
      this.state = replayed.state
      this.loading = Promise.resolve(replayed.state)
      return { state: replayed.state, value: built.value, backedUp: true, backupName }
    })
  }

  /**
   * Snapshot inspection for the futures plane: a v1 snapshot is migratable,
   * and its reported cash/trade date come from the migrated replay so the
   * panel can show what restoring it would yield.
   */
  protected override async inspectSnapshot(file: SnapshotFile): Promise<LedgerSnapshot> {
    const base = {
      name: file.name,
      createdAt: new Date(file.mtimeMs).toISOString(),
      bytes: file.bytes,
    }
    try {
      const { events, skipped } = await readEventsFile<FuturesLedgerEvent>(file.path)
      const prepared = prepareFuturesLedger(events)
      const source = prepared.issues.length > 0 ? events : prepared.events
      const ledgerVersion = futuresLedgerVersionOf(source)
      let next = source
      let migratable = false
      if (prepared.issues.length === 0) {
        const candidate = migrateV1ToV2(source)
        if (candidate !== undefined) {
          const migrated = replayFutures(candidate, this.options.accountId)
          if (migrated.issues.length === 0 && !migrated.state.blocked) {
            next = candidate
            migratable = skipped === 0
          }
        }
      }
      const result = replayFutures(next, this.options.accountId)
      const issues = [...prepared.issues, ...result.issues]
      const problem = issues[0]
        ?? (skipped > 0 ? `含 ${skipped} 行无法解析` : undefined)
        ?? (result.state.blocked ? result.state.blockedReason : undefined)
      return {
        ...base,
        ledgerVersion,
        lastSeq: result.state.lastSeq,
        tradeDate: result.state.tradeDate,
        cashCents: result.state.cashCents,
        valid: issues.length === 0 && skipped === 0 && !result.state.blocked,
        migratable,
        ...(problem === undefined ? {} : { problem }),
      }
    } catch (error) {
      return {
        ...base,
        ledgerVersion: 0,
        lastSeq: 0,
        tradeDate: '',
        cashCents: 0,
        valid: false,
        migratable: false,
        problem: String(error),
      }
    }
  }

  /**
   * Replace the live ledger with one snapshot, migrating a v1 snapshot first.
   *
   * Recovery stays available while the live ledger is blocked, and the
   * pre-restore copy is written only after the target has replayed cleanly.
   */
  override async restore(name: string): Promise<FuturesAccountState> {
    const file = snapshotPath(this.backups(), name)
    return this.enqueue(async () => {
      // Host readiness is not a damaged ledger: propagate it before any write.
      await this.waitReady()
      // Settle an in-flight load first so its repaired/blocked state cannot
      // overwrite the restored state afterwards.
      await this.ensureLoaded().catch(error => { if (typeof error === 'object' && error !== null && error.code === 'INTERNAL') throw error })
      const { events, skipped } = await readEventsFile<FuturesLedgerEvent>(file)
      if (events.length === 0 && skipped === 0) throw new Error(`快照 ${name} 是空的`)
      if (skipped > 0) throw new Error(`快照 ${name} 含 ${skipped} 行无法解析，拒绝恢复`)
      const prepared = prepareFuturesLedger(events)
      if (prepared.issues.length > 0) throw new Error(`快照 ${name} 结构损坏：${prepared.issues.join('; ')}`)
      const next = migrateV1ToV2(prepared.events) ?? prepared.events
      const result = replayFutures(next, this.options.accountId)
      if (result.issues.length > 0) throw new Error(`快照 ${name} 对账失败：${result.issues.join('; ')}`)
      if (result.state.blocked) throw new Error(`快照 ${name} 无法恢复：${result.state.blockedReason ?? '版本不兼容'}`)
      await writeSnapshot(this.store, this.backups(), 'pre-restore')
      await this.store.replace(next)
      this.state = result.state
      this.loading = Promise.resolve(result.state)
      return this.state
    })
  }

  /** Refresh position marks for the views only; never writes the ledger. */
  async markPrices(marks: readonly { symbol: string; last: number }[]): Promise<FuturesAccountState> {
    return this.enqueue(async () => {
      const state = await this.ensureLoaded()
      for (const mark of marks) {
        for (const position of Object.values(state.positions)) {
          if (position.symbol !== mark.symbol) continue
          if (!Number.isFinite(mark.last) || mark.last <= 0) continue
          position.lastPrice = quantizePrice(mark.last, position.tickSize)
        }
      }
      return state
    })
  }
}
