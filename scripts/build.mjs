/**
 * Wrap the browser half into the loader's registration format.
 *
 * The client source is already CommonJS with a single `react` require, and the
 * loader supplies `require`, so no bundling step is involved: the source is
 * copied verbatim inside the registration factory.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
const wrapped = `// Generated from src/client.js by scripts/build.mjs; do not edit.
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
${source}
      return module.exports
    },
  })
})()
`
writeFileSync(new URL('../lib/client.js', import.meta.url), wrapped)
console.log(`lib/client.js: ${wrapped.length} bytes`)
