/**
 * The tree clock must be current at the moment the Session-projection registry
 * publishes a client view.
 *
 * The registry recomputes a view only while folding an event, and the chip's
 * view reads the live tree clock. A handler registered after the registry's
 * own drive therefore publishes the interval opened or closed by the PREVIOUS
 * event: a subagent turn would be reported under the subagent's own tree root
 * (fresh frames ignored by the chip), and the closing turn would keep the clock
 * "counting" forever. Only a page reload recomputed it from the live tree.
 *
 * These checks drive the real @deepseek-ai/dsh-session-projection registry, so
 * they pin the listener ordering too. They skip when the DeepSeek Harness
 * checkout is absent (set DSH_CHECKOUT to point at it).
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'node:path'

import * as plugin from '../lib/index.js'

// The host half writes one durable tree record; keep a test run out of the
// real DSH home.
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'session-timer-ordering-'))

const here = dirname(fileURLToPath(import.meta.url))
const checkout = resolve(process.env.DSH_CHECKOUT ?? join(here, '..', '..', 'deepseek-harness'))
const registryPath = join(checkout, 'packages', 'session', 'session-projection', 'lib', 'index.js')
const cordisPath = join(checkout, 'vendor', 'cordis', 'lib', 'index.js')

if (!existsSync(registryPath) || !existsSync(cordisPath)) {
  console.log(`session-timer: ordering checks skipped (no DeepSeek Harness checkout at ${checkout})`)
  process.exit(0)
}

const { Context } = await import(pathToFileURL(cordisPath).href)
const { default: SessionProjectionRegistry } = await import(pathToFileURL(registryPath).href)

/** Minimal committed-Session stand-in: the projection registry reads the log by sequence. */
class FakeSession {
  constructor(id, parentSession) {
    this.id = id
    this.header = { id, parentSession }
    this.log = []
  }

  get inheritedEventCount() { return 0 }
  get seq() { return this.log.length }
  snapshotEvents(from = 0, to) { return this.log.slice(from, to) }
  eventAt(seq) { const event = this.log[seq]; return event !== undefined && event.seq === seq ? event : undefined }
  append(event) { this.log.push(event) }
}

/**
 * Mount the real registry and this plugin over a fake Session store.
 * @returns the context, the Session factory, the event emitter, and captured frames.
 */
async function harness() {
  const sessions = new Map()
  const ctx = new Context()
  ctx.reflect.provide('sessions', {
    get: id => sessions.get(String(id)),
    list: () => [...sessions.values()],
  })
  await ctx.plugin(SessionProjectionRegistry)
  const frames = []
  const emit = (session, event) => {
    const committed = { ...event, seq: session.seq }
    session.append(committed)
    ctx.emit('session/event', session, committed)
  }
  const session = (id, parentSession) => {
    const created = new FakeSession(id, parentSession)
    sessions.set(id, created)
    return created
  }
  const load = async () => {
    ctx.sessionProjections.onChanged((owner, key, value) => {
      if (key === 'sessionTimer') frames.push({ sessionId: String(owner.id), value })
    })
    await ctx.plugin({ name: plugin.name, inject: plugin.inject, apply: plugin.apply })
  }
  return { ctx, session, emit, frames, load }
}

{
  const { session, emit, frames, load } = await harness()
  const root = session('root')
  const member = session('member', 'root')
  await load()

  emit(root, { type: 'turn/start', time: 1000 })
  assert.deepEqual(
    frames.at(-1),
    { sessionId: 'root', value: { rootId: 'root', startedAt: 1000, activeMs: 0, openSince: 1000, turns: 1 } },
    'the opening interval is published with the event that opens it',
  )

  emit(member, { type: 'turn/start', time: 2000 })
  assert.equal(frames.at(-1).sessionId, 'member')
  assert.equal(frames.at(-1).value.rootId, 'root', 'a subagent frame names the tree root, not the subagent')
  assert.equal(frames.at(-1).value.openSince, 1000, 'the nested interval keeps the tree interval start')

  emit(member, { type: 'turn/end', time: 4000 })
  assert.equal(frames.at(-1).value.openSince, 1000, 'closing a nested turn keeps the tree interval open')

  emit(root, { type: 'turn/end', time: 6000 })
  const closed = frames.at(-1).value
  assert.equal(closed.activeMs, 5000, 'the tree interval is folded in when it closes')
  assert.equal(closed.openSince, null, 'the last published value stops counting')
}

{
  // A resumed Session: the durable projection already holds closed time the
  // process never observed, and the first frame must include it.
  const { session, emit, frames, load } = await harness()
  const root = session('root')
  emit(root, { type: 'turn/start', time: 0 })
  emit(root, { type: 'turn/end', time: 100000 })
  await new Promise(resolve => setTimeout(resolve, 0))

  await load()
  emit(root, { type: 'turn/start', time: 200000 })
  assert.equal(frames.at(-1).value.activeMs, 100000, 'the first frame carries the durable closed time')
  assert.equal(frames.at(-1).value.openSince, 200000)

  await new Promise(resolve => setTimeout(resolve, 0))
  emit(root, { type: 'turn/end', time: 210000 })
  assert.equal(frames.at(-1).value.activeMs, 110000, 'observed time accumulates on the durable seed')
  assert.equal(frames.at(-1).value.openSince, null)
}

{
  // A turn that is never closed by a `turn/end` (a disposed Session) must not
  // keep the tree clock open forever.
  const { ctx, session, emit, frames, load } = await harness()
  const root = session('root')
  const member = session('member', 'root')
  await load()

  emit(member, { type: 'turn/start', time: 1000 })
  ctx.emit('session/disposed', member)
  emit(root, { type: 'turn/start', time: 3000 })
  emit(root, { type: 'turn/end', time: 4000 })
  assert.equal(frames.at(-1).value.openSince, null, 'a disposed Session closes its open turn in the tree clock')
}

console.log('session-timer: projection ordering OK')