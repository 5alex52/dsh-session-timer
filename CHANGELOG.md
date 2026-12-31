# Changelog

## Unreleased

## 0.1.3 — 2026-12-31

DSH 0.4 support. `engines.dsh` is now `^0.4.0-rc.2`; the old
`^0.3.0-rc.1` range made the plugin manager skip the bundle on
0.4.0-rc.2 with `incompatible-version`.

- No code changes: the `conversation.session.header.actions` seat, the
  `sessionProjections.register` call read through `handle.stateOf`, and the
  `session/event` / `session/disposed` listeners keep their shapes in 0.4.
- Verified on 0.4.0-rc.2: the bundle loads without a skip line and the client
  module is requested by the shell.
- DSH 0.3.x is no longer admitted by the range.

## 0.1.2 — 2026-12-14

DSH 0.3 support. `engines.dsh` is now `^0.3.0-rc.1`; the old
`>=0.2.0-rc.1 <0.3.0-0` range made the plugin manager skip the bundle on
0.3.0-rc.1 with `incompatible-version`.

- No code changes: the `conversation.session.header.actions` seat and the
  `sessionProjections.register` call (a promisable registration read through
  `handle.stateOf`) are the shapes 0.3 still ships.
- Verified on 0.3.0-rc.1: the bundle loads without a skip line and the client
  module is requested by the shell.
- DSH 0.2.x is no longer admitted by the range.

## 0.1.1 — 2026-12-02

### Added

- Plugin-card metadata in `locale/{en,ru,zh}.json`, reachable through the
  `./locale/*.json` export: the Plugins page shows a title and a description
  instead of the package id.
- A screenshot of the chip in `assets/`, shipped in the tarball and shown at
  the top of the README on GitHub and npm.

## 0.1.0 — 2026-11-30

First public release.

### Added

- A Session header chip with the active time of the whole Session tree and its
  token total: `⏱ 01:42:07 · 1.4M`.
- An active-time union clock per tree: overlapping turns count once, a member
  that outlives the captain's turn keeps counting, and a Session disposed
  mid-turn closes its open interval.
- A durable tree record in `$DSH_HOME/session-timer-trees.json` (500 most
  recently touched trees, coalesced writes) that floors the reading in a new
  process; a tree with members but no record is rebuilt once from stored
  session logs.
- Token totals from the durable `tokenUsage` projection of the root Session and
  every nested subagent, including cache read and cache write, with the
  session/subagent split in the tooltip and an honest "N of M session(s) report
  usage" reading.
- A `sessionTimer` host projection (`stateVersion: 2`) and a web client chip
  registered on `conversation.session.header.actions`.
- Tests for the tree clock, token totals, the durable record and projection
  ordering.

### Notes

- No configuration: the plugin has no `Config` schema and no settings page.
- The client half supports the web platform only.
- Requires DSH `>=0.2.0-rc.1 <0.3.0` and Node.js 22 or newer.
