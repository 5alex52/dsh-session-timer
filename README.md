# dsh-session-timer

[![npm](https://img.shields.io/npm/v/dsh-session-timer?cacheSeconds=3600)](https://www.npmjs.com/package/dsh-session-timer)
[![npm downloads](https://img.shields.io/npm/dm/dsh-session-timer?cacheSeconds=3600)](https://www.npmjs.com/package/dsh-session-timer)
[![license](https://img.shields.io/github/license/5alex52/dsh-session-timer)](LICENSE)
[![ci](https://github.com/5alex52/dsh-session-timer/actions/workflows/ci.yml/badge.svg)](https://github.com/5alex52/dsh-session-timer/actions/workflows/ci.yml)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.0--rc.1%20%3C0.3.0-4B5563)](https://github.com/deepseek-ai/deepseek-harness)
[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com)


A chip in the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
Session header with the **active time** and the **token total** of a whole
Session tree — the Session you are looking at plus every subagent it delegated
to, AgentTeams members included.

![The timer chip in the Session header: 31 seconds of active time and 58.7K tokens](assets/chip.png)

```
⏱ 01:42:07 · 1.4M
```

Hover the chip for the full reading:

```
Started 11/30/2026, 10:14:03 PM
Active 01:42:07 (paused)
Idle 00:18:52
Tokens 1,412,300 (session 880,000 + subagents 532,300)
7 session(s) in the tree
```

## Why it is not a stopwatch

A Session is not one continuous run. It waits for you, delegates to subagents
that keep working after the captain's turn ends, and resumes later. This plugin
counts what actually happened:

- **Active time, not wall time.** The clock runs only while at least one turn
  in the tree is open. Nested work counts once: a blocking subagent turn runs
  inside the parent turn and adds no double time, while a member that keeps
  working after the captain yielded still keeps the tree clock running.
- **One clock per tree.** All Sessions of a delegation tree share one clock, so
  the reading does not restart when you open a member's Session.
- **It survives restarts.** The running total is written to
  `$DSH_HOME/session-timer-trees.json` (usually `~/.dsh/session-timer-trees.json`),
  so a cold process does not collapse a six-hour AgentTeams Session to the
  captain's forty minutes of turns. A tree with subagents but without a record is
  rebuilt once from the stored session logs.
- **Tokens cover the tree.** The total sums the durable `tokenUsage` projection
  of every Session in the tree: uncached input, output, cache read and cache
  write. A Session whose usage is not available adds nothing instead of breaking
  the reading.
- **Zero configuration.** Install it and the chip is there.

All data stays local; the plugin makes no network requests.

## Install

```bash
# from npm
dsh plugin --profile web add dsh-session-timer

# or straight from the repository (the build output is committed)
dsh plugin --profile web add github:5alex52/dsh-session-timer
```

Use `--profile desktop` for the desktop app. Restart `dsh`; no settings page
and no configuration keys are involved.

The package declares `dsh.bundle`, so `dsh plugin add` mounts the
`session-timer` row for you. The client half runs only on the web platform.

Requirements: DSH `>=0.2.0-rc.1 <0.3.0` and Node.js 22 or newer.

Uninstall:

```bash
dsh plugin --profile web remove dsh-session-timer
```

## What the chip shows

| Part | Meaning |
| --- | --- |
| `⏱ MM:SS` / `H:MM:SS` | Union of all open turns in the Session tree, in the current process plus the durable record. |
| `· 12.3k` / `· 1.4M` | Token total of the tree. Hidden when no Session in the tree reports usage. |
| Tooltip | Start time, active time (counting or paused), idle time, the session/subagent token split, and how many Sessions in the tree report usage. |

The chip dims while the clock is paused and brightens while a turn is running.
It is not rendered at all when the Session has no `sessionTimer` projection, so
it cannot appear on a surface that never loaded the host half.

## How it counts

### Active time

The host half keeps one union clock per tree root. `turn/start` opens an
interval, `turn/end` closes it; overlapping intervals count once. A Session
disposed mid-turn (a killed subagent, a torn-down scope) closes its open turns so
the clock cannot keep running for work that stopped.

The clock is also durable. Every observed tree writes its running total, which
floors the reading in a new process; a tree that already has members but no
record is rebuilt once from the stored logs of every Session in the tree. The
record keeps the 500 most recently touched trees and coalesces writes.

### Tokens

The client sums `tokenUsage` over the root Session and all nested children. If
only some Sessions have usage attached, the tooltip says
`N of M session(s) in the tree report usage` rather than presenting a partial
sum as the whole truth.

## Limits

- The open interval is advanced by a one-second local tick between host
  publications, so the displayed reading is second-accurate.
- An interval still open when the process dies is not counted: a dead process
  owns no live turn. The last closed total is what survives.
- Token figures are the provider usage DSH recorded; work that never produced a
  usage record is not estimated.
- Only the web client is supported (`dsh.client.platform` is `web`).

## Development

```bash
npm install
npm test          # union clock, token totals, durable record, projection ordering
npm run build     # regenerate lib/client.js from src/client.js
npm pack --dry-run
```

The host half lives in `lib/index.js`; the browser half is authored in
`src/client.js` and wrapped into `lib/client.js` by `scripts/build.mjs`.
`npm test` runs the build before the ordering test, so a stale client bundle
cannot pass CI.

## Releasing

See [RELEASING.md](RELEASING.md). Publishing is automated by
`.github/workflows/publish.yml`: push a `v<version>` tag and GitHub Actions
publishes with npm trusted publishing (OIDC, provenance, no long-lived token).

## License

[MIT](LICENSE)
