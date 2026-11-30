/**
 * Sanity checks for the tree clock: nested delegation must count once, a
 * delegation that outlives the parent turn must count on its own, and the wire
 * view must expose the running interval.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The host half writes one durable tree record; keep a test run out of the
// real DSH home.
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'session-timer-union-'))

import { apply } from '../lib/index.js'

function sessionOf(id, parentSession) {
  return { id, header: { id, parentSession } }
}

function harness() {
  const sessions = new Map()
  const listeners = new Map()
  let definition
  const ctx = {
    sessions: { get: id => sessions.get(String(id)) },
    on(name, listener) {
      listeners.set(name, listener)
      return () => listeners.delete(name)
    },
    effect() {},
    logger: { warn() {} },
    sessionProjections: {
      register(def) {
        definition = def
        return Promise.resolve({ stateOf: () => ({ ownClosedMs: 0, ownOpenSince: null }), dispose() {} })
      },
    },
  }
  apply(ctx)
  const emit = (session, event) => listeners.get('session/event')(session, event)
  const turnStart = (session, time) => emit(session, { type: 'turn/start', time })
  const turnEnd = (session, time) => emit(session, { type: 'turn/end', time })
  const view = state => definition.wire.view(state)
  return { sessions, turnStart, turnEnd, view }
}

{
  const { sessions, turnStart, turnEnd, view } = harness()
  const parent = sessionOf('root')
  const child = sessionOf('child', 'root')
  sessions.set('root', parent)
  sessions.set('child', child)
  turnStart(parent, 1000)
  turnStart(child, 2000)
  turnEnd(child, 4000)
  turnEnd(parent, 6000)
  const value = view({ sessionId: 'root', rootId: 'root', startedAt: 1000, ownClosedMs: 0, ownOpenSince: null, turns: 1, lastEventAt: 6000 })
  assert.equal(value.activeMs, 5000, 'nested delegation counts once')
  assert.equal(value.openSince, null)
}

{
  const { sessions, turnStart, turnEnd, view } = harness()
  const parent = sessionOf('root')
  const member = sessionOf('member', 'root')
  sessions.set('root', parent)
  sessions.set('member', member)
  turnStart(parent, 1000)
  turnEnd(parent, 2000)
  turnStart(member, 3000)
  const running = view({ sessionId: 'root', rootId: 'root', startedAt: 1000, ownClosedMs: 0, ownOpenSince: null, turns: 1, lastEventAt: 2000 })
  assert.equal(running.activeMs, 1000, 'parent turn counted')
  assert.equal(running.openSince, 3000, 'member turn opens the tree interval')
  turnEnd(member, 9000)
  const closed = view({ sessionId: 'root', rootId: 'root', startedAt: 1000, ownClosedMs: 0, ownOpenSince: null, turns: 1, lastEventAt: 2000 })
  assert.equal(closed.activeMs, 7000, 'yielding delegation counts beyond the parent turn')
  assert.equal(closed.openSince, null)
  assert.equal(closed.rootId, 'root')
}

{
  const { sessions, turnStart, turnEnd, view } = harness()
  const parent = sessionOf('root')
  const child = sessionOf('child', 'root')
  sessions.set('root', parent)
  sessions.set('child', child)
  turnStart(child, 1000)
  const childView = view({ sessionId: 'child', rootId: 'child', startedAt: 1000, ownClosedMs: 0, ownOpenSince: 1000, turns: 1, lastEventAt: 1000 })
  assert.equal(childView.rootId, 'root', 'a child reports its tree root')
  assert.equal(childView.openSince, 1000)
  turnEnd(child, 2500)
}

console.log('session-timer: union clock OK')