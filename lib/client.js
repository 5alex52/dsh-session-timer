// Generated from src/client.js by scripts/build.mjs; do not edit.
;(function () {
  const registry = window.__ModuleLoader__
  if (registry === undefined || typeof registry.load !== 'function') {
    console.error('dsh-session-timer: window.__ModuleLoader__ is unavailable')
    return
  }
  registry.load({
    id: 'dsh-session-timer',
    factory: function (require) {
      var module = { exports: {} }
      var exports = module.exports
/**
 * Browser half: one chip in the Session header showing the Session tree's active
 * time and its token total. Every row of the tree carries the same host clock
 * (the union of all open turns in the tree), so the freshest row decides the
 * reading and a local tick advances the open interval between host publications.
 * Tokens come from the durable `tokenUsage` projection of every Session in the
 * tree, so the reading covers the Session plus all of its subagents.
 */
const React = require('react')

const SECOND_MS = 1000

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / SECOND_MS))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = value => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

function useSnapshot(store) {
  return React.useSyncExternalStore(
    listener => {
      const unsubscribe = store.subscribe(listener)
      return typeof unsubscribe === 'function' ? unsubscribe : () => unsubscribe?.dispose?.()
    },
    () => store.getSnapshot(),
  )
}

/**
 * Pick the freshest tree clock across the rows that report it. A greater
 * accumulated total is always the newer reading; on a tie an open interval wins,
 * because the row that observed the interval opening advanced without adding
 * accumulated time.
 */
function readClock(rows, rootId) {
  let activeMs = 0
  let openSince = null
  for (const row of rows) {
    const value = row.projectionValues?.sessionTimer
    if (value === undefined || value.rootId !== rootId) continue
    if (value.activeMs > activeMs) {
      activeMs = value.activeMs
      openSince = value.openSince
      continue
    }
    if (value.activeMs === activeMs && openSince === null && value.openSince !== null) {
      openSince = value.openSince
    }
  }
  return { activeMs, openSince }
}

/** Compact token count: `987`, `12.3k`, `1.4M`. Rounding never yields `1000k`. */
function formatTokens(value) {
  const scaled = next => (next >= 100 ? String(Math.round(next)) : String(Math.round(next * 10) / 10))
  if (value < 1_000) return String(value)
  if (value < 999_500) return `${scaled(value / 1_000)}k`
  return `${scaled(value / 1_000_000)}M`
}

/** Sum the four disjoint durable provider-usage buckets of one Session. */
function tokensOf(usage) {
  return usage === undefined
    ? undefined
    : usage.uncachedInputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
}

/**
 * Total tokens of one Session tree: the root Session plus every Session delegated
 * from it, including nested delegation. Rows the client has not attached carry no
 * usage, so such a Session adds nothing rather than failing the whole reading.
 */
function readTokens(byId, rootId) {
  const children = new Map()
  for (const row of Object.values(byId)) {
    const parentId = row.parentId
    if (parentId === undefined) continue
    const bucket = children.get(parentId)
    if (bucket === undefined) children.set(parentId, [row.id])
    else bucket.push(row.id)
  }
  const seen = new Set()
  const stack = [rootId]
  let total = 0
  let own = 0
  let counted = 0
  let sessions = 0
  while (stack.length > 0) {
    const id = stack.pop()
    if (seen.has(id)) continue
    seen.add(id)
    sessions += 1
    const value = tokensOf(byId[id]?.projectionValues?.tokenUsage)
    if (value !== undefined) {
      total += value
      counted += 1
      if (id === rootId) own = value
    }
    for (const child of children.get(id) ?? []) stack.push(child)
  }
  return { total, own, counted, sessions }
}

function Chip(props) {
  const { sessionId, sessions } = props
  const list = useSnapshot(sessions)
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), SECOND_MS)
    return () => clearInterval(timer)
  }, [])

  const rows = Object.values(list.byId)
  const own = sessionId === undefined ? undefined : list.byId[sessionId]
  const projected = own?.projectionValues?.sessionTimer
  if (projected === undefined) return null

  const clock = readClock(rows, projected.rootId)
  const counting = clock.openSince !== null && now >= clock.openSince
  const activeMs = clock.activeMs + (counting ? now - clock.openSince : 0)
  const tokens = readTokens(list.byId, projected.rootId)
  const startedAt = projected.startedAt

  const elapsed = startedAt === null ? 0 : Math.max(0, now - startedAt)
  const idleMs = Math.max(0, elapsed - activeMs)
  const time = `⏱ ${formatDuration(activeMs)}`
  const label = tokens.counted === 0 ? time : `${time} · ${formatTokens(tokens.total)}`
  const tokenLines = tokens.counted === 0
    ? ['Tokens unavailable for this tree']
    : [
      tokens.counted === 1
        ? `Tokens ${tokens.total.toLocaleString()}`
        : `Tokens ${tokens.total.toLocaleString()} (session ${tokens.own.toLocaleString()}`
          + ` + subagents ${(tokens.total - tokens.own).toLocaleString()})`,
      tokens.counted === tokens.sessions
        ? `${tokens.sessions} session(s) in the tree`
        : `${tokens.counted} of ${tokens.sessions} session(s) in the tree report usage`,
    ]
  const title = [
    startedAt === null ? 'Start time unavailable' : `Started ${new Date(startedAt).toLocaleString()}`,
    `Active ${formatDuration(activeMs)} (${counting ? 'counting' : 'paused'})`,
    `Idle ${formatDuration(idleMs)}`,
    ...tokenLines,
  ].join('\n')

  return React.createElement('span', {
    title,
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      height: '24px',
      padding: '0 8px',
      borderRadius: '6px',
      fontSize: '12px',
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
      color: counting
        ? 'var(--dsw-alias-text-primary, inherit)'
        : 'var(--dsw-alias-text-secondary, inherit)',
      background: 'var(--dsw-alias-surface-2, rgba(127,127,127,0.12))',
      userSelect: 'none',
    },
  }, label)
}

module.exports = {
  name: 'session-timer',
  inject: ['slots', 'sessions'],
  /** Pure readings, exposed for the unit tests: rendering has no other logic. */
  internals: { formatDuration, formatTokens, tokensOf, readTokens, readClock },
  apply(ctx) {
    ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'session-timer',
      order: 5,
      inject: () => ({ sessions: ctx.sessions.list }),
    }, Chip))
  },
}

      return module.exports
    },
  })
})()
