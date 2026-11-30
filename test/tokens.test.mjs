/**
 * The chip's token reading covers a whole Session tree: nested delegation adds
 * once, a Session the client has not attached adds nothing, and a row that is
 * not part of the tree is never counted.
 */
import assert from 'node:assert/strict'

const captured = {}
globalThis.window = { __ModuleLoader__: { load: registration => { captured.registration = registration } } }
await import('../lib/client.js')

const module_ = captured.registration.factory(() => ({}))
const { formatTokens, tokensOf, readTokens } = module_.internals

const usage = (uncachedInputTokens, outputTokens, cacheReadTokens = 0, cacheWriteTokens = 0) =>
  ({ uncachedInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens })

const row = (id, parentId, tokenUsage) => ({
  id,
  ...parentId === undefined ? {} : { parentId },
  ...tokenUsage === undefined ? {} : { projectionValues: { tokenUsage } },
})

{
  // root ← member ← nested member, plus a sibling tree that must stay out.
  const byId = {
    root: row('root', undefined, usage(100, 20)),
    member: row('member', 'root', usage(200, 30)),
    nested: row('nested', 'member', usage(7, 3, 40)),
    other: row('other', undefined, usage(9_999, 9_999)),
  }
  const result = readTokens(byId, 'root')
  assert.equal(result.total, 120 + 230 + 50)
  assert.equal(result.own, 120)
  assert.equal(result.counted, 3)
  assert.equal(result.sessions, 3)
}

{
  // A retained child with no attached usage contributes nothing but is still a tree member.
  const byId = {
    root: row('root', undefined, usage(10, 5)),
    member: row('member', 'root'),
  }
  const result = readTokens(byId, 'root')
  assert.equal(result.total, 15)
  assert.equal(result.own, 15)
  assert.equal(result.counted, 1)
  assert.equal(result.sessions, 2)
}

{
  // A cycle must not hang the walk or double-count.
  const byId = {
    root: row('root', 'member', usage(10, 0)),
    member: row('member', 'root', usage(5, 0)),
  }
  const result = readTokens(byId, 'root')
  assert.equal(result.total, 15)
  assert.equal(result.counted, 2)
  assert.equal(result.sessions, 2)
}

{
  assert.equal(tokensOf(undefined), undefined)
  assert.equal(tokensOf(usage(1, 2, 3, 4)), 10)
  assert.equal(formatTokens(0), '0')
  assert.equal(formatTokens(999), '999')
  assert.equal(formatTokens(1_000), '1k')
  assert.equal(formatTokens(12_345), '12.3k')
  assert.equal(formatTokens(150_000), '150k')
  assert.equal(formatTokens(999_499), '999k')
  assert.equal(formatTokens(999_500), '1M')
  assert.equal(formatTokens(1_234_567), '1.2M')
}
