/**
 * The tree record must outlive the process.
 *
 * A tree's work happens mostly in its members, so the root Session's own
 * projection is only the captain's share of the time. These checks pin the
 * record that makes a cold process report the whole tree, the monotone add of
 * observed intervals on top of it, and the one-shot rebuild from stored logs
 * for trees that predate the record.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'session-timer-durable-'))
const file = join(process.env.DSH_HOME, 'session-timer-trees.json')

const { apply } = await import('../lib/index.js')

function sessionOf(id, parentSession) {
  return { id, header: { id, ...parentSession === undefined ? {} : { parentSession } } }
}

function harness(persistence) {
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
    get: name => (name === 'sessionPersistence' ? persistence : undefined),
    sessionProjections: {
      register(def) {
        definition = def
        return Promise.resolve({ stateOf: () => ({ ownClosedMs: 0, ownOpenSince: null }), dispose() {} })
      },
    },
  }
  apply(ctx)
  const emit = (session, event) => listeners.get('session/event')(session, event)
  const view = state => definition.wire.view(state)
  const rootState = (ownClosedMs = 0) => ({ sessionId: 'root', rootId: 'root', startedAt: 0, ownClosedMs, ownOpenSince: null, turns: 0, lastEventAt: null })
  return { sessions, emit, view, rootState }
}

const SECOND = 1000
const HOUR = 60 * 60 * SECOND

{
  // A cold process: no live tree, no events. The record alone must report the
  // tree, otherwise a six-hour AgentTeams Session falls back to the captain's
  // forty minutes of turns (the reported bug).
  writeFileSync(file, JSON.stringify({ root: { ms: 6 * HOUR, at: Date.now() } }))
  const { view, rootState } = harness(undefined)
  assert.equal(view(rootState(40 * 60 * SECOND)).activeMs, 6 * HOUR, 'the record seeds a tree this process never observed')
  assert.equal(view(rootState(40 * 60 * SECOND)).openSince, null, 'a turn left open by a dead process stops counting')
}

{
  // Observed intervals add on top of the record and never shrink it.
  writeFileSync(file, JSON.stringify({ root: { ms: 2 * HOUR, at: Date.now() } }))
  const { sessions, emit, view, rootState } = harness(undefined)
  const root = sessionOf('root')
  sessions.set('root', root)
  emit(root, { type: 'turn/start', time: 1000 })
  emit(root, { type: 'turn/end', time: 6000 })
  assert.equal(view(rootState(0)).activeMs, 2 * HOUR + 5 * SECOND, 'observed time is added to the record')
  assert.equal(view(rootState(0)).openSince, null)
}

{
  // A tree with no record but with stored logs is rebuilt once, so Sessions
  // that predate this build show their members' time too.
  const logs = {
    root: [
      { type: 'turn/start', time: 0 },
      { type: 'turn/end', time: SECOND },
    ],
    member: [
      { type: 'turn/start', time: 2 * SECOND },
      { type: 'turn/end', time: 10 * SECOND },
    ],
    // A turn interrupted by a crash: counted up to the Session's last event.
    orphan: [
      { type: 'turn/start', time: 20 * SECOND },
      { type: 'message', time: 30 * SECOND },
    ],
    // A lone Session is already durable through its own projection.
    other: [
      { type: 'turn/start', time: 0 },
      { type: 'turn/end', time: 99 * SECOND },
    ],
  }
  writeFileSync(file, '{}')
  const persistence = {
    async list() {
      return Object.keys(logs).map(id => ({
        header: id === 'member' || id === 'orphan'
          ? { id, parentSession: 'root' }
          : { id },
      }))
    },
    async open(id) {
      return { read: async () => ({ events: logs[id] }), close: async () => {} }
    },
  }
  const { view, rootState } = harness(persistence)
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(
    view(rootState(0)).activeMs,
    SECOND + 8 * SECOND + 10 * SECOND,
    'the stored logs rebuild the whole tree, including an interrupted turn',
  )
}

{
  // The record is written back, so the next process starts from it.
  writeFileSync(file, '{}')
  const { sessions, emit } = harness(undefined)
  const root = sessionOf('root')
  sessions.set('root', root)
  emit(root, { type: 'turn/start', time: 1000 })
  emit(root, { type: 'turn/end', time: 30 * SECOND })
  await new Promise(resolve => setTimeout(resolve, 2400))
  const written = JSON.parse(readFileSync(file, 'utf8'))
  assert.ok(written.root !== undefined, 'a closed interval reaches the file')
  assert.equal(written.root.ms, 29 * SECOND)
}

console.log('session-timer: durable tree record OK')