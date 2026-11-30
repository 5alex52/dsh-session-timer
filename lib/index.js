/**
 * Host half: one active-time clock per Session tree.
 *
 * The tree is the Session plus every subagent Session delegated from it. The
 * clock counts wall time during which at least one Session of the tree has an
 * open turn, so neither shape of delegation is miscounted:
 *
 * - a blocking delegation keeps the parent turn open while the child works, so
 *   the child interval nests inside the parent's and counts once;
 * - a yielding delegation (AgentTeams and any captain that ends its turn while
 *   members work) closes the parent turn, so the member interval counts on its
 *   own even though the parent produced no events.
 *
 * Only the open-turn state of live Sessions is tracked here: a Session's own
 * turn time is folded into the durable `sessionTimer` projection, which seeds a
 * tree clock the first time the process observes that tree.
 *
 * The clock also outlives the process. A tree whose work happened in its
 * members produced almost no events in the root Session, so the root's own
 * durable time is a small fraction of the tree's: rebuilding the clock from it
 * after a restart collapsed a six-hour AgentTeams Session to the captain's
 * forty minutes of turns, and only a page reload over a still-warm process
 * showed the real figure. Every observed tree therefore writes its running
 * total to `<DSH_HOME>/session-timer-trees.json`, keyed by root Session id,
 * and the wire view floors its reading with that record — so the first frame of
 * a cold process already reports the tree's history, and trees that predate the
 * record are rebuilt once from the stored logs.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

export const name = 'session-timer'
export const inject = ['sessionProjections', 'sessions']

/** A write is coalesced at most this long after the boundary that caused it. */
const SAVE_DELAY_MS = 2000
/** Records kept in the tree file; the least recently touched trees are dropped. */
const MAX_RECORDS = 500

const stateSchema = z.object({
  sessionId: z.string(),
  rootId: z.string(),
  startedAt: z.number().nullable(),
  ownClosedMs: z.number(),
  ownOpenSince: z.number().nullable(),
  turns: z.number(),
  lastEventAt: z.number().nullable(),
})

const viewSchema = z.object({
  rootId: z.string(),
  startedAt: z.number().nullable(),
  activeMs: z.number(),
  openSince: z.number().nullable(),
  turns: z.number(),
})

/**
 * Resolve the tree file: the DSH home keeps it beside the other runtime state.
 * @returns absolute path of the durable tree record.
 */
function treeFilePath() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'session-timer-trees.json')
}

/**
 * Sum the merged length of turn intervals.
 * @param spans - `[start, end]` pairs in milliseconds; overlapping pairs count once.
 * @returns total covered milliseconds.
 */
function spanTotal(spans) {
  if (spans.length === 0) return 0
  const sorted = [...spans].sort((left, right) => left[0] - right[0])
  let total = 0
  let start = sorted[0][0]
  let end = sorted[0][1]
  for (let index = 1; index < sorted.length; index += 1) {
    const [nextStart, nextEnd] = sorted[index]
    if (nextStart > end) {
      total += end - start
      start = nextStart
      end = nextEnd
      continue
    }
    if (nextEnd > end) end = nextEnd
  }
  return total + (end - start)
}

/**
 * Open the durable tree record. The file is read once, synchronously, so the
 * wire view — which is a pure function — can floor a reading with it.
 * @param logger - host logger used for one warning if the file cannot be written.
 * @returns reads, monotone writes, and a coalescing flush.
 */
function createTreeStore(logger) {
  const path = treeFilePath()
  const records = new Map()
  let timer
  let warned = false

  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    for (const [id, value] of Object.entries(parsed)) {
      const ms = typeof value === 'number' ? value : value?.ms
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) continue
      const at = typeof value === 'object' && value !== null && typeof value.at === 'number' ? value.at : 0
      records.set(id, { ms, at })
    }
  } catch {
    // A missing or unreadable record only costs the cold-start floor.
  }

  function flush() {
    const kept = [...records.entries()]
      .sort((left, right) => right[1].at - left[1].at)
      .slice(0, MAX_RECORDS)
    const body = {}
    for (const [id, record] of kept) body[id] = { ms: record.ms, at: record.at }
    try {
      const temporary = `${path}.tmp`
      writeFileSync(temporary, `${JSON.stringify(body)}\n`)
      renameSync(temporary, path)
    } catch (error) {
      if (warned) return
      warned = true
      logger?.warn?.(`session-timer: cannot write ${path}: ${String(error)}`)
    }
  }

  return {
    /** @param id - root Session id. @returns recorded tree milliseconds, 0 when absent. */
    get: id => records.get(id)?.ms ?? 0,
    /** @param id - root Session id. @returns whether a record exists at all. */
    has: id => records.has(id),
    /**
     * Raise one tree record. A reading never shrinks: the file is a floor for
     * processes that did not observe the work.
     * @param id - root Session id.
     * @param ms - tree milliseconds observed so far.
     */
    set(id, ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return
      const at = Date.now()
      const previous = records.get(id)
      if (previous !== undefined && previous.ms >= ms) previous.at = at
      else records.set(id, { ms, at })
      if (timer !== undefined) return
      timer = setTimeout(() => {
        timer = undefined
        flush()
      }, SAVE_DELAY_MS)
      timer.unref?.()
    },
  }
}

export function apply(ctx) {
  /** Union clocks keyed by tree root: open turn depth, accumulated time, current interval start. */
  const trees = new Map()
  /** Session id → tree root id, filled from the header lineage of every observed Session. */
  const roots = new Map()
  /** Session id → open turn count for this process. */
  const sessionTurns = new Map()
  /** Registration handle, available once the async registration settles. */
  const unit = { handle: undefined }
  const store = createTreeStore(ctx.logger)

  /**
   * Resolve the tree root of one Session by walking its header lineage through
   * the Session store.
   * @param session - Session whose committed event is being observed.
   * @returns the root Session id.
   */
  function rootOf(session) {
    const chain = []
    let current = session
    for (let depth = 0; depth < 64; depth += 1) {
      const id = String(current.id)
      const cached = roots.get(id)
      if (cached !== undefined) {
        for (const entry of chain) roots.set(entry, cached)
        return cached
      }
      chain.push(id)
      const parentId = current.header.parentSession
      const parent = parentId === undefined ? undefined : ctx.sessions.get(parentId)
      if (parent === undefined) {
        for (const entry of chain) roots.set(entry, id)
        return id
      }
      current = parent
    }
    const fallback = String(session.id)
    for (const entry of chain) roots.set(entry, fallback)
    return fallback
  }

  /**
   * Write one tree's closed total to the durable record. Only closed intervals
   * are recorded: an interval that is still open has no end, and a process that
   * dies mid-turn would otherwise persist a reading this Session's own
   * projection cannot continue.
   * @param rootId - root Session id.
   */
  function persist(rootId) {
    const tree = trees.get(rootId)
    if (tree === undefined) return
    const open = tree.since === null ? 0 : Math.max(0, Date.now() - tree.since)
    store.set(rootId, tree.activeMs + open)
  }

  /**
   * Mark one Session's turn boundary in its tree clock.
   * @param session - Session whose turn boundary was observed.
   * @param event - the `turn/start` or `turn/end` event.
   */
  function advance(session, event) {
    const rootId = rootOf(session)
    let tree = trees.get(rootId)
    if (tree === undefined) {
      tree = createTree(rootId)
      trees.set(rootId, tree)
    }
    const sessionId = String(session.id)
    const open = sessionTurns.get(sessionId) ?? 0
    if (event.type === 'turn/start') {
      sessionTurns.set(sessionId, open + 1)
      tree.depth += 1
      if (tree.depth === 1) tree.since = event.time
      return
    }
    if (open === 0) return
    sessionTurns.set(sessionId, open - 1)
    tree.depth -= 1
    if (tree.depth > 0) return
    tree.depth = 0
    if (tree.since !== null && event.time > tree.since) tree.activeMs += event.time - tree.since
    tree.since = null
    persist(rootId)
  }

  /**
   * Build the clock for a tree this process has not observed yet. The durable
   * projection keeps the root Session's closed-turn time and the tree record
   * keeps the whole tree's, so a tree resumed from disk does not restart at
   * zero, and a tree whose work happened in its members does not restart at the
   * root's share.
   *
   * The record is already in memory, so the very first frame of a cold process
   * is right. The root's own projection needs a microtask: the read runs after
   * the in-flight append that created this clock has committed, and until it
   * lands the wire view floors the reading with the root state's own closed
   * time, so a first published value never reports zero over a Session that
   * already has history.
   * @param rootId - root Session id.
   * @returns the clock, seeded asynchronously.
   */
  function createTree(rootId) {
    const tree = { depth: 0, activeMs: store.get(rootId), since: null, seeded: false }
    queueMicrotask(() => {
      if (unit.handle === undefined) return
      const rootSession = ctx.sessions.get(rootId)
      if (rootSession === undefined || trees.get(rootId) !== tree) return
      const state = unit.handle.stateOf(rootSession)
      if (state.ownClosedMs > tree.activeMs) tree.activeMs = state.ownClosedMs
      tree.seeded = true
    })
    return tree
  }

  /**
   * Rebuild a tree's record from the stored logs of every member, so a tree
   * that lost its record (or predates it) still reports its whole history.
   * Only trees that actually have members need this: a lone Session's own turns
   * are already durable in its projection.
   * @param persistence - the mounted persistence service.
   */
  async function backfill(persistence) {
    const snapshots = await persistence.list()
    const headers = new Map()
    for (const snapshot of snapshots) headers.set(String(snapshot.header.id), snapshot.header)
    const children = new Map()
    for (const [id, header] of headers) {
      const parentId = header.parentSession === undefined ? undefined : String(header.parentSession)
      if (parentId === undefined || !headers.has(parentId)) continue
      const bucket = children.get(parentId)
      if (bucket === undefined) children.set(parentId, [id])
      else bucket.push(id)
    }
    for (const id of headers.keys()) {
      if (children.get(id) === undefined) continue
      if (store.has(id)) continue
      try {
        const ms = await unionOf(persistence, id, children)
        if (ms > 0) store.set(id, ms)
      } catch (error) {
        ctx.logger?.warn?.(`session-timer: cannot rebuild the tree of ${id}: ${String(error)}`)
      }
    }
  }

  /**
   * Read one tree's turn events and return the union of its intervals.
   * @param persistence - the mounted persistence service.
   * @param rootId - root Session id.
   * @param children - parent Session id → child Session ids.
   * @returns total covered milliseconds of the whole tree.
   */
  async function unionOf(persistence, rootId, children) {
    const spans = []
    const stack = [rootId]
    const seen = new Set()
    while (stack.length > 0) {
      const id = stack.pop()
      if (seen.has(id)) continue
      seen.add(id)
      for (const child of children.get(id) ?? []) stack.push(child)
      let handle
      try {
        handle = await persistence.open(id, 'read')
        const { events } = await handle.read()
        let last = 0
        const open = []
        for (const event of events) {
          if (typeof event.time === 'number' && event.time > last) last = event.time
          if (event.type !== 'turn/start' && event.type !== 'turn/end') continue
          if (event.type === 'turn/start') open.push(event.time)
          else if (open.length > 0) {
            const start = open.pop()
            spans.push([start, Math.max(start, event.time)])
          }
        }
        // A turn interrupted by a crash has no closing event: count it up to the
        // last event of that Session rather than dropping its time.
        for (const start of open) spans.push([start, Math.max(start, last)])
      } catch (error) {
        if (id === rootId) throw error
      } finally {
        if (handle !== undefined) await handle.close().catch(() => {})
      }
    }
    return spanTotal(spans)
  }

  // The tree clock must be current before the projection registry folds the
  // same event and publishes its client view: the wire view reads `trees`, and
  // the registry only recomputes a view when that unit's state changes. A
  // listener appended after the registry's drive would publish the interval
  // that opened or closed BEFORE this event, leaving the chip stuck (paused
  // during a running turn, or still counting after the turn ended) until the
  // next event of that Session — only a page reload recomputed it from the
  // live tree. `prepend` keeps this handler ahead of the registry's drive.
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/start' && event.type !== 'turn/end') return
    advance(session, event)
  }, { global: true, prepend: true })

  // A Session disposed while one of its turns is still open (a killed
  // subagent, a torn-down scope) never logs the matching `turn/end`. Its open
  // turns must be closed here, or the tree clock stays open and the chip keeps
  // counting wall time for work that stopped.
  ctx.on('session/disposed', session => {
    const sessionId = String(session.id)
    const open = sessionTurns.get(sessionId) ?? 0
    sessionTurns.delete(sessionId)
    if (open > 0) {
      const rootId = rootOf(session)
      const tree = trees.get(rootId)
      if (tree !== undefined) {
        tree.depth = Math.max(0, tree.depth - open)
        if (tree.depth === 0) {
          if (tree.since !== null) tree.activeMs += Math.max(0, Date.now() - tree.since)
          tree.since = null
          persist(rootId)
        }
      }
    }
    roots.delete(sessionId)
  }, { global: true })

  const pending = ctx.sessionProjections.register({
    key: 'sessionTimer',
    stateVersion: 2,
    stateSchema,
    init: header => ({
      sessionId: String(header.id),
      rootId: String(header.id),
      startedAt: null,
      ownClosedMs: 0,
      ownOpenSince: null,
      turns: 0,
      lastEventAt: null,
    }),
    apply: (state, event) => {
      const startedAt = state.startedAt ?? event.time
      if (event.type === 'turn/start') {
        return {
          ...state,
          startedAt,
          lastEventAt: event.time,
          ownOpenSince: event.time,
          turns: state.turns + 1,
        }
      }
      if (event.type === 'turn/end') {
        const openSince = state.ownOpenSince
        return {
          ...state,
          startedAt,
          lastEventAt: event.time,
          ownClosedMs: state.ownClosedMs + (openSince === null ? 0 : Math.max(0, event.time - openSince)),
          ownOpenSince: null,
        }
      }
      return { ...state, startedAt, lastEventAt: event.time }
    },
    wire: {
      viewSchema,
      view: state => {
        const rootId = roots.get(state.sessionId) ?? state.rootId
        const tree = trees.get(rootId)
        // The tree record is the only reading that survives a restart whole:
        // a cold process has no live tree, and the root's own closed time is
        // the captain's share, not the tree's.
        const durable = store.get(rootId)
        if (tree === undefined) {
          return {
            rootId,
            startedAt: state.startedAt,
            activeMs: Math.max(state.ownClosedMs, durable),
            // A turn left open by a dead process stops counting: no live tree
            // owns that interval any more.
            openSince: null,
            turns: state.turns,
          }
        }
        // A tree this process created but has not seeded yet (the durable
        // read is queued) must not report less than the root's own closed time.
        const floor = !tree.seeded && state.sessionId === rootId ? state.ownClosedMs : 0
        return {
          rootId,
          startedAt: state.startedAt,
          activeMs: Math.max(tree.activeMs, floor, durable),
          openSince: tree.since,
          turns: state.turns,
        }
      },
    },
  })

  ctx.effect(() => () => {
    void pending
      .then(handle => {
        handle.dispose()
      })
      .catch(error => {
        ctx.logger?.warn?.(`session-timer: projection dispose failed: ${String(error)}`)
      })
  }, 'session-timer: projection')

  void pending.then(handle => {
    unit.handle = handle
  })

  // One-shot repair for trees that predate the record: read their stored logs
  // once, in the background, so a Session from before this build still shows
  // the whole tree's time. Persistence is optional — without it the record only
  // ever covers trees observed by this plugin.
  const startBackfill = persistence => {
    if (persistence === undefined) return
    setTimeout(() => {
      void backfill(persistence).catch(error => {
        ctx.logger?.warn?.(`session-timer: tree backfill failed: ${String(error)}`)
      })
    }, 0).unref?.()
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['sessionPersistence'], child => {
      startBackfill(child.sessionPersistence)
    })
  } else {
    startBackfill(ctx.get?.('sessionPersistence'))
  }
}